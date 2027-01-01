"""Private inference contracts. No weights or model providers required."""

import os
from random import Random
import unittest
from unittest.mock import Mock, patch

from games.junqi import ai, deployment, engine as g, general, general_layout, multiplayer, practice, room, thinking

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
        self.assertEqual(general.MODEL, "local|junqizero-general-1.5")
        self.assertEqual(general.LABEL, "军长1.5")
        self.assertEqual(room.pause_reason(g.create(0), "A", "policy"), "南军军长1.5 暂不可用，棋局已保留")
        with patch.object(general, "choose", return_value=1):
            row = ai.decide_turn(g.create(0), {"models": MODELS})["A"]
        self.assertEqual(row["audit"]["effort"], general.LABEL)
        self.assertTrue(row["reason"].startswith(general.LABEL))

    @patch.object(general_layout, "arrange", side_effect=lambda seat, first, seed: g.layout(Random(seed)))
    def test_no_llm_for_setup_moves_or_study(self, arrange):
        with patch.object(ai, "agent_chat", side_effect=AssertionError), patch.object(
            general, "choose", return_value=2
        ) as pick:
            s = g.create(7, deploying=True)
            rows = deployment.decide(s, {"models": MODELS})
            s, _ = deployment.settle(s, {k: v["action"] for k, v in rows.items()})
            self.assertEqual(s["layoutEngines"], dict.fromkeys(g.SEATS, "X2"))
            self.assertEqual(arrange.call_count, 4)
            self.assertTrue(all(r["decision_model"] == general_layout.MODEL for r in rows.values()))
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
            self.assertEqual(arrange.call_count, 12)

    @patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:")
    def test_public_watch_is_local_even_with_old_picker_or_old_cast(self):
        from games.junqi.runner import JunqiManager

        manager = JunqiManager()
        self.addCleanup(manager.close)
        with patch.object(general, "enabled", return_value=False):
            legacy = manager.create(31, MODELS)
        manager.control({"action": "new", "models": MODELS, "seed": 75})
        mid = manager.active_id()
        config = manager.match_info(mid)["config"]
        self.assertEqual(config["models"], dict.fromkeys(g.SEATS, "local"))
        self.assertEqual((config["decisionEngine"], config["layoutEngine"]), (general.LABEL, "X2"))
        with (
            patch.object(general_layout, "arrange", side_effect=lambda s, f, seed: g.layout(Random(seed))) as arrange,
            patch.object(general, "choose", return_value=1) as choose,
            patch.object(ai, "agent_chat", side_effect=AssertionError("cloud")),
            patch("games.junqi.runner.social.after_move", side_effect=AssertionError("speaker")),
            patch("games.junqi.runner.time.sleep", side_effect=AssertionError("blocking tour")),
        ):
            state = g.create(75, deploying=True)
            actions, _ = manager._collect_turn(mid, state, config)
            state, _ = manager.simulate(state, actions)
            self.assertEqual(arrange.call_count, 4)
            self.assertIsNone(manager._briefing)
            self.assertEqual(state["layoutEngines"], dict.fromkeys(g.SEATS, "X2"))
            for game in (mid, legacy):
                actions, rows = manager._collect_turn(game, state, manager.match_info(game)["config"])
                self.assertEqual(rows[state["active"]]["decision_model"], general.MODEL)
                self.assertFalse(rows[state["active"]].get("social_calls"))
            self.assertEqual(choose.call_count, 2)
        manager.control({"action": "pause"})
        with self.assertRaisesRegex(ValueError, "本地引擎"):
            manager.control({"action": "seat_model", "seat": "A", "model": MODELS["A"]})
        self.assertEqual(manager.match_info(legacy)["config"]["models"], MODELS)
        with patch.object(general, "enabled", return_value=False), self.assertRaisesRegex(ValueError, "未启用"):
            manager.control({"action": "play"})

    def _watch(self, send):
        from games.junqi import runner

        # Keep the actual scheduler, reaction parser, archive and call ledger.
        self.enterContext(patch.object(general, "session"))
        self.enterContext(patch.object(general_layout, "assets"))
        self.enterContext(patch.object(general_layout, "arrange", side_effect=lambda s, f, seed: g.layout(Random(seed))))
        self.enterContext(patch.object(general, "choose", return_value=1))
        self.enterContext(patch.object(ai, "agent_chat", side_effect=send))
        self.enterContext(patch.object(runner.social, "candidates", side_effect=lambda st, *a, **kw: (["A"], True)))
        self.enterContext(patch.object(runner.JunqiManager, "available", return_value=True))
        manager = runner.JunqiManager()
        self.addCleanup(manager.close)
        manager.control({"action": "speed", "speed": 4})
        manager.control({"action": "new", "models": MODELS, "seed": 75, "chat": True})
        manager.start()
        return manager, manager.active_id()

    def _wait(self, manager, ready):
        import time

        limit = time.monotonic() + 5
        with manager.lock:
            while not ready():
                if manager.status["error"] or time.monotonic() > limit:
                    self.fail(manager.status["error"] or "watch scheduler stalled")
                manager.lock.wait(0.02)

    @patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:")
    def test_chat_cannot_block_moves_and_lands_once_at_its_original_turn(self):
        from threading import Event

        release = Event()
        calls = []

        def send(model, *args, **kwargs):
            calls.append(model)
            if len(calls) == 1:
                release.wait(6)
                return '{"tool":"speak","speech":"这下热闹了"}', {"prompt_tokens": 5, "completion_tokens": 3}
            raise TimeoutError("deliberate timeout")

        manager, mid = self._watch(send)
        self.addCleanup(release.set)
        self._wait(manager, lambda: manager.match_info(mid)["latest"] >= 3)
        self.assertEqual(calls, [MODELS["A"]])
        self.assertFalse(manager.frame(mid, 1)["chat"])
        release.set()
        self._wait(manager, lambda: len(calls) >= 2 and manager._speaking is None)
        manager.control({"action": "pause"})
        rows = manager.calls(mid)
        moves = [r for r in rows if not r.get("purpose")]
        speech = [r for r in rows if r.get("purpose") == "reaction"]
        self.assertEqual([r["model"] for r in moves[:4]], [general_layout.MODEL] * 4)
        self.assertTrue(all(r["model"] == general.MODEL for r in moves[4:]))
        self.assertEqual((speech[0]["turn"], speech[0]["seat"], speech[0]["input_tokens"]), (1, "A", 5))
        self.assertTrue(speech[1]["failed"])
        self.assertFalse(manager.status["error"])
        self.assertFalse(manager.frame(mid, 0)["chat"])
        for t in (1, 3, manager.match_info(mid)["latest"]):
            frame = manager.frame(mid, t)
            self.assertEqual([(r["turn"], r["model"], r["quip"]) for r in frame["chat"]],
                             [(1, MODELS["A"], "这下热闹了")])
            self.assertNotIn("_books", frame["state"])

    @patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:")
    def test_pause_swap_discards_stale_speech_but_keeps_cost(self):
        from threading import Event

        started, release = Event(), Event()

        def send(*args, **kwargs):
            started.set()
            release.wait(6)
            return '{"tool":"speak","speech":"慢了一步"}', {"completion_tokens": 7}

        manager, mid = self._watch(send)
        self.addCleanup(release.set)
        self.assertTrue(started.wait(4))
        manager.control({"action": "pause"})
        self._wait(manager, lambda: not manager.status["busy"])
        manager.control({"action": "seat_model", "seat": "A", "model": "local", "chat": True})
        release.set()
        self._wait(manager, lambda: manager._speaking is None)
        self.assertFalse(manager.frame(mid, 1)["chat"])
        self.assertEqual(manager.match_info(mid)["config"]["models"]["A"], "local")
        self.assertEqual([(r["model"], r["output_tokens"]) for r in manager.calls(mid)
                          if r.get("purpose") == "reaction"], [(MODELS["A"], 7)])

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

    def test_private_pools_are_legal_in_all_roles(self):
        import numpy as np

        class Scores:
            def run(_, outputs, inputs):
                self.assertEqual(set(inputs), {"layouts", "roles"})
                self.assertEqual(inputs["layouts"].shape, (256, 25))
                self.assertTrue((inputs["roles"] == role).all())
                return np.arange(256), -np.arange(256)

        book = [general_layout.candidates(12, None)] * 4
        for seed in range(4):
            for library in [None, book]:
                for row in general_layout.candidates(seed, library):
                    g.validate([tuple(g.ARMY)[i] for i in row])
            role = (seed - 2) % 4
            with patch.object(general_layout, "assets", return_value=(Scores(), book)):
                g.validate(general_layout.arrange(g.SEATS[seed], "C", seed))

    def test_neural_practice_seals_only_bots(self):
        pieces, human = g.layout(Random(11)), g.layout(Random(52))
        with patch.object(general_layout, "arrange", return_value=pieces) as arrange:
            meter = Mock()
            game = practice.play(dict(action="new", seat="C"), meter=meter)
            token = game["token"]
            self.addCleanup(practice._sessions.pop, token)
            st = practice.play(dict(action="start", token=token, pieces=human))["frames"][0]
            self.assertEqual(room._pieces(st, "C"), human)
            self.assertEqual(st["layoutEngines"], dict.fromkeys("ABD", "X2"))
            self.assertEqual(sum(p.endswith("?") for p in st["board"]), 75)
            self.assertEqual([c.args[:2] for c in arrange.call_args_list], [(s, "C") for s in "ABD"])
            self.assertEqual([c.args[1] for c in meter.call_args_list], [general_layout.MODEL] * 3)

    def test_local_deploy_does_not_bypass_meter_or_replace_human(self):
        from contextlib import nullcontext

        s = room.begin(g.SEATS)
        models = dict.fromkeys("BCD", "local")
        game = dict(state=s, phase="playing", game="junqi", models=models, answers={})
        multiplayer.begin(game)
        self.assertFalse(game["answers"])
        submitted = room.human(s, ("A", "deploy", {}), "deploy", "1")
        game["answers"]["A"] = submitted
        service = Mock()
        with patch.object(multiplayer.room_usage, "scope", return_value=nullcontext()), patch.object(
            general_layout, "arrange", return_value=g.layout(Random(21))
        ):
            for seat in "BCD":
                answer, row = multiplayer.bot(service, game, (seat, "deploy", {}), models)
                self.assertIsNone(row)
                game["answers"][seat] = answer
        ready = room.resolve(s, game["answers"])
        self.assertEqual(room._pieces(ready, "A"), submitted)
        self.assertEqual(ready["layoutEngines"], dict.fromkeys("BCD", "X2"))
        self.assertEqual([c.args[1] for c in service.meter.call_args_list], [general_layout.MODEL] * 3)

    def test_new_layout_failure_is_metered_and_old_answers_survive(self):
        meter = Mock()
        with patch.object(general_layout, "arrange", side_effect=OSError), self.assertLogs(deployment.__name__):
            with self.assertRaises(ValueError):
                practice.play(dict(action="new"), meter=meter)
        meter.assert_called_once()
        self.assertTrue(meter.call_args.args[2]["failed"])
        state = g.create(7, deploying=True)
        saved = g.layout(Random(3))
        state["pending"] = {"A": dict(model=MODELS["A"], pieces=saved, effort="local")}
        with patch.object(general_layout, "arrange", return_value=g.layout(Random(6))) as arrange:
            rows = deployment.decide(state, dict(models=MODELS))
            ready, _ = deployment.settle(state, {s: r["action"] for s, r in rows.items()})
        self.assertEqual(arrange.call_count, 3)
        self.assertEqual(room._pieces(ready, "A"), saved)
        self.assertNotIn("A", ready["layoutEngines"])
