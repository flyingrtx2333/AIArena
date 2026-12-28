"""Economic invariants, deterministic replay and the provider boundary."""

import copy
import unittest
from itertools import pairwise
from unittest.mock import patch

from games.tycoon import ai
from games.tycoon import engine as g


class Economy(unittest.TestCase):
    def setUp(self):
        self.st = g.create(0, "ABCD")
        self.a = self.st["players"]["A"]
        self.b = self.st["players"]["B"]

    def move(self, pos, order="A"):
        with patch.object(g, "roll", return_value=pos):
            return g.step(self.st, {"A": order})[0]

    def deed(self, i, owner, level=1):
        self.st["board"][i].update(owner=owner, level=level)
        g.revalue(self.st)

    def test_pair_and_upgrade(self):
        self.deed(2, "A")
        before = copy.deepcopy(self.st)
        st = self.move(1, "B")
        self.assertEqual(before, self.st)
        self.assertEqual(st["players"]["A"]["score"], 1980)
        self.assertEqual([t["rent"] for t in st["board"][1:3]], [144, 144])
        self.deed(1, "A", 2)
        st = self.move(1, "B")
        self.assertEqual(st["players"]["A"]["cash"], 1710)
        self.assertEqual(st["board"][1]["rent"], 522)
        self.deed(1, "A", 3)
        with self.assertRaises(ValueError):
            self.move(1, "B")

    def test_takeover_charges_both_compensation_and_rent(self):
        self.deed(1, "B")
        st = self.move(1, "B")
        self.assertEqual(st["board"][1]["owner"], "A")
        self.assertEqual(st["players"]["A"]["cash"], 1800 - 72 - 270)
        self.assertEqual(st["players"]["B"]["cash"], 1800 + 72 + 270)
        self.assertEqual(st["players"]["B"]["income"], 72)
        self.assertEqual(st["players"]["B"]["plots"], 0)
        self.deed(2, "B")
        with self.assertRaises(ValueError):
            self.move(1, "B")
        self.a["shield"] = True
        st = self.move(1)
        self.assertEqual(st["players"]["B"]["cash"], 1800)
        self.assertFalse(st["players"]["A"]["shield"])

    def test_liquidation_resets_pair_and_shortfall_is_not_minted(self):
        self.deed(1, "A")
        self.deed(2, "A")
        self.deed(4, "B")
        self.a["cash"] = 0
        st = self.move(4)
        self.assertEqual(st["players"]["A"]["cash"], 108 - 84)
        self.assertEqual(st["board"][1]["owner"], "")
        self.assertEqual(st["board"][2]["rent"], 72)
        self.deed(4, "B", 3)
        st = self.move(4)
        self.assertFalse(st["players"]["A"]["alive"])
        self.assertEqual(st["players"]["B"]["income"], 216)
        self.assertEqual(st["players"]["A"]["score"], 0)
        self.assertEqual(st["active"], "B")
        for seat in "CD":
            self.st["players"][seat]["alive"] = False
        self.assertEqual(self.move(4)["winner"], "B")

    def test_wind_and_salary(self):
        self.a.update(tickets=1, pos=26, cash=0)
        st = self.move(1, "C")
        self.assertEqual(st["players"]["A"]["cash"], 480)
        self.assertEqual(st["players"]["A"]["tickets"], 1)
        st = self.move(2, "D")
        self.assertEqual(st["players"]["A"]["cash"], 180)
        self.assertEqual(st["players"]["A"]["pos"], 1)
        self.a["tickets"] = 0
        with self.assertRaises(ValueError):
            self.move(2, "D")

    def test_two_rings_every_roll_and_junction(self):
        self.assertEqual(len(self.st["board"]), 44)
        self.assertEqual(sum(bool(s["price"]) for s in self.st["board"]), 32)
        for pos in range(g.SIZE):
            for n in range(1, 8):
                paths = list(g.routes(self.st, pos, n))
                self.assertEqual(
                    len(paths), 1 + any(i in g.BRIDGES for i in paths[0][:-1])
                )
                for i, path in enumerate(paths):
                    self.assertEqual(path[0], pos)
                    self.assertEqual(len(path), n + 1)
                    switches = [
                        (a, b) for a, b in pairwise(path) if (a < 28) != (b < 28)
                    ]
                    self.assertEqual(len(switches), i)
                    for a, b in switches:
                        self.assertEqual(b, g.BRIDGES[a])
                    for a, b in pairwise(path):
                        if (a, b) not in switches:
                            self.assertEqual(b, {27: 0, 43: 28}.get(a, a + 1))

    def test_bridge_boost_trade_and_replay(self):
        with patch.object(g, "roll", return_value=4):
            menu = g.choices(self.st)
            self.assertNotIn("E", menu)
            self.assertEqual(menu["G"]["path"], [0, 1, 2, 3, 4, 30])
            self.assertEqual(menu["C"]["path"], [0, 1, 2, 3, 4, 5])
        st = self.move(4, "H")
        self.assertEqual(st["players"]["A"]["tickets"], 1)
        self.assertEqual(st["board"][30]["owner"], "A")
        self.assertEqual(st["players"]["A"]["cash"], 1500)
        self.a.update(pos=33, tickets=0)
        self.assertEqual(self.move(3, "E")["log"][0]["path"], [33, 34, 11, 12])
        self.a.update(pos=42)
        self.assertEqual(self.move(4, "E")["players"]["A"]["cash"], 2280)
        self.a.update(pos=43)
        self.assertEqual(self.move(1)["players"]["A"]["cash"], 2080)
        self.assertEqual(self.move(1)["players"]["A"]["tickets"], 1)
        self.deed(30, "A")
        self.assertTrue(self.move(2, "B")["board"][29]["pair"])
        self.assertEqual(ai.practice(1, "F")["frames"][0]["events"][0]["pos"], 30)

    def test_classic_frames_stay_on_the_coast(self):
        st = g.create(0, "ABCD", classic=True)
        del st["bridges"]
        with patch.object(g, "roll", return_value=6):
            self.assertEqual(set(g.choices(st)), set("ABCD"))
            st, _ = g.step(st, {"A": "B"})
        self.assertEqual(len(st["board"]), 28)
        self.assertEqual(st["players"]["A"]["pos"], 6)
        self.assertEqual(
            len(
                ai.practice(2026, "BBBBDACAADB", classic=True)["frames"][-1]["state"][
                    "board"
                ]
            ),
            28,
        )

    def test_settlement_tie_and_no_postgame_moves(self):
        self.st.update(active="D", round=20, turn=79)
        with patch.object(g, "roll", return_value=2):
            st, _ = g.step(self.st, {"D": "A"})
        self.assertEqual(st["result"], "平局")
        self.assertEqual(g.choices(st), {})
        with self.assertRaises(ValueError):
            g.step(st, {"A": "A"})

    def test_private_practice(self):
        trail = "BBBBDACAADB"
        result = ai.practice(2026, trail)
        self.assertEqual(ai.practice(2026, trail), result)
        self.assertEqual([x["turn"] for x in result["frames"]], [41, 42, 43, 44])
        self.assertEqual(result["frames"][-1]["state"]["active"], "A")
        for args in [
            (10**9, ""),
            (0, "AAA!"),
            (-1, "A"),
            (1, "A" * 21),
            (2026, "D" * 20),
        ]:
            with self.assertRaises(ValueError):
                ai.practice(*args)

    def test_simulations(self):
        for seats in ("AB", "ABCD"):
            for seed in range(24):
                st = g.create(seed, seats, len(seats) * 20)
                first = st["active"]
                self.assertEqual(first, seats[seed % len(seats)])
                while not st["result"]:
                    seat = st["active"]
                    self.assertTrue(st["players"][seat]["alive"])
                    self.assertLess(st["turn"], st["max_turns"])
                    menu = g.choices(st)
                    key = ai.best_move(st, menu)
                    st, events = g.step(st, {seat: key})
                    self.assertEqual(st["log"][0], events[0])
                    for s, p in st["players"].items():
                        self.assertGreaterEqual(p["cash"], 0)
                        self.assertIn(p["tickets"], range(4))
                        deeds = [x for x in st["board"] if x["owner"] == s]
                        self.assertEqual(len(deeds), p["plots"])
                        self.assertEqual(
                            p["score"], p["cash"] + sum(g.value(t) for t in deeds)
                        )
                        if not p["alive"]:
                            self.assertEqual(p["score"], 0)


