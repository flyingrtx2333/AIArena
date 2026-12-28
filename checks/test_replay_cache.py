"""Finished replay responses are bounded, versioned and independent of the viewer."""

import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from aiarena.matches.replay_cache import MAX_BATCH_BYTES, ReplayCache


class ReplayResponses(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "replay.db"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            self.db.execute("CREATE TABLE matches(id INTEGER PRIMARY KEY, result TEXT)")
            self.db.executemany("INSERT INTO matches VALUES (?,?)",
                                [(1, "done"), (2, ""), (3, "null"), (-1, "done")])
        self.cache = ReplayCache(budget=10, capacity=2)
        self.build = Mock(return_value=b"first")

    def read(self, mid, part=0):
        return self.cache.read(self.db, mid, part, self.build)

    def test_live_and_private_are_never_retained(self):
        for mid in (2, 3, -1):
            for _ in range(2):
                self.assertIsNone(self.read(mid)[1])
        self.assertEqual(self.build.call_count, 6)
        self.assertFalse(self.cache.entries)

    def test_invalidation_and_conditional_reads(self):
        first = self.read(1)
        self.assertTrue(first[1])
        self.assertEqual(self.read(1), first)
        self.build.assert_called_once()
        with self.db:
            self.db.execute("UPDATE matches SET result='edited' WHERE id=1")
            self.assertIsNone(self.read(1)[1])
        self.build.return_value = b"new"
        self.assertNotEqual(self.read(1)[1], first[1])
        other = sqlite3.connect(self.path)
        self.addCleanup(other.close)
        with other:
            other.execute("DELETE FROM matches WHERE id=1")
        self.build.side_effect = ValueError("gone")
        with self.assertRaises(ValueError):
            self.read(1)

    def test_recency_and_byte_limit(self):
        for part in (1, 2, 1, 3, 1):
            self.read(1, part)
        self.assertEqual(self.build.call_count, 3)
        self.build.return_value = b"bigger"
        self.read(1, 2)
        self.assertEqual(self.cache.size, 6)
        self.assertEqual(len(self.cache.entries), 1)

    def test_ranges_reuse_individual_entries_and_limit_work(self):
        with self.db:
            self.db.execute("ALTER TABLE matches ADD latest INTEGER DEFAULT 20")
            self.db.execute("ALTER TABLE matches ADD config TEXT DEFAULT '{}'")
        cache = ReplayCache()
        build = Mock(side_effect=lambda n: str(n).encode())
        cache.read(self.db, 1, (2, False, True), lambda: b"2")
        body, tag = cache.frames(self.db, 1, 1, 3, True, build)
        self.assertEqual(body, b"[1,2,3]")
        self.assertEqual(cache.frames(self.db, 1, 1, 3, True, build), (body, tag))
        self.assertEqual(cache.frames(self.db, 1, 2, 3, True, build)[0], b"[2,3,4]")
        self.assertEqual([call.args[0] for call in build.call_args_list], [1, 3, 4])
        self.assertEqual(len(cache.entries), 4)
        for mid in (-1, 0, 2, 3):
            with self.assertRaises(ValueError):
                cache.frames(self.db, mid, 1, 2, True, build)
        large = Mock(return_value=b"." * (MAX_BATCH_BYTES // 2))
        with self.assertRaises(ValueError):
            cache.frames(self.db, 1, 1, 8, False, large)
        self.assertEqual(large.call_count, 2)
