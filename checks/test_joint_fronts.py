"""Federation response to one-turn observations on two independent fronts."""

from unittest import TestCase

from games.starorbit.simulation import joint, world


class JointFronts(TestCase):
    def setUp(self):
        self.intel = {}
        self.s = {
            "ruleset": 36,
            "turn": 10,
            "age": {},
            "allies": ["AB"],
            "wars": ["BC", "BD"],
            "truces": {},
            "nations": {"A": {"home": 0, "bank": [0, 100, 0], "known": self.intel}},
            "stars": [
                {"id": i, "links": links, "owner": "A" if not i else "B", "guard": 0}
                for i, links in enumerate([[], [2, 3], [1], [1], [5], [4]])
            ],
            "serial": 0,
            "ships": [],
        }
        for _ in range(18):
            world.new_ship(self.s, "A", 0, "标准", world.BASE)

    def report(self, at, **fields):
        x = {
            "owner": "B" if at in (1, 4) else "",
            "turn": 10,
            "source": "B",
            "ships": {},
        }
        self.intel[str(at)] = {**x, **fields}

    def deployment(self):
        # Plan from the same snapshot without advancing the turn.
        state = self.s.copy()
        joint.plan(state)
        wing = state.get("_joint", {}).get("A")
        if wing:
            return wing["at"], wing["foe"], len(wing["ids"])

    def test_single_probe_against_a_defended_border_does_not_lock_the_gate(self):
        self.report(2, ships={"C": 1})
        for defense in ({"ships": {"B": 1}}, {"guard": 3}):
            self.report(1, **defense)
            self.assertIsNone(self.deployment())
        self.s["ruleset"] = 35
        self.assertEqual(self.deployment(), (1, "C", 2))

    def test_exposed_border_and_capital_still_receive_help(self):
        self.s["stars"][1]["guard"] = 99  # Unobserved state must not affect planning.
        self.report(1, guard=0)
        self.report(2, ships={"C": 1})
        self.assertEqual(self.deployment(), (1, "C", 2))
        self.report(1, capital=True, guard=12)
        self.assertEqual(self.deployment(), (1, "C", 1))

    def test_two_approaches_share_one_garrison_and_one_reserve(self):
        self.report(1, ships={"B": 2}, guard=9)
        self.report(2, ships={"C": 2})
        self.report(3, ships={"D": 4})
        self.assertEqual(self.deployment(), (1, "D", 4))
        self.s["ruleset"] = 35
        self.assertEqual(self.deployment(), (1, "D", 5))

    def test_only_actionable_contacts_enter_the_total(self):
        self.report(1, ships={"B": 1})
        self.report(2, ships={"C": 1})
        for fields in ({"source": "D"}, {"turn": 9}):
            self.report(3, ships={"D": 8}, **fields)
            self.assertIsNone(self.deployment())
        self.report(3, ships={"D": 8})
        self.s["truces"]["AD"] = {"until": 25}
        self.assertIsNone(self.deployment())
        self.s["truces"].clear()
        self.s["pacts"] = {"AD": "互"}
        self.assertIsNone(self.deployment())

    def test_cover_a_gap_before_reinforcing_a_stronger_line(self):
        self.report(1, ships={"B": 6})
        self.report(2, ships={"C": 3})
        self.assertEqual(self.deployment(), (1, "C", 1))
        self.report(4)
        self.report(5, ships={"D": 2})
        self.assertEqual(self.deployment(), (4, "D", 3))

    def test_actual_intruder_outranks_larger_neighbor_and_threatened_capital(self):
        self.report(1, capital=True)
        self.report(2, ships={"C": 6})
        self.report(4, ships={"B": 5, "D": 1})
        self.report(5, ships={"C": 3})
        self.assertEqual(self.deployment(), (4, "D", 5))
