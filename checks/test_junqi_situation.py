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

    def test_unspoken_plans_and_focus_stay_out_of_chat(self):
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
        self.assertNotIn("上手方向（非承诺）", data)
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

    def test_flag_lines_preserve_root_visibility_and_distinguish_survivors(self):
        st = scenario(
            {51: "A营长", 46: "B营长", 48: "B团长", 21: "B排长", 111: "A连长"}
        )
        st["active"] = "B"
        field = "走后仍可直接夺旗（按轮序，若局面不变）"
        for revealed in (False, True):
            for side in "AD":
                st["players"][side]["revealed"] = revealed
            view = memory.project(st, "B", LINEUP["B"])
            # A unique inference is still hidden. D is an ally and A is an enemy.
            view["ranks"] = {26: ("旗",), 116: ("旗",), 51: ("排长", "营长", "师长")}
            v = Variation.start(view)
            for fn in (v.compare, v.simulate):
                moved = fn(1, 48, 52)["分支"][0]
                self.assertIn("南52→西57", moved[field])
                self.assertEqual("西22→南27" in moved[field], revealed)
                self.assertEqual("南112→东117" in moved[field], revealed)
                branches = fn(2, 46, 51)["分支"]
                self.assertEqual(len(branches), 3)
                for row in branches:
                    self.assertEqual(
                        "南52→西57" in row[field], row["结果"] == "攻亡守留"
                    )
        self.assertNotIn(
            "西57", str(facts.public_position(g.view(st, None), "B", g.NAMES))
        )

    def test_public_role_is_from_the_speaking_seat(self):
        st = scenario({51: "A营长"})
        st["active"] = "C"
        st["players"]["D"]["alive"] = False

        def position(side):
            return facts.public_position(g.view(st, None), side, g.NAMES)

        self.assertNotIn("我的处境", position("B"))
        st["players"]["B"]["revealed"] = True
        self.assertIn("我自己的旗", str(position("B")["我的处境"]))
        self.assertIn("队友有机会", str(position("C")["我的处境"]))
        self.assertNotIn("我的处境", position("D"))
        st["active"] = "B"
        self.assertNotIn("我的处境", position("B"))

    def test_chat_examples_are_flat_valid_calls_for_both_audiences(self):
        from aiarena.agents import Agent

        for direct in (True, False):
            for tool in ("speak", "silent"):
                def send(*, messages):
                    system = messages[0]["content"]
                    self.assertNotIn("参数名", system)
                    self.assertNotIn('"工具名"', system)
                    start = system.index('{"tool":"' + tool + '"')
                    example, _ = json.JSONDecoder().raw_decode(system[start:])
                    self.assertEqual(set(example), {"tool", "speech"} if tool == "speak" else {"tool"})
                    return json.dumps(example), {}

                cmd = player.converse(
                    Agent({}, {}), {}, {"A": "玩家"}, send, direct=direct, trace=[]
                )
                if tool == "speak":
                    self.assertTrue(cmd["speech"])
                else:
                    self.assertEqual(cmd, {})

    def test_chat_rejects_undeclared_fields_and_keeps_diagnostics_private(self):
        from aiarena.agents import Agent, Rejected

        def decide(cmd, direct=True):
            self.trace = []
            return player.converse(
                Agent({}, {}),
                {},
                {"A": "玩家"},
                lambda **kw: (json.dumps(cmd), {}),
                direct=direct,
                trace=self.trace,
            )

        line = {"tool": "speak", "speech": "听到了"}
        self.assertEqual(decide(line), {"speech": "听到了"})
        self.assertEqual(
            decide({**line, "to": "玩家"}, direct=False), {"speech": "听到了", "to": "玩家"}
        )
        for extra in ("mood", "to", "move", "plan", "reason", "thought", "text", "私密键"):
            with self.assertRaises(Rejected):
                decide({**line, extra: "私密值"})
            self.assertEqual(self.trace[0]["code"], "extra_field")
            self.assertEqual(
                self.trace[0]["extra_fields"], [] if extra == "私密键" else [extra]
            )
            self.assertEqual(
                self.trace[0]["unknown_field_count"], int(extra == "私密键")
            )
            self.assertNotIn("私密", str(self.trace))
        with self.assertRaises(Rejected):
            decide({**line, "mood": "怒"}, direct=False)
        for bad in (
            {"tool": "speak", "参数": {"speech": "听到了"}},
            {"tool": "silent", "参数名": 1},
            {"tool": "silent", "to": ""},
            {"tool": "speak", "mood": "怒"},
            {"tool": "speak", "speech": 42},
        ):
            with self.assertRaises(Rejected):
                decide(bad)


class PersistentPosition(unittest.TestCase):
    def test_enemy_camp_and_open_gate_survive_the_recent_log(self):
        state = scenario({46: "A军长", 51: "", 48: "C工兵"})
        state.update(active="B", turn=44, log=[])
        state["players"]["A"]["revealed"] = True
        state["players"]["B"]["revealed"] = True
        for seat in ("B", "D"):
            info = facts.public_position(g.view(state, None), seat, g.NAMES)
            self.assertEqual(info["已亮旗"], ["南", "西"])
            self.assertIn("西", info["已亮旗正前一格为空"])
            self.assertEqual(info["敌子仍在我方营内"], ["南占着西的旗上营", "北占着西的行营"])
        self.assertNotIn("敌子仍在我方营内", facts.public_position(g.view(state, None), "C", g.NAMES))
        pos = Board(memory.project(state, "B", LINEUP["B"]))
        moves = player.move_event(pos, pos.menu(), [])
        self.assertIn("旗上营", str(moves["敌子仍在我方营内"]))
        state["board"][51] = "B连长"
        state["board"][46] = state["board"][48] = ""
        info = facts.public_position(g.view(state, None), "B", g.NAMES)
        self.assertNotIn("西", info.get("已亮旗正前一格为空", ()))
        self.assertNotIn("敌子仍在我方营内", info)

    def test_swapping_hidden_hqs_changes_no_public_view_or_chat(self):
        contexts = []
        for left, right in (("B旗", "B排长"), ("B排长", "B旗")):
            state, _ = g.step(scenario({50: "A军长", 46: "C排长", 56: left, 58: right}),
                              {"A": (50, 51)})
            data = {s: social.context(state, s, LINEUP, [], g.NAMES)[0] for s in g.SEATS}
            self.assertNotIn("不知道", data["B"]["判定"])
            self.assertIn("你还没亮旗", data["B"]["判定"])
            for seat in ("A", "C", "D"):
                self.assertIn("不知道", data[seat]["判定"])
            self.assertNotIn("旗上营", str(data))
            self.assertNotIn("已亮旗正前一格为空", str(data))
            contexts.append(data)
        self.assertEqual(*contexts)

    def test_failed_counterattack_is_not_defending_the_intruder(self):
        state, _ = g.step(scenario({50: "A军长", 52: "B连长"}), {"A": (50, 51)})
        state, _ = g.step(state, {"B": (52, 51)})
        data = social.context(state, "B", LINEUP, [], g.NAMES)[0]
        self.assertIn("你反击失败", data["本步结果"])
        self.assertIn("对手南的棋子仍在你本部门口", data["本步结果"])
        self.assertNotIn("守子存活", str(data))
        self.assertNotIn("守门子", str(data))
        self.assertEqual(data["本步我的损失分量"], "普通棋子")
