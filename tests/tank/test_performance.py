"""Bounded local search and obstacle snapshots."""

import math
import statistics
import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from games.tank import ai, physics, ricochet
from games.tank.bots import escape, solver
from tests.tank.benchmark import melee, timings


class SharedArena(unittest.TestCase):
    def test_one_index_snapshot_for_local_seats_only(self):
        state = ricochet.create(563546, list("ABCD"), 80)
        before = deepcopy(state)
        models = {"A": "demo|test", "B": "local", "C": "local", "D": "local"}
        with (patch.object(physics, "_arena", wraps=physics._arena) as snapshot,
              patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", return_value=(
                  '{"move":68,"aim":153,"fire":true}', {})) as chat):
            rows = ai.decide_turn(state, {"models": models})
        self.assertTrue(all(row["action"] for row in rows.values()))
        chat.assert_called_once()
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
