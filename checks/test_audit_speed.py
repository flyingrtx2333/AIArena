"""Cache only the owner's metering projection and validate all contributing ledgers."""

import gzip
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from aiarena.matches.database import open_match_database
from aiarena.models import router_pricing, usage_audit as audit


class OwnerSnapshots(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / 'calls.db'
        self.writer = open_match_database(path, call_columns={})
        self.addCleanup(self.writer.close)
        self.reader = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
        self.addCleanup(self.reader.close)
        self.cache = audit.SnapshotCache({'tank': (self.reader, threading.Lock())})
        with self.writer:
            self.writer.executemany(
                """INSERT INTO calls(match_id, turn, seat, model, created, input_tokens, failed, thought)
                   VALUES (?, 2, 'B', 'openrouter|example', 100, 9, ?, ?)""",
                [(1, 'PRIVATE', 'PRIVATE'), (2, '', 'PRIVATE'), (3, '', 'PRIVATE')],
            )

    def test_later_pages_revalidate_before_reusing_the_first(self):
        with patch.object(audit, 'PAGE_SIZE', 2), patch.object(audit, 'SNAPSHOT_PAGES', 1):
            first, tag = self.cache.read('')
            self.assertTrue(tag)
            cursor = json.loads(gzip.decompress(first))['next']
            self.assertEqual(cursor, 'tank:1')
            last, _ = self.cache.read(cursor)
            self.assertNotIn(b'PRIVATE', gzip.decompress(last))
            with patch.object(audit, 'batch', side_effect=AssertionError('unnecessary DB scan')):
                self.assertEqual(self.cache.read('', tag), (None, tag))
                self.assertEqual(self.cache.read('')[0], first)
                self.assertEqual(self.cache.read(cursor)[0], last)
            with self.writer:
                self.writer.execute('UPDATE calls SET input_tokens=500 WHERE seq=1')
                self.assertEqual(self.cache.read('', tag), (None, tag))
            body, fresh = self.cache.read('', tag)
            self.assertEqual(body, first)
            self.assertNotEqual(fresh, tag)
            block = json.loads(gzip.decompress(self.cache.read(cursor)[0]))
            self.assertEqual(block['rows'][0][block['fields'].index('input')], 500)

    def test_retired_calls_and_pricing_changes_invalidate(self):
        raw, tag = self.cache.read('')
        with self.writer:
            audit.delete_match_calls(self.writer, 1)
        body, fresh = self.cache.read('', tag)
        self.assertNotEqual(body, raw)
        self.assertNotEqual(fresh, tag)
        with patch.object(router_pricing, 'revision', return_value=object()), \
             patch.object(router_pricing, 'quote', return_value={'at': 12}):
            priced, updated = self.cache.read('', fresh)
            self.assertNotEqual(priced, body)
            self.assertNotEqual(updated, fresh)
        self.assertNotIn(b'PRIVATE', gzip.decompress(priced))

    def test_crossing_commit_skips_cache_and_memory_is_bounded(self):
        original = audit.snapshot
        def changing(*args):
            result = original(*args)
            with self.writer:
                self.writer.execute('UPDATE calls SET input_tokens=1')
            return result
        with patch.object(audit, 'snapshot', changing):
            self.assertIsNone(self.cache.read('')[1])
        self.assertEqual(self.cache.size, 0)
        self.cache.BUDGET = 5
        body, tag = self.cache.read('')
        self.assertIsNotNone(body)
        self.assertEqual(self.cache.size, 0)
        self.assertEqual(self.cache.read('', tag), (None, tag))

    def test_game_page_reads_metering_from_index(self):
        sql = f'SELECT {audit._GAME} FROM calls WHERE seq<=? AND {audit._MODEL_CALL} ORDER BY seq DESC LIMIT ?'
        plan = list(self.reader.execute('EXPLAIN QUERY PLAN ' + sql, (10, 10)))
        self.assertIn('calls_audit', str(plan))
