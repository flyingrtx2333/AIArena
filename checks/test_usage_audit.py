"""Offline metering, redaction and cursor coverage."""

import gzip
import json
import sqlite3
import threading
import unittest
from unittest.mock import patch

from aiarena.models import usage_audit as audit


class Audit(unittest.TestCase):
    def setUp(self):
        self.lock = threading.Lock()
        self.orbit = sqlite3.connect(":memory:")
        self.game = sqlite3.connect(":memory:")
        self.addCleanup(self.orbit.close)
        self.addCleanup(self.game.close)
        self.sources = {
            "starorbit": (self.orbit, self.lock),
            "tank": (self.game, self.lock),
        }
        self.orbit.execute("""CREATE TABLE calls(seq INTEGER PRIMARY KEY, match_id, turn, seat, phase,
                               model,input,output,cached,seconds,stamp,failed,thought,response)""")
        self.game.execute("""CREATE TABLE calls(seq INTEGER PRIMARY KEY, match_id, turn, seat,model,
            input_tokens,output_tokens,cached_tokens,reasoning_tokens,seconds,created,failed,thought,response)""")

    def all_rows(self):
        cursor = ""
        rows = []
        with patch.object(audit, "PAGE_SIZE", 2):
            while True:
                block = audit.batch(self.sources, cursor)
                self.assertLessEqual(len(block["rows"]), 2)
                self.assertNotIn("PRIVATE", json.dumps(block))
                rows.extend(
                    dict(zip(block["fields"], r, strict=True)) for r in block["rows"]
                )
                if not block["next"]:
                    return rows
                self.assertNotEqual(cursor, block["next"])
                cursor = block["next"]

    def test_empty_snapshot_matches_batch(self):
        block = json.loads(gzip.decompress(audit.snapshot(self.sources)))
        self.assertEqual(block, {"fields": list(audit.FIELDS), "rows": [], "next": None})

    def test_snapshot_preserves_order_and_continuation_across_sources(self):
        self.orbit.executemany(
            "INSERT INTO calls(seq,model,response) VALUES(?, 'model', 'PRIVATE')",
            [(i,) for i in range(1, 4)],
        )
        self.game.executemany(
            "INSERT INTO calls(seq,model,thought) VALUES(?, 'model', 'PRIVATE')",
            [(i,) for i in range(1, 5)],
        )
        expected = json.loads(json.dumps(audit.batch(self.sources)))
        with patch.object(audit, "PAGE_SIZE", 2), patch.object(audit, "SNAPSHOT_PAGES", 2):
            first = json.loads(gzip.decompress(audit.snapshot(self.sources)))
            self.assertEqual(len(first["rows"]), 4)
            self.assertEqual(first["next"], "tank:3")
            second = json.loads(gzip.decompress(audit.snapshot(self.sources, first["next"])))
            self.assertIsNone(second["next"])
            self.assertEqual(first["fields"], expected["fields"])
            self.assertEqual(second["fields"], expected["fields"])
            self.assertEqual(first["rows"] + second["rows"], expected["rows"])
            self.assertNotIn("PRIVATE", json.dumps([first, second]))

    def test_game_boundary_and_legacy_rows(self):
        self.assertEqual(self.all_rows(), [])
        self.orbit.executemany(
            "INSERT INTO calls VALUES(?, 1, 2, 'A', 'talk', 'model', 13, 7, 0, 1.25, NULL, 'PRIVATE', 'PRIVATE', 'PRIVATE')",
            [(i,) for i in (2, 4)],
        )
        self.game.executemany(
            "INSERT INTO calls VALUES(?, 1, 2, 'B', 'model', 100, 50, NULL, 7, .2, 12, '', 'PRIVATE', 'PRIVATE')",
            [(i,) for i in (1, 3, 5)],
        )
        for kind in ("test", "strike", "test"):
            audit.record_extra(
                self.orbit, self.lock, kind, "foo|bar", {"total_tokens": 17}, 0.5, False
            )
        rows = self.all_rows()
        self.assertEqual(
            [(r["game"], r["seq"]) for r in rows],
            [
                ("starorbit", 4),
                ("starorbit", 2),
                ("tank", 5),
                ("tank", 3),
                ("tank", 1),
                ("test", 3),
                ("strike", 2),
                ("test", 1),
            ],
        )
        self.assertIsNone(rows[0]["created"])
        self.assertEqual(rows[0]["failed"], 1)
        self.assertEqual(rows[0]["cached"], 0)
        self.assertIsNone(rows[2]["cached"])
        self.assertEqual(rows[2]["reasoning"], 7)
        self.assertEqual(rows[-1]["reported_total"], 17)
        self.assertIsNone(rows[-1]["match"])
        self.assertEqual([r["debug"] for r in rows], [0, 0, 0, 0, 0, 1, 0, 1])

    def test_debug_marker_uses_ledger_not_game_name_or_match_id(self):
        audit.initialize_usage_extra(self.orbit)
        audit.initialize_debug(self.orbit)
        for kind in ("junqi", "junqi", "test"):
            audit.record_extra(self.orbit, self.lock, kind, "vendor|model", {}, 1, False)
        self.orbit.execute("INSERT INTO usage_debug(seq,event,phase) VALUES (2,'private-id','')")
        rows = self.all_rows()
        self.assertEqual([(r["seq"], r["debug"]) for r in rows], [(3, 1), (2, 1), (1, 0)])
        self.assertNotIn("private-id", str(rows))

    def test_extra_calls_keep_usage_only_on_success_and_failure(self):
        class Failure(Exception):
            def __init__(self, message):
                super().__init__(message)
                self.usage = {
                    "prompt_tokens": 45,
                    "completion_tokens": 5,
                    "prompt_cache_hit_tokens": 0,
                }

        def chat(platform, token, model, prompt):
            if model == "bad":
                raise Failure("PRIVATE")
            return "PRIVATE", {
                "prompt_tokens": 70,
                "completion_tokens": 15,
                "_thought": "PRIVATE",
                "prompt_tokens_details": {"cached_tokens": 30},
                "completion_tokens_details": {"reasoning_tokens": 4},
            }

        call = audit.metered(chat, self.orbit, self.lock, "test")
        self.assertEqual(call("x", "PRIVATE", "good", "PRIVATE")[0], "PRIVATE")
        with self.assertRaises(Failure):
            call("x", "PRIVATE", "bad", "PRIVATE")
        failed, ok = self.all_rows()
        self.assertEqual(
            (failed["model"], failed["failed"], failed["input"], failed["cached"]),
            ("x|bad", 1, 45, 0),
        )
        self.assertEqual((ok["failed"], ok["cached"], ok["reasoning"]), (0, 30, 4))

    def test_deletion_preserves_only_metering_with_original_cursor(self):
        with self.game:
            self.game.executemany(
                """INSERT INTO calls VALUES(?,?,1,'A','x|bar',5,6,1,3,1,12,?,'PRIVATE','PRIVATE')""",
                [(seq, seq % 2, "PRIVATE" if seq == 3 else "") for seq in range(1, 7)],
            )
            self.game.execute(
                "INSERT INTO calls(seq,match_id,model) VALUES(7,1,'local')"
            )
        before = self.all_rows()
        self.assertEqual(len(before), 6)
        self.game.execute("BEGIN")
        audit.delete_match_calls(self.game, 1)
        self.game.rollback()
        self.assertEqual(self.all_rows(), before)
        with self.game:
            audit.delete_match_calls(self.game, 1)
        self.assertEqual(
            self.game.execute("SELECT COUNT(*) FROM calls WHERE match_id=1").fetchone()[
                0
            ],
            0,
        )
        stored = self.game.execute("SELECT * FROM usage_retired").fetchall()
        self.assertEqual(len(stored), 3)
        self.assertNotIn("PRIVATE", str(stored))
        self.assertEqual(
            self.all_rows(), [dict(row, deleted=row["match"]) for row in before]
        )

    def test_bad_cursor(self):
        for cursor in (
            "unknown:2",
            "starorbit:-1",
            "tank:3:2",
            "extra:0",
            "tank:" + "9" * 24,
        ):
            with self.assertRaises(ValueError):
                audit.batch(self.sources, cursor)
