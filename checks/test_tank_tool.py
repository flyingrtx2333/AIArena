"""Tank turn submission through the same chat interface as live games."""

import json
import unittest
from unittest.mock import patch

import connections
from games import expressions
from games.tank import ai, engine, reactions, ricochet, tactics


def call(arguments, name="submit_turn", cid="c1"):
    return {
        "id": cid,
        "type": "function",
        "function": {"name": name, "arguments": arguments},
    }


def reply(*calls, finish="tool_calls", text=""):
    return text, {"_finish": finish, "_tool_calls": list(calls)}


class TankToolTests(unittest.TestCase):
    def setUp(self):
        self.state = ricochet.create(735939, list("AB"), 80)
        self.menu = tactics.options(self.state, "A")
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))

    def decide(self, *answers, state=None, model="demo|test"):
        self.rows = []
        with patch.object(connections, "chat", side_effect=answers) as chat:
            result = ai._decide_seat(
                state or self.state, "A", model,
                choices=self.menu if state is None else None,
                on_attempt=lambda seat, row: self.rows.append(row),
            )
        self.requests = chat.call_args_list
        self.assertEqual(len(self.rows), len(self.requests))
        return result

    def graze(self, seat="A", owner="B", bounces=0):
        self.state["turn"] = 5
        self.state["tanks"][seat]["near_miss"] = dict(tick=35, shell_id=4, owner=owner, bounces=bounces)

    def test_native_choice_and_radio_are_preserved(self):
        self.graze()
        raw = '{"choice":2,"radio":"接招","expression":"wink","intensity":0.4}'
        result = self.decide(reply(call(raw)))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["failed"], "")
        self.assertEqual(
            result["action"],
            dict(self.menu.parse("2"), radio="接招", expression="wink", intensity=0.4),
        )
        self.assertEqual(json.loads(result["response"])["raw"], raw)

    def test_no_timed_radio_or_opening_line(self):
        for seats in ("AB", "ABCD"):
            state = ricochet.create(735939, list(seats), 80)
            for i in range(50):
                self.assertIsNone(reactions.speaker(dict(state, turn=i)))

    def test_event_priority_cooldowns_and_no_posthumous_quotes(self):
        self.graze()
        self.graze("B", "B", 1)
        self.assertEqual(reactions.speaker(self.state), "B")
        b = self.state["tanks"]["B"]
        b.update(last_radio_turn=4)
        self.assertIsNone(reactions.speaker(self.state))
        self.state["turn"] = 6
        self.assertEqual(reactions.speaker(self.state), "A")
        self.state["turn"] = 8
        self.assertEqual(reactions.speaker(self.state), "B")
        b.update(alive=False)
        self.assertEqual(reactions.speaker(self.state), "A")
        self.state.update(result="A 胜出")
        self.assertIsNone(reactions.speaker(self.state))

    def test_only_crossing_into_close_range_is_an_event(self):
        a, b = self.state["tanks"].values()
        self.state.update(turn=6, motion=[[0, {"A": [1, 1], "B": [3.3, 1]}, []]])
        a.update(x=1, y=1)
        b.update(x=2.8, y=1)
        self.assertEqual(reactions.moment(self.state, "B"), "close")
        self.assertEqual(reactions.speaker(self.state), "A")
        a.update(last_radio_turn=2)
        b.update(last_radio_turn=1)
        self.assertEqual(reactions.speaker(self.state), "B")
        self.state["motion"][0][1]["B"][0] = 3
        self.assertIsNone(reactions.speaker(self.state))

    def test_model_can_decline_to_act_without_repeating_a_legal_move(self):
        self.graze(owner="A", bounces=1)
        result = self.decide(reply(call('{"choice":2}')))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["action"], self.menu.parse("2"))
        req = self.requests[0].kwargs
        self.assertIn("自己的反弹炮弹", req["messages"][1]["content"])
        self.assertIn("dizzy", req["tools"][0]["function"]["parameters"]["properties"]["expression"]["enum"])

    def test_bank_shot_has_its_own_prompt_and_avoids_repeating_a_face(self):
        self.graze(bounces=1)
        self.state["tanks"]["A"]["expression"] = "squeeze"
        result = self.decide(('{"choice":2,"radio":"角度够刁！","expression":"star"}', {}),
                             model="openai|gpt-6-luna")
        req = self.requests[0].kwargs
        self.assertIn("反弹的角度", req["messages"][1]["content"])
        schema = req["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["expression"]["enum"], ["doubt", "star", "wink"])
        self.assertEqual(result["action"]["expression"], "star")
        self.assertEqual(self.state["tanks"]["A"]["expression"], "squeeze")

    def test_quiet_turn_is_action_only_for_tools_luna_and_grammar(self):
        self.state["turn"] = 1
        raw = '{"choice":2,"radio":"又来了"}'
        for model, answer in (("demo|test", reply(call(raw))), ("openai|gpt-6-luna", (raw, {}))):
            result = self.decide(answer, model=model)
            self.assertEqual(result["action"], self.menu.parse("2"))
            self.assertEqual(json.loads(result["response"])["raw"], raw)
            req = self.requests[0].kwargs
            schema = (
                req["tools"][0]["function"]["parameters"] if "tools" in req
                else req["response_format"]["json_schema"]["schema"]
            )
            self.assertEqual(list(schema["properties"]), ["choice"])
            self.assertNotIn("radio", str(req["messages"]))
            self.assertNotIn("台词", str(req["messages"]))
        connections.profiles["lan"] = {"gbnf": True}
        result = self.decide(("2|又来了", {}), model="lan|test")
        self.assertEqual(result["action"], self.menu.parse("2"))
        self.assertNotIn("|", self.requests[0].args[5]["grammar"])
        self.assertNotIn("tools", self.requests[0].kwargs)

    def test_close_shell_invites_a_face_without_radio(self):
        self.state["turn"] = 1
        t = self.state["tanks"]["A"]
        shell = {"owner": "B", "x": t["x"] + .5, "y": t["y"], "bounces": 0}
        self.state["shells"] = [shell]
        result = self.decide(reply(call('{"choice":1,"expression":"sweat","intensity":0.65}')))
        fields = self.requests[0].kwargs["tools"][0]["function"]["parameters"]["properties"]
        self.assertEqual(set(fields), {"choice", "expression", "intensity"})
        self.assertEqual(result["action"], dict(self.menu.parse("1"), expression="sweat", intensity=.65))
        shell["owner"] = "A"
        self.assertFalse(reactions.moment(self.state, "A"))
        shell["bounces"] = 1
        self.assertEqual(reactions.moment(self.state, "A"), "danger")
        self.assertIsNone(reactions.speaker(self.state))

    def test_classic_radio_is_also_optional_and_a_hit_allows_silent_acting(self):
        state = engine.new_state(8842)
        state.update(turn=2, events=[{"seat": "A", "type": "hit"}])
        self.assertEqual(reactions.speaker(state), "A")
        state["tanks"]["B"]["last_radio_turn"] = 2
        result = self.decide(reply(call('{"action":"hold","radio":"接招","expression":"grit"}')), state=state)
        req = self.requests[0].kwargs
        self.assertNotIn("radio", req["tools"][0]["function"]["parameters"]["properties"])
        self.assertEqual(result["action"], dict(action="hold", plan="hold", radio="", expression="grit"))

    def test_classic_kill_beats_pickup_and_storm_damage_is_not_a_shell(self):
        state = engine.new_state(8842, list("ABC"))
        state.update(turn=3, events=[{"type": "hit", "cause": "storm", "seat": "A"}])
        self.assertIsNone(reactions.speaker(state))
        state["events"].append({"type": "pickup", "seat": "A"})
        self.assertEqual(reactions.speaker(state), "A")
        state["tanks"]["C"].update(alive=False)
        state["events"].append({"type": "kill", "owner": "B", "seat": "C"})
        self.assertEqual(reactions.speaker(state), "B")
        after, _ = engine.step_turn(state, {"A": "hold", "B": {"action": "hold", "radio": "拿下！"}})
        after, _ = engine.step_turn(after, {"A": "hold", "B": "hold"})
        self.assertEqual(after["tanks"]["B"]["last_radio_turn"], 4)
        self.assertEqual(after["tanks"]["B"]["radio"], "")
        after["events"] = [{"type": "shield_hit", "seat": "A"}]
        self.assertIsNone(reactions.speaker(after))

    def test_eliminated_seats_do_not_repeat_radio_or_expression_on_later_frames(self):
        for state, step in (
            (engine.new_state(8842, list("ABC")), engine.step_turn),
            (ricochet.create(8842, list("ABC"), 80), ricochet.step),
        ):
            state["tanks"]["C"].update(alive=False, hp=0, radio="接招", expression="wink")
            quiet = {"fire": False} if state.get("mode") == "ricochet" else "hold"
            after, _ = step(state, {"A": quiet, "B": quiet})
            self.assertFalse(after["tanks"]["C"]["radio"])
            self.assertNotIn("expression", after["tanks"]["C"])
            self.assertEqual(state["tanks"]["C"]["radio"], "接招")

    def test_overlong_line_or_echoed_schema_never_costs_a_valid_move(self):
        self.graze()
        raw = '{"choice":2,"radio":"A，预判反弹命中，同时保留退路。","expression":"grit"}'
        result = self.decide(reply(call(raw)))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["action"], dict(self.menu.parse("2"), expression="grit"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        raw = '{"type":"submit_turn","choice":2,"radio":"又躲过了"}'
        result = self.decide((raw, {}), model="openai|gpt-6-luna")
        self.assertEqual(result["action"], self.menu.parse("2|又躲过了"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        for invalid in (
            '{"type":"other","choice":2}', '{"type":"submit_turn","choice":2,"move":1}',
            '{"type":"submit_turn","choice":2,"choice":1}',
        ):
            self.assertIsNone(self.menu.parse(invalid))

    def test_truncation_retries_same_menu_without_acting(self):
        self.graze()
        for model in ("demo|test", "openai|gpt-6-luna", "lan|test"):
            connections.profiles["lan"] = {"gbnf": True}
            result = self.decide(("", {"_finish": "length"}), ("2", {}), model=model)
            first, second = self.requests
            self.assertEqual(first.args[4], second.args[4])
            self.assertEqual(first.args[5]["mode"], second.args[5]["mode"])
            self.assertEqual(
                first.kwargs["messages"][1]["content"].split("\n【上一回合】")[0],
                second.kwargs["messages"][1]["content"],
            )
            self.assertNotIn("radio", str(second.kwargs))
            self.assertNotIn("expression", str(second.kwargs))
            self.assertNotIn("|", second.args[5].get("grammar", ""))
            self.assertEqual(result["action"], self.menu.parse("2"))

    def test_schema_tracks_the_menu_and_has_no_duplicate_face_prompt(self):
        self.graze()
        self.decide(("2", {}))
        request = self.requests[0].kwargs
        self.assertEqual(request["tool_choice"], "auto")
        tool, = request["tools"]
        self.assertEqual(tool["function"]["name"], "submit_turn")
        schema = tool["function"]["parameters"]
        self.assertEqual(schema["required"], ["choice", "radio", "expression"])
        self.assertFalse(schema["additionalProperties"])
        fields = schema["properties"]
        self.assertEqual(fields["choice"]["enum"], list(range(1, len(self.menu.menu) + 1)))
        self.assertEqual(fields["expression"]["enum"], list(reactions.MOMENTS["dodge"][1]))
        self.assertIn("吃惊", fields["expression"]["description"])
        system, prompt = request["messages"]
        self.assertEqual(system["content"], tactics.SYSTEM_PROMPT)
        self.assertNotIn(expressions.MENU, system["content"])
        self.assertIn("顺时针", system["content"])
        self.assertIn("贴脸", system["content"])
        self.assertIn("【对局程序·第6回合】", prompt["content"])
        self.assertIn("擦身", prompt["content"])
        self.assertIn("B(+9.0,+5.0)方位29°", prompt["content"])
        self.assertNotIn("右下为正", prompt["content"])

    def test_out_of_range_replays_the_tool_call_and_links_feedback(self):
        wrong = call('{"choice":9}')
        result = self.decide(reply(wrong), reply(call('{"choice":1}', cid="c2")))
        first, second = self.requests
        self.assertEqual(second.kwargs["tools"], first.kwargs["tools"])
        messages = second.kwargs["messages"]
        self.assertEqual(messages[:2], first.kwargs["messages"])
        self.assertEqual(messages[2], {"role": "assistant", "content": "", "tool_calls": [wrong]})
        self.assertEqual(messages[3]["role"], "tool")
        self.assertEqual(messages[3]["tool_call_id"], "c1")
        self.assertIn(f"1 至 {len(self.menu.menu)}", messages[3]["content"])
        self.assertIsNone(self.rows[0]["action"])
        self.assertEqual(result["action"], self.menu.parse("1"))

    def test_invalid_tools_cannot_fall_through_to_a_valid_text_move(self):
        for bad in (
            call('{"choice":1}', name="other"),
            call('{"choice":1'),
            call('{"choice":1,"choice":2}'),
            call('{"choice":"1"}'),
            call('{"choice":true}'),
            call('{"choice":1,"move":45}'),
            call('{"choice":1,"intensity":2}'),
            call('{"choice":1,"expression":"unknown"}'),
            call('{"choice":1,"radio":"1234567890123456"}'),
        ):
            with self.subTest(bad=bad):
                response = reply(bad, text="1")
                result = self.decide(response, response)
                self.assertEqual(len(self.requests), 2)
                self.assertTrue(result["failed"])
                self.assertIsNone(result["action"])

    def test_parallel_calls_are_ambiguous_even_after_text_fallback(self):
        calls = [call('{"choice":1}'), call('{"choice":2}', cid="c2")]
        fallback = json.dumps({"tool_calls": [c["function"] for c in calls]})
        result = self.decide(reply(*calls), (fallback, {}))
        self.assertEqual(len(self.requests), 2)
        self.assertIsNone(result["action"])
        self.assertTrue(all(row["failed"] for row in self.rows))

    def test_real_chat_400_fallback_retains_schema_and_unwraps_arguments(self):
        text = '{"tool_calls":[{"name":"submit_turn","arguments":{"choice":1}}]}'
        response = {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", side_effect=[
            connections.PlatformError("http", "schema", 400), response,
        ]) as send:
            result = ai._decide_seat(self.state, "A", "openai|test", choices=self.menu)
        first, fallback = (req.args[2] for req in send.call_args_list)
        self.assertIn("tools", first)
        self.assertNotIn("tools", fallback)
        self.assertIn('"enum":[1,2,3,4,5]', fallback["messages"][0]["content"])
        self.assertEqual(result["action"], self.menu.parse("1"))
        self.assertEqual(json.loads(json.loads(result["response"])["raw"]), {"choice": 1})

    def test_classic_actions_and_map_legend(self):
        state = engine.new_state(8842)
        result = self.decide(reply(call('{"action":"fire_n"}')), state=state)
        self.assertEqual(result["action"]["action"], "fire_n")
        req = self.requests[0].kwargs
        schema = req["tools"][0]["function"]["parameters"]
        self.assertEqual(schema["required"], ["action"])
        self.assertEqual(schema["properties"]["action"]["enum"], list(engine.ACTIONS))
        system, prompt = req["messages"]
        self.assertNotIn("50字", system["content"])
        self.assertIn("=砖墙", system["content"])
        self.assertTrue(prompt["content"].startswith("【对局程序"))
        board = engine.map_ascii(state)
        self.assertEqual(board.count("B"), 1)
        self.assertEqual(board.count("="), sum(row.count(engine.BRICK) for row in state["grid"]))
        tank = state["tanks"]["B"]
        self.assertEqual(board.splitlines()[1 + tank["y"]][3 + tank["x"]], "B")

    def test_lan_grammar_keeps_text_protocol_even_on_retry(self):
        self.graze()
        connections.profiles["lan"] = {"gbnf": True}
        result = self.decide(("找不到", {}), ("2|接招", {}), model="lan|test")
        for req in self.requests:
            self.assertIn("root ::=", req.args[5]["grammar"])
            self.assertNotIn("tools", req.kwargs)
            self.assertNotIn("tool_choice", req.kwargs)
            self.assertNotIn("submit_turn", str(req.kwargs["messages"]))
            self.assertNotIn(expressions.MENU, str(req.kwargs["messages"]))
        self.assertEqual(result["action"], self.menu.parse("2|接招"))

    def test_short_or_filtered_tool_reply_never_executes(self):
        for finish in ("length", "max_tokens", "content_filter"):
            with self.subTest(finish=finish):
                cut = reply(call('{"choice":1}'), finish=finish)
                result = self.decide(cut, ("2", {}))
                self.assertIsNone(self.rows[0]["action"])
                if finish == "content_filter":
                    self.assertEqual(len(self.requests), 1)
                    self.assertIsNone(result["action"])
                else:
                    messages = self.requests[1].kwargs["messages"]
                    self.assertEqual([m["role"] for m in messages], ["system", "user", "user"])
                    self.assertIn("截断", messages[-1]["content"])
                    self.assertEqual(result["action"], self.menu.parse("2"))

    def test_network_retry_is_identical_but_empty_reply_gets_a_reminder(self):
        self.decide(TimeoutError(), ("1", {}))
        self.assertEqual(self.requests[0], self.requests[1])
        self.decide(connections.EmptyReply({"finish_reason": "stop"}, {}, 1024), ("1", {}))
        first, second = self.requests
        self.assertEqual(first.kwargs["messages"], second.kwargs["messages"][:-1])
        self.assertIn("为空", second.kwargs["messages"][-1]["content"])

    def test_tank_budget_does_not_override_saved_effort_or_other_games(self):
        for mode, expected in (("auto", 1024), ("off", 1024), ("on", 4096)):
            opts = dict(budget=4096, mode=mode, effort="high")
            with patch.object(connections, "settings", return_value=opts):
                self.decide(("1", {}))
                self.assertEqual(self.requests[0].args[4], expected)
                self.assertEqual(self.requests[0].args[5], dict(opts, budget=expected))
                self.assertEqual(connections.game_settings("demo", "test")["budget"],
                                 4096 if mode == "on" else 256)

    def test_router_cold_start_uses_supported_saved_effort_only_for_tank(self):
        model = "mistralai/mistral-5-nano"
        response = {"choices": [{"message": {"content": "1"}, "finish_reason": "stop"}]}
        with (
            patch.dict(connections._router_models, {}, clear=True),
            patch.object(connections, "call", return_value=response) as send,
        ):
            def tank_request(mode="auto", effort="low"):
                saved = connections.options(dict(mode=mode, effort=effort))
                with patch.object(connections, "settings", return_value=saved):
                    ai._decide_seat(self.state, "A", "openrouter|" + model, choices=self.menu)
                return send.call_args.args[2].get("reasoning")

            self.assertEqual(tank_request(), {"effort": "low"})
            self.assertEqual(tank_request(effort="high"), {"effort": "high"})
            self.assertEqual(tank_request("off"), {"effort": "none"})
            self.assertIsNone(tank_request(effort="medium"))
            connections.chat("openrouter", "", model, "hi", 1024)
            self.assertNotIn("reasoning", send.call_args.args[2])
            connections._router_models[model] = (True, ("high",))
            self.assertEqual(tank_request(), {"effort": "high"})

    def test_nano_quick_prompt_and_headroom_respect_saved_limits_even_after_truncation(self):
        model = "openrouter|mistralai/mistral-5-nano"
        for mode, saved, limits in (("auto", 512, (512, 512)), ("auto", 4096, (1024, 2048)),
                                    ("off", 4096, (1024, 1024)), ("on", 4096, (4096, 4096))):
            opts = dict(budget=saved, mode=mode, effort="low")
            with patch.object(connections, "settings", return_value=opts):
                self.decide(("", {"_finish": "length"}), ("2", {}), model=model)
            for req, expected in zip(self.requests, limits, strict=True):
                self.assertEqual(req.args[4], expected)
                self.assertEqual(req.args[5], dict(opts, budget=expected))
                self.assertEqual(req.kwargs["messages"][0]["content"], tactics.QUICK_SYSTEM_PROMPT)
                self.assertEqual(req.kwargs["messages"][1]["content"],
                                 tactics.build_prompts(self.state, "A", choices=self.menu)[1])
        self.assertLess(len(tactics.QUICK_SYSTEM_PROMPT), len(tactics.SYSTEM_PROMPT))
        self.decide(TimeoutError(), ("2", {}), model=model)
        self.assertEqual([req.args[4] for req in self.requests], [1024, 1024])

    def test_luna_keeps_reasoning_and_uses_the_same_fields_without_function_tools(self):
        self.graze()
        model = "openai|gpt-6-luna"
        raw = '{"choice":2,"radio":"接招"}'
        response = {"choices": [{"message": {"content": raw}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", return_value=response) as send:
            result = ai._decide_seat(self.state, "A", model, choices=self.menu)
        send.assert_called_once()
        body = send.call_args.args[2]
        self.assertNotIn("tools", body)
        self.assertEqual(body["reasoning_effort"], "low")
        self.assertEqual(body["max_completion_tokens"], 1024)
        self.assertEqual(body["response_format"]["type"], "json_schema")
        schema = body["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["choice"]["enum"], [1, 2, 3, 4, 5])
        self.assertNotIn("submit_turn", str(body["messages"]))
        self.assertEqual(result["action"], self.menu.parse("2|接招"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        with patch.object(connections, "settings", return_value=connections.options({"mode": "off"})):
            self.decide(("2", {}), model=model)
        self.assertIn("tools", self.requests[0].kwargs)
