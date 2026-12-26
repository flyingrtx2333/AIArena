"""Rules, hidden information, session isolation and agent fallbacks."""

import copy
import json
import unittest
from unittest.mock import patch

from games.junqi import ai, practice
from games.junqi import engine as g


def scenario(pieces):
    st = g.create(0)
    st["board"] = [pieces.get(i, "") for i in range(len(g.POINTS))]
    for seat, p in st["players"].items():
        p["count"] = sum(x.startswith(seat) for x in st["board"])
        p["alive"] = p["count"] > 0
    return st


class Rules(unittest.TestCase):
    def test_layout_and_map(self):
        self.assertEqual(len(set(g.POINTS)), 129)
        self.assertEqual(len(g.CAMPS), 20)
        self.assertEqual(len(g.HQ), 8)
        for graph in (g.RAIL, g.ROAD):
            for i, ns in enumerate(graph):
                self.assertEqual(len(ns), len(set(ns)))
                for n in ns:
                    self.assertIn(i, graph[n])
        for seed in range(32):
            st = g.create(seed)
            self.assertEqual(st, g.create(seed))
            self.assertEqual(st["active"], g.SEATS[seed % 4])
            for k, s in enumerate(g.SEATS):
                g.validate([st["board"][i + 30 * k][1:] for i in g.SLOTS])
                self.assertTrue(g.moves(dict(st, active=s)))
            self.assertFalse(any(st["board"][i] for i in g.CAMPS))

    def test_invalid_setup(self):
        army = [g.create(1)["board"][i][1:] for i in g.SLOTS]
        for kind in ("地雷", "炸弹", "旗"):
            bad = army.copy()
            i = bad.index(kind)
            bad[0], bad[i] = bad[i], bad[0]
            with self.assertRaises(ValueError):
                g.validate(bad)
        for bad in (None, army[:-1], ["司令"] * 25, [{}] * 25):
            with self.assertRaises(ValueError):
                g.validate(bad)

    def test_straight_arc_and_switch(self):
        board = scenario({20: "A军长"})["board"]
        options = g.destinations(board, 20)
        self.assertEqual(options[54], [20, 15, 10, 5, 0, 34, 39, 44, 49, 54])
        self.assertIn(84, options)
        self.assertNotIn(124, options)
        board[20] = "A工兵"
        self.assertIn(124, g.destinations(board, 20))
        board[15], board[21] = "C工兵", "B连长"
        options = g.destinations(board, 20)
        self.assertNotIn(15, options)
        self.assertNotIn(124, options)
        self.assertIn(21, options)
        self.assertNotIn(22, options)

    def test_camp_and_headquarters(self):
        b = scenario({0: "A排长", 26: "A师长", 24: "A地雷"})["board"]
        self.assertIn(6, g.destinations(b, 0))
        b[6] = "D军长"
        self.assertNotIn(6, g.destinations(b, 0))
        self.assertIn(0, g.destinations(b, 6))
        self.assertIn(12, g.destinations(b, 6))
        self.assertFalse(g.destinations(b, 26))
        self.assertFalse(g.destinations(b, 24))

    def test_battle_and_reveal(self):
        for a, d, w in [
            ("工兵", "地雷", 1),
            ("工兵", "军长", -1),
            ("司令", "地雷", -1),
            ("师长", "师长", 0),
            ("排长", "工兵", 1),
            ("工兵", "炸弹", 0),
            ("炸弹", "地雷", 0),
            ("炸弹", "旗", 0),
        ]:
            self.assertEqual(g.duel(a, d), w)
        st = scenario(
            {
                0: "A司令",
                34: "B司令",
                26: "A旗",
                56: "B旗",
                30: "B工兵",
                60: "C排长",
                90: "D连长",
            }
        )
        before = copy.deepcopy(st)
        after, events = g.step(st, {"A": [0, 34]})
        self.assertEqual(before, st)
        self.assertEqual(events[0]["reveal"], ["A", "B"])
        self.assertEqual(g.view(after, "C")["board"][26], "A旗")
        self.assertEqual(g.view(after, "C")["board"][56], "B旗")
        self.assertEqual(g.view(after, "C")["board"][30], "B?")
        self.assertEqual(after["quiet"], 0)

    def test_flag_removal_and_allied_victory(self):
        st = scenario(
            {
                55: "A炸弹",
                56: "B旗",
                30: "B排长",
                60: "C工兵",
                115: "C军长",
                116: "D旗",
                90: "D营长",
            }
        )
        st, events = g.step(st, {"A": [55, 56]})
        self.assertEqual(events[0]["out"], {"B": "军旗被夺"})
        self.assertFalse(any(st["board"][i] for i in (30, 55, 56)))
        self.assertEqual(st["active"], "C")
        st, _ = g.step(st, {"C": [115, 116]})
        self.assertEqual(st["winner"], "A,C")
        self.assertFalse(g.moves(st))

    def test_no_moves_and_draw(self):
        st = scenario({0: "A团长", 56: "B旗", 60: "C排长", 90: "D营长"})
        st, events = g.step(st, {"A": [0, 6]})
        self.assertEqual(events[0]["out"], {"B": "无棋可走"})
        self.assertEqual(st["active"], "C")
        st["quiet"] = 69
        st, _ = g.step(st, {"C": [60, 66]})
        self.assertIn("70", st["result"])
        self.assertFalse(st["winner"])

    def test_illegal_actions(self):
        st = g.create(0)
        for move in (
            None,
            [0],
            [-1, 0],
            [True, 0],
            [0, 0],
            [30, 36],
            [0, 255],
            ["0", 6],
        ):
            with self.assertRaises(ValueError):
                g.step(st, {"A": move})


