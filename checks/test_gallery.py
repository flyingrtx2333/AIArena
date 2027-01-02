"""Exercise the real access boundary and media endpoint without making AI calls."""

import base64
import gzip
import http.client
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.identity import owner
from aiarena.lobby import pages
from aiarena.lobby.leaderboard import sqlite_token_totals
from aiarena.media import gallery
from aiarena.matches import history_store, live
from aiarena.models import usage_audit
from aiarena.matches.match_listing import MatchListing


class Gallery(unittest.TestCase):
    def test_result_batch_only_contains_requested_public_finishes(self):
        row = dict(id=1, created=7, latest=8, config={"models": {"A": "model"}, "secret": 1},
                   result="won", winner="A", summary={}, usage={"calls": ["private"]}, ticket="secret")
        rows = [row, dict(row, id=2, roomSeats=[]), dict(row, id=3, result="null"),
                dict(row, id=4, config={"demo": True}), dict(row, id=5), dict(row, id=-1)]
        archive = SimpleNamespace(status=lambda _: {"matches": rows})
        app = SimpleNamespace(public_archives={"tank": archive}, sources={"tank": object()})
        result = history_store.public_results(app, {"tank": {-1, 1, 2, 3, 4}})
        self.assertEqual(result["games"]["tank"]["matches"], [
            dict(id=1, created=7, latest=8, result="won", winner="A", summary={}, config={"models": {"A": "model"}})
        ])

    def test_live_feed_shares_a_snapshot_and_stops_after_pause(self):
        reads = []

        def read():
            reads.append(1)
            return {"running": len(reads) == 1, "busy": False}

        feed = live.Feed(read, .2)
        with patch("aiarena.matches.live.time.monotonic", return_value=100) as clock:
            snapshots = [feed.current() for _ in range(12)]
            self.assertEqual(len(reads), 1)
            self.assertEqual(len(set(snapshots)), 1)
            self.assertTrue(snapshots[0][1])
            clock.return_value += .21
            self.assertFalse(feed.current()[1])
            self.assertEqual(len(reads), 2)

    def test_status_listing_reuses_only_committed_game_data(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "games.db"
            db, writer = sqlite3.connect(path), sqlite3.connect(path)
            self.addCleanup(db.close)
            self.addCleanup(writer.close)
            db.execute("CREATE TABLE matches (turn INTEGER)")
            snapshot = MatchListing()
            reads = []

            def load():
                reads.append(1)
                return [{"state": {"turn": t}} for t, in db.execute("SELECT turn FROM matches")]

            def turn():
                return snapshot.read(db, load)[0]["state"]["turn"]

            with db:
                db.execute("INSERT INTO matches VALUES (1)")
            result = snapshot.read(db, load)
            result[0]["state"]["turn"] = 99
            self.assertEqual(turn(), 1)
            self.assertEqual(len(reads), 1)
            db.execute("UPDATE matches SET turn=2")
            self.assertEqual(turn(), 2)
            db.rollback()
            self.assertEqual(turn(), 1)
            with writer:
                writer.execute("UPDATE matches SET turn=3")
            self.assertEqual(turn(), 3)
            with db:
                db.execute("UPDATE matches SET turn=4")
            self.assertEqual(turn(), 4)

    def test_local_catalog_and_same_origin_urls(self):
        with patch.object(gallery, "LOCAL", False):
            films = gallery.published_films()
            by_id = {f["id"]: f for f in films}
            self.assertEqual(by_id["tetris-17-21"]["title"], "谁是最强的国产模型")
            self.assertEqual(by_id["tetris-17-21"]["chapters"][-1][1], "最终擂主")
            for film in films:
                slug = film["id"]
                self.assertRegex(film["src"], r"^[a-f0-9]{20}\.mp4$")
                self.assertRegex(film["cover"], r"^[a-f0-9]{20}\.webp$")
                self.assertEqual(gallery.asset_path(f"/media/{slug}.mp4"), gallery.ASSETS / film["src"])
                self.assertEqual(gallery.asset_path(f"/highlights/{slug}.webp"), gallery.ASSETS / film["cover"])
            for path in ("/media/other.mp4", "/media/../catalog.json", "/highlights/catalog.json"):
                self.assertIsNone(gallery.asset_path(path))
            with tempfile.TemporaryDirectory() as directory:
                catalog = Path(directory) / "catalog.json"
                film = films[0]
                with patch.object(gallery, "CATALOG", catalog):
                    for version in ("a" * 20, "b" * 20):
                        catalog.write_text(json.dumps([dict(film, cover=version + ".webp")]))
                        release = gallery.lobby_films()[0]
                        self.assertEqual(release["cover"], f"/highlights/{film['id']}.webp?v={version}")
                        self.assertEqual(release["src"], f"/media/{film['id']}.mp4")
                catalog.write_text(json.dumps([dict(films[0], src="https://other.example/video.mp4")]))
                with patch.object(gallery, "CATALOG", catalog):
                    self.assertEqual(gallery.published_films(), [])

    def test_list_image_and_catalog_invalidation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            catalog = root / "catalog.json"
            cover = "a" * 20 + ".webp"
            film = dict(id="test-1", src="b" * 20 + ".mp4", cover=cover)
            catalog.write_text(json.dumps([film]))
            thumb = (root / cover).with_suffix(".thumb.webp")
            path = "/highlights/test-1.thumb.webp"
            with patch.multiple(gallery, CATALOG=catalog, ASSETS=root, LOCAL=False):
                self.assertNotIn("thumbnail", gallery.lobby_films()[0])
                thumb.write_bytes(b"small")
                row = gallery.lobby_films()[0]
                self.assertEqual(row["thumbnail"], path + "?v=" + "a" * 20)
                with patch.object(Path, "is_file", side_effect=AssertionError("rescanned thumbnails")):
                    self.assertEqual(gallery.lobby_films()[0], row)
                self.assertEqual(gallery.asset_path(path), thumb)
                self.assertEqual(gallery.asset_path("/highlights/test-1.webp"), root / cover)
                self.assertEqual(gallery.published_films(), [film])
                thumb.unlink()
                self.assertEqual(gallery.asset_path(path), root / cover)
                replacement = root / "next.json"
                replacement.write_text(json.dumps([dict(film, hidden=True)]))
                replacement.replace(catalog)
                self.assertIsNone(gallery.asset_path(path))
                self.assertEqual(gallery.lobby_films(), [])

    def test_media_index_follows_catalog_and_local_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            catalog = root / "films.json"
            movie = root / "preview.mp4"
            path = "/media/test.mp4"
            film = dict(id="test", src="a"*20 + ".mp4", cover="b"*20 + ".webp")
            catalog.write_text(json.dumps([film]))
            with patch.multiple(gallery, CATALOG=catalog, ASSETS=root, LOCAL=False):
                self.assertTrue(gallery.is_published("test"))
                self.assertFalse(gallery.is_published(None))
                gallery.published_films()[0]["src"] = "mutated"
                gallery.lobby_films()[0]["src"] = "mutated"
                self.assertEqual(gallery.asset_path(path), root / film["src"])
                self.assertEqual(gallery.lobby_films()[0]["src"], path)
                replacement = root / "new.json"
                replacement.write_text(json.dumps([dict(film, src="c"*20 + ".mp4")]))
                replacement.replace(catalog)
                self.assertEqual(gallery.asset_path(path), root / ("c"*20 + ".mp4"))
                with patch.multiple(gallery, LOCAL=True, MOVIES={path: movie}):
                    self.assertFalse(gallery.is_published("test"))
                    movie.touch()
                    self.assertTrue(gallery.is_published("test"))
                    self.assertEqual(gallery.lobby_films()[0]["cover"], "/highlights/test.webp")
                    movie.unlink()
                    self.assertFalse(gallery.lobby_films())

    def test_recent(self):
        def match(i, done=True, demo=False):
            return {
                "id": i,
                "created": i,
                "result": done,
                "latest": 5,
                "config": {"models": {"A": "test|models/gpt-6-luna"}, "demo": demo},
            }

        recent = history_store.recent_matches(
            {
                "tetris": [match(9, False), match(8, demo=True), match(1), match(6)],
                "tank": [match(2)],
            },
            limit=1,
        )
        self.assertEqual([m["id"] for m in recent], [6, 2])
        self.assertEqual(recent[0]["players"], ["gpt-6-luna"])


class Credentials(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "owner"
        self.account = owner.Account(self.path)
        self.access = owner.Access(self.account, 8770)
        self.auth = {"username": "arena", "password": self.account.initial}
        self.req = SimpleNamespace(
            headers={"Host": "macmini.local:8770"},
            server=SimpleNamespace(server_address=("127.0.0.1", 8770)),
            client_address=("127.0.0.1", 12345),
        )

    def test_login_limits(self):
        login = self.access.authenticate
        with patch("aiarena.identity.owner.time.monotonic", return_value=0):
            for i in range(5):
                self.req.headers["X-Real-IP"] = f"192.0.2.{i}"
                self.assertEqual(login(self.req, {"password": "wrong"})[0], 401)
            self.assertEqual(login(self.req, self.auth)[0], 429)
        with patch("aiarena.identity.owner.time.monotonic", return_value=61):
            self.assertEqual(login(self.req, self.auth)[0], 200)
        with self.account.verifying:
            self.assertEqual(login(self.req, self.auth)[0], 429)

    def test_expiry_and_read_only_network(self):
        req = self.req
        access = self.access
        with patch("aiarena.identity.owner.time.time", return_value=1):
            req.headers["Cookie"] = access.authenticate(req, self.auth)[2].split(";")[0]
            self.assertEqual(access.role(req), "spectator")
            self.assertTrue(access.profile(req)["setup"])
        with patch("aiarena.identity.owner.time.time", return_value=601):
            self.assertIsNone(access.profile(req))
        self.account.update("站长", secrets.token_urlsafe())
        with patch("aiarena.identity.owner.time.time", return_value=1):
            req.headers["Cookie"] = access.header(
                *self.account.issue(access.cookie)
            ).split(";")[0]
            self.assertEqual(access.role(req), "owner")
        with patch("aiarena.identity.owner.time.time", return_value=1 + owner.SESSION_TTL):
            self.assertEqual(access.role(req), "spectator")
        req.server.server_address = ("192.168.1.2", 8770)
        req.client_address = ("192.168.1.3", 12345)
        self.assertEqual(access.audience(req), "spectator")

    def test_ip_entry_matches_listener_and_preserves_network_roles(self):
        req = self.req
        req.server.server_address = ("192.168.1.2", 8770)
        req.client_address = ("192.168.1.3", 12345)
        req.headers["Host"] = "192.168.1.2:8770"
        self.assertEqual(self.access.audience(req), "spectator")
        for invalid in ("192.168.1.2:8771", "192.168.1.3:8770", "example.org:8770"):
            req.headers["Host"] = invalid
            self.assertEqual(self.access.audience(req), "deny")

        req.server.server_address = ("100.64.0.2", 8770)
        req.headers["Host"] = "100.64.0.2:8770"
        with patch.object(owner.network, "tailnet", return_value=({"100.64.0.2"}, {"100.64.0.3"})):
            req.client_address = ("100.64.0.3", 12345)
            self.assertEqual(self.access.audience(req), "login")
            self.assertEqual(self.access.role(req), "spectator")
            req.client_address = ("100.64.0.4", 12345)
            self.assertEqual(self.access.audience(req), "deny")

        public = owner.Access(self.account, 8770, "arena.example.org")
        self.assertEqual(public.audience(req), "deny")

    def test_session_persists_across_restart(self):
        req = self.req
        self.account.update("站长", secrets.token_urlsafe())
        token, lifetime = self.account.issue(self.access.cookie)
        self.assertEqual(lifetime, owner.SESSION_TTL)
        cookie = self.access.header(token, lifetime).split(";")[0]
        req.headers["Cookie"] = cookie
        sessions_file = self.account.sessions_file
        self.assertTrue(sessions_file.exists())
        self.assertEqual(sessions_file.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(token, sessions_file.read_text(encoding="utf-8"))

        restarted = owner.Account(self.path)
        restarted_access = owner.Access(restarted, 8770)
        self.assertEqual(restarted_access.role(req), "owner")

        restarted_access.logout(req)
        self.assertFalse(sessions_file.exists())
        after_logout = owner.Access(owner.Account(self.path), 8770)
        self.assertEqual(after_logout.role(req), "spectator")

        token2, lifetime2 = restarted.issue(self.access.cookie)
        req.headers["Cookie"] = self.access.header(token2, lifetime2).split(";")[0]
        self.assertTrue(sessions_file.exists())
        restarted.update("站长", secrets.token_urlsafe())
        self.assertFalse(sessions_file.exists())
        after_reset = owner.Access(owner.Account(self.path), 8770)
        self.assertEqual(after_reset.role(req), "spectator")

    def test_credentials_at_rest(self):
        initial = self.account.initial_file
        self.assertEqual(initial.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.account.initial, owner.Account(self.path).initial)
        initial.chmod(0o644)
        with self.assertRaises(ValueError):
            owner.Account(self.path)
        initial.chmod(0o600)
        password = secrets.token_urlsafe()
        self.account.update("站长", password)
        self.assertFalse(initial.exists())
        record = self.account.path
        self.assertEqual(record.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(password, record.read_text())
        self.assertTrue(owner.Account(self.path).verify("站长", password))
        record.chmod(0o644)
        with self.assertRaises(ValueError):
            owner.Account(self.path)

    def test_failed_save_keeps_old_credentials(self):
        with patch("aiarena.identity.owner.os.replace", side_effect=OSError()), self.assertRaises(OSError):
            self.account.update("other", secrets.token_urlsafe())
        self.assertTrue(self.account.verify(**self.auth))
        self.assertEqual(list(self.path.parent.iterdir()), [self.account.initial_file])


class ViewerHTTP(unittest.TestCase):
    def start(self, public="", *, tunnel=False, catalog=False):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
            if tunnel:
                with socket.socket() as edge:
                    edge.bind(("127.0.0.1", 0))
                    self.edge_port = edge.getsockname()[1]
        self.host = (public if not tunnel else "") or f"127.0.0.1:{self.port}"
        self.origin = ("https://" if public and not tunnel else "http://") + self.host
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folder = Path(tmp.name)
        movie = folder / "sample.mp4"
        movie.write_bytes(b"1234567890")
        self.second_movie = folder / "second.mp4"
        key = folder / "key"
        self.edge_file = folder / "edge"
        env = {
            **os.environ,
            "ORBIT_PORT": str(self.port),
            "ORBIT_DB": str(folder / "test.sqlite"),
            "ORBIT_TETRIS_DB": str(folder / "tetris.db"),
            "ORBIT_TANK_DB": str(folder / "tank.db"),
            "ORBIT_MAFIA_DB": str(folder / "mafia.db"),
            "ORBIT_PROFILES": str(folder / "empty"),
            "ORBIT_PUBLIC_HOST": public,
            "ORBIT_EDGE_PORT": str(self.edge_port) if tunnel else "",
            "ORBIT_EDGE_FILE": str(self.edge_file),
            "ORBIT_OWNER_FILE": str(key),
            "ORBIT_HIGHLIGHT": str(movie),
            "ORBIT_HIGHLIGHT_2": str(self.second_movie),
        }
        if catalog:
            env.update(ORBIT_HIGHLIGHT="", ORBIT_HIGHLIGHT_2="", ORBIT_HIGHLIGHTS_DIR=str(folder))
            with patch.object(gallery, "LOCAL", False):
                film = gallery.published_films()[0]
                for field in ("src", "cover"):
                    (folder / film[field]).write_bytes(b"1234567890")
        proc = subprocess.Popen(
            [sys.executable, "server.py"], env=env, stdout=subprocess.DEVNULL
        )
        self.addCleanup(proc.wait, 5)
        self.addCleanup(proc.terminate)
        for _ in range(80):
            try:
                code, _, body = self.request("/api/hub/summary")
                self.assertEqual(code, 200)
                if json.loads(body).get("starting"):
                    time.sleep(0.05)
                    continue
                self.key = key.with_suffix(".initial").read_text().strip()
                self.auth = {"username": "arena", "password": self.key}
                self.credentials = {
                    "username": "新站长",
                    "password": secrets.token_urlsafe(),
                }
                return
            except OSError:
                time.sleep(0.05)
        self.fail("server startup")

    def request(self, url, body=None, *, cookie="", headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(
                "GET" if body is None else "POST",
                url,
                None if body is None else json.dumps(body),
                {
                    "Host": self.host,
                    "Origin": self.origin,
                    "Content-Type": "application/json",
                    "Cookie": cookie,
                    **(headers or {}),
                },
            )
            res = conn.getresponse()
            return res.status, res.headers, res.read()
        finally:
            conn.close()

    def test_lobby_totals_can_skip_transcripts_in_each_call_schema(self):
        self.start("arena.example")
        for name in ("test.sqlite", "tetris.db", "mafia.db", "tank.db"):
            with self.subTest(name=name):
                db = sqlite3.connect(self.edge_file.parent / name)
                self.addCleanup(db.close)
                cols = ("input", "output") if name == "test.sqlite" else ("input_tokens", "output_tokens")
                queries = []
                db.set_trace_callback(queries.append)
                sqlite_token_totals(db, *cols)
                plan = db.execute("EXPLAIN QUERY PLAN " + queries[0]).fetchall()
                self.assertTrue(any("COVERING INDEX calls_model_tokens" in row[3] for row in plan), plan)

    def test_disabled_starorbit_has_no_pages_or_control_fallback(self):
        with patch.dict(os.environ, {"ORBIT_DISABLED_GAMES": "starorbit"}):
            self.start("arena.example")
        for path in ("/api/status", "/api/games/starorbit/status", "/games/starorbit", "/index.html"):
            self.assertEqual(self.request(path)[0], 404)
        for path in ("/api/control", "/api/games/starorbit/control"):
            self.assertEqual(self.request(path, {"action": "pause"})[0], 404)
        for path in ("/", "/en/", "/history", "/games/junqi", "/api/games/mafia/status"):
            self.assertEqual(self.request(path)[0], 200)
        data = json.loads(self.request("/api/hub/summary")[2])
        self.assertNotIn("starorbit", data["live"])
        self.assertEqual({game["id"] for game in data["ranked"]}, {"junqi", "mafia", "tank", "tetris", "moto"})
        cookie = self.provision()
        owner = json.loads(self.request("/api/hub/summary", cookie=cookie)[2])
        self.assertIn("bubble", owner["live"])
        self.assertEqual(owner["ranked"], data["ranked"])
        for session in ("", cookie):
            board = json.loads(self.request("/api/hub/leaderboard", cookie=session)[2])
            self.assertEqual(board["ranked"], data["ranked"])

    def test_legacy_art_and_scene_urls(self):
        self.start("arena.example")
        for old, new in (
            ("/app.js", "/games/starorbit/app.js"),
            ("/planets/sky.webp", "/games/starorbit/planets/sky.webp"),
            ("/games/tetris/actors/cast.json", "/shared/actors/cast.json"),
            ("/games/tetris/faces/openai.webp", "/shared/actors/faces/openai.webp"),
            ("/games/tetris/openai.webp", "/shared/actors/poses/openai.webp"),
        ):
            with self.subTest(old=old):
                code, headers, data = self.request(old)
                self.assertEqual(code, 200)
                self.assertEqual(self.request(new)[2], data)

    def test_only_public_assets_opt_into_shared_cache(self):
        self.start("arena.example")
        for path, seconds in (
            ("/hub.js", 30),
            ("/shared/arena.css", 30),
            ("/shared/actors/cast.json", 30),
            ("/shared/actors/actor.frag", 30),
            ("/shared/actors/faces/openai.webp", 3600),
        ):
            with self.subTest(path=path):
                code, headers, body = self.request(path)
                self.assertEqual(code, 200)
                self.assertTrue(body)
                self.assertEqual(headers["X-Arena-Asset"], "1")
                self.assertIn(f"max-age={seconds}", headers["Cache-Control"])
                tag = headers["ETag"]
                code, old, data = self.request(path, headers={"If-None-Match": '"other", ' + tag})
                self.assertEqual((code, data, old["ETag"]), (304, b"", tag))
                self.assertEqual(self.request(path, headers={"If-None-Match": '"old"'})[0], 200)
        for path in ("/", "/history", "/api/hub/summary", "/api/avatars/test.png",
                     "/games/strike/game.js", "/games/strike/index.html", "/unknown.webp"):
            code, headers, _ = self.request(path, headers={"If-None-Match": "*"})
            self.assertNotEqual(code, 304, path)
            self.assertNotIn("X-Arena-Asset", headers, path)

    def test_replay_ranges_match_single_frames_and_recheck_publication(self):
        self.start("arena.example")
        db = sqlite3.connect(self.edge_file.parent / "tetris.db")
        self.addCleanup(db.close)
        with db:
            mid = db.execute(
                """INSERT INTO matches(seed,config,latest,result,created)
                   VALUES(11,'{"models":{"A":"local"}}',8,'done',12)"""
            ).lastrowid
            db.executemany("INSERT INTO frames VALUES(?,?,?,'[]')",
                           [(mid, n, json.dumps({"turn": n, "board": "." * 260})) for n in range(1, 9)])
            db.execute("""INSERT INTO calls(match_id,turn,seat,model,thought,response,failed,created)
                          VALUES(?,3,'A','local','private thought','private reply','private error',12)""", (mid,))
        base = "/api/games/tetris/"
        batch = f"{base}frames?id={mid}&turn=1&count=8"
        for suffix in ("&rail=1", ""):
            path = batch + suffix
            code, headers, body = self.request(path, headers={"Accept-Encoding": "gzip"})
            self.assertEqual(code, 200)
            self.assertEqual(headers["Cache-Control"], "private, no-cache")
            self.assertNotIn("X-Arena-Asset", headers)
            frames = json.loads(gzip.decompress(body))
            self.assertEqual(frames, [json.loads(self.request(f"{base}frame?id={mid}&turn={n}{suffix}")[2])
                                      for n in range(1, 9)])
            self.assertEqual("activity" in frames[2], bool(suffix))
            self.assertNotIn("private", str(frames))
            conditional = {"If-None-Match": headers["ETag"]}
            self.assertEqual(self.request(path, headers=conditional)[0], 304)
        for query in ("turn=1", "turn=-1&count=2", "turn=1&count=1", "turn=1&count=9",
                      "turn=8&count=2", "turn=3&count=x"):
            self.assertEqual(self.request(f"{base}frames?id={mid}&{query}")[0], 404)
        for game in ("junqi", "mafia"):
            self.assertEqual(self.request(f"/api/games/{game}/frames?id=-1&turn=1&count=2&review=1")[0], 404)
        with db:
            db.execute("UPDATE frames SET state='{}' WHERE match_id=? AND turn=1", (mid,))
        code, _, body = self.request(batch, headers=conditional)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)[0]["state"], {})
        for result, demo in [("", False), ("null", False), ("done", True)]:
            with db:
                db.execute("UPDATE matches SET result=?,config=? WHERE id=?",
                           (result, json.dumps({"demo": demo}), mid))
            self.assertEqual(self.request(batch, headers=conditional)[0], 404)

    def test_public_calls_skip_private_text_and_unpublished_turns(self):
        self.start()
        db = sqlite3.connect(self.edge_file.parent / "mafia.db")
        self.addCleanup(db.close)
        mid, turn = db.execute("SELECT id,latest FROM matches LIMIT 1").fetchone()
        with db:
            db.executemany(
                "INSERT INTO calls(match_id,turn,seat,model,thought,response,failed,created,input_tokens)"
                " VALUES(?,?,'A','secret-route|org/demo-model','private thought',?,?,42,13)",
                [(mid, turn, json.dumps({"phase": "whisper", "speech": "private response"}), ""),
                 (mid, turn, "", "private error，自动重试"), (mid, turn + 1, "", "")],
            )
        path = f"/api/games/mafia/calls?id={mid}"
        code, _, data = self.request(path)
        self.assertEqual(code, 200)
        rows = json.loads(data)["rows"]
        self.assertEqual(len(rows), 2)
        self.assertEqual([row["retried"] for row in rows], [False, True])
        self.assertEqual(rows[1]["failed"], "推理失败")
        self.assertEqual(rows[1]["input_tokens"], 13)
        self.assertNotIn(b"private", data)
        self.assertNotIn(b"whisper", data)
        self.assertNotIn(b"secret-route", data)
        self.assertEqual(rows[0]["model"], "demo-model")
        self.assertNotIn("billing", rows[0])
        self.assertFalse(any("phase" in row or "response" in row for row in rows))
        after = json.loads(self.request(path + "&after=" + str(rows[0]["seq"]))[2])
        self.assertEqual(after["rows"], rows[1:])
        owner = json.loads(self.request(path, cookie=self.provision())[2])
        self.assertEqual(owner["rows"][0]["thought"], "private thought")
        self.assertEqual(owner["rows"][0]["model"], "secret-route|org/demo-model")
        self.assertEqual(json.loads(owner["rows"][0]["response"])["phase"], "whisper")

    def test_only_owner_can_read_or_change_character_settings(self):
        self.start()
        path = "/api/providers"
        read = {"action": "characters"}
        preset = json.loads(Path("public/shared/model-names.json").read_text())["characters"]["openai"]
        write = {"action": "set-character", "actor": "openai",
                 "profile": {"personality": "慢热，惜字", "setting": "开旧书店"},
                 "before": {"personality": preset["personality"], "setting": preset.get("setting", "")}}
        for body in (read, write):
            self.assertEqual(self.request(path, body)[0], 403)
        cookie = self.provision()
        self.assertEqual(self.request(path, write, cookie=cookie)[0], 200)
        self.assertEqual(json.loads(self.request(path, read, cookie=cookie)[2])["overrides"], {"openai": write["profile"]})
        self.assertEqual(self.request(path, write, cookie=cookie)[0], 400)

    def test_public_history_api(self):
        self.start("arena.example")
        code, headers, body = self.request("/api/hub/history")
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        rows = json.loads(body)["matches"]
        self.assertIsInstance(rows, list)
        for row in rows:
            self.assertIsInstance(row["finished"], bool)
            self.assertNotIn("config", row)
            self.assertNotIn("private|", json.dumps(row))

    def test_history_batch_is_public_and_filterable(self):
        self.start("arena.example")
        path = "/api/hub/history?details=1"
        code, headers, body = self.request(path)
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        games = json.loads(body)["games"]
        self.assertEqual(set(games), {"junqi", "mafia", "tank", "tetris", "moto"})
        self.assertEqual(self.request(path + "&game=tycoon")[0], 404)
        for game, status in games.items():
            self.assertEqual(set(status), {"id", "running", "busy", "matches"})
            expected = json.loads(self.request("/api/games/" + game + "/status")[2])
            self.assertEqual([r["id"] for r in status["matches"]], [r["id"] for r in expected["matches"]])
            for row in status["matches"]:
                self.assertGreater(row["id"], 0)
                self.assertNotIn("roomSeats", row)
                self.assertNotIn("state", row)
                self.assertNotIn("ticket", row)
        one = json.loads(self.request(path + "&game=junqi")[2])
        self.assertEqual(one["games"], {"junqi": games["junqi"]})
        self.assertTrue(all(r["game"] == "junqi" for r in one["matches"]))
        self.assertEqual(self.request(path + "&game=unknown")[0], 404)
        code, headers, raw = self.request(path + "&match=junqi-1&match=mafia-2")
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(set(json.loads(raw)["games"]), {"junqi", "mafia"})
        for query in ("&match=", "&match=junqi--1", "&match=unknown-2", "&game=junqi&match=mafia-1",
                      "&match=junqi-1" * 16):
            self.assertEqual(self.request(path + query)[0], 400)

    def test_code_compression_and_summary_timing(self):
        self.start("arena.example")
        for path in ("/hub.js", "/shared/arena.css", "/three.core.min.js", pages.EN_URL, "/shared/en.json"):
            _, _, raw = self.request(path)
            code, headers, data = self.request(path, headers={"Accept-Encoding": "gzip"})
            self.assertEqual(code, 200)
            self.assertEqual(headers["Vary"], "Accept-Encoding")
            self.assertEqual(headers["Content-Encoding"], "gzip")
            self.assertEqual(gzip.decompress(data), raw)
            if path.startswith("/shared/en.json"):
                self.assertEqual(raw, pages.EN_BYTES)
                self.assertLess(len(data), len(raw) // 2)
                self.assertEqual("immutable" in headers["Cache-Control"], path == pages.EN_URL)
            code, _, data = self.request(path, headers={
                "Accept-Encoding": "gzip", "If-None-Match": headers["ETag"],
            })
            self.assertEqual((code, data), (304, b""))
        for _ in range(2):
            code, headers, body = self.request("/api/hub/summary")
            self.assertEqual(code, 200)
            self.assertIn("locks;dur=", headers["Server-Timing"])
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertFalse(json.loads(body)["account"])

        code, headers, compressed = self.request("/api/hub/summary", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(gzip.decompress(compressed), body)
        self.assertEqual(json.loads(self.request("/api/hub/leaderboard")[2])["leaderboard"],
                         json.loads(body)["leaderboard"])

    def test_starorbit_legacy_routes_share_visibility_and_control(self):
        self.start("arena.example")
        owner = self.provision()
        for cookie in ("", "__Host-arena=expired", owner):
            for path in ("status", "frame?id=1&turn=0", "timeline?id=1", "calls?id=1",
                         "calls?usage=1&id=1", "frame?id=oops", "counterplay?id=1", "control"):
                body = {"action": "pause", "id": 1} if path == "control" else None
                with self.subTest(path=path, owner=cookie == owner):
                    old, new = [self.request(prefix + path, body, cookie=cookie)
                                for prefix in ("/api/", "/api/games/starorbit/")]
                    self.assertEqual((old[0], old[2]), (new[0], new[2]))
                    expected = 404 if path == "frame?id=oops" else 400 if path.startswith("counterplay") else 200
                    if cookie != owner:
                        expected = 403
                    self.assertEqual(old[0], expected)

    def test_anonymous_status_compression(self):
        self.start("arena.example")
        for path in ("/api/games/mafia/status", "/api/games/junqi/status"):
            raw = self.request(path)[2]
            for _ in range(2):
                code, headers, data = self.request(path, headers={"Accept-Encoding": "gzip"})
                self.assertEqual(code, 200)
                self.assertEqual(headers["Cache-Control"], "no-store")
                self.assertEqual(headers["Vary"], "Accept-Encoding")
                self.assertEqual(gzip.decompress(data) if headers.get("Content-Encoding") else data, raw)
        cookie = self.provision()
        _, headers, data = self.request("/api/status", headers={"Accept-Encoding": "gzip"}, cookie=cookie)
        self.assertNotIn("Content-Encoding", headers)
        self.assertFalse(json.loads(data)["spectator"])
        self.assertEqual(self.request("/api/status")[0], 403)

    def test_guest_navigation_and_history_fragment(self):
        self.start("arena.example")
        for path in ("/history", "/en/history", "/rooms"):
            _, headers, html = self.request(path)
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertIn(b'id="guest-navigation"', html)
            self.assertNotIn(b'href="/api/hub/summary"', html)
        route = "/history?game=tetris&q=gpt"
        _, headers, fragment = self.request(route, headers={"X-Arena-Fragment": "results"})
        self.assertIn(b'id="results"', fragment)
        self.assertNotIn(b"<head", fragment)
        self.assertIn(fragment, self.request(route)[2])
        self.assertIn("no-store", headers["Cache-Control"])
        cookie = self.provision()
        self.assertNotIn(b'id="guest-navigation"', self.request("/rooms", cookie=cookie)[2])
        self.assertIsNotNone(json.loads(self.request("/api/hub/summary", cookie=cookie)[2])["account"])
        self.assertIsNone(json.loads(self.request("/api/hub/summary")[2])["account"])

    def test_room_index_preload_is_read_only_and_private(self):
        self.start("arena.example")
        cookie = self.provision()
        api = "/api/rooms/index"
        code, _, raw = self.request("/api/rooms", {"action": "create", "game": "mafia", "size": 8,
                                                  "name": "Host"}, cookie=cookie)
        self.assertEqual(code, 200)
        rid = json.loads(raw)["id"]
        _, headers, body = self.request("/rooms", cookie=cookie, headers={"Accept-Encoding": "gzip"})
        self.assertEqual(headers["Cache-Control"], "private, no-cache, must-revalidate")
        self.assertNotIn("X-Accel-Expires", headers)
        html = gzip.decompress(body)
        self.assertIn(api.encode(), html)
        self.assertNotIn(self.credentials["username"].encode(), html)
        self.assertNotIn(cookie.encode(), html)
        self.assertNotIn(rid.encode(), html)
        self.assertNotIn(api.encode(), self.request("/rooms")[2])
        _, headers, invitation = self.request("/rooms?id=" + rid, cookie=cookie)
        self.assertEqual(headers["Cache-Control"], "private, no-store")
        self.assertNotIn(api.encode(), invitation)
        self.assertEqual(self.request("/history", cookie=cookie)[1]["Cache-Control"], "private, no-store")
        self.assertIn(api.encode(), self.request("/rooms", cookie="__Host-arena_room_test=1")[2])
        code, headers, raw = self.request(api + "?action=close&id=" + rid, cookie=cookie)
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("X-Accel-Expires", headers)
        self.assertEqual([row["id"] for row in json.loads(raw)["rooms"]], [rid])
        self.assertEqual(json.loads(raw), json.loads(self.request("/api/rooms", {"action": "index"}, cookie=cookie)[2]))
        self.assertEqual(json.loads(self.request(api)[2])["rooms"], [])
        self.assertEqual(self.request(api, cookie=cookie, headers={"Origin": "https://other.example"})[0], 403)

    def test_room_index_compression_preserves_private_views(self):
        self.start("arena.example")
        cookie = self.provision()
        for game, size in (("mafia", 8), ("junqi", 4), ("tycoon", 4)):
            status, _, _ = self.request("/api/rooms", {"action": "create", "game": game, "size": size,
                                                       "name": "Host"}, cookie=cookie)
            self.assertEqual(status, 200)
        raw = self.request("/api/rooms/index", cookie=cookie)[2]
        self.assertEqual(len(json.loads(raw)["rooms"]), 3)
        for path, body in (("/api/rooms/index", None), ("/api/rooms", {"action": "index"})):
            status, headers, data = self.request(path, body, cookie=cookie, headers={"Accept-Encoding": "gzip"})
            self.assertEqual(status, 200)
            self.assertEqual(headers["Content-Encoding"], "gzip")
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertNotIn("X-Accel-Expires", headers)
            self.assertLess(len(data), len(raw))
            self.assertEqual(gzip.decompress(data), raw)
        self.assertFalse(json.loads(self.request("/api/rooms/index")[2])["rooms"])

    def test_list_restores_share_one_private_viewer(self):
        self.start("arena.example")
        cookie = self.provision()
        _, _, raw = self.request("/api/rooms", {"action": "create", "game": "mafia", "size": 8,
                                                "name": "Host"}, cookie=cookie)
        rid = json.loads(raw)["id"]
        path = "/api/rooms/index?navigation=1"
        for prefix in ("", "/en", "/zh-hant"):
            html = self.request(prefix + "/rooms", cookie=cookie)[2]
            self.assertIn(path.encode(), html)
            self.assertNotIn(b"/api/hub/navigation", html)
            self.assertNotIn(rid.encode(), html)
            self.assertNotIn(path.encode(), self.request(prefix + "/rooms")[2])
        self.assertEqual(self.request(path, cookie=cookie, headers={"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertNotIn("navigation", json.loads(self.request("/api/rooms/index", cookie=cookie)[2]))
        for token in (cookie, "", "__Host-arena=expired", "__Host-arena_room_test=1"):
            expected = json.loads(self.request("/api/hub/navigation", cookie=token)[2])
            _, headers, raw = self.request(path, cookie=token)
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertNotIn("X-Accel-Expires", headers)
            data = json.loads(raw)
            self.assertEqual(data.pop("navigation"), expected)
            self.assertEqual(data, json.loads(self.request("/api/rooms/index", cookie=token)[2]))
            self.assertEqual([r["id"] for r in data["rooms"]], [rid] if token == cookie else [])
            for route in ("/history?game=tetris&q=gpt", "/zh-hant/history"):
                _, headers, raw = self.request(route, cookie=token, headers={"X-Arena-Fragment": "restore"})
                self.assertEqual(headers["Cache-Control"], "private, no-store")
                self.assertNotIn("X-Accel-Expires", headers)
                restored = json.loads(raw)
                self.assertEqual(restored["navigation"], expected)
                self.assertEqual(restored["private"], bool(token))
                fragment = self.request(route, cookie=token, headers={"X-Arena-Fragment": "results"})[2]
                self.assertEqual(restored["results"].encode(), fragment)

    def test_retired_games_are_absent_for_guests_and_owner(self):
        self.start("arena.example")
        owner = self.provision()
        for cookie in ("", owner):
            for api in ("summary", "navigation"):
                data = json.loads(self.request("/api/hub/" + api, cookie=cookie)[2])
                ids = {g["id"] for g in data["catalog"]} | set(data["roomGames"])
                self.assertTrue(ids.isdisjoint({"tiandao", "sanguo"}))
            for game in ("sanguo", "tiandao"):
                for path in (f"/games/{game}", f"/en/games/{game}/index.html", f"/zh-hant/games/{game}",
                             f"/games/{game}/game.js", f"/api/games/{game}/status", f"/game-previews/{game}.webp"):
                    self.assertEqual(self.request(path, cookie=cookie)[0], 404, path)
                self.assertEqual(self.request("/api/rooms", {"action": "enter", "game": game}, cookie=cookie)[0], 400)
        self.assertEqual(self.request("/api/games/tiandao/demo?seed=1", cookie=owner)[0], 404)
        self.assertEqual(self.request("/api/games/sanguo/rules", cookie=owner)[0], 404)
        self.assertEqual(self.request("/api/games/sanguo/practice", {}, cookie=owner)[0], 403)

    def test_nighttrain_preview_is_owner_only(self):
        self.start("arena.example")
        owner = self.provision()
        for cookie in ("", "__Host-arena=expired", owner):
            data = json.loads(self.request("/api/hub/summary", cookie=cookie)[2])
            card, = [g for g in data["catalog"] if g["id"] == "nighttrain"]
            self.assertNotIn("nighttrain", data["roomGames"])
            expected = ("live", "/games/nighttrain") if cookie == owner else ("soon", "")
            self.assertEqual((card["status"], card["route"]), expected)
            for path in ("/games/nighttrain", "/en/games/nighttrain/index.html",
                         "/zh-hant/games/nighttrain", "/games/nighttrain/main.js", "/games/nighttrain/duel.js"):
                code, headers, _ = self.request(path, cookie=cookie)
                self.assertEqual(code, 200 if cookie == owner else 303, path)
                if cookie != owner:
                    self.assertTrue(headers["Location"].endswith("/#all-games"))
                    self.assertEqual(headers["Cache-Control"], "no-store")

    def test_unreleased_game_routes_and_catalog(self):
        self.start("arena.example")
        owner = self.provision()
        for cookie in ("", "__Host-arena=expired", "__Host-arena_room_old=test"):
            for api in ("summary", "navigation"):
                data = json.loads(self.request("/api/hub/" + api, cookie=cookie)[2])
                self.assertEqual(set(data["roomGames"]), {"junqi", "mafia"})
                self.assertEqual({g["id"] for g in data["catalog"] if g["route"]}, {"junqi", "mafia", "tank", "tetris", "moto"})
                for g in data["catalog"]:
                    self.assertEqual(g["status"], "live" if g["route"] else "soon")
            for path in ("/games/tank", "/en/games/tetris/index.html",
                         "/api/games/tank/status", "/api/games/tetris/status"):
                self.assertEqual(self.request(path, cookie=cookie)[0], 200, path)
            for path in ("/games/tycoon", "/en/games/bubble/index.html", "/index.html", "/games/strike",
                         "/games/hideseek", "/en/games/island/index.html", "/games/wallstreet",
                         "/games/wilds", "/games/life", "/en/games/life/index.html", "/games/life/game.js",
                         "/games/life/tide-6.rig", "/games/life/iris-23.rig"):
                code, headers, _ = self.request(path, cookie=cookie)
                self.assertEqual(code, 303)
                self.assertTrue(headers["Location"].endswith("/#all-games"))
                self.assertEqual(headers["Cache-Control"], "no-store")
                self.assertEqual(self.request(path, cookie=owner)[0], 200)
            self.assertEqual(self.request("/api/games/tycoon/status", cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/games/wilds/plan", {}, cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/games/life/plan", {}, cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/games/mystery/practice", {}, cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/games/wallstreet/practice", {}, cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/games/tycoon/practice", cookie=cookie)[0], 403)
            self.assertEqual(self.request("/api/rooms", {"action": "enter", "game": "tycoon"}, cookie=cookie)[0], 403)
        data = json.loads(self.request("/api/hub/summary", cookie=owner)[2])
        self.assertTrue(any(g["id"] == "tycoon" and g["route"] for g in data["catalog"]))
        self.assertIn("wallstreet", data["roomGames"])
        for game in ("hideseek", "island", "wallstreet"):
            self.assertTrue(any(g["id"] == game and g["route"] == f"/games/{game}" for g in data["catalog"]))
            for op in ("rules", "status"):
                path = f"/api/games/{game}/{op}"
                self.assertEqual(self.request(path)[0], 403)
                self.assertEqual(self.request(path, cookie=owner)[0], 200)
        self.assertTrue(any(g["id"] == "life" and g["route"] == "/games/life" for g in data["catalog"]))
        self.assertEqual(self.request("/api/games/life/plan", {}, cookie=owner)[0], 400)
        self.assertEqual(self.request("/api/games/tycoon/status", cookie=owner)[0], 200)

    def test_guest_home_is_public_and_respects_sessions(self):
        self.start("arena.example")

        def home(path="/", **kwargs):
            code, headers, raw = self.request(path, **kwargs)
            self.assertEqual(code, 200)
            self.assertNotIn("X-Arena-Asset", headers)
            html = raw.decode()
            data = json.loads(html.split('id="arena-public">')[1].split("</script>")[0])
            self.assertTrue({"account", "models", "profiles", "joinedRooms"}.isdisjoint(data))
            self.assertEqual('href="/api/hub/summary"' in html, not data.get("guest"))
            return data

        guest = home()
        self.assertTrue(guest["guest"])
        self.assertEqual(home("/en/", cookie="unrelated=1"), guest)
        api = json.loads(self.request("/api/hub/summary")[2])
        for key in ("recent", "live", "can_login", "roomGames", "mailReady"):
            self.assertEqual(guest[key], api[key])
        self.assertNotIn("guest", home(headers={"Sec-Fetch-Site": "cross-site"}))
        for cookie in ("__Host-arena_room_test=1", "__Host-arena=expired", self.provision()):
            with self.subTest(cookie_type=cookie.split("=")[0]):
                self.assertNotIn("guest", home(cookie=cookie))
        self.assertEqual(home(), guest)

    def test_navigation_and_overview_skip_lobby_payloads(self):
        self.start("arena.example")
        self.assertEqual(self.request("/api/hub/overview")[0], 403)
        cookie = self.provision()
        self.assertIn(b'href="/api/hub/navigation"', self.request("/history", cookie=cookie)[2])
        full = json.loads(self.request("/api/hub/summary", cookie=cookie)[2])
        for section in ("navigation", "overview"):
            code, headers, raw = self.request("/api/hub/" + section, cookie=cookie)
            self.assertEqual(code, 200)
            self.assertEqual(headers["Cache-Control"], "no-store")
            data = json.loads(raw)
            self.assertFalse(set(data).intersection(("recent", "leaderboard", "films", "joinedRooms")))
            if section == "navigation":
                self.assertEqual(data["account"], full["account"])
                self.assertNotIn("live", data)
                self.assertNotIn("daily", data)
            else:
                self.assertEqual(len(data["daily"]["trend"]), 7)
                self.assertEqual(data["daily"]["calls"], 0)
                self.assertEqual(data["live"]["mafia"], full["live"]["mafia"])
                self.assertNotIn("profiles", data)
        self.assertIsNone(json.loads(self.request("/api/hub/navigation")[2])["account"])

    def test_live_feed_only_exposes_guest_status(self):
        self.start("arena.example")
        accept = {"Accept": "text/event-stream", "Accept-Encoding": "gzip"}
        for game in ("starorbit", "bubble"):
            self.assertEqual(self.request("/api/live?game=" + game, headers=accept)[0], 403)
        for game in ("mafia", "junqi", "tank", "tetris"):
            url = "/api/live?game=" + game
            status = "/api/games/" + game + "/status"
            code, headers, data = self.request(url, headers=accept)
            self.assertEqual(code, 200)
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertEqual(headers["X-Accel-Buffering"], "no")
            # Paused games publish the final snapshot and release the handler.
            message = gzip.decompress(data)
            self.assertTrue(message.startswith(b"event: done\ndata: "))
            snapshot = json.loads(message.split(b"data: ", 1)[1])
            self.assertEqual(snapshot, json.loads(self.request(status)[2]))
            self.assertNotIn("liveFeed", snapshot)
            self.assertEqual(snapshot["profiles"], {})
            self.assertEqual(snapshot["streams"], {})
        self.assertEqual(self.request("/api/live?game=oops", headers=accept)[0], 404)
        self.assertEqual(self.request(url)[0], 406)
        self.assertEqual(self.request(url, headers={**accept, "Origin": "https://other.test"})[0], 403)
        self.assertEqual(self.request(url, headers=accept, cookie="__Host-arena_room_x=test")[0], 403)
        self.assertEqual(self.request(url, headers=accept, cookie=self.provision())[0], 403)

    def test_private_highlights(self):
        self.start("arena.example", catalog=True)
        policy = self.request("/")[1]["Content-Security-Policy"]
        directives = [rule.strip() for rule in policy.split(";")]
        self.assertIn("img-src 'self' data:", directives)
        self.assertIn("media-src 'self'", directives)
        summary = json.loads(self.request("/api/hub/summary")[2])
        self.assertNotIn("highlight", summary)
        self.assertNotIn("highlights", summary)
        films = summary["films"]
        self.assertTrue(films)
        self.assertEqual(len(films), len({film["id"] for film in films}))
        self.assertEqual(len(films), len({film["src"] for film in films}))
        self.assertEqual(self.request("/highlights/catalog.json")[0], 404)
        for name in ("src", "cover"):
            path = films[0][name]
            self.assertTrue(path.startswith("/"))
            if name == "cover":
                self.assertRegex(path, r"^/highlights/[a-z0-9-]+\.webp\?v=[a-f0-9]{20}$")
            else:
                self.assertNotIn("?", path)
            self.assertEqual(self.request(path)[0], 403)
            for ref in ("https://arena.example.invalid/", "http://arena.example/"):
                self.assertEqual(self.request(path, headers={"Referer": ref})[0], 403)
            headers = {"Referer": self.origin + "/en/"}
            cross = dict(headers, **{"Sec-Fetch-Site": "cross-site"})
            self.assertEqual(self.request(path, headers=cross)[0], 403)
            self.assertEqual(self.request(path, headers={**headers, "Origin": "https://other.test"})[0], 403)
            code, response, body = self.request(path, headers={**headers, "Range": "bytes=1-3"})
            self.assertEqual((code, body), (206, b"234"))
            self.assertEqual(response["Content-Range"], "bytes 1-3/10")
            self.assertEqual(response["Content-Type"], "video/mp4" if name == "src" else "image/webp")
            self.assertNotIn("Location", response)
        self.assertEqual(self.request("/media/other.mp4", headers=headers)[0], 404)

    def test_public_previews_and_sitemap(self):
        self.start("arena.example", catalog=True)
        slug = gallery.lobby_films()[0]["id"]
        for path, mime in (("/share/lobby.png", "image/png"),
                           ("/share/games/tank.webp", "image/webp"),
                           (f"/share/films/{slug}.webp", "image/webp"),
                           ("/sitemap.xml", "application/xml")):
            code, headers, data = self.request(path)
            self.assertEqual(code, 200, path)
            self.assertTrue(data)
            self.assertTrue(headers["Content-Type"].startswith(mime))
            self.assertEqual(self.request(path, headers={"If-None-Match": headers["ETag"]})[0], 304)
        for path in ("/share/games/strike.webp", "/share/games/../tank.webp",
                     f"/share/films/{slug}.mp4", "/share/films/missing.webp", "/share/README.md"):
            self.assertEqual(self.request(path)[0], 404)

    def provision(self):
        code, headers, data = self.request("/api/login", self.auth)
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(data)["setup"])
        temporary = headers["Set-Cookie"].split(";")[0]
        self.assertEqual(self.request("/api/hub/usage", cookie=temporary)[0], 403)
        self.assertEqual(
            self.request("/api/games/mafia/control", {"action": "pause"}, cookie=temporary)[0], 403
        )
        change = {
            "username": self.credentials["username"],
            "password": self.key,
            "new_password": self.credentials["password"],
        }
        code, headers, data = self.request("/api/account", change, cookie=temporary)
        self.assertEqual(code, 200)
        self.assertFalse(json.loads(data)["setup"])
        self.assertIsNone(
            json.loads(self.request("/api/hub/summary", cookie=temporary)[2])["account"]
        )
        return headers["Set-Cookie"].split(";")[0]

    def test_watch_and_guest_discussion(self):
        self.start("arena.example", catalog=True)
        films = json.loads(self.request("/api/hub/summary")[2])["films"]
        slug, other = films[0]["id"], films[1]["id"]
        self.assertEqual(self.request("/watch/" + slug + "?t=12")[0], 200)
        self.assertEqual(self.request("/en/watch/" + slug)[0], 200)
        self.assertEqual(self.request("/watch/not-published")[0], 404)
        endpoint = "/api/films/discussion"
        url = endpoint + "?id=" + slug
        self.assertEqual(self.request(endpoint + "?id=not-published")[0], 404)
        self.assertEqual(self.request(url + "&before=-1")[0], 400)
        code, headers, raw = self.request(url)
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("Secure", headers["Set-Cookie"])
        guest = headers["Set-Cookie"].split(";")[0]
        second = self.request(url)[1]["Set-Cookie"].split(";")[0]
        self.assertNotEqual(guest, second)
        self.assertTrue(json.loads(raw)["viewer"]["name"].startswith("游客 "))
        like = {"id": slug, "action": "like", "liked": True}
        self.assertEqual(self.request(endpoint, like)[0], 403)
        self.assertEqual(self.request(endpoint, like, cookie=guest, headers={"Origin":"https://other.test"})[0], 403)
        self.assertEqual(self.request(endpoint, dict(like, liked="false"), cookie=guest)[0], 400)
        for _ in range(2):
            data = json.loads(self.request(endpoint, like, cookie=guest)[2])
            self.assertTrue(data["liked"])
            self.assertEqual(data["likes"], 1)
        self.assertFalse(json.loads(self.request(url, cookie=second)[2])["liked"])
        self.assertEqual(json.loads(self.request(endpoint, like, cookie=second)[2])["likes"], 2)
        self.assertEqual(json.loads(self.request(endpoint, dict(like, liked=False), cookie=second)[2])["likes"], 1)
        post = dict(id=slug, action="comment", message="<b>测试</b>", name="站长", owner=True)
        for value in ("  ", "a"*301, None, "\ud800"):
            self.assertEqual(self.request(endpoint, dict(post, message=value), cookie=guest)[0], 400)
        data = json.loads(self.request(endpoint, post, cookie=guest)[2])
        item = data["comments"][0]
        self.assertTrue(item["removable"])
        self.assertFalse(item["owner"])
        self.assertNotIn("actor", item)
        self.assertEqual(item["name"], data["viewer"]["name"])
        _, headers, html = self.request("/watch/" + slug, cookie=guest)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn(b"<b>", html.split(b'id="initial-discussion">')[1].split(b"</script>")[0])
        initial = json.loads(html.split(b'id="initial-discussion">')[1].split(b"</script>")[0])
        self.assertEqual(initial, data)
        self.assertIn("HttpOnly", self.request("/watch/" + slug)[1]["Set-Cookie"])
        self.assertEqual(self.request(endpoint, post, cookie=guest)[0], 400)
        self.assertFalse(json.loads(self.request(url, cookie=second)[2])["comments"][0]["removable"])
        separate = json.loads(self.request(endpoint + "?id=" + other, cookie=guest)[2])
        self.assertEqual((separate["total"], separate["likes"]), (0, 0))
        delete = dict(id=slug, action="delete", comment=item["id"])
        self.assertEqual(self.request(endpoint, delete, cookie=second)[0], 403)
        self.assertEqual(self.request(endpoint, dict(delete, id=other), cookie=guest)[0], 403)
        self.assertEqual(json.loads(self.request(endpoint, delete, cookie=guest)[2])["total"], 0)
        for i in range(4):
            self.assertEqual(self.request(endpoint, dict(post, message=str(i)), cookie=guest)[0], 200)
        self.assertEqual(self.request(endpoint, post, cookie=guest)[0], 429)
        current = json.loads(self.request(url, cookie=guest)[2])["comments"]
        older = json.loads(self.request(url + "&before=" + str(current[1]["id"]), cookie=guest)[2])
        self.assertEqual(older["comments"], current[2:])
        owner_cookie = self.provision()
        self.assertNotIn(b'id="initial-discussion"', self.request("/watch/" + slug, cookie=owner_cookie)[2])
        self.assertEqual(self.request(endpoint, dict(delete, comment=current[0]["id"]), cookie=owner_cookie)[0], 200)
        admin_post = json.loads(self.request(endpoint, post, cookie=owner_cookie)[2])["comments"][0]
        self.assertTrue(admin_post["owner"])
        self.assertNotIn(self.credentials["username"], str(admin_post))

    def test_film_management_access(self):
        self.start(catalog=True)
        manage = "/api/films/manage"
        self.assertEqual(self.request(manage, {})[0], 403)
        cookie = self.provision()
        film = json.loads(self.request("/api/hub/summary")[2])["films"][0]
        play = {"id": film["id"], "opening": secrets.token_hex(16)}
        for _ in range(2):
            self.assertEqual(self.request("/api/films/play", play)[0], 200)
        status, _, raw = self.request(manage, {}, cookie=cookie)
        self.assertEqual(status, 200)
        entry = json.loads(raw)["films"][0]
        self.assertEqual(entry["plays"], 1)
        preview = "/api/films/covers/"
        self.assertEqual(self.request(preview + entry["cover"])[0], 403)
        code, headers, cover = self.request(preview + entry["cover"], cookie=cookie)
        self.assertEqual((code, cover), (200, b"1234567890"))
        self.assertEqual(headers["Content-Type"], "image/webp")
        self.assertEqual(headers["Cache-Control"], "private, no-store")
        for invalid in (entry["src"], "../catalog.json", "missing.webp", "plays.sqlite"):
            self.assertEqual(self.request(preview + invalid, cookie=cookie)[0], 404)

    def test_owner_usage_access(self):
        self.start()
        endpoint = "/api/hub/usage"
        self.assertEqual(self.request(endpoint)[0], 403)
        self.assertEqual(self.request(endpoint + "?cursor=tank:5")[0], 403)
        cookie = self.provision()
        status, headers, body = self.request(endpoint, cookie=cookie)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["X-Robots-Tag"], "noindex")
        self.assertNotIn("response", json.loads(body)["fields"])
        self.assertEqual(self.request(endpoint + "?cursor=unknown:1", cookie=cookie)[0], 400)
        self.assertEqual(self.request("/api/logout", {}, cookie=cookie)[0], 200)
        self.assertEqual(self.request(endpoint, cookie=cookie)[0], 403)

    def test_private_usage_snapshot_is_revalidated_after_login_and_meter_changes(self):
        self.start()
        endpoint = "/api/hub/usage?snapshot=1"
        self.assertEqual(self.request(endpoint)[0], 403)
        cookie = self.provision()
        self.assertEqual(self.request(endpoint + "&cursor=invalid", cookie=cookie)[0], 400)
        db = sqlite3.connect(self.edge_file.parent / "usage.sqlite3")
        self.addCleanup(db.close)
        lock = threading.Lock()
        for _ in range(20):
            usage_audit.record_extra(db, lock, "test", "foo|bar", {"input_tokens": 7}, 1, False)
        status, headers, data = self.request(endpoint, cookie=cookie, headers={"Accept-Encoding": "br, gzip"})
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("X-Arena-Asset", headers)
        plain = self.request(endpoint, cookie=cookie, headers={"Accept-Encoding": "gzip;q=0"})[2]
        self.assertEqual(gzip.decompress(data), plain)
        self.assertEqual(len(json.loads(plain)["rows"]), 20)
        conditional = {"If-None-Match": headers["ETag"]}
        status, headers, body = self.request(endpoint, cookie=cookie, headers=conditional)
        self.assertEqual((status, body), (304, b""))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("X-Arena-Asset", headers)
        with db:
            db.execute("UPDATE usage_extra SET input=9 WHERE seq=1")
        status, headers, body = self.request(endpoint, cookie=cookie, headers=conditional)
        self.assertEqual(status, 200)
        self.assertNotEqual(headers["ETag"], conditional["If-None-Match"])
        self.assertNotEqual(body, plain)
        self.request("/api/logout", {}, cookie=cookie)
        self.assertEqual(self.request(endpoint, cookie=cookie, headers=conditional)[0], 403)

    def test_change(self):
        self.start()
        self.assertIsNone(json.loads(self.request("/api/hub/summary")[2])["account"])
        self.assertEqual(self.request("/api/account", self.auth)[0], 403)
        self.assertEqual(self.request("/api/login", {"key": self.key})[0], 401)
        cookie = self.provision()
        self.assertEqual(self.request("/api/login", self.auth)[0], 401)
        name_only = {**self.credentials, "username": "另一个账号"}
        self.assertEqual(
            self.request(
                "/api/account",
                name_only,
                cookie=cookie,
                headers={"Origin": "https://other.test"},
            )[0],
            403,
        )
        self.assertEqual(
            self.request(
                "/api/account", {**name_only, "password": "wrong"}, cookie=cookie
            )[0],
            401,
        )
        for weak in ("short", "12345678901234567890", "aaaaaaaaaaaaaaaaaaaa"):
            self.assertEqual(
                self.request(
                    "/api/account", {**name_only, "new_password": weak}, cookie=cookie
                )[0],
                400,
            )
        code, h, _ = self.request("/api/account", name_only, cookie=cookie)
        self.assertEqual(code, 200)
        self.assertEqual(self.request("/api/account", name_only, cookie=cookie)[0], 403)
        self.assertEqual(self.request("/api/login", self.credentials)[0], 401)
        self.assertEqual(self.request("/api/login", name_only)[0], 200)
        cookie = h["Set-Cookie"].split(";")[0]
        new = secrets.token_urlsafe()
        self.assertEqual(
            self.request(
                "/api/account", {**name_only, "new_password": new}, cookie=cookie
            )[0],
            200,
        )
        self.assertEqual(self.request("/api/login", name_only)[0], 401)
        self.assertEqual(
            self.request("/api/login", {**name_only, "password": new})[0], 200
        )

    def test_controls(self):
        self.start()
        for route in [
            "control",
            "providers",
            "games/strike/plan",
            "games/tetris/control",
            "games/tank/control",
            "games/mafia/control",
            "games/bubble/control",
            "games/mystery/control",
        ]:
            self.assertEqual(self.request("/api/" + route, {"action": "new"})[0], 403)
        for route in [
            "status",
            "games/bubble/status",
            "games/mystery/status",
        ]:
            self.assertEqual(self.request("/api/" + route)[0], 403)
        for route in ("hub/summary", "games/mafia/status", "games/junqi/status",
                      "games/tetris/status", "games/tank/status"):
            data = json.loads(self.request("/api/" + route)[2])
            self.assertTrue(data["spectator"])
            self.assertFalse(data["profiles"])
        self.assertEqual(self.request("/games/strike/index.html")[0], 303)
        self.assertEqual(self.request("/api/login", {"key": "bad"})[0], 401)
        cookie = self.provision()
        url = "/api/games/tetris/control"
        self.assertEqual(self.request(url, {"action": "pause"}, cookie=cookie)[0], 200)
        self.assertEqual(
            self.request(
                url,
                {"action": "pause"},
                cookie=cookie,
                headers={"Origin": "https://other.test"},
            )[0],
            403,
        )
        self.assertEqual(self.request("/api/logout", {}, cookie=cookie)[0], 200)
        self.assertEqual(self.request(url, {"action": "pause"}, cookie=cookie)[0], 403)

    def test_edge_guest_cache_boundaries(self):
        self.start("arena.example", tunnel=True)
        self.assertNotIn("X-Accel-Expires", self.request("/")[1])
        self.port, self.host, self.origin = self.edge_port, "arena.example", "https://arena.example"
        edge = {"X-Arena-Edge": self.edge_file.read_text().strip()}
        for path, seconds in (("/", "5"), ("/en/history", "5"), ("/zh-hant/history", "5"),
                              ("/rooms", "60"), ("/zh-hant/rooms", "60"), ("/en/rooms", "60"),
                              ("/games/mafia", "60"), ("/api/games/junqi/map", "60")):
            with self.subTest(path=path):
                code, headers, _ = self.request(path, headers=edge)
                self.assertEqual(code, 200)
                self.assertEqual(headers["X-Accel-Expires"], seconds)
                self.assertNotIn("Set-Cookie", headers)
                self.assertEqual(headers["Cache-Control"], "no-cache")
                self.assertNotIn("X-Accel-Expires", self.request(path, headers=edge, cookie="other=1")[1])
        for h in ({"Cache-Control": "no-cache"}, {"Pragma": "no-cache"}, {"Authorization": "0"},
                  {"Sec-Fetch-Site": "cross-site"}, {"Save-Data": "on"}, {"Range": "bytes=0-1"},
                  {"X-Arena-Fragment": "results"}, {"Cookie": "__Host-arena_room_test=1"}):
            with self.subTest(header=next(iter(h))):
                for path in ("/history", "/rooms", "/zh-hant/rooms", "/games/mafia"):
                    self.assertNotIn("X-Accel-Expires", self.request(path, headers=edge | h)[1])
        for path in ("/?login=rooms", "/history?q=test", "/games/mafia?room=demo",
                     "/games/tetris?match=1&replay", "/api/hub/summary", "/api/hub/navigation",
                     "/api/games/tetris/status", "/api/hub/usage", "/games/strike"):
            self.assertNotIn("X-Accel-Expires", self.request(path, headers=edge)[1], path)
        _, response, _ = self.request("/api/login", self.auth, headers=edge)
        cookie = response["Set-Cookie"].split(";", 1)[0]
        for path in ("/", "/history", "/rooms", "/games/mafia"):
            self.assertNotIn("X-Accel-Expires", self.request(path, headers=edge, cookie=cookie)[1])

    def test_separate_tunnel(self):
        self.start("arena.example", tunnel=True)
        route = "/api/hub/summary"
        private = self.provision()
        local = self.port, self.host, self.origin
        self.assertFalse(
            json.loads(self.request(route, cookie=private)[2])["spectator"]
        )
        self.port = self.edge_port
        self.host, self.origin = "arena.example", "https://arena.example"
        self.assertEqual(self.request(route)[0], 403)
        self.assertEqual(self.request("/api/login", self.auth)[0], 403)
        headers = {"X-Arena-Edge": self.edge_file.read_text().strip()}
        self.assertEqual(
            self.request(route, headers={**headers, "Host": "wrong"})[0], 403
        )
        forged = "__Host-arena=" + private.split("=", 1)[1].split(";")[0]
        guest = json.loads(self.request(route, headers=headers, cookie=forged)[2])
        self.assertTrue(guest["spectator"] and guest["can_login"])
        code, response, _ = self.request(
            "/api/login", self.credentials, headers=headers
        )
        self.assertEqual(code, 200)
        cookie = response["Set-Cookie"].split(";")[0]
        self.assertEqual(self.request(route, cookie=cookie)[0], 403)
        self.assertFalse(
            json.loads(self.request(route, headers=headers, cookie=cookie)[2])[
                "spectator"
            ]
        )

        profile = "/api/member/owner-profile"
        pixels = base64.b64encode(bytes(160 * 160 * 4)).decode()
        upload = {"name": "夜航员", "avatar": "custom", "pixels": pixels}
        code, _, data = self.request(profile, upload, headers=headers)
        self.assertEqual((code, data), (403, b"{}"))
        code, _, data = self.request(profile, upload, headers=headers, cookie=cookie)
        self.assertEqual(code, 200)
        self.assertRegex(json.loads(data)["avatar"], r"^custom-[0-9a-f]{32}$")
        self.assertEqual(self.request("/api/member/profile", upload, headers=headers, cookie=cookie)[0], 400)

        self.assertEqual(
            self.request(
                "/api/account",
                {**self.credentials, "new_password": secrets.token_urlsafe()},
                cookie=cookie,
                headers=headers,
            )[0],
            200,
        )
        self.port, self.host, self.origin = local
        self.assertTrue(json.loads(self.request(route, cookie=private)[2])["spectator"])

    def test_published_episodes(self):
        self.start("arena.example")
        first, second = gallery.MOVIE_ROUTE, "/media/tetris-17-21.mp4"

        def sources():
            summary = json.loads(self.request("/api/hub/summary")[2])
            return [film["src"] for film in summary["films"]]

        self.assertEqual(sources(), [first])
        self.assertEqual(self.request(second)[0], 404)
        self.second_movie.write_bytes(b"abcdef")
        self.assertEqual(sources(), [second, first])
        code, headers, body = self.request(second, headers={"Range": "bytes=1-3"})
        self.assertEqual((code, headers["Content-Range"], body), (206, "bytes 1-3/6", b"bcd"))
        self.assertEqual(self.request("/media/second.mp4")[0], 404)
        self.second_movie.with_name("sample.mp4").unlink()
        self.assertEqual(sources(), [second])
        self.second_movie.unlink()
        self.assertEqual(sources(), [])

    def test_public_host_and_video(self):
        self.start("arena.example")
        self.assertEqual(
            self.request("/", headers={"Host": f"127.0.0.1:{self.port}"})[0], 403
        )
        self.assertEqual(
            self.request(
                "/api/login",
                self.auth,
                headers={"Origin": "http://arena.example"},
            )[0],
            403,
        )
        code, headers, _ = self.request("/api/login", self.auth)
        self.assertEqual(code, 200)
        for field in ["__Host-", "HttpOnly", "SameSite=Strict", "Secure"]:
            self.assertIn(field, headers["Set-Cookie"])
        for ranges, expected in [
            ("bytes=1-3", b"234"),
            ("bytes=7-", b"890"),
            ("bytes=-2", b"90"),
        ]:
            code, h, body = self.request(gallery.MOVIE_ROUTE, headers={"Range": ranges})
            self.assertEqual((code, body), (206, expected))
            self.assertEqual(h["Content-Length"], str(len(body)))
        self.assertEqual(
            self.request(gallery.MOVIE_ROUTE, headers={"Range": "bytes=10-"})[0], 416
        )
        self.assertEqual(self.request("/media/sample.mp4")[0], 404)
