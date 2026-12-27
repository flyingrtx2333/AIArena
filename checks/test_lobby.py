"""Public listings must not wait for a simulation or expose uncommitted turns."""

import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

from games.live import Feed
from games.lobby import PublicArchive


class SpectatorBurst(unittest.TestCase):
    def test_only_overlapping_idle_reads_share_a_response(self):
        snapshot = {"running": False, "busy": False}
        read = Mock(return_value=snapshot)
        feed = Feed(read, .2)
        # First get holds the lock from 1.0 to 1.1. A second visitor already
        # arrived at 1.05, whereas the next visitor came after completion.
        with patch("games.live.time.monotonic", side_effect=[1., 1.1, 1.05, 1.12, 1.13]):
            first = feed.current(active=False)
            self.assertEqual(feed.current(active=False), first)
            read.assert_called_once()
            feed.current(active=False)
            self.assertEqual(read.call_count, 2)
        with patch("games.live.time.monotonic", return_value=2):
            snapshot["running"] = True
            self.assertTrue(feed.current(active=True)[1])
            snapshot["running"] = False
            self.assertFalse(feed.current(active=False)[1])


class PublicLobby(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.writer = sqlite3.connect(Path(folder.name) / "game #1.db")
        self.addCleanup(self.writer.close)
        self.writer.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE matches(id INTEGER PRIMARY KEY, created, latest, result, winner, config);
            CREATE TABLE calls(model, input_tokens, output_tokens);
            CREATE TABLE meta(key, value);
            INSERT INTO meta VALUES('active','7');
            INSERT INTO matches VALUES(7, 10, 3, 'won', 'A', '{"models":{"A":"local"}}');
            INSERT INTO calls VALUES('local', 8, 2);
        """)
        self.guard = threading.Condition()
        self.reader = PublicArchive("tank", self.writer, self.guard)
        self.addCleanup(self.reader.db.close)

    def test_cold_and_expired_lists_during_write(self):
        with self.assertRaises(sqlite3.OperationalError), self.reader.db:
            self.reader.db.execute("DELETE FROM matches")
        with ThreadPoolExecutor(max_workers=2) as pool, self.guard:
            self.writer.execute("UPDATE matches SET latest=4")
            for now in (1, 30):
                with patch("games.lobby.time.monotonic", return_value=now):
                    summary = pool.submit(self.reader.summary)
                    history = pool.submit(self.reader.matches, limit=None)
                    (matches, totals, latest), _ = summary.result(timeout=2)
                    self.assertEqual((latest, matches[0]["latest"], totals["local"]), (3, 3, 10))
                    self.assertEqual(history.result(timeout=2)[0]["turns"], 3)
            self.writer.commit()
        with patch("games.lobby.time.monotonic", return_value=31):
            self.assertEqual(self.reader.summary()[0][2], 4)
            self.assertEqual(self.reader.matches(limit=None)[0]["turns"], 4)

    def test_replay_link_never_uses_cached_visibility(self):
        self.assertTrue(self.reader.matches())
        self.assertTrue(self.reader.matches(mid=7))
        with self.writer:
            self.writer.execute("UPDATE matches SET config=json_set(config,'$.demo',1)")
        self.assertFalse(self.reader.matches(mid=7))
        with self.writer:
            self.writer.execute("DELETE FROM matches")
        self.assertFalse(self.reader.matches(mid=7))

    def test_one_refresh_serves_concurrent_readers(self):
        started, release = threading.Event(), threading.Event()
        original = self.reader._summary

        def delayed():
            started.set()
            release.wait(3)
            return original()

        old = self.reader.summary()[0]
        with self.writer:
            self.writer.execute("UPDATE matches SET latest=5")
        with (patch.object(self.reader, "CHECK_INTERVAL", 0),
              patch.object(self.reader, "_summary", side_effect=delayed) as load,
              ThreadPoolExecutor(max_workers=3) as pool):
            update = pool.submit(self.reader.summary)
            try:
                self.assertTrue(started.wait(2))
                for _ in range(8):
                    self.assertIs(pool.submit(self.reader.summary).result(timeout=1)[0], old)
            finally:
                release.set()
            self.assertEqual(update.result(timeout=2)[0][2], 5)
            load.assert_called_once()
        self.assertEqual(self.reader.summary()[0][2], 5)
