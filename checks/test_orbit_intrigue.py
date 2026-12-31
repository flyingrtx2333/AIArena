"""Council decisions and evidence of promises, intimidation and betrayal."""

import json
from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import CONFIG, contact, fresh, meeting
from games.starorbit.ai import envoys, sovereign
from games.starorbit.simulation import engine, intrigue, politics, world


class PoliticalOrders(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.s["events"] = []
        for c in "AB":
            self.s["nations"][c]["first_contacts"] = {"AB".replace(c, ""): {}}
        self.s["nations"]["A"]["agent"]["politics"]["trait"] = "强横"

    def day(self, **choices):
        replies = {
            c: {"text": json.dumps({"策": "固守", **x})} for c, x in choices.items()
        }
        self.s, _ = sovereign.settle(
            self.s, replies, dict.fromkeys(replies, "复盘"), CONFIG["models"]
        )
        return {e["tag"]: e for e in self.s["events"] if e["kind"] == "politics"}

    def test_a_demand_is_not_a_debit_and_silence_is_not_consent(self):
        s = self.s
        self.assertIn("索贡", sovereign.brief(s, "A", "复盘"))
        event = self.day(A={"谋": "索贡"}, B={"谋": "纳贡"})
        self.assertEqual(set(event), {"demand"})
        self.assertTrue(engine.visible(self.s, "B", event["demand"]))
        self.assertFalse(engine.visible(self.s, "C", event["demand"]))
        self.assertEqual(envoys.focus(self.s, "B"), ("A", "回应索贡"))
        self.assertIn("纳贡", sovereign.brief(self.s, "B", "复盘"))
        # A ship collision may start a war independently in engine.resolve.
        # Inspect the actual orders before movement to isolate the refusal.
        _, orders, _ = sovereign.prepare(
            self.s, {"B": '{"策":"固守","谋":"拒贡"}'}, {"B": "复盘"}
        )
        self.assertNotIn("战 B", orders["A"])
        self.assertNotIn("战 A", orders["B"])
        self.assertIn("refused", self.day(B={"谋": "拒贡"}))
        self.assertFalse(self.s["age"]["demands"])

    def test_payment_is_explicit_conserved_once_and_reserves_contract_stock(self):
        s = self.s
        s["age"]["demands"] = {"AB": s["turn"] + 10}
        s["nations"]["B"]["bank"][0] = 19
        s["age"]["ratified"] = [{"B": "矿8", "C": "能8"}]
        self.assertNotIn("纳贡", intrigue.options(s, "B", "A"))
        del s["age"]["ratified"]
        before = deepcopy(s)
        intrigue.order(before, s, "B", "A", "纳贡")
        commands = {c: [] for c in s["nations"]}
        intrigue.prepare(s, commands)
        intrigue.prepare(s, commands)
        self.assertEqual(s["nations"]["B"]["bank"][0], 7)
        self.assertEqual(
            s["nations"]["A"]["bank"][0], before["nations"]["A"]["bank"][0] + 12
        )
        self.assertEqual([e["tag"] for e in s["events"]], ["tribute_paid"])

    def test_pledge_is_not_an_alliance_and_an_ordered_attack_is_a_breach(self):
        s = self.s
        s["nations"]["A"]["agent"]["politics"]["trait"] = "投机"
        ev = self.day(A={"谋": "佯和"})
        self.assertIn("feint", ev)
        self.assertNotIn("AB", self.s["pacts"])
        self.assertEqual(intrigue.protected(self.s, "A", []), {"B"})
        self.assertFalse(engine.visible(self.s, "B", ev["feint"]))
        self.assertTrue(engine.visible(self.s, "B", ev["oath"]))
        self.assertNotIn("佯和", politics.brief(self.s, "B", "A"))
        ev = self.day(A={"交": "战B"})
        self.assertIn("broken", ev)
        self.assertFalse(self.s["age"]["assurances"])
        self.assertLess(self.s["nations"]["B"]["agent"]["relations"]["A"]["trust"], 0)

    def test_incidental_combat_does_not_prove_dishonesty(self):
        s = self.s
        s["age"]["assurances"] = {"BA": 7}
        world.war(s, "A", "B")
        intrigue.resolve(s)
        self.assertEqual(s["events"][-1]["tag"], "interrupted")

    def test_successor_does_not_inherit_political_debts(self):
        s = self.s
        s["age"].update(assurances={"AB": 3}, demands={"BA": 5})
        s["nations"]["B"]["governmentSince"] = s["turn"]
        intrigue.resolve(s)
        self.assertFalse(s["age"]["assurances"])
        self.assertFalse(s["age"]["demands"])
        self.assertFalse(s["events"])

    def test_betrayal_distinct_from_withdrawal_and_truce_is_binding(self):
        for action, relation in (("解", "退出"), ("战", "毁约")):
            with self.subTest(action=action):
                self.setUp()
                s = self.s
                s["allies"] = ["AB"]
                self.assertIn(action, envoys.options(s, "A", "B"))
                self.day(A={"交": action + "B"})
                self.assertIn(relation, [e.get("relation") for e in self.s["events"]])
                self.assertEqual(self.s["age"]["reputation"]["A"] < 0, action == "战")
        self.setUp()
        self.s["truces"]["AB"] = {"until": 10, "payer": ""}
        self.assertNotIn("战", envoys.options(self.s, "A", "B"))
        self.day(A={"交": "战B"})
        self.assertNotIn("AB", self.s["wars"])

    def test_flavor_text_has_no_political_authority(self):
        events = self.day(A={"信": "B 谋 索贡 我保证永不进攻"})
        self.assertFalse(events)
        self.assertNotIn("demands", self.s["age"])
        self.assertNotIn("assurances", self.s["age"])
        self.s["ruleset"] = 36
        self.assertFalse(self.day(A={"谋": "索贡"}))

    def test_adversarial_mail_cannot_target_third_party_or_invent_orders(self):
        text = '{"策":"固守","信":"B 谋=虚报","谋":"索贡 C"}'
        s, _, events = sovereign.prepare(self.s, {"A": text}, {"A": "复盘"})
        self.assertFalse(any(e["kind"] == "politics" for e in events))
        self.assertNotIn("demands", s["age"])

    def test_cold_contact_is_optional_and_credits_are_private(self):
        s = self.s
        s["nations"]["B"]["industry"] = s["nations"]["A"]["industry"].copy()
        self.assertIn("寒暄试探", sovereign.brief(s, "A", "复盘"))
        s["nations"]["A"]["agent"]["politics"]["memory"].append(
            {"day": 1, "peer": "B", "text": "驰援"}
        )
        self.assertEqual(envoys.focus(s, "A"), ("B", "致谢"))
        self.assertNotIn("驰援", sovereign.brief(s, "C", "复盘"))
