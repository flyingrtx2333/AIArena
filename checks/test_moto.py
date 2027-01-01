"""Real SQLite and isolated QuickJS. The provider transport is replaced before every model test."""

import base64
import importlib.util
import json
import math
import struct
import sys
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena import application
from aiarena.http import games
from aiarena.matches import history_store
from aiarena.matches.arcade import TurnPaused
from aiarena.matches.strategy_sandbox import BadStrategy, ScriptError
from aiarena.models import connections, usage_audit
from aiarena.models.catalog import MODELS
from aiarena.paths import ROOT
from games.moto import engine, physics, policies, rig, series
from games.moto.runner import MotoManager


HAS_JS = sys.platform == "darwin" and all(importlib.util.find_spec(name) for name in ("quickjs", "numpy"))
GO = dict(x=0, gas=1, kick=0, guard=False, boost=False)
CODE = "function decide(g){return {x:g.me.x,gas:1,boost:g.me.nitro>=4}}"


class Race(unittest.TestCase):
    def test_duels_tail_guard_and_recovery(self):
        road = dict(length=500, bends=[])
        a, b = engine.Bike("A", 1), engine.Bike("B", 3.4, s=39)
        engine.advance(road, 0, dict(A=a, B=b), dict(A=dict(GO, x=1), B=dict(GO, x=3.4)), [], duels=True)
        self.assertTrue(a.flags & engine.DRAFT)
        for tick in range(1, 7):
            engine.advance(road, tick, dict(A=a), dict(A=dict(GO, x=1)), [], duels=True)
            self.assertEqual(bool(a.flags & engine.DRAFT), tick <= 5)
        bikes = engine.grid("AB", 1)
        events = []
        actions = dict(A=dict(GO, x=2.41, kick=1), B=dict(GO, x=3.99, guard=True))
        for tick in range(7):
            engine.advance(road, tick, bikes, actions, events, duels=True)
        self.assertEqual([v["kind"] for v in events], ["block", "kick"])
        self.assertEqual(bikes["B"].hp, 85)
        self.assertEqual(engine.grid_views(bikes, 7, True)["B"]["guardCooldown"], .6)
        self.assertEqual(engine.grid_views(bikes, 10, True)["B"]["guardCooldown"], 0)

    def test_duel_memory_is_causal_per_opponent_and_persists_only_totals(self):
        start = engine.initial(12, list("ABC"), 3)
        seen = {}
        def decide(k, g):
            if g["t"] in (0, .2, 6.2, 6.4):
                seen[k, g["t"]] = g
            return dict(GO, x=g["me"]["x"], kick=int(k == "A" and g["t"] == 0))
        result, _ = engine.run(start, decide)
        self.assertEqual(seen["B", 0]["recent"], [])
        self.assertEqual(seen["B", 0]["rivals"]["A"]["taken"], 0)
        self.assertEqual(seen["A", .2]["rivals"]["B"]["hits"], 1)
        self.assertEqual(seen["B", .2]["recent"][0]["seat"], "A")
        self.assertEqual(seen["C", .2]["recent"], [])
        self.assertTrue(seen["B", 6.2]["recent"])
        self.assertFalse(seen["B", 6.4]["recent"])
        self.assertEqual(start["rivals"]["B"]["A"]["taken"], 0)
        engine.run(json.loads(json.dumps(result)), decide)
        self.assertEqual(seen["B", 0]["recent"], [])
        self.assertEqual(seen["B", 0]["rivals"]["A"]["taken"], 1)
        self.assertEqual(seen["B", 0]["points"]["A"], result["riders"]["A"]["points"])
        classic = engine.initial(12, list("ABC"), 3, duels=False)
        legacy, _ = engine.run(classic, decide)
        self.assertNotIn("rivals", legacy)
        self.assertNotIn("guardCooldown", seen["B", 0]["me"])
        self.assertEqual(legacy["samples"][1][1][3], 66)

    def test_kicks_are_simultaneous_and_block_precedes_kick(self):
        track = dict(bends=[], barriers=[], length=150)
        for reverse in (False, True):
            for block in (False, True):
                bikes = engine.grid("AB", 1)
                if reverse:
                    bikes = dict(reversed(bikes.items()))
                actions = {"A": dict(GO, kick=1), "B": dict(GO, kick=-1, guard=block, boost=True)}
                events = []
                engine.advance(track, 0, bikes, actions, events)
                self.assertEqual([bikes[k].hp for k in "AB"], [100, 100] if block else [66, 66])
                self.assertEqual([e["kind"] for e in events], ["block"] if block else ["kick", "kick"])
                self.assertFalse(bikes["B"].flags & engine.BOOST)
                self.assertEqual(bikes["A"].cooldown, 5)

    def test_oncoming_car_crossing_slipstream_and_fall_recovery(self):
        track = dict(bends=[], traffic=[dict(s=11, x=-1.64, v=-26)], length=300)
        a, b = engine.Bike("A", -1.64, hp=12), engine.Bike("B", -1.64, s=10)
        actions = dict.fromkeys("AB", dict(GO, x=-1.64))
        events = []
        engine.advance(track, 0, {"A": a, "B": b}, actions, events)
        self.assertTrue(a.flags & engine.DRAFT)
        self.assertEqual((a.hp, b.hp, a.fall), (0, 100, 8))
        self.assertEqual([e["kind"] for e in events], ["traffic", "fall"])
        self.assertTrue(0 < events[0]["contact"] < engine.DT)
        for i in range(1, 9):
            engine.advance(track, i, {"A": a}, {}, events)
        self.assertEqual((a.hp, a.fall), (100, 0))

    def test_high_speed_contact_uses_lane_at_crossing_including_finish_approach(self):
        for distance, hit in [(7, True), (22, False)]:
            bike = engine.Bike("A", -1, s=90, v=78)
            car = dict(s=bike.s + distance, x=-1.64, v=-26)
            track = dict(length=108, bends=[], traffic=[car])
            view = engine.observation(track, 1, 0, {"A": bike.view()}, "A")
            self.assertEqual(view["traffic"], [car])
            events = []
            engine.advance(track, 0, {"A": bike}, {"A": dict(GO, x=1)}, events)
            self.assertEqual(bike.hp, 52 if hit else 100)
            self.assertEqual(bool(events), hit)
            if hit:
                crash, = events
                self.assertAlmostEqual(car["s"] + car["v"] * crash["contact"] - crash["s"], 3.15, places=2)
                self.assertGreater(bike.s, crash["s"])
                self.assertEqual(crash["side"], 1)

    def test_traffic_is_replayable_and_limited_to_the_left_lanes(self):
        road = engine.course(6314, 1)
        self.assertEqual(road, engine.course(6314, 1))
        self.assertNotIn("barriers", road)
        self.assertTrue(all(c["x"] < 0 and c["v"] < 0 for c in road["traffic"]))
        bikes = engine.grid("ABCDEFGH", 1)
        self.assertTrue(all(0 < b.x < 6 for b in bikes.values()))
        views = {k: b.view() for k, b in bikes.items()}
        car = road["traffic"][0]
        for tick in (0, 1, 5):
            obs = engine.observation(road, 1, tick, views, "A")
            self.assertEqual(obs["traffic"][0]["s"], car["s"] + tick * engine.DT * car["v"])
            self.assertTrue(all(0 <= p["s"] <= 320 for p in obs["traffic"]))
        events = []
        for tick in range(24):
            engine.advance(road, tick, {"A": bikes["A"]}, {"A": dict(GO, x=2)}, events)
        self.assertFalse(any(e["kind"] == "traffic" for e in events))

    def test_long_stages_extend_original_courses_and_keep_old_cups(self):
        for stage, (length, sprint) in enumerate(zip((3200, 3600, 4000), (1850, 2110, 2360)), 1):
            old = engine.course(6727, stage, extended=False)
            new = engine.course(6727, stage)
            self.assertEqual((new["length"], old["length"]), (length, sprint))
            self.assertEqual(new["sun"], old["sun"])
            for field in ("traffic", "bends"):
                self.assertGreater(len(new[field]), len(old[field]))
                self.assertEqual(new[field][:len(old[field])], old[field])
            self.assertGreater(new["traffic"][-1]["s"], length + 26 * 120)
            self.assertGreater(new["bends"][-1]["start"], sprint)
        for extended, length, limit in ((True, 3200, 120), (False, 1850, 75)):
            config = dict(duels=True, collisions=True, reactions=True)
            if extended:
                config["extended"] = True
            state = MotoManager.new_state(6727, list("AB"), 3, **config)
            view = engine.opening_view(state, "A")
            self.assertEqual(view["length"], length)
            self.assertEqual(view.get("timeLimit"), limit if extended else None)
            self.assertIn(f"{limit}秒", policies.rules(view))

    def test_ties_and_timeout(self):
        state = engine.initial(33, list("AB"), 1)
        flat = dict(bends=[], barriers=[], length=100)
        with patch.object(engine, "course", return_value=flat):
            finish, _ = engine.run(state, lambda k, g: dict(GO, x=g["me"]["x"]))
            self.assertEqual(finish["result"], "并列")
            self.assertEqual([r["points"] for r in finish["scores"][0]], [25, 25])
            flat["length"] = 1300
            slow, _ = engine.run(state, lambda *_: dict(GO, gas=-1))
            self.assertEqual([r["points"] for r in slow["scores"][0]], [0, 0])
            self.assertEqual(slow["riders"]["B"]["time"], 120)
            sprint = engine.initial(33, list("AB"), 1, extended=False)
            old, _ = engine.run(sprint, lambda *_: dict(GO, gas=-1))
            self.assertEqual(old["riders"]["B"]["time"], 75)

    def test_eight_rider_six_stage_cup_scores_all_finishes(self):
        state = engine.initial(6314, list("ABCDEFGH"), 6)
        for stage in range(1, 7):
            # Return to the starting lane after a skid instead of steering
            # into oncoming traffic for the rest of the stage.
            lanes = engine.grid(state["seats"], stage)
            state, events = engine.run(state, lambda k, g: dict(GO, x=lanes[k].x))
            self.assertEqual(len(state["samples"][-1]), 8)
            self.assertEqual(state["course"]["kind"], (stage - 1) % 3)
            self.assertEqual(bool(state["result"]), stage == 6)
            self.assertEqual(sum(e["kind"] == "finish" for e in events), 8)
        for k in state["seats"]:
            rows = [r for stage in state["scores"] for r in stage if r["seat"] == k]
            self.assertEqual(state["riders"][k]["points"], sum(engine.POINTS[r["place"]-1] for r in rows))
            self.assertAlmostEqual(state["riders"][k]["time"], sum(r["time"] for r in rows))

    def test_fault_retires_only_author_and_host_error_pauses(self):
        state = engine.initial(88, list("AB"), 1)

        def decide(seat, view):
            if seat == "A" and view["t"] >= 2:
                raise ScriptError("策略未返回指令")
            return GO

        end, events = engine.run(state, decide)
        self.assertEqual(end["winner"], "B")
        self.assertEqual(end["riders"]["A"]["points"], 0)
        self.assertEqual([e["seat"] for e in events if e["kind"] == "fault"], ["A"])
        with patch.object(policies, "execute", side_effect=BadStrategy("编程沙盒不可用")):
            with self.assertRaises(TurnPaused):
                MotoManager.simulate(state, {"A": CODE, "B": CODE})

    def test_observation_contains_only_public_kinematics_and_upcoming_road(self):
        track = engine.course(9271, 1)
        bikes = engine.grid("ABCDEFGH", 2)
        views = {k: b.view() for k, b in bikes.items()}
        obs = engine.observation(track, 2, 1, views, "G")
        self.assertEqual(len(obs["others"]), 7)
        self.assertEqual(set(obs), {"me", "others", "bends", "barriers", "traffic", "stage", "t", "length",
                                    "timeLimit"})
        self.assertEqual(obs["timeLimit"], 120)
        self.assertNotIn("kick", str(obs))
        self.assertTrue(all(b["start"] <= 320 for b in obs["bends"]))
        self.assertEqual(obs["barriers"], [])
        self.assertNotEqual(engine.course(9271, 2), track)
        self.assertEqual(engine.course(9271, 1), track)


