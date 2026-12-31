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
