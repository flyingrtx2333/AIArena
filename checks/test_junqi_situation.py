"""Replayed public facts never require a spectator's hidden ranks."""

import json
import unittest
from unittest.mock import patch

from checks.test_junqi_social import LINEUP, reply
from checks.test_junqi_strategy import scenario
from games.junqi import (
    ai,
    facts,
    memory,
    player,
    recall,
    room,
    room_usage,
    social,
    table,
)
from games.junqi import engine as g
from games.junqi.tactics import Board
from games.junqi.variations import Variation


class Situation(unittest.TestCase):
    def test_only_public_flags_and_real_order(self):
        state = scenario({51: "A营长"})
        state["active"] = "C"
        state["players"]["D"]["alive"] = False
        for visible in (False, True):
            state["players"]["B"]["revealed"] = visible
            public = facts.public_position(g.view(state, None), "B", g.NAMES)
            self.assertEqual(public["局面"], "一打二")
            self.assertEqual("公开夺旗机会" in public, visible)
            self.assertEqual(
                public, facts.public_position(g.view(state, "B"), "B", g.NAMES)
            )
        self.assertIn("守方全队无行动机会，夺下即胜", str(public))
        state["active"] = "B"
        self.assertIn(
            "此前西可行动",
            str(facts.public_position(g.view(state, None), "B", g.NAMES)),
        )
        state["board"][51] = ""
        state["board"][58] = "A营长"
        self.assertNotIn(
            "公开夺旗机会", facts.public_position(g.view(state, None), "B", g.NAMES)
        )

    def test_direct_reply_and_critical_reaction_use_different_tools(self):
        state, _ = g.step(scenario({1: "B司令", 0: "A炸弹"}), {"A": (0, 1)})
        human = {"seat": "A", "turn": 1, "to": "C", "quip": "看见没"}
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                room_usage, "chat", return_value=reply(speech="我看见了")
            ) as send,
        ):
            _, costs = social.perform(state, dict(LINEUP, A="玩家"), opening=human)
        self.assertEqual([s for s, _ in costs], ["C", "B"])
        direct, reaction = [
            json.loads(call.kwargs["messages"][1]["content"])["事件"]
            for call in send.call_args_list
        ]
        self.assertEqual(direct["对方刚说"], "看见没")
        self.assertNotIn("对方刚说", reaction)
        self.assertIn("司令阵亡亮旗", reaction["本步结果"])

    def test_teammate_mention_survives_unrelated_burst(self):
        for words in (
            "你去把GPT干掉呀",
            "你去夺GPT的旗呀",
            "你进攻呀",
            "你把GPT干掉呀",
            "你tm的进攻呀",
        ):
            self.assertTrue(recall.action_request({"quip": words, "to": "C"}, "C"))
        state = scenario({})
        history = [(0, "队友北", "我南", "轮到你表演了")] + [
            (0, "对手东", "全桌", str(i)) for i in range(7)
        ]
        lines = table.at_turn(state, history)
        self.assertEqual(len(lines), 6)
        pos = Board(memory.project(state, "A", LINEUP["A"]))
        event = player.move_event(pos, pos.menu(), lines)
        self.assertEqual(event["队友最近点名（步后、原话）"], [[0, "轮到你表演了"]])

    def test_only_settled_enum_passes_to_chat(self):
        state = dict(scenario({}), phase="play")
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                room_usage,
                "chat",
                return_value=reply(move=1, focus="攻西", plan="军长转到52"),
            ),
        ):
            answer, _ = room.bot(state, ("A", "move", None), LINEUP)
        self.assertNotIn(
            "上手方向（非承诺）", player.snapshot(state, "A", LINEUP).memory
        )
        after = room.resolve(state, {"A": answer})
        data = player.snapshot(after, "A", LINEUP).memory
        self.assertEqual(data["上手方向（非承诺）"], "攻西")
        self.assertNotIn("军长转到52", str(data))
        self.assertNotIn(
            "上手方向（非承诺）",
            player.snapshot(after, "A", dict(LINEUP, A="other")).memory,
        )
        after["players"]["B"]["alive"] = False
        self.assertNotIn(
            "上手方向（非承诺）", player.snapshot(after, "A", LINEUP).memory
        )

    def test_surviving_ally_line_changes_in_both_tools(self):
        state = scenario(
            {120: "C团长", 110: "A营长", 54: "B排长", 30: "", 0: "", 90: ""}
        )
        state["active"] = "C"
        view = memory.project(state, "C", LINEUP["C"])
        conditional = Variation.start(view).compare(1, 120, 126)["分支"][0]
        self.assertIn("若为工兵", str(conditional["队友通行条件变化"]["现"]))
        view["ranks"] = {110: ("连长", "营长")}
        v = Variation.start(view)
        for tool in (v.compare, v.simulate):
            event = tool(1, 120, 126)["分支"][0]
            self.assertIn("111→55", str(event["队友不再可攻"]))
        nxt, _ = next(iter(v.step(120, 126)))
        self.assertIn(
            "111→55",
            str(
                Variation(nxt.pieces, nxt.live, "C", nxt.left, nxt.quiet).compare(
                    1, 126, 120
                )["分支"][0]["队友新增可攻"]
            ),
        )