class CollisionPhysics(unittest.TestCase):
    def test_soft_shell_yields_rebounds_and_remembers_the_previous_impact(self):
        def displacements(key):
            return {i: math.hypot(x, y, z)
                    for i, x, y, z in struct.iter_unpack("<Hhhh", base64.b64decode(key[1]))}

        with rig.Solver(soft=True) as solver:
            light = solver.car_contact(0, 0, 1, .67, 6)
            hard = solver.car_contact(1, 0, 1, .67, 42)
            self.assertGreater(light, hard)
            first = solver.cars["1"]
            self.assertEqual(first["cells"], 990)
            self.assertEqual(first["keys"][0], [1, ""])
            peak = max(max(displacements(k).values(), default=0) for k in first["keys"])
            rest = max(displacements(first["keys"][-1]).values())
            self.assertGreater(peak, rest)
            self.assertGreater(rest, 160)
            self.assertLess(max(displacements(solver.cars["0"]["keys"][-1]).values()), 40)
            self.assertEqual(solver.front_delta(1, .9, .67), 0)
            self.assertLess(solver.front_delta(1, 1.3, .67), -.15)
            self.assertGreater(solver.front_delta(1, 1.3, -.67), -.03)
            solver.car_contact(1, 0, 1.7, .67, 36)
            keys = solver.cars["1"]["keys"]
            self.assertEqual(keys[:len(first["keys"])], first["keys"])
            self.assertEqual(keys[len(first["keys"])][1], first["keys"][-1][1])
            self.assertGreater(max(displacements(keys[-1]).values()), rest)

    def test_soft_contacts_contribute_to_vehicle_recoil_and_record_ground_strikes(self):
        car = dict(s=17, v=-26, x=-1.64, model=1)
        road = dict(bends=[], length=550, traffic=[car], rails=[])
        events = []
        with rig.Solver(soft=True) as solver:
            engine.advance(road, 0, {"A": engine.Bike("A", -1.64, v=61)}, {"A": dict(GO, x=-1.64)},
                           events, duels=True, collisions=True, solver=solver)
            result = solver.deformation(events)
        impact = result["cars"]["0"]["contacts"][0]
        self.assertAlmostEqual(car["impulses"][0][1],
                               (1 + impact["rebound"]) * 285 / 2085 * events[0]["strength"], places=3)
        bike = result["bikes"]["A"]
        self.assertEqual(bike["cells"], 120)
        self.assertGreater(len(bike["contacts"]), 1)
        self.assertEqual(bike["keys"][0][0], events[0]["contact"])
        legacy = MotoManager.new_state(100, ["A", "B"], 1, duels=True, collisions=True,
                                       reactions=True, ragdoll=True)
        self.assertNotIn("soft", legacy)

    @staticmethod
    def crash(x, speed=61):
        car = dict(s=17, v=-26, x=-1.64)
        road = dict(bends=[], length=550, traffic=[car], rails=[])
        rider = engine.Bike("A", x, v=speed)
        events = []
        engine.advance(road, 0, {"A": rider}, {"A": dict(GO, x=x)}, events, duels=True, collisions=True)
        return rider, events, car

    def test_swept_glance_versus_head_on_reaction_and_no_tunnelling(self):
        self.assertFalse(self.crash(-.32)[1])
        skim, events, _ = self.crash(-.35)
        self.assertEqual([e["kind"] for e in events], ["traffic"])
        self.assertGreater(skim.hp, 60)
        self.assertGreater(skim.x, -.35)
        b, (hit, fall), car = self.crash(-1.64)
        self.assertEqual(fall["cause"], "traffic")
        self.assertEqual(fall["contact"], hit["contact"])
        self.assertLess(hit["contact"], engine.DT)
        self.assertAlmostEqual(car["s"] + hit["contact"] * car["v"] - hit["s"], 3.15, places=3)
        self.assertGreater(physics.traffic_at(car, .25)[1], car["v"])
        self.assertEqual(physics.traffic_at(car, 3)[1], car["v"])
        self.assertEqual(b.hp, 0)
        rows = fall["frames"]
        self.assertGreater(max(row[7] for row in rows), 3)
        self.assertGreater(rows[-1][5] - rows[-1][0], 8)
        self.assertEqual(rows[-1][2:3] + rows[-1][7:], [0, 0])
        self.assertGreater(len(fall["strikes"]), 1)
        self.assertTrue(all(row[2] >= 0 and row[7] >= 0 for row in rows))
        self.assertLess(fall["land"], fall["run"])
        self.assertLess(fall["run"], fall["lift"])
        self.assertLess(fall["mount"] + fall["contact"], fall["end"])
        self.assertEqual(self.crash(-1.64)[1][1], fall)

    def test_rail_normal_speed_kick_and_open_shoulder(self):
        for side in (-1, 1):
            for x, guarded, eject in ((6., True, False), (5.7, True, True), (5.7, False, False)):
                b = engine.Bike("B", x * side, v=58)
                a = engine.Bike("A", 4.5 * side, v=58)
                events = []
                road = dict(bends=[], length=500, rails=[dict(start=0, end=60, side=side)] if guarded else [])
                controls = dict(A=dict(GO, x=a.x, kick=side), B=dict(GO, x=6 * side))
                engine.advance(road, 0, dict(A=a, B=b), controls, events, duels=True, collisions=True)
                self.assertEqual(events[1]["kind"], "rail" if guarded else "shoulder")
                self.assertEqual(events[1]["side"], -side)
                self.assertAlmostEqual(events[1]["x"], physics.EDGE * side)
                self.assertLess(b.x * side, physics.EDGE)
                self.assertEqual(bool(b.fall), eject)
                if eject:
                    self.assertEqual(events[2]["cause"], "rail")
                    self.assertEqual(events[2]["side"], -side)

    def test_swept_motorcycle_contacts_transfer_momentum_symmetrically(self):
        def run(order, speed):
            bikes = dict(A=engine.Bike("A", 2, v=speed), H=engine.Bike("H", 2, s=3, v=30))
            events = []
            engine.advance(dict(length=500, bends=[], rails=[]), 0, {k: bikes[k] for k in order},
                           dict.fromkeys(order, dict(GO, x=2)), events, duels=True, collisions=True)
            return engine.pack(bikes), events
        (a, h), events = run("AH", 40)
        self.assertGreater(h[2], a[2])
        self.assertGreaterEqual(h[0] - a[0], 1.92)
        self.assertEqual([e["kind"] for e in events], ["bump"])
        self.assertEqual(run("HA", 67), run("AH", 67))
        self.assertEqual([e["cause"] for e in run("AH", 67)[1] if e["kind"] == "fall"], ["bump", "bump"])

    def test_unmounted_bike_cannot_score_or_act_and_remount_starts_at_rest(self):
        b = engine.Bike("A", 2, s=99, v=51, hp=12)
        a = engine.Bike("H", .9, s=99, v=51)
        events = []
        road = dict(bends=[], length=100, rails=[])
        engine.advance(road, 0, dict(A=b, H=a), dict(A=dict(GO, x=2), H=dict(GO, x=.9, kick=1)),
                       events, duels=True, collisions=True)
        self.assertEqual(b.crash["cause"], "kick")
        self.assertGreater(b.s, road["length"])
        count = b.fall
        for tick in range(1, count + 1):
            engine.advance(road, tick, dict(A=b), {}, events, duels=True, collisions=True)
            self.assertIsNone(b.finish)
            self.assertEqual(b.fall, count - tick)
        self.assertEqual((b.hp, b.v, b.flags, b.crash), (100, 0, 0, None))
        engine.advance(road, count + 1, dict(A=b), dict(A=GO), events, duels=True, collisions=True)
        self.assertEqual(b.finish, events[1]["end"])

    def test_pileup_changes_the_winner_only_for_new_races(self):
        def race(enabled):
            start = engine.initial(197, list("ABC"), 1, ragdoll=enabled)
            grid = dict(A=engine.Bike("A", 2, s=85, v=45, hp=0), B=engine.Bike("B", 2, s=77, v=63),
                        C=engine.Bike("C", -3, s=50, v=43))
            seen = []

            def decide(k, view):
                if view.get("wrecks"):
                    seen.extend(view["wrecks"])
                return dict(GO, x=view["me"]["x"])

            with patch.object(engine, "course", return_value=dict(length=400, bends=[], traffic=[])), \
                    patch.object(engine, "grid", return_value=grid):
                state, events = engine.run(start, decide)
            return state["winner"], events, seen

        winner, events, seen = race(True)
        self.assertEqual(winner, "C")
        self.assertEqual([e["cause"] for e in events if e["kind"] == "fall"], ["kick", "pileup"])
        hit = next(e for e in events if e["kind"] == "pileup")
        self.assertEqual((hit["seat"], hit["other"]), ("B", "A"))
        self.assertTrue(0 < hit["contact"] < .2)
        self.assertEqual({w["seat"] for w in seen}, {"A", "B"})
        self.assertTrue(all(set(w) == {"seat", "s", "x", "remaining"} for w in seen))
        old, events, seen = race(False)
        self.assertEqual(old, "B")
        self.assertFalse(seen)
        self.assertFalse(any(e["kind"] == "pileup" for e in events))

    def test_rig_resolves_secondary_impulse_without_changing_earlier_samples(self):
        b = engine.Bike("A", -1.64, v=61)
        with rig.Solver() as solver:
            events = []
            road = dict(bends=[], length=550, traffic=[dict(s=17, v=-26, x=-1.64)], rails=[])
            engine.advance(road, 0, dict(A=b), dict(A=dict(GO, x=b.x)), events,
                           duels=True, collisions=True, solver=solver)
            c = b.crash
            self.assertIs(c, events[-1])
            before = c["frames"]
            self.assertTrue(all(len(r) == 56 for r in before))
            self.assertGreater(max(r[7] for r in before), 1.6)
            self.assertTrue(all(abs(math.hypot(*r[i:i+4]) - 10000) < 1.1
                                for r in before for i in (9, 16, 20, 36, 52)))
            self.assertGreater(len({tuple(r[24:30]) for r in before}), 20)
            solver.hit(b, c["contact"] + .6, 1660, .8, .6)
            self.assertEqual(before[:19], c["frames"][:19])
            self.assertNotEqual(before[-1][:2], c["frames"][-1][:2])
            self.assertIsNone(physics.wreck_contact(physics.Motion(b, 50, 0), c,
                                                    c["contact"] + c["lift"] + .01, .2))

    def test_running_pilot_redirects_to_new_landing_without_a_second_get_up(self):
        b = engine.Bike("A", 1, s=200, v=46)
        with rig.Solver() as solver:
            b.crash = solver.launch(dict(rails=[]), physics.Motion(b, 46, 0), "kick", 1, 8, 1)
            c = b.crash
            before = c["frames"]
            run, lift, rise = c["run"], c["lift"], c["rise"]
            hit = (run + lift) / 2
            solver.hit(b, 1 + hit, 1750, 1, 0)
            self.assertEqual((c["rise"], c["run"]), (rise, run))
            self.assertEqual(c["redirects"][0]["at"], round(hit, 5))
            self.assertEqual(c["redirects"][0]["lift"], lift)
            self.assertGreater(c["lift"], lift)
            self.assertEqual(c["frames"][:len(before)], before)
            self.assertNotEqual(c["frames"][-1][:2], before[-1][:2])
            self.assertEqual(c["frames"][-1][5:7], before[-1][5:7])

    def test_pilot_can_land_on_bike_without_a_ground_contact(self):
        # Off-centre pickup impact near the landing in course 6603.
        bike = engine.Bike("A", -.571, s=1208.892387886059)
        m = physics.Motion(bike, -4.293298469672807, 0)
        road = dict(rails=[dict(start=1158, end=1326, side=1)])
        car = dict(v=-26, model=2, x=-1.64, impulses=[[34.38299, 5.19615]])
        with rig.Solver() as solver:
            c = solver.launch(road, m, "traffic", 1, 36.8675882181585, 34.38299, car)
        self.assertTrue(0 < c["land"] < c["rise"] < c["run"] < c["lift"])
        self.assertGreater(c["frames"][-1][7], .4)
        self.assertIn(c["rest"], ("left", "right"))

    def test_saved_versions_keep_their_rules_and_six_stage_results(self):
        state = MotoManager.new_state(6314, list("ABCDEFGH"), 6, duels=True)
        view = engine.opening_view(state, "A")
        self.assertNotIn("rails", view)
        self.assertIn("1.6秒", policies.rules(view))
        for _ in range(6):
            state, events = engine.run(state, lambda k, g: dict(GO, x=g["me"]["x"]))
            self.assertEqual(sum(e["kind"] == "finish" for e in events), 8)
            self.assertNotIn("collisions", state)
        current = engine.opening_view(engine.initial(6314, ["A", "C"], 1), "A")
        old = MotoManager.new_state(6314, ["A", "C"], 1, duels=True, collisions=True)
        self.assertNotIn("wrecks", engine.opening_view(old, "A"))
        self.assertEqual(current["wrecks"], [])
        self.assertIn("g.wrecks", policies.rules(current))
        self.assertTrue(current["rails"])
        self.assertIn("g.rails", policies.rules(current))
        self.assertNotIn("1.6秒", policies.rules(current))


