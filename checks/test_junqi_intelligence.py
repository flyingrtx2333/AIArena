"""Replay the old mine incident and a new counterattack from moves alone."""

import re
import unittest
from copy import deepcopy

from games.junqi import engine as g
from games.junqi import facts, marks, memory, player
from games.junqi.formations import OPENINGS, mirror
from games.junqi.tactics import Board, possible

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
        a, b = Board(left), Board(right)
        self.assertEqual(
            player.move_event(a, a.menu(), []), player.move_event(b, b.menu(), [])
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

    def test_private_plan_and_losses_after_a_counter_and_no_audit_in_public_view(self):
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
        self.assertEqual(v["plan"], "军长接着压进去")
        self.assertIn("已折损", v["last_execution"][2])
        self.assertEqual(v["losses"][10], "军长")
        self.assertNotIn("audit", v["notes"])
        self.assertNotIn("_books", g.view(st, "A"))

    def test_front_row_bomb_exclusion_outlasts_the_battle_log(self):
        pos = Board(masked(self.frames[21]))
        data = player.move_event(pos, pos.menu(), [])
        # 3 -> 7 on ply 5 is gone from the log. 18 -> 13 could still be a bomb.
        self.assertFalse(any(7 in (row["起"], row["终"]) for row in facts.recent(pos.view)))
        self.assertIn("7无炸", data["已动敌子"])
        self.assertIn(13, data["已动敌子"])

    def test_complete_menu_and_masked_evidence_through_three_match_histories(self):
        # The compact menu must cover even long engineer routes and the last few pieces.
        for history, tenth in ((SIX, False), (THROUGH_RACE, False), (TEN_SCOUTS, True)):
            for state in replay(history, tenth=tenth):
                if state["result"]:
                    continue
                pos = Board(masked(state))
                data = player.move_event(pos, pos.menu(), [])
                self.assertEqual(len(data["时间线"]), min(10, state["turn"]))
                menu = {}
                for group, moves in data["合法行动"].items():
                    src = int(re.search(r"\d+$", group)[0]) - 1
                    self.assertEqual(group, facts.own_piece(pos, src) + str(src + 1))
                    for entry in moves.split():
                        key, item = entry.split("=")
                        match = re.fullmatch(r"(\d+)(.*)", item.partition("〔")[0])
                        self.assertIsNotNone(match)
                        n, dst = int(key), int(match[1]) - 1
                        self.assertNotIn(n, menu)
                        menu[n] = (src, dst)
                        outcome = match[2].partition("（")[0]
                        self.assertEqual("本(永锁)" in outcome, dst in g.HQ)
                        if dst in g.HQ:
                            self.assertEqual(outcome.startswith("假本"), "旗" not in pos.enemy.get(dst, ()))
                            outcome = outcome.split("(永锁)")[1]
                        if dst in g.CAMPS:
                            self.assertEqual(outcome, "行营")
                        elif not state["board"][dst]:
                            self.assertEqual(outcome, "")
                        else:
                            def result(rank, attacker=state["board"][src][1:]):
                                if rank == "旗":
                                    return "夺旗"
                                duel = g.duel(attacker, rank)
                                return {-1: "败", 0: "同灭", 1: "胜"}[duel]

                            labels = set(outcome.removeprefix("必").split("或"))
                            self.assertIn(result(state["board"][dst][1:]), labels)
                            self.assertEqual(labels, {result(r) for r in pos.enemy[dst]})
                legal = sorted(
                    (a, b) for a, paths in g.moves(state).items() for b in paths
                )
                self.assertEqual(menu, dict(enumerate(legal, 1)))
                for cell, evidence in data.get("暗子", {}).items():
                    i = int(cell) - 1
                    self.assertTrue(pos.board[i].endswith("?"))
                    ranks = evidence["候选"]
                    self.assertIn(facts.SYMBOL[state["board"][i][1:]], ranks)
                flags = set()
                for side, cell, certainty, wing in data["军旗"]:
                    self.assertEqual(wing, "左翼" if cell % 30 == 27 else "右翼")
                    i = cell - 1
                    self.assertEqual(side, g.NAMES[pos.board[i][0]])
                    self.assertIn("旗", possible(pos.view, i))
                    self.assertIn(certainty, ("确定", "可能"))
                    if certainty == "确定":
                        self.assertEqual(state["board"][i][1:], "旗")
                        self.assertEqual(possible(pos.view, i), ("旗",))
                    flags.add(i)
                self.assertTrue(
                    all(
                        i in flags
                        for i, x in enumerate(state["board"])
                        if x.endswith("旗")
                    )
                )
