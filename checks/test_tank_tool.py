"""Tank turn submission through the same chat interface as live games."""

import json
import unittest
from unittest.mock import patch

import connections
from games import expressions
from games.tank import ai, engine, ricochet, tactics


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

    def test_native_choice_and_radio_are_preserved(self):
        raw = '{"choice":2,"radio":"接招","expression":"wink","intensity":0.4}'
        result = self.decide(reply(call(raw)))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["failed"], "")
        self.assertEqual(
            result["action"],
            dict(self.menu.parse("2"), radio="接招", expression="wink", intensity=0.4),
        )
        self.assertEqual(json.loads(result["response"])["raw"], raw)

    def test_schema_tracks_the_menu_and_has_no_duplicate_face_prompt(self):
        self.decide(("2", {}))
        request = self.requests[0].kwargs
        self.assertEqual(request["tool_choice"], "auto")
        tool, = request["tools"]
        self.assertEqual(tool["function"]["name"], "submit_turn")
        schema = tool["function"]["parameters"]
        self.assertEqual(schema["required"], ["choice"])
        self.assertFalse(schema["additionalProperties"])
        fields = schema["properties"]
        self.assertEqual(fields["choice"]["enum"], list(range(1, len(self.menu.menu) + 1)))
        self.assertEqual(fields["expression"]["enum"], list(expressions.NAMES))
        self.assertIn("认真", fields["expression"]["description"])
        system, prompt = request["messages"]
        self.assertEqual(system["content"], tactics.SYSTEM_PROMPT)
        self.assertNotIn(expressions.MENU, system["content"])
        self.assertIn("顺时针", system["content"])
        self.assertIn("贴脸", system["content"])
        self.assertIn("【对局程序·第1回合】", prompt["content"])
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

    def test_luna_keeps_reasoning_and_uses_the_same_fields_without_function_tools(self):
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
