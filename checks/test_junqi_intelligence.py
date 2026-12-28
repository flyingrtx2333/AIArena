"""Replay the old mine incident and a new counterattack from moves alone."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import (
    ai,
    analysis,
    intelligence,
    marks,
    memory,
    orders,
    table,
    tools,
)
from games.junqi import engine as g
from games.junqi.formations import OPENINGS, mirror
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


TEN = """
33-37 65-69 91-97 1-7 37-43 68-67 104-99 3-128 31-70 75-121 96-33
128-3 34-39 61-95 113-107 4-9 35-1
"""
TEN_REVEAL = (
    TEN
    + """
62-33 102-103 9-13 1-2 121-65 93-33 7-2 32-31 65-75 95-122 12-17 31-32
67-62 122-125 13-7 38-37 69-68 125-93 5-101 39-34 75-79 33-39 10-5
36-33 66-67 39-38 3-122 45-39 67-61 100-123 5-123 39-35 80-41 105-104 6-35
"""
)
TEN_GATE = (
    TEN_REVEAL
    + """
34-35 85-41 108-109 122-110 35-34 41-47 106-15 11-40 48-49 63-3 111-127
17-12 50-6 68-63 93-124 20-111 46-110 3-5 127-111 7-2 51-70 5-123 114-113
2-52 53-52 74-69 124-127 8-3 52-51 47-52 127-35 16-6 51-52 69-65 35-39 12-11 70-69
"""
)
TEN_SCOUTS = (
    TEN_GATE
    + """
65-52 94-93 11-12 54-52 79-85 103-102 110-115 69-73 83-79 104-103
21-55 73-69 123-121 111-40 12-17 42-47 63-122 103-108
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


