"""Exercise decisions at the chat boundary without network or user settings."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.matches.arcade import TurnPaused
from aiarena.models import connections
from games.tank import ai, ricochet, runner, turn_tool
from tests.tank.test_frames import rebound


def reply(move, fire=True):
    return json.dumps({"move": move, "aim": 24, "fire": fire}), {}


def tool_reply(move, fire=True):
    call = {"id": "request1", "type": "function",
                "function": {"name": "submit_turn", "arguments": reply(move, fire)[0]}}
    return "", {"_tool_calls": [call], "_finish": "tool_calls"}


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.object(connections, "game_options", return_value={}))
        self.enterContext(patch.dict(connections.profiles, {"lan": {"gbnf": True}}, clear=True))
        self.state = ricochet.create(1, list("AB"), 80)

    def test_submission_routes(self):
        for model, answer in (("demo|test", tool_reply(-1, False)),
                              ("openai|gpt-6-luna", reply(-1, False)),
                              ("lan|test", reply(-1, False))):
            with self.subTest(model=model), patch.object(connections, "chat", return_value=answer) as chat:
                row = ai._decide_seat(self.state, "A", model)
                self.assertIsNone(row["action"]["move"])
                chat.assert_called_once()
                request = chat.call_args.kwargs
                if model.startswith("demo"):
                    self.assertEqual(request["tools"][0]["function"]["name"], "submit_turn")
                else:
                    self.assertNotIn("tools", request)
                    if model.startswith("lan"):
                        self.assertIn("root ::=", chat.call_args.args[5]["grammar"])
                    else:
                        self.assertEqual(request["response_format"]["type"], "json_schema")

    def test_400_during_review_keeps_the_warning_without_orphaned_calls(self):
        first = {"choices": [{"message": {"tool_calls": tool_reply(45)[1]["_tool_calls"]},
                                   "finish_reason": "tool_calls"}]}
        last = {"choices": [{"message": {"content": reply(60, False)[0]}, "finish_reason": "stop"}]}
        with (patch.object(connections, "call", side_effect=[
                first, connections.PlatformError("http", "schema", 400), last]) as send,
              patch.object(turn_tool, "plain_history", wraps=turn_tool.plain_history) as history):
            row = ai._decide_seat(rebound(), "A", "demo|test")
        self.assertEqual(history.call_count, 2)  # Both the opening request and the review can fall back.
        for req in send.call_args_list[:2]:
            body = req.args[2]
            self.assertEqual(body["tool_choice"], {"type": "function", "function": {"name": "submit_turn"}})
            self.assertIs(body["parallel_tool_calls"], False)
        self.assertFalse(row["action"]["fire"])
        request = send.call_args.args[2]
        self.assertNotIn("tools", request)
        self.assertEqual([m["role"] for m in request["messages"]], ["system", "user"])
        self.assertIn("自伤预警", request["messages"][1]["content"])

    def test_tool_parameter_rejection_keeps_settings_and_retries_once(self):
        last = {"choices": [{"message": {"content": reply(-1, False)[0]}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", side_effect=[
                connections.PlatformError("http", "parallel_tool_calls unsupported", 422), last]) as send:
            row = ai._decide_seat(self.state, "A", "demo|test")
        self.assertFalse(row["failed"])
        native, plain = [c.args[2] for c in send.call_args_list]
        self.assertIs(native["parallel_tool_calls"], False)
        for name in ("tools", "tool_choice", "parallel_tool_calls"):
            self.assertNotIn(name, plain)
        for name in ("max_tokens", "reasoning_effort"):
            self.assertEqual(native[name], plain[name])
        self.assertEqual(native["messages"][1], plain["messages"][1])
        self.assertIn("只提交一个 JSON 对象", plain["messages"][0]["content"])

    def test_unrelated_tool_defaults_and_reasoning_errors_are_preserved(self):
        ok = {"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", return_value=ok) as send:
            connections.chat("demo", "", "test", "", 1024, tools=[turn_tool.definition()])
            self.assertIs(send.call_args.args[2]["parallel_tool_calls"], True)
        with patch.object(connections, "call", side_effect=connections.PlatformError(
                "http", "tools do not support this reasoning effort", 422)) as send:
            row = ai._decide_seat(self.state, "A", "demo|test")
        send.assert_called_once()
        self.assertIn("推理设置", row["failed"])

    def test_change_confirmation_and_review_limit(self):
        for answers in ([reply(45), reply(60, False)], [reply(45), reply(45)],
                        [reply(45), reply(60), reply(61)]):
            rows = []
            with self.subTest(answers=answers), patch.object(connections, "chat", side_effect=answers) as chat:
                row = ai._decide_seat(rebound(), "A", "demo|test",
                                      on_attempt=lambda _, record, rows=rows: rows.append(record))
                self.assertEqual(chat.call_count, len(answers))
                self.assertEqual(json.loads(row["response"])["raw"], answers[-1][0])
                self.assertEqual(len(rows), len(answers))
                for review in rows[:-1]:
                    record = json.loads(review["response"])
                    self.assertTrue(record["rejected"])
                    self.assertIn("自伤预警", record["action_warning"])
                    self.assertIsNone(review["action"])
                    self.assertFalse(review["failed"])

    def test_truncation_keeps_saved_budget(self):
        saved = dict(mode="on", effort="low", budget=8192)
        with (patch.object(connections, "game_settings", return_value=saved),
              patch.object(connections, "chat", side_effect=[
                  ("", {"_finish": "length"}), reply(-1, False)]) as chat):
            row = ai._decide_seat(self.state, "A", "demo|test")
        self.assertFalse(row["failed"])
        self.assertEqual([call.args[4] for call in chat.call_args_list], [8192, 8192])

    def test_paused_turn_preserves_pending_and_review_count(self):
        self.enterContext(patch.dict(os.environ, ORBIT_TANK_DB=":memory:"))
        manager = runner.create_manager()
        self.addCleanup(manager.db.close)
        models = {"A": "demo|blue", "B": "demo|red"}
        mid = manager.create(442194, models)
        state = rebound()
        turn = state["turn"] + 1
        blue = iter([reply(45), reply(60), TimeoutError(), TimeoutError()])

        def answer(platform, token, model, *args, **kwargs):
            if model == "red":
                return reply(-1, False)
            value = next(blue)
            if isinstance(value, Exception):
                raise value
            return value

        with patch.object(connections, "chat", side_effect=answer), self.assertRaises(TurnPaused):
            manager._collect_turn(mid, state, {"models": models})
        self.assertEqual(set(manager._pending(mid, turn, models)), {"B"})
        notice = manager._interrupted(mid, turn, models)["A"]
        self.assertEqual((notice.reviews, notice.previous), (2, (60, 24)))
        with patch.object(connections, "chat", return_value=reply(61)) as chat:
            actions, _ = manager._collect_turn(mid, state, {"models": models})
        chat.assert_called_once()
        self.assertEqual(chat.call_args.args[2], "blue")
        self.assertEqual(actions["A"]["move"], 61)
