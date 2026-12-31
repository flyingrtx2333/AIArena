"""Offline only. Neither a configured provider nor an audit database is needed."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from games.wilds import origins as ex

PLAYERS = ["小栎", "阿澈", "南星", "岚舟", "初禾", "石青"]


def plan(**fields):
    return {"actions": [{"act": "wait", **fields} for _ in range(5)], "memory": "私人日记"}


class TestOrigins(unittest.TestCase):
    def test_validate(self):
        def check(**fields):
            return ex.validate(fields, PLAYERS[0], PLAYERS)

        self.assertEqual(check(act="give", mat="木", count=1, to=PLAYERS[5])["to"], PLAYERS[5])
        self.assertEqual(check(act="play", tune=1234)["tune"], "1234")
        self.assertEqual(check(act="forage"), {"act": "forage"})
        for fields in [
            {"act": "give", "mat": "木", "count": 1, "to": PLAYERS[0]},
            {"act": "light", "at": [900, 900]},
            {"act": "play", "tune": "072"},
            {"act": "gather", "mat": "瓦"},
            {"act": "drop", "mat": "木", "count": -1},
            {"act": "wait", "whisper": "私聊", "whisper_to": "未知"},
        ]:
            with self.assertRaises(ValueError):
                check(**fields)
        with self.assertRaises(ValueError):
            ex.parse('{"actions":[]}', PLAYERS[0], PLAYERS)

    def test_request(self):
        chat = Mock(return_value=(json.dumps(plan()), {}))
        with patch.object(ex.connections, "token_for", return_value=""):
            ex.ask(Path("ledger"), 3, PLAYERS, 2, {}, chat=chat)
        args, kw = chat.call_args
        self.assertTrue(args[2].endswith(":free"))
        self.assertEqual(
            (kw["path"], kw["turn"], kw["phase"], kw["source"]), (Path("ledger"), 11, ex.PHASE, "wilds")
        )
        self.assertTrue(kw["single_attempt"])

    def folder(self):
        root = ex.FOLDER
        root.mkdir(parents=True, exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(tmp.cleanup)
        return Path(tmp.name)

    @patch.object(ex.connections, "labels", return_value=[ex.guide.FREE])
    def test_resume_and_privacy(self, _):
        folder = self.folder()
        ex.atomic(
            folder / "001-0.json", plan(whisper_to="阿澈", whisper="秘密", impressions={"阿澈": "私人印象"})
        )
        with patch.object(ex, "ask", return_value=plan(say="你好", self_note="秘密")) as ask:
            ex.run(folder, None, 2)
            self.assertEqual(ask.call_count, 11)
            ex.run(folder, None, 2)
            ex.run(folder, None, 1)
            self.assertEqual(ask.call_count, 11)
        self.assertEqual(json.loads((folder / "progress.json").read_text())["days"], 2)
        destination = folder / "public.js"
        ex.export_record(folder, destination)
        s = destination.read_text()
        self.assertNotIn("秘密", s)
        self.assertNotIn("私人", s)
        self.assertIn("你好", s)
        data = json.loads((folder / "public.json").read_text())
        data["turns"][0][0]["self_note"] = "非公开"
        ex.atomic(folder / "public.json", data)
        with self.assertRaises(ValueError):
            ex.export_record(folder, destination)

    @patch.object(ex.time, "sleep")
    def test_backoff(self, sleep):
        folder = self.folder()
        state = {"names": PLAYERS, "observations": [{}] * 6}
        for i in range(5):
            ex.atomic(folder / f"001-{i}.json", plan())
        with patch.object(
            ex, "ask", side_effect=[ex.connections.PlatformError("provider", "", 429), plan()]
        ) as ask:
            self.assertEqual(len(ex.collect(None, folder, state, 1)), 6)
            self.assertEqual(ask.call_count, 2)
            sleep.assert_called_once_with(40)
