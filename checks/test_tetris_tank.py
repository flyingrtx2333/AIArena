"""Unit tests for AI Arena catalog, global leaderboard, Tetris Arena, and Tank Arena."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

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

    def test_banter_uses_completed_turn_and_seat_specific_events(self):
        state = tetris_engine.new_state(777, seats=["A", "B"], max_turns=15)
        models = {"A": "p|qwen", "B": "p|hy4"}
        previous = {"A": {"score": 100, "seconds": 191.41}, "B": {"score": 0, "seconds": 1.22}}
        def prompt():
            return tetris_ai._build_user_prompt(state, "B", "T", [], [], models, previous)

        self.assertNotIn("秒", prompt())
        state["turn"] = 2
        state["players"]["A"].update(score=110, taunt="hy4(B)，接招", plan="private")
        state["players"]["B"].update(score=350, taunt="别发呆")
        state["events"] = [
            {"type": "clear", "seat": "B", "lines": 2, "combo": 2, "target": "A", "garbage": 2},
            {"type": "garbage_in", "seat": "A", "count": 2},
        ]
        self.assertIn('上轮1.22秒 消2 2连 向对手发2行 喊"别发呆"', prompt())
        self.assertIn('被我反超 上轮191.41秒 吃2行 喊"hy4，接招"', prompt())
        self.assertNotIn("(A)", prompt())
        self.assertNotIn("(B)", prompt())
        self.assertNotIn("B 号选手", tetris_ai._build_system_prompt(state, "B", models))
        self.assertNotIn("private", prompt())
        previous["A"] = {"changed": True}
        self.assertNotIn("接招", prompt())
        self.assertIn("刚换人", prompt())

    def test_speech_preserves_model_letters(self):
        clean = tetris_ai._clean_taunt
        self.assertEqual(clean("hy4-flash(B)，别太自信了！"), "hy4-flash，别太自信了！")
        self.assertEqual(clean("DeepSeek（A），接招"), "DeepSeek，接招")
        self.assertEqual(clean("B号选手，别跑"), "你，别跑")
        self.assertEqual(clean("Qwen-35B-A3B，别掉线"), "Qwen-35B-A3B，别掉线")

    def test_compact_prompt_preserves_six_moves_and_static_prefix(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        models = {"A": "p|nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b", "B": "p|hy4-flash"}
        prefix = tetris_ai._build_system_prompt(state, "A", models)
        self.assertIn("nemotron", prefix)
        self.assertNotIn("120b", prefix)
        state["turn"] = 50
        state["players"]["B"]["taunt"] = "催我？你先补洞吧"
        self.assertEqual(prefix, tetris_ai._build_system_prompt(state, "A", models))
        for piece in tetris_engine.PIECE_NAMES:
            board = state["players"]["A"]["board"]
            moves = tetris_ai._select_candidates(tetris_engine.legal_placements(board, piece), 6)
            msg = tetris_ai._build_user_prompt(state, "A", piece, "OST", moves, models)
            self.assertIn("催我？你先补洞吧", msg)
            self.assertNotIn("..........", msg)
            self.assertEqual(len(moves), 6)
            for idx, move in enumerate(moves):
                rot = move["rot"]
                left = min(x for x, y in tetris_engine.SHAPES[piece][rot]) + move["x"]
                self.assertIn(f'\n{idx}:{rot}{left} {move["max_height"]} {move["holes"]} {move["bumpiness"]}', msg)
        models["B"] = "p|nemotron-4.0-other"
        self.assertIn("120b", tetris_ai._build_system_prompt(state, "A", models))

    def test_compact_reply_and_legacy_json(self):
        parse = tetris_ai._parse_reply
        self.assertEqual(parse("001|稳铺低起|先看我起手", 6), (1, "稳铺低起", "先看我起手"))
        self.assertEqual(parse("0:20|降高|接招", 6), (0, "降高", "接招"))
        self.assertEqual(parse("选3｜消行｜hy4(B)，接招", 6), (3, "消行", "hy4，接招"))
        self.assertEqual(parse('{"choice":"2","plan":"补洞","taunt":"接招"}', 3), (2, "补洞", "接招"))
        self.assertIsNone(parse("3|选1|数字2", 3))
        self.assertIsNone(parse("你只有2秒", 6))

    def test_compact_stream_usage_and_invalid_choice(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        models = {"A": "p|test", "B": "local"}
        published = []
        def chat(*args, **kwargs):
            for i in range(1, len(reply) + 1):
                args[6](reply[:i])
            return reply, {"prompt_tokens": 300, "completion_tokens": 15,
                           "prompt_tokens_details": {"cached_tokens": 128}}

        with patch.object(tetris_ai.connections, "token_for", return_value=""), \
             patch.object(tetris_ai.connections, "chat", side_effect=chat) as send:
            for reply, invalid in [("0:20|降高|接招", False), ("001|降高|接招", False), ("9|降高|接招", True)]:
                result = tetris_ai._decide_seat(state, "A", models["A"], lambda _, s: published.append(s), models)
                self.assertEqual(bool(result["failed"]), invalid)
                self.assertEqual(result["cached_tokens"], 128)
                self.assertEqual(result["input_tokens"], 300)
                self.assertEqual(result["output_tokens"], 15)
                if not invalid:
                    self.assertEqual(result["thought"], "降高")
                    self.assertEqual(result["action"]["taunt"], "接招")
            self.assertEqual(published, [])
            self.assertEqual(send.call_count, 3)

    def test_ready_seat_does_not_wait_for_first_seat(self):
        from threading import Event

        state = tetris_engine.new_state(777, seats=["A", "B"], max_turns=15)
        ready = []
        second_done = Event()

        def decide(state, seat, *args):
            if seat == "A":
                self.assertTrue(second_done.wait(3))
            return {"seat": seat}

        def notify(seat, decision):
            ready.append(decision["seat"])
            if seat == "B":
                second_done.set()

        with patch.object(tetris_ai, "_decide_seat", decide):
            results = tetris_ai.decide_turn(state, {}, on_ready=notify)
        self.assertEqual(ready, ["B", "A"])
        self.assertEqual(list(results), ["A", "B"])

    def test_auto_budget_respects_seat_and_explicit_modes(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        models = {"A": "p|a", "B": "p|b"}
        previous = {"A": {"needs_reasoning_room": True}}
        api = tetris_ai.connections
        with (
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "settings") as settings,
            patch.object(api, "chat", return_value=("0|稳铺|接招", {})) as send,
        ):
            for seat, mode, limit in (("A", "auto", 256), ("B", "auto", 128),
                                      ("A", "off", 128), ("A", "on", 1024)):
                settings.return_value = {"mode": mode, "budget": 1024}
                tetris_ai._decide_seat(state, seat, models[seat], models=models, previous=previous)
                self.assertEqual(send.call_args.args[4], limit)
            self.assertEqual(send.call_count, 4)

    def test_three_failures_pause_after_saving_and_resume_once(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_TETRIS_DB": str(Path(tmp) / "test.db")}):
            from games.tetris.runner import TetrisManager

            manager = TetrisManager()
            self.addCleanup(manager.db.close)
            models = {"A": "p|a", "B": "local"}
            mid = manager.create(123, models, max_turns=20)
            api = tetris_ai.connections
            outage = api.PlatformError("stream_error", "unavailable")
            usage = {"prompt_tokens": 259, "completion_tokens": 128,
                     "completion_tokens_details": {"reasoning_tokens": 124}}
            empty = api.EmptyReply({"finish_reason": "length"}, usage, 128)

            # Drive the real runner synchronously, skipping playback delays.
            def wait(timeout):
                if not manager.status["running"]:
                    raise StopIteration

            with (
                patch.object(manager.lock, "wait", side_effect=wait),
                patch.object(api, "token_for", return_value=""),
                patch.object(api, "chat", side_effect=[outage, empty, outage, ("0|稳铺|接招", {})]) as send,
            ):
                manager.control({"action": "play"})
                with self.assertRaises(StopIteration):
                    manager._loop()
                self.assertEqual(manager.match_info(mid)["latest"], 3)
                self.assertEqual([c.args[4] for c in send.call_args_list], [128, 128, 256])
                self.assertIn("A 席连续 3", manager.status["error"])
                self.assertFalse(manager.status["busy"])
                self.assertEqual(manager.listing()[0]["usage"]["tokens"], 387)
                switched = manager.previous_turn(mid, 3, dict(models, A="p|other"))
                self.assertTrue(switched["A"]["changed"])
                self.assertNotIn("failures", switched["A"])
                manager.control({"action": "step"})
                with self.assertRaises(StopIteration):
                    manager._loop()
                self.assertEqual(send.call_count, 4)
                self.assertEqual(send.call_args.args[4], 128)
                self.assertFalse(manager.status["error"])
                self.assertNotIn("failures", manager.previous_turn(mid, 4, models)["A"])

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
                models = {"A": "p|a", "B": "p|b"}
                mgr.db.executemany(
                    "INSERT INTO calls(match_id,turn,seat,model,seconds,failed,created) VALUES(?,?,?,?,?,?,0)",
                    [(mid, 1, "A", "p|a", 191.41, ""), (mid, 1, "B", "p|b", 90, "timeout"),
                     (mid, 2, "A", "p|a", 999, ""), (mid + 1, 1, "A", "p|a", 888, "")],
                )
                recap = mgr.previous_turn(mid, 1, models)
                self.assertEqual(recap["A"], {"score": 0, "seconds": 191.41})
                self.assertNotIn("seconds", recap["B"])
                models["A"] = "p|other"
                self.assertEqual(mgr.previous_turn(mid, 1, models)["A"], {"score": 0, "changed": True})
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

    def test_tank_runner_upgrades_unplayed_legacy_match(self):
        import json
        import sqlite3

        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TANK_DB")
            db_path = Path(tmp) / "tank.db"
            os.environ["ORBIT_TANK_DB"] = str(db_path)
            try:
                from games.tank.runner import TankManager

                mgr = TankManager()
                mid = mgr.active_id()
                legacy_state = tank_engine.new_state(8842)
                self.assertNotEqual(legacy_state.get("mode"), "ricochet")
                mgr.db.execute(
                    "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
                    (json.dumps(legacy_state), mid),
                )
                mgr.db.execute("UPDATE matches SET latest=0 WHERE id=?", (mid,))
                mgr.db.commit()
                mgr.db.close()

                upgraded = TankManager()
                self.assertEqual(upgraded.frame(mid, 0)["state"].get("mode"), "ricochet")
                upgraded.db.close()

                conn = sqlite3.connect(str(db_path))
                conn.execute(
                    "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
                    (json.dumps(legacy_state), mid),
                )
                conn.execute("UPDATE matches SET latest=1 WHERE id=?", (mid,))
                conn.commit()
                conn.close()

                played = TankManager()
                self.assertNotEqual(played.frame(mid, 0)["state"].get("mode"), "ricochet")
                played.db.close()
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TANK_DB", None)
                else:
                    os.environ["ORBIT_TANK_DB"] = old


if __name__ == "__main__":
    unittest.main()
