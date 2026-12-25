"""Unit tests for AI Arena catalog, global leaderboard, Tetris Arena, and Tank Arena."""

import os
import tempfile
import unittest
from pathlib import Path

import games
from games.tank import ai as tank_ai
from games.tank import engine as tank_engine
from games.tetris import ai as tetris_ai
from games.tetris import engine as tetris_engine


class TestGamesPlatform(unittest.TestCase):
    def test_catalog_and_global_leaderboard(self):
        ids = [g["id"] for g in games.CATALOG]
        self.assertEqual(ids[:3], ["starorbit", "tetris", "tank"])
        so = [
            {
                "result": "A 胜",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        te = [
            {
                "winner": "B",
                "result": "B 胜出（生存胜利）",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        tk = [
            {
                "winner": "A",
                "result": "A 胜出（生存胜利）",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        lb = games.global_leaderboard(so, te, tk, {"p|m1": "Model One", "p|m2": "Model Two"})
        self.assertEqual(lb[0]["model_key"], "p|m1")
        self.assertEqual(lb[0]["wins"], 2)
        self.assertEqual(lb[0]["matches"], 3)
        self.assertEqual(lb[0]["games_breakdown"], {"starorbit": 1, "tetris": 0, "tank": 1})
        self.assertEqual(lb[1]["wins"], 1)
        self.assertEqual(lb[1]["games_breakdown"]["tetris"], 1)


class TestTetrisEngine(unittest.TestCase):
    def test_7bag_determinism(self):
        q1 = tetris_engine.generate_queue(42, 28)
        q2 = tetris_engine.generate_queue(42, 28)
        self.assertEqual(q1, q2)
        for bag_start in range(0, 28, 7):
            self.assertEqual(set(q1[bag_start : bag_start + 7]), set(tetris_engine.PIECE_NAMES))

    def test_legal_placements_and_clear_garbage(self):
        st = tetris_engine.new_state(100, seats=["A", "B"], max_turns=20)
        # Set up bottom 2 rows almost full for player A so an I-piece clears 2 lines
        b = st["players"]["A"]["board"]
        for x in range(10):
            b[19][x] = 1
        b[19][0] = b[19][1] = b[19][2] = b[19][3] = 0
        opts = tetris_engine.legal_placements(b, "I")
        self.assertTrue(any(o["lines_cleared"] == 1 for o in opts))
        st["queue"][0] = "I"
        act_a = max(opts, key=lambda o: o["lines_cleared"])
        # Fill row 18 except cols 0..3 as well for 2-line clear? Just verify single step advances cleanly
        b[18][4:] = [2] * 6
        nxt, events = tetris_engine.step_turn(
            st,
            {
                "A": {"rot": act_a["rot"], "x": act_a["x"], "plan": "消行测试"},
                "B": {"rot": 0, "x": 0},
            },
        )
        self.assertEqual(nxt["turn"], 1)
        self.assertGreaterEqual(nxt["players"]["A"]["lines"], 1)
        self.assertTrue(any(ev["type"] == "clear" and ev["seat"] == "A" for ev in events))

    def test_heuristic_ai_runs_match_cleanly(self):
        st = tetris_engine.new_state(777, seats=["A", "B", "C", "D"], max_turns=15)
        cfg = {"models": {s: "local" for s in st["seats"]}}
        for _ in range(5):
            decisions = tetris_ai.decide_turn(st, cfg)
            actions = {s: d["action"] for s, d in decisions.items()}
            st, _ = tetris_engine.step_turn(st, actions)
        self.assertEqual(st["turn"], 5)
        self.assertTrue(all(st["players"][s]["score"] >= 50 for s in st["seats"]))

    def test_tetris_runner_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TETRIS_DB")
            os.environ["ORBIT_TETRIS_DB"] = str(Path(tmp) / "tetris.db")
            try:
                from games.tetris.runner import TetrisManager

                mgr = TetrisManager()
                mid = mgr.create(1234, {"A": "local", "B": "local"}, max_turns=10)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["turn"], 0)
                self.assertIn("A", f0["state"]["players"])
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TETRIS_DB", None)
                else:
                    os.environ["ORBIT_TETRIS_DB"] = old


class TestTankEngine(unittest.TestCase):
    def test_map_generation_and_spawns_clear(self):
        st = tank_engine.new_state(8842)
        self.assertEqual(len(st["grid"]), tank_engine.SIZE)
        for s in tank_engine.SEAT_IDS:
            t = st["tanks"][s]
            self.assertEqual(st["grid"][t["y"]][t["x"]], tank_engine.EMPTY)

    def test_firing_destroys_brick_and_damages_tank(self):
        st = tank_engine.new_state(8842)
        # Clear lane between A (1,1) and (4,1) with a brick at (2,1) and B at (3,1)
        st["grid"][1][2] = tank_engine.BRICK
        st["grid"][1][3] = tank_engine.EMPTY
        st["tanks"]["B"]["x"], st["tanks"]["B"]["y"] = 3, 1
        # First shot breaks brick at (2,1)
        nxt, ev1 = tank_engine.step_turn(st, {"A": "fire_e"})
        self.assertEqual(nxt["grid"][1][2], tank_engine.EMPTY)
        self.assertTrue(any(e["type"] == "brick" for e in ev1))
        # Wait cooldown then fire at B
        nxt, _ = tank_engine.step_turn(nxt, {"A": "hold"})
        nxt, _ = tank_engine.step_turn(nxt, {"A": "fire_e"})
        nxt, ev3 = tank_engine.step_turn(nxt, {"A": "hold"})
        self.assertLess(nxt["tanks"]["B"]["hp"], 3)
        self.assertTrue(any(e["type"] == "hit" and e["seat"] == "B" for e in ev3))

    def test_storm_zone_shrink_and_damage(self):
        self.assertEqual(tank_engine.storm_inset_for_turn(10), 0)
        self.assertGreater(tank_engine.storm_inset_for_turn(40), 0)
        st = tank_engine.new_state(8842)
        st["turn"] = 36
        # Place A at corner (0,0), outside safe zone once inset=1
        st["tanks"]["A"]["x"], st["tanks"]["A"]["y"] = 0, 0
        nxt, evs = tank_engine.step_turn(st, {"A": "hold"})
        self.assertEqual(nxt["tanks"]["A"]["hp"], 2)
        self.assertTrue(any(e["type"] == "hit" and e.get("cause") == "storm" for e in evs))

    def test_heuristic_ai_runs_match_cleanly(self):
        st = tank_engine.new_state(8842)
        cfg = {"models": {s: "local" for s in st["seats"]}}
        for _ in range(5):
            decisions = tank_ai.decide_turn(st, cfg)
            actions = {s: d["action"] for s, d in decisions.items()}
            st, _ = tank_engine.step_turn(st, actions)
        self.assertEqual(st["turn"], 5)

    def test_tank_runner_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TANK_DB")
            os.environ["ORBIT_TANK_DB"] = str(Path(tmp) / "tank.db")
            try:
                from games.tank.runner import TankManager

                mgr = TankManager()
                mid = mgr.create(555, {s: "local" for s in tank_engine.SEAT_IDS}, max_turns=40)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["turn"], 0)
                self.assertEqual(len(f0["state"]["tanks"]), 4)
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TANK_DB", None)
                else:
                    os.environ["ORBIT_TANK_DB"] = old


if __name__ == "__main__":
    unittest.main()
