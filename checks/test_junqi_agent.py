"""End-to-end contracts for independent Junqi seats, memory and reactions."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.matches.arcade import TurnPaused
from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, memory, room
from games.junqi import engine as g
from games.junqi.tactics import Position

MODELS = {s: "openai|gpt-6-luna" for s in g.SEATS}
CFG = {"models": MODELS}


def position(state):
    return Position(memory.project(state, state["active"], MODELS["A"]))


def number(pos, move):
    return [row[:2] for row in pos.menu().values()].index(move) + 1


def packet(**kwargs):
    if "move" in kwargs:
        kwargs.update(tool="play", reason="我先走")
    else:
        kwargs.update(tool="speak")
    return json.dumps(kwargs, ensure_ascii=False)


class IndependentCommand(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )
        self.chat = self.enterContext(patch("aiarena.models.connections.chat"))
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            self.runner = JunqiManager()
        self.addCleanup(self.runner.db.close)

    def test_memory_accepts_sparse_changes_only(self):
        self.assertEqual(
            memory.notes(["Watch 35", "owner B", "记 左翼"]),
            [("记", "Watch 35"), ("记", "owner B"), ("记", "左翼")],
        )
        self.assertEqual(
            memory.notes(
                ["性格 冷静", "西：压中", "承诺: 接应", "model 外部", {"记": "坏数据"}]
            ),
            [("性格", "冷静"), ("西", "压中"), ("承诺", "接应")],
        )
        state = g.create(0)
        for turn in range(35):
            state["turn"] = turn
            memory.store(state, "A", "m", "", [("记", str(turn)), ("心情", str(turn))])
        book = memory.project(state, "A", "m")["notes"]
        self.assertEqual(len(book["events"]), 16)
        self.assertEqual(book["心情"], "34")
        self.assertNotIn("心情", str(memory.project(state, "A", "new")))
        memory.store(state, "A", "local", "")
        self.assertEqual(memory.project(state, "A", "m")["notes"], {})

    def test_conditional_reaction_and_private_note_have_different_audiences(self):
        for win in (True, False):
            st = scenario({0: "A旅长", 34: "B排长" if win else "B司令"})
            st["phase"] = "play"
            self.chat.return_value = (
                packet(
                    move=number(position(st), (0, 34)),
                    mind=["心情 紧张"],
                ),
                {},
            )
            answer, _ = room.bot(st, ("A", "move", {}), MODELS)
            self.assertNotIn("reaction", answer)
            self.chat.return_value = (
                packet(speech="你还真敢接啊？", expression="smug")
                if win
                else packet(speech=""),
                {},
            )
            scene, calls = room.reactions(
                st, {"A": answer}, {"A": MODELS["A"]}, lambda: True
            )
            self.assertEqual(len(calls), 1)
            nxt = room.resolve(
                st, {"A": json.loads(json.dumps(answer))}, performance=scene
            )
            public = room.view(nxt, "B")
            self.assertEqual("你还真敢接啊" in str(public), win)
            self.assertEqual("smug" in str(public), win)
            self.assertEqual(bool(nxt.get("_quips")), win)
            self.assertNotIn("紧张", str(public))
            self.assertEqual(nxt["_books"]["A"]["心情"], "紧张")
            self.assertNotIn("model", str(public["log"]))

    def test_invalid_consult_cannot_loop_or_land_as_a_local_move(self):
        st = g.create(0)
        mid = self.runner.create(0, MODELS)
        self.runner.status["running"] = True
        self.chat.return_value = (
            packet(ask=["棋子 33"], move=1, plan="不能落地"),
            {"prompt_tokens": 13},
        )
        with self.assertRaises(TurnPaused):
            self.runner._collect_turn(mid, st, CFG)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(self.runner.match_info(mid)["latest"], 0)
        self.assertEqual(sum(r["input_tokens"] for r in self.runner.calls(mid)), 52)
        self.assertNotIn("不能落地", str(st))

    def test_bounded_repair_retains_memory_and_meters_each_rejected_attempt_privately(
        self,
    ):
        st = g.create(0)
        runner = self.runner
        mid = runner.create(0, MODELS)
        runner.status["running"] = True
        self.chat.side_effect = [
            (
                packet(move=9999, mind=["记 不存入记忆"]),
                {"prompt_tokens": 220, "prompt_tokens_details": {"cached_tokens": 128}},
            ),
            (
                packet(move=1, mind=["记 前沿有威胁"]),
                {"prompt_tokens": 240},
            ),
        ]
        result = runner.decide_turn(st, CFG)["A"]
        self.assertFalse(result["failed"])
        self.assertEqual(self.chat.call_count, 2)
        first, retry = [c.kwargs for c in self.chat.call_args_list]
        self.assertEqual(first["messages"], retry["messages"][:-1])
        self.assertEqual(set(first), {"messages", "single_attempt"})
        self.assertEqual(set(retry), {"messages", "single_attempt"})
        self.assertEqual(retry["messages"][-1]["role"], "user")
        self.assertIn("调用未通过", retry["messages"][-1]["content"])
        self.assertNotIn("不存入记忆", str(retry))
        self.assertFalse(result.get("plan"))
        self.assertEqual(result["mind"], [("记", "前沿有威胁")])
        with runner.db:
            runner._record_call(mid, 1, "A", result)
        ledger = runner.db.execute(
            "SELECT attempts FROM junqi_requests JOIN calls USING(seq) WHERE match_id=? ORDER BY seq",
            (mid,),
        ).fetchall()
        first, second = [json.loads(row[0])[0] for row in ledger]
        self.assertEqual(first["error"], "invalid")
        self.assertEqual(first["cached"], 128)
        self.assertEqual(second["tools"], ["play"])
        self.assertIsNone(second["cached"])
        self.assertNotIn("不存入记忆", str(ledger))
        with runner.db:
            runner.db.execute("DELETE FROM calls WHERE match_id=?", (mid,))
        self.assertEqual(
            runner.db.execute("SELECT count(*) FROM junqi_requests").fetchone()[0], 0
        )

    def test_invalid_submissions_pause_at_the_event_budget(self):
        self.runner.status["running"] = True
        mid = self.runner.create(0, MODELS)
        state = g.create(0)
        self.chat.return_value = (
            packet(move=9999, mind=["记 不能保存"]),
            {"completion_tokens": 7},
        )
        with self.assertRaises(TurnPaused):
            self.runner._collect_turn(mid, state, CFG)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(len(self.runner.calls(mid)), 4)
        self.assertEqual(self.runner.match_info(mid)["latest"], 0)
        self.assertNotIn("不能保存", str(state))
        first, second = self.chat.call_args_list[:2]
        self.assertEqual(first.kwargs["messages"], second.kwargs["messages"][:-1])
        self.assertEqual(first.args[4:6], second.args[4:6])

    def test_invalid_commands_never_delegate_to_the_local_player(self):
        state = g.create(0)
        self.chat.return_value = (
            packet(move=0, mind=["记 作废", "记 错误"]),
            {
                "prompt_tokens": 74,
                "completion_tokens": 11,
                "completion_tokens_details": {"reasoning_tokens": 7},
                "prompt_tokens_details": {"cached_tokens": 32},
            },
        )
        answer, row = room.bot(state, ("A", "move", {}), MODELS)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(row["failure_kind"], "invalid")
        self.assertIsNone(answer)
        self.assertNotIn("broadcast", row)
        self.assertNotIn("plan", row)
        self.assertFalse(row["mind"] or row["audit"])
        self.assertEqual(
            (
                row["input_tokens"],
                row["output_tokens"],
                row["reasoning_tokens"],
                row["cached_tokens"],
            ),
            (74, 11, 7, 32),
        )
        self.assertNotIn("作废", str(answer))
        self.assertNotIn("错误", str(answer))

    def test_forced_move_never_calls_a_model(self):
        st = scenario({0: "", 25: "A排长", 20: "A地雷", 26: "", 28: "A旗"})
        self.assertEqual(sum(map(len, g.moves(st).values())), 1)
        row = ai.decide_turn(st, CFG)["A"]
        self.chat.assert_not_called()
        self.assertEqual(row["action"], [25, 26])
        self.assertTrue(row["forced"])
        self.assertEqual(row["broadcast"]["effort"], "forced")
        self.assertEqual(row["requests"], [])
        self.assertEqual(row["audit"]["chosen"], 1)

    def test_error_with_usage_is_counted_once_and_never_becomes_a_plan(self):
        usage = {"prompt_tokens": 123, "completion_tokens": 16, "_finish": "length"}
        self.chat.side_effect = connections.EmptyReply(
            {"finish_reason": "length"}, usage, 16
        )
        row = ai.decide_turn(g.create(0), CFG)["A"]
        self.assertEqual(row["failure_kind"], "empty")
        self.assertEqual(row["input_tokens"], 123)
        self.assertEqual(row["requests"][0]["output"], 16)
        self.assertNotIn("plan", row)
        self.assertNotIn("broadcast", row)
