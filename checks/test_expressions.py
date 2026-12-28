"""A performance is part of an accepted move, never an alternative move."""

import json
import unittest
from unittest.mock import patch

from aiarena.cast import expressions
from games.junqi import orders
from games.mafia import ai as council, engine as mafia
from games.tank import ai as commander, engine as classic, ricochet, tactics
from games.tetris import ai as duelist, engine as tetris


class ExpressionTests(unittest.TestCase):
    def test_only_named_presets_and_finite_intensities_are_public(self):
        for name in ([], {}, None, "constructor", "__proto__", "secret"):
            self.assertEqual(expressions.public(dict(expression=name, intensity=1)), {})
        for value in (None, True, -1, 1.1, "0.4", float("inf"), float("nan")):
            self.assertEqual(expressions.public(dict(expression="cry", intensity=value, plan="private")),
                             {"expression": "cry"})
        self.assertEqual(expressions.split("3｜接招｜＠wink：0"), ("3｜接招", {"expression": "wink", "intensity": 0}))
        self.assertEqual(expressions.split("2|别急|@bogus:0.2"), ("2|别急", {}))
        self.assertEqual(expressions.split("2|别急|3"), ("2|别急|3", {}))

    def test_tetris_one_call_prediction_and_next_turn_reset(self):
        st = tetris.new_state(284292, seats=list("AB"))
        st["turn"] = 1
        st["players"]["A"]["taunt"] = "说吧，你要几手？"
        models = {"A": "p|gpt-6-luna", "B": "p|models/gemini-3.5-flash-lite"}
        with (
            patch.object(duelist.connections, "token_for", return_value=""),
            patch.object(duelist.connections, "chat", return_value=("0|靠边|12|@wink:0.65", {})) as send,
        ):
            act = duelist._decide_seat(st, "B", models["B"], models=models)["action"]
        send.assert_called_once()
        self.assertEqual((act["taunt"], act["expression"], act["intensity"]), ("12手。", "wink", .65))

        def first(state):
            piece = state["queue"][state["turn"]]
            return {s: tetris.legal_placements(p["board"], piece)[0] for s, p in state["players"].items()}

        nxt, _ = tetris.step_turn(st, dict(first(st), B=act))
        self.assertEqual(nxt["players"]["B"]["expression"], "wink")
        quiet, _ = tetris.step_turn(nxt, first(nxt))
        self.assertNotIn("expression", quiet["players"]["B"])
        self.assertNotIn("intensity", quiet["players"]["B"])
        face = {}
        self.assertEqual(duelist._parse_reply('{"choice":0,"taunt":"嗯","expression":"sigh"}', 3, face=face),
                         (0, "", "嗯"))
        self.assertEqual(face, {"expression": "sigh"})

    def test_tank_both_rules_and_ambiguous_orders(self):
        st = ricochet.create(735939, list("AB"), 80)
        menu = tactics.options(st, "A")
        act = menu.parse("3|哈|@laugh:0.7")
        self.assertEqual(act, dict(menu.parse("3|哈"), expression="laugh", intensity=.7))
        self.assertIsNone(menu.parse("3|2|@wink:0.1"))
        self.assertIsNone(menu.parse("9|@wink:0.1"))
        nxt, _ = ricochet.step(st, {"A": act, "B": {"fire": False}})
        self.assertEqual(nxt["tanks"]["A"]["expression"], "laugh")
        st = classic.new_state(4, list("AB"))
        act = commander._classic_action('{"action":"hold","expression":"sweat","intensity":0.4}')
        nxt, _ = classic.step_turn(st, {"A": act, "B": "hold"})
        self.assertEqual(nxt["tanks"]["A"]["intensity"], .4)
        quiet, _ = classic.step_turn(nxt, {"A": "hold", "B": "hold"})
        self.assertNotIn("expression", quiet["tanks"]["A"])

    def test_tank_retry_respects_saved_limits_and_drops_the_truncated_pose(self):
        st = ricochet.create(735939, list("AB"), 80)
        service = commander.connections
        for saved in (256, 512, 1024, 2048, 4096):
            for short in [service.EmptyReply({"finish_reason": "length"}, {}, 256),
                          ('{"move":31,"aim":110,"fire":true,"expression":"wink"}', {"_finish": "max_tokens"})]:
                opts = service.options({"budget": saved})
                with (
                    patch.object(service, "token_for", return_value=""),
                    patch.object(service, "settings", return_value=opts),
                    patch.object(service, "chat", side_effect=[short, ('{"move":3,"aim":71,"fire":false}', {})]) as send,
                ):
                    decision = commander._decide_seat(st, "A", "demo|test")
                self.assertEqual([call.args[4] for call in send.call_args_list],
                                 [min(1024, saved), min(2048, saved)])
                self.assertEqual(opts["budget"], saved)
                self.assertNotIn("expression", decision["action"])

    def test_council_public_line_live_and_replay_exclude_private_ballot(self):
        st = mafia.new_state(4041, list("ABCDEF"))
        witch = next(s for s, p in st["players"].items() if p["role"] == "witch")
        private = council._validate(st, witch, "night", {"action": "pass", "expression": "wink"})
        self.assertNotIn("expression", private)
        st["phase"] = "day_speech"
        row = dict(speech="先听你解释。", suspect="B", expression="doubt", intensity=.77, vote={"target": "B"})
        live = []
        with patch.object(council, "_call_model", side_effect=lambda *a, **kw: (row, {})):
            speeches, records = council.decide_day_speech(st, {}, on_speech=live.append)
        nxt, events = mafia.step_day_speech(st, speeches)
        for rows in (live, events, nxt["last_speeches"], nxt["log"][-len(events):]):
            self.assertEqual(len(rows), 6)
            for entry in rows:
                self.assertEqual(expressions.public(entry), {"expression": "doubt", "intensity": .77})
                self.assertNotIn("vote", entry)
        self.assertTrue(any("sealed_vote" in r for r in records))

    def test_junqi_schema_only_requests_faces_for_public_speech(self):
        for platform in ("openai", "gemini"):
            for count, speech in [(0, False), (3, False), (3, True)]:
                fmt = orders.format_for(platform, count=count, speech=speech)
                schema = fmt["response_format"]["json_schema"]["schema"]
                for key in ("expression", "intensity"):
                    self.assertEqual(key in schema["properties"], speech)
                    self.assertEqual(key in schema["required"], speech)
        face = {}
        command = dict(move=1, speech="承让", expression="bashful", intensity=.9, plan="保密")
        move = orders.choice(json.dumps(command), {"A": 0}, face=face)
        self.assertEqual(move, ("A", "", "承让", "保密"))
        self.assertEqual(face, {"expression": "bashful", "intensity": .9})
        with self.assertRaises(ValueError):
            orders.choice('{"move":2,"expression":"star"}', {"A": 0})
