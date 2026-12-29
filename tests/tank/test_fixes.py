import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from games.tank import ai, ricochet, runner, tactics, turn_tool
from tests.tank.test_frames import rebound
from tests.tank.test_protocol import reply


class FixTests(unittest.TestCase):
    def test_blind_shots_lose_to_holding_and_cutting_exits(self):
        def score(crowding, turns, cuts=0):
            shot = tactics.Shot(20, "B", False, 0, turns * 80, [], [], cuts)
            return tactics._shot_score(shot, crowding, winning=False)

        for turns in (1, 2, 3):
            for crowding in (.6, 1, 1.5):
                blind = score(crowding, turns)
                self.assertLess(blind, 0)  # Holding contributes no shot score.
                self.assertLess(blind, score(crowding, turns, 3))
                self.assertLess(blind, score(crowding - .1, turns))
                self.assertGreater(blind, score(crowding, turns + 1))
        self.assertAlmostEqual(score(1, 2), .65 - .24 - 1.45)
        moves = [tactics.Move(0, [], 1, None)]
        shots = [tactics.Shot(20, "B", False, 0, 80, [], [])]
        choices = tactics.Options(moves, shots, "test")
        choices.shortlist(crowding=1)
        self.assertFalse(choices.choose()["fire"])

    def test_stream_preserves_numbered_chinese_and_markdown_thoughts(self):
        thoughts = ["1. 先躲弹", "第一步", "选择绕墙", "* 掩体", "方案如下", "我选右边", "`move`"]
        published = []

        def chat(*args, **kwargs):
            for chunk in thoughts + ['  {"move":20}', " \n```json"]:
                args[6](chunk)
            return reply(-1, False)

        with (patch.object(connections, "token_for", return_value=""),
              patch.object(connections, "chat", side_effect=chat)):
            ai._decide_seat(ricochet.create(1, list("AB"), 80), "A", "demo|test",
                            lambda _, text: published.append(text))
        self.assertEqual(published, thoughts)

    def test_minus_one_means_hold_for_legacy_and_current_orders(self):
        for move in (-1, "-1"):
            self.assertIsNone(ricochet.command({"move": move, "aim": 0})["move"])
        self.assertIsNone(ricochet.parse_reply("1|30|-1|等待|-")["move"])
        self.assertIsNone(ricochet.parse_reply(reply(-1)[0])["move"])
        self.assertIsNone(tactics.direct_action(json.loads(reply(-1)[0]))["move"])
        self.assertEqual(ricochet.command({"move": 359, "aim": 0})["move"], 359)

    def test_technical_exhaustion_after_review_returns_last_failure(self):
        records = []
        with (patch.object(connections, "token_for", return_value=""),
              patch.object(connections, "chat", side_effect=[
                  TimeoutError(), reply(45), reply(60), ("invalid", {})]) as chat):
            row = ai._decide_seat(rebound(), "A", "demo|test",
                                  on_attempt=lambda _, record: records.append(record))
        self.assertEqual(chat.call_count, 4)
        self.assertEqual(row, records[-1])
        self.assertEqual(row["failed"], "指令无效")
        self.assertIsNone(row["action"])
        self.assertEqual(sum(bool(r["failed"]) for r in records), 2)

    def test_duplicate_keys_in_nested_envelopes(self):
        self.assertIsNone(turn_tool.load_object('{"tool_calls":[{"name":"a","name":"b"}]}'))

    def test_legacy_warning_and_adjusted_orders_are_not_pending(self):
        def parse(**data):
            return runner._parse_call_record(("A", "demo|test", "", json.dumps(data), "", 1, 2))

        decision, notice = parse(rejected=True, self_hit_warning="旧弹", raw="private")
        self.assertIsNone(decision)
        self.assertEqual(notice, ai.TurnResume(warning="旧弹", reviews=1))
        self.assertEqual(parse(adjusted=True, move=10), (None, None))
        decision, notice = parse(adjusted=False, move=None, raw="private")
        self.assertEqual(decision["action"], {"move": None})
        self.assertIsNone(notice)

    def test_trace_round_trip_and_old_row(self):
        from games.tank import traces

        with patch.dict(os.environ, ORBIT_TANK_DB=":memory:"):
            manager = runner.create_manager()
        self.addCleanup(manager.db.close)
        models = {"A": "demo|test", "B": "demo|other"}
        mid = manager.create(3, models)
        state = manager.frame(mid, 0)["state"]
        response = {"choices": [{"message": {"content": reply(-1, False)[0]}}]}
        with (patch.object(connections, "token_for", return_value="TEST_SECRET"),
              patch.object(connections, "call", return_value={
                  **response, "headers": {"Authorization": "private"}, "note": "TEST_SECRET",
              })):
            manager._collect_turn(mid, state, {"models": models})
        row = manager.calls(mid)[0]
        trace = traces.read(manager, mid, row["seq"])
        self.assertEqual(trace["previous"], [])
        self.assertIn("messages", trace["request"])
        self.assertEqual(trace["response"], {**response, "note": "[已隐藏]"})
        manager.db.execute("UPDATE calls SET trace=NULL")
        self.assertEqual(traces.read(manager, mid, row["seq"]), {
            "record": {"thought": row["thought"], "action": json.loads(row["response"])},
        })
