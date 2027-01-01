"""Island rules and deterministic round replay. No model calls."""

import json
import unittest
from collections import Counter
from copy import deepcopy

from games.island import engine


SEATS = list("ABCDEFGH")


class Island(unittest.TestCase):
    def setUp(self):
        self.board = engine.create(12, SEATS, 60)
        self.players = self.board["players"]

    def test_rotation_preserves_map_and_moves_start_positions(self):
        rotated = engine.create(12, SEATS[1:] + SEATS[:1], 60)
        self.assertEqual(rotated["nodes"], self.board["nodes"])
        self.assertEqual([rotated["players"][s]["at"] for s in SEATS], [7, 0, 1, 2, 3, 4, 5, 6])
        for n in self.board["nodes"]:
            for target in n["links"]:
                self.assertIn(n["id"], self.board["nodes"][target]["links"])
        with self.assertRaises(ValueError):
            engine.create(1, SEATS[:7], 20)

    def test_observation_never_includes_rival_inventory(self):
        board, _ = engine.step(self.board, {"A": {"kind": "offer", "give": "food"}})
        view = engine.view(board, "B")
        self.assertEqual(view["players"]["B"]["food"], 5)
        self.assertEqual(view["players"]["A"]["offer"]["give"], "food")
        self.assertTrue({"food", "wood", "score", "stat", "lost"}.isdisjoint(view["players"]["A"]))
        view["players"]["A"]["offer"].clear()
        view["nodes"][0]["links"].clear()
        self.assertTrue(board["players"]["A"]["offer"])
        self.assertTrue(board["nodes"][0]["links"])

    def test_action_shapes_and_impossible_moves(self):
        for invalid in [None, [], {}, {"kind": []}, {"kind": "guard", "more": None},
                        {"kind": "raid", "target": "ZZ"}, {"kind": "offer", "give": "gold"},
                        {"kind": "move", "to": True}, {"kind": "move", "to": 1.2}]:
            self.assertFalse(engine.validate(invalid))
        after, _ = engine.step(self.board, {"A": {"kind": "move", "to": 20}, "B": {},
                                            "C": {"kind": "move", "to": 10}})
        self.assertEqual([after["players"][s]["at"] for s in "ABC"], [0, 1, 10])
        self.assertEqual(self.players["C"]["at"], 2)
        self.assertEqual(after["players"]["B"]["food"], 5)

    def test_contested_harvest_splits_limited_supply_before_second_pick(self):
        self.players["B"]["at"] = 0
        self.board["nodes"][0]["food"] = 3
        board, _ = engine.step(self.board, {s: {"kind": "gather"} for s in "AB"})
        self.assertEqual(board["nodes"][0]["food"], 0)
        self.assertEqual(sorted(board["players"][s]["food"] for s in "AB"), [6, 7])
        self.assertEqual(self.board["nodes"][0]["food"], 3)

    def test_market_order_fills_only_once_and_only_after_publication(self):
        for s in "BC":
            self.players[s]["wood"] = 3
        bids = {s: {"kind": "trade", "target": "A"} for s in "BC"}
        offered, _ = engine.step(self.board, dict(bids, A={"kind": "offer", "give": "food"}))
        self.assertEqual(offered["players"]["A"]["trades"], 0)
        sold, _ = engine.step(offered, bids)
        seller = sold["players"]["A"]
        self.assertEqual(len(sold["swaps"]), 1)
        buyer, receiver = sold["swaps"][0]
        self.assertEqual((sold["players"][buyer]["food"], receiver), (7, "A"))
        self.assertEqual((seller["food"], seller["wood"], seller["trades"], seller["offer"]), (1, 3, 1, None))
        self.assertEqual(sorted((sold["players"][s]["food"], sold["players"][s]["wood"])
                                for s in "BC"), [(4, 3), (7, 1)])

    def test_expiry_and_shortage_cancel_offers(self):
        self.players["A"]["wood"] = 2
        board, _ = engine.step(self.board, {"A": {"kind": "offer", "give": "wood"},
                                            "B": {"kind": "offer", "give": "food"}})
        self.assertEqual(board["players"]["A"]["offer"]["until"], 4)
        for _ in range(3):
            board, _ = engine.step(board, {})
        self.assertIsNone(board["players"]["A"]["offer"])
        self.assertIsNone(board["players"]["B"]["offer"])

    def test_raid_respects_position_guard_and_camp(self):
        self.players["B"]["at"] = 0
        self.players["B"]["wood"] = 5
        raid = {"kind": "raid", "target": "B"}
        for action in [{"kind": "guard"}, {"kind": "camp"}, {"kind": "move", "to": 1}]:
            board, _ = engine.step(self.board, {"A": raid, "B": action})
            self.assertEqual(board["players"]["A"]["stolen"], 0)
        board, _ = engine.step(self.board, {"A": raid})
        self.assertEqual(board["players"]["A"]["stolen"], 4)
        self.assertEqual(board["players"]["B"]["lost"], 4)
        self.assertEqual(board["players"]["B"]["food"], 2)

    def test_camp_claims_are_exclusive_and_storm_protection_is_local(self):
        self.board["turn"] = 7
        for s in "AB":
            self.players[s].update(at=2, wood=5)
        self.players["D"].update(camp=1)
        board, _ = engine.step(self.board, {s: {"kind": "camp"} for s in "AB"})
        players = board["players"]
        self.assertEqual([players[s]["camp"] for s in "AB"].count(2), 1)
        self.assertEqual(sorted(players[s]["wood"] for s in "AB"), [0, 3])
        self.assertEqual([players[s]["people"] for s in "ABCD"], [3, 3, 2, 2])
        self.assertEqual(board["nodes"][20]["food"], 12)

    def test_elimination_and_draw(self):
        for p in self.players.values():
            p.update(food=0, people=1)
        board, _ = engine.step(self.board, {})
        self.assertEqual((board["winner"], board["result"]), ("", "无人幸存"))
        self.assertCountEqual(board["ranking"], SEATS)
        board, _ = engine.step(self.board, {"G": {"kind": "gather"}})
        self.assertEqual(board["winner"], "G")
        self.assertEqual(board["ranking"][0], "G")
        with self.assertRaises(ValueError):
            engine.step(board, {})

    def test_bot_round_retains_replay_and_respects_survival_order(self):
        board = self.board
        counts = Counter()
        while not board["result"]:
            old = deepcopy(board)
            moves = {s: engine.bot(board, s) for s in SEATS if board["players"][s]["alive"]}
            self.assertTrue(all(engine.validate(a) for a in moves.values()))
            next_board, log = engine.step(board, moves)
            self.assertEqual(old, board)
            self.assertEqual(engine.step(json.loads(json.dumps(old)), dict(reversed(moves.items()))),
                             (next_board, log))
            board = next_board
            counts.update(board["activity"].values())
            for p in board["players"].values():
                self.assertGreaterEqual(min(p["people"], p["food"], p["wood"]), 0)
        self.assertTrue(all(counts[k] > 0 for k in ("raid", "trade", "camp", "move", "gather")))
        self.assertGreaterEqual(len({p["out"] for p in board["players"].values()}), 3)
        self.assertEqual(board["winner"], board["ranking"][0])
        self.assertIn("风暴", engine.report(board, board["winner"]))
        days = [board["players"][s]["out"] or 61 for s in board["ranking"]]
        self.assertEqual(days, sorted(days, reverse=True))
