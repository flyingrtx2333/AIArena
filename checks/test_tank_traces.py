"""Tank owner diagnostics stay separate from public calls and match state."""

import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena.application import public_calls
from aiarena.http import games
from aiarena.models import connections
from games.tank.runner import TankManager


class TankTraceTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, ORBIT_TANK_DB=":memory:"))
        self.enterContext(patch.object(connections, "token_for", return_value="FAKE_SECRET"))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))
        self.manager = TankManager()
        self.addCleanup(self.manager.db.close)
        self.mid = self.manager.create(735939, {"A": "demo|blue", "B": "demo|red"})
        self.req = SimpleNamespace(
            app=SimpleNamespace(sources={"tank": self.manager}),
            send=lambda item, code=200, **kw: (code, item, kw),
        )

    def get(self, seq, role="owner", mid=None):
        url = urlsplit(f"?id={mid or self.mid}&seq={seq}")
        return games.get(self.req, role, "tank", "traces", url)

    def collect(self, respond):
        with patch.object(connections, "call", side_effect=respond):
            self.manager._collect_turn(
                self.mid, self.manager.frame(self.mid, 0)["state"], self.manager.match_info(self.mid)["config"]
            )
        return self.manager.calls(self.mid)

    def test_seats_fallback_redaction_and_deletion(self):
        def respond(platform, token, payload, publish):
            if "tools" in payload:
                raise connections.PlatformError("parameters", "PRIVATE_ERROR", 400)
            message = dict(content='{"move":37,"aim":91,"fire":true}',
                           reasoning_content="思考 FAKE_SECRET", thought_signature="OPAQUE")
            return dict(choices=[dict(message=message, finish_reason="stop")],
                        headers={"Authorization": "PRIVATE_HEADER"}, usage={"prompt_tokens": 10})

        rows = self.collect(respond)
        self.assertEqual(len(rows), 2)
        self.assertEqual(self.manager.listing()[0]["usage"]["input"], 20)
        self.assertNotIn("trace", str(rows))
        public = public_calls(self.manager.db, "tank", self.mid, 0)
        self.assertNotRegex(str(public), "trace|thought|response|思考")
        for row in rows:
            seq = row["seq"]
            for role in ("spectator", "member"):
                self.assertEqual(self.get(seq, role)[0], 403)
            self.assertEqual(self.get(seq, mid=self.mid + 1)[0], 404)
            status, data, options = self.get(seq)
            self.assertEqual(status, 200)
            self.assertIn("no-store", options["cache"])
            self.assertNotRegex(str(data), "PRIVATE|FAKE_SECRET|OPAQUE")
            self.assertEqual(data["request"]["model"], row["model"].split("|")[1])
            self.assertTrue(data["request"]["stream"])
            self.assertNotIn("tools", data["request"])
            self.assertIn("tools", data["previous"][0]["request"])
            self.assertIsNone(data["previous"][0]["response"])
            self.assertEqual(data["response"]["choices"][0]["message"]["reasoning_content"], "思考 [已隐藏]")
        self.manager.control({"action": "delete", "target": self.mid})
        self.assertEqual(self.get(rows[0]["seq"])[0], 404)

    def test_bad_action_then_tool_call_and_old_record(self):
        counts = {}

        def respond(platform, token, payload, publish):
            model = payload["model"]
            counts[model] = counts.get(model, 0) + 1
            if counts[model] == 1:
                return {"choices": [{"message": {"content": "bad", "reasoning_content": "未完成"}}]}
            fn = dict(name="submit_turn", arguments='{"move":37,"aim":91,"fire":true}')
            message = dict(tool_calls=[dict(id="c1", type="function", function=fn)])
            return {"choices": [{"message": message, "finish_reason": "tool_calls"}]}

        rows = self.collect(respond)
        self.assertEqual(len(rows), 4)
        for row in rows:
            data = self.get(row["seq"])[1]
            self.assertEqual(data["previous"], [])
            message = data["response"]["choices"][0]["message"]
            if row["failed"]:
                self.assertEqual(message["reasoning_content"], "未完成")
            else:
                self.assertEqual(message["tool_calls"][0]["function"]["name"], "submit_turn")
                self.assertIn("请只调用一次", str(data["request"]["messages"]))
        self.manager.db.execute("UPDATE calls SET trace=NULL")
        last = rows[-1]
        self.assertEqual(self.get(last["seq"])[1], {
            "record": {"thought": last["thought"], "action": json.loads(last["response"])}
        })
