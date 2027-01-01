"""Deterministic road dynamics. No strategy runtime or external model is needed."""

import unittest
from unittest.mock import patch

from games.moto import engine, physics, rig


def road(**extra):
    return dict(dict(handling=1, bends=[], rails=[], length=500, traffic=[], contacts=[]), **extra)


def advance(track, bikes, tick=0, **actions):
    events = []
    orders = {k: dict(dict(gas=0, x=b.x, kick=0, guard=False, boost=False), **actions.get(k, {}))
              for k, b in bikes.items()}
    engine.advance(track, tick, bikes, orders, events, duels=True, collisions=True)
    return events


class Handling(unittest.TestCase):
    def test_countersteering_takes_time_and_rest_does_not_allow_strafing(self):
        track = road()
        bike = engine.Bike("A", 0)
        samples = []
        for tick in range(6):
            advance(track, dict(A=bike), tick, A=dict(x=6 if tick < 2 else -6))
            samples.append((bike.x, bike.vx))
        self.assertAlmostEqual(samples[0][0], .21)
        self.assertGreater(samples[2][0], samples[1][0])
        self.assertGreater(samples[2][1], 0)
        self.assertLess(samples[4][1], 0)
        for (_, vx), (_, other) in zip(samples, samples[1:]):
            self.assertLessEqual(abs(other - vx), 10.5 * engine.DT + 1e-6)
        stopped = engine.Bike("A", 0, v=0)
        advance(track, dict(A=stopped), A=dict(x=6))
        self.assertEqual((stopped.x, stopped.vx, stopped.s), (0, 0, 0))
        self.assertFalse(track["contacts"])

    def test_weather_grip_crosswind_and_bend_direction(self):
        def ride(track, **action):
            b = engine.Bike("A", 0., s=50, v=64)
            advance(track, dict(A=b), A=action)
            return b

        wet = ride(road(weather="snow", mode="race", phase=1.), x=6)
        dry = ride(road(), x=6)
        self.assertLess(wet.x, dry.x)
        self.assertGreater(ride(road(weather="wind", mode="race", phase=.6)).x, 0)
        for sign in (-1, 1):
            bent = ride(road(bends=[dict(start=0, end=120, angle=sign * .87, safe=47)]))
            self.assertTrue(bent.flags & physics.SKID)
            self.assertLess(bent.v, dry.v)
            self.assertLess(bent.vx * sign, 0)
            self.assertLess(abs(bent.x), .2)

    def test_kick_and_light_contact_keep_both_impact_paths(self):
        track = road()
        a, b = engine.Bike("A", 0), engine.Bike("B", 1.4)
        advance(track, dict(A=a, B=b), A=dict(kick=1))
        self.assertEqual(track["contacts"][0][:4], [0, "B", 0, 1.4])
        self.assertGreater(b.vx, 0)
        self.assertTrue(1.4 < b.x < 2.3)
        track = road()
        a, b = engine.Bike("A", 0, vx=1.8), engine.Bike("B", 1.04, vx=-1.8)
        advance(track, dict(A=a, B=b), A=dict(x=2), B=dict(x=-1))
        left, right = track["contacts"][:2]
        self.assertEqual([left[1], right[1]], ["A", "B"])
        self.assertEqual(left[0], right[0])
        self.assertTrue(0 < left[0] < engine.DT)
        self.assertAlmostEqual(right[3] - left[3], .86)
        self.assertGreater(left[6], left[7])
        self.assertLess(right[6], right[7])
        self.assertGreaterEqual(b.x - a.x, .86 - 1e-5)

    def test_rail_and_traffic_rebound_at_contact_without_relocation(self):
        track = road(rails=[dict(side=1, start=-2, end=40)])
        a = engine.Bike("A", 6.6, vx=4)
        advance(track, dict(A=a))
        knot = track["contacts"][0]
        self.assertEqual(knot[3], physics.EDGE)
        self.assertTrue(knot[6] > 0 > knot[7])
        self.assertLess(a.x, physics.EDGE)
        car = dict(s=5.8, x=4, v=24, half=4.1)
        track = road(traffic=[car])
        b = engine.Bike("B", 4, v=35)
        advance(track, dict(B=b), B=dict(gas=1))
        knot = track["contacts"][0]
        self.assertEqual(knot[3], 4)
        self.assertLess(abs(b.x - car["x"]), .5)
        self.assertLess(b.s + car["half"] + .81, physics.traffic_at(car, engine.DT)[0])
        # The front bumper already passed. Turning into its flank still collides.
        car = dict(s=1., x=-1.54, v=-20.)
        track = road(traffic=[car])
        b = engine.Bike("B", -.1, v=15, vx=-4)
        advance(track, dict(B=b))
        knot = track["contacts"][0]
        self.assertAlmostEqual(knot[3] - car["x"], 1.31)
        self.assertTrue(knot[6] < 0 < knot[7])

    def test_lane_change_stops_with_car_and_resumes_from_rest(self):
        car = dict(s=0, v=24, x=5., change=0., waits=[[1., 24., 4., 60., 8.]])
        track = road(traffic=[car])
        physics.prepare_traffic(track)
        self.assertEqual(physics.lane_at(car, 4.), physics.lane_at(car, 8.))
        self.assertLess(physics.lane_at(car, 9.), physics.lane_at(car, 8.))

    def test_waiting_car_remains_stopped_during_second_crash(self):
        # A previous crash put the lead car just 0.4 s from pulling away.
        car = dict(s=2814, x=-1.64, v=-26, model=2, paint=5,
                   waits=[[34., -26., 36.68515384615384, 1895.093, 42.2]])
        track = road(length=3200, timeLimit=120, traffic=[car])
        physics.prepare_traffic(track)
        bike = engine.Bike("D", 1.141, s=1883.6008, v=22., vx=-2., hp=0)
        events = []
        with rig.Solver(soft=True) as solver:
            engine.advance(track, 209, dict(D=bike), dict(D=dict(
                x=1., gas=0, kick=0, guard=False, boost=False)), events, duels=True,
                collisions=True, solver=solver)
            snapshot = solver.launches["D"]["queue"][0]["car"]
            self.assertEqual(snapshot["waits"], car["waits"])
        self.assertEqual(physics.traffic_at(car, 46.), (1895.093, 0.))
        self.assertLess(abs(bike.crash["frames"][-1][5] - 1883.6008), 15.)

    def test_service_requires_a_controlled_stop(self):
        track = road(mode="endurance", weather="snow", phase=0., pits=[100])
        a = engine.Bike("A", 3.5, s=100, hp=48)
        self.assertFalse(advance(track, dict(A=a), A=dict(pit=True)))
        self.assertTrue(28 < a.v < 32 and 3.5 < a.x < 4.)
        self.assertEqual(a.hp, 48)
        for tick in range(1, 40):
            events = advance(track, dict(A=a), tick)
            if events:
                break
        self.assertEqual(events[0]["kind"], "pit")
        self.assertAlmostEqual(a.service - events[0]["t"], 4.)
        self.assertAlmostEqual(a.x, 6.45, delta=.06)
        self.assertEqual((a.v, a.vx, a.hp), (0, 0, 100))

    def test_only_new_races_expose_velocity_and_exact_finish(self):
        for enabled in (False, True):
            state = engine.initial(61, list("AB"), 1, handling=enabled, ragdoll=False)
            opening = engine.opening_view(state, "A")
            self.assertEqual("handling" in opening, enabled)
            for view in [opening["me"], *opening["others"]]:
                self.assertEqual("vx" in view, enabled)
            with patch.object(engine, "course", return_value=dict(length=8, bends=[], traffic=[])):
                result, _ = engine._run(state, lambda k, g: dict(
                    x=g["me"]["x"], gas=1, kick=0, boost=False, guard=False), None)
            self.assertEqual(len(result["samples"][0][0]), 8 if enabled else 7)
            self.assertEqual("contacts" in result["course"], enabled)
            if enabled:
                self.assertEqual(result["samples"][0][0][7], 0)
                a, b = result["course"]["contacts"]
                self.assertEqual((a[2], b[2]), (8, 8))
                self.assertTrue(engine.DT < a[0] < 2 * engine.DT)
                self.assertEqual(len(a), 8)


