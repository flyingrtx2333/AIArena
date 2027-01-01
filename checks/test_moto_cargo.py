"""Commercial traffic, loose cargo sweeps and stage-local retirement."""
import unittest
from unittest.mock import patch

from checks.test_moto_handling import advance, road
from games.moto import cargo, engine, physics, series


def circuit(**extra):
    return road(mode="wild", world="coast", weather="fog", phase=0,
                arsenal=2, freight=1, wildSeed=3, **extra)


def fixed(kind, s, x, h=None):
    r = cargo.RADII[kind]
    return dict(kind=kind, start=0, end=2, radius=r, frames=[[s, x, h or r, 0]] * 41)


class Freight(unittest.TestCase):
    def test_only_new_wild_stages_add_freight(self):
        models = dict.fromkeys("AB", "local")
        wild = series.options(dict(mode="wild"), models)
        legacy = {k: v for k, v in wild.items() if k != "freight"}
        for rules in (wild, legacy, series.options(dict(mode="race"), models)):
            track = engine.initial(43, list(models), 1, rules=rules)["course"]
            kinds = {c["cargo"] for c in track["traffic"] if "cargo" in c}
            self.assertEqual(kinds, {"fruit", "coil", "drum"} if rules is wild else set())

    def test_only_a_close_fast_pass_displaces_fruit_once(self):
        car = dict(x=5., s=34, v=24, half=4.1, cargo="fruit")
        track = circuit(traffic=[car])
        b = engine.Bike("A", 0, v=55)
        self.assertFalse(advance(track, dict(A=b)))
        self.assertNotIn("spill", car)
        b.x = 3.15
        events = advance(track, dict(A=b), 1)
        self.assertEqual(events[0]["kind"], "spill")
        self.assertGreater(physics.lane_at(car, .4), 5)
        self.assertLess(physics.traffic_at(car, .4)[1], 24)
        advance(track, dict(A=b), 2)
        self.assertEqual(len(track["loads"]), 12)
        self.assertFalse(list(cargo.hazards(track, .3, 0)))
        loads = list(cargo.hazards(track, .8, 0))
        self.assertEqual({l["kind"] for l in loads}, {"melon", "orange"})
        self.assertTrue(all("nextX" in l and "frames" not in l for l in loads))

    def test_truck_overtakes_tips_stops_and_drops_its_actual_load(self):
        for kind, count in (("coil", 2), ("drum", 6)):
            truck = dict(x=-4.84, s=209, v=-24, half=4.1, cargo=kind, handling=1, passing=6.)
            self.assertAlmostEqual(physics.lane_at(truck, 1), -4.84)
            self.assertAlmostEqual(physics.lane_at(truck, 6), -1.12)
            track = circuit(traffic=[truck])
            events = advance(track, dict(A=engine.Bike("A", -.5, v=52)), 30)
            self.assertEqual(events[0]["kind"], "tip")
            self.assertAlmostEqual(physics.lane_at(truck, 12), .77)
            self.assertEqual(physics.traffic_at(truck, 12)[1], 0)
            self.assertEqual([l["kind"] for l in track["loads"]], [kind]*count)
            first = track["loads"][0]
            self.assertGreater(first["frames"][0][2], first["radius"])
            self.assertAlmostEqual(first["frames"][-1][2], first["radius"])

    def test_ground_hit_skids_once_and_airborne_fruit_clears_the_wheels(self):
        for kind in ("orange", "melon", "drum"):
            item = fixed(kind, 4, 1)
            track = circuit(loads=[fixed("melon", 2, 1, 2), item])
            bike = engine.Bike("A", 1)
            hits = advance(track, dict(A=bike))
            self.assertEqual([e["item"] for e in hits if e["kind"] == "scatter"], [1])
            self.assertFalse(bike.out)
            self.assertLess(bike.v, 28)
            self.assertEqual(item["used"], "A")
            self.assertNotIn("used", track["loads"][0])
            self.assertFalse(any(e["kind"] == "scatter" for e in
                                 advance(track, dict(B=engine.Bike("B", 1)), 1)))

    def test_swept_steel_can_hit_multiple_bikes_between_samples(self):
        item = fixed("coil", 1, 4)
        item["frames"][0] = [1, -4, .94, 0]
        self.assertIsNotNone(cargo.crossing(item, 0, .05, 1, 0, 0, 0, .94, .38, 1.55))
        track = circuit(loads=[fixed("coil", 4, 0)])
        bikes = {k: engine.Bike(k, x) for k, x in (("A", -.8), ("B", .8))}
        hits = [e for e in advance(track, bikes) if e["kind"] == "out"]
        self.assertEqual({e["seat"] for e in hits}, set(bikes))
        self.assertTrue(all(e["part"] == "both" and e["cause"] == "coil" for e in hits))

    def test_separated_rider_and_motorcycle_are_independent_targets(self):
        for part, s, x in (("bike", 10, -3), ("rider", 30, 2), (None, 20, 0), (None, 50, 1)):
            frame = [10, -3, .1, 0, 0, 30, 2, .3]
            if s == 50:
                frame[5:8] = [50, 1, 3]
            crash = dict(contact=0, end=2, fps=30, frames=[frame]*61)
            b = engine.Bike("A", 0, crash=crash, fall=10)
            events = []
            cargo.check_wrecks(circuit(loads=[fixed("coil", s, x)]), [(b, crash)], .2, .4,
                               lambda *_, **e: events.append(e))
            self.assertEqual([e["part"] for e in events], [part] if part else [])
            if part:
                self.assertEqual((b.out, b.crash, b.fall, b.v), (.2, None, 0, 0))

    def test_no_respawn_or_points_and_next_stage_is_playable(self):
        seats = list("AB")
        rules = series.options(dict(mode="wild"), dict.fromkeys(seats, "local"))
        state = engine.initial(43, seats, 2, rules=rules, ragdoll=False, reactions=False)
        calls = []

        def decide(k, g):
            calls.append(k)
            return dict(x=g["me"]["x"], gas=1, guard=False, kick=0, boost=False)

        loads = [fixed("coil", 4, b.x) for b in engine.grid(seats, 1).values()]
        with patch.object(engine, "course", side_effect=[circuit(length=100, loads=loads), circuit(length=100)]):
            state, events = engine._run(state, decide, None)
            self.assertEqual(calls, seats)
            self.assertEqual(len([e for e in events if e["kind"] == "out"]), 2)
            for row in state["scores"][0]:
                self.assertEqual((row["points"], row["time"], row["cause"]), (0, None, "coil"))
                self.assertGreaterEqual((len(state["samples"])-1)*state["dt"], row["out"]+2)
            final, _ = engine._run(state, decide, None)
            self.assertTrue(all(row["time"] and not row["out"] for row in final["scores"][1]))