class RoadReactions(unittest.TestCase):
    def test_traffic_waits_for_pickup_and_followers_keep_their_distance(self):
        lead = dict(s=160, x=-1.64, v=-20)
        tail = dict(lead, s=192)
        clear = dict(lead, x=-4.84)
        track = dict(traffic=[lead, tail, clear], timeLimit=120)
        crash = dict(frames=[[108, -1, 0, 0, 0, 99, 0]], contact=0, rise=2, end=9)
        rider = engine.Bike("A", -1, s=108, crash=crash)
        for tick in range(65):
            t = tick * physics.DT
            physics.avoid(track, {"A": rider} if t < 9 else {}, t)
            s, v = physics.traffic_at(lead, t)
            self.assertGreaterEqual(physics.traffic_at(tail, t)[0] - s, 6.99)
            if 2 <= t < 9:
                self.assertGreaterEqual(s, 115)
            if 4 <= t < 9:
                self.assertEqual(v, 0)
        self.assertNotIn("waits", clear)
        self.assertEqual(physics.traffic_at(lead, 15)[1], -20)
        for car in (lead, tail):
            self.assertEqual(len(car["waits"]), 1)
            begin, _, stop, _, leave = car["waits"][0]
            for t in (begin, stop, leave):
                before = physics.traffic_at(car, t - 1e-6)
                after = physics.traffic_at(car, t + 1e-6)
                for a, b in zip(before, after):
                    self.assertAlmostEqual(a, b, places=4)

    def test_overlapping_pickups_move_stop_line_and_extend_an_existing_hold(self):
        car = dict(s=146, x=-1.64, v=-20)
        zones = [(71, 98, -3, 1, 1, 9), (101, 120, -3, 1, 2, 7)]
        blocked = physics.blocked_intervals(zones, car["x"])
        self.assertEqual(blocked, [(71, 120, 1, 9)])
        self.assertTrue(physics.give_way(car, None, blocked, 0))
        history = physics.traffic_at(car, 1)
        self.assertTrue(physics.give_way(car, None, [(80, 120, 4, 12)], 4))
        self.assertEqual(physics.traffic_at(car, 1), history)
        self.assertEqual(physics.traffic_at(car, 11), (120, 0))
        self.assertLess(physics.traffic_at(car, 13)[0], 120)

    def test_avoidance_uses_snapshot_and_propagates_to_the_follower(self):
        lead = dict(s=38, x=-1.64, v=-26)
        tail = dict(lead, s=70)
        road = dict(length=300, bends=[], rails=[], traffic=[lead, tail], reactions=True)
        rider = engine.Bike("H", -1.3, s=0, v=39)
        physics.avoid(road, {"H": rider}, 0)
        self.assertEqual(lead["horn"], "H")
        self.assertNotIn("brake", tail)
        physics.avoid(road, {}, .4)
        self.assertEqual(tail["brake"], .4)
        self.assertNotIn("horn", tail)
        self.assertEqual(physics.traffic_at(lead, -.1), (40.6, -26))
        self.assertAlmostEqual(physics.lane_at(lead, .8), -2.18)
        self.assertAlmostEqual(physics.traffic_at(lead, .6)[1], -21.2)
        self.assertEqual(physics.traffic_at(lead, 3)[1], -26)
        self.assertAlmostEqual(physics.lane_at(lead, 3), -1.64)
        view = engine.observation(road, 1, 4, {"H": rider.view()}, "H")
        self.assertEqual(view["traffic"][0]["x"], -2.18)
        self.assertIn("推车", policies.rules(view))
        self.assertNotIn("horn", view["traffic"][0])

    def test_pre_reaction_policy_and_race_keep_their_original_contract(self):
        state = MotoManager.new_state(6318, list("AB"), 1, duels=True, collisions=True)
        self.assertNotIn("reactions", state)
        self.assertNotIn("推车", policies.rules(engine.opening_view(state, "A")))
        final, events = engine.run(state, lambda k, g: dict(GO, x=-1.64))
        self.assertFalse(any("brake" in car for car in final["course"]["traffic"]))
        self.assertFalse(any("ignition" in e or e["kind"] == "brace" for e in events))

    def test_boot_save_and_unrecoverable_wobble(self):
        road = dict(length=200, bends=[dict(start=0, end=100, angle=.87, safe=52)],
                    rails=[], reactions=True)
        b = engine.Bike("A", 1, s=50, v=64)
        events = []
        engine.advance(road, 0, dict(A=b), dict(A=dict(GO, x=1)), events, duels=True, collisions=True)
        self.assertEqual(events[0]["kind"], "brace")
        self.assertIsNone(b.crash)
        self.assertGreater(b.x, -.01)
        b.shake = 1.5
        engine.advance(road, 1, dict(A=b), dict(A=dict(GO, x=b.x)), events, duels=True, collisions=True)
        self.assertEqual(b.crash["cause"], "wobble")
        self.assertEqual(b.shake, 0)

    def test_late_rail_crash_scores_on_the_push_not_the_unattended_bike(self):
        state = engine.initial(242, list("AB"), 1)
        # A recent impact is carrying A towards the right rail near the line.
        line = state["course"]["length"]
        start = dict(A=engine.Bike("A", 6.3, s=line - 12, v=19, recoil=13.6, brace_until=10),
                     B=engine.Bike("B", 3.3, s=line - 34, v=21))
        with patch.object(engine, "grid", return_value=start):
            frame, events = engine.run(state, lambda k, g: dict(GO, x=min(6, g["me"]["x"]), gas=0))
        crash = next(e for e in events if e["kind"] == "fall")
        self.assertEqual(crash["cause"], "rail")
        self.assertGreater(crash["cross"], crash["push"])
        winner, pushed = frame["scores"][0]
        self.assertEqual((winner["seat"], winner["points"]), ("B", 25))
        self.assertEqual((pushed["seat"], pushed["points"], pushed["time"]), ("A", 18, crash["cross"]))
        self.assertEqual(frame["samples"][-1][0][0], frame["course"]["length"])
        self.assertEqual(frame["samples"][-1][0][3], 0)

    def test_restart_and_unpowered_finish_have_distinct_clocks(self):
        road = dict(length=500, bends=[], traffic=[], rails=[], reactions=True)
        b = engine.Bike("A", 1, v=21, s=42)
        m = physics.Motion(b, 21, 5)
        light, hard = (physics.tumble(road, m, "rail", -1, n, 0) for n in (6, 15))
        self.assertLess(light["run"], hard["run"])
        self.assertEqual([len(c["ignition"]) for c in [light, hard]], [1, 2])
        self.assertGreater(hard["end"], hard["ignition"][-1])
        road["length"] = 50
        c = b.crash = physics.tumble(road, m, "rail", -1, 15, 0)
        self.assertNotIn("ignition", c)
        physics.recover(b, 0)
        events = []
        for tick in range(round(c["end"] / engine.DT)):
            engine.advance(road, tick, dict(A=b), {}, events, duels=True, collisions=True)
            if (tick + 1) * engine.DT < c["cross"]:
                self.assertIsNone(b.finish)
        self.assertEqual(b.s, road["length"])
        self.assertEqual(b.finish, c["cross"])
        self.assertAlmostEqual(c["cross"] - c["push"], (50-c["frames"][-1][0])/2.25, places=3)
        self.assertEqual([e["kind"] for e in events], ["finish"])


