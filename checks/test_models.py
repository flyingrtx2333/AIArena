"""Adapter wire format tests with an in-process mock. No network or credentials."""

import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.ai import brain
from games.starorbit.ai import inference as provider
from games.starorbit.simulation import world
from checks.test_first_contact import introduce


class Providers(unittest.TestCase):
    def test_catalog_inputs_are_declared_and_sanitized(self):
        api = provider.connections
        catalog = {"data": [
            {"id": "a:same", "architecture": {"input_modalities": ["image", "text", "audio"]}},
            {"id": "b:same", "input_modalities": ["text"], "output_modalities": ["image"]},
            {"id": "c:same", "capabilities": ["chat", "vision"]},
            {"id": "d:same", "capabilities": {"chat": True, "vision": False}},
            {"id": "unknown", "capabilities": ["chat", "image"]},
            {"id": "voxcpm2", "capabilities": ["audio.speech"]},
            {"id": "bad id", "input_modalities": ["text"]},
            {"id": "secret-token", "input_modalities": ["image"]},
        ]}
        inputs = {}
        with patch.object(api, "call", return_value=catalog) as call:
            ids = api.catalog("flyingrtx", "secret-token", inputs=inputs)
        call.assert_called_once_with("flyingrtx", "secret-token")
        self.assertEqual(ids, ["a:same", "b:same", "c:same", "d:same", "unknown"])
        self.assertEqual(inputs, {
            "a:same": ["text", "image", "audio"], "b:same": ["text"],
            "c:same": ["text", "image"], "d:same": ["text"],
        })

    def test_stream(self):
        api = provider.connections
        published = []

        def event(**entry):
            return ("data: " + json.dumps(entry)).encode()

        chunks = [
            event(choices=[{"delta": {"reasoning_content": part}}])
            for part in ["甲", " ", "abc", "defghijk", "乙"]
        ]
        with self.assertRaisesRegex(ValueError, "提前结束"):
            api.read_stream(chunks, "abcdefghijk", published.append)
        self.assertNotIn("abc", str(published))
        chunks.extend(
            [
                event(choices=[{"delta": {"content": "待"}, "finish_reason": "stop"}]),
                event(choices=[], usage={"completion_tokens": 123}),
                b"data: [DONE]",
            ]
        )
        out = api.read_stream(chunks, "abcdefghijk", published.append)
        self.assertEqual(
            out["choices"][0]["message"],
            {"content": "待", "reasoning_content": "甲 [已隐藏]乙"},
        )
        self.assertEqual(out["usage"]["completion_tokens"], 123)

    def test_quality_preserves_two_stage_decisions(self):
        from unittest.mock import Mock

        config = {"models": {c: "API" for c in "ABC"}, "style": "quality", "limit": 72}
        snapshot = introduce(world.start(3, config), "AB")
        talk = {c: {"text": "计划 保卫边境"} for c in "ABC"}
        talk["A"]["text"] = "目标：防御\n信 B 暗号赤星\n盟 B"
        ai = Mock()
        ai.batch.side_effect = [
            talk,
            {"A": {"text": "待"}, "B": {"text": "收 A1"}, "C": {"text": "待"}},
        ]
        result, trace = brain.turn(snapshot, config, ai)
        self.assertEqual(ai.batch.call_count, 2)
        prompts = ai.batch.call_args.args[0]
        self.assertIn("暗号赤星", prompts["B"])
        self.assertNotIn("暗号赤星", prompts["C"])
        self.assertIn("AB", result["allies"])
        self.assertEqual(result["nations"]["A"]["plan"], "防御")
        for phase in ("talk", "action", "retry"):
            opts = {"mode": "on", "effort": "high", "budget": 16384}
            self.assertEqual(provider.phase_options(dict(opts), "quality", phase), opts)

    def test_repair_without_changing_design(self):
        s = world.start(3)
        seq, _, bad = brain.parse(
            s, "A", {"text": "待\n造 1 1 [标准]\n造 1 1 [未知]\n待"}
        )
        self.assertEqual(seq, ["造 1 1 标准", "造 1 1 [未知]"])
        self.assertFalse(bad)

    def test_modes(self):
        for mode in ("on", "off"):
            opts = provider.connections.options({"mode": mode, "effort": "high"})
            for style in ("fast", "balanced", "deep", "custom", "quality", "eco"):
                for phase in ("talk", "action", "retry", "confirm"):
                    with self.subTest(mode=mode, style=style, phase=phase):
                        actual = provider.phase_options(dict(opts), style, phase)
                        cap = 64 if phase == "confirm" else 256
                        self.assertEqual(actual, dict(opts, budget=cap) if style == "eco" else opts)

    def test_game_caps_and_provider_settings_are_independent(self):
        api = provider.connections
        for mode in ("off", "on"):
            saved = api.options({"mode": mode, "effort": "high", "budget": 2048})
            with self.subTest(mode=mode), patch.object(api, "settings", return_value=saved):
                self.assertEqual(
                    api.game_settings("openai", "gpt-6-luna"),
                    dict(saved, budget=2048 if mode == "on" else 256),
                )
                self.assertEqual(saved, {"budget": 2048, "mode": mode, "effort": "high"})

    def test_router_catalog_never_changes_the_requested_setting(self):
        api = provider.connections
        catalog = {"data": [
            {"id": "mock/required", "reasoning": {"mandatory": True, "supported_efforts": ["high"]}},
            {"id": "mock/binary", "reasoning": {"mandatory": False}},
        ]}
        reply = {"choices": [{"message": {"content": "ok"}}]}
        with patch.dict(api.profiles, clear=True):
            with patch.object(api, "call", return_value=catalog), patch.object(api.router_pricing, "sync"):
                api.catalog("openrouter", "mock-token-123")
            for model in ("mock/required", "mock/binary", "unknown/plain", "tencent/hy4.1-flash"):
                for mode, effort in (("off", "high"), ("on", "low"), ("on", "medium"), ("on", "max")):
                    saved = api.options({"mode": mode, "effort": effort})
                    api.profiles["openrouter"] = {"models": [model], "options": {model: saved}, "token": "mock"}
                    with self.subTest(model=model, mode=mode), patch.object(api, "call", return_value=reply) as send:
                        api.chat("openrouter", "", model, "hi", 256)
                        body = send.call_args.args[2]
                        self.assertEqual(api.public()["openrouter"]["reasoning"][model], "off" if mode == "off" else effort)
                        self.assertEqual(body["reasoning"], {"effort": "none" if mode == "off" else effort})
                        self.assertEqual(body["max_tokens"], 256)

    def test_incompatible_reasoning_does_not_silently_change_settings_or_tools(self):
        api = provider.connections
        for vendor in ("openrouter", "flyingrtx", "gemini", "openai", "tencent"):
            for mode in ("on", "off"):
                error = api.PlatformError("http", "unsupported reasoning_effort", 400)
                with self.subTest(vendor=vendor, mode=mode), patch.object(api, "call", side_effect=error) as send:
                    with self.assertRaises(api.PlatformError):
                        api.chat(vendor, "", "new/unknown", "hi", 512, {"mode": mode, "effort": "medium"},
                                 tools=[{"type": "function"}], tool_choice="required")
                    send.assert_called_once()
                    self.assertEqual(api.failure_kind(error), "reasoning")

    def test_schema_retry_does_not_drop_effort(self):
        api = provider.connections
        reply = {"choices": [{"message": {"content": "ok"}}]}
        for mode in ("off", "on"):
            error = api.PlatformError("http", "schema unsupported", 400)
            with self.subTest(mode=mode), patch.object(api, "call", side_effect=[error, reply]) as send:
                api.chat("openai", "", "gpt-6-luna", "hi", 256,
                         {"mode": mode, "effort": "high"}, response_format={"type": "json_object"})
                first, second = (call.args[2] for call in send.call_args_list)
                self.assertEqual(first["reasoning_effort"], "high" if mode == "on" else "none")
                self.assertEqual(second["reasoning_effort"], first["reasoning_effort"])
                self.assertNotIn("response_format", second)

    def test_reasoning_and_accounting(self):
        api = provider.connections
        name = "dashscope:deepseek-v4.1-flash-1017"
        key = "flyingrtx|" + name
        profile = {"token": "mock-only-123456", "models": [name]}
        reply = {
            "choices": [
                {
                    "message": {"content": None, "reasoning_content": "private"},
                    "finish_reason": "length",
                }
            ],
            "usage": {"prompt_tokens": 400, "completion_tokens": 2048},
        }
        ai = provider.Inference()
        log = []
        ai.log = lambda *args: log.append(args)
        with (
            patch.dict(api.profiles, {"flyingrtx": profile}, clear=True),
            patch.object(api, "call", return_value=reply) as call,
        ):
            with self.assertRaisesRegex(ValueError, "length"):
                ai.batch({"A": "hi"}, {"A": key}, 72, {})
            body = call.call_args.args[2]
            self.assertEqual(
                (body["max_tokens"], body["reasoning_effort"]), (4096, "low")
            )
            self.assertEqual(log[0][2]["output"], 2048)
            self.assertEqual(log[0][2]["thought"], "private")
            reply["choices"][0]["message"]["content"] = "待"
            reply["choices"][0]["finish_reason"] = "stop"
            profile["options"] = {name: {"budget": 4096, "mode": "off"}}
            ai.batch({"A": "hi"}, {"A": key}, 72, {})
            body = call.call_args.args[2]
            self.assertEqual(body["reasoning_effort"], "none")
            self.assertNotIn("enable_thinking", body)
            self.assertNotIn("thinking", body)
            self.assertEqual(body["max_tokens"], 4096)
            api.chat(
                "flyingrtx",
                profile["token"],
                name,
                "test",
                None,
                {"mode": "on", "effort": "high"},
            )
            self.assertEqual(call.call_args.args[2]["reasoning_effort"], "high")

    def test_resume_after_diplomacy(self):
        from unittest.mock import Mock

        config = {"models": {c: "API" for c in "ABC"}, "limit": 72}
        s = world.start(3, config)
        replies = {c: {"text": f"{c}国 星海 白银 星环\n计划 保护国土"} for c in "ABC"}
        ai = Mock()
        ai.batch.return_value = {c: {"text": "待"} for c in "ABC"}
        result, trace = brain.turn(s, config, ai, saved_talk=replies)
        self.assertEqual(ai.batch.call_count, 1)
        self.assertEqual(trace["C"]["talk"], replies["C"])
        self.assertEqual(result["nations"]["C"]["nick"], "星海")
        self.assertEqual(s["turn"], 0)
        ai.reset_mock()
        ai.batch.return_value = {"C": {"text": "待"}}
        brain.turn(
            s,
            config,
            ai,
            saved_talk=replies,
            saved={"action": {c: {"text": "待"} for c in "AB"}},
        )
        self.assertEqual(list(ai.batch.call_args.args[0]), ["C"])

    def test_models(self):
        for key in ["Claude", "GPT", "API"]:
            with (
                self.subTest(key=key),
                patch.dict(provider.MODELS, {key: "test-v1"}),
                patch.dict(
                    provider.REMOTE, {key: ("https://example.invalid/v1", "TEST")}
                ),
                patch.dict(os.environ, {"TEST_API_KEY": "test-only"}),
            ):

                def reply(req, timeout, key=key):
                    d = json.loads(req.data)
                    self.assertEqual(d["model"], "test-v1")
                    self.assertEqual(d["messages"][0]["content"], "hello")
                    self.assertNotIn("test-only", req.data.decode())
                    if key == "Claude":
                        self.assertIn("X-api-key", req.headers)
                        self.assertEqual(d["max_tokens"], 96)
                        body = {
                            "content": [{"type": "text", "text": "计划 远征"}],
                            "usage": {"input_tokens": 5, "output_tokens": 4},
                        }
                    else:
                        self.assertIn("Authorization", req.headers)
                        self.assertEqual(d["max_completion_tokens"], 96)
                        body = {
                            "choices": [{"message": {"content": "计划 远征"}}],
                            "usage": {"prompt_tokens": 5, "completion_tokens": 4},
                        }
                    return io.BytesIO(json.dumps(body).encode())

                with patch.object(
                    provider.urllib.request, "urlopen", side_effect=reply
                ):
                    out = provider.remote(key, "hello", 96)
                self.assertEqual(
                    (out["input"], out["output"], out["text"]), (5, 4, "计划 远征")
                )

    def test_turn_barriers(self):
        class Mock:
            def __init__(self):
                self.prompts = []

            def batch(self, prompts, models, limit, specs):
                self.prompts.append(prompts)

                def output(c):
                    if len(self.prompts) == 1:
                        return (
                            "计划 结交邻国\n信 B 这是一封密信\n换 B 矿20 晶2"
                            if c == "A"
                            else "计划 保持观望"
                        )
                    if c == "B":
                        return "收 A1\n信 A 已接受"
                    if c == "D":
                        return "无法解析"
                    return "进 1 2 3" if c == "A" else "待"

                return {c: {"text": output(c)} for c in prompts}

        mock = Mock()
        snap = introduce(world.start(13), "AB")
        s, t = brain.turn(
            snap, {"models": {c: "local" for c in world.IDS}, "limit": 72}, mock
        )
        self.assertEqual(len(mock.prompts), 3)
        self.assertIn("这是一封密信", mock.prompts[1]["B"])
        self.assertNotIn("这是一封密信", mock.prompts[1]["C"])
        self.assertNotIn("已接受", mock.prompts[1]["A"])
        self.assertEqual(list(mock.prompts[2]), ["D"])
        self.assertEqual(t["D"]["orders"], [])
        self.assertTrue(any(e["kind"] == "trade" for e in s["events"]))
        self.assertIn("已接受", brain.talk_prompt(s, "A"))
        self.assertEqual(snap, introduce(world.start(13), "AB"))


if __name__ == "__main__":
    unittest.main()
