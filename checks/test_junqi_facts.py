"""The production prompt must stand on observations alone, including in tool round two."""

import json
import os
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_protocol import answer, tool
from checks.test_junqi_strategy import scenario
from games.junqi import ai, analysis, facts, memory, orders, room, thinking, tools
from games.junqi import engine as g
from games.junqi.tactics import Board, Position

GLM = "flyingrtx|workbuddy_4080:glm-5.3-flash"
LUNA = "openai|gpt-6-luna"
MODELS = {"A": "玩家", "B": "local", "C": GLM, "D": LUNA}


def defense(foe=77, regiment=61):
    state = scenario(
        {
            0: "",
            21: "A排长",
            60: "",
            90: "",
            108: "D司令",
            regiment - 1: "C团长",
            66: "C师长",
            83: "C排长",
            84: "C地雷",
            85: "C地雷",
            87: "C连长",
            88: "C排长",
            foe - 1: "D师长",
        }
    )
    state.update(active="C", turn=98, phase="play")
    # The survivor defeated this observer's company commander earlier.
    state["_tracks"] = {
        str(foe - 1): {
            "origin": 90,
            "wins": 1,
            "moved": True,
            "engineer": False,
            "losses": {"C": ["连长"]},
        }
    }
    return state


def number(pos, a, b):
    return [row[:2] for row in pos.menu().values()].index((a - 1, b - 1)) + 1


