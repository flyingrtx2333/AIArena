"""Bubble Arena rules, policy, model adapter and cross-game results."""

import json
import shutil
import subprocess
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from games import global_leaderboard
from games.bubble import ai
from games.bubble import engine as g

ROOT = Path(__file__).resolve().parents[1]


def empty():
    st = g.create(5, "ABCD")
    st["grid"] = ["."] * g.SIZE
    return st


def bomb(pos, owner="A", fuse=1, reach=2):
    return {"pos": pos, "owner": owner, "fuse": fuse, "reach": reach}


class Rules(unittest.TestCase):
    def test_symmetric_seeded_island_and_room_to_escape(self):
        for seed in range(12):
            st = g.create(seed, "ABCD")
            self.assertEqual(st["grid"], st["grid"][::-1])
            for i in range(0, g.SIZE, g.W):
                row = st["grid"][i : i + g.W]
                self.assertEqual(row, row[::-1])
            for s in st["seats"]:
                self.assertEqual(ai.candidates(st, s)["S!"][0], 5)
        self.assertEqual(g.neighbor(g.W - 1, "R"), -1)
        self.assertEqual(g.neighbor(g.W, "L"), -1)

    def test_movement_conflicts_and_drops(self):
        st = empty()
        for pos, p in enumerate(st["players"].values()):
            p["pos"] = pos
        old = deepcopy(st)
        blocked, _ = g.step(st, {"A": "R", "B": "R", "C": "R", "D": "L"})
        self.assertEqual([p["pos"] for p in blocked["players"].values()], [0, 1, 2, 3])
        self.assertEqual(st, old)
        swapped, _ = g.step(st, {"A": "R", "B": "L"})
        self.assertEqual(swapped["players"]["B"]["pos"], 0)
        dropped, _ = g.step(st, {"A": "R", "B": "D!"})
        self.assertEqual(dropped["players"]["A"]["pos"], 0)
        self.assertEqual(dropped["bombs"][0]["pos"], 1)
        self.assertNotIn("S!", g.possible(dropped, "B"))

    def test_fuse_self_damage_and_shield(self):
        st = empty()
        st["players"]["B"]["shield"] = True
        st, _ = g.step(st, {"A": "S!", "B": "S!"})
        for n in (4, 3, 2, 1):
            self.assertEqual(st["bombs"][0]["fuse"], n)
            st, events = g.step(st, {})
        self.assertFalse(st["players"]["A"]["alive"])
        self.assertTrue(st["players"]["B"]["alive"])
        self.assertFalse(st["players"]["B"]["shield"])
        self.assertIn("guard", [e["type"] for e in events])
        self.assertFalse(st["bombs"])

    def test_chains_freeze_cover_and_credit_owner(self):
        st = empty()
        st["bombs"] = [bomb(14), bomb(16, "B", 4, 5), bomb(18, "C", 3)]
        st["grid"][17] = "+"
        st["grid"][29] = "#"
        st["players"]["C"]["pos"] = 3
        st["players"]["D"]["pos"] = 42
        nxt, events = g.step(st, {})
        self.assertEqual(nxt["grid"][17], ".")
        self.assertEqual(nxt["players"]["B"]["kills"], 1)
        self.assertEqual(nxt["players"]["B"]["score"], 21)
        self.assertTrue(nxt["players"]["D"]["alive"])
        self.assertEqual(nxt["bombs"], [bomb(18, "C", 2)])
        self.assertEqual(
            [e["chain"] for e in events if e["type"] == "burst"], [False, True]
        )

    def test_item_caps_and_inundation(self):
        st = empty()
        st["items"] = {"1": "reach", "141": "capacity", "11": "shield"}
        st["players"]["A"]["reach"] = 5
        st, _ = g.step(st, {"A": "R", "B": "L", "C": "L"})
        self.assertEqual(st["players"]["A"]["reach"], 5)
        self.assertEqual(st["players"]["B"]["capacity"], 2)
        self.assertTrue(st["players"]["C"]["shield"])
        st["turn"] = 39
        st["players"]["B"]["pos"] = 32
        st["bombs"] = [bomb(5, fuse=3)]
        nxt, _ = g.step(st, {})
        self.assertEqual(nxt["winner"], "B")
        self.assertFalse(nxt["bombs"])
        self.assertFalse(nxt["players"]["C"]["alive"])
        with self.assertRaises(ValueError):
            g.step(nxt, {})

    def test_tiebreak_and_draw(self):
        st = empty()
        st["turn"] = 79
        for p, pos in zip(st["players"].values(), (58, 59, 70, 71)):
            p["pos"] = pos
        self.assertEqual(g.step(st, {})[0]["result"], "平局")
        st["players"]["A"]["score"] = 1
        self.assertEqual(g.step(st, {})[0]["winner"], "A")
        st["bombs"] = [bomb(58), bomb(70)]
        self.assertEqual(g.step(st, {})[0]["result"], "平局")

    def test_model_decisions_usage_and_invalid_reply_fallback(self):
        st = g.create(0, "AB")
        usage = {
            "prompt_tokens": 200,
            "completion_tokens": 32,
            "completion_tokens_details": {"reasoning_tokens": 10},
            "prompt_tokens_details": {"cached_tokens": 51},
        }
        with (
            patch(
                "connections.settings", return_value={"budget": 1024, "mode": "auto"}
            ),
            patch("connections.token_for", return_value=""),
            patch(
                "connections.chat", side_effect=[("R! 突围", usage), ("L", usage)]
            ) as chat,
        ):
            done = []
            cfg = {"models": {"A": "test|cloud", "B": "local"}}
            first = ai.decide_turn(st, cfg, on_done=lambda s, row: done.append(s))
            self.assertEqual(set(done), {"A", "B"})
            self.assertEqual(first["A"]["action"], "R!")
            self.assertEqual(first["A"]["cached_tokens"], 51)
            self.assertEqual(first["A"]["reasoning_tokens"], 10)
            self.assertEqual(chat.call_args.args[4], 256)
            second = ai.decide(st, "A", "test|cloud")
            self.assertTrue(second["failed"])
            self.assertIn(second["action"], g.possible(st, "A"))
            self.assertEqual(second["input_tokens"], 200)
        board = global_leaderboard(
            [],
            [],
            [],
            bubble_matches=[{"config": cfg, "winner": "A", "result": "A 胜"}],
            tokens_by_game={"bubble": {"test|cloud": 232}},
        )
        self.assertEqual(board[0]["games_breakdown"]["bubble"], 1)
        self.assertEqual(board[0]["tokens"], 232)

    @unittest.skipUnless(
        shutil.which("node"), "Node required for cross-runtime comparison"
    )
    def test_practice_parity(self):
        # Replay complete server battles with identical inputs through the browser engine.
        samples = []
        for seed, seats in [(0, "ABCD"), (1, "ABCD"), (3, "ABCD"), (9, "AB")]:
            st = g.create(seed, seats)
            samples.append({"seed": seed, "count": len(seats), "frames": []})
            while not st["result"]:
                moves = {
                    s: ai.decide(st, s, "local")["action"]
                    for s in seats
                    if st["players"][s]["alive"]
                }
                st, events = g.step(st, moves)
                samples[-1]["frames"].append(
                    [moves, {"state": st, "events": events, "turn": st["turn"]}]
                )
        code = """
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {create, step} from './public/games/bubble/practice.js'
for (const {seed, count, frames} of JSON.parse(readFileSync(0,'utf8'))) {
  let st = create(seed, count)
  for (const [moves, expected] of frames) {
    const next = step(st, moves)
    assert.deepEqual(next, expected)
    st = next.state
  }
}
"""
        subprocess.run(
            ["node", "--input-type=module", "-e", code],
            cwd=ROOT,
            input=json.dumps(samples),
            text=True,
            check=True,
        )
