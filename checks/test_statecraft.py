"""Simultaneous day boundaries in v32. All decisions here are fixtures."""

from collections import Counter
from copy import deepcopy
import json
from unittest import TestCase

from checks.test_civilizations import contact, fresh, meeting
from games.starorbit.ai import directives, fronts, sovereign
from games.starorbit.simulation import (
    campaign,
    frontier,
    galaxy_age,
    orders,
    statecraft,
    world,
)


class Statecraft(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.s["events"] = []
        self.n = self.s["nations"]
        for n in self.n.values():
            n["bank"] = [500] * 3

    def sign(self, c, **fields):
        sovereign.apply(
            self.s,
            c,
            json.dumps({"策": "科研", **fields}, ensure_ascii=False),
            "复盘",
            self.s["events"],
        )

    def resolve(self):
        commands = {c: [] for c in self.n if not self.n[c]["dead"]}
        galaxy_age.diplomacy(self.s, commands)
        self.s["turn"] += 1
        orders.diplomacy(self.s, commands, {})
        galaxy_age.ratify(self.s)
        return commands

    def test_long_trade_preserves_the_other_initiative_and_pays_on_delivery(self):
        world.war(self.s, "A", "B")
        self.sign("A", 交="长贸 B")
        self.resolve()
        self.assertIn("复=允A", sovereign.brief(self.s, "B", "复盘"))
        self.assertNotIn("复=允A", sovereign.brief(self.s, "C", "复盘"))
        self.sign("B", 交="互 C", 复="允 A")
        self.resolve()
        self.assertEqual(self.s["age"]["treaties"]["B"]["to"], "C")
        self.assertEqual(self.s["contracts"]["AB"]["term"], 12)
        self.assertEqual(self.s["truces"]["AB"]["until"], self.s["turn"] + 12)
        self.assertNotIn("AB", self.s["wars"])
        initial = self.n["B"]["research"]["points"]
        for day in range(1, 13):
            self.s["events"] = []
            frontier.deliveries(self.s, campaign.record_exchange)
            galaxy_age.performance(self.s)
            self.assertEqual(
                self.n["B"]["research"]["points"], initial + 6 * max(0, day // 3 - 1)
            )
            self.assertEqual("AB" in self.s["contracts"], day < 12)
            self.s["turn"] += 1
        self.assertEqual(self.n["A"]["agent"]["relations"]["B"]["trust"], 12)

    def test_reply_cannot_sign_unseen_or_changed_duration(self):
        self.sign("A", 交="贸 B")
        self.sign("B", 复="允A")
        self.resolve()
        self.assertFalse(self.s.get("contracts"))
        self.sign("A", 交="长贸 B")
        self.sign("B", 复="允A")
        self.resolve()
        self.assertFalse(self.s.get("contracts"))
        self.sign("B", 交="贸 A")
        self.resolve()
        self.assertFalse(self.s.get("contracts"))
        self.sign("B", 复="拒A")
        self.resolve()
        self.assertNotIn("A", self.s["age"]["treaties"])

    def test_rejection_beats_conflicting_assent_or_matched_bid(self):
        for primary in ("允 A", "长贸 A"):
            with self.subTest(primary=primary):
                self.sign("A", 交="长贸 B")
                self.resolve()
                self.sign("B", 交=primary, 复="拒A")
                self.resolve()
                self.assertFalse(self.s.get("contracts"))
                self.assertFalse(self.s["age"]["treaties"])

    def test_custom_price_and_reply_fail_closed(self):
        self.sign("A", 交="长贸 B 能2 晶3")
        self.resolve()
        self.assertNotIn("A", self.s["age"]["treaties"])
        self.sign("A", 交="长贸 B")
        self.resolve()
        for reply in ("允A 允B", "同意", "允", "允 C", "允A 再见"):
            self.sign("B", 复=reply)
            self.resolve()
            self.assertFalse(self.s.get("contracts"))
        self.sign("B", 交="允 A")
        self.resolve()
        self.assertEqual(self.s["contracts"]["AB"]["term"], 12)

    def test_long_default_has_no_partial_bonus(self):
        self.sign("A", 交="长贸 B")
        self.sign("B", 交="长贸 A")
        self.resolve()
        self.s["turn"] += 5
        self.n["B"]["bank"] = [0] * 3
        original = deepcopy(self.n)
        frontier.deliveries(self.s, campaign.record_exchange)
        self.assertEqual(self.n, original)
        self.assertFalse(self.s["contracts"])
        galaxy_age.performance(self.s)
        self.assertEqual(self.s["age"]["embargo"]["AB"], self.s["turn"] + 8)

    def test_common_opponent_is_private_until_contact_and_federation_needs_assent(self):
        self.s["wars"] = ["AC", "BC"]
        self.n["A"]["first_contacts"].pop("C")
        self.assertNotIn("共敌C", "".join(sovereign.observe(self.s, "A")["contacts"]))
        contact(self.s)
        self.assertIn("共敌C", "".join(sovereign.observe(self.s, "A")["contacts"]))
        self.sign("B", 交="盟 A")
        self.resolve()
        self.assertFalse(self.s["allies"])
        self.sign("A", 复="允B", 交="互 D")
        self.resolve()
        self.assertEqual(self.s["allies"], ["AB"])
        alloy = self.n["A"]["economy"]["alloy"]
        statecraft.mobilization(self.s, "A", [50, 60, 2])
        self.assertEqual(self.n["A"]["economy"]["alloy"], alloy + 2)

    def test_peace_ends_pressure_and_repatriates_before_movement(self):
        s = self.s
        world.war(s, "A", "B")
        s["events"] = [
            dict(kind="battle", participants=["A", "B"], lost={"A": 10, "B": 2})
        ]
        statecraft.war_report(s)
        income = [70, 20, 5]
        statecraft.mobilization(s, "A", income)
        self.assertEqual(income, [63, 18, 5])
        self.sign("A", 交="和 B")
        self.resolve()
        self.sign("B", 复="允A")
        here = self.n["B"]["home"]
        for ship in world.fleet(s, "A"):
            ship["at"] = here
        world.observe(s)
        seq = self.resolve()["A"]
        sovereign.execute(s, "A", seq)
        self.assertFalse(any(cmd.startswith(f"进 {here} ") for cmd in seq))
        statecraft.war_report(s)
        self.assertNotIn("AB", s["age"]["fronts"])
        self.assertEqual(s["truces"]["AB"]["until"], s["turn"] + 8)

    def test_one_primary_front_and_a_real_muster(self):
        s = self.s
        s["turn"] = 20
        home = self.n["A"]["home"]
        j = s["stars"][home]["links"][0]
        s["stars"][j].update(owner="B", guard=22)
        self.n["B"]["home"] = j
        s["wars"] = ["AB"]
        self.n["A"]["agent"].update(policy="远征", target=None)
        world.observe(s)
        self.assertEqual(fronts.objective(s, "A", home, []), j)
        self.assertEqual(
            fronts.rally(s, "A", Counter({home: 3}), j, 99)["phase"], "集结"
        )
        self.assertEqual(
            fronts.rally(s, "A", Counter({home: 12}), j, 99)["phase"], "突击"
        )
        self.assertEqual(
            fronts.rally(s, "A", Counter({home: 12}), j, 1)["phase"], "集结"
        )
        self.assertNotEqual(fronts.objective(s, "A", home, ["和 B"]), j)
        self.n["A"]["known"][str(j)]["turn"] -= 1
        self.assertIsNone(fronts.rally(s, "A", Counter({home: 12}), j, 99))

    def test_v31_does_not_gain_treaty_commands(self):
        self.s["ruleset"] = 31
        self.sign("A", 交="长贸 B")
        self.sign("B", 复="允A")
        self.resolve()
        self.assertFalse(self.s["age"]["treaties"])
        self.assertFalse(self.s.get("contracts"))
        self.assertEqual(
            directives.unpack('{"策":"科研","复":"允A"}', ruleset=31),
            [["国策", "科研", "沿用", ""]],
        )
