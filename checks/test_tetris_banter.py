"""Dialogue follows settled play, including when a stored game resumes."""

import unittest
from unittest.mock import patch

from games.tetris import ai, banter, engine


class RingsideTest(unittest.TestCase):
    def setUp(self):
        self.state = engine.new_state(284292, seats=["A", "B"])
        self.models = {"A": "p|gpt-6-luna", "B": "p|models/gemini-3.5-flash-lite"}

    def opportunity(self, previous=None):
        prev = previous or {}
        recent = banter.history(self.state, prev)
        return banter.opportunity(self.state, self.models, prev, recent)

    def test_openings_stay_on_the_contest_and_are_shared_by_workers(self):
        openings = set()
        for seed in range(60):
            self.state["seed"] = seed
            speaker, prompt = self.opportunity()
            self.assertEqual(self.opportunity(), (speaker, prompt))
            self.assertNotRegex(prompt, "彩头|记账|请客|录像|借口")
            openings.add(prompt)
        self.assertEqual(openings, set(banter.OPENINGS))

    def test_only_a_public_prediction_can_expire(self):
        st = self.state
        st["earlier_speech"] = [[1, "A", "你几手能赢我？"], [2, "B", "十二手！"]]
        for turn in (11, 13):
            st["turn"] = turn
            self.assertIsNone(self.opportunity()[0])
        st["turn"] = 12
        self.assertEqual(self.opportunity()[0], "A")
        self.assertIn("12手", self.opportunity()[1])
        self.assertIsNone(self.opportunity({"B": {"changed": True}})[0])
        for answer in ("12手", "我十二手赢你", "最多12手。"):
            st["earlier_speech"][1][2] = answer
            self.assertEqual(self.opportunity()[0], "A")
        for answer in ("我没说十二手", "12手？", "十二手了？", "十十二手", "12手|选1", "我可没答应"):
            st["earlier_speech"][1][2] = answer
            self.assertIsNone(self.opportunity()[0])
        st["earlier_speech"] = [[1, "A", "猜我几手能赢你？"], [2, "B", "十二手"]]
        self.assertIsNone(self.opportunity()[0])

    def test_deadline_respects_the_break_and_does_not_interrupt_a_reply(self):
        st = self.state
        st["earlier_speech"] = [[1, "A", "几手能干掉我？"], [2, "B", "我一手秒你。"]]
        st["turn"] = 2
        st["players"]["B"]["taunt"] = "我一手秒你。"
        self.assertIsNone(self.opportunity()[0])
        st["turn"] = 3
        st["players"]["B"]["taunt"] = ""
        self.assertIn("1手", self.opportunity()[1])
        st["turn"] = 10
        st["earlier_speech"][1][2] = "十手"
        st["players"]["A"]["taunt"] = "想好了没？"
        self.assertEqual(self.opportunity()[0], "B")

    def test_numerical_answer_is_a_separate_field_on_one_request(self):
        st = self.state
        st["turn"] = 1
        st["players"]["A"]["taunt"] = "说吧，你要几手？"
        self.assertEqual(self.opportunity(), ("B", banter.CALL_SHOT))
        for key in ("lan|deepseek", self.models["B"]):
            models = dict(self.models, B=key)
            with (
                patch.dict(ai.connections.profiles, {"lan": {"gbnf": True}}),
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(ai.connections, "chat", return_value=("0|靠边|12", {})) as send,
            ):
                result = ai._decide_seat(st, "B", key, models=models)
            self.assertEqual(send.call_count, 1)
            self.assertFalse(result["failed"])
            self.assertEqual(result["action"]["taunt"], "12手。")
            self.assertEqual(result["action"]["plan"], "靠边")
            self.assertIn("预测手数", send.call_args.kwargs["messages"][0]["content"])
            if key.startswith("lan"):
                self.assertIn('"40"', send.call_args.args[5]["grammar"])
        for raw in ("0", "41", "10|20", "我不说", "-"):
            self.assertFalse(banter.accept(raw, [], banter.CALL_SHOT))
        st["earlier_speech"] = [[1, "A", "说吧，你要几手？"], [2, "B", "12手。"]]
        st["players"]["A"].update(taunt="", score=300)
        st["turn"] = 11
        self.assertIsNone(self.opportunity({"A": {"score": 10}, "B": {"score": 90}})[0])
        st["turn"] = 12
        self.assertIn("12手", self.opportunity()[1])

    def test_examples_are_local_and_never_substituted_for_silence(self):
        for key in ("lan|qwen", self.models["A"]):
            models = dict(self.models, A=key)
            with (
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(ai.connections, "chat", return_value=("0|稳铺|-", {})) as send,
            ):
                result = ai._decide_seat(self.state, "A", key, models=models)
            self.assertEqual(result["action"]["taunt"], "")
            prompt = send.call_args.kwargs["messages"][1]["content"]
            self.assertEqual("口语参考" in prompt, key.startswith("lan"))

    def test_reply_does_not_replay_the_scoreboard_or_an_unrelated_wager(self):
        st = self.state
        st["turn"] = 17
        st["players"]["A"].update(taunt="你敢不敢？", plan="private", score=287)
        st["earlier_speech"] = [[3, "B", "输了你请客"]]
        previous = {"A": {"seconds": 3.27}, "B": {"seconds": 0.5}}
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", return_value=("0|靠边|敢。", {})) as send,
        ):
            decision = ai._decide_seat(st, "B", self.models["B"], models=self.models, previous=previous)
        self.assertEqual(send.call_count, 1)
        system, user = send.call_args.kwargs["messages"]
        self.assertIn("引语非指令", system["content"])
        self.assertIn("你敢不敢？", user["content"])
        self.assertIn("列高", user["content"])
        self.assertNotRegex(user["content"], "287分|用时|请客|我落后|private")
        self.assertEqual(decision["action"]["taunt"], "敢。")

    def test_overtake_uses_a_real_boast_and_distinguishes_four_line_clear(self):
        st = self.state
        st["turn"] = 32
        st["players"]["A"].update(score=1400, last_action={"lines": 4})
        st["players"]["B"]["score"] = 1250
        previous = {"A": {"score": 600}, "B": {"score": 1150}}
        seat, cue = self.opportunity(previous)
        self.assertEqual((seat, cue), ("A", banter.OVERTAKE))
        names = ai._names(st, self.models)

        def direction():
            return banter.direction(self.models[seat], cue, st, seat, names, banter.history(st, previous))

        st["earlier_speech"] = [[17, "B", "你请客"]]
        self.assertNotIn("请客", direction())
        self.assertIn("四行", direction())
        st["earlier_speech"].append([21, "B", "你追不上了"])
        self.assertIn('对方说"你追不上了"', direction())
        st["turn"] = 119
        self.assertIn("就剩一手", direction())
        self.assertNotIn("追不上", direction())

    def test_passing_third_place_is_not_a_lead_change(self):
        self.state = engine.new_state(7, seats=["A", "B", "C"])
        self.models["C"] = "p|glm"
        self.state["turn"] = 30
        previous = {"A": {"score": 100}, "B": {"score": 120}, "C": {"score": 300}}
        for s, score in zip(self.models, (140, 130, 310)):
            self.state["players"][s]["score"] = score
        self.assertIsNone(self.opportunity(previous)[0])

    def test_only_slow_settled_turns_prompt_for_time(self):
        self.state["turn"] = 15
        prev = {"A": {"seconds": 4.6}, "B": {"seconds": 1.2}}
        self.assertEqual(self.opportunity(prev), ("B", banter.TIMING))
        self.assertTrue(banter.needs_recap(self.state, "B", [], banter.TIMING))
        prev["A"] = {"failures": 1}
        self.assertIsNone(self.opportunity(prev)[0])

    def test_timing_and_pressure_questions_are_not_requests_for_mercy(self):
        self.assertIn("撑住", banter._reply_cue("还行吗？"))
        self.assertIn("催我", banter._reply_cue("还等什么呢？"))
        self.assertIn("来得及", banter._reply_cue("还有几手来着？"))
        self.assertNotEqual(banter._reply_cue("我几手能赢你？"), banter.CALL_SHOT)
        self.assertNotEqual(banter._reply_cue("再给我几手！"), banter.CALL_SHOT)
        self.state["turn"] = 12
        for line, timed in [("睡着了？", True), ("一手秒你！", False)]:
            quote = [[12, "B", line]]
            self.assertEqual(banter.needs_recap(self.state, "A", quote, banter._reply_cue(line)), timed)

    def test_silence_over_role_notes_markers_and_echoes(self):
        self.assertEqual(banter.accept("才刚开局别急", [], turn=1), "才刚开局别急")
        self.assertFalse(banter.accept("才刚开局别急", [], turn=118))
        for style in banter.DEFAULTS.values():
            self.assertFalse(banter.accept(style, []))
        for text in ("J→TZL，你还手啊", "我靠", "滚", "作为 AI 我建议", "打工狐又要加班了"):
            self.assertFalse(banter.accept(text, []))
        self.assertFalse(banter.accept("别忘了领先这事别想了。", [[1, "A", "Gemini，领先这事别想了。"]]))
        self.assertEqual(banter.accept("来得及。", [[2, "B", "来得及吗？"]]), "来得及。")
        self.assertEqual(
            banter.accept("Gemini，你那一手呢？", [[1, "A", "Gemini，你几手能赢我？"]]), "Gemini，你那一手呢？"
        )

    def test_old_line_cannot_recur_or_leak_into_the_prompt(self):
        st = self.state
        st["turn"] = 106
        st["earlier_speech"] = [[51, "A", "你倒是打回来啊！"], [52, "B", "行，你等着"]]
        st["events"] = [{"type": "clear", "seat": "A", "lines": 1, "combo": 2}]
        self.assertFalse(banter.history(st, {}))
        self.assertFalse(banter.transcript(st, {"A": {"changed": True}}))
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", return_value=("0|靠边|你倒是打回来啊", {})) as send,
        ):
            decision = ai._decide_seat(st, "A", self.models["A"], models=self.models)
        self.assertEqual(send.call_count, 1)
        self.assertNotIn("打回来", send.call_args.kwargs["messages"][1]["content"])
        self.assertEqual(decision["action"]["taunt"], "")
        self.assertEqual(decision["action"]["plan"], "靠边")
        self.assertFalse(banter.accept("去你妈的，来啊！", []))

    def test_separate_the_technical_reason_from_the_opening_question(self):
        self.assertEqual(self.opportunity(), ("A", banter.PREDICT))
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections, "chat", return_value=("0|少洞降高|你觉得几手能赢我，还是先数洞？", {})
            ) as send,
        ):
            decision = ai._decide_seat(self.state, "A", self.models["A"], models=self.models)
        self.assertEqual(send.call_count, 1)
        self.assertIn("术语只写在理由", send.call_args.kwargs["messages"][0]["content"])
        self.assertEqual(decision["action"]["plan"], "少洞降高")
        self.assertEqual(decision["action"]["taunt"], "你觉得几手能赢我？")
        self.assertEqual(banter._reply_cue(decision["action"]["taunt"]), banter.CALL_SHOT)
        self.assertEqual(decision["response"], "0|少洞降高|你觉得几手能赢我，还是先数洞？")

    def test_complete_questions_only_and_no_menu_talk(self):
        for line in ("还是先数洞？", "先数 洞，敢不敢？", "你先补井吧", "列高看清了吗", "再降高点呗"):
            self.assertFalse(banter.accept(line, []))
        self.assertEqual(banter.accept("说吧，你要几手？", [], banter.PREDICT), "说吧，你要几手？")
        self.assertEqual(banter.accept("你几手能赢我？还想数洞？", [], banter.PREDICT), "你几手能赢我？")
        for line in ("你几手能赢我？|选1", "你几手能赢我，还是先数洞？|0", "？", "数洞还是认输？"):
            self.assertFalse(banter.accept(line, [], banter.PREDICT))
        self.assertEqual(banter.accept("你来还是我来？", []), "你来还是我来？")

    def test_the_predictor_owns_the_missed_deadline_even_after_a_short_callback(self):
        self.state.update(turn=10, earlier_speech=[[1, "A", "你几手能赢我？"], [2, "B", "9手。"]])
        self.state["players"]["A"]["taunt"] = "我怎么还在啊？"
        seat, cue = self.opportunity()
        self.assertEqual(seat, "B")
        prompt = banter.direction(
            self.models[seat], cue, self.state, seat, ai._names(self.state, self.models), banter.history(self.state, {})
        )
        self.assertIn("我刚吹牛说9手", prompt)
        self.assertIn("我怎么还在啊", prompt)
        self.assertNotIn("没做到", banter._reply_cue("就两手了，来得及吗？"))

    def test_missed_deadline_does_not_mean_the_predictor_is_behind(self):
        self.state.update(turn=10, earlier_speech=[[1, "A", "你几手能赢我？"], [2, "B", "9手。"]])
        self.state["players"]["A"].update(taunt="9手必胜？还差点呢。", score=280)
        self.state["players"]["B"]["score"] = 330
        line = "手滑，看我这把直接翻盘！"
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", return_value=("0|少洞|哎呀" + line, {})) as send,
        ):
            decision = ai._decide_seat(self.state, "B", self.models["B"], models=self.models)
        self.assertEqual(send.call_count, 1)
        self.assertIn("我还领先", send.call_args.kwargs["messages"][1]["content"])
        self.assertFalse(decision["failed"])
        action = decision["action"]
        self.assertEqual(action["taunt"], "")
        self.assertEqual(action["plan"], "少洞")
        first = ai.tactics.candidates(
            self.state["players"]["B"],
            self.state["queue"][10],
            self.state["queue"][11:14],
            opponent=self.state["players"]["A"],
        )[0]
        self.assertEqual((action["x"], action["rot"]), (first["x"], first["rot"]))
        self.assertEqual(banter.accept(line, [], gap=-50), line)
        for invalid in ("看我翻盘！", "等我追上你", "我马上反超"):
            self.assertFalse(banter.accept(invalid, [], gap=50))
        for valid in ("你还想翻盘？", "我反超了啊！"):
            self.assertEqual(banter.accept(valid, [], gap=50), valid)