class MovingTraffic(unittest.TestCase):
    def test_off_centre_impact_changes_line_and_policy_clearance_only_after_contact(self):
        car = dict(s=8., x=-1.64, v=-20., handling=1)
        track = road(impact=1, traffic=[car])
        events = advance(track, dict(A=engine.Bike("A", -.9, v=41)))
        hit = next(e for e in events if e["kind"] == "traffic")
        self.assertEqual(physics.lane_at(car, hit["contact"]), car["x"])
        self.assertNotEqual(physics.lane_at(car, .2), car["x"])
        self.assertGreater(physics.clearance(car, .2), 1.31)
        views = engine.grid_views(dict(B=engine.Bike("B", 1)), 1, True, True)
        view = engine.observation(track, 1, 1, views, "B")
        seen = view["traffic"][0]
        self.assertEqual(seen["x"], round(physics.lane_at(car, .2), 4))
        self.assertEqual(seen["nextX"], round(physics.lane_at(car, 1.2), 3))
        self.assertGreater(seen["clearance"], 1.31)
        self.assertNotEqual(seen["vx"], 0.)
        self.assertNotIn("kicks", seen)
        self.assertEqual(physics.lane_at(car, 5), car["x"])
        del track["impact"]
        self.assertEqual(set(engine.observation(track, 1, 1, views, "B")["traffic"][0]), {"x", "s", "v"})

    def test_pileup_hits_moving_estate_and_later_recoil_preserves_the_past(self):
        # Following rider on the bridge. No primary collision or parked queue.
        car = dict(s=5.23, x=-1.64, v=-8., model=1, handling=1)
        track = road(traffic=[car], impact=1)
        bike = engine.Bike("D", -2.38, v=44)
        with rig.Solver() as solver:
            crash = solver.launch(track, physics.Motion(bike, 44, 0), "pileup", 1, 36, 0)
            self.assertIn(0, solver.launches["D"]["queue"])
            bike.crash = crash
            before = crash["frames"]
            physics.recoil(car, .08, .6, 7, -.4, 2.25)
            solver.refresh([bike], [car], .08, .2)
            self.assertEqual(before[:3], crash["frames"][:3])
            self.assertNotEqual(before[12], crash["frames"][12])
            for i, row in enumerate(crash["frames"]):
                t = i / 30
                s, _ = physics.traffic_at(car, t)
                lane = physics.lane_at(car, t)
                for z, x, y in [(row[0], row[1], row[8] + .48), (row[5], row[6], row[14] / 1000)]:
                    self.assertFalse(abs(z - s) < 1. and abs(x - lane) < .8 and y < 1.68)
