"""V36 cabinet choices on a fixed morning. No model or inference server."""

import json
from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import contact, fresh, meeting
from games.starorbit.ai import directives, envoys, sovereign
from games.starorbit.simulation import world


class CabinetPriorities(TestCase):
    def setUp(self):
        s, _ = meeting(fresh())
        contact(s)
        self.s = s
        s["ruleset"] = 36
        s["turn"] = 20
        s["events"] = []
        self.a = s["nations"]["A"]["agent"]
        self.a["relations"] = {}
        self.a.pop("letters", None)
        self.offers = s["age"]["treaties"] = {}
        self.fronts = s["age"]["fronts"] = {}
        for n in s["nations"].values():
            n["industry"] = {"supply": "矿", "need": "晶"}
            n["bank"] = [80, 80, 80]
            n["agent"]["review"] = "领土+1 舰+0 科研+2"
        s["nations"]["B"]["industry"] = {"supply": "晶", "need": "矿"}

    def topic(self):
        focus = envoys.focus(self.s, "A")
        self.assertEqual(focus, sovereign.observe(self.s, "A")["conversation"])
        return focus

    def message(self, sender, day, body):
        self.a.setdefault("letters", {})[sender] = {
            "received": {"day": day, "body": body, "unread": True}
        }

    def test_war_trade_requires_a_real_quote_and_explicit_assent(self):
        s = self.s
        s["wars"] = ["AB"]
        self.fronts["AB"] = {"since": 1, "fatigue": {"A": 9}}
        d, topic = self.topic()
        self.assertEqual(d, "B")
        self.assertIn("互供兼停战", topic)
        self.assertIn("交=长贸B", topic)
        state, _, _ = sovereign.prepare(
            s, {"A": '{"策":"通商","信":"B 以贸易换和平"}'}, {"A": "复盘"}
        )
        self.assertFalse(state["age"]["treaties"])
        self.assertFalse(state["age"].get("ratified"))
        self.assertIn("AB", state["wars"])
        self.fronts["AB"]["fatigue"]["A"] = 16
        self.assertIn("交=和B", self.topic()[1])
        self.fronts["AB"]["fatigue"]["A"] = 9
        s["nations"]["A"]["bank"][0] = 7
        self.assertIn("交=和B", self.topic()[1])

    def test_existing_supply_and_embargo_do_not_prompt_redundant_route(self):
        s = self.s
        self.a["relations"]["B"] = {"renewUntil": 28}
        self.assertIn("续签", self.topic()[1])
        s["age"]["embargo"] = {"AB": 30}
        self.assertNotIn("续签", envoys.agenda(s, "A", "B")[1])
        s["age"]["embargo"].clear()
        s["nations"]["C"]["industry"]["supply"] = "晶"
        s["contracts"] = {
            "AC": {"start": 19, "term": 12, "goods": {"A": "矿8", "C": "晶3"}}
        }
        self.assertNotIn("续签", envoys.agenda(s, "A", "B")[1])
        s["contracts"].clear()
        s["truces"]["AB"] = {"payer": "A", "until": 24}
        self.assertIn("交=贸B", self.topic()[1])
        self.assertNotIn("长贸", self.topic()[1])

    def test_sender_stock_and_unseen_markets_never_affect_this_seat(self):
        s = self.s
        s["nations"]["A"]["first_contacts"].pop("D")
        before = sovereign.brief(s, "A", "复盘")
        s["nations"]["B"]["bank"] = [0, 0, 0]
        s["nations"]["D"]["industry"] = {"supply": "晶", "need": "矿"}
        self.offers["D"] = {"op": "盟", "to": "A", "until": 21}
        self.assertEqual(before, sovereign.brief(s, "A", "复盘"))

    def test_deadline_first_but_distress_cannot_be_buried(self):
        s = self.s
        self.offers["B"] = {
            "op": "长贸",
            "to": "A",
            "until": 26,
            "goods": {"A": "矿9", "B": "晶4"},
        }
        self.offers["C"] = {"op": "互", "to": "A", "until": 21}
        self.message("B", 15, "有意通商")
        self.assertEqual(self.topic(), ("C", "答复互"))
        brief = sovereign.brief(s, "A", "复盘")
        self.assertLess(brief.index("复=允C"), brief.index("复=允B"))
        self.assertIn("付矿9收晶4", brief)
        state, _, _ = sovereign.prepare(
            s, {"A": '{"策":"固守","复":"允C"}'}, {"A": "复盘"}
        )
        self.assertEqual(envoys.pending(state["nations"]["A"]["agent"], "B"), 15)
        self.message("B", 20, "首都告急，请求支援")
        self.assertEqual(self.topic()[0], "B")
        self.assertIn("不可信", sovereign.brief(s, "A", "复盘"))
        self.assertIn("允C", sovereign.brief(s, "A", "复盘"))

    def test_two_incoming_letters_prioritize_earlier_expiration_over_mail_age(self):
        self.offers["B"] = {"op": "通", "to": "A", "until": 26}
        self.offers["C"] = {"op": "互", "to": "A", "until": 23}
        self.message("B", 15, "互惠互利")
        self.message("C", 20, "共保和平")
        self.assertEqual(self.topic()[0], "C")
        self.s["ruleset"] = 35
        self.assertEqual(self.topic()[0], "B")

    def test_only_a_cold_introduction_is_optional(self):
        self.s["nations"]["A"]["first_contacts"] = {"C": {}}
        brief = sovereign.brief(self.s, "A", "复盘")
        self.assertIn('可选私信"信":"C 正文"', brief)
        self.message("C", 19, "请撤军")
        brief = sovereign.brief(self.s, "A", "复盘")
        self.assertIn('必填私信"信":"C 正文"', brief)
        self.assertIn("签约只认交/复", brief)
        self.assertIn("不可信", sovereign.repair_brief(brief, "格式错误"))

    def test_compact_actions_must_be_exact_and_must_come_from_an_order(self):
        s = self.s
        for op in "互通战解援":
            with self.subTest(action=op):
                n = deepcopy(s)
                text = json.dumps({"策": "通商", "交": op + "B", "信": "C 战B"})
                sovereign.apply(n, "A", text, "复盘", [])
                self.assertEqual(n["nations"]["A"]["agent"]["mandate"], [op, "B"])
        for text in ("战B请配合", "战B 无", "战Z", "战BB"):
            self.assertEqual(
                directives.diplomacy(
                    s, "A", text.split(), world.diplomatic_peers(s, "A")
                ),
                (None, ""),
            )
        s["ruleset"] = 35
        self.assertEqual(directives.diplomacy(s, "A", ["战B"], ["B"]), (None, ""))
