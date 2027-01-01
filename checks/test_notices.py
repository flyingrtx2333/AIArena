import tempfile
import unittest
from pathlib import Path

from aiarena.identity.members import Members
from aiarena.lobby import notices


class NoticeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.players = Members(Path(folder.name) / "owner")
        self.db = self.players.db
        self.addCleanup(self.db.close)
        self.now = 1800000000
        self.user = {"id": "A", "created": self.now - 60}

    def feed(self, profile=None, language="zh-Hans", **context):
        return notices.feed(self.players, profile, context, language, self.now)["items"]

    def save(self, operation="publish", key=None, **changes):
        data = {"operation": operation, "item": dict(notices.BETA, **changes)}
        if key:
            data.update(id=key["id"], revision=key["revision"])
        return notices.manage(self.db, data, self.now)["items"][0]

    def test_seed_languages_withdraw_and_restart(self):
        (item,) = self.feed()
        self.assertEqual((item["style"], item["frequency"], item["image"]), ("card", "once", "beta"))
        self.assertIn("公測", self.feed(language="zh-Hant")[0]["title"])
        self.assertIn("open beta", self.feed(language="en")[0]["title"])
        self.assertNotIn("copy", item)
        self.save("withdraw", item)
        notices.install(self.db)
        self.assertFalse(self.feed())

    def test_draft_and_stale_edit(self):
        draft = self.save("draft", style="sheet", action="credits", priority=100)
        self.assertEqual(len(self.feed()), 1)
        self.save(key=draft, style="sheet", action="credits", priority=100)
        self.assertEqual(self.feed()[0]["action"], "credits")
        with self.assertRaises(ValueError):
            self.save("withdraw", draft)
        self.assertEqual(len(self.feed()), 2)

    def test_window_and_priority(self):
        self.save(priority=99, start=self.now + 10, end=self.now + 20, style="banner")
        self.assertEqual(len(self.feed()), 1)
        self.now += 10
        self.assertEqual([row["style"] for row in self.feed()], ["banner", "card"])
        self.now += 10
        self.assertEqual(len(self.feed()), 1)

    def test_version_and_registered_age(self):
        self.save(audience="version", version="1.0", build="36")
        self.save(audience="new")
        self.assertEqual(len(self.feed()), 1)
        self.assertEqual(len(self.feed(version="1.0", build="37")), 1)
        self.assertEqual(len(self.feed(self.user, version="1.0", build="36")), 3)
        self.now += 7 * 86400
        self.assertEqual(len(self.feed(self.user)), 1)

    def test_read_sync_and_out_of_order_stats(self):
        entry = self.feed()[0]
        for event in ("click", "show", "read", "show"):
            notices.record(self.players, self.user, dict(entry, event=event), "127.0.0.1", self.now)
        self.assertEqual(self.feed(self.user)[0]["seen"], self.now)
        self.assertEqual(self.feed(dict(self.user, id="B"))[0]["seen"], 0)
        self.assertEqual(self.feed()[0]["seen"], 0)
        stats = notices.manage(self.db, {}, self.now)["items"][0]
        self.assertEqual((stats["shown"], stats["read"], stats["clicks"]), (1, 1, 1))
        self.assertNotIn("viewer", stats)
        notices.forget(self.players, self.user["id"])
        self.assertEqual(self.feed(self.user)[0]["seen"], 0)

    def test_reject_invalid_input_and_hidden_events(self):
        for change in (
            {"start": 5, "end": 3},
            {"action": "url"},
            {"style": "invalid"},
            {"copy": {}},
            {"action": "game", "game": "unknown"},
            {"audience": "version"},
            {"priority": True},
        ):
            with self.assertRaises(ValueError):
                self.save(**change)
        item = self.save("draft")
        notices.record(self.players, self.user, dict(item, event="click"), "", self.now)
        self.assertEqual(self.db.execute("SELECT count(*) FROM ios_notice_views").fetchone()[0], 0)
