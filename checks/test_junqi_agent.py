"""End-to-end contracts for independent Junqi seats, queries, memory and reactions."""

import json
import os
import re
import unittest
from copy import deepcopy
from itertools import pairwise
from unittest.mock import patch

from aiarena.matches.arcade import TurnPaused
from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, memory, room, tools
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Position

MODELS = {s: "openai|gpt-6-luna" for s in g.SEATS}
CFG = {"models": MODELS}


def position(state):
    return Position(memory.project(state, state["active"], MODELS["A"]))


def number(pos, move):
    return [row[:2] for row in pos.menu().values()].index(move) + 1


def packet(**kwargs):
    return json.dumps(kwargs, ensure_ascii=False)


class IndependentCommand(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch("aiarena.models.connections.settings", return_value=connections.options())
        )
        self.enterContext(patch("aiarena.models.connections.token_for", return_value=""))
        self.chat = self.enterContext(patch("aiarena.models.connections.chat"))
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            self.runner = JunqiManager()
        self.addCleanup(self.runner.db.close)

    def test_live_workbuddy_honors_effort_and_retains_full_menu_and_tools(self):
        model = "flyingrtx|workbuddy_4080:minimax-m3.1-flash"
        self.chat.return_value = (packet(move=1), {})
        for mode, effort, expected in (("auto", "low", "low"), ("off", "low", "off"), ("on", "high", "high")):
            opts = connections.options({"mode": mode, "effort": effort, "budget": 8192})
            with patch.object(connections, "settings", return_value=opts):
                state = g.create(0)
                _, row = room.bot(state, ("A", "move", {}), {"A": model})
                call = self.chat.call_args
                self.assertEqual(ai.effort_for(model, call.args[5]), expected)
                self.assertEqual(call.args[4], 8192)
                self.assertIn("真人对局", call.kwargs["messages"][0]["content"])
                self.assertEqual(len(call.kwargs["tools"]), 8)
                self.assertFalse(row["failed"])

    def test_sealed_tool_round_does_not_play_the_draft_or_change_the_final_move(self):
        state = g.create(0)
        before = deepcopy(state)
        pos = position(state)
        last = len(pos.menu())
        self.chat.side_effect = [
            (
                packet(
                    move=1,
                    ask=["比较 1 2", "棋子 31", "路线 1 57", "威胁 1"],
                    speech="草稿",
                    plan="撤退",
                    mind=["记 假消息"],
                ),
                {
                    "prompt_tokens": 100,
                    "completion_tokens": 20,
                    "cost": 0.012,
                    "prompt_tokens_details": {
                        "cached_tokens": 12,
                        "cache_write_tokens": 3,
                    },
                },
            ),
            (
                packet(
                    move=last,
                    plan="继续绕行",
                    mind=["南 自己", "记 私有事件", "承诺 说到做到"],
                    speech="我绕什么了？",
                    to="东",
                    expression="wink",
                    intensity=0.7,
                ),
                {
                    "prompt_tokens": 120,
                    "completion_tokens": 30,
                    "cost": 0.018,
                    "completion_tokens_details": {"reasoning_tokens": 11},
                    "prompt_tokens_details": {
                        "cached_tokens": 50,
                        "cache_write_tokens": 6,
                    },
                },
            ),
        ]
        row = self.runner.decide_turn(state, CFG)["A"]
        self.assertEqual(state, before)
        self.assertEqual(row["tools"], ["比较", "棋子", "路线"])
        self.assertEqual(
            [
                row[x]
                for x in (
                    "input_tokens",
                    "output_tokens",
                    "cached_tokens",
                    "reasoning_tokens",
                )
            ],
            [220, 50, 62, 11],
        )
        self.assertAlmostEqual(row["billing"]["usd"], 0.03)
        self.assertEqual(row["billing"]["write"], 9)
        first, final = [c.kwargs for c in self.chat.call_args_list]
        self.assertEqual(first["response_format"], final["response_format"])
        self.assertEqual(first["messages"], final["messages"][:2])
        for request in (first, final):
            schema = request["response_format"]["json_schema"]["schema"]
            self.assertIn("ask", schema["properties"])
            self.assertEqual(set(schema["required"]), set(schema["properties"]))
        self.assertIn("分支", final["messages"][-1]["content"])
        self.assertNotIn("假消息", str(final))
        self.assertEqual(tuple(row["action"][0]), list(pos.menu().values())[-1][:2])
        nxt, events = self.runner.simulate(state, {"A": row["action"]})
        report = events[0]["report"]
        # Even the final strategy response cannot pre-author a public reaction.
        self.assertFalse({"to", "quip", "expression", "intensity"} & report.keys())
        self.assertNotIn("我绕什么了", str(nxt))
        self.assertNotIn("假消息", str(nxt))
        self.assertNotIn(
            "私有", str([events, g.public_state(nxt), room.view(nxt, "B")])
        )
        persisted = json.loads(json.dumps(nxt))
        mine = memory.project(persisted, "A", MODELS["A"])
        self.assertEqual(mine["notes"]["events"], [[1, "私有事件"]])
        self.assertNotIn("私有事件", str(memory.project(persisted, "B", MODELS["B"])))
        changed = memory.project(persisted, "A", "gemini|new")
        self.assertEqual(
            (changed["notes"], changed["plan"], changed["orders"]), ({}, "", [])
        )
        memory.store(persisted, "A", "gemini|new", "")
        self.assertNotIn("继续绕行", str(persisted))

    def test_memory_accepts_sparse_changes_only(self):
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

    @patch.dict(os.environ, JUNQI_BARE="0")
    def test_flag_review_advises_but_never_vetoes(self):
        st = scenario({55: "A炸弹", 2: "A工兵"})
        st["players"]["B"]["revealed"] = True
        pos = position(st)
        move = next(
            (a, b)
            for a, b, _ in pos.menu().values()
            if b not in pos.targets and not pos.board[b]
        )
        original = number(pos, move)
        self.chat.return_value = (packet(move=original), {})
        row = ai.decide_turn(st, CFG)["A"]
        self.assertEqual(row["tools"], ["复核"])
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(tuple(row["action"]), move)
        self.assertNotEqual(move, pos.best())
        self.assertFalse(row["failed"])

    @patch.dict(os.environ, JUNQI_BARE="0")
    def test_risky_intercept_and_query_share_one_review(self):
        st = scenario({21: "B司令", 22: "A炸弹", 20: "A连长", 3: "A师长"})
        pos = position(st)
        self.chat.side_effect = [
            (packet(move=number(pos, (20, 21)), ask=["棋子 22"]), {}),
            (packet(move=number(pos, (22, 21))), {}),
        ]
        row = ai.decide_turn(st, CFG)["A"]
        self.assertEqual(row["action"], [22, 21])
        self.assertEqual(row["tools"], ["棋子", "复核"])
        self.assertEqual(self.chat.call_count, 2)
        self.assertIn("必能清除", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertIn("查询结果", self.chat.call_args.kwargs["messages"][-1]["content"])

    def test_conditional_reaction_and_private_note_have_different_audiences(self):
        for win in (True, False):
            st = scenario({0: "A旅长", 34: "B排长" if win else "B司令"})
            st["phase"] = "play"
            self.chat.return_value = (
                packet(
                    move=number(position(st), (0, 34)),
                    speech="你还真敢接啊？",
                    to="西",
                    when="攻克",
                    expression="smug",
                    mind=["心情 紧张"],
                ),
                {},
            )
            answer, _ = room.bot(st, ("A", "move", {}), MODELS)
            self.assertNotIn("reaction", answer)
            self.chat.return_value = (
                packet(speech="你还真敢接啊？", to="B", expression="smug")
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
        self.chat.return_value = (
            packet(ask=["棋子 33"], move=1, plan="不能落地"),
            {"prompt_tokens": 13},
        )
        with self.assertRaises(TurnPaused):
            self.runner._collect_turn(mid, st, CFG)
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(self.runner.match_info(mid)["latest"], 0)
        self.assertEqual(self.runner.calls(mid)[0]["input_tokens"], 26)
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
                packet(move=9999, plan="不存入记忆"),
                {"prompt_tokens": 220, "prompt_tokens_details": {"cached_tokens": 128}},
            ),
            (
                packet(move=1, plan="留意退路", mind=["记 前沿有威胁"]),
                {"prompt_tokens": 240},
            ),
        ]
        result = runner.decide_turn(st, CFG)["A"]
        self.assertFalse(result["failed"])
        self.assertEqual(self.chat.call_count, 2)
        self.assertIn("编号越界", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(result["plan"], "留意退路")
        self.assertEqual(result["mind"], [("记", "前沿有威胁")])
        with runner.db:
            runner._record_call(mid, 1, "A", result)
        ledger = runner.db.execute(
            "SELECT attempts FROM junqi_requests JOIN calls USING(seq) WHERE match_id=? ORDER BY seq",
            (mid,),
        ).fetchall()
        first, second = [json.loads(row[0])[0] for row in ledger]
        self.assertEqual(first["error"], "编号越界")
        self.assertEqual(first["cached"], 128)
        self.assertEqual(second["repair"], "resubmit")
        self.assertIsNone(second["cached"])
        self.assertNotIn("不存入记忆", str(ledger))
        with runner.db:
            runner.db.execute("DELETE FROM calls WHERE match_id=?", (mid,))
        self.assertEqual(
            runner.db.execute("SELECT count(*) FROM junqi_requests").fetchone()[0], 0
        )

    def test_numeric_repair_is_last_resort_and_failure_pauses_without_substitution(
        self,
    ):
        self.runner.status["running"] = True
        mid = self.runner.create(0, MODELS)
        self.chat.return_value = (packet(move=9999), {})
        with self.assertRaises(TurnPaused):
            self.runner._collect_turn(mid, g.create(0), CFG)
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.runner.match_info(mid)["latest"], 0)
        fields = [
            set(c.kwargs["response_format"]["json_schema"]["schema"]["properties"])
            for c in self.chat.call_args_list
        ]
        self.assertEqual(fields[0], fields[1])
        self.assertEqual(fields[2], {"move"})
        self.assertEqual(len(self.runner.calls(mid)), 3)

    def test_failed_second_call_preserves_metering_without_draft(self):
        self.chat.side_effect = [
            (
                packet(move=1, ask=["威胁 27"], speech="草稿"),
                {"prompt_tokens": 135, "completion_tokens": 12},
            ),
            TimeoutError("secret"),
        ]
        row = ai.decide_turn(g.create(0), CFG, banter=True)["A"]
        self.assertTrue(row["failed"])
        self.assertEqual((row["input_tokens"], row["output_tokens"]), (135, 12))
        self.assertNotIn("quip", row["broadcast"])
        self.assertNotIn("secret", str(row))

    def test_hidden_ranks_never_affect_a_query(self):
        st = g.create(0)
        other = deepcopy(st)
        for s in "BCD":
            cells = [i for i, p in enumerate(st["board"]) if p.startswith(s)]
            for i, j in zip(cells, cells[::-1]):
                other["board"][i] = st["board"][j]

        def answers(st):
            pos = position(st)
            menu = pos.menu()
            queries = (
                [f"棋子 {i}" for i in range(1, 130)]
                + [f"威胁 {i}" for i in range(1, 130)]
                + [f"比较 {n + 1}" for n in range(len(menu))]
                + ["路线 1 57"]
            )
            return [tools.query(pos, menu, [item]) for item in queries]

        self.assertEqual(answers(st), answers(other))
        pos = position(st)
        errors = tools.query(
            pos, pos.menu(), ["棋子 -1", "回忆 500000000", "../../other"]
        )
        self.assertEqual([answer for _, answer in errors], ["参数无效"] * 3)

    def test_recall_outlives_log_tracks_winner_and_only_reports_own_casualty(self):
        state = scenario({0: "A师长", 34: "B军长", 1: "A排长", 2: "A团长"})
        state, _ = g.step(state, {"A": (0, 34)})
        memory.settle(
            state,
            "A",
            {"model": MODELS["A"], "mind": [["记", "记住这次"]]},
            {"quip": "怎么还在？", "to": "B"},
        )
        state, _ = g.step(state, {"B": (34, 39)})
        state["log"] = []
        for seat in "AC":
            state["active"] = seat
            pos = position(state)
            replies = tools.query(pos, pos.menu(), ["回忆 1", "棋子 40"])
            self.assertIn("怎么还在", str(replies))
            self.assertEqual("我损师长" in str(replies), seat == "A")
            self.assertEqual("记住这次" in str(replies), seat == "A")
            self.assertEqual([r[0] for r in replies[1][1]["近期履历"]], [1, 2])
        for key in ("_losses", "_journal", "_books"):
            self.assertNotIn(key, g.public_state(state))

    def test_grouped_moves_and_projected_routes_use_real_endpoints(self):
        st = g.create(0)
        for _ in range(100):
            if st["result"]:
                break
            pos = position(st)
            menu = pos.menu()
            msg = ai.prompts(
                pos.view, menu, dialogue(MODELS), position=pos, grouped=True
            )
            self.assertNotIn("首选", str(msg))
            data = json.loads(msg[1]["content"])
            cells = data["全部合法行动"]
            seen = {
                int(k): (int(src) - 1, int(dst) - 1)
                for src, row in cells.items()
                for k, dst in re.findall(r"(\d+):(\d+)", row)
            }
            ids = {move[:2]: n for n, move in enumerate(menu.values(), 1)}
            self.assertEqual(seen, {n: m for m, n in ids.items()})
            for n, path, risks, _ in tools.advances(pos, ids):
                board = pos.board.copy()
                self.assertEqual(seen[n], tuple(i - 1 for i in path[:2]))
                self.assertEqual(risks, [i for i in path[1:-1] if board[i - 1]])
                for src, dst in pairwise(path):
                    self.assertIn(dst - 1, g.destinations(board, src - 1))
                    board[dst - 1], board[src - 1] = board[src - 1], ""
            st, _ = g.step(st, {st["active"]: pos.best()})
