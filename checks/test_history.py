"""History page lifecycle, redaction and compatibility with older archives."""

import sqlite3
import unittest

from games import history_store, pages


class History(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE matches(id INTEGER PRIMARY KEY, created, latest, result, config);
            CREATE TABLE calls(match_id, turn, created, stamp);
            CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE current(id INTEGER);
            INSERT INTO meta VALUES('active','1');
            INSERT INTO current VALUES(1);
            INSERT INTO matches VALUES(1,100,2,'', '{"models":{"A":"private|org/gpt","B":"local"}}');
            INSERT INTO matches VALUES(2,110,1,'won','{"demo":true,"models":{"A":"secret"}}');
            INSERT INTO matches VALUES(3,120,0,'','{"models":{"A":"not-started"}}');
        """)
        history_store.track_finishes("mafia", self.db)

    def test_pause_resume_finish_and_delete(self):
        history_store.track_finishes("mafia", self.db)
        rows = history_store.headers("mafia", self.db)
        self.assertEqual([m["id"] for m in rows], [1])
        self.assertEqual(rows[0]["players"], ["gpt", "local"])
        flags = {"running": False, "busy": False}
        self.assertEqual(history_store.current(rows, flags)[0]["status"], "paused")
        flags["busy"] = True
        self.assertEqual(history_store.current(rows, flags)[0]["status"], "live")
        self.assertNotIn("status", rows[0])
        self.db.execute("UPDATE matches SET result='won' WHERE id=1")
        self.db.rollback()
        self.assertIsNone(history_store.headers("mafia", self.db)[0]["ended"])
        with self.db:
            self.db.execute("UPDATE matches SET result='won' WHERE id=1")
        finished = history_store.current(history_store.headers("mafia", self.db), flags)[0]
        self.assertTrue(finished["finished"])
        self.assertGreater(finished["ended"], 100)
        self.assertFalse(finished["estimated"])
        self.db.execute("DELETE FROM matches WHERE id=1")
        self.assertFalse(self.db.execute("SELECT * FROM match_finishes").fetchall())

    def test_legacy_clocks_and_json_null(self):
        self.db.executescript("""
            INSERT INTO matches VALUES(4,100,2,'won','{"models":{"A":"gemini"}}');
            INSERT INTO calls VALUES(4,1,500,510), (4,2,210,220), (4,2,150,160), (4,3,800,810);
            UPDATE matches SET result='null' WHERE id=1;
        """)
        for game, stamp in (("starorbit", 220), ("tetris", 210)):
            rows = history_store.headers(game, self.db)
            old = next(row for row in rows if row["id"] == 4)
            self.assertEqual(old["ended"], stamp)
            self.assertTrue(old["estimated"])
            self.assertIsNone(next(row for row in rows if row["id"] == 1)["ended"])
        self.db.execute("UPDATE matches SET result='{}' WHERE id=1")
        self.assertTrue(history_store.headers("starorbit", self.db)[0]["ended"])

    def test_room_times_and_live_links(self):
        record = dict(id=-1, created=85000, latest=5, result="won",
                      config={"models": {"A": "真人", "B": "private|org/kimi"}})
        records = [record, dict(record, id=-2, started_at=84000)]
        rooms = history_store.private_matches("mafia", records)
        self.assertEqual({r["id"]: (r["started"], r["ended"]) for r in rooms},
                         {-1: (None, 85000), -2: (84000, 85000)})

        def fetch(game, **filters):
            rows = history_store.headers(game, self.db)
            return history_store.current(rows, dict(running=True, busy=False)) + rooms

        zh = pages.history_content("zh-CN", "game=mafia", fetch)
        self.assertIn('href="/games/mafia"', zh)
        self.assertIn('href="/games/mafia?match=-2&amp;replay"', zh)
        self.assertIn("结束时间", zh)
        self.assertIn("当前状态", zh)
        self.assertIn("进行中", zh)
        self.assertNotIn("private|", zh)
        en = pages.history_content("en", "game=mafia", fetch, fragment=True)
        self.assertIn('href="/en/games/mafia"', en)
        self.assertIn("Ended", en)
        self.assertIn("Finished", en)
        self.assertNotIn("开局", en)
