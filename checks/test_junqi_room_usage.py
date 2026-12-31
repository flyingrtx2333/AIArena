import json
import unittest
from unittest.mock import patch

from checks import test_junqi_replays
from aiarena.models import connections
from aiarena.rooms import consent
from aiarena.rooms.state import _hash
from games.junqi import room_usage


class RoomUsage(unittest.TestCase):
    setUp = test_junqi_replays.JunqiReplays.setUp
    play = test_junqi_replays.JunqiReplays.play

    def test_calls(self):
        game = self.play(2)
        next(game)
        guest = self.room["members"].pop("B")
        self.room["models"]["B"] = "openai|gpt-test"
        for seat in self.room["members"]:
            view = {}
            consent.project(self.room, seat, view)
            consent.decide(self.room, seat, dict(scope=view["aiPrivacy"]["scope"], allow=True))
        with patch.object(self.api, "_wake"):
            self.api._save(self.room)
        key = self.room["matchTag"]
        query = dict(action="junqi_usage", id=self.rid, match=_hash(key))

        def fetch(role="owner", member=None, **extra):
            return self.api.request(self.req, role, dict(query, **extra), member)[0]

        thought = "思考" * 5000
        command = json.dumps({"move": 1, "reason": "我先回防，把旗前的路堵住。"}, ensure_ascii=False)
        reply = {"choices": [{"finish_reason": "stop", "message": {
            "content": None, "reasoning_content": thought, "thought_signature": "opaque",
            "tool_calls": [{"function": {"name": "move", "arguments": command}}]}}],
            "usage": {"prompt_tokens": 50, "completion_tokens": 12,
                      "prompt_tokens_details": ["bad"], "cached_tokens": 0,
                      "completion_tokens_details": "bad"}}
        error = connections.PlatformError("busy", "test-secret", 503)
        with patch.object(connections, "call", side_effect=[error, reply]), patch.object(connections.time, "sleep"):
            with room_usage.scope(self.api, self.room, "B", "行军", 1):
                room_usage.chat("openai", "test-secret", "gpt-test", "战局 test-secret", 100, {})
        result = fetch()
        self.assertEqual(len(result["calls"]), 2)
        ok, failed = result["calls"]
        self.assertEqual(failed["error"], "HTTP 503")
        self.assertEqual(ok["input"], 50)
        self.assertEqual(ok["output"], 12)
        self.assertEqual(ok["cached"], 0)
        self.assertIsNone(ok["reasoning"])
        self.assertEqual(ok["platform"], "openai")
        self.assertGreater(ok["created"], 0)
        self.assertNotIn("战局", json.dumps(result, ensure_ascii=False))
        detail = fetch(seq=ok["seq"])
        message = detail["response"]["choices"][0]["message"]
        self.assertEqual(message["reasoning_content"], thought)
        self.assertEqual(message["tool_calls"][0]["function"]["arguments"], command)
        self.assertIn("战局", detail["request"]["messages"][0]["content"])
        self.assertNotIn("test-secret", json.dumps(detail))
        self.assertNotIn("opaque", json.dumps(detail))
        public = fetch("player", {"id": "friend"})
        self.assertFalse(public["details"])
        self.assertNotIn("gpt-test", str(public))
        self.assertNotIn("platform", str(public))
        self.assertNotIn("billing", str(public))
        self.assertEqual(public["calls"][0]["input"], 50)
        self.assertEqual(public["calls"][1]["error"], "请求失败")
        with self.assertRaises(PermissionError):
            fetch("player", {"id": "friend"}, seq=ok["seq"])
        with self.assertRaises(PermissionError):
            fetch("player", {"id": "outsider"})
        with self.assertRaises(PermissionError):
            fetch(match="old")
        with self.assertRaises(PermissionError):
            room_usage.read(self.api.db, "other", ok["seq"], True)
        self.room["members"]["B"] = guest
        list(game)
        self.assertEqual(fetch("player", {"id": "friend"}, replay=self.room["replay_id"]), public)
        self.assertEqual(fetch(replay=self.room["replay_id"], seq=ok["seq"]), detail)
