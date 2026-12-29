"""Offline competition contracts. No credentials, live databases or paid requests."""

import importlib.util
import json
import os
import sys
import tempfile
import threading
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
    def test_stream_failure_retry_and_repair_are_independent(self):
        state = {"seats": ["A", "B"], "max_turns": 80}
        chunk = b'data: {"choices":[{"delta":{"content":"private-draft"}}],"usage":{"prompt_tokens":12}}\n'
        done = b'data: [DONE]\n'
        ok = {"choices": [{"finish_reason": "stop", "message": {"content": CODE}}]}
        for fail_at in (0, 1):
            saved, validated = [], []
            def send(p, token, body, publish):
                if len(saved) == fail_at:
                    return ai.connections.read_stream([chunk, done] if fail_at else [chunk], token, publish)
                return ok

            def validate(code):
                validated.append(code)
                if len(validated) == 1:
                    raise program.ScriptError("TypeError")
                return {"A": 1}

            with (
                self.subTest(fail_at=fail_at),
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(ai.connections, "game_options", return_value={}),
                patch.object(ai.connections, "call", side_effect=send) as wire,
            ):
                actions, _ = program.generate(state, "A", "openai|demo", validate,
                                              lambda s,r,c: saved.append(r), lambda *_: None)
            self.assertEqual(actions, {"A": 1})
            self.assertEqual(validated, [CODE, CODE])
            self.assertEqual(wire.call_count, 3)
            self.assertEqual(wire.call_args_list[fail_at].args[2], wire.call_args_list[fail_at+1].args[2])
            failed = saved[fail_at]
            self.assertEqual((failed["failed"], failed["input_tokens"]), ("策略传输中断", 12))
            receipts = [json.loads(r["response"]) for r in saved]
            self.assertEqual(receipts[fail_at]["transport"], {
                "category":"stream_incomplete", "done":bool(fail_at), "finish_seen":False,
                "received_bytes":len(chunk) + fail_at * len(done), "end":"done" if fail_at else "eof",
            })
            self.assertTrue(receipts[fail_at+1]["transport_retry"])
            self.assertEqual([r["repair"] for r in receipts], [False, bool(fail_at), True])
            self.assertNotIn("private-draft", str(saved))

    def test_socket_reset_during_stream_preserves_only_safe_diagnostics(self):
        chunk = b'data: {"choices":[{"finish_reason":"stop"}]}\n'
        def reset():
            yield chunk
            raise ConnectionResetError("sensitive")
        with self.assertRaises(ai.connections.PlatformError) as error:
            ai.connections.read_stream(reset(), "", lambda *_: None)
        self.assertEqual(error.exception.stream, {
            "received_bytes":len(chunk), "finish_seen":True, "done":False, "end":"reset",
        })
        self.assertNotIn("sensitive", str(error.exception))

    def test_truncated_event_and_malformed_complete_event_are_distinct(self):
        partial = b'data: {"choices":[{"delta":{"content":"\xe5\xad'
        with self.assertRaises(ai.connections.PlatformError) as error:
            ai.connections.read_stream([partial], "", lambda *_: None)
        self.assertEqual(error.exception.stream["end"], "partial_event")
        self.assertEqual(error.exception.stream["received_bytes"], len(partial))
        with self.assertRaises(json.JSONDecodeError):
            ai.connections.read_stream([b'data: {bad}\n'], "", lambda *_: None)

    def test_uncapped_program_default_does_not_change_realtime_settings(self):
        manager = SimpleNamespace(lock=threading.Lock(), status={"streams": {}})
        state = {"seats": ["A", "B"], "max_turns": 80}
        saved = {"budget": 1024, "mode": "off", "effort": "high"}
        reply = {"choices": [{"finish_reason": "stop", "message": {"content": CODE}}]}
        for platform in ("openrouter", "openai", "flyingrtx", "lan-test"):
            with (
                self.subTest(platform=platform),
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(ai.connections, "game_options", return_value={"tank": {"*": saved}}),
                patch.object(ai.connections, "call", return_value=reply) as send,
            ):
                program._generate(manager, state, ["A"], platform + "|demo", lambda _: {}, lambda *_: None)
                send.assert_called_once()
                body = send.call_args.args[2]
                self.assertFalse({"max_tokens", "max_completion_tokens"} & body.keys())
                if platform == "openrouter":
                    self.assertEqual(body["reasoning"], {"effort": "low"})
                elif platform == "lan-test":
                    self.assertEqual(body["chat_template_kwargs"], {"enable_thinking": True})
                    ai.connections.chat(platform, "", "demo", "", 16384, preference=saved)
                    self.assertEqual(send.call_args.args[2]["max_tokens"], 4096)
                else:
                    self.assertEqual(body["reasoning_effort"], "low")
                realtime = ai.connections.game_settings(platform, "demo", None, game="tank")
                self.assertEqual((realtime["budget"], realtime["mode"], realtime["effort"]), (1024, "off", "high"))

    def test_program_budget_frozen_for_repair_and_receipts(self):
        state = {"seats": ["A", "B"], "max_turns": 80}
        for platform in ("openrouter", "openai", "lan-test"):
            key = platform + "|demo"
            for cap in (0, 32768, 65536):
                rows = {"*": {"budget": 16384}, key: {"budget": cap, "effort": "medium"}}
                saved = []
                def validate(code):
                    if not saved:
                        rows[key] = {"budget": 4096}
                        raise program.ScriptError("invalid")
                with (
                    self.subTest(platform=platform, cap=cap),
                    patch.object(ai.connections, "token_for", return_value=""),
                    patch.object(ai.connections, "game_options", return_value={"tank-program": rows}),
                    patch.object(ai.connections, "call", return_value={
                        "choices": [{"finish_reason": "stop", "message": {"content": CODE}}]
                    }) as send,
                ):
                    program.generate(state, "A", key, validate, lambda s,r,c: saved.append(json.loads(r["response"])),
                                     lambda *_: None)
                    self.assertEqual([r["limit"] for r in saved], [cap, cap])
                    self.assertEqual(send.call_count, 2)
                    field = "max_completion_tokens" if platform == "openai" else "max_tokens"
                    for call in send.call_args_list:
                        body = call.args[2]
                        self.assertEqual({k:body[k] for k in ("max_tokens","max_completion_tokens") if k in body},
                                         {field: cap} if cap else {})
                        if platform == "openrouter":
                            self.assertEqual(body["reasoning"], {"effort": "medium"})

    def test_declared_levels_are_display_only_and_scoped_to_a_route(self):
        from aiarena.models import efforts

        with tempfile.TemporaryDirectory() as tmp, patch.object(ai.connections, "FILE", Path(tmp) / "p.json"):
            rows = [
                {"id": "cn:test", "reasoning_supported_efforts": ["high", "unknown"]},
                {"id": "global:test", "reasoning_supported_efforts": ["high"]},
                {"id": "multi", "reasoning": {"supported_efforts": ["high", "low"]}},
                {"id": "cn:different", "reasoning_supported_efforts": ["low"]},
                {"id": "global:different", "reasoning_supported_efforts": ["high"]},
            ]
            self.assertEqual(efforts.sync("flyingrtx", "pool:", rows), 2)
            self.assertEqual(program.policy("flyingrtx|pool:test"),
                             dict(requested="low", supported=["high"], limit=0))
            self.assertEqual(efforts.supported("flyingrtx|pool:multi"), ["low", "high"])
            self.assertEqual(efforts.supported("flyingrtx|pool:different"), [])
            self.assertEqual(efforts.supported("flyingrtx|other:test"), [])
            self.assertEqual(program.policy("lan-test|test")["requested"], "on")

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
        self.enterContext(patch.object(ai.connections, "game_options", return_value={}))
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

    def test_private_memory_tracks_settled_turn_seat_and_script(self):
        self.chat.return_value = ("""function decide(g){
          if (g.memory.privateSeat && g.memory.privateSeat!==g.me.seat) throw Error();
          g.memory.privateSeat=g.me.seat;
          g.memory.counter=(g.memory.counter||0)+1;
          return {move:-1,aim:g.memory.counter,fire:false}
        }""", USAGE)
        self.m.control(dict(action="new", models=dict.fromkeys("AB", "demo|one")))
        self.mid = self.m.active_id()
        self.assertEqual(self.step(), 1)
        cfg = self.m.match_info(self.mid)["config"]
        frame = self.m.frame(self.mid, 1)
        self.assertNotIn("privateSeat", json.dumps(frame))
        # A computed but unsettled turn must not advance memory on retry.
        orders, _ = self.m._collect_turn(self.mid, frame["state"], cfg)
        self.assertEqual([orders[s]["aim"] for s in "AB"], [2,2])
        self.m.db.close()
        self.m = TankManager()
        self.addCleanup(self.m.db.close)
        self.assertEqual(self.step(), 2)
        tanks = self.m.frame(self.mid, 2)["state"]["tanks"]
        self.assertEqual([tanks[s]["angle"] for s in "AB"], [2,2])
        self.assertEqual(self.chat.call_count, 1)
        self.m.control(dict(action="seat_model", seat="B", model="demo|other"))
        self.assertEqual(self.step(), 3)
        tanks = self.m.frame(self.mid, 3)["state"]["tanks"]
        self.assertEqual([tanks[s]["angle"] for s in "AB"], [3,1])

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

    def test_truncation_names_the_portraits_and_does_not_publish_routes(self):
        from aiarena.application import viewer_status, public_program_calls

        route = "openrouter|deepseek/private-version"
        models = {"A": "deepseek@" + route, "B": "deepseek@" + route}
        self.m.control(dict(action="new", models=models))
        self.mid = self.m.active_id()
        usage = {"completion_tokens": 16384, "completion_tokens_details": {"reasoning_tokens": 16384}}
        self.chat.side_effect = ai.connections.EmptyReply({"finish_reason": "length"}, usage, 16384)
        self.assertEqual(self.step(), 0)
        self.assertEqual(self.chat.call_count, 1)
        public = viewer_status(self.m.status_payload(), "spectator")
        error = public["error"]
        for label in ("蓝色大肥鱼", "蓝色小肥鱼", "推理用完全部 16384 Token"):
            self.assertIn(label, error)
        for private in ("点播放", "openrouter", "deepseek", "private-version"):
            self.assertNotIn(private, error)
        self.assertNotIn("private-version", json.dumps(public))
        self.assertIn("点播放", self.m.status_payload()["error"])
        self.assertEqual(self.m.match_info(self.mid)["config"]["models"], models)
        rows = [{"model": route}, {"model": "secret|swapped"}]
        public_program_calls(self.m.db, {self.mid: rows})
        self.assertNotIn("private-version", json.dumps(rows))
        self.assertNotIn("swapped", json.dumps(rows))
        self.assertEqual(self.m.calls(self.mid)[0]["reasoning_tokens"], 16384)
        self.m.close()
        self.m = TankManager()
        self.addCleanup(self.m.close)
        with self.m.db:
            self.m.db.execute("UPDATE calls SET failed='private-version' WHERE match_id=?", (self.mid,))
        restored = viewer_status(self.m.status_payload(), "spectator")
        self.assertEqual(restored["error"], error)
        self.assertNotIn("private-version", json.dumps(restored))
        from aiarena.lobby.summaries import PublicArchive
        reader = PublicArchive("tank", self.m.db, self.m.lock)
        self.addCleanup(reader.db.close)
        self.assertEqual(viewer_status(reader.status(self.m), "spectator")["error"], error)
        self.assertEqual(self.chat.call_count, 1)
        self.chat.side_effect = None
        self.assertEqual(self.step(), 1)
        self.assertEqual(viewer_status(self.m.status_payload(), "spectator")["error"], "")

    def test_filter_partial_code_and_private_service_errors(self):
        from aiarena.application import viewer_status

        route = "demo|secretbackend-v1"
        self.m.control(dict(action="new", models=dict.fromkeys("AB", route)))
        self.mid = self.m.active_id()
        for response, reason in (
            ((CODE, {"_finish": "max_tokens"}), "策略被截断"),
            ((CODE, {"_finish": "content_filter"}), "策略内容被过滤"),
            (ai.connections.PlatformError("provider", "secretbackend", status=429), "HTTP 429"),
            (TimeoutError("secretbackend"), "策略生成超时"),
        ):
            self.chat.side_effect = [response]
            self.assertEqual(self.step(), 0)
            error = viewer_status(self.m.status_payload(), "spectator")["error"]
            self.assertIn(reason, error)
            self.assertIn("A 号坦克", error)
            self.assertNotIn("secretbackend", error)
        with patch.object(self.m, "_collect_turn", side_effect=RuntimeError("secretbackend")):
            self.assertEqual(self.step(), 0)
        self.assertEqual(viewer_status(self.m.status_payload(), "spectator")["error"], "对局已中断，等待站主处理")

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

    def test_repair_shared_code_once_without_tactical_feedback(self):
        models = dict.fromkeys("ABCDEFGH", "flyingrtx|demo")
        self.m.control(dict(action="new", models=models, team_mode=True))
        self.mid = self.m.active_id()
        broken = "function decide(g) {\n  return moves[0];\n}"
        fixed = CODE.replace("g.bearing", "g.me.seat.charCodeAt(0)")
        self.chat.side_effect = [(broken, dict(USAGE, _thought="private")), (fixed, USAGE)]
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 2)
        first, second = self.chat.call_args_list
        for call in (first, second):
            self.assertEqual(call.args[4], 0)
            self.assertTrue(call.kwargs["single_attempt"])
            self.assertEqual(call.kwargs["preference"]["effort"], "low")
        messages = second.kwargs["messages"]
        self.assertEqual(messages[:1], first.kwargs["messages"])
        self.assertEqual(messages[1], {"role":"assistant", "content":broken})
        self.assertIn("ReferenceError: moves is not defined（第 2 行）", messages[2]["content"])
        self.assertNotIn("private", str(messages))
        for field in ("g.moves", "g.shots", "g.me.seat", "g.targets", "g.allies", "g.selfHit"):
            self.assertIn(field, first.args[3])
        rows = self.m.calls(self.mid)
        self.assertEqual([bool(r["failed"]) for r in rows], [True, False])
        self.assertEqual([json.loads(r["response"])["repair"] for r in rows], [False, True])
        self.assertEqual(sum(r["output_tokens"] for r in rows), 40)
        tanks = self.m.frame(self.mid, 1)["state"]["tanks"]
        self.assertEqual([tanks[s]["angle"] for s in models], list(range(65,73)))
        self.assertEqual(self.step(), 2)
        self.assertEqual(self.chat.call_count, 2)

    def test_failed_repair_is_not_repeated_after_restart_or_manual_retry(self):
        invalid = CODE.replace("move:-1", "move:false")
        self.chat.side_effect = lambda p, t, model, *a, **kw: (invalid if model == "two" else CODE, USAGE)
        self.assertEqual(self.step(), 0)
        self.assertEqual(self.chat.call_count, 3)
        self.m.close()
        self.m = TankManager()
        self.addCleanup(self.m.close)
        self.assertEqual(self.step(), 0)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(self.chat.call_args.args[2], "two")
        self.chat.side_effect = None
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 5)

    def test_only_executable_script_errors_get_a_repair(self):
        self.m.control(dict(action="new", models=dict.fromkeys("AB", "demo|one")))
        self.mid = self.m.active_id()
        for text, usage in (("broken", USAGE), (CODE, dict(USAGE, _thought=CODE)),
                            (CODE, dict(USAGE, _finish="length"))):
            self.chat.reset_mock()
            self.chat.return_value = text, usage
            self.assertEqual(self.step(), 0)
            self.chat.assert_called_once()
        self.chat.reset_mock()
        self.chat.side_effect = [("function decide(g) { return {; }", USAGE), (CODE, USAGE)]
        self.assertEqual(self.step(), 1)
        self.assertIn("SyntaxError", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(self.chat.call_count, 2)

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
        self.assertIn("H 号坦克", self.m.status["error"])
        self.assertNotIn("A 号坦克", self.m.status["error"])
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(len(self.m.calls(self.mid)), 2)
        self.assertTrue(all(c["failed"] for c in self.m.calls(self.mid)))
        self.assertNotIn("private", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.chat.return_value = (
            "function decide(g){if(g.targets.length!==4 || g.allies.length!==3 || "
            "g.targets.some(t=>(t.enemy.seat<'E')===(g.me.seat<'E'))) throw Error();"
            "return {move:-1,aim:g.bearing,fire:false}}",
            USAGE,
        )
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 3)
        self.assertIn("4v4", self.chat.call_args.args[3])
        self.assertTrue(self.m.match_info(self.mid)["config"]["team_mode"])
        self.m.control(dict(action="new", models=models, team_mode=True))
        self.mid = self.m.active_id()
        self.assertEqual(self.step(), 1)
        self.assertEqual(self.chat.call_count, 4)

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
