"""Offline competition contracts. No credentials, live databases or paid requests."""

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit
from unittest.mock import patch

from games.tank import ai, program, ricochet
from games.tank.runner import TankManager

CODE = "function decide(g){return {move:-1,aim:g.bearing,fire:false}}"
USAGE = {"prompt_tokens": 110, "completion_tokens": 20, "_finish": "stop"}
HAS_JS = sys.platform == "darwin" and all(
    importlib.util.find_spec(m) for m in ("numpy", "quickjs")
)


class ProgrammingContract(unittest.TestCase):
    def test_mode_is_scoped_to_new_game(self):
        m = object.__new__(TankManager)
        self.assertEqual(m.new_options({}), {"decision_mode": "program"})
        self.assertEqual(
            m.new_options({"decision_mode": "realtime"}), {"decision_mode": "realtime"}
        )
        with self.assertRaises(ValueError):
            m.new_state(8, list("AB"), 80, decision_mode="bad")
        self.assertEqual(
            m.new_state(8, list("AB"), 80), ricochet.create(8, list("AB"), 80)
        )

    def test_opening_uses_real_map_without_starting_a_match(self):
        from aiarena.http import games

        request = SimpleNamespace(
            app=SimpleNamespace(sources={"tank": object.__new__(TankManager)}),
            send=lambda data, code=200, **kw: (code, data),
        )

        def read(role, query):
            return games.get(request, role, "tank", "opening", urlsplit("?" + query))

        with patch.object(program, "check_sandbox", side_effect=AssertionError):
            for count in (2, 4, 8):
                self.assertEqual(
                    read("owner", f"count={count}&seed=-73"),
                    (200, ricochet.create(-73, list("ABCDEFGH"[:count]), 80)),
                )
            self.assertEqual(
                read("owner", "count=8&seed=55&team_mode=1"),
                (200, ricochet.create(55, "ABCDEFGH", 80, team_mode=True)),
            )
            self.assertEqual(read("owner", "count=4&seed=55&team_mode=1")[0], 400)
            for role in ("member", "spectator"):
                self.assertEqual(read(role, "count=2&seed=4")[0], 403)
            for query in ("", "count=1&seed=4", "count=4&seed=abc", f"count=2&seed={2**63}"):
                self.assertEqual(read("owner", query)[0], 400)

    def test_prewarm_failure_does_not_disable_real_time(self):
        m = object.__new__(TankManager)
        with (
            patch.object(program, "check_sandbox", side_effect=program.BadStrategy) as warm,
            patch("aiarena.matches.arcade.ArcadeManager._loop") as loop,
        ):
            m._loop()
            warm.assert_called_once()
            loop.assert_called_once()
            self.assertEqual(m.new_state(4, list("AB"), 80)["turn"], 0)
            with self.assertRaisesRegex(ValueError, "编程沙盒不可用"):
                m.new_state(4, list("AB"), 80, decision_mode="program")

    def test_private_generation_never_submits_secrets(self):
        self.assertEqual(program._code("```js\n" + CODE + "\n```", ""), CODE)
        for bad in ("just text", CODE + " //secret-value"):
            with self.assertRaises(program.BadStrategy):
                program._code(bad, "secret-value")


