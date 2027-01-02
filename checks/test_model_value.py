"""Public counts, not private request records, feed the optional value board."""
import json
import sqlite3
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.models.model_value import WEEK, ValueBoard, totals


class ValueTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.now = 2 * WEEK
        self.db.executescript("""
            CREATE TABLE matches(id INTEGER PRIMARY KEY, latest, result, config);
            INSERT INTO matches VALUES(1,5,'winner','{"decision_mode":"program"}'),(2,1,'','{}'),(3,3,'null','{}'),
                (4,1,'winner','{"demo":true}'),(5,0,'winner','{}');
            CREATE TABLE calls(match_id, model, created, failed, input_tokens, output_tokens,
                               cached_tokens, reasoning_tokens, thought, response, seconds,
                               stamp, input, output, cached, diagnostics);
        """)

    def record(self, mid=1, model="openai|test", age=0, error="", inp=20, out=5,
               thought="PRIVATE", reply="PRIVATE", seconds=1, finish="stop"):
        self.db.execute("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (mid, model, self.now-age, error, inp, out, 8, 2, thought, reply,
                         seconds, self.now-age, inp, out, 8, json.dumps({"finish": finish})))

    def test_scope_privacy_and_failed_usage(self):
        for mid in (2, 3, 4, 5, 6):
            self.record(mid)
        for key in ("local", "lan|test", "lan-2|test", "local|test"):
            self.record(model=key)
        self.record(age=WEEK)
        self.record(age=-1)
        self.record(age=WEEK-1)
        self.record(error="PRIVATE attempt")
        self.record(error="PRIVATE timeout", inp=None, out=None)
        self.assertEqual(totals("mafia", self.db, self.now), [
            dict(game="mafia", model="openai|test", calls=3, ok=1, matches=1,
                 metered=2, meteredOk=1, input=40, output=10, cached=16, reasoning=4, timed=1, seconds=1)
        ])

    def test_skip_only_cancelled_listener_or_cosmetic_reaction(self):
        self.record()
        self.record(error="展示结束，保留未读", inp=None, out=None)
        self.record(error="行动格式无效，保留未读")
        self.record(thought="棋桌反应")
        for game, ok in (("mafia", 2), ("junqi", 1)):
            row, = totals(game, self.db, self.now)
            self.assertEqual((row["calls"], row["ok"]), (3, ok))

    def test_tank_value_excludes_old_modes_only_for_tank(self):
        self.db.executescript("""
            INSERT INTO matches VALUES(6,5,'winner','{}'),(7,5,'winner','{"decision_mode":"realtime"}');
        """)
        for mid in (1, 6, 7):
            self.record(mid)
        self.assertEqual(totals("tank", self.db, self.now)[0]["matches"], 1)
        self.assertEqual(totals("tetris", self.db, self.now)[0]["matches"], 3)

    def test_cup_duels_credit_each_receipt_once_within_the_value_window(self):
        self.db.executescript("""
            ALTER TABLE calls ADD COLUMN seat TEXT DEFAULT '1';
            CREATE TABLE cup_players(cup, player, model);
            CREATE TABLE cup_games(cup, a, b, winner, result);
            INSERT INTO cup_players VALUES (1,0,'openai|test'), (1,1,'other|bot'),
                (1,2,'other|waiting'), (2,0,'openai|test'), (2,1,'other|bot');
            INSERT INTO cup_games VALUES (1,0,1,'A','win'), (1,1,0,'','draw'),
                (1,0,2,'',''), (2,1,0,'A','win');
        """)
        # A normal match and the first cup share the same absolute ID.
        for mid, age, failed in [(1, 0, ''), (-1, WEEK, ''), (-1, 0, 'error'), (-1, 0, ''),
                                 (-1, -1, ''), (-2, 0, ''), (-3, 0, '')]:
            self.db.execute("""INSERT INTO calls(match_id,model,created,failed,input_tokens,output_tokens)
                VALUES(?,'openai|test',?,?,20,5)""", (mid, self.now - age, failed))
        self.db.execute("""INSERT INTO calls(match_id,seat,model,created)
            VALUES(-1,'3','other|waiting',?)""", (self.now,))
        row, = totals("tank", self.db, self.now)
        self.assertEqual((row["matches"], row["calls"], row["ok"], row["input"]), (4, 4, 3, 80))
        row, = totals("tank", self.db, self.now + 1)
        self.assertEqual((row["matches"], row["calls"], row["ok"], row["input"]), (4, 5, 4, 100))

    def test_legacy_adjustment_and_cutoff(self):
        self.record(reply='{"adjusted":true}')
        self.record(reply='{"rejected":true}')
        self.record(reply='{"adjusted":false}', finish="length")
        self.record()
        self.assertEqual(totals("tank", self.db, self.now)[0]["ok"], 2)
        self.assertEqual(totals("starorbit", self.db, self.now)[0]["ok"], 3)
        self.record(seconds=0, reply="", inp=None, out=None)
        self.assertEqual(totals("tetris", self.db, self.now)[0]["calls"], 4)

    def test_cache_is_bounded_and_excludes_bills(self):
        self.record(model="openrouter|org/llm")
        source = SimpleNamespace(db=self.db, snapshot=nullcontext)
        board = ValueBoard({"tank": source})
        with patch("aiarena.models.model_value.time.time", side_effect=[self.now, self.now+59, self.now+60]):
            data = board.read()
            self.assertNotIn("PRIVATE", json.dumps(data))
            self.record()
            self.assertIs(data, board.read())
            self.assertEqual(len(board.read()["rows"]), 2)

    def test_public_board_prices_without_exposing_route_or_quote_keys(self):
        self.record(model="openai|gpt-6-luna")
        self.record(model="flyingrtx|workbuddy_4080:gpt-6-luna")
        board = ValueBoard({"tank": SimpleNamespace(db=self.db, snapshot=nullcontext)})
        with patch("aiarena.models.model_value.time.time", return_value=self.now):
            public = board.public()
            self.assertIs(public, board.public())
            self.assertEqual(len({r["model"] for r in public["rows"]}), 2)
            self.assertNotRegex(json.dumps(public), "openai|flyingrtx|workbuddy|quotes")
            self.assertIn("workbuddy", json.dumps(board.read()))
            self.assertTrue(any(r["amount"] for r in public["rows"]))

    def test_timing_excludes_failures_and_invalid_samples(self):
        self.record(seconds=2.25)
        self.record(seconds=0.5, error="timeout")
        for seconds in (None, 0, -2, "missing"):
            self.record(seconds=seconds)
        row, = totals("tank", self.db, self.now)
        self.assertEqual((row["calls"], row["timed"], row["seconds"]), (6, 1, 2.25))

    def test_window_reuse_expires_on_entry_and_exit_without_writes(self):
        self.record(age=WEEK-180, seconds=2)
        self.record(age=-120, seconds=3)
        board = ValueBoard({"tank": SimpleNamespace(db=self.db, snapshot=nullcontext)})
        with patch("aiarena.models.model_value.time.time", side_effect=[self.now + n for n in (0, 60, 120, 180)]):
            row, = board.read()["rows"]
            self.assertEqual(row["seconds"], 2)
            self.assertIs(board.read()["rows"][0], row)
            self.assertEqual(board.read()["rows"][0]["seconds"], 5)
            self.assertEqual(board.read()["rows"][0]["seconds"], 3)

    def test_legacy_orbit_archive(self):
        self.record()
        self.db.execute("ALTER TABLE calls DROP COLUMN reasoning_tokens")
        row, = totals("starorbit", self.db, self.now)
        self.assertEqual((row["ok"], row["output"], row["reasoning"]), (1, 5, 0))

    def test_room_calls_merge_once_after_finish_and_survive_reuse(self):
        from aiarena.rooms import service

        api = service.Rooms(":memory:")
        self.addCleanup(api.close)
        self.record()
        board = ValueBoard({"tycoon": SimpleNamespace(db=self.db, snapshot=nullcontext)}, api)
        room = api._create({"game": "tycoon", "size": 2, "name": "PRIVATE"}, "owner", None)
        model = "openai|test"
        row = dict(seconds=3, input_tokens=10, output_tokens=6, failed="", response="PRIVATE",
                   attempts=[dict(seconds=7, failed="PRIVATE", usage={"input": 7, "output": 3})])

        with patch("time.time", return_value=self.now) as clock, patch.dict(service.MODELS, {model: "Test"}), \
                patch.object(service.GAMES["tycoon"], "bot", return_value=({}, row)):
            room.update(phase="playing", matchTag="PRIVATE-1")
            api._bot(room, ("B", "act", {}), {"B": model})
            self.assertEqual(board.read()["rows"][0]["calls"], 1)
            room.update(phase="finished")
            api._save(room)
            api._save(room)
            service._lobby(room)
            room.update(phase="playing", matchTag="PRIVATE-2")
            api._bot(room, ("B", "act", {}), {"B": model})
            clock.return_value += 60
            merged, = board.read()["rows"]
            self.assertEqual((merged["matches"], merged["calls"], merged["ok"]), (2, 3, 2))
            # A closed game must contribute neither its public nor its room attempts.
            source = SimpleNamespace(db=self.db, snapshot=nullcontext)
            limited = ValueBoard({"tank": source, "tycoon": source}, api, games=("tank",))
            visible, = limited.read()["rows"]
            self.assertEqual((visible["game"], visible["calls"]), ("tank", 1))
            self.assertEqual((merged["input"], merged["output"], merged["seconds"]), (37, 14, 4))
            self.assertNotIn("PRIVATE", json.dumps(merged))
            room.update(phase="finished")
            api._save(room)
            clock.return_value += 60
            again, = board.read()["rows"]
            self.assertEqual((again["matches"], again["calls"], again["ok"]), (3, 5, 3))
            clock.return_value += WEEK
            self.assertEqual(board.read()["rows"], [])

    def test_legacy_receipts_backfill_once_without_chat_or_private_data(self):
        from aiarena.rooms import service, value

        api = service.Rooms(":memory:")
        self.addCleanup(api.close)
        db = api.db
        db.execute("DROP TABLE room_attempts")
        db.execute("INSERT INTO junqi_replays(capture,audience,header) VALUES(?,?,?)",
                   ("PRIVATE", json.dumps({"matchTag": "PRIVATE"}), "{}"))
        for phase, platform in (("行军", None), ("布阵", "openai"), ("互动", "openai"), ("回复", "openai")):
            meta = dict(phase=phase, seat="C", platform=platform, model="test", input=20, output=10, seconds=4)
            db.execute("INSERT INTO junqi_usage(tag,started,meta,detail) VALUES(?,?,?,?)",
                       ("PRIVATE", self.now, json.dumps(meta), b"PRIVATE"))
        db.execute("""INSERT INTO mafia_replays(capture,audience,header,journal,trace_key)
                      VALUES ('PRIVATE','{}','{}',?,'PRIVATE')""", (b"PRIVATE",))
        for key, accepted in (("PRIVATE", False), ("PRIVATE", True), ("unfinished", True)):
            meta = dict(phase="night", provider="openai", model="test", accepted=accepted,
                        seconds=5, usage=dict(input=10, output=2))
            db.execute("INSERT INTO mafia_traces(game_key,started,meta,detail) VALUES(?,?,?,?)",
                       (key, self.now, json.dumps(meta), b"PRIVATE"))
        with patch("time.time", return_value=self.now):
            value.initialize(db, service.ARCHIVES)
            value.initialize(db, service.ARCHIVES)
            rows = ValueBoard({}, api).read()["rows"]
        self.assertNotIn("PRIVATE", json.dumps(rows))
        self.assertEqual([(r["game"], r["model"], r["matches"], r["calls"], r["ok"], r["seconds"])
                          for r in rows], [("junqi", "openai|test", 1, 2, 2, 8),
                                           ("mafia", "openai|test", 1, 2, 1, 5)])
