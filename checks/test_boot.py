"""The lobby remains usable while games start. No model calls or production writes."""

import json
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.application import Application
from aiarena.http.lobby import game_catalog
from aiarena.main import ArenaServer
from aiarena.registry import CATALOG, PLAYER_CATALOG
from games.starorbit import recovery
from games.starorbit.archive import Archive


class Boot(unittest.TestCase):
    def setUp(self):
        self.app = Application(defer_games=True)
        self.addCleanup(self.app.close)
        self.role = 'spectator'
        access = SimpleNamespace(account=SimpleNamespace(players=object()), role=lambda req: self.role,
                                 edge_key=None)
        self.server = ArenaServer(('127.0.0.1', 0), access, self.app, None)
        self.addCleanup(self.server.server_close)
        self.server.background()
        self.addCleanup(self.server.shutdown)

    def get(self, path, method='GET'):
        with closing(HTTPConnection(*self.server.server_address, timeout=8)) as client:
            client.request(method, path)
            response = client.getresponse()
            return response.status, response.headers, response.read()

    def test_shell_and_role_scoped_snapshot_while_games_are_blocked(self):
        entered = threading.Event()
        unblock = threading.Event()
        def initialize(resources):
            self.app.sources = {}
            self.app._warmup = None
            entered.set()
            unblock.wait(10)

        with patch.object(self.app, '_initialize', initialize), patch.object(self.app, 'warm_lobby'):
            from concurrent.futures import ThreadPoolExecutor
            executor = self.enterContext(ThreadPoolExecutor(max_workers=1))
            worker = executor.submit(self.app.start)
            try:
                self.assertTrue(entered.wait(2))
                status, headers, body = self.get('/')
                self.assertEqual(status, 200)
                self.assertIn(b'arena-public', body)
                self.assertEqual(headers['Cache-Control'], 'no-store')
                self.assertNotIn('X-Accel-Expires', headers)
                for role, catalog in [('spectator', PLAYER_CATALOG), ('owner', CATALOG)]:
                    self.role = role
                    status, headers, body = self.get('/api/hub/summary')
                    data = json.loads(body)
                    self.assertEqual(status, 200)
                    self.assertTrue(data['starting'])
                    self.assertEqual(data['catalog'], game_catalog(catalog))
                    self.assertEqual(data['models'], {})
                    self.assertIsNone(data['account'])
                    self.assertEqual(headers['Cache-Control'], 'no-store')
                for path, method in (('/games/starorbit?match=2', 'GET'), ('/api/hub/history', 'GET'),
                                     ('/api/games/moto/control', 'POST'), ('/api/rooms/index', 'GET')):
                    status, headers, body = self.get(path, method)
                    self.assertEqual(status, 503)
                    self.assertEqual(headers['Retry-After'], '2')
                    self.assertEqual(headers['Cache-Control'], 'no-store')
                self.role = 'deny'
                self.assertEqual(self.get('/api/hub/summary')[0], 403)
                self.assertEqual(self.get('/api/rooms', 'POST')[0], 403)
            finally:
                unblock.set()
                worker.result(timeout=3)
            self.assertFalse(self.app.starting)
            self.role = 'spectator'
            with patch('aiarena.http.lobby.summary', lambda req, *_: req.send({'ready': True})):
                self.assertEqual(json.loads(self.get('/api/hub/summary')[2]), {'ready': True})

    def test_partial_setup_does_not_publish_or_leak_on_error(self):
        cleaned = []
        def broken(resources):
            resources.callback(cleaned.append, True)
            raise RuntimeError('test failed initialization')
        with patch.object(self.app, '_initialize', broken), self.assertRaises(RuntimeError):
            self.app.start()
        self.assertTrue(self.app.starting)
        self.assertEqual(cleaned, [True])


class IncrementalRecovery(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(folder) / 'database.sqlite'
        self.enterContext(patch('games.starorbit.archive.database_path', return_value=self.path))
        self.archive = Archive(defer_recovery=True)
        self.db = self.archive.db
        self.addCleanup(self.db.close)
        self.trace = json.dumps({'A': {'model': 'local', 'talk': {'input': 2, 'output': 1}}})

    def insert(self, turn, trace):
        with self.db:
            self.db.execute("INSERT INTO frames VALUES(1,?,'{}',?,0)", (turn, trace))

    def pending(self):
        return self.db.execute('SELECT turn FROM pending_traces ORDER BY turn').fetchall()

    def test_migrate_once_resume_and_recheck_only_changed_turns(self):
        # Start from a pre-upgrade database.
        with self.db:
            for name in ['trace_added', 'trace_deleted', 'trace_changed', 'trace_calls_deleted']:
                self.db.execute('DROP TRIGGER ' + name)
            self.db.execute('DROP TABLE pending_traces')
        self.insert(0, '{}')
        for k in range(1, 22):
            self.insert(k, self.trace if k % 2 else '{}')
        with closing(Archive(defer_recovery=True).db):
            self.assertEqual(len(self.pending()), 21)
        stop = threading.Event()
        def interrupted(*args):
            self.archive.restore_trace(*args)
            stop.set()
        recovery.run(self.path, interrupted, stop)
        remaining = len(self.pending())
        self.assertTrue(0 < remaining < 21)
        with closing(Archive().db):
            self.assertFalse(self.pending())
            self.assertEqual(len(self.archive.calls(1)), 11)
        with patch.object(Archive, 'restore_trace', side_effect=AssertionError('re-read old turn')):
            with closing(Archive().db):
                pass
        with self.db:
            self.db.execute('DELETE FROM calls WHERE turn=3')
            self.db.execute('UPDATE frames SET trace=? WHERE turn=2', (self.trace,))
        self.assertEqual(self.pending(), [(2,), (3,)])
        with closing(Archive().db):
            self.assertEqual(len(self.archive.calls(1)), 12)
        self.assertFalse(self.pending())

    def test_live_writer_wins_over_old_snapshot(self):
        self.insert(1, self.trace)
        with closing(sqlite3.connect(self.path)) as reader:
            recorded = threading.Event()

            def race(sql):
                if sql.startswith("DELETE FROM pending_traces") and not recorded.is_set():
                    with self.db:
                        self.archive.record(1, 1, "A", "talk", "local", {"input": 11})
                    recorded.set()

            reader.set_trace_callback(race)
            recovery.drain(reader, self.archive.restore_trace, threading.Event())
        self.assertTrue(recorded.is_set())
        self.assertEqual([entry["input"] for entry in self.archive.calls(1)], [11])
        self.assertFalse(self.pending())

    def test_failed_batch_rolls_back_usage_and_progress(self):
        self.insert(1, self.trace)
        self.insert(2, self.trace)
        def fail(*args):
            self.archive.restore_trace(*args)
            raise RuntimeError()
        with self.assertRaises(RuntimeError):
            recovery.drain(self.db, fail)
        self.assertEqual(self.pending(), [(1,), (2,)])
        self.assertEqual(self.archive.calls(1), [])

    def test_completed_or_deleted_turn_is_not_billed_again(self):
        self.insert(1, self.trace)
        self.insert(2, self.trace)
        with self.db:
            self.archive.record(1, 1, 'A', 'talk', 'local', {'input': 9})
            self.db.execute('DELETE FROM frames WHERE turn=2')
        recovery.run(self.path, self.archive.restore_trace, threading.Event())
        self.assertEqual(self.archive.calls(1)[0]['input'], 9)
        self.assertEqual(len(self.archive.calls(1)), 1)
        self.assertFalse(self.pending())
