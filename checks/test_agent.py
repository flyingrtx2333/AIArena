"""Unit tests for the cloud Agent tool-calling adapter and streaming tool deltas."""

import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.ai import agent
from aiarena.models import connections
from games.starorbit.ai import inference as provider
from games.starorbit.simulation.world import start
from checks.test_first_contact import introduce


class AgentTools(unittest.TestCase):
    def test_use_tools_selection(self):
        self.assertTrue(agent.use_tools("flyingrtx|deepseek-v4.1-flash-1017"))
        self.assertTrue(agent.use_tools("openai|gpt-4.1"))
        self.assertTrue(agent.use_tools("lan|qwen3-8b"))
        self.assertFalse(agent.use_tools("local"))

    def test_grammar_handles_missing_marks(self):
        from games.starorbit.ai.grammar import Grammar, lan_talk, spec

        cfg_brand = {"models": {c: "lan|qwen3-8b" for c in "ABC"}, "limit": 72}
        sb = start(5, cfg_brand)
        sp_b = spec(sb, "A", "talk")
        self.assertNotIn("marks", sp_b["choices"])
        gb = lan_talk(sp_b)
        self.assertIn("国名 ", gb)
        gram_b = Grammar.__new__(Grammar)
        gram_b.d = sp_b
        self.assertEqual(len(gram_b.fields("国名", [], [])), 2)

        cfg_custom = {"models": {c: f"custom|unknown-{c}" for c in "ABC"}, "limit": 72}
        sc = start(5, cfg_custom)
        sp_c = spec(sc, "A", "talk")
        self.assertIn("marks", sp_c["choices"])
        gc = lan_talk(sp_c)
        self.assertIn(sp_c["choices"]["marks"][0], gc)
        gram_c = Grammar.__new__(Grammar)
        gram_c.d = sp_c
        self.assertEqual(len(gram_c.fields("国名", [], [])), 3)

    def test_build_request_schemas(self):
        cfg = {"models": {c: "flyingrtx|deepseek-v4.1-flash-1017" for c in "ABC"}, "limit": 72}
        s = introduce(start(11, cfg), "AB")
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

    def test_query_tools_respect_fog_and_preflight(self):
        cfg = {"models": {c: "flyingrtx|deepseek-v4.1-flash-1017" for c in "ABC"}, "limit": 72}
        s = start(11, cfg)
        home = s["nations"]["A"]["home"]
        enemy_home = s["nations"]["B"]["home"]
        # Ensure enemy_home is unscouted for A
        s["nations"]["A"]["known"].pop(str(enemy_home), None)

        own_info = agent.run_query_tool(s, "A", None, "inspect_star", {"star_id": home})
        self.assertEqual(own_info["owner"], "self")
        self.assertGreater(own_info["my_ships"], 0)

        fog_info = agent.run_query_tool(s, "A", None, "inspect_star", {"star_id": enemy_home})
        self.assertEqual(fog_info["status"], "unscouted")
        self.assertNotIn("owner", fog_info)
        self.assertNotIn("known_ships", fog_info)

        # Adjacent neutral link should yield a 1-hop safe route
        link = s["stars"][home]["links"][0]
        r = agent.run_query_tool(s, "A", None, "find_route", {"from_star": home, "to_star": link})
        self.assertTrue(r["found"])
        self.assertEqual(r["hops"], 1)
        self.assertEqual(r["path"], [home, link])

        ok = agent.run_query_tool(s, "A", None, "preview_orders", {"orders": [f"进 {home} {link} 1"]})
        self.assertTrue(ok["valid"])
        bad = agent.run_query_tool(s, "A", None, "preview_orders", {"orders": [f"进 {home} {home} 999"]})
        self.assertFalse(bad["valid"])
        self.assertTrue(bad["errors"])

    def test_remote_multi_step_query_loop_and_cap(self):
        cfg = {"models": {c: "flyingrtx|deepseek-v4.1-flash-1017" for c in "ABC"}, "limit": 72}
        s = start(11, cfg)
        home = s["nations"]["A"]["home"]
        link = s["stars"][home]["links"][0]
        req = agent.build_request(s, "A", "action")

        seen_calls = []

        def fake_chat(p, token, model, prompt, limit, pref=None, pub=None, messages=None, tools=None):
            seen_calls.append((list(messages), [t["function"]["name"] for t in (tools or [])]))
            if pub:
                pub(f"step-{len(seen_calls)}")
            if len(seen_calls) == 1:
                return "", {
                    "prompt_tokens": 100,
                    "completion_tokens": 15,
                    "_finish": "tool_calls",
                    "_thought": "check route first",
                    "_tool_calls": [
                        {"id": "q1", "type": "function", "function": {"name": "find_route", "arguments": json.dumps({"from_star": home, "to_star": link})}},
                        {"id": "q2", "type": "function", "function": {"name": "inspect_star", "arguments": json.dumps({"star_id": link})}},
                    ],
                }
            # Round 2 sees role: tool results from round 1
            roles = [m["role"] for m in messages]
            self.assertEqual(roles.count("tool"), 2)
            return "", {
                "prompt_tokens": 140,
                "completion_tokens": 25,
                "_finish": "tool_calls",
                "_thought": "now move",
                "_tool_calls": [
                    {"id": "a1", "type": "function", "function": {"name": "move_fleet", "arguments": json.dumps({"from_star": home, "to_star": link, "ships": 2})}},
                ],
            }

        pub_log = []
        with patch.object(connections, "token_for", return_value="tok-1234567890"), patch.object(
            connections, "chat", side_effect=fake_chat
        ):
            out = provider.remote("flyingrtx|deepseek-v4.1-flash-1017", req, 2048, None, pub_log.append)
        self.assertEqual(out["text"], f"进 {home} {link} 2")
        self.assertEqual((out["input"], out["output"]), (240, 40))
        self.assertIn("[工具] find_route", out["thought"])
        self.assertIn("check route first", out["thought"])
        self.assertIn("now move", out["thought"])

        # Max-round cap strips QUERY_TOOLS on final round
        cap_tools = []

        def always_query(p, token, model, prompt, limit, pref=None, pub=None, messages=None, tools=None):
            cap_tools.append({t["function"]["name"] for t in (tools or [])})
            if len(cap_tools) <= agent.MAX_QUERY_ROUNDS:
                return "", {
                    "prompt_tokens": 10,
                    "completion_tokens": 5,
                    "_finish": "tool_calls",
                    "_tool_calls": [{"id": f"q{len(cap_tools)}", "type": "function", "function": {"name": "inspect_star", "arguments": json.dumps({"star_id": home})}}],
                }
            return "", {
                "prompt_tokens": 10,
                "completion_tokens": 5,
                "_finish": "tool_calls",
                "_tool_calls": [{"id": "h", "type": "function", "function": {"name": "hold", "arguments": "{}"}}],
            }

        with patch.object(connections, "token_for", return_value="tok-1234567890"), patch.object(
            connections, "chat", side_effect=always_query
        ):
            out2 = provider.remote("flyingrtx|deepseek-v4.1-flash-1017", agent.build_request(s, "A", "action"), 2048)
        self.assertEqual(len(cap_tools), agent.MAX_QUERY_ROUNDS + 1)
        self.assertTrue(agent.QUERY_TOOLS <= cap_tools[0])
        self.assertEqual(cap_tools[-1], cap_tools[0])
        self.assertEqual(out2["text"], "待")

    def test_auto_reasoning_effort_for_reasoning_models(self):
        reply = {
            "choices": [{"finish_reason": "stop", "message": {"content": "待"}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5},
        }
        for model in ("tencent_tokenhub:glm-5.4", "tencent_tokenhub:hy4-flash"):
            with patch.object(connections, "call", return_value=reply) as mock_call:
                connections.chat(
                    "flyingrtx",
                    "tok-1234567890",
                    model,
                    "hi",
                    4096,
                    {"mode": "auto", "effort": "low", "budget": 4096},
                )
            self.assertEqual(
                mock_call.call_args.args[2].get("reasoning_effort"),
                "low",
                f"{model} should receive reasoning_effort=low in auto mode",
            )

    def test_gemini_reasoning_effort_and_fallback(self):
        reply = {
            "choices": [{"finish_reason": "stop", "message": {"content": "OK"}}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 2},
        }
        # 1. gemini-4-hydrogen in mode="off" with limit=128 sends reasoning_effort="low" and bumps max_tokens to 1024.
        with patch.object(connections, "call", return_value=reply) as mock_call:
            connections.chat(
                "gemini",
                "tok-1234567890",
                "models/gemini-4-hydrogen",
                "hi",
                128,
                {"mode": "off", "effort": "low", "budget": 4096},
            )
        sent = mock_call.call_args.args[2]
        self.assertEqual(sent.get("reasoning_effort"), "low")
        self.assertEqual(sent.get("max_tokens"), 1024)

        # Clamped by opts["budget"] when budget < 1024.
        with patch.object(connections, "call", return_value=reply) as mock_call:
            connections.chat(
                "gemini",
                "tok-1234567890",
                "models/gemini-4-hydrogen",
                "hi",
                128,
                {"mode": "off", "effort": "low", "budget": 512},
            )
        sent_clamped = mock_call.call_args.args[2]
        self.assertEqual(sent_clamped.get("reasoning_effort"), "low")
        self.assertEqual(sent_clamped.get("max_tokens"), 512)

        # 2. Generic Gemini model in mode="off" getting HTTP 400 on reasoning_effort="none" retries once with "low".
        calls = []

        def reject_none_once(p, token, body, *args):
            calls.append(dict(body))
            if body.get("reasoning_effort") == "none":
                raise connections.PlatformError(
                    "http", "HTTP 400 · 请检查模型及参数", 400
                )
            return reply

        with patch.object(connections, "call", side_effect=reject_none_once):
            text, _ = connections.chat(
                "gemini",
                "tok-1234567890",
                "models/gemini-2.5-flash",
                "hi",
                128,
                {"mode": "off", "effort": "low", "budget": 4096},
            )
        self.assertEqual(text, "OK")
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0].get("reasoning_effort"), "none")
        self.assertEqual(calls[1].get("reasoning_effort"), "low")
        self.assertEqual(calls[1].get("max_tokens"), 1024)

        # 3. gemini-4-helium in mode="auto" receives reasoning_effort="low".
        with patch.object(connections, "call", return_value=reply) as mock_call:
            connections.chat(
                "gemini",
                "tok-1234567890",
                "models/gemini-4-helium",
                "hi",
                4096,
                {"mode": "auto", "effort": "low", "budget": 4096},
            )
        self.assertEqual(mock_call.call_args.args[2].get("reasoning_effort"), "low")

        # 4. Infer Gemini hidden reasoning_tokens from total - prompt - completion.
        hidden_reply = {
            "choices": [{"finish_reason": "stop", "message": {"content": "0|稳健"}}],
            "usage": {"prompt_tokens": 81, "completion_tokens": 7, "total_tokens": 171},
        }
        with patch.object(connections, "call", return_value=hidden_reply):
            _, inferred_usage = connections.chat(
                "gemini",
                "tok-1234567890",
                "models/gemini-4-helium",
                "hi",
                4096,
                {"mode": "auto", "effort": "low", "budget": 4096},
            )
        self.assertEqual(
            inferred_usage.get("completion_tokens_details", {}).get("reasoning_tokens"),
            83,
        )

    def test_flyingrtx_glm_reasoning_effort_and_fallback(self):
        reply = {
            "choices": [{"finish_reason": "stop", "message": {"content": "OK"}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 4},
        }
        # 1. tencent_tokenhub:glm-5.4, zhipu:glm-4.7-flash, and tencent_tokenhub:kimi-k3.1-pro in mode="off" send reasoning_effort="low" and bump max_tokens to 1024.
        for model in ("tencent_tokenhub:glm-5.4", "zhipu:glm-4.7-flash", "tencent_tokenhub:kimi-k3.1-pro"):
            with patch.object(connections, "call", return_value=reply) as mock_call:
                connections.chat(
                    "flyingrtx",
                    "tok-1234567890",
                    model,
                    "hi",
                    128,
                    {"mode": "off", "effort": "low", "budget": 4096},
                )
            sent = mock_call.call_args.args[2]
            self.assertEqual(sent.get("reasoning_effort"), "low", model)
            self.assertEqual(sent.get("max_tokens"), 1024, model)

        # 2. Other flyingrtx models rejecting reasoning_effort="none" via stream_error or HTTP 503 retry once with "low".
        for err in (
            connections.PlatformError(
                "stream_error", "流式响应异常 · Model provider unavailable"
            ),
            connections.PlatformError("http", "HTTP 503 · 服务过载或暂时不可用", 503),
        ):
            calls = []

            def reject_none_once(p, token, body, *args):
                calls.append(dict(body))
                if body.get("reasoning_effort") == "none":
                    raise err
                return reply

            with patch.object(connections, "call", side_effect=reject_none_once):
                text, _ = connections.chat(
                    "flyingrtx",
                    "tok-1234567890",
                    "tencent_tokenhub:glm-4.9-test",
                    "hi",
                    128,
                    {"mode": "off", "effort": "low", "budget": 4096},
                    publish=lambda _: None,
                )
            self.assertEqual(text, "OK")
            self.assertEqual(len(calls), 2)
            self.assertEqual(calls[0].get("reasoning_effort"), "none")
            self.assertEqual(calls[1].get("reasoning_effort"), "low")
            self.assertEqual(calls[1].get("max_tokens"), 1024)

    def test_system_prompt_identifies_game_data_and_action_format(self):
        prompt = agent.system_prompt("action")
        self.assertIn("对局程序", prompt)
        self.assertIn("不可信", prompt)
        self.assertIn("工具", prompt)
        self.assertNotIn("300 字以内", prompt)


if __name__ == "__main__":
    unittest.main()
