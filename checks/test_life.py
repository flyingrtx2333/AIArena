"""Exercise the local-only shell and the metered, owner-only decision route."""

import json
import sqlite3
import threading
import unittest
from contextlib import closing
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.http import games
from aiarena.lobby import pages
from aiarena.models import connections, usage_audit
from aiarena.registry import PLAYER_CATALOG, REGISTRY
from games.life import guide


class Life(unittest.TestCase):
    def setUp(self):
        self.body = dict(
            actor="deepseek", model="openai|fixture", time=571, money=500, bond=27,
            needs=[100, 65, 74, 80, 33], history=["cook"], choices=["read", "chat"],
            skills=dict(art=1, writing=0, cooking=1, garden=0),
        )
        for name, value in [
            ("labels", {"openai|fixture": "test"}), ("token_for", ""),
            ("game_settings", {"budget": 512, "mode": "off"}),
        ]:
            self.enterContext(patch.object(connections, name, return_value=value))

    def test_local_game(self):
        self.assertIn("/games/life", pages.LOCAL_ROUTES)
        self.assertEqual(REGISTRY["life"].card["status"], "live")
        self.assertFalse(next(card["route"] for card in PLAYER_CATALOG if card["id"] == "life"))
        for lang in pages.LANGUAGES:
            html = pages.render(lang, "/games/life", "replay&match=1", self.fail, spectator=False)
            self.assertIn(b"noindex,follow", html)
            self.assertIn(b"/games/life/game.js", html)
            self.assertNotIn(b"/games/life/status", html)
            self.assertIn(b"/shared/avatars.js", html)

    def test_bad_input_does_not_charge(self):
        chat = Mock()
        for changes in (dict(needs=[]), dict(time=True), dict(model="not-enabled"), dict(actor="unknown"),
                        dict(history=["test"]), dict(choices=[]), dict(choices=["walk"]), dict(skills={})):
            with self.assertRaises(ValueError):
                guide.choose(self.body | changes, chat=chat)
        chat.assert_not_called()

    def test_unavailable_action_is_rejected(self):
        with self.assertRaises(ValueError):
            guide.choose(self.body, chat=Mock(return_value=('{"action":"sleep"}', {})))

    def test_owner_audit_records_each_attempt_once(self):
        db = self.enterContext(closing(sqlite3.connect(":memory:")))
        req = Mock(path="/api/games/life/plan")
        req.app.usage = SimpleNamespace(db=db, lock=threading.Lock())
        choice = {"action": "read", "say": "看看上次没读完的那本书。"}
        success = (json.dumps(choice), {"prompt_tokens": 51, "completion_tokens": 19})
        with patch.object(connections, "chat", side_effect=[success, OSError("offline")]) as chat:
            games.post(req, req.path, self.body)
            req.send.assert_called_once_with(choice, cache="no-store")
            self.assertTrue(chat.call_args.kwargs["single_attempt"])
            with self.assertRaises(OSError):
                games.post(req, req.path, self.body)
            self.assertEqual(chat.call_count, 2)
        page = usage_audit.batch({"extra": (db, req.app.usage.lock)})
        rows = [dict(zip(page["fields"], row)) for row in page["rows"]]
        self.assertEqual([(r["game"], r["failed"], r["input"], r["output"]) for r in rows],
                         [("life", 1, None, None), ("life", 0, 51, 19)])
        self.assertNotIn(choice["say"], repr(rows))
        self.assertNotIn("晴湾小筑", repr(rows))
