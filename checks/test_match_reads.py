"""Regression coverage for ledger-only reads and selective frame refreshes."""

from contextlib import closing
from pathlib import Path
import sqlite3
import unittest

from aiarena.application import public_calls, usage_rows, viewer_calls
from aiarena.billing import report, wallet
from aiarena.matches.database import open_match_database
from aiarena.matches.match_listing import MatchListing
from aiarena.models.model_value import totals


class MatchReads(unittest.TestCase):
    def game(self, game):
        db = self.enterContext(closing(open_match_database(Path(":memory:"), call_columns={}, game=game)))
        with db:
            db.executemany("INSERT INTO matches(seed,config,created,latest,result) VALUES(?,'{}',1,1,'win')",
                           [(1,), (2,)])
        return db

    def test_only_changed_frames_cross_the_sql_boundary(self):
        db = self.game("tank")
        listing = MatchListing()
        loaded = []

        def count_blobs(cursor, row):
            loaded.extend(x for x in row if isinstance(x, bytes))
            return row

        def read():
            loaded.clear()
            rows = listing.matches(db, lambda state: {"score": state and state["score"]})
            return [r["score"] for r in rows]

        db.row_factory = count_blobs
        save = "INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,1,?,'[]')"
        with db:
            db.executemany(save, [(1, '{"score":1}'), (2, '{"score":2}')])
        self.assertEqual(read(), [2, 1])
        self.assertEqual(len(loaded), 2)
        with db:
            db.execute("INSERT INTO calls(match_id,turn,seat,model,created) VALUES(1,1,'A','x',1)")
        self.assertEqual(read(), [2, 1])
        self.assertFalse(loaded)

        db.execute("UPDATE frames SET state=? WHERE match_id=1", ('{"score":9}',))
        self.assertEqual(read(), [2, 9])
        self.assertEqual(len(loaded), 1)
        db.rollback()
        with db:
            db.execute(save, (1, '{"score":3}'))
        self.assertEqual(read(), [2, 3])
        self.assertEqual(len(loaded), 1)
        with db:
            db.execute("DELETE FROM frames WHERE match_id=2")
        self.assertEqual(read(), [None, 3])
        with db:
            db.execute(save, (2, '{"score":4}'))
        self.assertEqual(read(), [4, 3])

    def test_filter_outcomes_match_public_rows_without_exposing_error_text(self):
        db = self.game("bubble")
        with db:
            db.executemany("""
                INSERT INTO calls(match_id,turn,seat,model,created,seconds,failed,reasoning_tokens)
                VALUES(1,1,'A','provider|test',99,2.5,?,4)
            """, [("",), ("private failure",), ("private failure · 本地接管",)])
        history = usage_rows(db, {"id": [1]})["by_match"][1]
        current = viewer_calls(public_calls(db, "bubble", 1, 0), "guest")["rows"]
        for rows in (history, current):
            self.assertNotIn("private failure", str(rows))
            self.assertEqual([r["seconds"] for r in rows], [2.5] * 3)
            self.assertEqual([bool(r["failed"]) for r in rows], [False, True, True])
            self.assertEqual([bool(r.get("degraded")) for r in rows], [False, False, True])
        self.assertEqual([r["reasoning"] for r in history], [4] * 3)

    def test_history_choices_do_not_reveal_unpublished_mafia_turn(self):
        db = self.game("mafia")
        with db:
            db.executemany("INSERT INTO calls(match_id,turn,seat,model,created) VALUES(1,?,'A',?,1)",
                           [(1, "provider|visible"), (2, "provider|private")])
        rows = usage_rows(db, {"id": [1]}, game="mafia")["by_match"][1]
        self.assertEqual([r["model"] for r in rows], ["provider|visible"])

    def test_prices_public_calls_and_value_share_a_meter_index(self):
        for game, thought, response, error, expected in (
            ("junqi", "棋桌反应", "", "", None),
            ("tank", "", '{"adjusted":true}', "", 0),
            ("tank", "", "not json", "", 1),
            ("mafia", "", "", "故障，已重试", 0),
            ("mafia", "", "", "展示结束，保留未读", None),
            ("tetris", "", "", "", None),
        ):
            with self.subTest(game=game, expected=expected):
                db = self.game(game)
                with db:
                    if game == "tank":
                        db.execute("UPDATE matches SET config=json_set(config,'$.decision_mode','program')")
                    db.execute("""INSERT INTO calls(match_id,turn,seat,model,created,thought,response,failed)
                        VALUES(1,1,'A','provider|test',99,?,?,?)""", (thought, response, error))
                statements = []
                db.set_trace_callback(statements.append)
                self.assertEqual(len(usage_rows(db, {"id": [1]})["by_match"][1]), 1)
                row, = public_calls(db, game, 1, 0)
                self.assertEqual(bool(row["failed"]), bool(error))
                if game == "mafia":
                    self.assertEqual(row["retried"], error.endswith("已重试"))
                values = totals(game, db, 100)
                self.assertEqual([x["ok"] for x in values], [] if expected is None else [expected])
                db.set_trace_callback(None)
                queries = [sql for sql in statements if "FROM calls" in sql]
                self.assertEqual(len(queries), 3)
                for sql in queries:
                    plan = list(db.execute("EXPLAIN QUERY PLAN " + sql))
                    self.assertIn("calls_match_meter", str(plan))


class CreditPages(unittest.TestCase):
    def test_filter_before_paging_and_one_model_query_per_page(self):
        db = self.enterContext(closing(sqlite3.connect(":memory:")))
        wallet.initialize(db)
        with db:
            for number in range(25):
                match = str(number)
                game = "junqi" if number % 2 == 0 else "mafia"
                db.execute("INSERT INTO credit_games VALUES(?, 'p', 'room', ?, 50, 1, 0, 0, 'settle')",
                           (match, game))
                for day in (1, 2):
                    db.execute("INSERT INTO credit_cost VALUES(?, ?, 'm', ?, 0, 0, 1, 0)", (match, day, number))
        statements = []
        db.set_trace_callback(statements.append)
        data = report.summary(db, game="junqi", days=0, page=2)
        db.set_trace_callback(None)
        self.assertEqual(data["games"], 13)
        self.assertEqual(data["calls"], sum(range(0, 25, 2)) * 2)
        self.assertEqual([m["costs"][0]["calls"] for m in data["matches"]], [8, 4, 0])
        self.assertEqual(sum("JOIN credit_counts" in sql for sql in statements), 1)
