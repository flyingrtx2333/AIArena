"""Small deterministic encounters using the regular swept tyre and collision loop."""
import unittest

from checks.test_moto_handling import advance, road
from games.moto import engine, series, wild


class Wild(unittest.TestCase):
    def setUp(self):
        self.track = road(mode="wild", weather="fog", phase=0, arsenal=2, wildSeed=3)
        self.a, self.b = engine.Bike("A", 0, s=30), engine.Bike("B", 1.5, s=30)
        self.bikes = dict(A=self.a, B=self.b)
        self.events = []
        self.tick = 0

    def step(self, **actions):
        self.events.extend(advance(self.track, self.bikes, self.tick, **actions))
        self.tick += 1

    def log(self, kind):
        return [e for e in self.events if e['kind'] == kind]

    def test_versions(self):
        for key in wild.EXTRA:
            self.assertTrue(series.allowed(key, self.track))
            self.assertFalse(series.allowed(key, dict(self.track, arsenal=1)))
            self.assertFalse(series.allowed(key, dict(self.track, mode="race")))

    def test_cone_inverts_target_then_expires(self):
        self.step(A=dict(move="cone", kick=1))
        self.assertEqual(self.b.hp, 100)
        self.assertEqual(self.log("blind")[0]["end"], 3)
        self.step(B=dict(x=5))
        self.assertLess(self.b.vx, 0)
        self.assertLess(wild.prepare(self.b, 14, dict(x=5))["x"], self.b.x)
        self.assertEqual(wild.prepare(self.b, 15, dict(x=5))["x"], 5)

    def test_chair_steal_returns_to_owner_only_once(self):
        self.step(A=dict(move="chair", kick=1))
        for _ in range(3):
            self.step(A=dict(guard=True))
        self.assertFalse(self.log("attack"))
        self.step(B=dict(guard=True))
        self.assertEqual(self.log("steal")[0]["end"], 1.2)
        self.assertEqual(wild.observe(self.b, 1)["swing"]["target"], "A")
        self.assertEqual(wild.prepare(self.a, 5, dict(move="chair", kick=1))["kick"], 0)
        self.step()
        self.step()
        self.assertEqual(self.log("fall")[0]["seat"], "A")
        self.assertTrue(self.log("attack")[-1]["returned"])
        self.assertEqual(self.b.hp, 100)
        self.assertEqual(self.b.hits, 1)

    def test_return_can_be_blocked_without_a_second_steal(self):
        self.step(A=dict(move="chair", kick=1))
        for _ in range(3):
            self.step()
        self.step(B=dict(guard=True))
        self.step()
        self.step(A=dict(guard=True))
        self.assertEqual([e['seat'] for e in self.log('block')], ['B', 'A'])
        self.assertEqual(len(self.log("steal")), 1)
        self.assertFalse(self.log("fall"))

    def test_chair_miss_costs_speed_and_stamina_once(self):
        self.step(A=dict(move="chair", kick=1))
        for _ in range(3):
            self.step(B=dict(x=6))
        speed = self.a.v
        self.step()
        self.assertEqual(self.log("miss")[0]["contact"], .8)
        self.assertGreaterEqual(speed - self.a.v, 12)
        self.assertAlmostEqual(self.a.stamina, 100-34+4*1.68)
        self.assertFalse(self.log("fall"))

    def test_pan_open_road(self):
        self.a.x, self.b.x = -1.5, 0
        self.step(A=dict(move="pan", kick=1))
        for _ in range(4):
            self.step()
        self.assertAlmostEqual(self.b.x, 5, delta=.25)
        self.assertEqual(self.b.hp, 100)

    def test_pan_hits_a_third_bike(self):
        self.bikes["C"] = engine.Bike("C", 3.4, s=30)
        self.step(A=dict(move="pan", kick=1))
        self.assertEqual({e["seat"] for e in self.log("fall")}, {"B", "C"})
        self.assertEqual(self.a.hits, 1)

    def test_flykick_into_rail(self):
        self.track["rails"].append(dict(start=0,end=500,side=1))
        self.a.x, self.b.x = 4.6, 6.1
        self.step(A=dict(move="flykick", kick=1))
        self.assertEqual(self.log("fall")[0]["cause"], "rail")

    def test_tow_shares_speed_and_ends_at_three_seconds(self):
        self.step(A=dict(move="plunger", kick=1))
        for _ in range(14):
            self.step(A=dict(x=-4), B=dict(x=5,gas=1))
        self.assertTrue(self.a.flags & engine.DRAFT)
        self.assertAlmostEqual(self.b.v, self.a.v, delta=1)
        self.assertLess(self.b.x-self.a.x, 2)
        self.assertEqual(wild.observe(self.a, 2.8)["tow"], "B")
        self.assertNotIn("tow", wild.observe(self.b, 3))

    def test_trap_crossing_is_swept_and_banana_consumed(self):
        for move in wild.TRAPS:
            with self.subTest(move=move):
                self.setUp()
                self.b.s, self.b.x = 24, .3
                self.step(A=dict(move=move,kick=1))
                spin = self.log("spin")[0]
                self.assertTrue(0 < spin["contact"] < .2)
                self.assertLessEqual(self.b.v, 6.1)
                self.assertEqual(self.log("drop")[0]["end"], 6 if move=="oil" else spin["contact"])
                self.step(B=dict(kick=1, boost=True))
                self.assertFalse(self.b.flags & engine.BOOST)
                self.assertFalse(self.b.kick)
                del self.bikes["B"]
                self.bikes["C"] = engine.Bike("C", .3, s=24)
                self.step()
                self.assertEqual(len(self.log("spin")), 2 if move=="oil" else 1)

    def test_flykick_into_oncoming_lane(self):
        self.a.x, self.b.x = 1.5, 0
        self.track["traffic"].append(dict(s=45, v=-19., x=-2.4))
        self.step(A=dict(move="flykick", kick=-1))
        self.step()
        self.assertEqual(self.log("fall")[0]["cause"], "traffic")
        self.assertEqual(self.log("traffic")[0]["seat"], "B")

    def test_oil_spin_invites_a_rear_end_collision_in_same_tick(self):
        self.b.s, self.b.x = 24, .3
        self.bikes["C"] = engine.Bike("C", .3, s=20.5)
        self.step(A=dict(move="oil", kick=1))
        self.assertLess(self.log("spin")[0]["contact"], self.log("bump")[0]["contact"])
        self.assertEqual({e["seat"] for e in self.log("fall")}, {"B", "C"})
