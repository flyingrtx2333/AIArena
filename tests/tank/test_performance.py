"""Exact integer-degree reference scans and bounded local search."""

import hashlib
import json
import math
import random
import statistics
import time
import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from games.tank import ai, physics, radar, ricochet
from games.tank.bots import escape, solver
from tests.tank.benchmark import melee, timings
from tests.tank.test_protocol import reply


def endgames():
    rng = random.Random(20261229)
    for index, seed in enumerate(rng.sample(range(1_000_000), 20)):
        state = ricochet.create(seed, list("ABCD"), 80)
        state.update(turn=rng.randrange(65, 80), serial=16)
        if index % 4 == 0:
            for key in ricochet.NEW_RULES:
                state.pop(key)
        state["tanks"]["D"]["alive"] = False
        blocked = physics.obstacles(state["walls"], physics.TANK_R)
        x, y = rng.uniform(.24, 11.76), rng.uniform(.24, 7.76)
        while blocked(x, y) or any(
            math.dist((x, y), (t["x"], t["y"])) < physics.SEP_R
            for seat, t in state["tanks"].items() if seat != "A" and t["alive"]
        ):
            x, y = rng.uniform(.24, 11.76), rng.uniform(.24, 7.76)
        state["tanks"]["A"].update(x=x, y=y)
        wall = physics.obstacles(state["walls"], physics.SHELL_R)
        for i in range(16):
            while True:
                angle = rng.randrange(360)
                dx, dy = physics.vector(angle, rng.uniform(.35, 3.2))
                if not wall(x + dx, y + dy) and 0 < x + dx < 12 and 0 < y + dy < 8:
                    break
            vx, vy = physics.vector(angle + 180 + rng.randint(-25, 25), rng.uniform(2, 4.6))
            state["shells"].append({
                "owner": "ABCD"[i % 4], "id": i + 1, "x": x + dx, "y": y + dy,
                "vx": vx, "vy": vy, "bounces": rng.choice([0, 1, 2, 9, 10]),
            })
        yield state, None if index % 3 == 0 else rng.randrange(360)


def brute_path(start, angle, blocked, others):
    points = [start]
    vx, vy = physics.vector(angle, physics.MOVE_DIST)
    for _ in range(physics.STEPS):
        points.append(physics.drive(*points[-1], vx / physics.STEPS, vy / physics.STEPS, blocked, others))
    return points


def brute_hit(path, pts, own):
    return any(
        (not own or pts[i][2]) and math.dist(path[i], pts[i][:2]) < physics.HIT_R
        for i in range(1, min(len(path), len(pts)))
    )


def brute_danger(start, tanks, blocked, threats):
    own_angles, enemy_angles = set(), set()
    for angle in range(360):
        path = brute_path(start, angle, blocked, tanks)
        for pts, own in threats:
            if brute_hit(path, pts, own):
                (own_angles if own else enemy_angles).add(angle)
    return frozenset(own_angles), frozenset(enemy_angles)


def brute_arcs(state, move):
    tank = state["tanks"]["A"]
    start = tank["x"], tank["y"]
    others = [t for seat, t in state["tanks"].items() if seat != "A" and t["alive"]]
    path = brute_path(start, move, physics.obstacles(state["walls"], physics.TANK_R), others)
    blocked = physics.obstacles(state["walls"], physics.SHELL_R)
    arcs = set()
    for aim in range(360):
        vx, vy = physics.vector(aim, physics.shell_speed(state))
        shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
        points = physics.track(shell, blocked, physics.STEPS, state.get("max_bounces"))
        if brute_hit(path, points, True):
            arcs.add(aim)
    return radar._sectors(arcs)


