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
