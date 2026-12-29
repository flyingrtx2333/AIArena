"""Tank turn submission through the same chat interface as live games."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from aiarena.cast import expressions
from games.tank import ai, engine, prompts, reactions, ricochet, turn_tool
from games.tank.bots import solver


def call(arguments, name="submit_turn", cid="c1"):
    return {
        "id": cid,
        "type": "function",
        "function": {"name": name, "arguments": arguments},
    }


def reply(*calls, finish="tool_calls", text=""):
    return text, {"_finish": finish, "_tool_calls": list(calls)}


def match_25_before_corner():
    state = ricochet.create(442194, list("AB"), 80)
    for a, b in [
        ((45, 29), (202, 209)), ((22, None), (202, None)),
        ((135, 28), (248, None)), ((108, 18), (0, 198)),
    ]:
        state, _ = ricochet.step(state, {
            s: dict(move=move, aim=aim, fire=aim is not None)
            for s, (move, aim) in zip("AB", (a, b))
        })
    return state


class TankToolTests(unittest.TestCase):
    def setUp(self):
        self.state = ricochet.create(735939, list("AB"), 80)
        self.raw = '{"move":37,"aim":91,"fire":true}'
        self.action = dict(move=37, aim=91, fire=True, plan="向右下移动 37° · 开火 91°", radio="")
        self.enterContext(patch.object(solver, "turn_options", side_effect=AssertionError))
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))

    def decide(self, *answers, state=None, model="demo|test", seat="A"):
        self.rows = []
        with patch.object(connections, "chat", side_effect=answers) as chat:
            result = ai._decide_seat(
                state or self.state, seat, model,
                on_attempt=lambda seat, row: self.rows.append(row),
            )
        self.requests = chat.call_args_list
        self.assertEqual(len(self.rows), len(self.requests))
        return result

    def graze(self, seat="A", owner="B", bounces=0):
        self.state["turn"] = 5
        self.state["tanks"][seat]["near_miss"] = dict(tick=35, shell_id=4, owner=owner, bounces=bounces)

    def test_native_free_action_and_radio_are_preserved(self):
        self.graze()
        raw = '{"move":37,"aim":91,"fire":true,"radio":"接招","expression":"wink","intensity":0.4}'
        result = self.decide(reply(call(raw)))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["failed"], "")
        self.assertEqual(
            result["action"],
            dict(self.action, radio="接招", expression="wink", intensity=0.4),
        )
        self.assertEqual(json.loads(result["response"])["raw"], raw)

    def test_match_25_original_player_reconsiders_the_corner_shot(self):
        state = match_25_before_corner()
        before = deepcopy(state)
        raw = '{"move":250,"aim":195,"fire":true}'
        revised = '{"move":250,"aim":195,"fire":false}'
        answer = call(raw)
        result = self.decide(reply(answer), reply(call(revised, cid="c2")),
                             state=state, seat="B", model="demo|kimi")
        first, review = self.requests
        self.assertEqual(first.args[:3], review.args[:3])
        self.assertEqual(first.kwargs["tools"], review.kwargs["tools"])
        history = review.kwargs["messages"]
        self.assertEqual(history[:2], first.kwargs["messages"])
        self.assertEqual(history[2]["tool_calls"], [answer])
        self.assertEqual(history[3]["role"], "tool")
        self.assertEqual(history[3]["tool_call_id"], "c1")
        for fact in ("自伤预警", "本次新发射", "9.08,5.03", "35/80"):
            self.assertIn(fact, history[3]["content"])
        rejected = json.loads(self.rows[0]["response"])
        self.assertFalse(self.rows[0]["failed"])
        self.assertIsNone(self.rows[0]["action"])
        self.assertTrue(rejected["rejected"])
        self.assertEqual(rejected["raw"], raw)
        self.assertIn(rejected["action_warning"], history[3]["content"])
        self.assertEqual(result["action"], prompts.direct_action(json.loads(revised)))
        self.assertEqual(json.loads(result["response"])["raw"], revised)
        self.assertFalse(json.loads(result["response"])["adjusted"])
        self.assertEqual(state, before)
        opponent = dict(move=100, aim=10, fire=True)
        _, old = ricochet.step(state, {"A": opponent, "B": json.loads(raw)})
        self.assertEqual((old[0]["owner"], old[0]["seat"], old[0]["tick"]), ("B", "B", 35))
        after, _ = ricochet.step(state, {"A": opponent, "B": result["action"]})
        self.assertTrue(after["tanks"]["B"]["alive"])

    def test_old_returning_shell_requires_steering_even_when_not_firing(self):
        self.state.update(turn=8, serial=16)
        self.state["tanks"]["A"].update(x=1.5, y=1.85208)
        self.state["shells"] = [
            dict(id=3, owner="A", x=2.375, y=2.35, vx=-2, vy=0, bounces=1)
        ]
        danger = '{"move":90,"aim":0,"fire":false}'
        revised = '{"move":-1,"aim":277,"fire":false}'
        connections.profiles["lan"] = {"gbnf": True}
        for model in ("lan|test", "openai|gpt-6-luna"):
            with self.subTest(model=model):
                result = self.decide((danger, {}), (revised, {}), model=model)
                first, review = self.requests
                self.assertNotIn("tools", review.kwargs)
                messages = review.kwargs["messages"]
                self.assertEqual(messages[:2], first.kwargs["messages"])
                self.assertIn("己弹回飞", messages[1]["content"])
                self.assertEqual(messages[2], {"role": "assistant", "content": danger})
                self.assertIn("旧弹", messages[3]["content"])
                self.assertIn("29/80", messages[3]["content"])
                self.assertNotIn("无法识别", messages[3]["content"])
                self.assertEqual(result["action"], prompts.direct_action(json.loads(revised)))

    def test_final_order_still_belongs_to_the_model_and_self_damage_remains_real(self):
        state = ricochet.create(563546, list("ABCD"), 80)
        risky = '{"move":68,"aim":153,"fire":true}'
        result = self.decide((risky, {}), (risky, {}), state=state)
        self.assertEqual(len(self.requests), 2)
        self.assertIn("自伤预警", self.requests[-1].kwargs["messages"][-1]["content"])
        self.assertEqual(result["action"], prompts.direct_action(json.loads(risky)))
        actions = {s: {"fire": False} for s in "BCD"}
        after, events = ricochet.step(state, dict(actions, A=result["action"]))
        self.assertFalse(after["tanks"]["A"]["alive"])
        self.assertEqual((events[0]["owner"], events[0]["seat"]), ("A", "A"))

    def test_a_transport_retry_and_a_warning_cannot_bypass_each_other(self):
        state = match_25_before_corner()
        risky = reply(call('{"move":250,"aim":195,"fire":true}'))
        safe = reply(call('{"move":250,"aim":195,"fire":false}', cid="c2"))
        cut = ("", {"_finish": "length"})
        for responses in ((cut, risky, safe), (risky, cut, safe), (("1", {}), risky, safe)):
            result = self.decide(*responses, seat="B", state=state)
            self.assertEqual(len(self.requests), 3)
            self.assertEqual(sum(bool(row["failed"]) for row in self.rows), 1)
            self.assertFalse(result["action"]["fire"])
            last = self.requests[-1].kwargs["messages"]
            self.assertTrue(any("自伤预警" in m["content"] for m in last))
            self.assertFalse(any(m["role"] == n["role"] for m, n in zip(last, last[1:])))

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
        result = self.decide(reply(call('{"move":37,"aim":91,"fire":true}')))
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(result["action"], self.action)
        req = self.requests[0].kwargs
        self.assertIn("自己的反弹炮弹", req["messages"][1]["content"])
        self.assertIn("dizzy", req["tools"][0]["function"]["parameters"]["properties"]["expression"]["enum"])

    def test_bank_shot_has_its_own_prompt_and_avoids_repeating_a_face(self):
        self.graze(bounces=1)
        self.state["tanks"]["A"]["expression"] = "squeeze"
        result = self.decide(('{"move":37,"aim":91,"fire":true,"radio":"角度够刁！","expression":"star"}', {}),
                             model="openai|gpt-6-luna")
        req = self.requests[0].kwargs
        self.assertIn("反弹的角度", req["messages"][1]["content"])
        schema = req["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["expression"]["enum"], ["doubt", "star", "wink"])
        self.assertEqual(result["action"]["expression"], "star")
        self.assertEqual(self.state["tanks"]["A"]["expression"], "squeeze")

    def test_quiet_turn_is_action_only_for_tools_luna_and_grammar(self):
        self.state["turn"] = 1
        raw = '{"move":37,"aim":91,"fire":true,"radio":"又来了"}'
        for model, answer in (("demo|test", reply(call(raw))), ("openai|gpt-6-luna", (raw, {}))):
            result = self.decide(answer, model=model)
            self.assertEqual(result["action"], self.action)
            self.assertEqual(json.loads(result["response"])["raw"], raw)
            req = self.requests[0].kwargs
            schema = (
                req["tools"][0]["function"]["parameters"] if "tools" in req
                else req["response_format"]["json_schema"]["schema"]
            )
            self.assertEqual(list(schema["properties"]), ["move", "aim", "fire"])
            self.assertNotIn("radio", str(req["messages"]))
            self.assertNotIn("台词", str(req["messages"]))
        connections.profiles["lan"] = {"gbnf": True}
        result = self.decide((raw, {}), model="lan|test")
        self.assertEqual(result["action"], self.action)
        self.assertNotIn("radio", self.requests[0].args[5]["grammar"])
        self.assertNotIn("tools", self.requests[0].kwargs)

    def test_close_shell_invites_a_face_without_radio(self):
        self.state["turn"] = 1
        t = self.state["tanks"]["A"]
        self.state["serial"] = 1
        shell = {"id": 1, "owner": "B", "x": t["x"] + .5, "y": t["y"], "bounces": 0, "vx": -2, "vy": 0}
        self.state["shells"] = [shell]
        answer = reply(call('{"move":37,"aim":91,"fire":true,"expression":"sweat","intensity":0.65}'))
        # A direct close hit covers even a full sideways drive. Keep the face
        # and the submitted order without asking the model to repeat itself.
        result = self.decide(answer)
        self.assertEqual(len(self.requests), 1)
        self.assertIn("所有走位均与此弹相交", self.requests[0].kwargs["messages"][1]["content"])
        self.assertEqual(result["action"], dict(self.action, expression="sweat", intensity=.65))
        shell["y"] += .1  # Still close, but a lateral escape is now possible.
        result = self.decide(answer, answer)
        self.assertIn("敌弹预警", self.requests[1].kwargs["messages"][-1]["content"])
        fields = self.requests[0].kwargs["tools"][0]["function"]["parameters"]["properties"]
        self.assertEqual(set(fields), {"move", "aim", "fire", "expression", "intensity"})
        self.assertIn("可用 expression", self.requests[0].kwargs["messages"][1]["content"])
        self.assertEqual(result["action"], dict(self.action, expression="sweat", intensity=.65))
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

    def test_radio_schema_guides_to_15_and_accepts_up_to_24(self):
        self.graze()
        raw = '{"move":37,"aim":91,"fire":true,"radio":"A，预判反弹命中，同时保留退路。","expression":"grit"}'
        result = self.decide(reply(call(raw)))
        self.assertEqual(len(self.requests), 1)
        fields = self.requests[0].kwargs["tools"][0]["function"]["parameters"]["properties"]
        self.assertEqual(fields["radio"]["maxLength"], 15)
        self.assertEqual(result["action"], dict(self.action, expression="grit",
                                                radio="test，预判反弹命中，同时保留退路。"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        for length in (15, 16, 20, 24, 25):
            text = "哈" * length
            raw = json.dumps(dict(move=37, aim=91, fire=True, radio=text))
            result = self.decide(reply(call(raw)))
            self.assertEqual(result["action"], dict(self.action, radio=text if length <= 24 else ""))
            self.assertEqual(json.loads(result["response"])["raw"], raw)

    def test_echoed_schema_name_never_costs_a_valid_move(self):
        self.graze()
        raw = '{"type":"submit_turn","move":37,"aim":91,"fire":true,"radio":"又躲过了"}'
        result = self.decide((raw, {}), model="openai|gpt-6-luna")
        self.assertEqual(result["action"], dict(self.action, radio="又躲过了"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        for invalid in (
            '{"type":"other","move":37,"aim":91,"fire":true}', '{"type":"submit_turn","move":37,"aim":91,"fire":true,"move":1}',
            '{"type":"submit_turn","move":37,"aim":91,"fire":true,"move":37,"aim":91,"fire":true}',
        ):
            self.assertIsNone(self.decide((invalid, {}), (invalid, {}))["action"])

    def test_truncation_retries_same_battlefield_without_acting(self):
        self.graze()
        for model in ("demo|test", "openai|gpt-6-luna", "lan|test"):
            connections.profiles["lan"] = {"gbnf": True}
            result = self.decide(("", {"_finish": "length"}), (self.raw, {}), model=model)
            first, second = self.requests
            self.assertEqual(second.args[4], 1024 if model == "lan|test" else 2048)
            self.assertEqual(first.args[5]["mode"], second.args[5]["mode"])
            self.assertEqual([m["role"] for m in second.kwargs["messages"]], ["system", "user"])
            self.assertEqual(
                prompts.build_prompts(self.state, "A")[1],
                second.kwargs["messages"][1]["content"].split("\n【对局程序】")[0],
            )
            self.assertNotIn("radio", str(second.kwargs))
            self.assertNotIn("expression", str(second.kwargs))
            self.assertNotIn("radio", second.args[5].get("grammar", ""))
            self.assertEqual(result["action"], self.action)

    def test_schema_has_independent_controls_and_no_duplicate_face_prompt(self):
        self.graze()
        self.decide((self.raw, {}))
        request = self.requests[0].kwargs
        self.assertEqual(request["tool_choice"], "auto")
        tool, = request["tools"]
        self.assertEqual(tool["function"]["name"], "submit_turn")
        schema = tool["function"]["parameters"]
        self.assertEqual(schema["required"], ["move", "aim", "fire", "radio", "expression"])
        self.assertFalse(schema["additionalProperties"])
        fields = schema["properties"]
        self.assertEqual((fields["move"]["minimum"], fields["move"]["maximum"]), (-1, 359))
        self.assertEqual((fields["aim"]["minimum"], fields["aim"]["maximum"]), (0, 359))
        self.assertEqual(fields["fire"]["type"], "boolean")
        self.assertEqual(fields["expression"]["enum"], list(reactions.MOMENTS["dodge"][1]))
        self.assertIn("吃惊", fields["expression"]["description"])
        system, prompt = request["messages"]
        self.assertTrue(system["content"].startswith(prompts.SYSTEM_PROMPT))
        self.assertNotIn(expressions.MENU, system["content"])
        self.assertIn("顺时针", system["content"])
        self.assertIn("炮口角", system["content"])
        self.assertIn("【对局程序·第6回合】", prompt["content"])
        self.assertIn("擦身", prompt["content"])
        self.assertIn("敌(B) 10.50,6.50", prompt["content"])
        self.assertIn("方位29°", prompt["content"])
        self.assertNotIn("choice", str(tool))
        self.assertNotIn("菜单", str(request["messages"]))
        self.assertNotIn("右下为正", prompt["content"])

    def test_free_controls_preserve_every_degree_and_reject_old_choices(self):
        tool = turn_tool.definition(arcade=True)
        for move in range(-1, 360):
            aim = (move + 137) % 360
            for fire in (True, False):
                text = json.dumps(dict(move=move, aim=aim, fire=fire))
                act, _ = turn_tool.parse(text, [], tool, prompts.direct_action, "")
                self.assertEqual((act["move"], act["aim"], act["fire"]),
                                 (None if move == -1 else move, aim, fire))
        for text in ("1", '{"choice":1}', '{"move":1}', '1|0|90|下移避弹寻机|-'):
            self.assertIsNone(turn_tool.parse(text, [], tool, prompts.direct_action, "")[0])

    def test_out_of_range_replays_the_tool_call_and_links_feedback(self):
        wrong = call('{"move":360,"aim":29,"fire":true}')
        result = self.decide(reply(wrong), reply(call('{"move":37,"aim":91,"fire":true}', cid="c2")))
        first, second = self.requests
        self.assertEqual(second.kwargs["tools"], first.kwargs["tools"])
        messages = second.kwargs["messages"]
        self.assertEqual(messages[:2], first.kwargs["messages"])
        self.assertEqual(messages[2], {"role": "assistant", "content": "", "tool_calls": [wrong]})
        self.assertEqual(messages[3]["role"], "tool")
        self.assertEqual(messages[3]["tool_call_id"], "c1")
        self.assertIn("0 至 359", messages[3]["content"])
        self.assertIsNone(self.rows[0]["action"])
        self.assertEqual(result["action"], self.action)

    def test_invalid_tools_cannot_fall_through_to_a_valid_text_move(self):
        for bad in (
            call('{"move":37,"aim":91,"fire":true}', name="other"),
            call('{"move":37,"aim":91,"fire":true'),
            call('{"move":37,"aim":91,"fire":true,"fire":false}'),
            call('{"choice":1}'),
            call('{"move":0,"aim":90,"fire":1}'),
            call('{"move":0,"aim":"东南45°","fire":true}'),
            call('{"move":-2,"aim":90,"fire":false}'),
            call('{"move":false,"aim":90,"fire":true}'),
            call('{"move":0,"aim":360,"fire":true}'),
            call('{"move":0,"aim":1.5,"fire":true}'),
            call('{"move":0,"fire":true}'),
            call('{"aim":90,"fire":false}'),
            call('{"move":0,"aim":1}'),
            call('{"choice":true}'),
            call('{"move":37,"aim":91,"fire":true,"choice":1}'),
            call('{"move":37,"aim":91,"fire":true,"intensity":2}'),
            call('{"move":37,"aim":91,"fire":true,"expression":"unknown"}'),
            call('{"move":37,"aim":91,"fire":true,"radio":25}'),
        ):
            with self.subTest(bad=bad):
                response = reply(bad, text=self.raw)
                result = self.decide(response, response)
                self.assertEqual(len(self.requests), 2)
                self.assertTrue(result["failed"])
                self.assertIsNone(result["action"])

    def test_parallel_calls_are_ambiguous_even_after_text_fallback(self):
        calls = [call(self.raw), call('{"move":-1,"aim":0,"fire":false}', cid="c2")]
        fallback = json.dumps({"tool_calls": [c["function"] for c in calls]})
        result = self.decide(reply(*calls), (fallback, {}))
        self.assertEqual(len(self.requests), 2)
        self.assertIsNone(result["action"])
        self.assertTrue(all(row["failed"] for row in self.rows))

    def test_real_chat_400_fallback_retains_schema_and_unwraps_arguments(self):
        text = '{"tool_calls":[{"name":"submit_turn","arguments":{"move":37,"aim":91,"fire":true}}]}'
        response = {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", side_effect=[
            connections.PlatformError("http", "schema", 400), response,
        ]) as send:
            result = ai._decide_seat(self.state, "A", "openai|test")
        first, fallback = (req.args[2] for req in send.call_args_list)
        self.assertIn("tools", first)
        self.assertNotIn("tools", fallback)
        self.assertIn('"maximum":359', fallback["messages"][0]["content"])
        self.assertEqual(result["action"], self.action)
        self.assertEqual(json.loads(json.loads(result["response"])["raw"]), json.loads(self.raw))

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
        result = self.decide(("找不到", {}), ('{"move":37,"aim":91,"fire":true,"radio":"接招"}', {}), model="lan|test")
        for req in self.requests:
            self.assertIn("root ::=", req.args[5]["grammar"])
            self.assertNotIn("tools", req.kwargs)
            self.assertNotIn("tool_choice", req.kwargs)
            self.assertNotIn("submit_turn", str(req.kwargs["messages"]))
            self.assertNotIn(expressions.MENU, str(req.kwargs["messages"]))
        self.assertEqual(result["action"], dict(self.action, radio="接招"))

    def test_short_or_filtered_tool_reply_never_executes(self):
        for finish in ("length", "max_tokens", "content_filter"):
            with self.subTest(finish=finish):
                cut = reply(call('{"move":37,"aim":91,"fire":true}'), finish=finish)
                result = self.decide(cut, (self.raw, {}))
                self.assertIsNone(self.rows[0]["action"])
                if finish == "content_filter":
                    self.assertEqual(len(self.requests), 1)
                    self.assertIsNone(result["action"])
                else:
                    messages = self.requests[1].kwargs["messages"]
                    self.assertEqual([m["role"] for m in messages], ["system", "user"])
                    self.assertIn("截断", messages[-1]["content"])
                    self.assertEqual(result["action"], self.action)

    def test_network_retry_is_identical_but_empty_reply_gets_a_reminder(self):
        self.decide(TimeoutError(), (self.raw, {}))
        self.assertEqual(self.requests[0], self.requests[1])
        self.decide(connections.EmptyReply({"finish_reason": "stop"}, {}, 1024), (self.raw, {}))
        first, second = self.requests
        self.assertEqual([m["role"] for m in second.kwargs["messages"]], ["system", "user"])
        self.assertEqual(first.kwargs["messages"][0], second.kwargs["messages"][0])
        self.assertTrue(second.kwargs["messages"][1]["content"].startswith(
            prompts.build_prompts(self.state, "A")[1]))
        self.assertEqual(first.args[4], second.args[4])
        self.assertIn("为空", self.rows[0]["failed"])
        self.assertIn("为空", second.kwargs["messages"][-1]["content"])

    def test_stream_failure_retries_once_without_exposing_provider_details(self):
        error = connections.PlatformError("stream_error", "private service detail")
        result = self.decide(error, (self.raw, {}))
        self.assertEqual(result["action"], self.action)
        self.assertEqual(self.requests[0], self.requests[1])
        self.assertIn("流式服务", self.rows[0]["failed"])
        self.assertNotIn("private", str(self.rows))
        self.decide(error, error)
        self.assertEqual(len(self.requests), 2)
        for code in (400, 401, 402, 403, 429, 503):
            self.decide(connections.PlatformError("http", "private", code))
            self.assertEqual(len(self.requests), 1)

    def test_unknown_tool_without_replayable_assistant_keeps_roles_alternating(self):
        self.decide(reply(call('{"move":37,"aim":91,"fire":true}', name="other")), (self.raw, {}))
        messages = self.requests[1].kwargs["messages"]
        self.assertEqual([m["role"] for m in messages], ["system", "user"])
        self.assertIn("无法识别", messages[1]["content"])

    def test_nvidia_empty_after_reasoning_raises_auto_retry_limit_on_same_frame(self):
        state = ricochet.create(442194, list("AB"), 80)
        usage = {"completion_tokens": 1024, "completion_tokens_details": {"reasoning_tokens": 1024}}
        short = connections.EmptyReply({"finish_reason": "length"}, usage, 1024)
        model = "openrouter|nvidia/nemotron-3.5-super-vl:free"
        result = self.decide(short, reply(call('{"move":37,"aim":91,"fire":true}')), state=state, model=model)
        self.assertFalse(result["failed"])
        self.assertIn("截断", self.rows[0]["failed"])
        self.assertIn("1024", self.rows[0]["failed"])
        self.assertEqual(self.rows[0]["reasoning_tokens"], 1024)
        self.assertEqual([req.args[4] for req in self.requests], [1024, 2048])
        first, retry = self.requests
        self.assertEqual(first.args[2], retry.args[2])
        self.assertEqual(first.kwargs["tools"], retry.kwargs["tools"])
        self.assertEqual([m["role"] for m in retry.kwargs["messages"]], ["system", "user"])
        self.assertEqual(retry.args[5], dict(first.args[5], budget=2048))

    def test_tank_budget_does_not_override_saved_effort_or_other_games(self):
        for mode, expected in (("auto", 1024), ("off", 1024), ("on", 4096)):
            opts = dict(budget=4096, mode=mode, effort="high")
            with patch.object(connections, "settings", return_value=opts):
                self.decide((self.raw, {}))
                self.assertEqual(self.requests[0].args[4], expected)
                self.assertEqual(self.requests[0].args[5], dict(opts, budget=expected))
                self.assertEqual(connections.game_settings("demo", "test")["budget"],
                                 4096 if mode == "on" else 256)

    def test_router_cold_start_follows_shared_reasoning_policy(self):
        model = "mistralai/mistral-5-nano"
        response = {"choices": [{"message": {"content": self.raw}, "finish_reason": "stop"}]}
        with (
            patch.dict(connections._router_models, {}, clear=True),
            patch.object(connections, "call", return_value=response) as send,
        ):
            def tank_request(mode="auto", effort="low"):
                saved = connections.options(dict(mode=mode, effort=effort))
                with patch.object(connections, "settings", return_value=saved):
                    ai._decide_seat(self.state, "A", "openrouter|" + model)
                return send.call_args.args[2].get("reasoning")

            self.assertIsNone(tank_request())
            self.assertIsNone(tank_request(effort="high"))
            self.assertEqual(tank_request("off"), {"effort": "none"})
            self.assertIsNone(tank_request(effort="medium"))
            connections.chat("openrouter", "", model, "hi", 1024)
            self.assertNotIn("reasoning", send.call_args.args[2])
            connections._router_models[model] = (True, ("high",))
            self.assertEqual(tank_request(), {"effort": "high"})

    def test_nano_keeps_full_prompt_and_saved_limits_after_truncation(self):
        model = "openrouter|mistralai/mistral-5-nano"
        for mode, saved, limits in (("auto", 512, (512, 512)), ("auto", 4096, (1024, 2048)),
                                    ("off", 4096, (1024, 1024)), ("on", 4096, (4096, 4096))):
            opts = dict(budget=saved, mode=mode, effort="low")
            with patch.object(connections, "settings", return_value=opts):
                self.decide(("", {"_finish": "length"}), (self.raw, {}), model=model)
            for req, expected in zip(self.requests, limits, strict=True):
                self.assertEqual(req.args[4], expected)
                self.assertEqual(req.args[5], dict(opts, budget=expected))
                self.assertEqual(req.kwargs["messages"][0]["content"], prompts.SYSTEM_PROMPT)
                self.assertEqual(req.kwargs["messages"][1]["content"].split("\n【对局程序】")[0],
                                 prompts.build_prompts(self.state, "A")[1])
        self.decide(TimeoutError(), (self.raw, {}), model=model)
        self.assertEqual([req.args[4] for req in self.requests], [1024, 1024])

    def test_luna_keeps_reasoning_and_uses_the_same_fields_without_function_tools(self):
        self.graze()
        model = "openai|gpt-6-luna"
        raw = '{"move":37,"aim":91,"fire":true,"radio":"接招"}'
        response = {"choices": [{"message": {"content": raw}, "finish_reason": "stop"}]}
        with patch.object(connections, "call", return_value=response) as send:
            result = ai._decide_seat(self.state, "A", model)
        send.assert_called_once()
        body = send.call_args.args[2]
        self.assertNotIn("tools", body)
        self.assertEqual(body["reasoning_effort"], "low")
        self.assertEqual(body["max_completion_tokens"], 1024)
        self.assertEqual(body["response_format"]["type"], "json_schema")
        schema = body["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["required"][:3], ["move", "aim", "fire"])
        self.assertNotIn("submit_turn", str(body["messages"]))
        self.assertEqual(result["action"], dict(self.action, radio="接招"))
        self.assertEqual(json.loads(result["response"])["raw"], raw)
        with patch.object(connections, "settings", return_value=connections.options({"mode": "off"})):
            self.decide((self.raw, {}), model=model)
        self.assertIn("tools", self.requests[0].kwargs)
