"""1.6L version and visibility boundaries. No model weights or live providers."""
import os
from random import Random
import unittest
from unittest.mock import patch

from games.junqi import ai, deployment, engine as g, general, general16, general_layout, room
from games.junqi.runner import JunqiManager

CAST = dict.fromkeys(g.SEATS, "openai|gpt-6-luna")


@patch.dict(os.environ, ORBIT_JUNQI_POLICY="old", ORBIT_JUNQI_16L="new", ORBIT_JUNQI_DB=":memory:")
class General16Tests(unittest.TestCase):
    def test_config_pins_new_and_resumed_matches(self):
        manager = JunqiManager()
        self.addCleanup(manager.close)
        with patch.dict(os.environ, ORBIT_JUNQI_16L=""):
            old = manager.create(37, CAST)
        new = manager.create(37, CAST)
        status = manager.status_payload()
        self.assertEqual((status["decisionEngine"], status["decisionBuild"]), ("军长1.6", "1.6L"))
        self.assertEqual(manager.match_info(old)["config"]["decisionEngine"], "军长1.5")
        self.assertNotIn("decisionBuild", manager.match_info(old)["config"])
        self.assertEqual(manager.match_info(new)["config"]["decisionBuild"], "1.6L")
        with patch.object(general16, "choose", return_value=1) as current, patch.object(
            general, "choose", return_value=2
        ) as legacy, patch.object(ai, "agent_chat", side_effect=AssertionError):
            for mid, version in ((old, general.LEGACY), (new, general.L)):
                config = manager.match_info(mid)["config"]
                result = ai.decide_turn(g.create(0), config)["A"]
                self.assertEqual(result["decision_model"], version.model)
                self.assertEqual(result["audit"]["effort"], version.label)
                self.assertEqual(result["model"], CAST["A"])
                self.assertFalse(result["requests"])
            self.assertEqual((legacy.call_count, current.call_count), (1, 1))

    def test_new_room_and_unlabelled_old_room(self):
        state = room.begin(g.SEATS)
        self.assertEqual(state["decisionBuild"], "1.6L")
        pieces = g.layout(Random(101))
        with patch.object(general16, "arrange", return_value=pieces) as new, patch.object(
            general_layout, "arrange", return_value=pieces
        ) as old:
            for record, policy in ((state, general.L), ({}, general.LEGACY)):
                _, row = room.bot(record, ("A", "deploy", {}), CAST)
                self.assertEqual(row["decision_model"], policy.model + "-x2")
            self.assertEqual((old.call_count, new.call_count), (1, 1))

    def test_seat_only_payload(self):
        state = g.create(52)
        state["_losses"] = {"A": [[1, "排长"]], "C": [[1, "司令"]]}
        state["players"]["B"]["report"] = {"quip": "private"}
        view = general.observe(state)
        view["plan"] = "private"
        view["log"] = [{"path": [2, 3], "report": "private"}]
        payload = general16.observation(view)
        self.assertNotIn("private", str(payload))
        self.assertEqual(payload["losses"], [[1, "排长"]])
        self.assertEqual(sum(p.endswith("?") for p in payload["view"]["board"]), 75)
        view["turn"] = 1
        with self.assertRaises(ValueError):
            general16.observation(view)
        view["journal"] = [[1, "A", 2, 3, "", "行军", "private"]]
        self.assertNotIn("private", str(general16.observation(view)))
        view["board"][60] = state["board"][60]
        with self.assertRaises(ValueError):
            general16.observation(view)

    def test_index_mapping_and_illegal_move(self):
        view = general.observe(g.create(88))
        moves = list(reversed(ai.menu_for(view).values()))
        legal = g.moves(view)
        with patch.object(general16, "request", return_value=moves[2][:2]):
            self.assertEqual(general16.choose(view, legal, moves), 3)
        with patch.object(general16, "request", return_value=[0, 0]), self.assertRaises(ValueError):
            general16.choose(view, legal, moves)

    def test_model_failure_never_changes_policy_or_routes_to_chat(self):
        state = dict(g.create(0), **general.L.tags())
        with patch.object(general16, "request", side_effect=TimeoutError), patch.object(
            general, "choose", side_effect=AssertionError
        ), patch.object(ai, "agent_chat", side_effect=AssertionError), self.assertLogs(level="ERROR"):
            action, row = room.bot(state, ("A", "move", {}), CAST)
            self.assertIsNone(action)
            self.assertEqual(row["failure_kind"], "policy")
            self.assertIn("军长1.6", room.pause_reason(state, "A", "policy"))
            setup = deployment.submit("A", CAST, "A")
            self.assertEqual(setup["failure_kind"], "policy")
            self.assertEqual(state["turn"], 0)


@patch.dict(os.environ, ORBIT_JUNQI_POLICY="old", ORBIT_JUNQI_16L="L",
            ORBIT_JUNQI_23="actor", ORBIT_JUNQI_DB=":memory:")
class General23Tests(unittest.TestCase):
    def test_pinned_after_default_changes(self):
        manager = JunqiManager()
        self.addCleanup(manager.close)
        mid = manager.create(37, CAST)
        config = manager.match_info(mid)["config"]
        self.assertEqual(manager.status_payload()["decisionBuild"], "2.3")
        self.assertEqual(general.bound(room.begin(g.SEATS)), general.V23)
        with patch.dict(os.environ, ORBIT_JUNQI_23=""):
            self.assertEqual(general.current(), general.L)
            self.assertEqual(general.bound(config), general.V23)
            self.assertEqual(general.bound(general.L.tags()), general.L)
            self.assertEqual(general.bound({}), general.LEGACY)

    def test_actor_receives_only_seat_features(self):
        view = general.observe(g.create(0))
        legal = g.moves(view)
        menu = list(ai.menu_for(view).values())[::-1]
        with patch.object(general16, "request", return_value=0) as request:
            index = general.V23.move(view, legal, menu)
            data = request.call_args.args[0]["actor23"]
            self.assertEqual(set(data), {"board", "meta", "moves", "ranks"})
            pairs = sorted((a,b) for a in legal for b in legal[a])
            self.assertEqual(len(data["moves"][0]), len(pairs))
            self.assertEqual(tuple(menu[index-1][:2]), pairs[0])


@patch.dict(os.environ, ORBIT_JUNQI_POLICY="old", ORBIT_JUNQI_16L="L",
            ORBIT_JUNQI_23="A104", ORBIT_JUNQI_24="A144", ORBIT_JUNQI_DB=":memory:")
class General24Tests(unittest.TestCase):
    def test_default_and_rollback(self):
        manager = JunqiManager()
        self.addCleanup(manager.close)
        config = manager.match_info(manager.create(37, CAST))["config"]
        self.assertEqual(general.bound(config), general.V24)
        self.assertEqual(manager.status_payload()["decisionBuild"], "2.4")
        self.assertEqual(general.bound(room.begin(g.SEATS)), general.V24)
        with patch.dict(os.environ, ORBIT_JUNQI_24=""):
            self.assertEqual(general.current(), general.V23)
            self.assertEqual(general.bound(config), general.V24)

    def test_pinned_actor_routing(self):
        with patch.object(general16, "request", return_value=0) as request:
            for policy, key in [(general.V24, "actor24"), (general.V23, "actor23")]:
                state = g.create(0)
                state.update(policy.tags())
                ai.best_move(state)
                self.assertEqual(set(request.call_args.args[0]), {key})
                self.assertEqual(set(request.call_args.args[0][key]), {"board", "meta", "moves", "ranks"})
