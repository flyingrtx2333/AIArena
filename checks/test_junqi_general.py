"""Private inference contracts. No weights or model providers required."""

import os
import unittest
from unittest.mock import Mock, patch

from games.junqi import ai, deployment, engine as g, general, multiplayer, room, thinking

MODELS = dict.fromkeys(g.SEATS, "openai|gpt-6-luna")


@patch.dict(os.environ, ORBIT_JUNQI_POLICY="unused")
class GeneralTests(unittest.TestCase):
    def test_mask_and_rotation(self):
        for seed in range(4):
            state = g.create(seed)
            seat = state["active"]
            view = g.command_view(state, seat)
            legal = g.moves(view)
            moves = sorted((a, b) for a, paths in legal.items() for b in paths)
            data = general.inputs(view, legal, moves)
            self.assertEqual(data["moves"].shape, (1, len(moves), 3))
            board = data["board"][0]
            self.assertEqual(board[0, 0], 1)
            self.assertFalse(board[board[:, 0] > 1, 1].any())
            view["board"] = state["board"]
            with self.assertRaises(ValueError):
                general.inputs(view, legal, moves)

    def test_private_evidence_and_reverse_follow_the_actual_menu(self):
        state = g.create(17)
        seat = state["active"]
        legal = g.moves(state)
        moves = [(a, b) for a, paths in legal.items() for b in paths]
        src, dst = moves[-1]
        # Old rooms may have partial journals. Do not feed speech or other losses.
        state["_journal"] = [[1, seat, dst, src, "", "行军", "测试发言"]]
        state["_losses"] = {who: [[1, "工兵" if who == seat else "司令"]] for who in g.SEATS}
        view = general.observe(state)
        self.assertEqual(view["journal"], [[1, seat, dst, src, "", "行军"]])
        self.assertEqual(view["losses"], [[1, "工兵"]])
        data = general.inputs(view, legal, moves)
        self.assertEqual(data["reverse"].tolist(), [[0] * (len(moves) - 1) + [1]])
        self.assertEqual(data["ranks"].shape, (1, 129))
        self.assertEqual(data["lines"].shape[:3], (1, len(moves), 2))
        self.assertNotIn("ranks", view)
        state.pop("_journal")
        old = general.inputs(general.observe(state), legal, moves)
        self.assertFalse(old["reverse"].any())

    def test_lines_distinguish_blockers_turns_and_vacated_origin(self):
        board = [""] * 129
        for i in (0, 1, 2, 6, 121):
            board[i] = "B?"
        rot = list(range(129))
        contacts = general._contacts(board, 0, 0, rot)
        self.assertIn(1 + 1, contacts)
        self.assertNotIn(2 + 1, contacts)
        self.assertIn(6 + 1, contacts)
        self.assertIn(121 + 1 + 129, contacts)
        self.assertNotIn(121 + 1, contacts)
        opened = general._contacts(board, 0, 1, rot)
        self.assertIn(2 + 1, opened)
        self.assertNotIn(1 + 1, opened)

    def test_hidden_deployments_do_not_change_inputs(self):
        import numpy as np

        for seat in g.SEATS:
            state = g.create(12)
            state["active"] = seat
            other = g.create(105)["board"]
            view = general.observe(state)
            legal = g.moves(view)
            moves = list(ai.menu_for(view).values())
            first = general.inputs(view, legal, moves)
            state["board"] = [
                p if p.startswith(seat) else other[i] for i, p in enumerate(state["board"])
            ]
            second = general.inputs(general.observe(state), legal, moves)
            for key in first:
                np.testing.assert_array_equal(first[key], second[key], err_msg=key)

    def test_version_in_replay_and_policy_error(self):
        self.assertEqual(general.MODEL, "local|junqizero-general-1.3")
        self.assertEqual(general.LABEL, "军长1.3")
        self.assertEqual(room.pause_reason(g.create(0), "A", "policy"), "南军军长1.3 暂不可用，棋局已保留")
        with patch.object(general, "choose", return_value=1):
            row = ai.decide_turn(g.create(0), {"models": MODELS})["A"]
        self.assertEqual(row["audit"]["effort"], general.LABEL)
        self.assertTrue(row["reason"].startswith(general.LABEL))

    def test_no_llm_for_setup_moves_or_study(self):
        with patch.object(ai, "agent_chat", side_effect=AssertionError), patch.object(
            general, "choose", return_value=2
        ) as pick:
            s = g.create(7, deploying=True)
            rows = deployment.decide(s, {"models": MODELS})
            s, _ = deployment.settle(s, {k: v["action"] for k, v in rows.items()})
            self.assertEqual(s["board"], g.create(7)["board"])
            self.assertFalse(thinking.enabled({"matchTag": "test"}))
            for model in ("local", MODELS["A"]):
                s = room.begin(g.SEATS)
                lineup = dict.fromkeys(g.SEATS, model)
                s = room.resolve(s, {k: room.bot(s, task, lineup)[0]
                                     for k, task in room.pending(s, {}).items()})
                action, row = room.bot(s, ("A", "move", {}), lineup)
                self.assertEqual(row["decision_model"], general.MODEL)
                self.assertEqual(row["requests"], [])
                self.assertEqual(action["move"], list(list(ai.menu_for(g.command_view(s, "A")).values())[1][:2]))
            self.assertEqual(pick.call_count, 2)

    def test_no_fallback_on_bad_model(self):
        with patch.object(general, "choose", side_effect=ValueError), self.assertLogs(ai.__name__):
            answer, row = room.bot(g.create(0), ("A", "move", {}), MODELS)
        self.assertIsNone(answer)
        self.assertEqual(row["failure_kind"], "policy")

    def test_meter_local_instead_of_speaker(self):
        from contextlib import nullcontext

        service = Mock()
        s = g.create(0)
        with patch.object(multiplayer.room_usage, "scope", return_value=nullcontext()), patch.object(
            general, "choose", return_value=1
        ):
            answer, row = multiplayer.bot(service, {"state": s}, ("A", "move", {}), MODELS)
        self.assertIsNone(row)
        self.assertIn("move", answer)
        service.meter.assert_called_once()
        self.assertEqual(service.meter.call_args.args[1], general.MODEL)
