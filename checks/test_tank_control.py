"""Model seats must never use engine decisions, including after an interrupted turn."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.matches.arcade import TurnPaused
from games.tank import ai, prompts, ricochet
from games.tank.bots import solver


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
        self.first = '{"move":17,"aim":119,"fire":true}'
        self.second = '{"move":-1,"aim":7,"fire":false}'
        self.models = {"A": "demo|blue", "B": "demo|red"}
        self.mid = self.manager.create(735939, self.models)
        self.state = self.manager.frame(self.mid, 0)["state"]
        self.enterContext(patch.object(ai.connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(ai.connections, "chat"))
        self.local = self.enterContext(
            patch.object(solver.Options, "choose", side_effect=AssertionError)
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
                self.first if model == "blue" else "无法判断。",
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
            self.second,
            {"prompt_tokens": 50, "completion_tokens": 3},
        )
        self.step(resumed)
        self.assertEqual(resumed.status["error"], "")
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2], "red")
        expected, _ = ricochet.step(
            self.state, {"A": prompts.direct_action(json.loads(self.first)),
                         "B": prompts.direct_action(json.loads(self.second))}
        )
        self.assertEqual(resumed.frame(self.mid, 1)["state"], expected)
        usage = resumed.listing()[0]["usage"]
        self.assertEqual(
            (usage["count"], usage["failed"], usage["tokens"], usage["cached"]),
            (4, 2, 368, 60),
        )
        self.local.assert_not_called()

    def test_pending_decisions_are_bound_to_their_match_turn_and_model(self):
        self.chat.return_value = (self.first, {})
        actions, _ = self.manager._collect_turn(
            self.mid, self.state, {"models": self.models}
        )
        self.assertTrue(actions["A"])
        self.assertFalse(self.manager._pending(self.mid, 2, self.models))
        self.assertFalse(self.manager._pending(self.mid + 1, 1, self.models))
        self.chat.reset_mock()
        self.chat.return_value = (self.second, {})
        changed = dict(self.models, A="demo|replacement")
        again, _ = self.manager._collect_turn(self.mid, self.state, {"models": changed})
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2], "replacement")
        self.assertNotEqual(actions["A"], again["A"])
        self.assertEqual(actions["B"], again["B"])

    def test_warning_is_metered_but_never_reused_as_a_pending_move(self):
        mid = self.manager.create(563546, {s: "demo|" + s for s in "ABCD"})
        risky = '{"move":68,"aim":153,"fire":true}'
        attempts = []

        def propose(platform, token, model, *args, **kwargs):
            if model != "A":
                return self.second, {}
            attempts.append(kwargs["messages"])
            if len(attempts) == 1:
                return risky, {"completion_tokens": 40}
            return "", {"_finish": "length", "completion_tokens": 128}

        self.chat.side_effect = propose
        self.step(self.manager)
        self.assertEqual(len(attempts), 3)
        self.assertIn("自伤预警", attempts[1][-1]["content"])
        self.assertIn("自伤预警", attempts[2][-1]["content"])
        self.assertIn("截断", self.manager.status["error"])
        self.assertEqual(self.manager.match_info(mid)["latest"], 0)
        rows = [r for r in self.manager.calls(mid) if r["seat"] == "A"]
        self.assertEqual(sum(r["output_tokens"] for r in rows), 296)
        self.assertTrue(json.loads(rows[0]["response"])["rejected"])
        self.assertFalse(rows[0]["failed"])
        self.assertTrue(all(r["failed"] for r in rows[1:]))
        resumed = type(self.manager)()
        self.addCleanup(resumed.db.close)
        models = resumed.match_info(mid)["config"]["models"]
        self.assertEqual(set(resumed._pending(mid, 1, models)), set("BCD"))
        self.chat.reset_mock()
        self.chat.side_effect = None
        self.chat.return_value = self.second, {}
        self.step(resumed)
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2], "A")
        notice = self.chat.call_args.kwargs["messages"][-1]["content"]
        self.assertLess(notice.index("自伤预警"), notice.index("截断"))
        self.assertEqual(resumed.frame(mid, 1)["state"]["serial"], 0)
        self.local.assert_not_called()

    def test_restarting_between_reviews_keeps_the_limit_and_other_players_orders(self):
        models = {s: "demo|" + s for s in "ABCD"}
        mid = self.manager.create(563546, models)
        risky = [('{"move":%d,"aim":153,"fire":true}' % m, {}) for m in (68, 69, 70)]
        cut = ("", {"_finish": "length"})
        replies = iter([risky[0], cut, cut, risky[1], cut, cut, risky[2]])

        def propose(platform, token, model, *args, **kwargs):
            return next(replies) if model == "A" else (self.second, {})

        self.chat.side_effect = propose
        mgr = self.manager
        for i in (1, 2):
            self.step(mgr)
            self.assertEqual(mgr.match_info(mid)["latest"], 0)
            mgr = type(mgr)()
            self.addCleanup(mgr.db.close)
            self.assertEqual(set(mgr._pending(mid, 1, models)), set("BCD"))
            notice = mgr._interrupted(mid, 1, models)["A"]
            self.assertEqual(notice.reviews, i)
            self.assertEqual(notice.previous, (67 + i, 153))
            self.assertIn("截断", notice.interruption)
            self.assertNotIn("A", mgr._interrupted(mid, 1, dict(models, A="demo|new")))
        self.step(mgr)
        self.assertEqual(mgr.match_info(mid)["latest"], 1)
        self.assertEqual(self.chat.call_count, 10)  # Seven for A, one each for B/C/D.
        self.assertIn("最后一次复核", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(mgr._pending(mid, 1, models)["A"]["action"]["move"], 70)
        self.local.assert_not_called()

    def test_repeat_truncation_survives_pause_but_never_increases_another_players_cap(self):
        def answer(platform, token, model, prompt, limit, preference, *args, **kwargs):
            if model == "red":
                return self.second, {"completion_tokens": 40}
            return "", {"_finish": "length", "completion_tokens": limit}

        self.chat.side_effect = answer
        self.step(self.manager)
        self.assertIn("上限 4096", self.manager.status["error"])
        self.assertEqual([r.args[4] for r in self.chat.call_args_list if r.args[2] == "blue"],
                         [4096, 4096])
        resumed = type(self.manager)()
        self.addCleanup(resumed.db.close)
        self.chat.reset_mock()
        self.chat.side_effect = None
        self.chat.return_value = self.second, {"completion_tokens": 40}
        self.step(resumed)
        self.chat.assert_called_once()
        self.assertEqual(self.chat.call_args.args[2:5], ("blue", "", 4096))
        self.assertEqual(resumed.match_info(self.mid)["latest"], 1)
        self.assertIn("上次回复被截断", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertFalse(resumed._interrupted(self.mid, 2, self.models))
        self.assertFalse(resumed._interrupted(self.mid, 5, self.models))
        self.assertFalse(resumed._interrupted(self.mid + 1, 1, self.models))
        changed = dict(self.models, A="demo|other")
        self.assertFalse(resumed._interrupted(self.mid, 1, changed))

    def test_resumed_turn_and_retry_keep_the_explicit_output_limit(self):
        self.chat.side_effect = [("", {"_finish": "length"}), (self.second, {})] * 5
        for mode, saved, expected in (
            ("on", 512, [512, 512]),
            ("on", 8192, [8192, 8192]),
            ("off", 4096, [4096, 4096]),
        ):
            opts = {"budget": saved, "mode": mode, "effort": "high"}
            self.chat.reset_mock()
            with patch.object(ai.connections, "settings", return_value=opts):
                ai._decide_seat(self.state, "A", self.models["A"], resumed=("", "上次回复被截断。"))
            self.assertEqual([r.args[4] for r in self.chat.call_args_list], expected)
            for call in self.chat.call_args_list:
                self.assertEqual(call.args[5], dict(opts, budget=call.args[4]))

    def test_incompatible_effort_stops_without_switching_or_spending_a_retry(self):
        self.chat.side_effect = ai.connections.PlatformError("http", "unsupported reasoning_effort", 400)
        decision = ai._decide_seat(self.state, "A", "demo|blue")
        self.chat.assert_called_once()
        self.assertIn("不支持当前推理设置", decision["failed"])
        self.assertIsNone(decision["action"])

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
        self.chat.side_effect = [TimeoutError(), (self.first, {"_finish": "length"})]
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

    def test_archived_grid_matches_are_read_only_before_any_model_call(self):
        legacy = dict(self.state)
        legacy.pop("mode")
        legacy["grid"] = [[0] * 13 for _ in range(13)]
        with self.manager.db:
            self.manager.db.execute("UPDATE frames SET state=? WHERE match_id=? AND turn=0",
                                    (json.dumps(legacy), self.mid))
        other = self.manager.create(444, self.models)
        with self.assertRaisesRegex(ValueError, "仅支持回放"):
            self.manager.control({"action": "resume", "target": self.mid})
        self.assertEqual(self.manager.active_id(), other)
        self.manager.control({"action": "select", "target": self.mid})
        for action in ("step", "play"):
            with self.assertRaisesRegex(ValueError, "仅支持回放"):
                self.manager.control({"action": action})
        with self.assertRaisesRegex(ValueError, "仅支持回放"):
            self.manager.decide_turn(legacy, {"models": self.models})
        with self.assertRaisesRegex(ValueError, "仅支持回放"):
            self.manager.simulate(legacy, {})
        self.assertEqual(self.manager.frame(self.mid, 0)["state"], legacy)
        self.assertFalse(self.manager.status["running"])
        self.chat.assert_not_called()
        self.local.assert_not_called()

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
            return ("7" if model == "C" else self.first, {})

        self.chat.side_effect = answer
        self.step(self.manager)
        self.step(self.manager)
        self.assertEqual(self.manager.match_info(mid)["latest"], 0)
        self.assertEqual(len(self.manager.calls(mid)), 7)
        self.chat.side_effect = None
        self.chat.return_value = (self.second, {})
        self.step(self.manager)
        self.assertEqual(len(self.manager.calls(mid)), 8)
        self.assertEqual(self.manager.match_info(mid)["latest"], 1)
        self.local.assert_not_called()
