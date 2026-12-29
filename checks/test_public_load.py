"""Repeated public reads must remain fresh, bounded and independent of private views."""

import gzip
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.http import lobby
from aiarena.lobby import pages
from aiarena.lobby.summaries import PublicArchive
from aiarena.matches import history, history_store
from aiarena.matches.replay_cache import ReplayCache
from aiarena.main import ArenaServer


class ListenerCaches(unittest.TestCase):
    def test_local_and_edge_share_only_the_application_replays(self):
        app = SimpleNamespace(replays=ReplayCache())
        access = SimpleNamespace(account=SimpleNamespace(players=object()))
        with ArenaServer(("127.0.0.1", 0), access, app, None) as local:
            with ArenaServer(("127.0.0.1", 0), access, app, None) as edge:
                self.assertIs(local.replays, edge.replays)
                local.guest_summary = object()
                self.assertIsNone(edge.guest_summary)


class NativeHistory(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = sqlite3.connect(Path(folder.name) / "archive.db")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE matches(id INTEGER PRIMARY KEY, created, latest, result, config);
            CREATE TABLE calls(match_id, turn, created, stamp);
            CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
            INSERT INTO meta VALUES('active','1');
            INSERT INTO matches VALUES(1,100,2,'', '{"models":{"A":"private|org/gpt"}}');
        """)
        history_store.track_finishes("mafia", self.db)
        self.archive = PublicArchive("mafia", self.db, threading.RLock())
        self.addCleanup(self.archive.db.close)
        self.flags = {"running": False, "busy": False}
        self.app = SimpleNamespace(public_archives={"mafia": self.archive},
                                   sources={"mafia": SimpleNamespace(status=self.flags)})
        self.cache = history_store.PublicIndex()
        self.encode = Mock(wraps=lobby._gzip_json)

    def read(self, details=False):
        body = self.cache.compressed(self.app, ("mafia",), details, self.encode)
        return json.loads(gzip.decompress(body))

    def test_public_model_names_are_resolved_once_per_batch(self):
        match = dict(id=-1, created=1, latest=2, result="won",
                     config={"models": {"A": "private|org/gpt", "B": "local"}})
        with patch.object(history_store, "model_id", wraps=history_store.model_id) as lookup:
            records = [match, dict(match, id=-2)]
            first = history_store.private_matches("mafia", records)
            self.assertEqual(lookup.call_count, 2)
            self.assertEqual(first[0]["players"], ["gpt", "local"])
            self.assertEqual(history_store.private_matches("mafia", records), first)
            self.assertEqual(lookup.call_count, 4)

    def test_public_headers_revalidate_even_inside_the_web_check_interval(self):
        self.archive.CHECK_INTERVAL = 300
        self.assertEqual(self.read()["matches"][0]["status"], "paused")
        self.assertNotIn("private|", str(self.read()))
        self.encode.assert_called_once()
        self.flags["busy"] = True
        self.assertEqual(self.read()["matches"][0]["status"], "live")
        self.flags.update(busy=False, running=False)
        self.assertEqual(self.read()["matches"][0]["status"], "paused")
        with self.db:
            self.db.execute("UPDATE matches SET result='won'")
        self.assertIs(self.read()["matches"][0]["finished"], True)
        with self.db:
            self.db.execute("DELETE FROM matches")
        self.assertEqual(self.read()["matches"], [])

    def test_parallel_readers_share_one_build_and_details_have_a_separate_key(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: self.read(), range(12)))
        self.assertTrue(all(row == results[0] for row in results))
        self.encode.assert_called_once()
        status = dict(self.flags, id=1, matches=[dict(id=-2, roomSeats=["private"])])
        with patch.object(self.archive, "status", return_value=status):
            self.assertEqual(self.read(True)["games"]["mafia"]["matches"], [])
        self.assertNotIn("games", self.read())
        self.assertEqual(self.encode.call_count, 2)

    def test_byte_limit_evicts_lru_and_transactions_bypass_hits(self):
        self.read()
        first_size = self.cache.size
        self.cache.MAX_BYTES = first_size + 128
        with patch.object(self.archive, "status", return_value={"id": 1, "matches": []}):
            self.read(True)
        self.assertEqual(list(self.cache.entries), [(("mafia",), True)])
        self.assertLessEqual(self.cache.size, self.cache.MAX_BYTES)
        self.read()
        self.assertEqual(self.encode.call_count, 3)
        with self.archive.snapshot():
            self.read()
            self.assertTrue(self.archive.db.in_transaction)
        self.assertEqual(self.encode.call_count, 4)

    def test_change_during_encode_and_oversized_body_are_not_retained(self):
        def change(data):
            with self.db:
                self.db.execute("DELETE FROM matches")
            return lobby._gzip_json(data)

        self.encode.side_effect = change
        self.assertTrue(self.read()["matches"])
        self.assertFalse(self.cache.entries)
        self.encode.side_effect = None
        self.cache.MAX_BYTES = 1
        self.assertEqual(self.read()["matches"], [])
        self.assertEqual(self.cache.size, 0)


class GuestPages(unittest.TestCase):
    def setUp(self):
        self.packed = {path: (pages.shell(path), "") for path in ("/", "/history", "/rooms")}
        self.delivery = SimpleNamespace(prepare=self.packed.get, guest_pages={})
        self.indexes = {game: history.Index([]) for game in pages.PUBLIC_GAMES}
        self.guest = dict(can_login=True, mailReady=False)

    def page(self, route="/history", query="", **opts):
        opts.setdefault("guest", self.guest)
        def fetch(game, **kw):
            return self.indexes[game] if route == "/history" else []
        return pages.render("zh-CN", route, query, fetch, delivery=self.delivery, **opts)

    def test_guest_page_tracks_indexes_and_excludes_private_and_filtered_pages(self):
        first = self.page()
        self.assertIs(self.page(), first)
        row = dict(id=7, game="mafia", created=100, turns=3, players=["local"])
        self.indexes["mafia"] = history.Index([row])
        second = self.page()
        self.assertIn(b"?match=7", second)
        self.assertNotIn(b"?match=7", first)
        self.assertNotIn(b"?match=7", self.page(query="q=unmatched"))
        self.assertIs(self.page(), second)
        self.assertNotIn(b'id="guest-navigation"', self.page(guest=None, public_history=False))
        self.assertIsNot(self.page(public_history=False), second)
        self.assertIs(self.page(), second)

    def test_guest_home_follows_public_snapshot_build_and_language(self):
        def packet(running=False):
            shared = dict(self.guest, films=[], live={"tank": {"running": running}}, roomGames=[])
            return pages.guest_home(shared, [], [])

        home = packet()
        first = self.page("/", home=home)
        self.assertIs(self.page("/", home=home), first)
        self.assertNotIn(b'/api/hub/summary', first)
        self.assertIn(b'/api/hub/summary', self.page("/", guest=None))
        self.assertIn(b'/api/hub/summary', self.page("/", guest=None, spectator=False))
        self.assertNotIn(b'imagesrcset=', self.page("/", home=home, save_data=True))
        english = pages.render("en", "/", "", None, delivery=self.delivery, home=home)
        self.assertIn(b'href="/en/games/tank"', english)
        self.assertIn(b'noindex', self.page("/", "login=rooms", home=home))
        self.assertIs(self.page("/", home=home), first)
        self.assertIn(b'"running":true', self.page("/", home=packet(True)))
        self.assertIn(b'"running":false', self.page("/", home=home))
        self.packed["/"] = (pages.shell("/"), "<!--updated-->")
        self.assertIn(b"<!--updated-->", self.page("/", home=home))
        self.assertEqual(len(self.delivery.guest_pages), 3)

    def test_hall_tracks_login_state_build_and_save_data(self):
        self.guest["games"] = {"mafia": dict(title="狼人杀", sizes=[6, 8])}
        first = self.page("/rooms")
        self.assertIs(self.page("/rooms"), first)
        self.assertNotIn(b"imagesrcset=", self.page("/rooms", save_data=True))
        self.assertNotIn(b'aria-haspopup="dialog" disabled><img', self.page("/rooms", "game=mafia"))
        self.guest["can_login"] = False
        self.assertIn(b'"can_login":false', self.page("/rooms"))
        self.packed["/rooms"] = (pages.shell("/rooms"), "<!--new-assets-->")
        self.assertIn(b"<!--new-assets-->", self.page("/rooms"))
