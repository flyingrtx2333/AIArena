"""Unit tests for the cloud Agent tool-calling adapter and streaming tool deltas."""

import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent
import connections
import provider
from world import start


class AgentTools(unittest.TestCase):
    def test_use_tools_selection(self):
        self.assertTrue(agent.use_tools("flyingrtx|deepseek-v4.1-flash-1017"))
        self.assertTrue(agent.use_tools("openai|gpt-4.1"))
        self.assertFalse(agent.use_tools("local"))
        self.assertFalse(agent.use_tools("lan|qwen3-8b"))

    def test_build_request_schemas(self):
        cfg = {"models": {c: "flyingrtx|deepseek-v4.1-flash-1017" for c in "ABC"}, "limit": 72}
        s = start(11, cfg)
        req = agent.build_request(s, "A", "talk")
        self.assertEqual(req["messages"][0]["role"], "system")
        payload = json.loads(req["messages"][1]["content"])
        self.assertEqual(payload["seat"], "A")
        self.assertIn("opening_choices", payload)
        self.assertNotIn("marks", payload["opening_choices"])
        names = {t["function"]["name"] for t in req["tools"]}
        self.assertTrue({"set_identity", "set_plan", "send_message", "propose_trade"} <= names)

        # Unmatched custom model includes marks in set_identity
        ucfg = {"models": {c: f"custom|unknown-{c}" for c in "ABC"}, "limit": 72}
        us = start(11, ucfg)
        ureq = agent.build_request(us, "A", "talk")
        upayload = json.loads(ureq["messages"][1]["content"])
        self.assertIn("marks", upayload["opening_choices"])
        id_tool = next(t for t in ureq["tools"] if t["function"]["name"] == "set_identity")
        self.assertIn("mark", id_tool["function"]["parameters"]["required"])

        areq = agent.build_request(s, "A", "action")
        apayload = json.loads(areq["messages"][1]["content"])
        self.assertIn("stars_and_routes", apayload)
        self.assertIn("blueprints", apayload)
        self.assertIn("logistics_hint", apayload)
        anames = {t["function"]["name"] for t in areq["tools"]}
        self.assertTrue({"move_fleet", "build_ships", "research_blueprint", "hold", "schedule_orders"} <= anames)

        creq = agent.build_request(s, "A", "confirm", offers={"A1": ("A", "B", "矿10", "晶2")})
        cnames = {t["function"]["name"] for t in creq["tools"]}
        self.assertEqual(cnames, {"accept_offer", "send_message", "hold"})

    def test_tool_calls_to_dsl_and_ordering(self):
        calls = [
            {"function": {"name": "move_fleet", "arguments": json.dumps({"from_star": 1, "to_star": 2, "ships": 3})}},
            {"function": {"name": "set_plan", "arguments": json.dumps({"summary": "速占星链", "quick_military": True})}},
            {"function": {"name": "set_identity", "arguments": json.dumps({"nick": "星澜", "color": "天青"})}},
            {"function": {"name": "send_message", "arguments": json.dumps({"to": "B", "message": "结盟吧"})}},
            {"function": {"name": "propose_trade", "arguments": json.dumps({"to": "B", "give": "矿10", "want": "晶2"})}},
            {"function": {"name": "build_ships", "arguments": json.dumps({"star": 1, "count": 2, "blueprint": "标准"})}},
            {"function": {"name": "build_ships", "arguments": json.dumps({"star": 1, "count": 1, "blueprint": "轻骑"})}},
            {"function": {"name": "research_blueprint", "arguments": json.dumps({"name": "轻骑", "atk": 2, "def": 2, "spd": 4, "rng": 1, "scan": 2})}},
            {"function": {"name": "build_facility", "arguments": json.dumps({"star": 1, "name": "矿井", "mine": 2, "energy": 1, "defense": 0})}},
            {"function": {"name": "scan_star", "arguments": json.dumps({"star": 5})}},
            {"function": {"name": "accept_offer", "arguments": json.dumps({"offer_id": "B1"})}},
            {"function": {"name": "declare_war", "arguments": json.dumps({"target": "C"})}},
            {"function": {"name": "break_alliance", "arguments": json.dumps({"target": "B"})}},
            {"function": {"name": "schedule_orders", "arguments": json.dumps({"day_offset": 1, "orders": ["造 1 1"], "wake_conditions": ["矿<20"]})}},
            {"function": {"name": "move_fleet", "arguments": "{bad-json"}},
        ]
        dsl = agent.tool_calls_to_dsl(calls, phase="joint").splitlines()
        self.assertEqual(dsl[0], "国名 星澜 天青")
        self.assertIn("计划 速占星链", dsl)
        self.assertIn("快决", dsl)
        self.assertIn("信 B 结盟吧", dsl)
        self.assertIn("换 B 矿10 晶2", dsl)
        self.assertIn("进 1 2 3", dsl)
        self.assertIn("造 1 2", dsl)
        self.assertIn("造 1 1 轻骑", dsl)
        self.assertIn("研 轻骑 2 2 4 1 2", dsl)
        self.assertIn("建 1 矿井 2 1 0", dsl)
        self.assertIn("探 5", dsl)
        self.assertIn("收 B1", dsl)
        self.assertIn("战 C", dsl)
        self.assertIn("解 B", dsl)
        self.assertEqual(dsl[-2:], ["明日 造 1 1", "重议 矿<20"])

        # JSON content fallback when no tool_calls returned
        fallback = '```json\n{"tool_calls":[{"name":"set_plan","arguments":{"summary":"稳守"}}]}\n```'
        self.assertEqual(agent.tool_calls_to_dsl([], fallback, "talk"), "计划 稳守")

    def test_read_stream_merges_tool_calls_and_errors(self):
        events = [
            {"choices": [{"index": 0, "delta": {"reasoning_content": "先分析"}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "set_plan", "arguments": '{"sum'}}]}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": 'mary":"扩张"}'}}]}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}], "usage": {"prompt_tokens": 10, "completion_tokens": 20}},
        ]
        stream = [f"data: {json.dumps(e)}\n\n".encode() for e in events] + [b"data: [DONE]\n\n"]
        seen = []
        out = connections.read_stream(stream, "secret-token", seen.append)
        self.assertEqual(out["choices"][0]["finish_reason"], "tool_calls")
        self.assertEqual(out["choices"][0]["message"]["reasoning_content"], "先分析")
        self.assertEqual(
            out["choices"][0]["message"]["tool_calls"],
            [{"id": "call_1", "type": "function", "function": {"name": "set_plan", "arguments": '{"summary":"扩张"}'}}],
        )
        self.assertEqual(seen, ["先分析"])

        err_stream = [b'data: {"error":{"message":"Model provider unavailable","type":"server_error"}}\n\n']
        with self.assertRaises(connections.PlatformError) as ctx:
            connections.read_stream(err_stream, "secret-token", lambda _: None)
        self.assertIn("Model provider unavailable", str(ctx.exception))

    def test_chat_tool_fallback_on_400(self):
        calls = []

        def fake_call(p, token, body, publish=None):
            calls.append(body)
            if "tools" in body:
                raise connections.PlatformError("http", "HTTP 400 · 请检查模型及参数", 400)
            return {
                "choices": [{"finish_reason": "stop", "message": {"content": '{"tool_calls":[{"name":"hold","arguments":{}}]}'}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 5},
            }

        with patch.object(connections, "call", side_effect=fake_call):
            text, usage = connections.chat(
                "flyingrtx",
                "tok-1234567890",
                "test-model",
                "",
                512,
                messages=[{"role": "system", "content": "rules"}, {"role": "user", "content": "{}"}],
                tools=[{"type": "function", "function": {"name": "hold", "parameters": {"type": "object", "properties": {}}}}],
            )
        self.assertEqual(len(calls), 2)
        self.assertIn("tools", calls[0])
        self.assertNotIn("tools", calls[1])
        self.assertEqual(agent.tool_calls_to_dsl(usage.get("_tool_calls"), text, "action"), "待")


if __name__ == "__main__":
    unittest.main()