class RadarEquivalence(unittest.TestCase):
    def test_twenty_endgames_against_every_tick_and_degree(self):
        times = [0.] * 4

        def measure(index, fn, *args):
            physics._flight.cache_clear()
            start = time.perf_counter()
            result = fn(*args)
            times[index] += time.perf_counter() - start
            return result

        snapshots = []
        for state, move in endgames():
            with self.subTest(seed=state["seed"], move=move):
                with patch.object(radar, "_danger", brute_danger):
                    expected = measure(0, radar.observe, state, "A")
                actual = measure(1, radar.observe, state, "A")
                self.assertEqual(actual, expected)
                self.assertEqual(actual.describe().encode(), expected.describe().encode())
                arcs = measure(2, brute_arcs, state, move)
                self.assertEqual(measure(3, radar.return_arcs, state, "A", move), arcs)
                if state["seed"] == 236602:
                    self.assertIn(",32,34,", arcs)  # Only 33° escapes between the two singletons.
                snapshots.append([actual.describe(), sorted(actual.enemy_danger), sorted(actual.own_danger), arcs])
        count = len(snapshots)
        self.assertEqual(count, 20)
        # Pin the full pre-optimization observation, including the text outside _danger.
        self.assertEqual(hashlib.sha256(json.dumps(snapshots, ensure_ascii=False).encode()).hexdigest(),
                         "b857aeec1d55b29154fbf2fb6e435ec7253b7b633633ba23da5f8fd1e5d0e826")
        before, after, old_arcs, new_arcs = (t * 1000 / count for t in times)
        print(f"\n{count} endgames, mean ms (brute -> optimized)  observe {before:.2f} -> {after:.2f}  "
              f"return_arcs {old_arcs:.2f} -> {new_arcs:.2f}")

    def test_reentry_disjoint_windows_and_own_arming(self):
        points = [(0, 0, 0), (.1, 0, 0), (.1, 0, 1), (3, 0, 1), (.1, 0, 2)]
        windows = list(radar._windows((0, 0), [(points, True)]))
        self.assertEqual([(a, b) for _, _, a, b in windows], [(2, 2), (4, 4)])

    def test_one_index_snapshot_across_threads_solver_and_review(self):
        state = ricochet.create(563546, list("ABCD"), 80)
        before = deepcopy(state)
        models = {"A": "demo|test", "B": "local", "C": "local", "D": "local"}
        with (patch.object(physics, "_arena", wraps=physics._arena) as snapshot,
              patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", side_effect=[
                  ('{"move":68,"aim":153,"fire":true}', {}), reply(-1, False)]) as chat):
            rows = ai.decide_turn(state, {"models": models})
        self.assertTrue(all(row["action"] for row in rows.values()))
        self.assertEqual(chat.call_count, 2)
        snapshot.assert_called_once()
        self.assertEqual(before, state)
        old = physics.arena_obstacles(state)
        state["walls"].append([6, 4, 6, 5])
        self.assertIsNot(physics.arena_obstacles(state), old)


class EscapeLimits(unittest.TestCase):
    def test_holding_and_strongest_shots_survive_trimming(self):
        groups = [[None, *((j, a) for a in range(5))] for j in range(3)]
        rivals = [{a: SimpleNamespace(path=[(a, 0, 0)] * 81, tick=10) for a in range(5)}] * 3
        trimmed = escape._bounded_groups(groups, rivals, [{4}] * 3, (0, 0))
        self.assertEqual(math.prod(map(len, trimmed)), 64)
        for j, group in enumerate(trimmed):
            self.assertEqual(group, [None, (j, 4), (j, 0), (j, 1)])
        self.assertIs(escape._bounded_groups(trimmed, rivals, [{4}] * 3, (0, 0)), trimmed)

    def test_four_car_melee_budget(self):
        state = melee()
        with patch.object(escape, "_scenario_masks", wraps=escape._scenario_masks) as masks:
            solver.turn_options(state)
        sizes = [math.prod(map(len, call.args[0][1:])) for call in masks.call_args_list]
        self.assertEqual(max(sizes), escape.MAX_RIVAL_WORLDS)
        elapsed = statistics.median(timings(lambda: solver.turn_options(state), repeats=5))
        print(f"\nFour-car turn_options median {elapsed:.2f} ms, max rival worlds {max(sizes)}")
        self.assertLess(elapsed, 150)
