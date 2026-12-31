"""Federation duty must match the ships that survived the turn."""

from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import contact, fresh, meeting
from games.starorbit.ai import sovereign
from games.starorbit.simulation import engine, joint, world


class JointSurvivors(TestCase):
    def setUp(self):
        s, _ = meeting(fresh())
        contact(s)
        self.s = s
        self.front = s["nations"]["B"]["home"]
        self.home = s["nations"]["A"]["home"]
        s["allies"] = ["AB"]
        s["wars"] = ["BC"]
        s["ships"] = []
        s["events"] = []
        for c, size in (("A", 12), ("B", 4), ("C", 3)):
            for _ in range(size):
                world.new_ship(
                    s, c, self.home if c == "A" else self.front, "标准", [3, 3, 3, 1, 1]
                )
        world.observe(s)
        joint.plan(s)
        self.ids, _ = joint.duty(s, "A")
        self.assertEqual(len(self.ids), 4)

    def deploy(self):
        self.s["turn"] += 1
        joint.resolve(self.s)
        self.assertEqual(joint.rendezvous(self.s, "B"), self.front)
        return world.fleet(self.s, "A", self.front)

    def test_total_loss_before_capture_ends_duty_on_battle_day(self):
        for _ in range(2):
            world.new_ship(self.s, "C", self.front, "标准", [7, 5, 4, 1, 1])
        s = engine.resolve(self.s, {})
        self.assertEqual(s["stars"][self.front]["owner"], "B")
        self.assertFalse(self.ids.intersection(f["id"] for f in s["ships"]))
        self.assertNotIn("A", s["age"]["wings"])
        self.assertEqual(s["age"]["nextGate"]["A"], s["turn"] + joint.INTERVAL)
        self.assertIsNone(joint.rendezvous(s, "B"))
        self.assertEqual(joint.duty(s, "A"), (set(), 0))
        self.assertNotIn("A援B", sovereign.brief(s, "B", "复盘"))
        joint.plan(s)
        self.assertNotIn("A", s.get("_joint", {}))

        # Historical replay keeps the V34 roster as it was on battle day.
        previous = engine.resolve({**self.s, "ruleset": 34}, {})
        self.assertEqual(set(previous["age"]["wings"]["A"]["ids"]), self.ids)

    def test_stale_roster_does_not_direct_the_recipient_or_prompt_either_party(self):
        self.deploy()
        s = self.s
        s["ships"] = [f for f in s["ships"] if f["id"] not in self.ids]
        self.assertIsNone(joint.rendezvous(s, "B"))
        for seat in "AB":
            self.assertFalse(list(joint.active_wings(s, seat)))
            self.assertNotIn("A援B", sovereign.brief(s, seat, "复盘"))
        self.assertEqual(set(s["age"]["wings"]["A"]["ids"]), self.ids)

    def test_partial_retreat_releases_only_the_ships_that_left(self):
        dead, retreat, *held = self.deploy()
        s = self.s
        s["ships"].remove(dead)
        rear = next(i for i in world.owned(s, "A") if i != self.home)
        retreat["at"] = rear
        joint.resolve(s, after_battles=True)
        survivors = {f["id"] for f in held}
        self.assertEqual(set(s["age"]["wings"]["A"]["ids"]), survivors)
        self.assertEqual(joint.duty(s, "A"), (survivors, 0))
        self.assertEqual(joint.rendezvous(s, "B"), self.front)
        for seat in "AB":
            (entry,) = joint.active_wings(s, seat)
            self.assertEqual(entry[0], "A")
            self.assertEqual(set(entry[1]["ids"]), survivors)
            self.assertIn(f"A援B2舰守{self.front}星", sovereign.brief(s, seat, "复盘"))
        self.assertFalse(list(joint.active_wings(s, "D")))
        self.assertNotIn("A援B", sovereign.brief(s, "D", "复盘"))
        self.assertEqual(retreat["at"], rear)
        for f in held:
            f["at"] = rear
        joint.resolve(s, after_battles=True)
        self.assertFalse(s["age"]["wings"])
        self.assertFalse(any(e.get("relation") == "撤回" for e in s["events"]))

    def test_loss_of_station_peace_or_withdrawal_repatriates_only_survivors(self):
        dead, *live = self.deploy()
        self.s["ships"].remove(dead)
        for cause in ("occupation", "peace", "withdrawal", "truce"):
            with self.subTest(cause):
                s = deepcopy(self.s)
                if cause == "occupation":
                    s["stars"][self.front]["owner"] = "C"
                elif cause == "peace":
                    s["wars"] = []
                elif cause == "withdrawal":
                    s["allies"] = []
                else:
                    s["truces"]["AC"] = {"until": 20}
                self.assertFalse(list(joint.active_wings(s, "B")))
                self.assertIsNone(joint.rendezvous(s, "B"))
                joint.resolve(s, after_battles=True)
                self.assertFalse(s["age"]["wings"])
                self.assertEqual(s["age"]["nextGate"], self.s["age"]["nextGate"])
                self.assertEqual(len(world.fleet(s, "A", self.home)), 11)
                self.assertEqual(s["events"][-1]["relation"], "撤回")
                self.assertEqual(set(s["events"][-1]["units"]), {f["id"] for f in live})
                self.assertEqual(s["events"][-1]["energy"], 0)

    def test_last_day_reserves_ships_for_return_without_rallying_again(self):
        self.deploy()
        s = self.s
        s["turn"] += joint.TOUR - 1
        self.assertFalse(list(joint.active_wings(s, "B")))
        self.assertIsNone(joint.rendezvous(s, "B"))
        self.assertEqual(joint.duty(s, "A"), (self.ids, 0))
        s["turn"] += 1
        joint.resolve(s)
        self.assertEqual(len(world.fleet(s, "A", self.home)), 12)
        self.assertFalse(s["age"]["wings"])