class Tour(unittest.TestCase):
    def test_wild_arsenal_version_and_prompt(self):
        rules = series.options({"mode": "wild"}, MotoManager.default_models(2))
        self.assertEqual(series.subset(rules, ["A", "B"])["arsenal"], 2)
        for old in (False, True):
            if old:
                rules.pop("arsenal")
            state = engine.initial(43, list("AB"), 1, rules=rules)
            view = engine.opening_view(state, "A")
            self.assertEqual(view.get("arsenal"), None if old else 2)
            self.assertTrue(series.allowed("chain", view))
            task = policies.rules(view)
            for move, (name, _) in series.ARSENAL.items():
                self.assertEqual(move + name in task, not old)
                self.assertEqual(series.allowed(move, view), not old)
                self.assertFalse(series.allowed(move, dict(view, mode="race")))

    def test_wild_reach_resources_and_blocks(self):
        rules = series.options({"mode": "wild"}, MotoManager.default_models(2))
        rules["arsenal"] = 1
        track = engine.initial(17, list("AB"), 1, rules=rules)["course"]

        def exchange(move, dx=1, ds=-.5, guard=False, stamina=100):
            a = engine.Bike("A", 0, s=10, stamina=stamina)
            b = engine.Bike("B", dx, s=10 + ds)
            events = []
            engine.advance(track, 0, dict(A=a, B=b), dict(A=dict(GO, kick=1, move=move),
                           B=dict(GO, guard=guard, x=dx)), events, duels=True)
            return a, b, [e for e in events if e["kind"] in ("attack", "kick", "block")]

        for move, (_, (x, z, cost, rest, damage, *_)) in series.ARSENAL.items():
            with self.subTest(move=move):
                a, b, events = exchange(move)
                self.assertEqual([e["kind"] for e in events], ["attack", "kick"])
                self.assertEqual((a.stamina, a.cooldown, b.hp), (100-cost, rest-1, 100-damage))
                self.assertEqual(b.stamina, 84 if move == "fish" else 100)
                self.assertAlmostEqual(b.nitro, 45.38 if move == "wrench" else 65.38)
                self.assertEqual(b.x < 1, move == "plunger")
                a, b, events = exchange(move, guard=True)
                self.assertEqual((events[-1]["kind"], events[-1]["move"]), ("block", move))
                self.assertEqual((b.hp, b.stamina, b.nitro), (100, 97, 65.38))
                self.assertEqual(exchange(move, dx=x+.01)[0].hits, 0)
                self.assertEqual(exchange(move, ds=-z-.01)[0].hits, 0)
                self.assertFalse(exchange(move, stamina=0)[2])
        self.assertEqual(exchange("heel", ds=.1)[0].hits, 0)
        self.assertEqual(exchange("glove", dx=3.5)[0].hits, 1)

    def test_pairs_roles_and_next_tick_signals(self):
        models = dict(A="local", B="local", C="local", D="local")
        with self.assertRaises(ValueError):
            series.options(dict(mode="team"), {**models, "B": "openai|one"})
        with self.assertRaises(ValueError):
            series.options(dict(mode="team"), dict.fromkeys(models, "openai|one"))
        with self.assertRaises(ValueError):
            series.options(dict(mode="team"), {"A": "local", "B": "local"})
        rules = series.options(dict(mode="team"), models)
        state = engine.initial(99, list(models), 3, rules=rules)
        self.assertEqual(engine.opening_view(state, "B")["me"]["role"], 2)
        bikes = engine.grid(list(models), 1)
        stage = series.Stage(state, state["course"], bikes)
        stage.snapshot(engine.grid_views(bikes, 0, True), bikes, 0)
        before = stage.inform({}, "B")
        events = []
        stage.update(.2, bikes, {"A": dict(radio="pass")}, events, 0)
        stage.update(.4, bikes, {"A": dict(radio="cover")}, events, 1)
        self.assertIsNone(before["radio"])
        self.assertEqual(stage.inform({}, "B")["radio"], {"t": .2, "signal": "pass"})
        for k in "ACD":
            self.assertIsNone(stage.inform({}, k)["radio"])
        self.assertEqual(len(events), 1)

    def test_counter_weather_and_one_service_per_pit(self):
        tour = dict(mode="endurance", world="snow")
        state = engine.initial(4, list("AB"), 1, rules=series.options(tour, MotoManager.default_models(2)))
        track = state["course"]
        self.assertEqual(track["length"], 10000)
        self.assertNotEqual(series.conditions(track, 0)["grip"], series.conditions(track, 17)["grip"])
        a, b = engine.Bike("A", 0), engine.Bike("B", 1.2)
        bikes, events = dict(A=a, B=b), []
        engine.advance(track, 0, bikes, dict(A=dict(GO, kick=1, move="jab"),
                                             B=dict(GO, x=1.2, guard=True)), events, duels=True)
        self.assertEqual(b.hp, 100)
        self.assertGreater(b.counter, .2)
        engine.advance(track, 1, bikes, dict(A=GO, B=dict(GO, x=1.2, kick=-1, move="counter")), events, duels=True)
        self.assertTrue(any(e.get("move") == "counter" and e["kind"] == "kick" for e in events))
        a.s, a.x, a.hp, a.wear = track["pits"][0], 4, 23, .6
        engine.advance(track, 2, {"A": a}, dict(A=dict(GO, pit=True)), events, duels=True)
        self.assertEqual((a.hp, a.wear, a.v), (100, 0, 0))
        engine.advance(track, 3, {"A": a}, {}, events, duels=True)
        engine.advance(track, 24, {"A": a}, dict(A=dict(GO, pit=True, x=5)), events, duels=True)
        self.assertGreater(a.v, 0)
        self.assertEqual(sum(e["kind"] == "pit" for e in events), 1)

    def test_outbound_traffic_waits_behind_a_stopped_rider(self):
        car = dict(s=100, x=5, v=24, change=11, half=4.1, vehicle="bus")
        track = dict(mode="endurance", traffic=[car])
        physics.avoid(track, {"A": engine.Bike("A", 5, s=140, v=0)}, 0)
        stop, parked, leave = car["waits"][0][2:]
        self.assertLessEqual(parked + car["half"], 140)
        self.assertEqual(physics.traffic_at(car, stop), (parked, 0))
        self.assertEqual(physics.traffic_at(car, leave+1), (parked+3, 6))
        self.assertAlmostEqual(physics.lane_at(car, 15.5), 1.8)
        self.assertEqual(physics.lane_at(car, 20), 5)

    def test_knockout_and_bounty(self):
        seats = list("ABCD")
        rules = series.options(dict(mode="knockout"), MotoManager.default_models(4))
        state = engine.initial(81, seats, 1, collisions=False, rules=rules)
        final, events = engine.run(state, lambda k, g: dict(GO, x=g["me"]["x"]))
        self.assertEqual(sum(e["kind"] == "out" for e in events), 2)
        self.assertTrue(all(r["out"] and not r["points"] for r in final["scores"][0][2:]))
        rules["mode"] = "bounty"
        bikes = engine.grid(seats, 1)
        stage = series.Stage(state, state["course"], bikes)
        stage.update(.2, bikes, {}, [], 0)
        stage.update(5.4, bikes, {}, [], 0)
        self.assertTrue(stage.target)
        k = next(s for s in seats if s != stage.target)
        hits = [dict(kind="kick", seat=k, other=stage.target)] * 2
        stage.update(5.6, bikes, {}, hits, 0)
        self.assertEqual(bikes[k].bonus, 2)
        self.assertIsNone(stage.target)


