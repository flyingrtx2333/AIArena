"""Replay the old mine incident and a new counterattack from moves alone."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

import connections
from games.junqi import (
    ai,
    analysis,
    intelligence,
    marks,
    memory,
    orders,
    tools,
)
from games.junqi import engine as g
from games.junqi.formations import OPENINGS
from games.junqi.tactics import Position, possible

# Public endpoints, one-based. Same starting formations and first player.
SIX = """
1-35 45-39 61-67 95-99 3-7 39-35 65-69 91-97 2-3 35-1 66-1 94-3
3-125 33-35 63-66 100-66 4-95 31-65 64-65 66-95 18-13 35-126 71-95 93-95
125-126 32-33 76-95 95-100 126-61 33-32 72-71 96-5 61-123 34-33 71-100 101-107
123-105 36-81 81-5 97-103 13-9 32-31 5-1 98-97 9-3 31-36 75-79 106-127
10-111 33-35 65-36 92-91 111-91 42-37 36-41 127-129 91-10 37-31 78-77 129-10
10-66 31-33 77-71 110-121 66-5 33-39 71-64 121-65 3-63 35-32 69-65 103-109
5-3 32-34 65-41 107-111 3-4 34-32 64-125 115-71 4-9 32-35 125-35 71-77
63-69 35-31 41-31 77-82 69-73 1-127 70-127 97-92 73-78 39-33 80-127 109-103
6-35 33-31 127-121 111-127 35-1 38-33 121-123 127-124 1-6 33-34 123-5 124-126
6-75 34-35 31-32 102-107 75-1 35-1 79-73 92-95 11-35 40-35 67-61 126-124
16-50 46-85 61-95 124-127 7-1 51-31 32-31 95-92 1-50 44-39 31-51 103-97
8-3 39-33 51-56 127-1 3-4 53-47 5-123 1-7 4-3 33-31 123-31 7-8
21-124 31-32 73-67 8-13 124-33 32-33 62-65 13-17 12-7 33-35 65-61 92-93
50-35 47-41 67-62 93-95 35-55 41-31 62-65 95-121 3-8 31-34 65-121 99-95
7-13 34-35 61-65 95-61 13-18 35-1 65-51 61-123 15-19 1-2 51-52 123-122
19-15 2-1 74-75 122-31 78-77 1-2 75-127 31-65 8-7 2-3 127-55 107-101
7-3 48-43 68-67 101-82 77-82 43-37 67-61 17-22 3-125 37-31 61-5 104-105
125-3 31-32 5-111 97-93 3-4 32-31 111-116 105-81 82-77 31-1 83-78 81-82
77-82 1-2 84-82 82-87 14-13 2-1 65-31 4-1 54-49 93-125 9-5 49-43
125-128 1-55
"""
NINE = "1-7 31-37 83-77 91-97 4-9 37-43 65-36 95-99 9-13 41-36"
THROUGH_CAPTURE = (
    NINE
    + """
61-67 100-122 23-17 34-39 63-69 122-123 13-19 38-37 72-73 123-95 3-9 35-128
66-41 95-41 5-96 128-122 70-65 41-31 10-101 122-3 65-31 101-128 15-101 33-100
75-79 128-127 6-127 100-125 80-65 108-107 17-13 125-33 64-63 107-103 19-15 39-34
63-3 93-125 15-33 34-35 69-64 106-107 12-17 46-65 71-10 99-95 11-35 43-47
76-95 111-101 17-11 42-43 64-69 125-124 11-112 32-33 10-111 107-112 13-12 3-125
111-112 94-128 12-11 125-122 79-75 98-93 20-111 122-121 75-65 128-122 111-112 45-39
65-121 113-112 112-117
"""
)


THROUGH_RACE = (
    THROUGH_CAPTURE
    + """
