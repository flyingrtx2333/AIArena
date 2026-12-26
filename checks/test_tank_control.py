"""Model seats must never use engine decisions, including after an interrupted turn."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from games.arcade import TurnPaused
from games.tank import ai, engine, ricochet, tactics


class TankControlTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(
            patch.dict(os.environ, ORBIT_TANK_DB=str(Path(tmp.name) / "game.db"))
        )
        from games.tank.runner import TankManager

        self.manager = TankManager()
        self.addCleanup(self.manager.db.close)
        self.models = {"A": "demo|blue", "B": "demo|red"}
        self.mid = self.manager.create(735939, self.models)
        self.state = self.manager.frame(self.mid, 0)["state"]
        self.enterContext(patch.object(ai.connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(ai.connections, "chat"))
        self.local = self.enterContext(
            patch.object(tactics.Options, "choose", side_effect=AssertionError)
        )
        self.enterContext(
            patch.object(ai, "choose_heuristic", side_effect=AssertionError)
        )

    def step(self, mgr):
        mgr.control({"action": "step"})
        # Run the production loop synchronously until it goes idle.
        with (
            patch.object(mgr.lock, "wait", side_effect=StopIteration),
            self.assertRaises(StopIteration),
        ):
            mgr._loop()
        self.assertFalse(mgr.status["busy"])
        self.assertFalse(mgr.status["running"])

    def test_new_match_rules_are_independent_of_the_selected_replay(self):
        rules = self.manager.status_payload()["new_match_rules"]
        self.assertEqual(rules["max_bounces"], 10)
        self.assertEqual(rules["shell_speed"], 2.6)
        self.assertEqual(rules["accelerate_after"], 10)
        self.assertEqual(rules["speed_step"], 0.2)
        self.assertEqual(rules["speed_cap"], 4.6)
        self.assertTrue(rules["subtick_hits"])
        for key, value in rules.items():
            self.assertEqual(self.state[key], value)
        rules["max_bounces"] = 99
        mid = self.manager.create(8842, self.models)
        self.assertEqual(self.manager.frame(mid, 0)["state"]["max_bounces"], 10)

    def test_invalid_replies_pause_then_only_the_missing_player_retries_after_restart(
        self,
    ):
        def answer(platform, token, model, *args, **kwargs):
            return (
                "方案三" if model == "blue" else "无法判断方案编号。",
                {
                    "prompt_tokens": 100,
                    "completion_tokens": 5,
                    "prompt_tokens_details": {"cached_tokens": 20},
                },
            )

        self.chat.side_effect = answer
        self.step(self.manager)
        self.assertIn("B 指令无效", self.manager.status["error"])
        self.assertEqual(self.manager.match_info(self.mid)["latest"], 0)
        with self.assertRaises(ValueError):
            self.manager.frame(self.mid, 1)
        self.assertEqual(self.manager.frame(self.mid, 0)["state"], self.state)
        rows = self.manager.calls(self.mid)
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(row["turn"] == 1 for row in rows))
        self.assertEqual(sum(bool(row["failed"]) for row in rows), 2)
        self.assertFalse(
            any("move" in json.loads(row["response"]) for row in rows if row["failed"])
        )

        resumed = type(self.manager)()
        self.addCleanup(resumed.db.close)
        self.chat.reset_mock()
        self.chat.side_effect = None
        self.chat.return_value = (
            "方案二",
            {"prompt_tokens": 50, "completion_tokens": 3},
        )
        self.step(resumed)
        self.assertEqual(resumed.status["error"], "")
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2], "red")
        opts = tactics.turn_options(self.state)
        expected, _ = ricochet.step(
            self.state, {"A": opts["A"].parse("3"), "B": opts["B"].parse("2")}
        )
        self.assertEqual(resumed.frame(self.mid, 1)["state"], expected)
        usage = resumed.listing()[0]["usage"]
        self.assertEqual(
            (usage["count"], usage["failed"], usage["tokens"], usage["cached"]),
            (4, 2, 368, 60),
        )
        self.local.assert_not_called()

    def test_pending_decisions_are_bound_to_their_match_turn_and_model(self):
        self.chat.return_value = ("3", {})
        actions, _ = self.manager._collect_turn(
            self.mid, self.state, {"models": self.models}
        )
        self.assertTrue(actions["A"])
        self.assertFalse(self.manager._pending(self.mid, 2, self.models))
        self.assertFalse(self.manager._pending(self.mid + 1, 1, self.models))
        self.chat.reset_mock()
        self.chat.return_value = ("1", {})
        changed = dict(self.models, A="demo|replacement")
        again, _ = self.manager._collect_turn(self.mid, self.state, {"models": changed})
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2], "replacement")
        self.assertNotEqual(actions["A"], again["A"])
        self.assertEqual(actions["B"], again["B"])

    def test_auth_error_does_not_retry_or_leak_details(self):
        self.chat.side_effect = ai.connections.PlatformError(
            "http", "private detail", 401
        )
        decision = ai._decide_seat(self.state, "A", "demo|blue")
        self.chat.assert_called_once()
        self.assertIn("401", decision["failed"])
        self.assertNotIn("private detail", str(decision))
        self.assertIsNone(decision["action"])

    def test_timeout_and_truncation_cannot_force_a_partial_move(self):
        self.chat.side_effect = [TimeoutError(), ("1", {"_finish": "length"})]
        result = ai._decide_seat(self.state, "A", "demo|blue")
        self.assertEqual(self.chat.call_count, 2)
        self.assertTrue(result["failed"])
        self.assertIsNone(result["action"])
        self.local.assert_not_called()

    def test_missing_seat_and_malformed_models_are_not_local(self):
        for key in [None, "", "unknown", "|bad", "demo|"]:
            result = ai._decide_seat(self.state, "A", key)
            self.assertTrue(result["failed"])
            self.assertIsNone(result["action"])
        self.chat.assert_not_called()
        with (
            patch.object(self.manager, "decide_turn", return_value={}),
            self.assertRaises(TurnPaused),
        ):
            self.manager._collect_turn(self.mid, self.state, {"models": self.models})
        self.local.assert_not_called()

    def test_classic_mode_invalid_action_is_not_replaced_by_hold(self):
        state = engine.new_state(735939)
        self.chat.return_value = ('{"action":"unknown"}', {})
        result = ai._decide_seat(state, "A", "demo|blue")
        self.assertIsNone(result["action"])
        self.assertTrue(result["failed"])
        with self.assertRaises(ValueError):
            self.manager.simulate(state, {})

    def test_explicit_local_player_is_allowed_but_cannot_help_a_model(self):
        self.local.side_effect = None
        self.local.return_value = {
            "move": 10,
            "aim": None,
            "fire": False,
            "plan": "本地",
        }
        self.chat.return_value = ("0", {})
        moves = ai.decide_turn(self.state, {"models": dict(self.models, A="local")})
        self.assertEqual(moves["A"]["action"], self.local.return_value)
        self.assertIsNone(moves["B"]["action"])
        self.local.assert_called_once()
        with self.assertRaises(ValueError):
            ricochet.step(self.state, {s: d["action"] for s, d in moves.items()})

    def test_four_seats_and_repeated_failures_never_advance_the_board(self):
        mid = self.manager.create(444, {s: "demo|" + s for s in "ABCD"})

        def answer(platform, token, model, *args, **kwargs):
            return ("7" if model == "C" else "1", {})

        self.chat.side_effect = answer
        self.step(self.manager)
        self.step(self.manager)
        self.assertEqual(self.manager.match_info(mid)["latest"], 0)
        self.assertEqual(len(self.manager.calls(mid)), 7)
        self.chat.side_effect = None
        self.chat.return_value = ("1", {})
        self.step(self.manager)
        self.assertEqual(len(self.manager.calls(mid)), 8)
        self.assertEqual(self.manager.match_info(mid)["latest"], 1)
        self.local.assert_not_called()
