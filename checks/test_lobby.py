"""Public listings must not wait for a simulation or expose uncommitted turns."""

import json
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.matches.live import Feed
from aiarena.matches.database import open_match_database
from aiarena.lobby.summaries import GameSummary, GuestSummaries, PublicArchive


class SpectatorBurst(unittest.TestCase):
    def test_only_overlapping_idle_reads_share_a_response(self):
        snapshot = {"running": False, "busy": False}
        read = Mock(return_value=snapshot)
        feed = Feed(read, .2)
        # First get holds the lock from 1.0 to 1.1. A second visitor already
        # arrived at 1.05, whereas the next visitor came after completion.
        with patch("aiarena.matches.live.time.monotonic", side_effect=[1., 1.1, 1.05, 1.12, 1.13]):
            first = feed.current(active=False)
            self.assertEqual(feed.current(active=False), first)
            read.assert_called_once()
            feed.current(active=False)
            self.assertEqual(read.call_count, 2)
        with patch("aiarena.matches.live.time.monotonic", return_value=2):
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
            CREATE TABLE calls(model, input_tokens, output_tokens, match_id);
            CREATE TABLE meta(key, value);
            INSERT INTO meta VALUES('active','7');
            INSERT INTO matches VALUES(7, 10, 3, 'won', 'A', '{"models":{"A":"local"},"decision_mode":"program"}');
            INSERT INTO calls VALUES('local', 8, 2, 7);
        """)
        self.guard = threading.Condition()
        self.reader = PublicArchive("tank", self.writer, self.guard)
        self.addCleanup(self.reader.db.close)

    def test_summary_checks_revision_once_and_keeps_only_public_fields(self):
        self.reader.CHECK_INTERVAL = 0
        with self.writer:
            self.writer.execute("UPDATE matches SET config=json_set(config, '$.private', 'hidden')")
        queries = []
        self.reader.db.set_trace_callback(queries.append)
        first = self.reader.summary()[0]
        self.assertEqual(sum("data_version" in q for q in queries), 1)
        self.assertNotIn("private", first[0][0]["config"])
        self.assertIs(self.reader.summary()[0], first)
        with self.writer:
            self.writer.execute("INSERT INTO calls VALUES('local', 3, NULL, 7)")
        self.assertEqual(self.reader.summary()[0][1], {"local": 13})

    def test_overall_standings_prioritize_win_rate_then_wins(self):
        from aiarena.lobby.leaderboard import leaderboard

        scores = [("a", 3, 6, 0), ("b", 1, 1, 0), ("c", 2, 2, 0)]
        rows = leaderboard({"tank": []}, cup_scores=scores)
        self.assertEqual([row["model_key"] for row in rows], ["c", "b", "a"])

    def test_strategy_previews_use_portraits_in_recent_matches(self):
        from aiarena.matches.history_store import recent_matches
        from aiarena.models.model_names import character

        model = "private|provider/gpt-6"
        with self.writer:
            self.writer.execute("UPDATE matches SET config=json_set(config, '$.models.A', ?)", (model,))
        for game in ("hideseek", "island"):
            reader = PublicArchive(game, self.writer, self.guard)
            self.addCleanup(reader.db.close)
            summary = reader.summary()[0]
            self.assertEqual(summary.matches[0]["config"]["models"]["A"], model)
            row, = recent_matches({game: summary.matches})
            self.assertEqual(row["players"], [character(model)])

    def test_moto_archive_is_named_and_unranked(self):
        from aiarena.lobby.leaderboard import leaderboard
        from aiarena.matches.history_store import public_matches, recent_matches

        with self.writer:
            self.writer.execute("""UPDATE matches SET config=json_set(config, '$.rounds', 3,
                '$.cup_name', '狂野格斗', '$.models.A', 'private|gpt-6', '$.archive_only', 1)""")
        reader = PublicArchive("moto", self.writer, self.guard)
        self.addCleanup(reader.db.close)
        games = {"moto": reader.summary()[0].matches}
        self.assertEqual(recent_matches(games)[0]["cupName"], "狂野格斗")
        self.assertEqual(public_matches("moto", self.writer)[0]["cupName"], "狂野格斗")
        self.assertEqual(leaderboard(games), [])

    def test_tank_standings_keep_only_finished_programs_without_hiding_history(self):
        from aiarena.lobby.leaderboard import leaderboard

        with self.writer:
            self.writer.executescript("""
                INSERT INTO matches VALUES
                  (1,1,2,'won','A','{"models":{"A":"local"}}'),
                  (2,2,5,'won','A','{"models":{"A":"local"},"decision_mode":"realtime"}'),
                  (3,3,4,'','','{"models":{"A":"local"},"decision_mode":"program"}'),
                  (4,4,7,'won','A','{"models":{"A":"local"},"decision_mode":"program","demo":true}'),
                  (5,5,8,'draw','','{"models":{"A":"local"},"decision_mode":"program"}');
                INSERT INTO calls SELECT 'local', 100, 5, id FROM matches WHERE id < 7;
            """)
        summary, _ = self.reader.summary()
        matches, tokens = summary.matches, summary.tokens
        self.assertEqual(len(matches), 6)
        self.assertEqual(tokens, {"local": 115})
        rows = leaderboard({"tank": matches}, tokens_by_game={"tank": tokens})
        self.assertEqual([(r["wins"], r["matches"], r["tokens"]) for r in rows], [(1, 2, 115)])
        self.assertEqual({m["id"] for m in self.reader.matches(limit=None)}, {1, 2, 5, 7})

    def test_owner_preview_games_do_not_contribute_to_shared_rankings(self):
        from aiarena.application import Application

        source = Mock(status={"running": False, "busy": False})
        app = Mock(sources={"tank": source, "bubble": source}, _leaders=None)
        preview = dict(winner="A", result="won", config={"models": {"A": "local", "B": "preview"}})
        app.guest_summaries.read.return_value = {
            "tank": self.reader.summary()[0],
            "bubble": GameSummary([preview], {"local": 900, "preview": 200}, 1),
        }
        archives, live, rows, _ = Application.lobby_summary(app, guest=True)
        self.assertEqual(archives["bubble"], [preview])
        self.assertEqual(live["bubble"]["matches"], 1)
        row, = rows
        self.assertEqual((row["wins"], row["matches"], row["tokens"]), (1, 1, 10))
        for field in ("games_breakdown", "matches_breakdown", "tokens_breakdown"):
            self.assertEqual(set(row[field]), {"tank"})

    def test_memory_summary_does_not_cache_uncommitted_rows(self):
        with closing(sqlite3.connect(":memory:")) as db:
            self.writer.backup(db)
            reader = PublicArchive("tank", db, self.guard)
            reader.CHECK_INTERVAL = 0
            reader.summary()
            with db:
                db.execute("UPDATE matches SET latest=4")
            self.assertEqual(reader.summary()[0][2], 4)
            db.execute("DELETE FROM matches")
            self.assertFalse(reader.summary()[0][0])
            db.rollback()
            self.assertEqual(reader.summary()[0][2], 4)

    def test_cold_and_expired_lists_during_write(self):
        with self.assertRaises(sqlite3.OperationalError), self.reader.db:
            self.reader.db.execute("DELETE FROM matches")
        with ThreadPoolExecutor(max_workers=2) as pool, self.guard:
            self.writer.execute("UPDATE matches SET latest=4")
            for now in (1, 30):
                with patch("aiarena.lobby.summaries.time.monotonic", return_value=now):
                    summary = pool.submit(self.reader.summary)
                    history = pool.submit(self.reader.matches, limit=None)
                    data, _ = summary.result(timeout=2)
                    self.assertEqual((data.latest, data.matches[0]["latest"], data.tokens["local"]), (3, 3, 10))
                    self.assertEqual(history.result(timeout=2)[0]["turns"], 3)
            self.writer.commit()
        with patch("aiarena.lobby.summaries.time.monotonic", return_value=31):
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

    def test_guest_lobby_shares_slow_refresh_and_bounds_staleness(self):
        batch = GuestSummaries({"tank": self.reader})
        self.addCleanup(batch.worker.shutdown)
        self.assertIsNone(batch.read())
        old = self.reader.summary()[0]
        with self.writer:
            self.writer.execute("UPDATE matches SET latest=9")
        started, release = threading.Event(), threading.Event()
        original = self.reader._summary

        def slow():
            started.set()
            release.wait(3)
            return original()

        with patch.object(PublicArchive, "CHECK_INTERVAL", 0), patch.object(
            self.reader, "_summary", side_effect=slow
        ) as refresh:
            try:
                self.assertIs(batch.read()["tank"], old)
                self.assertTrue(started.wait(1))
                for _ in range(4):
                    self.assertIs(batch.read()["tank"], old)
                refresh.assert_called_once()
                with patch.object(batch, "MAX_AGE", 0):
                    self.assertIsNone(batch.read())
            finally:
                release.set()
            self.assertEqual(batch.pending.result(timeout=2)["tank"][2], 9)
        self.assertEqual(batch.read()["tank"][2], 9)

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


class MatchDatabase(unittest.TestCase):
    def test_legacy_rows_survive_upgrade_and_reopen(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "old.db"
            with closing(sqlite3.connect(path)) as db:
                db.executescript("""
                    CREATE TABLE calls(seq INTEGER PRIMARY KEY, match_id, turn, model, seconds,
                                       failed, response, input_tokens INTEGER, created);
                    INSERT INTO calls VALUES(8, 3, 2, 'local', 1, '', 'saved', 42, 123);
                """)
            for _ in range(2):
                with closing(open_match_database(path, call_columns={"action_json": "TEXT"})) as db:
                    self.assertFalse(db.in_transaction)
                    row = db.execute("SELECT seq, response, input_tokens, cached_tokens, action_json FROM calls")
                    self.assertEqual(row.fetchall(), [(8, "saved", 42, None, None)])
                    self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")

    def test_game_schema_error_rolls_back_the_entire_upgrade(self):
        def fail(db):
            db.execute("CREATE TABLE partial(seq INTEGER)")
            raise ValueError("failed extension")

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "game.db"
            with self.assertRaisesRegex(ValueError, "failed extension"):
                open_match_database(path, call_columns={"diagnostics": "TEXT"}, initialize=fail)
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute("SELECT name FROM sqlite_master").fetchall(), [])
            with closing(open_match_database(path, call_columns={"diagnostics": "TEXT"}, turn_clock=True)) as db:
                columns = db.execute("PRAGMA index_info(calls_match_turn)")
                self.assertEqual([row[2] for row in columns], ["match_id", "turn", "created"])


class SpectatorStatus(unittest.TestCase):
    def setUp(self):
        from aiarena.matches.arcade import ArcadeManager

        class Game(ArcadeManager):
            player_key = "players"
            summary_keys = ("score",)

            def initial_match(self):
                self.create(1, {"A": "local"})

            def new_state(self, seed, **kwargs):
                return {"players": {"A": {"score": seed}}}

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.manager = Game(Path(folder.name) / "game.db")
        self.addCleanup(self.manager.db.close)
        self.reader = PublicArchive("test", self.manager.db, self.manager.lock)
        self.addCleanup(self.reader.db.close)

    def test_guest_status_sees_only_commits_while_writer_holds_lock(self):
        game, reader = self.manager, self.reader
        with ThreadPoolExecutor(max_workers=1) as pool, game.lock:
            game.db.execute("UPDATE frames SET state=json_set(state,'$.players.A.score',9)")

            def snapshot():
                result = pool.submit(reader.status, game).result(timeout=2)
                return result["matches"][0]["summary"]["A"]["score"]

            self.assertEqual(snapshot(), 1)
            self.assertEqual(game.status_payload()["matches"][0]["summary"]["A"]["score"], 9)
            game.db.rollback()
            self.assertEqual(snapshot(), 1)
            with game.db:
                game.db.execute("UPDATE frames SET state=json_set(state,'$.players.A.score',3)")
            self.assertEqual(snapshot(), 3)
            self.assertFalse(reader.db.in_transaction)
        self.assertEqual(game.status_payload()["matches"][0]["summary"]["A"]["score"], 3)

    def test_one_join_for_all_frames_and_refresh_on_change(self):
        game, reader = self.manager, self.reader
        for seed in range(2, 9):
            game.create(seed, {"A": "local"})
        statements = []
        reader.db.set_trace_callback(statements.append)
        data = reader.status(game)
        self.assertEqual(len(data["matches"]), 8)
        self.assertEqual(sum("FROM MATCHES" in s.upper() for s in statements), 1)
        self.assertEqual(sum("FRAMES" in s.upper() for s in statements), 1)
        game.status["speed"] = 4
        statements.clear()
        self.assertEqual(reader.status(game)["speed"], 4)
        self.assertFalse(any("SELECT" in s.upper() for s in statements))
        with game.db:
            game.db.execute("DELETE FROM matches WHERE id=8")
            game.db.execute("UPDATE meta SET value='7' WHERE key='active'")
            game.db.execute("DELETE FROM frames WHERE match_id=7")
        data = reader.status(game)
        self.assertEqual(data["id"], 7)
        self.assertEqual(len(data["matches"]), 7)
        self.assertEqual(data["matches"][0]["summary"], {})

    def test_usage_change_reuses_projection_and_preserves_missing_tokens(self):
        game, reader = self.manager, self.reader
        reader.status(game)
        with game.db:
            game.db.executemany(
                """INSERT INTO calls(match_id,turn,seat,model,created,input_tokens,output_tokens,
                   reasoning_tokens,cached_tokens,failed,seconds) VALUES(1,1,'A',?,42,?,?,1,2,?,0.25)""",
                [("local", None, None, ""), ("cloud", 6, None, "bad"), ("cloud", 7, 8, "")],
            )
        with patch("aiarena.matches.match_listing.json.loads", wraps=json.loads) as decode:
            usage = reader.status(game)["matches"][0]["usage"]
            self.assertFalse(any(isinstance(call.args[0], bytes) for call in decode.call_args_list))
        self.assertEqual(usage, dict(count=3, input=13, output=8, tokens=21, reasoning=3,
                                     cached=6, missing=1, failed=1, seconds=.75))
        # Neither a user-specific annotation nor an external writer can poison the snapshot.
        game.status_payload()["matches"][0]["summary"]["A"]["score"] = 99
        self.assertEqual(game.status_payload()["matches"][0]["summary"]["A"]["score"], 1)
        with game.db:
            game.db.execute("DELETE FROM calls")
        self.assertEqual(reader.status(game)["matches"][0]["usage"]["tokens"], 0)

    def test_memory_snapshot_does_not_commit_writer(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE t(x)")
        reader = PublicArchive("test", db, threading.Condition())
        db.execute("INSERT INTO t VALUES(1)")
        with reader.snapshot():
            self.assertEqual(db.execute("SELECT * FROM t").fetchone(), (1,))
        self.assertTrue(db.in_transaction)
        db.rollback()
        self.assertEqual(db.execute("SELECT * FROM t").fetchall(), [])