39-34 69-64 11-40 34-35 121-124 25-123 35-91 124-33 123-121 43-39 33-125 16-50
91-94 81-123 121-51 94-92 64-52 21-65 47-52 123-46 65-41 39-35 46-47 41-51
35-129 47-52 51-56 129-35 62-65 9-5 92-95 73-69 5-123 95-123 65-63 8-3
123-5 78-79 3-5 35-21 125-122 7-1 21-17 122-51 24-19 17-22
"""
)


def replay(lines, swap=False):
    st = g.create(0)
    for k, seat in enumerate(g.SEATS):
        code = OPENINGS["左翼接力" if seat in "AD" else "双线伏击"][0]
        for i, c in zip(g.SLOTS, code.replace("/", ""), strict=True):
            st["board"][k * 30 + i] = seat + g.SYMBOLS[c]
    if swap:
        board = st["board"]
        board[53], board[54] = board[54], board[53]
    yield st
    for step in lines.split():
        a, b = map(int, step.split("-"))
        st, _ = g.step(st, {st["active"]: (a - 1, b - 1)})
        yield st


def masked(st, seat=None):
    return memory.project(st, seat or st["active"], "local")


def ids(pos):
    return {m[:2]: n for n, m in enumerate(pos.menu().values(), 1)}


class Intelligence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = list(replay(SIX))

    def test_perspective_and_casualties_follow_each_observer_even_off_turn(self):
        initial = self.frames[0]["board"]
        for st in self.frames[::7] + [self.frames[-1]]:
            for s in g.SEATS:
                if not st["players"][s]["alive"]:
                    continue
                v = masked(st, s)
                at, domains, _ = v["constraints"]
                self.assertTrue(all(initial[i][1:] in rs for i, rs in domains.items()))
                self.assertTrue(
                    all(st["board"][j] == initial[i] for j, i in at.items())
                )
                self.assertTrue(all(st["board"][j][1:] in possible(v, j) for j in at))

    def test_two_worlds_not_distinguishable_until_new_evidence(self):
        alt = list(replay(" ".join(SIX.split()[:161]), True))
        st = self.frames[160]
        left, right = masked(st), masked(alt[160])
        self.assertEqual(left, right)
        self.assertEqual(
            list(intelligence.worlds(left)), list(intelligence.worlds(right))
        )
        self.assertEqual(
            analysis.advice(Position(left), ids(Position(left))),
            analysis.advice(Position(right), ids(Position(right))),
        )
        self.assertEqual(possible(masked(self.frames[161], "A"), 54), ("地雷",))
        self.assertNotEqual(possible(masked(alt[161], "A"), 54), ("地雷",))
        self.assertEqual(
            set(possible(masked(self.frames[190]), 54)), {"师长", "军长", "地雷"}
        )

    def test_incomplete_archive_falls_back_and_hidden_guesses_cannot_override_facts(
        self,
    ):
        st = deepcopy(self.frames[229])
        for ranks in (["旅长", "师长"], []):
            st["_marks"] = {"A": {"B54": ranks}}
            st["_books"] = {"A": {"audit": {"version": 2}}}
            self.assertEqual(marks.replay(st)["A"][54]["ranks"], ["地雷"])
        del st["_journal"][0]
        self.assertNotIn("constraints", masked(st))

    def test_dangerous_decisions_are_reviewed_without_removing_choices(self):
        for n, expected in (
            (83, "末名工兵"),
            (98, "交战必败"),
            (161, "主力试雷"),
            (191, "交战必败"),
            (200, "主力试雷"),
            (213, "撤守"),
            (215, "撤守"),
            (230, "交战必败"),
        ):
            with self.subTest(turn=n):
                p = Position(masked(self.frames[n - 1]))
                menu = p.menu()
                path = self.frames[n]["log"][0]["path"]
                a, b = path[0], path[-1]
                code = list(menu)[ids(p)[a, b] - 1]
                self.assertIn(expected, str(tools.risk_check(p, menu, code)))
                self.assertEqual(menu, p.menu())
                if n in (191, 230):
                    self.assertNotIn(
                        ids(p)[a, b], [line[0] for line in tools.advances(p, ids(p))]
                    )

    def test_mine_routes_include_public_blocker_and_actual_scout(self):
        for n, plan in (
            (200, [48, [113, 22], "先让路"]),
            (230, [1, [18, 17, 16, 55], "先让路"]),
        ):
            p = Position(masked(self.frames[n - 1]))
            self.assertIn(plan, analysis.clearance(p, ids(p)))
            board = p.board.copy()
            a, b = list(p.menu().values())[plan[0] - 1][:2]
            board[b], board[a] = board[a], ""
            for a, b in zip(plan[1], plan[1][1:]):
                self.assertEqual(board[a - 1][1:], "工兵")
                self.assertIn(b - 1, g.destinations(board, a - 1))
                board[b - 1], board[a - 1] = board[a - 1], ""

    def test_sampled_play_reproducible_and_does_not_change_pieces_or_private_state(
        self,
    ):
        for n in (0, 160, 190, 212, 229):
            v = masked(self.frames[n])
            before = deepcopy(v)
            p = Position(v)
            samples = list(intelligence.worlds(v))
            self.assertTrue(samples)
            for board in samples:
                for i, ranks in v["ranks"].items():
                    self.assertIn(board[i][1:], ranks)
                if n == 0:
                    for k in range(4):
                        g.validate([board[30 * k + i][1:] for i in g.SLOTS])
            moves = {1: p.best()}
            self.assertEqual(analysis.compare(p, moves), analysis.compare(p, moves))
            self.assertEqual(before, v)

    def test_armed_counter_may_trade_instead_of_allowing_a_recapture(self):
        p = Position(masked(list(replay(NINE))[6]))
        self.assertEqual(p.bomb_replies(64, 35), (40,))
        self.assertIn("炸弹", str(analysis.alerts(p, 64, 35)))
        self.assertIn([41], tools.preview(p, 64, 35).values())

    def test_after_elimination_use_three_seat_clock_and_distinguish_last_scout(self):
        frames = list(replay(THROUGH_RACE))
        p = Position(masked(frames[87]))
        review = tools.risk_check(p, p.menu(), list(p.menu())[ids(p)[10, 39] - 1])
        self.assertIn("最后工兵", review["确定代价"])
        p = Position(masked(frames[130]))
        routes = analysis.clearance(p, ids(p))
        clock = analysis.race_clock(p, ids(p), routes)
        self.assertEqual(clock["可能丢旗[敌源,入口,旗,最早步]"], [[51, 52, 57, 135]])
        self.assertIn([22, 137], clock["工兵通路[目标,最快接触步]"])
        self.assertIn(
            [7, 22, 27, 134, "须先吃赢", []],
            clock["攻明旗[编号,到,旗,最早夺旗步,首战,反击源]"],
        )
        p = Position(masked(frames[131]))
        self.assertTrue(analysis.flag_window(p, 50, 51))
        self.assertFalse(analysis.flag_window(p, 50, 55))
        self.assertIsNone(tools.risk_check(p, p.menu(), "F"))
        self.assertIn("贴明旗", str(tools.risk_check(p, p.menu(), "E")))
        clock = analysis.race_clock(p, ids(p), [])
        self.assertIn(
            [6, 52, 57, 135, "必能贴旗", [53]],
            clock["攻明旗[编号,到,旗,最早夺旗步,首战,反击源]"],
        )

    def test_empty_target_and_gate_defense_one_turn_before_the_threat(self):
        frames = list(replay(THROUGH_CAPTURE))
        p = Position(masked(frames[32]))
        self.assertIn("101已空", str(analysis.alerts(p, 14, 100)))
        self.assertEqual(frames[65]["board"][111], "A工兵")
        self.assertEqual(frames[64]["board"][111], "D地雷")
        p = Position(masked(frames[79]))
        self.assertEqual(
            analysis.reinforce(p, ids(p)),
            [[111, 117, 112, 16, "团长", 103, 107, ["排长", "连长", "营长", "团长"]]],
        )
        for move in ((127, 110), (127, 121)):
            code = list(p.menu())[ids(p)[move] - 1]
            self.assertIn("提前接应", str(tools.risk_check(p, p.menu(), code)))
        # If the attacker still plays the same entry, the camp can now recapture.
        st, _ = g.step(frames[79], {"D": (102, 106)})
        st, _ = g.step(st, {"A": (110, 111)})
        self.assertIn(111, g.destinations(st["board"], 106))
        self.assertGreater(g.duel(st["board"][106][1:], st["board"][111][1:]), 0)
        self.assertEqual(frames[85]["log"][0]["outcome"], "夺旗")
        self.assertNotIn("constraints", masked(frames[85], "D"))

    def test_final_breach_is_not_a_stale_target_or_a_loop(self):
        frames = list(
            replay(THROUGH_RACE + " 51-47 1-124 52-51 47-52 18-17 48-47 52-57")
        )
        p = Position(masked(frames[134]))
        self.assertTrue(analysis.flag_window(p, 46, 51))
        self.assertEqual(analysis.alerts(p, 46, 51), [])
        v = masked(frames[137])
        packet = ai.prompts(v, Position(v).menu(), g.NAMES.get, "旧话题")[1]
        self.assertIn("赢下整局", json.loads(packet["content"])["喊话情境"])
        self.assertEqual(frames[-1]["result"], "南北联军胜")
        self.assertEqual(frames[-1]["winner"], "A,C")

    def test_plan_invalidated_after_a_counter_and_no_audit_in_public_view(self):
        st = list(replay(NINE))[-1]
        st["_books"] = {
            "C": {
                "owner": "local",
                "audit": {
                    "owner": "local",
                    "turn": 7,
                    "route": "军长65>36",
                    "dst": 35,
                    "result": "攻克",
                },
            }
        }
        st["_plans"] = {"C": "军长接着压进去"}
        v = masked(st, "C")
        self.assertEqual(v["plan"], "")
        self.assertIn("已折损", v["task"]["执行子"])
        self.assertEqual(v["task"]["此后己损"], [[10, "军长"]])
        self.assertNotIn("audit", v["notes"])
        self.assertNotIn("_books", g.view(st, "A"))

    def test_many_home_camp_moves_trigger_a_review_but_leave_other_options(self):
        p = Position(masked(list(replay(NINE))[8]))
        self.assertEqual(analysis.waiting(p), 2)
        self.assertTrue(analysis.initiative(p, ids(p)))
        self.assertIn("连续占自家营", str(analysis.alerts(p, 8, 12)))

    def test_tool_legend_is_neither_an_order_nor_an_extra_query(self):
        routes = ["工兵63>69"]
        cmd = {
            "move": 1,
            "route": routes[0],
            "ask": [],
            "比较": "2 12",
            "棋子": "63未动",
            "拆雷": "",
        }
        for patch_ in ({"move": 2}, {"route": "军长63>69"}, {"ask": ["回忆 1"]}):
            broken = {**cmd, **patch_}
            tools.discard_tool_echoes(broken, routes)
            self.assertIn("比较", broken)
        tools.discard_tool_echoes(cmd, routes)
        self.assertEqual(cmd, {"move": 1, "route": routes[0], "ask": []})

    def test_workbuddy_keeps_reasoning_and_respects_custom_profiles(self):
        model = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        quiet = Position(masked(self.frames[0]))
        urgent = Position(masked(self.frames[229]))
        for mode, effort, levels in (
            ("auto", "low", ["low", "medium"]),
            ("auto", "high", ["high", "high"]),
            ("on", "low", ["low", "low"]),
            ("off", "low", ["off", "off"]),
        ):
            with patch.object(
                connections,
                "settings",
                return_value=connections.options(
                    {"mode": mode, "effort": effort, "budget": 8192}
                ),
            ):
                settings = [ai.turn_settings(model, p, False) for p in (quiet, urgent)]
                self.assertEqual([ai.effort_for(model, x) for x in settings], levels)
                self.assertEqual([x["budget"] for x in settings], [8192, 8192])

    def test_number_route_mismatch_demands_a_new_model_decision(self):
        st = self.frames[0]
        config = {"models": dict.fromkeys(g.SEATS, "openai|gpt-6-luna")}
        actual = "军长1>7"
        self.assertEqual(
            orders.binding(
                st["board"], next(iter(Position(masked(st)).menu().values()))
            ),
            actual,
        )
        with (
            patch.object(connections, "settings", return_value=connections.options()),
            patch.object(connections, "token_for", return_value=""),
            patch.object(connections, "chat") as chat,
        ):
            chat.side_effect = [
                (json.dumps({"move": m, "route": actual}), {}) for m in (2, 1)
            ]
            row = ai.decide_turn(st, config)["A"]
            self.assertEqual(chat.call_count, 2)
            self.assertEqual(row["action"], [0, 6])
            self.assertEqual(row["audit"]["draft"], 2)
            self.assertEqual(row["audit"]["chosen"], 1)
            self.assertIn("不一致", row["audit"]["review"])
            chat.side_effect = [(json.dumps({"move": 2, "route": actual}), {})] * 2
            self.assertEqual(ai.decide_turn(st, config)["A"]["failure_kind"], "invalid")