def replay(lines, swap=False, *, tenth=False):
    st = g.create(0)
    if tenth:
        st["active"] = "B"
    for k, seat in enumerate(g.SEATS):
        formation = "AC" if tenth else "AD"
        code = OPENINGS["左翼接力" if seat in formation else "双线伏击"][0]
        if tenth and seat == "C":
            code = mirror(code)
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

    def test_ten_exposed_division_then_safe_return_under_a_scout(self):
        frames = list(replay(TEN, tenth=True))
        pos = Position(masked(frames[7]))
        self.assertEqual(pos.unsupported[2, 127], [34, 95])
        self.assertIn("35/96", " ".join(analysis.alerts(pos, 2, 127)))
        pos = Position(masked(frames[11]))
        self.assertEqual(pos.enemy[32], ("工兵",))
        self.assertIn(32, pos.replies(127, 2))
        self.assertEqual(pos.counters[127, 2], ())
        self.assertIn((127, 2), pos.withdrawals)
        self.assertFalse(analysis.alerts(pos, 127, 2))
        self.assertNotIn(32, pos.danger[127])
        self.assertEqual(tools.preview(pos, 127, 2)["若存活可被反击"], [])

    def test_ten_retry_checks_the_entire_route_including_a_copied_rank(self):
        st = list(replay(TEN, tenth=True))[-1]
        model = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        view = memory.project(st, "C", model)
        menu = Position(view).menu()
        for answer in ("工兵62>33", "62工兵>33", "62>33"):
            selected = orders.choice(answer, menu, board=view["board"])[0]
            self.assertEqual(menu[selected][:2], (61, 32))
        for bad in ("62连长>33", "62工兵>0", "工62兵>33", "62工兵>33 或 80>36"):
            with self.assertRaises(ValueError):
                orders.choice(bad, menu, board=view["board"])
        with (
            patch.object(connections, "settings", return_value=connections.options()),
            patch.object(connections, "token_for", return_value=""),
            patch.object(connections, "chat") as chat,
        ):
            cfg = {"models": dict.fromkeys(g.SEATS, model)}
            chat.return_value = (
                '{"move":50,"route":"营长80>36",',
                {"_finish": "length"},
            )
            self.assertEqual(ai.decide_turn(st, cfg)["C"]["failure_kind"], "empty")
            chat.return_value = ("62工兵>33", {})
            row = ai.decide_turn(st, cfg, correction=True)["C"]
            self.assertFalse(row["failed"])
            self.assertEqual(row["action"], [61, 32])
            self.assertEqual(row["audit"]["route"], "工兵62>33")

    def test_ten_bragging_then_immediate_reversal(self):
        st = list(replay(TEN + "62-33 102-103 9-13 1-2 121-65 93-33 7-2", tenth=True))[
            -1
        ]
        st["log"][3]["report"] = {"quip": "拿下一子！", "to": "A"}
        st["log"][2]["report"] = {"quip": "拿一子就嘚瑟，后面别噎着。", "to": "B"}
        view = masked(st)
        cue, _, rival, _ = table.context(view)
        self.assertEqual(rival, "A")
        self.assertIn("那枚得手的子", cue)
        self.assertIn("刚损失主力", cue)
        self.assertNotIn("刚吃了南的子", cue)
        self.assertNotIn("军长", cue)
        # A different piece being traded does not establish a recapture.
        view["log"][3]["path"] = [0, 5]
        self.assertNotIn("那枚得手的子", table.context(view)[0])

    def test_ten_do_not_spend_three_simulations_on_camp_79(self):
        line = (
            TEN
            + "62-33 102-103 9-13 1-2 121-65 93-33 7-2 32-31 65-75 95-122 12-17 31-32"
        )
        st = list(replay(line, tenth=True))[-1]
        pos = Position(masked(st))
        menu = ids(pos)
        advice = analysis.advice(pos, menu)
        choices = advice["对照走法[编号,棋子,起,终,存活后反击源]"]
        destinations = [row[3] for row in choices]
        self.assertEqual(destinations.count(79), 1)
        self.assertIn(100, destinations)
        self.assertIn(36, destinations)
        self.assertGreater(sum(b == 78 for _, b in menu), 1)

    def test_ten_support_cannot_retake_an_exploded_piece(self):
        frames = list(replay(TEN_REVEAL, tenth=True))
        pos = Position(masked(frames[48]))
        menu = pos.menu()
        k = next(key for key, (a, b, _) in menu.items() if (a, b) == (38, 34))
        report = tools.risk_check(pos, menu, k)
        self.assertIn("亮旗", str(report["风险"]))
        self.assertIn("师长也能到同一格", str(report))
        self.assertNotIn("敌反吃后仍存活才可接力", report["原选后果"])
        self.assertNotIn("公开军旗", table.context(masked(frames[48]))[0])
        self.assertIn("公开军旗", table.context(masked(frames[52]))[0])

    def test_ten_scout_cannot_assume_an_empty_gate_means_a_flag_or_trade(self):
        frames = list(replay(TEN_GATE, tenth=True))
        pos = Position(masked(frames[89]))
        self.assertEqual(analysis.gate_stops(pos, 64, 51), (32,))
        self.assertFalse(analysis.flag_window(pos, 64, 51))
        self.assertIn("无子接力", str(analysis.alerts(pos, 64, 51)))
        forecast = tools.preview(pos, 64, 51)
        self.assertEqual(forecast["当前可确定拦截[来源,反击后果]"], [[33, "同灭"]])
        clock = analysis.race_clock(pos, ids(pos), [])
        self.assertIn("有确定拦截手段", str(clock))
        self.assertIn(
            "己方阵地", ai.board_caption(50, 51, Position(masked(frames[84])))
        )
        before = Position(masked(frames[61]))
        forecasts = analysis.advice(before, ids(before))
        origins = {
            row[2] for row in forecasts["对照走法[编号,棋子,起,终,存活后反击源]"]
        }
        self.assertGreaterEqual(len(origins), 3)

    def test_ten_last_division_mine_probe_is_not_a_three_ply_shortcut(self):
        st = list(
            replay(TEN_GATE + "65-52 94-93 11-12 54-52 79-85 103-102", tenth=True)
        )[-1]
        pos = Position(masked(st))
        menu = pos.menu()
        number = ids(pos)[109, 114]
        self.assertIn("地雷", pos.enemy[114])
        self.assertGreater(len(pos.enemy[114]), 1)
        routes = tools.advances(pos, ids(pos))
        self.assertNotIn(number, [line[0] for line in routes])
        risk = tools.risk_check(pos, menu, list(menu)[number - 1])
        self.assertIn("最后一枚师长", risk["试雷代价"])
        self.assertIn("雷仍在", risk["试雷代价"])
        self.assertIn("摸不到旗", risk["试雷代价"])
        self.assertEqual(pos.menu(), menu)

    def test_ten_compare_side_probe_with_scout_from_camp(self):
        line = (
            TEN_GATE
            + "65-52 94-93 11-12 54-52 79-85 103-102 110-115 69-73 83-79 104-103"
        )
        pos = Position(masked(list(replay(line, tenth=True))[-1]))
        menu = pos.menu()
        n = ids(pos)[20, 54]
        self.assertNotIn(n, [step[0] for step in tools.advances(pos, ids(pos))])
        risk = tools.risk_check(pos, menu, list(menu)[n - 1])
        self.assertIn("非旗口试雷", str(risk))
        self.assertEqual(risk["该处拆雷"][0][1], [12, 11, 55])

    def test_ten_scout_routes_share_exposure_then_offer_a_different_start(self):
        frames = list(replay(TEN_SCOUTS, tenth=True))
        for t, start in ((88, [12, 7]), (108, [23, 19])):
            pos = Position(masked(frames[t - 1]))
            menu = ids(pos)
            paths = analysis.clearance(pos, menu)
            self.assertEqual(len({line[0] for line in paths}), 1)
            advice = analysis.advice(pos, menu)
            self.assertIn(paths[0][0], advice["工兵首手可能被截[编号:反击源]"])
            alt = advice["先避开反击再接近（后续仍需重算）"][0]
            self.assertEqual(alt[1][:2], start)
            self.assertFalse(pos.counters[start[0] - 1, start[1] - 1])

    def tenth_crisis(self):
        return (
            TEN_SCOUTS
            + """
        17-16 37-31 85-31 40-11 16-17 34-35 31-32 11-7 17-13 43-48 79-80
        39-34 3-5 49-45 122-123 93-125 13-8 35-39 80-36 7-13 8-7 33-22
        """
        )

    def tenth_after_capture(self):
        return (
            self.tenth_crisis()
            + """
        36-51 13-19 23-22 45-24 51-56 19-24 18-23 52-53 56-57 24-29 7-1
        123-129 125-93 1-63 32-37 108-103 63-128 121-127 38-43 128-115 61-110 120-115
        """
        )

    def test_ten_replacement_can_cover_the_open_gate_after_a_withdrawal(self):
        st = list(replay(self.tenth_after_capture(), tenth=True))[-1]
        pos = Position(masked(st))
        self.assertIn([27, 22, 93, [23], []], analysis.gates(pos))
        self.assertNotIn("撤守", str(analysis.alerts(pos, 22, 17)))
        st["board"][24] = ""
        self.assertIn("撤守", str(analysis.alerts(Position(masked(st)), 22, 17)))

    def tenth_locked(self):
        return (
            self.tenth_after_capture()
            + """
        23-18 110-123 115-120 25-22 127-21 93-125 14-13 123-115 113-108 5-1 115-120
        109-114 1-5 120-119 114-113 5-4 129-5 92-95 30-25 71-77 95-46 4-9
        """
        )

    def test_ten_no_reason_to_chase_an_enemy_already_stuck_in_headquarters(self):
        line = self.tenth_locked() + "62-67 34-35 22-17 21-24"
        pos = Position(masked(list(replay(line, tenth=True))[-1]))
        k = list(pos.menu())[ids(pos)[117, 118] - 1]
        review = tools.risk_check(pos, pos.menu(), k)
        self.assertIn("锁死", str(review["风险"]))
        self.assertIn("不能消除", review["复核"])
        self.assertNotIn(118, pos.intruders)
        self.assertIn(
            119, analysis.advice(pos, ids(pos))["已锁死的非旗敌子，无法移动或反击"]
        )

    def test_ten_compare_intercepts_before_the_last_open_entrance(self):
        line = (
            self.tenth_locked()
            + """
        62-67 34-35 22-17 21-24 118-119 18-23 76-115 46-80 9-10 82-83 113-109 13-8 115-113
        """
        )
        st = list(replay(line, tenth=True))[-1]
        pos = Position(masked(st))
        menu = ids(pos)
        rows = analysis.interceptions(pos, menu, analysis.gates(pos))
        self.assertEqual([r[2] for r in rows], [107, 108, 109])
        self.assertIn("连长", rows[0][5])
        self.assertNotIn("连长", rows[1][5])
        self.assertEqual(rows[0][-1], [[112, ["工兵"]]])
        review = tools.risk_check(pos, pos.menu(), list(pos.menu())[menu[107, 112] - 1])
        self.assertIn("可多拦下连长", str(review))
        # Check the hypothetical against adjudication only after deciding what
        # to present. Neither the stronger unit nor its outcome is forced.
        for src, result in ((106, "同归于尽"), (107, "失利")):
            _, (e,) = g.step(st, {"D": (src, 112)})
            self.assertEqual(e["outcome"], result)

    def test_ten_captured_hq_immobilizes_scout_and_changes_the_attack_plan(self):
        pos = Position(masked(list(replay(self.tenth_locked(), tenth=True))[-1]))
        menu = ids(pos)
        info = analysis.advice(pos, menu, tools.advances(pos, menu))
        self.assertIn("57工兵", info["本部永久锁定，不能出动"])
        self.assertIn("119团长", info["本部永久锁定，不能出动"])
        self.assertEqual(info["本部外工兵与炸弹"], ["77炸弹"])
        self.assertIn("缺兵", info)
        self.assertNotIn("最后工兵", info)
        self.assertIn("现有接防", info)
        self.assertEqual(info["突破口"]["首手"], menu[75, 128])
        self.assertEqual(info["突破口"]["其中可能是雷"], [112])
        self.assertIn(
            menu[75, 128],
            [r[0] for r in info["对照走法[编号,棋子,起,终,存活后反击源]"]],
        )

    def test_ten_rescue_clock_does_not_peek_at_partner_or_assume_help(self):
        st = list(replay(self.tenth_crisis(), tenth=True))[-1]
        pos = Position(masked(st))
        (alarm,) = analysis.ally_rescue(pos, ids(pos))
        self.assertEqual(alarm["来敌"], 22)
        self.assertIn("无合法走法", alarm["本手直接拦截"])
        self.assertTrue(alarm["队友能否先动"])
        self.assertFalse(alarm["旗已确认"])
        self.assertIn(23, alarm["队友可能够到（身份及胜负未知）"])
        board = st["board"]
        board[26], board[28] = board[28], board[26]
        pos = Position(masked(st))
        self.assertEqual([alarm], analysis.ally_rescue(pos, ids(pos)))

    def test_ten_attacker_and_listener_use_different_perspectives(self):
        frames = list(replay(TEN_REVEAL, tenth=True))
        command = {
            "react": [
                {"on": "被吃", "speech": "哎，鞋又掉了。"},
                {"on": "互换", "speech": "扯平，谁也没借成。", "expression": "grit"},
            ],
            "listen": [{"on": "被吃", "speech": "怎么又是我？"}],
        }
        combat, listen = table.branches(command, str, masked(frames[49]))
        self.assertEqual(set(combat), {"失利", "同归于尽"})
        self.assertEqual(set(listen), {"被吃"})
        event = frames[50]["log"][0]
        landed = table.landed(event, {"combat": combat, "when": "攻克"}, {}, [])
        self.assertEqual(landed["quip"], "扯平，谁也没借成。")
        self.assertEqual((landed["to"], landed["expression"]), ("B", "grit"))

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
            ("auto", "low", ["off", "medium"]),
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
