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
            INSERT INTO matches VALUES(1,5,'winner','{}'),(2,1,'','{}'),(3,3,'null','{}'),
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
                 metered=2, meteredOk=1, input=40, output=10, cached=16, reasoning=4)
        ])

    def test_skip_only_cancelled_listener_or_cosmetic_reaction(self):
        self.record()
        self.record(error="展示结束，保留未读", inp=None, out=None)
        self.record(error="行动格式无效，保留未读")
        self.record(thought="棋桌反应")
        for game, ok in (("mafia", 2), ("junqi", 1)):
            row, = totals(game, self.db, self.now)
            self.assertEqual((row["calls"], row["ok"]), (3, ok))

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

    def test_legacy_orbit_archive(self):
        self.record()
        self.db.execute("ALTER TABLE calls DROP COLUMN reasoning_tokens")
        row, = totals("starorbit", self.db, self.now)
        self.assertEqual((row["ok"], row["output"], row["reasoning"]), (1, 5, 0))
