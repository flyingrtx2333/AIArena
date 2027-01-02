"""Seat-local records: recent conversations, past claims and results."""

import unittest
from copy import deepcopy
from itertools import combinations

from checks.mafia_fixtures import discussion, messages, request
from checks.test_mafia_dark import seats, table
from games.mafia import engine as e
from games.mafia import forum, identity, player, protocol, room


class TableContext(unittest.TestCase):
    def test_claims_preserve_speakers_negations_and_action_statements(self):
        for keyword in ("救", "毒", "药", "警徽流", "站边", "保", "归票", "铁狼", "摸了", "摸出", "摸过", "开枪", "带走"):
            line = f"小舟从警上聊到警下，反复跟我强调过好几次的那条{keyword}信息，我现在一句都不信"
            self.assertEqual(player._claim("好了。" + line + "！我过了。"), line)
        text = "昨晚我没救小舟。我没毒星弥！警徽流先验绫；这轮归票露娜。"
        self.assertEqual(player._claim(text), "昨晚我没救小舟；我没毒星弥；警徽流先验绫")
        self.assertEqual(player._claim("闲话" * 48 + "，我开枪带走澜。"), "我开枪带走澜")
        self.assertEqual(player._claim("我没有用药" + "啊" * 90), "")

    def test_system_budget_and_lineup_for_every_legal_deck(self):
        for size in e.ROLE_ROSTERS:
            for wolves in range(1, size // 2):
                for n in range(1, min(len(e.SPECIALS), size - wolves - 1) + 1):
                    for roles in combinations(e.SPECIALS, n):
                        deck = dict(wolves=wolves, villagers=size - wolves - n, specials=list(roles))
                        st = e.standard(1, e.default_seats(size), lineup=deck)
                        forum.enable(st, {})
                        for seat in st["seats"]:
                            system, user = messages(st, seat, "day_speech")
                            text = system["content"]
                            self.assertLessEqual(len(text), 250)
                            self.assertIn(f"{wolves}狼、{deck['villagers']}村民", text)
                            self.assertIn(st["players"][seat]["role_name"], text)
                            for role in e.SPECIALS:
                                self.assertEqual(e.ROLE_META[role]["name"] in text, role in roles)
                            self.assertEqual("首夜先警选" in text, size == 12)
                            self.assertEqual("被验的人并不知情" in user["content"], "seer" in roles)
                            self.assertNotRegex(user["content"], r"[{}]|memo|speech|thought|JSON")

    def test_today_is_verbatim_yesterday_is_short_attributed_evidence(self):
        st = table(12)
        names = st["_cast"]["names"]
        st.update(phase="day_speech", sheriff="C")
        line = f"我跳预言家，{names['B']}查杀！" + "长篇闲聊" * 55
        e._append_log(st, "speech", line, seat="A")
        e._append_log(st, "speech", "我拍民，我信他。", seat="C")
        e._append_log(st, "farewell", "我给你发金水。", seat="D")
        self.assertIn(names["A"] + "：" + line, request(st, "B"))
        st.update(phase="day_vote")
        target = seats(st, "villager")[-1]
        st, _ = e.step_day_vote(st, {s: {"target": target} for s in "ABC" if s != target})
        if st["phase"] == "farewell":
            e.step_words(st, "听警长的。")
        e._append_log(st, "speech", "到我了，昨天谁投了他？", seat="B")
        before = deepcopy(st)
        prompt = request(st, "B")
        for value in (
            "历史摘要（第1天）",
            names["A"] + "：我跳预言家",
            names["B"] + "查杀",
            "我拍民",
            "金水",
            "放逐投票",
            "弃票",
            "被放逐出局",
            "今日公开发言与事件",
            names["B"] + "：到我了，昨天谁投了他？",
        ):
            self.assertIn(value, prompt)
        self.assertNotIn("长篇闲聊", prompt)
        self.assertIn("[遗言] " + names[target] + "：听警长的。", prompt)
        self.assertEqual(st, before)
        st.update(day=3)
        self.assertNotIn("听警长的", request(st, "B"))

    def test_small_table_keeps_yesterdays_challenge_without_other_players_secrets(self):
        line = "没人跟他对跳的话，我这票先挂小舟。"
        for size in (6, 8, 12):
            st = table(size)
            me = seats(st, "villager")[0]
            other = seats(st, "wolf")[0]
            e._append_log(st, "speech", line, seat=other)
            e._append_log(st, "whisper", "暗中商量", seat=other, secret=True)
            st.update(day=2)
            text = request(st, me)
            self.assertEqual(st["_cast"]["names"][other] + "：" + line in text, size == 6)
            self.assertNotIn("暗中商量", text)
            st.update(day=3)
            self.assertNotIn(line, request(st, me))

    def test_speakers_left_and_no_reveal_are_distinct_from_election(self):
        st = table(6)
        st.update(phase="day_speech", remaining_speakers=["B", "C"])
        names = st["_cast"]["names"]
        text = request(st, "B", "day_speech")
        self.assertIn("投票前还能发言的只有：" + names["C"] + "。", text)
        self.assertIn("放逐后不会翻牌", request(st, "B"))
        st = table(12)
        st.update(election=["C", "D"])
        self.assertNotIn("放逐后不会翻牌", request(st, "B"))

    def test_last_speaker_cannot_wait_for_a_reply(self):
        st = table(6)
        st.update(phase="day_speech", remaining_speakers=["B", "C"])
        self.assertNotIn("你是这轮最后一个", request(st, "B", "day_speech"))
        room.resolve(st, {"B": {"speech": "你怎么知道的？"}})
        prompt = request(st, "C", "day_speech")
        self.assertIn("你是这轮最后一个", prompt)
        self.assertNotIn("投票前还能发言", prompt)

    def test_potion_cost_is_public_and_limited_to_first_day_speech(self):
        for size in (6, 8, 12):
            st = table(size)
            st.update(phase="day_speech", remaining_speakers=["A", "B"])
            rule = "首夜自救要花掉解药和毒药，救别人只花解药"
            self.assertEqual(rule in request(st, "A", "day_speech"), size == 6)
            self.assertNotIn(rule, request(st, "A", "day_vote"))
            for change in (dict(day=2), dict(pending_dawn=True), dict(double_save=False)):
                self.assertNotIn(rule, request(dict(st, **change), "A", "day_speech"))

    def test_own_vote_reminder_keeps_runoff_and_distinguishes_missed_ballots(self):
        st = table(6)
        names = st["_cast"]["names"]
        st.update(phase="day_vote")
        st, _ = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        st.update(phase="day_vote")
        st, _ = e.step_day_vote(st, {"C": {"target": "B"}, "D": {"target": "A"}, "F": {"_missed": True}})
        st.update(phase="day_speech", remaining_speakers=list("CDEFAB"))
        label = "你昨天的放逐票："
        self.assertIn(label + f"投了{names['A']}，复投时投了{names['B']}。", request(st, "C", "day_speech"))
        self.assertIn(label + "弃票，复投时未交票。", request(st, "F", "day_speech"))
        self.assertIn(label, request(st, "C", "day_vote"))
        self.assertNotIn(label, request(st, "C", "night"))
        self.assertNotIn(label, request(dict(st, day=3), "C", "day_speech"))

    def test_shared_vote_keeps_dead_voter_separate_from_todays_survivors(self):
        st = table(6)
        names = st["_cast"]["names"]
        st.update(phase="day_vote")
        for voter in ("B", "C"):
            e._append_log(st, "vote", "投给 A 号", seat=voter, target="A")
        e._append_log(st, "vote", "投给 A 号", seat="F", target="A", secret=True)
        e._kill_player(st, "C", "放逐")
        st["turn"] += 1
        e._append_log(st, "vote", "投给 A 号", seat="B", target="A")
        st.update(day=2, phase="day_speech", remaining_speakers=["D"])
        for phase in ("day_speech", "day_vote"):
            board = request(st, "D", phase).split("【当前局势】")[-1]
            self.assertIn(f"昨天首投，投给{names['A']}的有{names['B']}、{names['C']}。", board)
            self.assertIn(f"当中还在场的是{names['B']}。", board)
            self.assertNotIn("昨天复投", board)
        self.assertNotIn("当中还在场", request(st, "D", "night"))

    def test_only_unaddressed_bystander_gets_pass_first_after_a_public_reply(self):
        st = table(6)
        names = st["_cast"]["names"]
        st.update(phase="day_speech", remaining_speakers=["C", "D"])

        def fields():
            return list(protocol.bind(e.agent_view(st, "C"), "C", "day_speech").fields)

        e._append_log(st, "speech", "平安夜。", seat="A")
        e._append_log(st, "speech", names["A"] + "，你说呢？", seat="D", secret=True)
        self.assertLess(fields().index("speech"), fields().index("pass"))
        e._append_log(st, "speech", names["A"] + "，你怎么知道？", seat="B")
        self.assertLess(fields().index("pass"), fields().index("speech"))
        self.assertIn("这轮有人接过话了", request(st, "C", "day_speech"))
        for change in (dict(remaining_speakers=["C"]), dict(day=2), dict(pk=["C", "D"])):
            self.assertNotIn("这轮有人接过话了", request(dict(st, **change), "C", "day_speech"))
        e._append_log(st, "speech", names["C"] + "，你没回答我", seat="E")
        self.assertLess(fields().index("speech"), fields().index("pass"))
        self.assertNotIn("这轮有人接过话了", request(st, "C", "day_speech"))

    def test_only_witch_has_own_save_details_and_self_save_is_not_silver(self):
        st = table(6)
        witch = seats(st, "witch")[0]
        other = seats(st, "villager")[0]
        st.update(phase="day_speech", witch_saved=other, remaining_speakers=[witch, other])
        text = request(st, witch, "day_speech")
        reminder = "你用解药救过" + st["_cast"]["names"][other]
        self.assertIn(reminder + "，这是银水", text.split("【当前局势】")[0])
        self.assertNotIn(reminder, text.split("【当前局势】")[-1])
        self.assertNotIn(reminder, request(st, other, "day_speech"))
        self.assertNotIn(reminder, request(st, witch, "day_vote"))
        self.assertNotIn("这是银水", request(dict(st, witch_saved=witch), witch, "day_speech"))

    def test_gold_water_caution_targets_non_seer_good_and_self_saved_witch(self):
        st = table(6)
        witch = seats(st, "witch")[0]
        villager = seats(st, "villager")[0]
        seer = seats(st, "seer")[0]
        wolf = seats(st, "wolf")[0]
        st.update(phase="day_speech", witch_saved=witch, remaining_speakers=[witch, villager, seer, wolf])
        public_cue = "悍跳狼给好人发金水拉票很常见"
        self_save_cue = "你首夜被狼人刀过并自救"
        for phase in ("day_speech", "day_vote"):
            self.assertIn(public_cue, request(st, villager, phase))
            self.assertIn(public_cue, request(st, witch, phase))
            self.assertNotIn(public_cue, request(st, seer, phase))
            self.assertNotIn(public_cue, request(st, wolf, phase))
            witch_prompt = request(st, witch, phase)
            self.assertIn(self_save_cue, witch_prompt.split("【当前局势】")[0])
            self.assertNotIn(self_save_cue, request(st, villager, phase))
            self.assertNotIn(self_save_cue, request(dict(st, witch_saved=villager), witch, phase))
        self.assertNotIn(public_cue, request(dict(st, election=[villager, wolf]), villager, "day_speech"))

    def test_four_alive_is_a_possibility_not_a_role_count(self):
        st = table(6)
        st.update(phase="day_speech", remaining_speakers=["C", "D"])
        for seat in "AB":
            e._kill_player(st, seat, "狼刀")
        cue = "投错可能当场结束"
        self.assertIn(cue, request(st, "C", "day_speech"))
        self.assertNotIn(cue, request(st, "C", "day_vote"))
        self.assertNotIn(cue, request(dict(st, election=["C", "D"]), "C", "day_speech"))
        e._kill_player(st, "D", "狼刀")
        self.assertNotIn(cue, request(st, "C", "day_speech"))

    def test_voice_follows_seat_across_role_shuffles_and_only_on_the_mic(self):
        seen = {}
        roles = set()
        for seed in range(4):
            st = table(6, seed)
            roles.add(st["players"]["A"]["role"])
            for seat in st["seats"]:
                st.update(phase="day_speech", remaining_speakers=[seat])
                text = request(st, seat, "day_speech")
                voice, = [v for v in player._VOICES if v in text]
                self.assertEqual(voice, seen.setdefault(seat, voice))
                self.assertIn("你先开麦", text)
                self.assertIn("没事可以直接过", text)
                self.assertNotIn(voice, request(st, seat, "day_vote"))
        self.assertGreater(len(roles), 1)
        self.assertEqual(len(set(seen.values())), 6)
        e._append_log(st, "speech", "我没什么好讲的。", seat="A")
        self.assertNotIn("你先开麦", request(st, seat, "day_speech"))

    def test_one_model_has_a_distinct_voice_per_seat_even_after_eliminations(self):
        for size in (6, 8, 12):
            st = table(size)
            roster = st["seats"]
            models = dict.fromkeys(roster, "flyingrtx|workbuddy_4080:kimi-k3.2-flash")
            st["_cast"] = identity.cast(roster, models)
            st.update(phase="day_speech", remaining_speakers=roster)
            voices = {}
            for seat in roster:
                prompt = request(st, seat, "day_speech")
                voices[seat], = [v for v in player._VOICES if v in prompt]
            self.assertEqual(len(set(voices.values())), size)
            e._kill_player(st, roster[0], "放逐")
            st.update(day=2, remaining_speakers=roster[1:])
            self.assertIn(voices[roster[1]], request(st, roster[1], "day_speech"))

    def test_reply_removes_duplicate_highlight_but_keeps_the_original_and_own_information(self):
        st = table(6)
        me = seats(st, "witch")[0]
        first, second = seats(st, "wolf")
        saved = seats(st, "seer")[0]
        names = st["_cast"]["names"]
        st.update(phase="day_speech", remaining_speakers=[me, saved], witch_saved=saved)
        line = "解药没了也好"
        e._append_log(st, "speech", line, seat=first)
        self.assertEqual(request(st, me, "day_speech").count(line), 2)
        e._append_log(st, "speech", names[first] + "，你怎么知道？", seat=second)
        text = request(st, me, "day_speech")
        self.assertEqual(text.count(line), 1)
        self.assertIn("你用解药救过" + names[saved], text)
        self.assertIn("这轮有人接过话了", text)
        self.assertNotIn("相关短句", text)

    def test_repeated_mentions_only_count_public_regular_speeches_and_defer_to_direct_address(self):
        st = table(6)
        st.update(day=2, phase="day_speech", remaining_speakers=["F"])
        names = st["_cast"]["names"]

        def cue(**changes):
            return request(dict(st, **changes), "F", "day_speech").split("【轮到你行动】")[-1]

        repeated = "前面连续点了同一个人"
        e._append_log(st, "speech", names["A"], seat="B")
        e._append_log(st, "speech", names["A"], seat="C", secret=True)
        e._append_log(st, "speech", names["A"], seat="D")
        st["log"][-1]["campaign"] = True
        self.assertNotIn(repeated, cue())
        e._append_log(st, "speech", names["A"], seat="E")
        self.assertIn(repeated, cue())
        for change in (dict(day=3), dict(pk=["A", "F"]), dict(election=["F"])):
            self.assertNotIn(repeated, cue(**change))
        e._kill_player(st, "A", "狼刀")
        self.assertNotIn(repeated, cue())
        e._append_log(st, "speech", names["A"] + "和" + names["F"], seat="C")
        self.assertIn("有人提到你", cue())
        self.assertIn("说清投谁", cue())
        self.assertNotIn(repeated, cue())

    def test_last_speaker_keeps_the_claim_without_an_extra_excerpt_or_pass_nudge(self):
        st = table(6)
        me = seats(st, "witch")[0]
        a, b = seats(st, "villager")
        other = seats(st, "wolf")[0]
        name = st["_cast"]["names"][other]
        st.update(phase="day_speech", remaining_speakers=[me])
        e._append_log(st, "speech", name + "查杀。", seat=a)
        e._append_log(st, "speech", "今天出" + name, seat=b)
        text = request(st, me, "day_speech")
        self.assertIn(name + "查杀。", text)
        self.assertNotIn("相关短句", text)
        self.assertNotIn("这轮有人接过话了", text)
        self.assertIn("前面连续点了同一个人", text)

    def test_ballot_reminds_six_seat_players_only_of_initial_wolf_count(self):
        st = table(6)
        me = seats(st, "villager")[0]
        e._kill_player(st, seats(st, "wolf")[0], "放逐")
        st.update(day=2, phase="day_vote")
        self.assertIn("开局共2狼", request(st, me))
        self.assertNotIn("开局共", request(st, me, "day_speech"))
        self.assertNotIn("开局共", request(table(8), "A"))

    def test_first_simultaneous_whispers_start_at_each_wolf_on_the_same_circle(self):
        for size in (6, 8, 12):
            st = table(size)
            names = st["_cast"]["names"]
            order = st["seats"]
            before = deepcopy(st)
            for wolf in seats(st, "wolf"):
                start = order.index(wolf) if size == 6 else 0
                rotated = order[start:] + order[:start]
                label = "存活（顺时针）："
                public = label + "、".join(names[s] for s in order)
                personal = label + "、".join(names[s] for s in rotated)
                self.assertIn(personal, request(st, wolf, "whisper", round=1))
                self.assertIn(public, request(st, wolf, "whisper", round=2))
                self.assertIn(public, request(dict(st, day=2), wolf, "whisper", round=1))
                self.assertIn(public, request(st, wolf, "night"))
            self.assertEqual(st, before)

    def test_handoff_follows_the_last_public_speech_not_a_pass_secret_or_defense(self):
        st = table(6)
        st.update(phase="day_speech", remaining_speakers=["F"])
        names = st["_cast"]["names"]
        e._append_log(st, "speech", "昨天的发言", seat="A")
        st["day"] += 1
        self.assertNotIn("刚才说话的是", request(st, "F", "day_speech"))
        e._append_log(st, "speech", "我昨天投错了。", seat="B")
        e._append_log(st, "speech", "隐藏的发言", seat="C", secret=True)
        e._append_log(st, "speech", "竞选", seat="A")
        st["log"][-1]["campaign"] = True
        e._append_log(st, "speech", "平票", seat="D")
        st["log"][-1]["defense"] = True
        e._append_log(st, "pass", "放弃发言", seat="E")
        before = deepcopy(st)
        prompt = request(st, "F", "day_speech")
        self.assertIn(f"刚才说话的是{names['B']}。现在轮到你（{names['F']}）", prompt)
        self.assertEqual(prompt.count("我昨天投错了。"), 1)
        self.assertNotIn("隐藏的发言", prompt)
        self.assertEqual(st, before)
        self.assertNotIn("刚才说话的是", request(st, "F"))
        for changes in (dict(pk=["B", "F"]), dict(election=["A", "F"])):
            self.assertNotIn("刚才说话的是", request(dict(st, **changes), "F", "day_speech"))
        larger = table(8)
        larger.update(phase="day_speech", remaining_speakers=["F"])
        e._append_log(larger, "speech", "换人", seat="B")
        self.assertNotIn("刚才说话的是", request(larger, "F", "day_speech"))

    def test_handoff_compares_only_the_last_public_ballot_and_preserves_survivors(self):
        st = table(6)
        names = st["_cast"]["names"]
        st.update(phase="day_vote")
        for seat, target in (("B", "E"), ("C", "A")):
            e._append_log(st, "vote", "首投", seat=seat, target=target)
        st["turn"] += 1
        for seat, target in (("B", "A"), ("E", "A"), ("C", "E"), ("F", "E")):
            e._append_log(st, "vote", "复投", seat=seat, target=target)
        e._append_log(st, "vote", "不可见", seat="D", target="E", secret=True)
        e._kill_player(st, "E", "放逐")
        st.update(day=2, phase="day_speech", remaining_speakers=["C", "F"])
        e._append_log(st, "speech", "我也投错了。", seat="B")
        board = request(st, "C", "day_speech").split("【当前局势】")[-1]
        self.assertIn(f"昨天复投，{names['A']}收到2票，投票人是{names['B']}、{names['E']}。", board)
        self.assertIn(f"当中还在场的是{names['B']}。", board)
        self.assertIn(f"昨天复投，{names['E']}收到2票，投票人是你、{names['F']}。", board)
        self.assertEqual(board.count("收到2票"), 2)
        self.assertNotIn("投票人是", request(st, "C", "day_vote"))

    def test_abstention_in_runoff_does_not_reuse_a_previous_target(self):
        st = table(6)
        st.update(phase="day_vote")
        e._append_log(st, "vote", "首投", seat="B", target="A")
        st["turn"] += 1
        e._append_log(st, "vote", "弃票", seat="B")
        e._append_log(st, "vote", "未交票", seat="C")
        st["log"][-1]["missed"] = True
        st.update(day=2, phase="day_speech", remaining_speakers=["C"])
        e._append_log(st, "speech", "我昨天没投。", seat="B")
        text = request(st, "C", "day_speech")
        self.assertIn("你昨天的放逐票：未交票", text)
        self.assertNotIn("投票人是", text)

    def test_only_previous_speakers_are_marked_and_quoted_questions_stay_questions(self):
        st = table(6)
        me = seats(st, "villager")[0]
        past, coming = seats(st, "wolf")
        names = st["_cast"]["names"]
        st.update(phase="day_speech", remaining_speakers=[me, coming])
        e._append_log(st, "speech", "昨晚验了谁？你有刀口吗?", seat=past)
        e._append_log(st, "speech", "我也有话说。", seat=coming)
        text = request(st, me, "day_speech")
        self.assertIn("[已过麦] " + names[past] + "：昨晚验了谁？", text)
        self.assertNotIn("[已过麦] " + names[coming], text)
        self.assertIn(names[past] + "「昨晚验了谁？」", text)
        self.assertIn(names[past] + "「你有刀口吗?」", text)
        st.update(phase="day_vote")
        self.assertNotIn("[已过麦]", request(st, me))
        st.update(phase="day_speech", day=2)
        self.assertNotIn("[已过麦]", request(st, me, "day_speech"))

    def test_speech_sources_preserve_attribution_negation_and_visibility(self):
        st = table(6)
        me = seats(st, "villager")[0]
        wolf = seats(st, "wolf")[0]
        seer = seats(st, "seer")[0]
        names = st["_cast"]["names"]
        st.update(phase="day_speech", remaining_speakers=[me])
        e._append_log(st, "speech", "私下刀口不能引用", seat=me, secret=True)
        e._append_log(st, "speech", "首夜验了小舟。", seat=seer)
        e._append_log(st, "speech", "不一定救了小舟，哪来的警徽？", seat=wolf)
        e._append_log(st, "speech", "谁说我被救？", seat="A")
        before = deepcopy(st)
        text = request(st, me, "day_speech")
        context, task = text.split("【轮到你行动】")
        board = context.split("【当前局势】")[-1]
        self.assertIn(names[seer] + "「首夜验了小舟」", board)
        self.assertIn(names[wolf] + "「不一定救了小舟」", board)
        self.assertNotIn("私下刀口", board)
        self.assertNotIn("谁说我被救", board)
        self.assertNotIn("相关短句", task)
        self.assertNotIn("私下刀口", task)
        self.assertIn("谁说我被救", text)
        self.assertEqual(before, st)
        self.assertNotIn("相关短句", request(st, me, "day_vote"))

    def test_source_reminder_is_limited_to_first_day_standard_six(self):
        for size in (6, 8, 12):
            st = table(size)
            e._append_log(st, "speech", "我验了他。", seat="A")
            for seat in st["seats"]:
                role = st["players"][seat]["role"]
                st.update(phase="day_speech", remaining_speakers=[seat])
                enabled = size == 6 and role in ("villager", "witch")
                self.assertEqual("相关短句" in request(st, seat, "day_speech"), enabled)
            me = seats(st, "villager")[0]
            st.update(remaining_speakers=[me])
            for change in (dict(day=2), dict(pk=[me, "C"]), dict(pending_dawn=True), dict(election=["B", "C"])):
                self.assertNotIn("相关短句", request(dict(st, **change), me, "day_speech"))

    def test_public_history_keeps_both_ballots_and_sheriff_weight(self):
        st = table(12)
        names = st["_cast"]["names"]
        st.update(phase="day_vote", sheriff="A")
        st, _ = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        self.assertEqual(st["pk"], ["A", "B"])
        order = e.speech_order(st)
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, {"D": {"target": "A"}, "C": {"target": "B"}})
        self.assertEqual(st["day"], 2)
        text = request(st, "C")
        self.assertEqual(text.count("放逐投票："), 2)
        self.assertIn("平票辩护：" + "、".join(names[s] for s in order), text)
        self.assertIn(names["D"] + "从" + names["B"] + "改投" + names["A"], text)
        self.assertIn("今日无人出局", text)
        st.update(phase="day_vote")
        st, _ = e.step_day_vote(st, {"A": {"target": "B"}, "C": {"target": "B"}, "D": {"_missed": True}})
        text = request(st, "E")
        self.assertIn(names["B"] + " 2.5票", text)
        self.assertIn(names["D"] + "（未交票）", text)

    def test_public_runoff_has_only_eligible_voters_and_recent_defenses(self):
        st = table(6)
        names = st["_cast"]["names"]
        st.update(phase="day_vote")
        st, _ = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        first, second = e.speech_order(st)
        line = "我要是走了，你哪还有两个结果可以比？"
        room.resolve(st, {first: {"speech": line}})
        prompt = request(st, second, "day_speech")
        self.assertIn("你没有复投权", prompt)
        self.assertIn("能复投的是" + "、".join(names[s] for s in "CDEF"), prompt)
        self.assertIn("你说完就投票", prompt)
        room.resolve(st, {second: {"speech": "我不同意。"}})
        st, _ = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        self.assertIn(names["C"] + "仍投" + names["A"], request(st, "C"))
        self.assertIn("[你的辩护] " + names[first] + "：" + line, request(st, first))
        self.assertIn("[辩护] " + names[first] + "：" + line, request(st, "D"))
        st.update(day=3)
        self.assertNotIn(line, request(st, "D"))

    def test_three_alive_and_role_knowledge_use_only_public_facts(self):
        st = table(6)
        st.update(phase="day_speech")
        for seat in "ABC":
            e._kill_player(st, seat, "狼刀")
        first = e.speech_order(st)[0]
        system, task = messages(st, first, "day_speech")
        self.assertIn("预言家只验阵营", system["content"])
        self.assertIn("女巫仅持有解药时能看刀口", system["content"])
        self.assertIn("场上只剩三人", task["content"])
        self.assertIn("场上只剩三人", request(st, first, "day_vote"))
        self.assertNotIn("场上只剩三人", request(st, first, "night"))
        st["election"] = list("DE")
        self.assertNotIn("场上只剩三人", request(st, first, "day_vote"))

    def test_hidden_knife_and_saved_wolf_are_indistinguishable_to_villagers(self):
        st = table()
        me = seats(st, "villager")[0]
        witch = seats(st, "witch")[0]
        wolf = seats(st, "wolf")[0]
        saved, _ = e.step_night(st, {wolf: {"target": wolf}, witch: {"action": "save"}})
        empty, _ = e.step_night(st, {wolf: {"target": "pass"}, witch: {"action": "pass"}})
        self.assertEqual(messages(saved, me), messages(empty, me))
        self.assertNotEqual(messages(saved, witch), messages(empty, witch))
        self.assertIn("使用解药", request(saved, witch))
        self.assertNotIn("使用解药", request(saved, me))

    def test_seer_result_is_private_and_false_claim_remains_a_quote(self):
        st = table()
        seer, me, wolf = [seats(st, r)[0] for r in ("seer", "villager", "wolf")]
        st, _ = e.step_night(st, {seer: {"target": wolf}})
        claim = f"我是预言家，{st['_cast']['names'][me]}查杀。"
        e._append_log(st, "speech", claim, seat=wolf)
        self.assertIn("→ 狼人", request(st, seer))
        for s in (me, wolf):
            text = request(st, s)
            self.assertNotIn("→ 狼人", text)
            self.assertIn(st["_cast"]["names"][wolf] + "：" + claim, text)
            self.assertNotIn("已亮牌", text)

    def test_debrief_uses_only_personal_night_history_and_actual_final_cards(self):
        st = table()
        me = seats(st, "villager")[0]
        seer = seats(st, "seer")[0]
        wolf = seats(st, "wolf")[0]
        e._append_log(st, "whisper", "狼队独有", seat=wolf, secret=True)
        st, _ = e.step_night(st, {seer: {"target": wolf}})
        st.update(result="好人阵营胜", win_reason="全狼出局", phase="done")
        thread = [{"seat": me, "text": "你为什么点我？"}]
        for s in st["seats"]:
            text = discussion(st, s, thread)
            self.assertIn("赛后亮牌", text)
            self.assertIn(st["_cast"]["names"][wolf] + "：狼人", text)
            self.assertEqual("狼队独有" in text, s in seats(st, "wolf"))
            self.assertEqual("→ 狼人" in text, s == seer)
            self.assertIn(st["_cast"]["names"][me] + "问你：你为什么点我？", text)

    def test_campaign_projects_only_announced_information(self):
        st = table(12)
        me, first, second = seats(st, "villager")[:3]
        wolf = seats(st, "wolf")[0]
        boards = [e.step_night(st, {wolf: {"target": t}})[0] for t in (first, second)]
        for phase in ("signup", "day_speech", "day_vote"):
            self.assertEqual(messages(boards[0], me, phase), messages(boards[1], me, phase))
            self.assertIn("尚未公布", request(boards[0], me, phase))
            if phase == "signup":
                boards = [e.step_signup(b, {first: {"run": True}, second: {"run": True}})[0] for b in boards]
            elif phase == "day_speech":
                for board in boards:
                    while board["phase"] == "day_speech":
                        room.resolve(board, {e.speech_order(board)[0]: {"speech": "上警。"}})