@unittest.skipUnless(HAS_JS, "Requires the macOS tank sandbox")
class ProgramTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(
            patch.dict(os.environ, ORBIT_TANK_DB=str(Path(tmp.name) / "test.db"))
        )
        self.enterContext(patch.object(ai.connections, "token_for", return_value=""))
        self.chat = self.enterContext(
            patch.object(ai.connections, "chat", return_value=(CODE, USAGE))
        )
        self.m = TankManager()
        self.addCleanup(self.m.db.close)
        self.enterContext(patch.object(TankManager, "available", return_value=True))
        self.models = {"A": "demo|one", "B": "demo|two"}
        self.m.control({"action": "new", "seed": 4, "models": self.models})
        self.mid = self.m.active_id()

    def step(self):
        self.m.control({"action": "step"})
        with (
            patch.object(self.m.lock, "wait", side_effect=StopIteration),
            self.assertRaises(StopIteration),
        ):
            self.m._loop()
        self.assertFalse(self.m.status["busy"])
        return self.m.match_info(self.mid)["latest"]

    def test_writing_clock_is_public_but_not_the_stream(self):
        from aiarena.application import viewer_status

        self.m.status.update(busy=True, streams={
            "A": dict(writing_since=55, thought="private"),
            "B": dict(writing_since=54, done=True, seconds=3.61),
        })
        with patch("games.tank.runner.time.monotonic", return_value=60.25):
            raw = self.m.status_payload()
        public = viewer_status(raw, "spectator")
        self.assertEqual(public["streams"], {})
        self.assertNotIn("private", json.dumps(public))
        self.assertEqual(public["program_progress"], {
            "A": dict(phase="writing", seconds=5.25),
            "B": dict(phase="ready", seconds=3.61),
        })
        self.m.status.update(busy=False, streams={})
        self.assertNotIn("program_progress", self.m.status_payload())
        self.assertEqual(self.step(), 1)
        self.assertNotIn("program_progress", self.m.status_payload())

    def test_generation_saved_once_and_reused_after_restart(self):
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(
            self.m.match_info(self.mid)["config"]["decision_mode"], "program"
        )
        self.assertNotIn(
            "function decide",
            json.dumps(
                [
                    self.m.calls(self.mid),
                    self.m.frame(self.mid, 1),
                    self.m.status_payload(),
                ]
            ),
        )
        self.m.db.close()
        self.m = TankManager()
        self.addCleanup(self.m.db.close)
        self.assertEqual(self.step(), 2)
        self.assertEqual(self.chat.call_count, 2)
        self.m.control(dict(action="seat_model", seat="B", model="demo|three"))
        self.assertEqual(self.step(), 3)
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.chat.call_args.args[2], "three")
        self.assertEqual(sum(c["input_tokens"] for c in self.m.calls(self.mid)), 330)

    def test_partial_failure_and_explicit_retry(self):
        def fail(p, token, model, *args, **kwargs):
            return (CODE if model == "one" else "broken", USAGE)

        self.chat.side_effect = fail
        self.assertEqual(self.step(), 0)
        self.assertIn("B", self.m.status["error"])
        self.chat.side_effect = None
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.chat.call_args.args[2], "two")
        self.assertEqual(sum(bool(c["failed"]) for c in self.m.calls(self.mid)), 1)

    def test_later_code_failure_does_not_call_model_until_resumed(self):
        def bad(p, token, model, *args, **kwargs):
            return (
                CODE
                if model == "one"
                else CODE.replace(
                    "return", 'if(g.turn>1) throw Error("private");return'
                ),
                USAGE,
            )

        self.chat.side_effect = bad
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.step(), 1)
        self.assertNotIn("private", self.m.status["error"])
        self.assertEqual(self.chat.call_count, 2)
        self.chat.side_effect = None
        self.assertEqual(self.step(), 2)
        self.assertEqual(self.chat.call_count, 3)

    def test_four_seats_share_no_pending_orders(self):
        st = ricochet.create(3, list("ABCD"), 80)
        cfg = dict(decision_mode="program", models={s: "demo|" + s for s in "ABCD"})
        mid = self.m.create(3, cfg["models"], decision_mode="program")
        self.chat.return_value = (
            "function decide(g){return {move:-1,aim:g.targets.length,fire:g.moves.length===361 && g.shots.length===360 && !g.orders}}",
            USAGE,
        )
        a, _ = self.m._collect_turn(mid, st, cfg)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(list(a), list("ABCD"))
        self.assertTrue(all(x["fire"] and x["aim"] == 3 for x in a.values()))
        self.assertEqual(st, ricochet.create(3, list("ABCD"), 80))

    def test_one_script_per_route_not_per_seat(self):
        models = {s: "google|gemini" for s in "ABCDEFGH"}
        models.update(A="openai|gpt", H="qwen@google|gemini")
        self.m.control(dict(action="new", models=models))
        self.mid = self.m.active_id()
        self.chat.return_value = (
            "function decide(g){if(g.targets.length!==7 || g.allies.length || globalThis.used) throw Error();"
            "globalThis.used=true;return {move:-1,aim:g.me.seat.charCodeAt(0),fire:false}}",
            USAGE,
        )
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 2)
        calls = self.m.calls(self.mid)
        self.assertCountEqual([c["model"] for c in calls], ["openai|gpt", "google|gemini"])
        self.assertEqual(sum(c["input_tokens"] for c in calls), 220)
        tanks = self.m.frame(self.mid, 1)["state"]["tanks"]
        self.assertEqual([tanks[s]["angle"] for s in models], list(range(65, 73)))
        self.m.db.close()
        self.m = TankManager()
        self.addCleanup(self.m.db.close)
        self.m.control(dict(action="seat_model", seat="B", model="openai|gpt"))
        self.assertEqual(self.step(), 2)
        self.assertEqual(self.chat.call_count, 2)
        self.m.control(dict(action="seat_model", seat="G", model="other|gemini"))
        self.assertEqual(self.step(), 3)
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.chat.call_args.args[0], "other")

    def test_same_model_on_both_teams_and_failed_sibling(self):
        models = dict.fromkeys("ABCDEFGH", "demo|one")
        self.m.control(dict(action="new", models=models, team_mode=True))
        self.mid = self.m.active_id()
        self.chat.return_value = (
            CODE.replace("return", 'if(g.me.seat==="H") throw Error("private");return'), USAGE
        )
        self.assertEqual(self.step(), 0)
        self.assertNotIn("private", self.m.status["error"])
        self.assertEqual(self.chat.call_count, 1)
        self.assertEqual(len(self.m.calls(self.mid)), 1)
        self.assertTrue(self.m.calls(self.mid)[0]["failed"])
        self.chat.return_value = (
            "function decide(g){if(g.targets.length!==4 || g.allies.length!==3 || "
            "g.targets.some(t=>(t.enemy.seat<'E')===(g.me.seat<'E'))) throw Error();"
            "return {move:-1,aim:g.bearing,fire:false}}",
            USAGE,
        )
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 2)
        self.assertIn("4v4", self.chat.call_args.args[3])
        self.assertTrue(self.m.match_info(self.mid)["config"]["team_mode"])
        self.m.control(dict(action="new", models=models, team_mode=True))
        self.mid = self.m.active_id()
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 3)

    def test_isolation_timeout_and_type_guards(self):
        st = ricochet.create(1, list("AB"), 80)
        view = program.check_sandbox()(st, "A")
        for code in [
            'function decide(){require("fs")}',
            "function decide(){while(true){}}",
            CODE.replace("move:-1", "move:true"),
            CODE.replace("fire:false", "fire:1"),
            CODE.replace("move:-1", "move:360"),
        ]:
            with self.assertRaises(program.BadStrategy):
                program.execute(code, view)
        self.assertIsNone(program.execute(CODE, view)["move"])
