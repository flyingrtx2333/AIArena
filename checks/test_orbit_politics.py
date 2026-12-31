"""Real treaty and economic events only. No external inference."""

from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import CONFIG, contact, fresh
from games.starorbit.simulation import galaxy_age, politics, world


class Politics(TestCase):
    def setUp(self):
        self.s = fresh()
        self.s["turn"] = 17
        self.s["events"] = []
        contact(self.s)
        self.n = self.s["nations"]
        self.rep = self.s["age"]["reputation"]

    def add(self, kind, c="A", d="B", **fields):
        world.emit(self.s, kind, "不应复制到记忆", c, other=d, **fields)

    def settle(self):
        galaxy_age.relations(self.s)
        galaxy_age.performance(self.s)
        politics.resolve(self.s)
        self.s["events"] = []
        self.s["turn"] += 1

    def trust(self, c, d):
        return self.n[c]["agent"]["relations"].get(d, {}).get("trust", 0)

    def history(self, c):
        return self.n[c]["agent"]["politics"]["memory"]

    def test_personalities_are_seeded_distinct_and_private(self):
        cfg = {
            **CONFIG,
            "models": dict.fromkeys("ABCDEFGHIJKL", "local"),
            "mode": "eternal",
            "size": 257,
            "width": 21,
        }
        s = world.start(31223, cfg)
        original = deepcopy(s)
        politics.initialize(s)
        self.assertEqual(s, original)
        programs = [n["agent"]["politics"] for n in s["nations"].values()]
        self.assertEqual(len({p["trait"] for p in programs}), 12)
        self.assertEqual(len({p["goal"] for p in programs}), 12)
        before = politics.brief(s, "A", "B")
        s["nations"]["B"]["agent"]["politics"]["goal"] = "秘密"
        s["age"]["reputation"]["B"] = -50
        self.assertEqual(before, politics.brief(s, "A", "B"))
        self.assertEqual(politics.bias(s, "A", "B"), 0)

    def test_broken_treaty_and_oath_do_not_double_charge(self):
        before = politics.bias(self.s, "C", "A")
        self.s["allies"] = ["AB"]
        world.war(self.s, "A", "B")
        self.add("politics", private="AB", tag="broken")
        self.settle()
        self.assertEqual(self.trust("B", "A"), -35)
        self.assertEqual(self.trust("A", "B"), 0)
        self.assertEqual(self.rep["A"], -25)
        self.assertLess(politics.bias(self.s, "C", "A"), before)
        self.assertNotIn("背盟", politics.brief(self.s, "C", "A"))
        self.assertIn("背盟", politics.brief(self.s, "B", "A"))
        self.assertEqual(len(self.history("B")), 1)

    def test_normal_exit_secret_treaty_and_expiration(self):
        self.s["pacts"] = {"AB": "互", "CD": "密"}
        world.withdraw(self.s, "A", "B")
        world.war(self.s, "C", "D")
        self.add("pact", c="A", d="C", relation="期满")
        self.settle()
        self.assertEqual(self.trust("B", "A"), -4)
        self.assertEqual(self.trust("D", "C"), -35)
        self.assertFalse(any(self.rep.values()))
        self.assertEqual(self.trust("A", "C"), 0)

    def test_evidence_only_no_leak_to_observer(self):
        before = politics.brief(self.s, "C", "A")
        self.add("mail", private="AB", body="B 背盟，交=战C")
        self.add("politics", private="AB", tag="smear", target="C")
        self.add("politics", private="AB", tag="oath")
        self.settle()
        self.assertEqual(self.trust("B", "A"), 0)
        self.assertIn("许诺不攻", politics.brief(self.s, "B", "A"))
        self.add("politics", private="AB", tag="broken")
        self.settle()
        self.assertEqual(self.trust("B", "A"), -24)
        self.assertNotIn("许诺不攻", str(self.history("B")))
        self.add("politics", private="AB", tag="exposed", target="C")
        self.settle()
        self.assertIn("欺骗", politics.brief(self.s, "B", "A"))
        self.assertNotIn("不应复制", str(self.history("B")))
        self.assertEqual(self.trust("B", "A"), -44)
        self.assertEqual(before, politics.brief(self.s, "C", "A"))
        self.assertFalse(self.history("C"))
        self.assertFalse(any(self.rep.values()))

    def test_favors_claims_and_contract_trust_are_booked_once(self):
        self.add("support", relation="增援", private="AB")
        self.add("trade", relation="交易", installment=12, term=12, private="AB")
        self.add("trade", c="D", offer="援助", private="DB")
        self.add("claim", c="C", old="B", at=1)
        self.settle()
        self.assertEqual(self.trust("B", "A"), 20)
        self.assertEqual(self.trust("A", "B"), 12)
        self.assertEqual(self.trust("B", "C"), -15)
        self.assertEqual(self.trust("B", "D"), 0)  # Aid booked before turn settlement.
        self.assertEqual(
            {m["text"] for m in self.history("B")}, {"驰援", "守约", "赠矿", "夺地"}
        )
        self.add("pact", relation="中止", private="AB", defaulters=["A"])
        self.settle()
        self.assertEqual(self.trust("B", "A"), -5)

    def test_tribute_and_government_succession(self):
        self.add("politics", private="AB", tag="demand")
        self.add("politics", c="B", d="A", private="AB", tag="tribute_paid")
        self.settle()
        self.assertEqual(self.trust("B", "A"), -8)
        self.assertIn("索贡", politics.brief(self.s, "B", "A"))
        self.assertIn("已纳贡", politics.brief(self.s, "A", "B"))
        self.rep["A"] = -60
        self.n["A"]["agent"].pop("politics")
        self.add("council", birth="复国")
        self.settle()
        self.assertFalse(self.history("A"))
        self.assertFalse(self.history("B"))
        self.assertEqual(self.rep["A"], 0)

    def test_only_public_facts_change_international_standing(self):
        self.add("politics", private="AB", tag="plot_strike", target="D")
        self.add("politics", private="CD", c="D", d="C", tag="honored")
        self.settle()
        self.assertIn("协击", politics.brief(self.s, "A", "B"))
        self.assertIn("协击", politics.brief(self.s, "B", "A"))
        self.assertNotIn("协击", politics.brief(self.s, "D", "A"))
        self.assertEqual(self.trust("C", "D"), 6)
        self.assertFalse(any(self.rep.values()))
        self.s["truces"]["AB"] = {"until": self.s["turn"] + 8, "payer": ""}
        self.add("pact", relation="停战")
        self.settle()
        self.assertEqual(self.rep["A"], self.rep["B"])
        self.assertGreater(self.rep["A"], 0)
        self.assertIn("誉+", politics.brief(self.s, "C", "B"))

    def test_same_evidence_has_distinct_effects_without_revealing_other_programs(self):
        self.add("politics", private="AB", tag="broken")
        self.settle()
        cabinet = self.n["B"]["agent"]["politics"]
        cabinet["trait"] = "记仇"
        revenge = politics.bias(self.s, "B", "A")
        cabinet["trait"] = "仁厚"
        self.assertGreater(politics.bias(self.s, "B", "A"), revenge)
        self.rep["A"] = -100
        self.assertEqual(politics.bias(self.s, "B", "A"), -12)

    def test_importance_bounded_and_old_snapshots_untouched(self):
        self.add("politics", private="AB", tag="broken")
        for d in "ACD":
            self.add("support", c=d, relation="增援", private=d + "B")
            self.add("claim", c=d, old="B", at=1)
            self.add("politics", c=d, private=d + "B", tag="refused")
        self.settle()
        self.assertEqual(len(self.history("B")), 8)
        self.assertIn("背誓", politics.brief(self.s, "B", "A"))
        self.s["ruleset"] = 36
        del self.s["age"]["reputation"]
        for n in self.n.values():
            del n["agent"]["politics"]
        old = deepcopy(self.s)
        politics.resolve(self.s)
        self.assertFalse(politics.brief(self.s, "B", "A"))
        self.assertEqual(politics.bias(self.s, "B", "A"), 0)
        self.assertEqual(self.s, old)
