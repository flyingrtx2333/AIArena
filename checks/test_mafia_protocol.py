"""One spec, two transports. The HTTP boundary is the only stub."""

import json
import os
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from aiarena.models import connections
from checks.mafia_fixtures import POOL, messages, spec
from checks.test_mafia_dark import seats, table
from games.mafia import ai, protocol, room
from games.mafia import engine as e

LUNA, GEMINI = POOL[:2]


def reply(name, args, **usage):
    fn = {"name": name, "arguments": json.dumps(args)}
    return {
        "choices": [
            {"finish_reason": "tool_calls", "message": {"tool_calls": [{"type": "function", "function": fn}]}}
        ],
        "usage": usage,
    }


def plain(text, finish="stop"):
    return {"choices": [{"finish_reason": finish, "message": {"content": text}}]}


class ProtocolTest(unittest.TestCase):
    def setUp(self):
        self.st = table()
        self.me = seats(self.st, "villager")[0]
        self.wolf, self.ally = seats(self.st, "wolf")
        self.st.update(phase="day_speech", remaining_speakers=[self.me, self.wolf])
        self.opts = dict(mode="on", effort="high", budget=4096)
        self.enterContext(patch.object(connections, "settings", return_value=self.opts))
        self.enterContext(patch.object(connections, "token_for", return_value=""))

    def act(self, phase, responses, seat=None, extra=None, model=GEMINI, can_retry=None):
        seat = seat or self.me
        with patch.object(connections, "call", side_effect=responses) as send:
            move, row = ai._call_model(
                self.st, seat, model, phase, {seat: model}, extra=extra or {}, can_retry=can_retry
            )
        sent = [args.args[2] for args in send.call_args_list]
        self.assertLessEqual(len(sent), 2)
        for body in sent:
            self.assertLessEqual(len(body["messages"][0]["content"]), 250)
            self.assertFalse(any(m["content"].startswith("{") for m in body["messages"]))
            if "tools" in body:
                self.assertNotRegex(str(body["messages"]), r"thought|memo|speech|target|JSON|parameters")
        return move, row, sent

    def test_only_public_rules_can_be_rephrased_once(self):
        rules = messages(self.st, self.me, "day_speech")[0]["content"].splitlines()[0]
        echo = reply("speak", {"speech": rules})
        move, row, sent = self.act("day_speech", [echo, reply("speak", {"speech": "我想听听你的判断。"})])
        self.assertEqual(move["speech"], "我想听听你的判断。")
        self.assertEqual(row["attempts"][0]["issue"], "rule_echo")
        self.assertNotIn(rules, str(row))
        self.assertIn("不要照抄规则", sent[-1]["messages"][-1]["content"])
        move, row, sent = self.act("day_speech", [echo, echo])
        self.assertFalse(move)
        self.assertEqual(row["failure_kind"], "rule_echo")
        self.assertEqual(len(sent), 2)
        for text in ("", "这条回复被平台过滤"):
            move, row, sent = self.act("day_speech", [plain(text, "content_filter")])
            self.assertFalse(move)
            self.assertEqual(row["failure_kind"], "guard")
            self.assertEqual(len(sent), 1)

    def test_platform_failures_share_one_retry_and_busy_routes_wait(self):
        for status, cause in [(400, "parameters"), (429, "rate"), (500, "upstream"), (503, "upstream")]:
            with self.subTest(status=status), patch.object(ai.time, "sleep") as sleep:
                failure = connections.PlatformError("http", "PRIVATE", status)
                move, row, sent = self.act("day_speech", [failure, plain('{"pass": true}')])
                self.assertEqual(move, {"pass": True, "speech": ""})
                self.assertEqual(len(sent), 2)
                self.assertEqual(row["attempts"][0]["failure_kind"], cause)
                self.assertFalse(row["failed"])
                self.assertNotIn("PRIVATE", str(row))
                self.assertEqual("tools" in sent[1], status != 400)
                if status == 400:
                    sleep.assert_not_called()
                else:
                    sleep.assert_called_once()
                    self.assertTrue(0.5 <= sleep.call_args.args[0] <= 1)
                    self.assertEqual(sent[0], sent[1])
        with patch.object(connections, "token_for", side_effect=connections.PlatformError("http", "PRIVATE", 403)):
            move, row, sent = self.act("day_speech", [])
            self.assertFalse(move or sent)
            self.assertEqual(row["failure_kind"], "access")
            self.assertNotIn("PRIVATE", str(row))

    def test_cancel_or_deadline_stops_retry_before_and_after_backoff(self):
        failure = connections.PlatformError("http", "busy", 429)
        for cancel, remaining, waited in [
            ([False], 10, False),
            ([True], 0.1, False),
            ([True, False], 10, True),
            ([True, True], 0.8, True),
        ]:
            now = time.monotonic()
            token = connections.request_deadline.set(now + remaining)
            try:
                with (
                    self.subTest(cancel=cancel, remaining=remaining),
                    patch.object(ai.time, "sleep") as sleep,
                    patch.object(ai.time, "monotonic", side_effect=lambda: now + int(sleep.called)),
                ):
                    move, row, sent = self.act("day_speech", [failure], can_retry=Mock(side_effect=cancel))
                    self.assertEqual(sleep.called, waited)
                    self.assertEqual(len(sent), 1)
                    self.assertFalse(move)
                    self.assertNotIn("attempts", row)
                    self.assertEqual(row["failure_kind"], "rate")
            finally:
                connections.request_deadline.reset(token)

    def test_zero_text_actions_are_complete_without_the_speech_key(self):
        for decision in ("pass", "explode", "withdraw"):
            st = self.st
            st.update(remaining_speakers=[self.wolf, self.me], election=[self.wolf, self.me])
            move, row, sent = self.act("day_speech", [reply("speak", {decision: True})], self.wolf)
            self.assertEqual(move, {decision: True, "speech": ""})
            self.assertFalse(row["failed"])
            self.assertEqual(len(sent), 1)
            self.assertNotIn("speech", sent[0]["tools"][0]["function"]["parameters"]["required"])
            self.assertIn("现在开麦", sent[0]["messages"][1]["content"])
            self.assertEqual(sent[0]["tools"][0]["function"]["parameters"]["properties"]["speech"]["maxLength"],
                             protocol.SPEECH_LIMIT)
        current = spec(st, self.wolf, "day_speech")
        for data in (
            {},
            {"pass": False},
            {"pass": True, "withdraw": True},
            {"explode": True, "withdraw": True},
            {"speech": "有话", "explode": True},
        ):
            self.assertIsNone(current.validate(data)[0])
        st.update(phase="night", election=[])
        whisper = spec(st, self.wolf, "whisper")
        self.assertEqual(whisper.validate({"pass": True})[0]["speech"], "")
        self.assertIsNone(whisper.validate({"pass": True, "more": True})[0])
        self.assertIn("再谈一轮", whisper.correction("ambiguous_speech"))
        self.assertNotIn("more", spec(st, self.wolf, "whisper", {"round": 3}).fields)
        e._kill_player(st, self.me, "放逐")
        e.begin_words(st, [self.me])
        self.assertEqual(spec(st, self.me, "farewell").validate({"pass": True})[0]["speech"], "")
        st.update(result="结束")
        self.assertEqual(spec(st, self.me, "debrief").function()["parameters"]["required"], ["speech"])

    def test_workbuddy_kimi_uses_json_for_speech_but_not_votes(self):
        kimi = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
        move, row, sent = self.act("day_speech", [
            plain('{"speech":"我有话说","pass":true}'), plain('{"speech":"我有话说"}')
        ], model=kimi)
        self.assertEqual(move, {"speech": "我有话说"})
        self.assertEqual(row["attempts"][0]["issue"], "ambiguous_speech")
        self.assertIn("沉默", sent[1]["messages"][-1]["content"])
        for body in sent:
            self.assertNotIn("tools", body)
            self.assertNotIn("说完过麦", str(body["messages"]))
            self.assertEqual(body["response_format"], {"type": "json_object"})
            self.assertEqual(body["reasoning_effort"], "high")
        _, _, other = self.act("day_speech", [reply("speak", {"pass": True})],
                               model="flyingrtx|workbuddy_4080:hy4.1-flash")
        self.assertIn("tools", other[0])
        self.st["phase"] = "day_vote"
        _, _, vote = self.act("day_vote", [reply("vote", {"target": self.wolf, "thought": "他改票了"})], model=kimi)
        self.assertIn("tools", vote[0])

    def test_workbuddy_kimi_whisper_and_farewell_use_validated_json(self):
        kimi = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
        self.st.update(phase="night", remaining_speakers=[])
        move, _, whisper = self.act("whisper", [
            plain('{"speech":"你想刀谁？","more":true}')
        ], seat=self.wolf, model=kimi)
        self.assertEqual(move, {"speech": "你想刀谁？", "more": True})
        e._kill_player(self.st, self.me, "放逐")
        e.begin_words(self.st, [self.me])
        move, _, last = self.act("farewell", [plain('{"speech":"我认错人了。"}')], model=kimi)
        self.assertEqual(move, {"speech": "我认错人了。"})
        self.assertIn("跟队友私聊", whisper[0]["messages"][1]["content"])
        self.assertIn("也可以沉默", last[0]["messages"][1]["content"])
        for requests in (whisper, last):
            self.assertEqual(len(requests), 1)
            self.assertNotIn("tools", requests[0])
            self.assertEqual(requests[0]["response_format"], {"type": "json_object"})
        _, _, other = self.act("farewell", [reply("farewell", {"pass": True})],
                               model="flyingrtx|workbuddy_4080:hy4.1-flash")
        self.assertIn("tools", other[0])

    def test_private_fields_are_optional_and_clipped_without_a_retry(self):
        words = "甲" * 300
        for data, expected in [
            ({"speech": "  " + words + "\n", "thought": None, "memo": None, "pass": None}, {"speech": words}),
            ({"speech": None, "pass": True}, {"speech": "", "pass": True}),
            (
                {"speech": "好", "thought": " 想" + "呀" * 800, "memo": " 记" + "住" * 600},
                {"speech": "好", "thought": "想" + "呀" * 499, "memo": "记" + "住" * 149},
            ),
        ]:
            move, row, sent = self.act("day_speech", [reply("speak", data)])
            self.assertEqual(move, expected)
            self.assertFalse(row["failed"])
            self.assertEqual(len(sent), 1)
            self.assertNotRegex(str(row), "想呀|记住")
        self.st["phase"] = "day_vote"
        move, _, sent = self.act("day_vote", [plain(json.dumps({"target": "弃票", "thought": "没听清", "memo": "多" * 500}))])
        self.assertEqual(move, {"target": "abstain", "thought": "没听清", "memo": "多" * protocol.MEMO_LIMIT})
        self.assertEqual(len(sent), 1)

    def test_ai_vote_requires_a_short_replay_reason_in_both_transports(self):
        self.st["phase"] = "day_vote"
        for missing in ({}, {"thought": "   "}):
            with self.subTest(missing=missing):
                move, row, _ = self.act("day_vote", [
                    reply("vote", {"target": self.wolf, **missing}),
                    reply("vote", {"target": self.wolf, "thought": "我记得他改票了"}),
                ])
                self.assertEqual(row["attempts"][0]["issue"], "missing_thought")
                self.assertEqual(move["thought"], "我记得他改票了")
                self.assertNotIn(move["thought"], str(row))
        view = e.agent_view(self.st, self.me)
        for minimal in (False, True):
            spec = protocol.bind(view, self.me, "day_vote", for_model=True, minimal=minimal)
            self.assertIn("thought（必填", spec.json_messages([{"content": ""}])[-1]["content"])
            self.assertEqual(spec.validate({"target": self.wolf})[1], "missing_thought")

    def test_target_forms_do_not_expand_the_legal_set(self):
        st = self.st
        st.update(phase="day_vote", pk=["B", "C"])
        st["_cast"]["names"].update(B="张三", C="李四")
        vote = spec(st, "A", "day_vote")
        for value in (" b号 ", "b 号位", " b ", "张三", "@张三", "B(张三)", "ｂ（张三）"):
            self.assertEqual(vote.validate({"target": value})[0], {"target": "B"}, value)
        for value in ("ABSTAIN", " 弃票 "):
            self.assertEqual(vote.validate({"target": value})[0], {"target": "abstain"})
        for value in ("PASS", "B(李四)", "D号", "A", "李四或张三", None, True):
            self.assertIsNone(vote.validate({"target": value})[0])
        st["phase"] = "night"
        self.assertEqual(spec(st, self.wolf, "night").validate({"target": " PASS "})[0], {"target": "pass"})

    def test_witch_may_echo_only_the_actual_victim(self):
        for size, self_save, has_poison in ((8, False, True), (8, False, False), (6, True, True)):
            st = table(size)
            witch = seats(st, "witch")[0]
            victim = witch if self_save else seats(st, "villager")[0]
            st["witch_potions"]["poison"] = has_poison
            potion = spec(st, witch, "night", {"wolf_target": victim})
            for empty in ("", "   ", None):
                self.assertEqual(potion.validate({"action": "pass", "target": empty})[0], {"action": "pass"})
                self.assertIsNone(potion.validate({"action": "poison", "target": empty})[0])
            for target in (victim, victim.lower() + "号", st["_cast"]["names"][victim], "", None):
                self.assertEqual(
                    potion.validate({"action": " save ", "target": target})[0],
                    {"action": "save", "target": victim},
                )
            other = seats(st, "wolf")[0]
            for action in ("pass", "save"):
                self.assertIsNone(potion.validate({"action": action, "target": other})[0])
            self.assertIsNone(potion.validate({"action": "poison", "target": witch})[0])

    def test_vote_pk_and_repair_never_echo_invalid_draft(self):
        self.st.update(phase="day_vote", pk=[self.wolf, self.ally])
        move, row, sent = self.act(
            "day_vote",
            [reply("vote", {"target": self.me, "memo": "BAD_DRAFT"}), reply("vote", {"target": self.ally, "thought": "他改票了"})],
        )
        self.assertEqual(move, {"target": self.ally, "thought": "他改票了"})
        self.assertEqual(row["attempts"][0]["issue"], "target")
        self.assertEqual([req["reasoning_effort"] for req in sent], ["high"] * 2)
        self.assertEqual(sent[0]["tool_choice"]["function"]["name"], "vote")
        schema = sent[0]["tools"][0]["function"]["parameters"]
        self.assertEqual(schema["properties"]["target"]["enum"], [self.wolf, self.ally, "abstain"])
        self.assertEqual(schema["required"], ["target", "thought"])
        self.assertEqual(sent[1]["messages"][:-1], sent[0]["messages"])
        self.assertNotIn("BAD_DRAFT", str([sent[1], row]))
        self.assertNotIn(self.wolf, room.pending(self.st, {}))
        self.assertFalse(spec(self.st, self.wolf, "day_vote").allowed)

    def test_envelope_types_and_conflicts(self):
        multiple = reply("speak", {"speech": "第一份"})
        multiple["choices"][0]["message"]["tool_calls"] *= 2
        broken = reply("speak", {})
        broken["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"] = '{"speech":"半'
        for first, expected in [
            (multiple, "tool_count"),
            (broken, "json"),
            (reply("vote", {"speech": "错了"}), "tool_name"),
            (reply("speak", {"speech": 123}), "type_speech"),
            (reply("speak", {"speech": "   "}), "missing_speech"),
            (reply("speak", {"pass": True, "speech": "有话"}), "ambiguous_speech"),
            (reply("speak", {"speech": "长" * 301}), "speech_length"),
            (reply("speak", {"speech": "好", "pass": "false"}), "boolean_pass"),
            (reply("speak", {"speech": "好", "expression": "wink"}), "fields"),
            (reply("speak", {"speech": "好", "thought": {}}), "type_thought"),
            (plain('{"speech":"一","speech":"二"}'), "json"),
            (plain('{"speech":"一"}{"speech":"二"}'), "json"),
        ]:
            with self.subTest(issue=expected):
                move, row, sent = self.act("day_speech", [first, reply("speak", {"speech": "重说一遍"})])
                self.assertEqual(move["speech"], "重说一遍")
                self.assertEqual(row["attempts"][0]["issue"], expected)
                self.assertEqual(
                    sent[0]["tools"][0]["function"]["parameters"]["properties"]["speech"]["maxLength"], 300
                )

    def test_tool_failure_and_transport_share_the_same_retry(self):
        for status in (400, 503):
            first = connections.PlatformError("http", "PRIVATE", status)
            move, row, sent = self.act("day_speech", [first, plain("BAD")])
            self.assertFalse(move)
            self.assertTrue(row["failed"])
            self.assertEqual(len(sent), 2)
            self.assertEqual(sent[1]["reasoning_effort"], "high")
            self.assertNotIn("PRIVATE", str(row))
            if status == 400:
                self.assertNotIn("tools", sent[1])
                self.assertIn("speech（可选", sent[1]["messages"][-1]["content"])
            else:
                self.assertEqual(sent[0], sent[1])
        _, _, sent = self.act("day_speech", [plain("bad"), connections.PlatformError("http", "busy", 503)])
        self.assertEqual(len(sent), 2)

    def test_real_truncation_only_compacts_incomplete_actions(self):
        for first in (plain("", "max_tokens"), plain('{"speech":', "length")):
            move, row, sent = self.act("day_speech", [first, reply("speak", {"speech": "重来"})])
            self.assertEqual(move["speech"], "重来")
            self.assertEqual(row["attempts"][0]["issue"], "limit")
            after = sent[1]["tools"][0]["function"]["parameters"]["properties"]
            self.assertEqual(set(after), {"speech", "pass"})
            self.assertEqual([b["reasoning_effort"] for b in sent], ["high", "high"])
            self.assertEqual(self.opts, dict(mode="on", effort="high", budget=4096))
        for finish in ("length", "max_tokens", "stop"):
            move, _, sent = self.act("day_speech", [plain('{"speech":"说完了"}', finish)])
            self.assertEqual(move["speech"], "说完了")
            self.assertEqual(len(sent), 1)
        _, _, sent = self.act("day_speech", [reply("speak", {}), reply("speak", {"speech": "重来"})])
        self.assertEqual(sent[0]["tools"], sent[1]["tools"])

    def test_truncation_preserves_selected_effort_for_every_request(self):
        for mode, effort, expected in (
            ("on", "high", "high"),
            ("off", "high", "none"),
            ("on", "max", "max"),
            ("on", "low", "low"),
        ):
            with self.subTest(mode=mode, effort=effort):
                self.opts.update(mode=mode, effort=effort)
                original = self.opts.copy()
                with patch.object(protocol, "bind", wraps=protocol.bind) as bind:
                    _, _, sent = self.act("day_speech", [plain("", "length"), reply("speak", {"pass": True})])
                self.assertTrue(bind.call_args.kwargs["minimal"])
                self.assertEqual(sent[1]["reasoning_effort"], expected)
                self.assertEqual(self.opts, original)
                _, _, later = self.act("day_speech", [reply("speak", {"pass": True})])
                self.assertEqual(later[0], sent[0])
        self.opts.update(mode="on", effort="high")
        _, _, sent = self.act("day_speech", [plain("", "max_tokens"), plain('{"pass":true}')], model=LUNA)
        self.assertEqual([b["reasoning_effort"] for b in sent], ["high", "high"])
        self.assertNotRegex(str(sent[1]["messages"]), "thought|memo")
        _, _, sent = self.act("day_speech", [plain('{"speech":123}', "length"), plain('{"pass":true}')])
        self.assertEqual(sent[1]["reasoning_effort"], "high")
        self.assertIn("memo", sent[1]["messages"][-1]["content"])

    def test_reasoning_and_json_fallback_across_routes(self):
        for route, effort in (
            (LUNA, "high"),
            (POOL[2], "high"),
            (POOL[3], "high"),
            ("flyingrtx|workbuddy_4080:hy4.1-flash", "high"),
            ("openrouter|z-ai/glm-5.2", "high"),
        ):
            response = plain('{"speech":"我跟这票。","thought":"私密判断","memo":"备忘内容"}')
            response["usage"] = {"completion_tokens_details": {"reasoning_tokens": 137}}
            response["choices"][0]["message"]["reasoning_content"] = "原生推理"
            move, row, sent = self.act("day_speech", [response], model=route)
            (body,) = sent
            self.assertEqual(body.get("reasoning_effort", body.get("reasoning", {}).get("effort")), effort)
            self.assertEqual(row["usage"]["reasoning"], 137)
            self.assertNotRegex(str(row), "原生推理|私密判断|备忘内容")
            self.assertEqual(move["memo"], "备忘内容")
            if route == LUNA:
                self.assertNotIn("tools", body)
                self.assertIn("speech（可选", body["messages"][-1]["content"])
        self.assertEqual(self.opts, dict(mode="on", effort="high", budget=4096))

    def test_deny_repeated_or_unauthorized_special_actions(self):
        st = self.st
        wolf = self.wolf
        normal = spec(st, self.me, "day_speech")
        self.assertEqual(set(normal.fields), {"thought", "speech", "pass", "memo"})
        self.assertIsNone(normal.validate({"speech": "", "explode": True})[0])
        self.assertFalse(spec(st, wolf, "day_speech").allowed)
        room.resolve(st, {self.me: {"speech": "你自己说。"}})
        wolf_spec = spec(st, wolf, "day_speech")
        self.assertIn("explode", wolf_spec.fields)
        self.assertFalse(wolf_spec.validate({"pass": True, "speech": "", "explode": True})[0])
        self.assertTrue(wolf_spec.validate({"speech": "", "explode": True})[0]["explode"])
        with patch.object(connections, "call") as call, self.assertRaises(ValueError):
            ai._call_model(st, self.me, GEMINI, "day_speech", {})
        call.assert_not_called()

    def test_seer_wolf_and_witch_actions(self):
        st = self.st
        st["phase"] = "night"
        seer, witch = (seats(st, r)[0] for r in ("seer", "witch"))
        st["seer_checks"].append(dict(day=1, target=self.me, team="good"))
        for who, choices in [(seer, e.seer_targets(st, seer)), (self.wolf, [*e.wolf_targets(st), "pass"])]:
            bound = spec(st, who, "night")
            self.assertEqual(list(bound.fields["target"].choices), choices)
            for choice in [*st["seats"], "pass", "abstain", None, False]:
                self.assertEqual(bool(bound.validate({"target": choice})[0]), choice in choices)
        potions = spec(st, witch, "night", {"wolf_target": self.me})
        for data, allowed in [
            ({"action": "save"}, True),
            ({"action": "poison", "target": self.wolf}, True),
            ({"action": "pass"}, True),
            ({"action": "save", "target": self.wolf}, False),
            ({"action": "poison", "target": witch}, False),
            ({"action": "poison"}, False),
            ({"action": "pass", "target": self.me}, False),
        ]:
            self.assertEqual(bool(potions.validate(data)[0]), allowed)
        st["witch_potions"]["heal"] = False
        requests = []
        for hidden in (self.ally, self.me):
            move, row, sent = self.act(
                "night",
                [reply("use_potion", {"action": "save"}), reply("use_potion", {"action": "pass", "thought": "还不确定"})],
                witch,
                {"wolf_target": hidden},
            )
            self.assertEqual(row["attempts"][0]["issue"], "action")
            self.assertEqual(move, {"action": "pass", "thought": "还不确定"})
            requests.append(sent)
        self.assertEqual(*requests)
        st["witch_potions"]["poison"] = False
        self.assertFalse(spec(st, witch, "night").allowed)

    def test_signup_direction_badge_and_last_words(self):
        st = table(12)
        st, _ = e.step_night(st, {})
        signup = spec(st, "A", "signup")
        self.assertTrue(signup.validate({"run": True})[0])
        self.assertFalse(signup.validate({"run": 1})[0])
        st, _ = e.step_signup(st, {"A": {"run": True}})
        st, _ = e.step_dawn(st, {})
        self.assertFalse(spec(st, "B", "direction").allowed)
        direction = spec(st, "A", "direction")
        for value in ("cw", "ccw", "left", False):
            self.assertEqual(bool(direction.validate({"direction": value})[0]), value in ("cw", "ccw"))
        e._kill_player(st, "A", "放逐")
        st.update(lost="A", sheriff="")
        st["players"]["B"]["revealed"] = True
        badge = spec(st, "A", "badge")
        for value in ("A", "B", "C", "pass"):
            self.assertEqual(bool(badge.validate({"target": value})[0]), value in ("C", "pass"))
        st.pop("lost")
        e.begin_words(st, ["A"])
        words = spec(st, "A", "farewell")
        self.assertTrue(words.validate({"speech": "我先走了"})[0])
        self.assertTrue(words.validate({"speech": "", "pass": True})[0])
        self.assertFalse(words.validate({"speech": ""})[0])
        self.assertFalse(spec(st, "B", "farewell").allowed)

    def test_preserves_action_id_over_failure_and_recovery_not_between_turns(self):
        st, s = self.st, self.me
        st["phase"] = "day_speech"
        tasks = {s: (s, "day_speech", {"floor": "base"})}
        answers = {}

        def batch(responses):
            with patch("aiarena.models.connections.call", side_effect=responses):
                [(key, move, row)] = room.batch(st, tasks, {s: GEMINI}, [GEMINI], room.bot, current=lambda: True)
            room.accept(st, answers, key, tasks[key], GEMINI, move, row)
            return row

        first = batch([reply("speak", {"speech": "久" * 301}) for _ in range(2)])
        self.assertFalse(answers)
        self.assertEqual(first["attempts"][0]["action_id"], first["action_id"])
        self.assertEqual(st["_agency"]["retry"]["day_speech/" + s + "/" + s]["cause"], "invalid")
        second = batch([reply("speak", {"speech": "继续聊"})])
        self.assertEqual(first["action_id"], second["action_id"])
        self.assertGreaterEqual(second["elapsed_ms"], first["elapsed_ms"])
        self.assertEqual(answers[s]["speech"], "继续聊")
        self.assertNotIn("retry", st["_agency"])
        answers.clear()
        self.assertNotEqual(batch([reply("speak", {"pass": True, "speech": ""})])["action_id"], first["action_id"])