class Decisions(unittest.TestCase):
    @patch("aiarena.models.connections.settings", return_value={"budget": 4096, "mode": "auto"})
    @patch("aiarena.models.connections.token_for", return_value="")
    @patch("aiarena.models.connections.chat")
    def test_only_active_seat_calls_and_metered_fallback(self, chat, token, settings):
        st = g.create(1, "ABCD")
        config = {"models": {"B": "test|model"}}
        with patch.object(g, "roll", return_value=1):
            chat.return_value = ("D", {"prompt_tokens": 45, "completion_tokens": 1})
            rows = ai.decide_turn(st, config)
            self.assertEqual(list(rows), ["B"])
            self.assertEqual(rows["B"]["action"], "D")
            self.assertEqual(rows["B"]["input_tokens"], 45)
            self.assertEqual(chat.call_args.args[4], 256)
            chat.return_value = ("Z", {"prompt_tokens": 40, "completion_tokens": 1})
            fallback = ai.decide_turn(st, config)["B"]
            self.assertIn("本地接管", fallback["failed"])
            self.assertIn(fallback["action"], g.choices(st))
            self.assertEqual(fallback["input_tokens"], 40)
        st["players"]["B"]["tickets"] = 0
        with patch.object(g, "roll", return_value=3):
            forced = ai.decide_turn(st, config)["B"]
        self.assertTrue(forced["forced"])
        self.assertEqual(forced["response"], "")
        self.assertEqual(settings.call_count, 2)
        self.assertEqual(chat.call_count, 2)
        self.assertEqual(token.call_count, 2)
