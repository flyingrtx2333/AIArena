"""A guess belongs to one observer, one living piece and one replay frame."""

import json
import os
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import MODELS, scenario
from games.junqi import ai, marks, memory, player, room
from games.junqi import engine as g


class PieceMarks(unittest.TestCase):
    def test_imported_arena_replay_infers_at_each_step_without_changing_archived_frames(
        self,
    ):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        mid = manager.create(0, MODELS)
        initial = dict(scenario({0: "A师长", 5: "A司令", 34: "B军长"}), phase="play")
        after, _ = g.step(initial, {"A": [0, 34]})
        moved, _ = g.step(after, {"B": [34, 0]})
        states = [json.dumps(g.public_state(st)) for st in (initial, after, moved)]
        with manager.db:
            manager.db.executemany(
                "INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,?,?,'[]')",
                [(mid, i, st) for i, st in enumerate(states)],
            )
        expected = {"ranks": ["军长", "司令"], "inferred": True}
        with patch.object(g, "_track_survivor", wraps=g._track_survivor) as track:
            self.assertEqual(manager.frame(mid, 1)["marks"], {"A": {34: expected}})
            self.assertEqual(manager.frame(mid, 2)["marks"], {"A": {0: expected}})
            self.assertEqual(manager.frame(mid, 1)["marks"], {"A": {34: expected}})
            self.assertEqual(track.call_count, 2)
        self.assertEqual(manager.frame(mid, 0)["marks"], {})
        saved = manager.db.execute(
            "SELECT state FROM frames WHERE match_id=? ORDER BY turn", (mid,)
        )
        self.assertEqual([row[0] for row in saved], states)

    def test_same_evidence_despite_different_hidden_ranks(self):
        def clash(rank):
            st = scenario({0: "A师长", 5: "A司令", 34: "B" + rank})
            return g.step(st, {"A": [0, 34]})[0]

        state = clash("军长")
        human = room.view(state, "A")
        self.assertEqual(human, room.view(clash("司令"), "A"))
        self.assertEqual(human["board"][34], "B?")
        self.assertEqual(human["marks"], {})
        self.assertEqual(human["markHints"][34]["possible"], ["军长", "司令"])
        self.assertEqual(room.view(state, "C")["markHints"][34]["losses"], [])
        self.assertEqual(
            marks.replay(state),
            {"A": {34: {"inferred": True, "ranks": ["军长", "司令"]}}},
        )
        marks.edit(state, "A", {"piece": "B34", "ranks": ["军长"]})
        moved, _ = g.step(state, {"B": [34, 0]})
        self.assertEqual(room.view(moved, "A")["marks"], {0: {"ranks": ["军长"]}})
        self.assertNotIn("_marks", g.public_state(state))
        self.assertEqual(room.view(moved, "C")["marks"], {})
        # The open menu still refers to the original piece after another move.
        marks.edit(moved, "A", {"piece": "B34", "ranks": ["司令"]})
        self.assertEqual(room.view(moved, "A")["marks"][0]["ranks"], ["司令"])
        moved["active"] = "A"
        taken, _ = g.step(moved, {"A": [5, 0]})
        self.assertEqual(room.view(taken, "A")["marks"], {})
        with self.assertRaises(ValueError):
            marks.edit(taken, "A", {"piece": "B34", "ranks": ["司令"]})

    def test_only_surviving_token_keeps_a_mark(self):
        for rank, expected in [("军长", ["司令"]), ("排长", ["地雷"]), ("炸弹", [])]:
            state = scenario({0: "A" + rank, 34: "B师长"})
            for key, label in [("A0", "司令"), ("B34", "地雷")]:
                marks.edit(state, "C", {"piece": key, "ranks": [label]})
            before = deepcopy(state)
            after, _ = g.step(state, {"A": [0, 34]})
            self.assertEqual(before, state)
            self.assertEqual(
                room.view(after, "C")["marks"],
                {34: {"ranks": expected}} if expected else {},
            )

    def test_invalid_edits_reveals_and_elimination(self):
        state = scenario({0: "A司令", 34: "B司令"})
        for ranks in [None, "司令", ["司令", "司令"], [[]], ["军"], list(g.RANKS)]:
            with self.assertRaises(ValueError):
                marks.edit(state, "A", {"piece": "B34", "ranks": ranks})
        for key in ("A0", "B120", "C125", None, {}):
            with self.assertRaises(ValueError):
                marks.edit(state, "A", {"piece": key, "ranks": ["旗"]})
        marks.edit(state, "A", {"piece": "B56", "ranks": ["旗"]})
        after, _ = g.step(state, {"A": [0, 34]})
        self.assertEqual(room.view(after, "A")["board"][56], "B旗")
        self.assertEqual(room.view(after, "A")["marks"], {})
        state = scenario({55: "A工兵"})
        marks.edit(state, "C", {"piece": "B30", "ranks": ["军长"]})
        after, _ = g.step(state, {"A": [55, 56]})
        self.assertEqual(room.view(after, "C")["marks"], {})

    def test_ai_final_order_marks_and_player_change(self):
        state = dict(g.create(0), phase="play")
        model = MODELS["A"]
        with (
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            ),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch(
                "aiarena.models.connections.chat",
                return_value=(
                    '{"tool":"play","reason":"我先动","move":1,"mind":["标 59 军/司","标 35 错误","标 2 排长"]}',
                    {},
                ),
            ),
        ):
            answer, row = room.bot(state, ("A", "move", {}), MODELS)
        self.assertFalse(row["failed"])
        self.assertNotIn("_marks", state)
        state = json.loads(json.dumps(room.resolve(state, {"A": answer})))
        state["active"] = "A"
        view = memory.project(state, "A", model)
        self.assertEqual(view["marks"], {58: {"ranks": ["军长", "司令"]}})
        self.assertNotIn("标", view["notes"])
        from games.junqi.tactics import Board

        tools = player.move_tools(Board(view), ai.menu_for(view))
        recall = next(tool.invoke for tool in tools if tool.name == "recall")
        self.assertEqual(recall({})["当前疑标"], {59: "军司"})
        self.assertEqual(memory.project(state, "B", model)["marks"], {})
        self.assertEqual(memory.project(state, "A", "new")["marks"], {})
        marks.apply_orders(state, "A", [("标", "59 清除")])
        self.assertEqual(memory.project(state, "A", model)["marks"], {})