class SupervisorTest(unittest.TestCase):
    @patch.dict("games.mafia.runner.MODELS", {"openai|test": "test"})
    def test_transient_read_keeps_frame_and_private_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_MAFIA_DB": tmp + "/trial.db"}):
            from games.mafia.runner import MafiaManager

            manager = MafiaManager()
            try:
                mid = manager.create(9001, dict.fromkeys("ABCDEFGH", "openai|test"))
                manager.status.update(running=True)

                class ReadOk(BaseException):
                    pass

                with (
                    patch.object(manager, "active_id", side_effect=[sqlite3.OperationalError("transient"), mid]),
                    patch.object(manager, "_advance", side_effect=ReadOk) as advance,
                    self.assertLogs("games.mafia.runner", level="WARNING"),
                    self.assertRaises(ReadOk),
                ):
                    manager._loop()
                self.assertTrue(manager.status["running"])
                self.assertEqual(advance.call_args.args[1]["turn"], 0)
                manager._record_calls(
                    mid,
                    1,
                    [
                        dict(
                            seat="A",
                            model="test",
                            phase="night",
                            protocol="tool",
                            issue="target",
                            action_id="sample",
                            elapsed_ms=124,
                        )
                    ],
                )
                saved = manager.db.execute("SELECT diagnostics FROM calls WHERE match_id=?", (mid,)).fetchone()[0]
                self.assertEqual(json.loads(saved)["issue"], "target")
                self.assertNotIn("action_id", str(manager.calls(mid)))
                self.assertNotIn("diagnostics", str(manager.frame(mid, 0)))
            finally:
                manager.db.close()