class Tournament(unittest.TestCase):
    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_failed_team_requires_two_other_complete_teams(self):
        self.wire.side_effect = lambda *_: {"choices": [{"finish_reason": "stop", "message": {"content": "bad"}}]}
        m = self.manager()
        m.start()
        models = dict(A=self.keys["A"], B=self.keys["A"], C="local", D="local")
        mid = m.control(dict(action="cup_new", stages=3, models=models, seed=17, series=dict(mode="team")))
        self.wait(m)
        self.assertEqual(m.cups.detail(mid)["phase"], "failed")
        with self.assertRaisesRegex(ValueError, "两支完整车队"):
            m.control(dict(action="cup_skip", target=mid, failed=["A", "B"]))
        self.assertEqual(m.match_info(mid)["config"]["seats"], list("ABCD"))
        self.assertEqual(self.wire.call_count, 1)

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_team_authors_scores_and_rematch(self):
        code = CODE + " function interview(r){return r.seat+' '+r.place} function comment(e){return e.voice}"
        self.wire.side_effect = lambda *_: {"choices": [{"finish_reason": "stop", "message": {"content": code}}],
                                  "usage": {"prompt_tokens": 20, "completion_tokens": 8}}
        m = self.manager()
        m.start()
        models = dict(A=self.keys["A"], B=self.keys["A"], C=self.keys["B"], D=self.keys["B"])
        mid = m.control(dict(action="cup_new", stages=3, models=models, seed=35, series=dict(mode="team")))
        self.wait(m)
        self.assertEqual(m.cups.detail(mid)["phase"], "ready")
        self.assertEqual(m.strategies(mid), dict.fromkeys(models, code))
        self.assertEqual(self.wire.call_count, 2)
        m.control(dict(action="cup_start", target=mid))
        self.wait(m)
        detail = m.cups.detail(mid)
        self.assertEqual(detail["phase"], "finished")
        final = m.frame(mid, 3)["state"]
        self.assertEqual(len(final["interviews"]), 4)
        self.assertTrue(final["commentary"])
        self.assertEqual(len(detail["teams"]), 2)
        for row in detail["teams"]:
            self.assertEqual(row["points"], sum(final["riders"][k]["points"] for k in row["seats"]))
        rematch = m.control(dict(action="cup_rematch", target=mid))
        self.wait(m)
        self.assertNotEqual(rematch, mid)
        self.assertEqual(m.cups.detail(rematch)["phase"], "ready")
        reset = m.frame(rematch, 0)["state"]
        self.assertEqual(reset["rivals"], final["rivals"])
        self.assertFalse(reset["scores"])
        self.assertEqual(m.strategies(rematch), m.strategies(mid))
        self.assertEqual(self.wire.call_count, 2)
        self.assertEqual(len(self.audit(m)), 2)

    def setUp(self):
        folder = ROOT / ".worktrees"
        folder.mkdir(exist_ok=True)
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory(dir=folder))) / "test.db"
        self.keys = {"A": "openai|one", "B": "openai|two", "C": "openai|one"}
        self.enterContext(patch.dict(MODELS, {k: k for k in self.keys.values()}))
        self.enterContext(patch.object(connections, "token_for", return_value="offline-sentinel"))
        self.enterContext(patch.object(connections, "game_options", return_value={
            "moto": {"*": {"budget": 16384}, "openai|two": {"budget": 8192}}}))
        self.wire = self.enterContext(patch.object(connections, "call", side_effect=AssertionError("offline only")))

    def manager(self):
        return self.enterContext(closing(MotoManager(self.path)))

    @staticmethod
    def audit(m):
        page = usage_audit.batch({"moto": (m.db, m.lock)})
        return [dict(zip(page["fields"], row, strict=True)) for row in page["rows"]]

    def wait(self, m):
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            with m.lock:
                if not m.status["running"] and not m.status["busy"]:
                    return
            time.sleep(.02)
        self.fail("tournament did not settle")

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_only_builtin_replay_is_refreshed_for_oncoming_traffic(self):
        with closing(MotoManager(self.path)) as m:
            mid = m.create(901, m.default_models())
            with m.db:
                m.db.execute("UPDATE matches SET config=json_remove(config,'$.traffic')")
                m.db.execute("UPDATE frames SET state=json_remove(state,'$.course.traffic')")
            original = m.frame(mid, 0)
        m = self.manager()
        self.assertEqual(m.active_id(), mid)
        self.assertEqual(m.frame(mid, 0), original)
        self.assertNotIn("traffic", m.match_info(mid)["config"])
        self.assertTrue(m.match_info(1)["config"]["traffic"])
        start = m.frame(1, 0)["state"]["course"]
        self.assertTrue(start["traffic"])
        track = m.frame(1, 1)["state"]["course"]
        self.assertTrue(start["handling"])
        self.assertTrue(start["impact"])
        self.assertNotIn("contacts", start)
        self.assertTrue(track.pop("contacts"))
        for car in track["traffic"]:
            for field in ("impulses", "kicks", "brake", "swerve", "horn", "waits"):
                car.pop(field, None)
        self.assertEqual(start, track)
        self.wire.assert_not_called()

    def test_demo_excluded_and_invalid_setup_rejected(self):
        m = self.manager()
        self.assertTrue(m.match_info(1)["config"]["demo"])
        self.assertFalse(history_store.public_matches("moto", m.db))
        self.assertFalse(self.audit(m))
        self.wire.assert_not_called()
        for models in ({}, {"A": "local"}, {"A": "local", "C": "local"}, {"A": "local", "B": "unknown"}):
            with self.assertRaises(ValueError):
                m.control(dict(action="new", models=models))
        for rounds in (True, 0, 4, "6"):
            with self.assertRaises(ValueError):
                m.control(dict(action="new", stages=rounds))
            with self.assertRaises(ValueError):
                m.create(123, m.default_models(), stages=rounds)
        with self.assertRaises(ValueError):
            m.control(dict(action="seat_model", seat="A", model="local"))

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_exhibition_matches_real_local_scripts(self):
        m = self.manager()
        expected = m.frame(1, 1)
        state, events = m.simulate(m.frame(1, 0)["state"], m.strategies(1))
        self.assertEqual(expected, dict(state=state, turn=1, events=events))
        self.assertTrue({"kick", "block", "fall", "finish"}.issubset(e["kind"] for e in events))
        self.assertFalse(self.audit(m))

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_validation_rejects_wrong_types_and_never_echoes_arbitrary_errors(self):
        worker = self.enterContext(closing(policies.DuelSeat()))
        hold = dict(mode="team", me=dict(x=6.43, nitro=0))
        self.assertEqual(policies.execute(worker, CODE, hold)["x"], 6)
        chain = 'function decide(g){return {x:0, gas:1, move:"chain", kick:1}}'
        with self.assertRaises(ScriptError):
            policies.execute(worker, chain, hold)
        self.assertEqual(policies.execute(worker, chain, dict(hold, mode="wild"))["move"], "chain")
        with self.assertRaises(ScriptError):
            policies.execute(worker, CODE.replace("g.me.x", "6.42"), hold)
        for body in ("return {x:0,gas:2}", "return {x:true,gas:1}", "return {x:0,gas:1,boost:1}",
                     "return {x:0,gas:1,kick:2}", "throw Error('sentinel')"):
            with self.assertRaises(ScriptError) as err:
                policies.execute(worker, "function decide(g){" + body + "}", {})
            self.assertNotIn("sentinel", str(err.exception))

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_resume_only_retries_missing_program_and_reuses_across_stages(self):
        first = True

        def offline(provider, token, request, *_):
            bad = first and request["model"] == "two"
            return {"choices": [{"finish_reason": "stop", "message": {"content": "invalid" if bad else CODE}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        m = self.manager()
        m.start()
        m.control(dict(action="new", models=self.keys, stages=3, seed=88))
        mid = m.active_id()
        self.wait(m)
        self.assertTrue(m.status["error"])
        self.assertEqual(m.match_info(mid)["latest"], 0)
        self.assertEqual(m.strategies(mid), {"A": CODE, "B": None, "C": CODE})
        self.assertEqual(self.wire.call_count, 2)
        m.close()
        first = False
        m = self.manager()
        history_store.track_finishes("moto", m.db)
        m.start()
        m.control(dict(action="resume", target=mid))
        self.wait(m)
        self.assertFalse(m.status["error"], m.status["error"])
        self.assertEqual(m.match_info(mid)["latest"], 3)
        self.assertEqual([r["rounds"] for r in history_store.headers("moto", m.db)], [3])
        self.assertCountEqual([c.args[2]["model"] for c in self.wire.call_args_list], ["one", "two", "two"])
        for c in self.wire.call_args_list:
            self.assertEqual(c.args[2]["max_completion_tokens"], 8192)
        frames = [m.frame(mid, i)["state"] for i in (1, 2, 3)]
        last = frames[-1]
        for k, row in last["riders"].items():
            self.assertEqual(row["points"], sum(r["points"] for board in last["scores"] for r in board if r["seat"] == k))
        self.assertEqual(len(last["scores"]), 3)
        self.assertEqual(len({f["course"]["length"] for f in frames}), 3)
        self.assertEqual(self.wire.call_count, 3)

        public = application.viewer_status(m.status_payload(), "spectator")
        calls = application.public_calls(m.db, "moto", mid, 0)
        application.public_program_calls(m.db, {mid: calls})
        for secret in (CODE, "openai|one", "openai|two", "offline-sentinel"):
            self.assertNotIn(secret, json.dumps([public, calls, frames, self.audit(m)] if "|" not in secret else [public, calls, frames]))
        req = SimpleNamespace(app=SimpleNamespace(sources={"moto": m}), send=lambda data, status=200, **kw: (status, data))
        url = urlsplit(f"/?id={mid}&seq={next(r['seq'] for r in m.calls(mid) if r['seat']=='A')}")
        for action in ("traces", "strategies"):
            self.assertEqual(games.get(req, "spectator", "moto", action, url), (403, {}))
            self.assertIn(CODE, str(games.get(req, "owner", "moto", action, url)))
        for deleted in (False, True):
            if deleted:
                m.control(dict(action="delete", target=mid))
                self.assertEqual(m.db.execute("SELECT count(*) FROM moto_scripts WHERE match_id=?", (mid,)).fetchone()[0], 0)
            audit = self.audit(m)
            self.assertEqual(len(audit), 3)
            self.assertEqual(sum(r["failed"] for r in audit), 1)
            self.assertEqual(sum(r["input"] + r["output"] for r in audit), 51)
            self.assertTrue(all(bool(r["deleted"]) == deleted for r in audit))

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_cup_rewrite_during_other_requests_and_after_restart(self):
        import threading
        slow, release, retrying, complete = (threading.Event() for _ in range(4))
        models = {**self.keys, "D": "openai|three", "E": "local"}
        self.enterContext(patch.dict(MODELS, {"openai|three": "openai|three"}))
        self.enterContext(patch.object(connections, "game_options", return_value={}))
        sent = []

        def offline(provider, token, request, *_):
            model = request["model"]
            limit = request.get("max_completion_tokens")
            sent.append((model, limit))
            if model == "three":
                slow.set()
                release.wait(10)
            elif model == "one" and limit:
                retrying.set()
                complete.wait(10)
            elif not limit:
                return {"choices": [{"finish_reason": "length", "message": {"content": ""}}],
                        "usage": {"prompt_tokens": 10, "completion_tokens": 512}}
            return {"choices": [{"finish_reason": "stop", "message": {"content": CODE}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        with closing(MotoManager(self.path)) as m:
            m.start()
            mid = m.control(dict(action="cup_new", stages=3, models=models))
            try:
                self.assertTrue(slow.wait(5))
                with m.lock:
                    self.assertTrue(m.lock.wait_for(lambda: list(m.cups.writing) == ["D"], timeout=5))
                detail = m.cups.detail(mid)
                self.assertEqual([p["can_retry"] for p in detail["players"]], [True, True, False, False, False])
                self.assertIn("截断", detail["players"][0]["error"])
                retry = dict(action="cup_retry", target=mid, seat="A", limit=16384, attempts={"A": 1})
                for invalid in [dict(seat=k) for k in ("C", "D", "E", "Z", None)] + [
                    dict(limit=True), dict(limit=99999), dict(attempts={"A": 0})]:
                    with self.assertRaises(ValueError):
                        m.control({**retry, **invalid})
                self.assertEqual(m.control(retry), mid)
                self.assertTrue(retrying.wait(5))
                with self.assertRaises(ValueError):
                    m.control(dict(action="cup_skip", target=mid, failed=["B"]))
                with self.assertRaises(ValueError):
                    m.control(retry)
                detail = m.cups.detail(mid)
                self.assertEqual([p["phase"] for p in detail["players"]],
                                 ["writing", "failed", "writing", "writing", "local"])
                self.assertEqual(detail["players"][0]["attempts"], 2)
                self.assertTrue(detail["players"][1]["can_retry"])
            finally:
                complete.set()
                release.set()
            self.wait(m)
            self.assertEqual(m.cups.detail(mid)["phase"], "failed")
            self.assertIsNone(m.strategies(mid)["B"])
        m = self.manager()
        m.start()
        for request in (retry, dict(action="cup_retry", target=mid, attempts={"A": 1, "B": 1})):
            with self.assertRaises(ValueError):
                m.control(request)
        m.control(dict(action="cup_retry", target=mid, attempts={"B": 1}, limit=32768))
        self.wait(m)
        self.assertCountEqual(sent, [("one", None), ("two", None), ("three", None),
                                     ("one", 16384), ("two", 32768)])
        self.assertEqual(m.cups.detail(mid)["phase"], "ready")
        self.assertEqual(m.match_info(mid)["latest"], 0)
        self.assertEqual(m.match_info(mid)["config"]["budget"], 0)
        self.assertEqual(m.strategies(mid)["C"], CODE)
        self.assertEqual(m.cups.detail(mid)["players"][0]["tokens"], 539)
        with self.assertRaises(ValueError):
            m.control(dict(action="cup_retry", target=mid))
        audit = self.audit(m)
        self.assertEqual(len(audit), 5)
        self.assertEqual(sum(r["failed"] for r in audit), 2)
        self.assertEqual(sum(r["input"] + r["output"] for r in audit), 1095)

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_cup_single_rewrite_does_not_resume_other_failed_models(self):
        success = False

        def offline(provider, token, request, *_):
            return {"choices": [{"finish_reason": "stop", "message": {"content": CODE if success else "bad"}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        m = self.manager()
        m.start()
        mid = m.control(dict(action="cup_new", stages=3, models=self.keys))
        self.wait(m)
        success = True
        with self.assertRaises(ValueError):
            m.control(dict(action="cup_retry", target=mid, seat="A", limit=16384))
        with patch.object(connections, "game_options", return_value={"moto": {"openai|two": {"budget": 4096}}}):
            self.assertEqual(m.cups.detail(mid)["players"][1]["retry_limit"], 4096)
            m.control(dict(action="cup_retry", target=mid, seat="B"))
            self.wait(m)
        self.assertEqual(m.strategies(mid), {"A": None, "B": CODE, "C": None})
        self.assertEqual(m.cups.detail(mid)["phase"], "failed")
        self.assertEqual(self.wire.call_count, 3)
        self.assertEqual(self.wire.call_args.args[2]["max_completion_tokens"], 4096)
        self.assertEqual(m.match_info(mid)["latest"], 0)

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_skip_failed_starts_only_ready_seats_and_keeps_receipts(self):
        def offline(provider, token, request, *_):
            text = "invalid" if request["model"] == "one" else CODE
            return {"choices": [{"finish_reason": "stop", "message": {"content": text}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        with closing(MotoManager(self.path)) as m:
            m.start()
            mid = m.control(dict(action="cup_new", stages=3, models=self.keys))
            self.wait(m)
            with self.assertRaisesRegex(ValueError, "至少"):
                m.control(dict(action="cup_skip", target=mid, failed=["A", "C"]))
            self.assertEqual(m.cups.detail(mid)["phase"], "failed")
            mid = m.control(dict(action="cup_new", stages=3, models={**self.keys, "D": "local", "E": self.keys["B"]}))
            self.wait(m)
            original = m.match_info(mid)
            receipt = m.calls(mid)
        m = self.manager()
        m.start()
        for failed in (None, [], ["A"], ["B"], ["A", "B", "C"]):
            with self.assertRaises(ValueError):
                m.control(dict(action="cup_skip", target=mid, failed=failed))
            self.assertEqual(m.match_info(mid), original)
        skip = dict(action="cup_skip", target=mid, failed=["A", "C"])
        self.assertEqual(m.control(skip), mid)
        with self.assertRaises(ValueError):
            m.control(skip)
        self.wait(m)
        page = m.cups.detail(mid)
        self.assertEqual(page["phase"], "finished", m.status["error"])
        self.assertEqual([p["phase"] for p in page["players"]], ["skipped", "ready", "skipped", "local", "ready"])
        self.assertFalse(any(p["can_retry"] for p in page["players"]))
        self.assertEqual(page["players"][2]["author"], "A")
        self.assertEqual(page["config"]["seats"], list("BDE"))
        self.assertEqual(list(page["config"]["models"]), list("BDE"))
        self.assertEqual(m.strategies(mid), {"B": CODE, "D": policies.local_code("D"), "E": CODE})
        for i in range(4):
            frame = m.frame(mid, i)["state"]
            self.assertTrue(frame["collisions"])
            self.assertTrue(frame["ragdoll"])
            self.assertEqual(frame["seats"], list("BDE"))
            self.assertCountEqual(frame["standings"], list("BDE"))
            if i:
                self.assertCountEqual([r["seat"] for r in frame["scores"][-1]], list("BDE"))
        self.assertEqual(self.wire.call_count, 4)
        self.assertEqual(receipt, m.calls(mid))
        self.assertEqual(len(self.audit(m)), 4)
        with self.assertRaises(ValueError):
            m.control(dict(action="cup_retry", target=mid))

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_cup_writing_retry_trial_freeze_and_start(self):
        import threading
        entered, release = threading.Event(), threading.Event()

        def offline(provider, token, request, *_):
            failing = request["model"] == "two" and not release.is_set()
            if failing:
                entered.set()
                release.wait(6)
            return {"choices": [{"finish_reason": "stop", "message": {"content": "invalid" if failing else CODE}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        m = self.manager()
        m.start()
        self.assertFalse(m.cups.listing()["cups"])
        with self.assertRaises(ValueError):
            m.control(dict(action="cup_new", stages=1))
        mid = m.control(dict(action="cup_new", name="岩谷杯", stages=3, models=self.keys, seed=123))
        self.assertTrue(entered.wait(5))
        try:
            progress = m.cups.detail(mid)
            self.assertEqual(progress["phase"], "writing")
            self.assertEqual(progress["players"][1]["phase"], "writing")
            self.assertEqual(progress["players"][2]["author"], "A")
            self.assertNotIn(CODE, json.dumps(progress))
            with self.assertRaises(ValueError):
                m.control(dict(action="cup_start", target=mid))
        finally:
            release.set()
        self.wait(m)
        self.assertEqual(m.cups.detail(mid)["phase"], "failed")
        self.assertEqual(m.cups.listing()["cups"][0]["name"], "岩谷杯")
        for act in ("resume", "cup_trial", "cup_start"):
            with self.assertRaises(ValueError):
                m.control(dict(action=act, target=mid))
        m.control(dict(action="cup_retry", target=mid))
        self.wait(m)
        self.assertEqual(m.cups.detail(mid)["phase"], "ready")
        self.assertEqual(m.cups.detail(mid)["players"][1]["tokens"], 34)
        m.control(dict(action="cup_trial", target=mid))
        self.wait(m)
        self.assertEqual(m.match_info(mid)["latest"], 0)
        m.close()
        m = self.manager()
        m.start()
        self.assertEqual(len(m.cups.detail(mid)["trial"]), 3)
        self.assertFalse(m.cups.detail(mid)["scores"])
        m.control(dict(action="cup_start", target=mid))
        self.wait(m)
        self.assertEqual(m.cups.detail(mid)["phase"], "finished")
        self.assertEqual(len(m.cups.detail(mid)["scores"]), 3)
        self.assertEqual(self.wire.call_count, 3)
        self.assertEqual(len(self.audit(m)), 3)
        m.control(dict(action="delete", target=mid))
        self.assertFalse(m.db.execute("SELECT 1 FROM moto_cups").fetchone())

    @unittest.skipUnless(HAS_JS, "Requires isolated macOS QuickJS")
    def test_cup_revision_shares_and_retests_once_without_losing_draft(self):
        better = CODE.replace("g.me.x", "0")
        fault = CODE.replace("gas:1", "gas:g.t>0?2:1")

        def offline(provider, token, request, *_):
            code = CODE
            if len(request["messages"]) > 1:
                code = better if request["model"] == "one" else fault
            return {"choices": [{"finish_reason": "stop", "message": {"content": code}}],
                    "usage": {"prompt_tokens": 11, "completion_tokens": 6}}

        self.wire.side_effect = offline
        m = self.manager()
        m.start()
        mid = m.control(dict(action="cup_new", stages=6, models=self.keys, seed=42))

        def revise(seat):
            m.control(dict(action="cup_revise", target=mid, seat=seat))
            self.wait(m)

        self.wait(m)
        with self.assertRaises(ValueError):
            revise("A")
        m.control(dict(action="cup_trial", target=mid))
        self.wait(m)
        with self.assertRaises(ValueError):
            revise("C")
        revise("A")
        before = m.cups.detail(mid)["trial"]
        self.assertEqual(m.strategies(mid), {"A": better, "B": CODE, "C": better})
        revise("B")
        detail = m.cups.detail(mid)
        self.assertEqual(detail["trial"], before)
        self.assertEqual(detail["latest"], 0)
        self.assertEqual([p["revision"] for p in detail["players"]], ["adopted", "kept", "adopted"])
        self.assertEqual(m.strategies(mid)["B"], CODE)
        m.close()
        m = self.manager()
        for seat in "ABC":
            with self.assertRaises(ValueError):
                revise(seat)
        self.assertEqual(self.wire.call_count, 4)
        self.assertEqual(len(self.audit(m)), 4)
