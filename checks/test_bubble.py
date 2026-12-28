"""Bubble Arena rules, policy, model adapter and cross-game results."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from games import global_leaderboard
from games.bubble import ai, tactics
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
                "aiarena.models.connections.settings", return_value={"budget": 1024, "mode": "auto"}
            ),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch(
                "aiarena.models.connections.chat", side_effect=[("R! 突围", usage), ("L", usage)]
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

    def test_opening_dead_end_and_last_escape_from_match_two(self):
        st = g.create(274201, "ABCD")
        before = deepcopy(st)
        self.assertIn("D!", g.possible(st, "C"))
        opts = ai.choices(st, "C")
        self.assertIn("L!", opts)
        self.assertIn("L", opts)
        self.assertNotIn("D!", opts)
        self.assertNotIn("D!", ai.prompts(st, "C", opts)[1]["content"])
        self.assertEqual(st, before)
        # Walk the advertised escape through the actual engine.
        for action in ["L!", *opts["L!"].route]:
            st, _ = g.step(st, {"C": action})
        self.assertTrue(st["players"]["C"]["alive"])
        self.assertGreater(st["players"]["C"]["crates"], 0)

        st = g.create(274201, "ABCD")
        st["turn"] = 8
        st["players"]["D"]["pos"] = 119
        st["bombs"] = [bomb(106, "D", 2)]
        self.assertEqual(list(ai.choices(st, "D")), ["D"])
        with patch("aiarena.models.connections.chat") as chat, patch("aiarena.models.connections.token_for") as token:
            forced = ai.decide(st, "D", "test|cloud")
        token.assert_not_called()
        chat.assert_not_called()
        self.assertTrue(forced["forced"])
        self.assertFalse(forced["response"] or forced["failed"])
        self.assertEqual(forced["action"], "D")

        # A real choice must still go to the provider. Reject an unsafe reply.
        st = g.create(274201, "ABCD")
        with (
            patch("aiarena.models.connections.chat", return_value=("D!", {})),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.settings", return_value={"mode": "auto", "budget": 256}),
        ):
            rejected = ai.decide(st, "C", "test|cloud")
        self.assertEqual(rejected["response"], "D!")
        self.assertTrue(rejected["failed"])
        self.assertIn(rejected["action"], opts)

    def test_automatic_moves_are_replayed_but_never_billed(self):
        def reply(*args, messages):
            action = messages[1]["content"].split("候选 ")[1].split()[0]
            return action, {"prompt_tokens": 150, "completion_tokens": 1}

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, ORBIT_BUBBLE_DB=str(Path(tmp) / "bubble.db")),
            patch("aiarena.models.connections.chat", side_effect=reply) as chat,
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.settings", return_value={"mode": "off", "budget": 256}),
        ):
            from games.bubble.runner import BubbleManager

            manager = BubbleManager()
            try:
                mid = manager.create(274201, dict.fromkeys("ABCD", "test|cloud"))
                for _ in range(3):
                    manager.control({"action": "step"})
                    with (
                        patch.object(manager.lock, "wait", side_effect=StopIteration),
                        self.assertRaises(StopIteration),
                    ):
                        manager._loop()
                    self.assertFalse(manager.status["error"])
                frame = manager.frame(mid, 3)
                forced = [e["seat"] for e in frame["events"] if e["type"] == "forced"]
                self.assertEqual(forced, ["A", "C", "D"])
                self.assertEqual(frame["state"]["players"]["A"]["move"], "D")
                rows = manager.calls(mid)
                self.assertEqual([r["seat"] for r in rows if r["turn"] == 3], ["B"])
                self.assertEqual(chat.call_count, 9)
                usage = manager.listing()[0]["usage"]
                self.assertEqual(usage["count"], 9)
                self.assertEqual(usage["tokens"], 9 * 151)
                self.assertEqual(usage["missing"], 0)
            finally:
                manager.db.close()

    def test_condensed_map_preserves_hidden_bubbles_and_actual_steps(self):
        st = g.create(5, "AB")
        st["turn"] = 50
        st["grid"] = ["~" if g.edge(i) < 2 else "." for i in range(g.SIZE)]
        st["players"]["A"].update(pos=47, trail=[33, 34, 34], shield=True)
        st["players"]["B"]["pos"] = 59
        st["bombs"] = [bomb(47, "A", 3, 4), bomb(58, "B", 2, 3)]
        st["items"] = {"60": "shield"}
        options = ai.choices(st, "A")
        prompt = ai.prompts(st, "A", options)[1]["content"]
        lines = prompt.splitlines()
        self.assertIn("近步RSD", lines[0])
        self.assertIn("10步后", lines[0])
        self.assertEqual(lines[2], "......A..")
        self.assertEqual(lines[3], "....2Bs..")
        self.assertIn("A(6,1)3/4 B(4,2)2/3", lines[-2])
        self.assertNotIn("~", prompt)
        menu = lines[-1].removeprefix("候选 ").split("；")
        self.assertEqual([entry.split()[0] for entry in menu], list(options))

    def test_collision_escape_shield_and_flood(self):
        st = empty()
        st["players"]["A"]["pos"] = 28
        st["players"]["B"]["pos"] = 30
        st["bombs"] = [bomb(15, "B")]
        # If B also wants 29, A would stay on the blast line.
        self.assertIn("R", g.possible(st, "A"))
        self.assertNotIn("R", ai.choices(st, "A"))
        st["items"]["41"] = "shield"
        self.assertEqual(ai.candidates(st, "A")["D"][0], 5)
        st["items"].clear()
        self.assertEqual(ai.candidates(st, "A")["D"][0], 0)
        st["players"]["A"].update(pos=2, shield=True)
        st["bombs"].clear()
        st["turn"] = 39
        self.assertTrue(all(m[0] == "D" for m in ai.choices(st, "A")))

    def test_forecast_follows_chains_opened_cover_and_vanishing_bombs(self):
        st = empty()
        for p, pos in zip(st["players"].values(), (70, 71, 72, 73)):
            p["pos"] = pos
        st["grid"][32] = "+"
        st["bombs"] = [
            bomb(28, "A", 1),
            bomb(30, "B", 4),
            bomb(34, "C", 3, 5),
            bomb(0, "D", 4),
        ]
        st["turn"] = 38
        before = deepcopy(st)
        ticks, grid, _ = tactics.forecast(st)
        self.assertEqual(st, before)
        self.assertIn(32, ticks[0].blocked)
        self.assertNotIn(32, ticks[1].blocked)
        self.assertIn(31, ticks[2].hits)
        self.assertNotIn(0, ticks[3].hits)
        for tick in ticks:
            st, events = g.step(st, {})
            hits = {
                i
                for event in events
                if event["type"] == "burst"
                for i in event["cells"]
            }
            self.assertEqual(set(tick.hits), hits)
        self.assertEqual(st["grid"], grid)

    def test_dont_abandon_dry_ground_for_a_contested_exit(self):
        # Match 3, before turn 57. U! cuts off B's return, forcing a race with C.
        st = g.create(274201, "ABCD")
        st["turn"] = 56
        st["grid"] = [
            "~" if g.edge(i) < 2 else "#" if cell == "#" else "."
            for i, cell in enumerate(st["grid"])
        ]
        st["players"]["A"]["alive"] = st["players"]["D"]["alive"] = False
        st["players"]["B"].update(pos=47, reach=4, capacity=2, trail=[35, 34, 34, 34])
        st["players"]["C"].update(pos=59, reach=5)
        st["bombs"] = [bomb(59, "C", 4, 5)]
        self.assertTrue(all(a[0] != "U" for a in ai.choices(st, "B")))
        for enemy in ("L", "U", "U", "S"):
            st, _ = g.step(st, {"B": ai.decide(st, "B", "local")["action"], "C": enemy})
        self.assertTrue(st["players"]["B"]["alive"])
        self.assertGreaterEqual(g.edge(st["players"]["B"]["pos"]), 3)

    def test_check_tide_immediately_after_burst_and_open_a_route_inland(self):
        st = g.create(1, "ABCD")
        for _ in range(70):
            if st["turn"] == 54:
                ticks, _, _ = tactics.forecast(st)
                self.assertEqual([t.water for t in ticks], [2, 2, 2, 2, 2, 3])
            moves = {
                s: ai.decide(st, s, "local")["action"]
                for s, p in st["players"].items()
                if p["alive"]
            }
            st, _ = g.step(st, moves)
            if st["result"]:
                break
        self.assertTrue(
            any(p["alive"] and g.edge(p["pos"]) >= 4 for p in st["players"].values())
        )

    def test_repeated_retreat_still_opens_routes(self):
        # Deliberately choose the least aggressive suggestion at every opportunity.
        for seed in (0, 3, 274201):
            st = g.create(seed, "ABCD")
            planted = set()
            for _ in range(16):
                moves = {}
                for s, p in st["players"].items():
                    self.assertTrue(p["alive"])
                    moves[s] = min(
                        ai.choices(st, s),
                        key=lambda a: (
                            "!" in a,
                            a[0] != "S",
                            g.edge(g.neighbor(p["pos"], a[0])),
                        ),
                    )
                st, events = g.step(st, moves)
                planted.update(e["seat"] for e in events if e["type"] == "plant")
            self.assertEqual(planted, set(st["seats"]))
            self.assertTrue(all(len(p["trail"]) == 8 for p in st["players"].values()))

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
import {create, step, bot} from './public/games/bubble/practice.js'
for (const seed of [274201,0,1,3,9]) {
  let st = create(seed)
  for (let i=0;i<10;i++) {
    const before = structuredClone(st)
    const moves = Object.fromEntries(st.seats.map(s=>[s,bot(st,s)]))
    assert.deepEqual(st,before)
    st = step(st,moves).state
    assert.ok(Object.values(st.players).every(p=>p.alive))
  }
  assert.ok(Object.values(st.players).every(p=>p.crates>0))
}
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
