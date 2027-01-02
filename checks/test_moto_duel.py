"""Interactive races are read-only consumers of archived model programs."""
import importlib.util
import json
import sqlite3
import sys
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from games.moto import engine, policies
from games.moto.duel import Duels

MODEL = "openai|offline"
CODE = "function decide(g){return {x:g.me.x,gas:1,guard:g.others[0].x<3}}"
INPUT = dict(steer=0, kick=0, guard=False, boost=False, brake=False)
HAS_JS = sys.platform == "darwin" and importlib.util.find_spec("quickjs")


class DuelTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE matches (id, config, latest, result);
            CREATE TABLE frames (match_id, turn, state);
            CREATE TABLE moto_scripts (match_id, seat, code);
        """)
        self.duels = Duels(SimpleNamespace(db=self.db, lock=threading.Lock()))
        self.addCleanup(self.duels.close)
        self.command = self.duels.command
        generate = patch.object(policies, "generate", side_effect=AssertionError("must not regenerate"))
        generate.start()
        self.addCleanup(generate.stop)

    def save(self, mid, points, *, model=MODEL, code=CODE, fault="", demo=False, remaining=0, bonus=0):
        seats = list("AB"[:len(points)])
        config = dict(models=dict.fromkeys(seats, model), max_turns=1 + remaining, demo=demo)
        scores = [dict(seat=k, points=p, bonus=bonus, place=1 if p - bonus == 25 else 2, time=60,
                       fault=fault) for k, p in zip(seats, points)]
        self.db.execute("INSERT INTO matches VALUES (?,?,1,'finished')", (mid, json.dumps(config)))
        self.db.execute("INSERT INTO frames VALUES (?,1,?)", (mid, json.dumps(dict(scores=[scores]))))
        self.db.execute("INSERT INTO moto_scripts VALUES (?,'A',?)", (mid, code))

    def start(self, source=1):
        return self.command(dict(action="duel_start", source=source, model=MODEL, seed=6727, world="city"))

    def test_best_valid_program_per_route_and_stale_selection(self):
        self.assertEqual(self.command(dict(action="duel_list"))["opponents"], [])
        self.save(1, [18])
        self.save(2, [25, 8])
        self.save(3, [25], fault="failed")
        self.save(4, [25], demo=True)
        self.save(5, [25], remaining=2)
        self.save(6, [25], code=" ")
        self.save(7, [25], model="local")
        self.save(8, [19], bonus=4)
        self.save(9, [25], model="another|offline")
        choices = self.command(dict(action="duel_list"))["opponents"]
        self.assertEqual([(o["model"], o["source"]) for o in choices], [("another|offline", 9), (MODEL, 1)])
        self.assertNotIn(CODE, json.dumps(choices))
        self.save(10, [25, 18])
        with self.assertRaisesRegex(ValueError, "已更新"):
            self.start()
        best = self.command(dict(action="duel_list"))["opponents"][1]
        self.assertEqual((best["source"], best["average"], best["runs"]), (10, 21.5, 2))

    def test_public_choices_hide_both_routes_but_select_the_right_program(self):
        self.save(1, [25], model="private|workbuddy_4080:glm-5.4")
        self.save(2, [18], model="other|org/glm-5.4", code="second program")
        options = self.command(dict(action="duel_list"), public=True)["opponents"]
        self.assertEqual([o["model"] for o in options], ["cast-1-A|glm-5.4", "cast-2-A|glm-5.4"])
        self.assertNotIn("workbuddy", json.dumps(options))
        with patch("games.moto.duel.local_race", return_value={}) as race:
            self.command(dict(action="duel_local", opponents=options, seed=7, world="city"), public=True)
            self.assertEqual([code for _, code in race.call_args.args[0]], [CODE, "second program"])
        self.assertIn("workbuddy", json.dumps(self.command(dict(action="duel_list"))))

    def test_invalid_input_exit_and_idle_cleanup(self):
        self.save(1, [25])
        session = self.start()["session"]
        step = dict(action="duel_step", session=session, tick=0, **INPUT)
        for invalid in (dict(tick=1), dict(steer=2), dict(guard=1), dict(kick=True)):
            with self.assertRaises(ValueError):
                self.command({**step, **invalid})
        self.assertEqual(self.duels.games[session].tick, 0)
        self.command(dict(action="duel_exit", session=session))
        with self.assertRaisesRegex(ValueError, "过期"):
            self.command(step)
        session = self.start()["session"]
        self.duels.games[session].last -= 121
        self.duels.timer.cancel()
        self.duels.sweep()
        self.assertFalse(self.duels.games)

    @unittest.skipUnless(HAS_JS, "requires the macOS QuickJS sandbox")
    def test_saved_code_reacts_to_human_and_finishes_without_changing_history(self):
        self.save(1, [25])
        self.save(2, [18], code="function decide(){throw Error()}")
        before = self.db.total_changes
        game = self.start()
        self.assertNotIn(CODE, json.dumps(game))
        self.assertEqual(game["frame"]["course"]["world"], "city")
        step = dict(action="duel_step", session=game["session"], **INPUT)
        packet = self.command(dict(step, tick=0, kick=1, steer=1))
        self.assertTrue(packet["sample"][1][5] & engine.BLOCK)
        self.assertTrue(any(e["kind"] == "block" for e in packet["events"].values()))
        with self.assertRaisesRegex(ValueError, "进度"):
            self.command(dict(step, tick=0))
        for tick in range(1, round(engine.TIMEOUT / engine.DT)):
            packet = self.command(dict(step, tick=tick, boost=True, steer=1 if tick < 3 else 0))
            if tick == 4:
                self.assertFalse(packet["sample"][1][5] & engine.BLOCK)
            if packet["done"]:
                break
        self.assertTrue(packet["done"])
        self.assertTrue(packet["times"])
        self.assertFalse(self.duels.games)
        self.assertEqual(before, self.db.total_changes)

    @unittest.skipUnless(HAS_JS, "requires the macOS QuickJS sandbox")
    def test_incompatible_script_stops_without_substitution(self):
        self.save(1, [25], code="function decide(){throw Error()}")
        session = self.start()["session"]
        with self.assertRaisesRegex(ValueError, "历史策略运行失败"):
            self.command(dict(action="duel_step", session=session, tick=0, **INPUT))
        self.assertFalse(self.duels.games)

    @unittest.skipUnless(HAS_JS, "requires the macOS QuickJS sandbox")
    def test_20hz_substep_fractional_steer_and_corner_assist(self):
        self.save(1, [25])
        game = self.command(dict(action="duel_start", source=1, model=MODEL, seed=6727, world="city", hz=20))
        self.assertAlmostEqual(game["frame"]["dt"], 0.05)
        step = dict(action="duel_step", session=game["session"], **INPUT, assist=True)
        # Reject bool or out-of-range float steer and invalid assist.
        for bad in (dict(steer=True), dict(steer=1.2), dict(steer=float("nan")), dict(assist=1)):
            with self.assertRaises(ValueError):
                self.command({**step, "tick": 0, **bad})
        # Fractional left steer responds within 50 ms, then centers rapidly on release.
        vx_hist = []
        for tick in range(18):
            steer = -0.5 if tick < 8 else 0.0
            packet = self.command(dict(step, tick=tick, steer=steer))
            vx_hist.append(packet["sample"][0][10])
        self.assertLess(vx_hist[0], -0.2)
        self.assertLess(vx_hist[7], -2.0)
        self.assertGreater(vx_hist[15], -0.3)
        self.command(dict(action="duel_exit", session=game["session"]))
        self.assertFalse(self.duels.games)

    @unittest.skipUnless(HAS_JS, "requires the macOS QuickJS sandbox")
    def test_duel_local_returns_ai_reference_without_session_or_code(self):
        self.save(1, [25])
        data = self.command(dict(action="duel_local", source=1, model=MODEL, seed=6727, world="coast"))
        self.assertNotIn(CODE, json.dumps(data))
        self.assertFalse(self.duels.games)
        frame = data["frame"]
        self.assertTrue(len(frame["ai"]) > 20)
        self.assertGreater(frame["ai"][-1][0], 500)

    def test_duel_save_persists_archive_only_replay(self):
        self.save(1, [25])
        # Add columns expected by real matches/frames tables.
        self.db.executescript("""
            DROP TABLE matches; DROP TABLE frames;
            CREATE TABLE matches (id INTEGER PRIMARY KEY AUTOINCREMENT, seed INT, config TEXT, latest INT, winner TEXT, result TEXT, created INT);
            CREATE TABLE frames (match_id INT, turn INT, state TEXT, events TEXT);
        """)
        self.db.execute(
            "INSERT INTO matches(id,seed,config,latest,winner,result,created) VALUES(1,6727,?,1,'A','A win',100)",
            (json.dumps(dict(models=dict(A=MODEL, B=MODEL), max_turns=1)),),
        )
        self.db.execute(
            "INSERT INTO frames VALUES(1,1,?, '[]')",
            (json.dumps(dict(scores=[[dict(seat="A", points=25, place=1, time=60, fault="")]])),),
        )
        samples = [
            [[0.0, 2.4, 32.0, 100, 65.0, 0, 0, 0.0], [0.0, 4.0, 32.0, 100, 65.0, 0, 0, 0.0]],
            [[3200.0, 2.1, 61.0, 100, 40.0, 0, 0, 0.0], [3180.0, 3.8, 59.0, 100, 45.0, 0, 0, 0.0]],
        ]
        saved = self.duels.command(
            dict(action="duel_save", seed=6727, world="coast", model=MODEL, samples=samples, times=dict(A=58.2, B=58.9)),
            player="测试玩家",
        )
        mid = saved["id"]
        self.assertGreater(mid, 1)
        cfg_raw, latest, winner, result = self.db.execute(
            "SELECT config, latest, winner, result FROM matches WHERE id=?", (mid,)
        ).fetchone()
        cfg = json.loads(cfg_raw)
        self.assertTrue(cfg["archive_only"])
        self.assertEqual(cfg["models"]["A"], "human|测试玩家")
        self.assertEqual((latest, winner, result), (1, "A", "A win"))
        state_raw, = self.db.execute("SELECT state FROM frames WHERE match_id=? AND turn=1", (mid,)).fetchone()
        state = json.loads(state_raw)
        self.assertEqual(len(state["samples"]), 2)
        choice = self.command({"action": "duel_list"}, public=True)["opponents"][0]
        replay = self.command(dict(action="duel_save", seed=6727, world="coast", opponents=[choice["model"]],
                                   samples=samples, times=dict(A=58.2, B=58.9)), public=True)
        cfg, = self.db.execute("SELECT config FROM matches WHERE id=?", (replay["id"],)).fetchone()
        self.assertEqual(json.loads(cfg)["models"]["B"], MODEL)

    @unittest.skipUnless(HAS_JS, "requires the macOS QuickJS sandbox")
    def test_duel_local_supports_multiple_opponents(self):
        other = "another|offline"
        self.save(1, [25], model=MODEL)
        self.save(2, [25], model=other)
        data = self.command(dict(
            action="duel_local", seed=6727, world="coast",
            opponents=[dict(model=MODEL, source=1), dict(model=other, source=2)],
        ))
        self.assertNotIn(CODE, json.dumps(data))
        frame = data["frame"]
        self.assertEqual(frame["seats"], ["A", "B", "C"])
        self.assertEqual(len(frame["ais"]), 2)
        self.assertEqual(len(frame["samples"][0]), 3)