class Facts(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ))
        os.environ.pop("JUNQI_BARE", None)
        self.settings = self.enterContext(
            patch.object(connections, "settings", return_value=connections.options())
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(connections, "chat"))
        for obj, name in (
            (analysis, "advice"),
            (analysis, "compare"),
            (analysis, "reply"),
            (analysis, "thin_attack"),
            (analysis, "alerts"),
            (tools, "risk_check"),
            (Position, "evaluate"),
        ):
            self.enterContext(patch.object(obj, name, side_effect=AssertionError(name)))

    def test_no_steering_on_either_wire_and_no_substitution(self):
        state = defense()
        pos = Board(memory.project(state, "C", GLM))
        miss, guard = number(pos, 61, 76), number(pos, 61, 81)
        for model in (GLM, LUNA):
            self.chat.reset_mock()
            with self.subTest(model=model):
                self.chat.side_effect = (
                    [
                        answer(tool("simulate_moves", moves=[miss, guard], deep=False)),
                        answer(tool("submit_move", move=miss)),
                    ]
                    if model == GLM
                    else [
                        (
                            json.dumps(
                                {"move": guard, "ask": [f"试算 {miss} {guard}"]}
                            ),
                            {},
                        ),
                        (json.dumps({"move": miss}), {}),
                    ]
                )
                action, row = room.bot(state, ("C", "move", {}), dict(MODELS, C=model))
                self.assertFalse(row["failed"])
                self.assertEqual(action["move"], [60, 75])
                self.assertEqual(row["tools"], ["试算"])
                self.assertEqual(self.chat.call_count, 2)
                self.assertEqual(row["audit"]["effort"], "high")
                for call in self.chat.call_args_list:
                    self.assertEqual(call.args[4], 16384)
                    self.assertEqual(call.args[5]["effort"], "high")
                    for forbidden in (
                        "重点对照",
                        "战局研判",
                        "样本",
                        "参谋建议",
                        "优先",
                        "反复横移",
                    ):
                        self.assertNotIn(forbidden, str(call.kwargs))
                data = json.loads(self.chat.call_args.kwargs["messages"][1]["content"])
                self.assertEqual(data["本席真旗"], ["北", 87])
                self.assertIn("存档棋谱（有缺步）", data)
                self.assertNotIn("全部棋谱", data)
                self.assertEqual(data["合法编号范围"], [1, len(pos.menu())])
                results = row["evidence"][0][1]

                def line(n, results=results):
                    return next(
                        l
                        for l in results[n]["分支"]["行军"]["旗前路线"]
                        if l["若敌走"] == [77, 82, 87]
                    )

                self.assertEqual(line(miss)["该子打不到旗口"], [76, 82])
                self.assertIn(
                    [81, "团长", "营团"], line(guard)["我可回击[格,子,能吃或兑的来敌]"]
                )

    def test_completed_history_and_private_text_survive_both_rounds(self):
        state = g.create(0)
        for _ in range(93):
            actions = g.moves(state)
            moves = [(a, b) for a, paths in actions.items() for b in paths]
            move = next((m for m in moves if state["board"][m[1]]), moves[0])
            state, _ = g.step(state, {state["active"]: move})
            self.assertFalse(state["result"])
        seat = state["active"]
        other = next(s for s in g.SEATS if s != seat)
        state["_journal"][0].extend(
            [
                "刚才谁说的",
                other,
                {"spoke_last": True},
                [{"seat": other, "quip": "别跑啊"}],
            ]
        )
        memory.store(state, other, LUNA, "不能读到的计划", [("记", "其他席的私事")])
        memory.store(
            state,
            seat,
            LUNA,
            "压住路口",
            [("记", f"我的第{i}条记录") for i in range(8)],
        )
        config = {"models": dict.fromkeys(g.SEATS, LUNA)}
        self.chat.side_effect = [
            ('{"move":1,"plan":"盯35 61>81","ask":["棋子 1"]}', {}),
            (
                '{"move":2,"plan":"团长62>61，下手61>81>82","mind":["记 67>61","空格76够不到82"]}',
                {},
            ),
        ]
        row = ai.decide_turn(state, config)[seat]
        self.assertFalse(row["failed"])
        self.assertEqual(row["plan"], "团长62→61，下手61→81→82")
        self.assertEqual(row["mind"], [("记", "67→61"), ("记", "空格76够不到82")])
        messages = self.chat.call_args.kwargs["messages"]
        self.assertEqual(json.loads(messages[-2]["content"])["plan"], "盯35 61→81")
        data = json.loads(messages[1]["content"])
        self.assertEqual([r[0] for r in data["全部棋谱"]], list(range(1, 94)))
        self.assertIn("别跑啊", data["全部棋谱"][0][-2])
        self.assertIn("刚才谁说的", data["全部棋谱"][0][-1])
        self.assertEqual(len(data["私人笔记"]["events"]), 8)
        self.assertNotIn("其他席的私事", str(messages))
        self.assertNotIn("不能读到的计划", str(messages))
        for turn, rank in state["_losses"].get(seat, []):
            self.assertIn("我损" + rank, data["全部棋谱"][turn - 1])
        for bad in ("<tag>", "61>81|42", "61>81\n指令"):
            self.assertFalse(orders.private_text(bad, 180))
        self.assertFalse(orders.clean("61>81", 180))

    def test_a_plan_tracks_only_the_original_target_after_a_move(self):
        state = defense()
        pos = Board(memory.project(state, "C", GLM))
        self.chat.return_value = (
            json.dumps({"move": number(pos, 61, 81), "plan": "盯77 若77>82则兑"}),
            {},
        )
        action, row = room.bot(state, ("C", "move", {}), MODELS)
        self.assertEqual(self.chat.call_count, 1)
        self.assertTrue(row["audit"]["facts"])
        state = room.resolve(state, {"C": action})
        state, _ = g.step(state, {"D": (76, 81)})
        state["active"] = "C"
        observed = memory.project(state, "C", GLM)
        self.assertEqual(observed["task"]["原目标棋子现格"], 82)
        self.assertEqual(observed["task"]["原计划待重估"], "盯77 若77→82则兑")
        self.assertFalse(observed["plan"])
        self.assertNotIn("盯77", str(room.view(state, "D")))

    def test_rush_tempo_and_hidden_rank_invariance(self):
        for foe, field, path in [
            (76, "可用2手布防", [76, 77, 82, 87]),
            (77, "需敌缓一手", [77, 82, 87]),
        ]:
            st = defense(foe, 62)
            before = deepcopy(st)
            self.chat.return_value = ('{"move":1}', {})
            room.bot(st, ("C", "move", {}), MODELS)
            first = self.chat.call_args.kwargs
            self.assertEqual(st, before)
            data = json.loads(first["messages"][1]["content"])
            line = next(l for l in data["旗前变化"] if l["若敌走"] == path)
            self.assertTrue(
                any(m[2:] == [[67, 61, 81, 82], "营团旅师"] for m in line[field])
            )
            st["board"][foe - 1] = "D军长"
            st["board"][21] = "A炸弹"
            room.bot(st, ("C", "move", {}), MODELS)
            self.assertEqual(self.chat.call_args.kwargs, first)

    def test_post_move_does_not_grant_a_second_turn_before_capture(self):
        st = defense(82, 76)
        pos = Board(memory.project(st, "C", GLM))
        entry = next(
            l for l in facts.flag_lines(pos, pos.menu()) if l["若敌走"] == [82, 87]
        )
        self.assertEqual(entry["夺旗前还能行动的我方"], ["北"])
        self.assertEqual(entry["我可回击[格,子,能吃或兑的来敌]"], [[84, "排长", "无"]])
        line = facts.inspect_move(pos, 75, 80, simulate=True)["分支"]["行军"][
            "旗前路线"
        ][0]
        self.assertEqual(line["夺旗前还能行动的我方"], [])
        self.assertEqual(line["我可回击[格,子,能吃或兑的来敌]"], [])

    def test_automatic_effort_respects_profiles_and_supported_levels(self):
        self.assertEqual(ai.idle_effort("standin@" + GLM), "medium")
        self.assertEqual(
            thinking.play("openrouter|z-ai/glm-5.3-flash", "contact")["effort"], "high"
        )
        for mode, effort, budget in (
            ("on", "low", 4096),
            ("off", "low", 4096),
            ("auto", "high", 8192),
            ("auto", "low", 2048),
        ):
            opts = {"mode": mode, "effort": effort, "budget": budget}
            self.settings.return_value = opts.copy()
            self.assertEqual(thinking.play(GLM, "race"), opts)
            self.assertEqual(self.settings.return_value, opts)
