"""Adapter wire format tests with an in-process mock. No network or credentials."""

import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import brain
import provider
import world


class Providers(unittest.TestCase):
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
                (body["max_tokens"], body["reasoning_effort"]), (2048, "low")
            )
            self.assertEqual(log[0][2]["output"], 2048)
            self.assertNotIn("private", str(log))
            reply["choices"][0]["message"]["content"] = "待"
            profile["options"] = {name: {"budget": 4096, "mode": "off"}}
            ai.batch({"A": "hi"}, {"A": key}, 72, {})
            body = call.call_args.args[2]
            self.assertEqual(body["thinking"]["type"], "disabled")
            self.assertNotIn("reasoning_effort", body)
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
        snap = world.start(13)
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
        self.assertEqual(snap, world.start(13))


if __name__ == "__main__":
    unittest.main()