class Privacy(unittest.TestCase):
    def test_other_ranks_do_not_change_decision(self):
        st = g.create(0)
        other = copy.deepcopy(st)
        board = other["board"]
        for i in range(30, 120):
            if board[i] and board[i][1:] != "旗":
                board[i] = board[i][0] + "司令"
        self.assertEqual(g.view(st, "A"), g.view(other, "A"))
        self.assertEqual(ai.best_move(st), ai.best_move(other))
        with (
            patch.object(
                ai.connections, "chat", return_value=("Z", {"prompt_tokens": 34})
            ) as chat,
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections, "settings", return_value={"budget": 128, "mode": "off"}
            ),
        ):
            d = ai.decide_turn(st, {"models": {"A": "test|mock"}})["A"]
        self.assertTrue(d["failed"])
        self.assertEqual(d["input_tokens"], 34)
        self.assertEqual(tuple(d["action"]), ai.best_move(st))
        prompt = json.dumps(chat.call_args.kwargs["messages"], ensure_ascii=False)
        for seat in "BCD":
            for kind in g.ARMY:
                self.assertNotIn(seat + kind, prompt)

    def test_practice_rejects_leaks_and_repeats(self):
        new = practice.play({"action": "new"})
        token = new["token"]
        st = new["frames"][0]
        self.assertNotIn("seed", st)
        self.assertEqual(sum(s.endswith("?") for s in st["board"]), 75)
        self.assertFalse(new["legal"])
        with self.assertRaises(ValueError):
            practice.play({"action": "resume", "token": "absent"})
        pieces = [st["board"][i][1:] for i in g.SLOTS]
        started = practice.play({"action": "start", "pieces": pieces, "token": token})
        a = next(iter(started["legal"]))
        b = next(iter(started["legal"][a]))
        request = {"action": "move", "token": token, "move": [a, b], "turn": 0}
        with patch.object(ai.connections, "chat", side_effect=AssertionError):
            data = practice.play(request)
        self.assertEqual([f["turn"] for f in data["frames"]], [1, 2, 3, 4])
        for frame in data["frames"]:
            self.assertTrue(
                all(
                    not p or p[0] == "A" or p[1:] in ("?", "旗") for p in frame["board"]
                )
            )
        with self.assertRaises(ValueError):
            practice.play(request)
        self.assertEqual(
            practice.play({"action": "resume", "token": token})["frames"][0],
            data["frames"][-1],
        )

    def test_complete_local_games(self):
        for seed in range(8):
            st = g.create(seed, max_turns=200)
            while not st["result"]:
                st, _ = g.step(st, {st["active"]: ai.best_move(st)})
                for s in g.SEATS:
                    p = st["players"][s]
                    self.assertEqual(
                        p["count"], sum(x.startswith(s) for x in st["board"])
                    )
                    self.assertEqual(p["alive"], s + "旗" in st["board"])
            self.assertLessEqual(st["turn"], 200)
            self.assertIn(st["winner"], ("A,C", "B,D", ""))
