"""Unit tests for Shadow Council (Werewolf / Mafia) engine, AI, and SQLite runner."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from checks.mafia_fixtures import reply
from games import CATALOG, global_leaderboard
from games.mafia import ai as mafia_ai
from games.mafia import engine as mafia_engine
from games.mafia.names import roster, speaker_text, view_frame, view_response


class TestMafiaEngine(unittest.TestCase):
    def test_match_1_second_night_changes_only_under_edge(self):
        # Match #1, seed 4041: A witch, B/C wolves, D seer, E/F villagers.
        for rule in ("edge", "parity", "city", "legacy"):
            with self.subTest(rule=rule):
                st = mafia_engine.new_state(4041)
                self.assertEqual(st["win_rule"], "edge")
                if rule == "legacy":
                    st.pop("win_rule")
                    self.assertEqual(mafia_engine.win_rule(st), "parity")
                else:
                    st["win_rule"] = rule
                st, _ = mafia_engine.step_night(st, {"B":{"target":"A"}, "C":{"target":"A"}})
                st, _ = mafia_engine.step_day_speech(st, [])
                votes = {s: {"target": t} for s, t in zip("BCDEF", "EDBBB")}
                st, _ = mafia_engine.step_day_vote(st, votes)
                st, events = mafia_engine.step_night(st, {"C":{"target":"D"}})
                self.assertEqual(mafia_engine.alive_seats(st), list("CEF"))
                if rule == "edge":
                    self.assertEqual((st["phase"], st["winner"], st["win_reason"]), ("done","B,C","屠神"))
                    self.assertEqual(events[-1]["reason"], "屠神")
                    with self.assertRaises(ValueError):
                        mafia_engine.step_day_speech(st, [])
                else:
                    self.assertEqual(st["phase"], "day_speech")
                    st, _ = mafia_engine.step_day_speech(st, [])
                    st, _ = mafia_engine.step_day_vote(st, {s: {"target": t} for s,t in zip("CEF","ECC")})
                    self.assertEqual(st["winner_team"], "good")

    def test_edge_city_and_parity_are_exclusive(self):
        for rule, keep, expected in (
            ("edge", "ABCE", ""), ("parity", "ABCE", "人数达标"),
            ("edge", "ABD", "屠民"), ("city", "ABD", ""), ("city", "B", "屠城"),
            ("edge", "BC", "神民全灭"), ("edge", "E", "全狼出局"),
        ):
            with self.subTest(rule=rule, keep=keep):
                st = mafia_engine.new_state(4041, win_rule=rule)
                for s, p in st["players"].items():
                    p["alive"] = s in keep
                self.assertEqual(mafia_engine.check_winner(st), bool(expected))
                self.assertEqual(st["win_reason"], expected)

    def test_witch_last_poison_precedes_edge_and_no_ninth_night(self):
        st = mafia_engine.new_state(4041)
        st["players"]["D"]["alive"] = st["players"]["B"]["alive"] = False
        nxt, _ = mafia_engine.step_night(st, {"C":{"target":"A"}, "A":{"action":"poison","target":"C"}})
        self.assertEqual((nxt["winner_team"],nxt["win_reason"]), ("good","全狼出局"))
        st.update(day=8, phase="day_vote")
        nxt, _ = mafia_engine.step_day_vote(st, {})
        self.assertEqual((nxt["winner_team"],nxt["day"]), ("draw",8))
        nxt, _ = mafia_engine.step_day_vote(st, {"C":{"target":"A"}})
        self.assertEqual(nxt["win_reason"], "屠神")

    def test_hunter_can_save_last_edge_but_poison_blocks_shot(self):
        st = mafia_engine.new_state(77, mafia_engine.default_seats(8))
        hunter = mafia_engine.alive_seats(st, role="hunter")[0]
        wolf = mafia_engine.alive_seats(st, role="wolf")[0]
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        for s, p in st["players"].items():
            p["alive"] = s in (hunter, wolf) or p["role"] == "villager"
        actions = {wolf: {"target": hunter}, hunter: {"hunter_target": wolf}}
        nxt, _ = mafia_engine.step_night(st, actions)
        self.assertEqual(nxt["winner_team"], "good")
        st["players"][witch]["alive"] = True
        actions[witch] = {"action":"poison","target":hunter}
        nxt, _ = mafia_engine.step_night(st, actions)
        self.assertTrue(nxt["players"][wolf]["alive"])
        self.assertEqual(nxt["players"][hunter]["death_cause"], "毒杀")
        victim = mafia_engine.alive_seats(st, role="villager")[0]
        view = mafia_ai._hunter_view(st, hunter, poisoned=victim)
        self.assertIsNone(mafia_ai._validate(view, hunter, "hunter_shot", {"target":victim}))
        self.assertEqual(mafia_ai._validate(view, hunter, "hunter_shot", {"target":"pass"})["target"], "")
        self.assertTrue(st["players"][victim]["alive"])

    def test_no_requests_for_forced_actions(self):
        st = mafia_engine.new_state(4041, win_rule="city")
        for s, p in st["players"].items():
            p["alive"] = s in "AB"
        st["witch_potions"]["poison"] = False
        with patch.object(mafia_ai, "_call_model", side_effect=AssertionError("unnecessary inference")):
            actions, calls = mafia_ai.decide_night(st, {})
            self.assertFalse(calls)
            self.assertEqual(actions["B"]["target"], "A")
            self.assertEqual(actions["A"]["action"], "pass")
            st["players"]["A"]["alive"], st["players"]["D"]["alive"] = False, True
            actions, calls = mafia_ai.decide_night(st, {})
            self.assertEqual(actions["D"]["target"], "B")
            self.assertFalse(calls)
            st["seer_checks"].append({"day":1, "target":"B", "team":"wolf"})
            actions, calls = mafia_ai.decide_night(st, {})
            self.assertNotIn("D", actions)
            self.assertFalse(calls)

    def test_prompt_respects_private_information_and_compacts_votes(self):
        st = mafia_engine.new_state(4041)
        st, _ = mafia_engine.step_night(st, {"B":{"target":"F","note":"绝密狼刀"},
                                            "C":{"target":"F"}, "A":{"action":"save"}, "D":{"target":"B"}})
        st, _ = mafia_engine.step_day_speech(st, [{"seat":"E", "speech":"关键证据", "suspect":"C"}])
        prompt = lambda s: mafia_ai._build_user_prompt(st, s, st["phase"], {})
        self.assertIn("关键证据", prompt("F"))
        self.assertIn("已验", prompt("D"))
        self.assertIn("你救过F", prompt("A"))
        self.assertNotIn("绝密狼刀", prompt("C"))
        self.assertIn("绝密狼刀", mafia_ai._build_user_prompt(st,"C","night",{}))
        for secret in ("已验", "你救过", "绝密狼刀", "剩药", "farewell", "B狼人", "A女巫"):
            self.assertNotIn(secret, prompt("E"))
        target = "E"
        st, _ = mafia_engine.step_day_vote(st, {s: {"target":target, "reason":"无须重复的陈词"} for s in "ABC"})
        self.assertIn("A>E B>E C>E", prompt("F"))
        self.assertNotIn("无须重复的陈词", prompt("F"))
        self.assertNotIn("今晚", mafia_ai._build_user_prompt(st,"A","night",{},{"wolf_target":"F"}))

    def test_double_save_only_spends_both_on_six_player_opening(self):
        st = mafia_engine.new_state(4041)
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        actions = {s: {"target": witch} for s in mafia_engine.alive_seats(st, role="wolf")}
        actions[witch] = {"action": "save"}
        parsed = mafia_ai._validate(st, witch, "night", actions[witch], {"wolf_target": witch})
        self.assertEqual(parsed["action"], "save")
        self.assertEqual(parsed["target"], witch)
        result, events = mafia_engine.step_night(st, actions)
        self.assertTrue(result["players"][witch]["alive"])
        self.assertEqual(result["witch_potions"], {"heal":False,"poison":False})
        self.assertEqual(result["last_night"]["saved"], witch)
        self.assertTrue(any(e.get("self_save") for e in events))
        self.assertFalse(any("双药" in row["text"] for row in result["log"] if not row["secret"]))
        for case in ("old", "late", "no_poison", "eight"):
            with self.subTest(case=case):
                st = mafia_engine.new_state(4041, mafia_engine.default_seats(8 if case == "eight" else 6))
                if case == "old":
                    st.pop("double_save")
                if case == "late":
                    st["day"] = 2
                if case == "no_poison":
                    st["witch_potions"]["poison"] = False
                witch = mafia_engine.alive_seats(st, role="witch")[0]
                actions = {s: {"target":witch} for s in mafia_engine.alive_seats(st,role="wolf")}
                actions[witch] = {"action":"save"}
                parsed = mafia_ai._validate(st, witch, "night", actions[witch], {"wolf_target":witch})
                self.assertEqual(parsed["action"], "pass")
                result, _ = mafia_engine.step_night(st, actions)
                self.assertFalse(result["players"][witch]["alive"])
                self.assertTrue(result["witch_potions"]["heal"])

    def test_compaction_retains_claims_accusations_and_defenses(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        st, _ = mafia_engine.step_day_speech(st,[
            {"seat":"A","suspect":"B","speech":"我想继续听一听其他玩家的观点。"},
            {"seat":"B","suspect":"F","speech":"你今天的投票一定要有充分的理由。"},
            {"seat":"C","suspect":"E","speech":"我是预言家，昨晚验了他，查杀。"},
            {"seat":"D","suspect":"A","speech":"我还是坚持上一轮自己的看法。"},
        ])
        st["log"][-1]["defense"] = True
        prompt = mafia_ai._build_user_prompt(st,"F","day_vote",{})
        self.assertIn("A疑B",prompt)
        self.assertNotIn("听一听",prompt)
        self.assertIn("听一听",st["log"][1]["text"])
        for text in ("充分的理由","查杀","自己的看法"):
            self.assertIn(text,prompt)

    def test_reply_keeps_both_sides_and_skips_secret_lines(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        st, _ = mafia_engine.step_day_speech(st, [
            {"seat": "B", "speech": "D，你昨天那票怎么改了？"},
            {"seat": "C", "speech": "我还坐在这儿呢，谁说我倒了？", "suspect": "A"},
            {"seat": "E", "speech": "我想先看看大伙接下来怎么说。", "suspect": "A"},
            {"seat": "F", "speech": "我跟着E先听C怎么说。", "suspect": "A"},
        ])
        st["log"].append(dict(st["log"][-1], seat="A", target="D", text="绝密问题", secret=True))
        prompt = mafia_ai._build_user_prompt(st, "D", "day_speech", {})
        self.assertIn("你昨天那票怎么改了", prompt)
        self.assertIn("我还坐在这儿呢", prompt)
        self.assertNotIn("绝密问题", prompt)
        self.assertIn("接B", mafia_ai._speech_cue(st, "D"))
        st["log"][1]["text"] = "我再听一圈。"
        self.assertNotIn("别再等他", mafia_ai._speech_cue(st, "D"))
        st["log"][1]["text"] = "如果D昨晚死了，这局怎么算？"
        cue = mafia_ai._speech_cue(st, "D")
        self.assertIn("接B", cue)
        self.assertNotIn("你还活着", cue)

    def test_excerpts_mark_only_real_gaps_and_truncation(self):
        contiguous = "先听听。" * 7 + "我昨晚验F是狼。" + "请解释。" * 15
        self.assertEqual(mafia_ai._claim_excerpt(contiguous), contiguous[:63] + "…")
        split = "开场。" * 30 + "昨晚验F是狼。" + "请解释。" * 15
        excerpt = mafia_ai._claim_excerpt(split)
        self.assertEqual(len(excerpt), 64)
        self.assertEqual(excerpt.count("…"), 2)
        self.assertTrue(excerpt.endswith("…"))
        self.assertIn("昨晚验F是狼。", excerpt)
        end = "开场。" * 30 + "昨晚验F是狼。"
        self.assertTrue(mafia_ai._claim_excerpt(end).endswith("昨晚验F是狼。"))
        self.assertEqual(mafia_ai._old_claim("我是预言家。昨晚验F是狼。"), "我是预言家。昨晚验F是狼。")
        self.assertEqual(mafia_ai._old_claim("我是预言家。先听听。昨晚验F是狼。"), "我是预言家。…昨晚验F是狼。")

    def test_old_claim_keeps_late_results_and_repeated_punctuation(self):
        opening = "我是预言家，" + "一段铺垫" * 18
        for mark in "。！？；!?;…":
            with self.subTest(mark=mark):
                text = opening + "。先说一句" + mark + "查杀C，今天必须出他。"
                quote = mafia_ai._old_claim(text)
                self.assertLessEqual(len(quote), 42)
                self.assertTrue(quote.endswith("查杀C，今天必须出他。"), quote)
        for text in ("B查杀！！", "我是预言家？！金水C！！", "B查杀!?；"):
            self.assertEqual(mafia_ai._old_claim(text), text)

    def test_short_history_distinguishes_checks_from_reactions(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        st, _ = mafia_engine.step_day_speech(st, [
            {"seat": "B", "speech": "昨晚验F是狼，先出F。", "suspect": "F"},
            {"seat": "C", "speech": "B这预言家我不太信，等会再说。", "suspect": "B"},
            {"seat": "D", "speech": "我先听听大家的。"},
        ])
        st.update(day=2, phase="day_speech")
        st["log"].append(dict(st["log"][-1], day=2, seat="F", target="D", text="D昨天在跟风。"))
        prompt = mafia_ai._build_user_prompt(st, "D", "day_speech", {})
        self.assertIn("昨晚验F是狼", prompt)
        self.assertIn("我先听听大家的", prompt)
        self.assertIn("C疑B", prompt)
        self.assertNotIn("等会再说", prompt)
        self.assertNotIn("我先听听大家的", mafia_ai._build_user_prompt(st, "A", "day_vote", {}))

    def test_runoff_callback_only_uses_actual_public_ballots(self):
        st = mafia_engine.new_state(4041)
        st.update(day=2, phase="day_speech")
        st["log"].extend(dict(day=1, turn=i, type="vote", seat="C", target=dst, secret=i == 2)
                         for i, dst in enumerate("ABD", 1))
        self.assertEqual(mafia_ai._vote_switch(st), ("C", "A", "D"))
        self.assertIn("从A改投D", mafia_ai._speech_cue(st, "F"))
        st["log"][-1]["secret"] = True
        self.assertIsNone(mafia_ai._vote_switch(st))

    def test_long_room_claim_and_weighted_ballots_survive_compression(self):
        st = mafia_engine.new_state(23, mafia_engine.default_seats(12))
        st["phase"] = "day_speech"
        text = "我是预言家。" + "我想听你怎么解释。" * 10 + "昨晚验F是狼。"
        st, _ = mafia_engine.step_day_speech(st, [{"seat":"G", "speech":text, "suspect":"F"}])
        st["log"].extend(dict(day=1, turn=2, type="vote", seat=s, target="F", weight=1.5 if s == "E" else None)
                         for s in "ABCDE")
        st["log"].append(dict(day=1, turn=4, type="vote", seat="A", target="K"))
        st.update(day=2, phase="night")
        prompt = mafia_ai._build_user_prompt(st, "J", "night", {})
        self.assertIn("我是预言家", prompt)
        self.assertIn("昨晚验F是狼", prompt)
        self.assertIn("票ABCD>F E>F×1.5\n票A>K", prompt)
        self.assertEqual(st["log"][1]["text"], text)

    def test_no_rule_player_or_dialogue_on_model_failure(self):
        state = mafia_engine.new_state(4041)
        with patch.object(mafia_ai.connections, "chat", side_effect=OSError("offline")) as chat, \
                patch.object(mafia_ai.connections, "token_for", return_value=""):
            for key in (None, "", "local", "unknown", "provider|", "|model"):
                with self.assertRaises(ValueError):
                    mafia_ai._call_model(state, "A", key, "day_speech", {})
            chat.assert_not_called()
            for phase in ("day_speech", "day_vote", "farewell"):
                state["phase"] = phase
                if phase == "farewell":
                    state = mafia_engine.standard(4041, list("ABCDEF"))
                    mafia_engine.begin_words(state, ["A"])
                move, row = mafia_ai._call_model(state, "A", "openai|test", phase, {"A": "openai|test"})
                self.assertEqual(move, {})
                self.assertTrue(row["failed"])
                self.assertEqual(json.loads(row["response"]), {})

    def test_empty_turns_and_vote_reasons_are_never_dialogue(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        st, _ = mafia_engine.step_day_speech(st, [{"seat":"A", "speech":"  "}])
        self.assertEqual(st["log"][-1]["type"], "pass")
        self.assertFalse(st["last_speeches"])
        votes = {s: {"target":"A"} for s in "BCDEF"}
        votes["A"] = {"target":"B", "reason":"ballot only"}
        nxt, events = mafia_engine.step_day_vote(st, votes)
        self.assertFalse(any(row["type"] == "farewell" for row in nxt["log"] + events))
        votes["A"]["farewell"] = "explicit only"
        _, events = mafia_engine.step_day_vote(st, votes)
        self.assertEqual([e["text"] for e in events if e["type"] == "farewell"], ["explicit only"])

    @patch.object(mafia_ai, "_call_model", reply)
    def test_pause_speech_does_not_repeat_completed_calls(self):
        st = mafia_engine.new_state(5)
        st["phase"] = "day_speech"
        first, _ = mafia_ai.decide_day_speech(st, {}, on_speech=lambda _: False)
        st, _ = mafia_engine.step_day_speech(st, first)
        self.assertEqual(st["phase"], "day_speech")
        rest, _ = mafia_ai.decide_day_speech(st, {})
        st, _ = mafia_engine.step_day_speech(st, rest)
        self.assertEqual(st["phase"], "day_vote")
        self.assertEqual([s["seat"] for s in first + rest], st["seats"])

    @patch.object(mafia_ai, "_call_model", reply)
    def test_tie_has_one_defense_and_restricted_revote(self):
        st = mafia_engine.new_state(5)
        st["phase"] = "day_vote"
        tie = {s: {"target": target} for s, target in zip("CDEF", "ABAB")}
        st, _ = mafia_engine.step_day_vote(st, tie)
        self.assertEqual(st["pk"], ["A", "B"])
        talks, _ = mafia_ai.decide_day_speech(st, {})
        self.assertEqual([sp["seat"] for sp in talks], ["A", "B"])
        st, _ = mafia_engine.step_day_speech(st, talks)
        votes, _, _ = mafia_ai.decide_day_vote(st, {})
        self.assertEqual(set(votes), set("CDEF"))
        self.assertTrue(all(v["target"] in st["pk"] for v in votes.values()))
        self.assertIsNone(mafia_ai._validate(st, "D", "day_vote", {"target": "E"}))
        st, _ = mafia_engine.step_day_vote(st, dict(tie, A={"target":"B"}))
        self.assertFalse(st["pk"])
        self.assertEqual(st["phase"], "night")
        self.assertEqual(len(mafia_engine.alive_seats(st)), 6)

    def test_failed_speech_preserves_the_floor_and_completed_lines(self):
        api = mafia_ai.connections
        for dark in (True, False):
            for index in (0, 2):
                st = mafia_engine.new_state(4041)
                st["phase"] = "day_speech"
                if dark:
                    st["dark"] = True
                else:
                    st["_agency"] = {"minds": {}, "history": {}}
                order = mafia_ai.speech_order(st)
                cfg = {"models": dict.fromkeys(order, "openai|test")}
                live = []
                with self.subTest(dark=dark, index=index), patch.object(api, "token_for", return_value=""), \
                        patch.object(api, "chat", side_effect=[('{"speech":"ok"}', {})] * index + [api.PlatformError("http", "PRIVATE", 401)]):
                    lines, calls = mafia_ai.decide_day_speech(st, cfg, on_speech=live.append)
                    self.assertEqual([row["seat"] for row in live], order[:index])
                    self.assertEqual([row["seat"] for row in calls], order[:index + 1])
                    self.assertEqual(calls[-1]["failure_kind"], "access")
                    self.assertNotIn("PRIVATE", str(calls))
                    nxt, events = mafia_engine.step_day_speech(st, lines)
                    self.assertEqual(len(events), index)
                    if not index:
                        self.assertEqual(nxt, st)
                    self.assertEqual(nxt["phase"], "day_speech")
                    self.assertEqual(mafia_ai.speech_order(nxt), order[index:])
                    with patch.object(mafia_ai, "_call_model", reply):
                        rest, _ = mafia_ai.decide_day_speech(nxt, cfg)
                    self.assertEqual([r["seat"] for r in rest], order[index:])

    def test_voluntary_pass_does_not_invent_a_line_or_hold_the_floor(self):
        st = mafia_engine.new_state(4041)
        st.update(phase="day_speech", remaining_speakers=["A", "B"])
        live = []
        with patch.object(mafia_ai, "_call_model", side_effect=[({"speech": ""}, {}), ({"speech": "我投C"}, {})]):
            lines, _ = mafia_ai.decide_day_speech(st, {}, on_speech=live.append)
        nxt, events = mafia_engine.step_day_speech(st, lines)
        self.assertEqual(nxt["phase"], "day_vote")
        self.assertEqual([e["seat"] for e in events], ["B"])
        self.assertEqual([e["seat"] for e in live], ["B"])
        self.assertEqual(nxt["log"][-2]["type"], "pass")

    def test_night_does_not_stream_even_the_actor_or_retry(self):
        api = mafia_ai.connections
        for dark in (False, True):
            st = mafia_engine.new_state(4041)
            st["dark"] = dark
            signals = []
            with self.subTest(dark=dark), patch.object(api, "token_for", return_value=""), \
                    patch.object(api, "chat", side_effect=[("", {"_finish": "length"}),
                        ('{"target":"E"}', {"_thought": "PRIVATE"})]) as send:
                move, row = mafia_ai._call_model(st, "D", "openai|test", "night", {},
                                                on_stream=lambda *args: signals.append(args))
                self.assertEqual(move["target"], "E")
                self.assertEqual(send.call_count, 2)
                self.assertTrue(all(c.kwargs["publish"] is None for c in send.call_args_list))
                self.assertEqual(signals, [])
                self.assertEqual(row["thought"], "")

    def test_only_speaker_lights_up_in_mixed_wave(self):
        from games.mafia import room

        jobs = {s: (s, phase, {}) for s, phase in zip("ABCDE",
                ("night", "listen", "hunter_shot", "whisper", "day_speech"))}
        signals = []
        list(room.collect(jobs, dict.fromkeys(jobs, "openai|test"), lambda task: ({}, None),
                          acting=lambda *args: signals.append(args)))
        self.assertEqual(signals, [("E", ""), ("E", None)])
        signals.clear()
        list(room.collect(jobs, dict.fromkeys(jobs, "openai|test"), lambda task: ({}, None),
                          acting=lambda *args: signals.append(args), cancelled=set(jobs)))
        self.assertEqual(signals, [("E", ""), ("E", None)])

    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_historical_failure_is_redacted_without_losing_retry_status(self):
        from games.mafia.runner import MafiaManager

        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_MAFIA_DB": str(Path(tmp)/"mafia.db")}):
            mgr = MafiaManager()
            try:
                mid = mgr.create(4041, dict.fromkeys("ABCDEF", "openai|test"))
                mgr._record_calls(mid, 0, [{"failed": msg} for msg in
                    ("PRIVATE，已重试", "响应超时，PRIVATE", "请求受限，保留行动，自动重试")])
                calls = mgr.calls(mid)
                self.assertNotIn("PRIVATE", str(calls))
                self.assertEqual([c["retried"] for c in calls], [True, False, True])
                self.assertEqual(calls[-1]["failed"], "请求受限，保留行动，自动重试")
            finally:
                mgr.db.close()

    def test_chat_uses_actual_provider_adapter_and_usage(self):
        st = mafia_engine.new_state(4041)
        snapshots = []

        def transport(platform, token, body, publish):
            self.assertEqual([m["role"] for m in body["messages"]], ["system", "user"])
            self.assertEqual(body["max_completion_tokens"], 192)
            publish("一")
            publish("一二")
            return {"choices": [{"message": {"content": '{"speech":"发言","suspect":"B"}'}}],
                    "usage": {"prompt_tokens": 1024, "completion_tokens": 35,
                              "completion_tokens_details": {"reasoning_tokens": 15},
                              "prompt_tokens_details": {"cached_tokens": 768}}}

        with patch("aiarena.models.connections.call", side_effect=transport), patch("aiarena.models.connections.token_for", return_value=""):
            result, rec = mafia_ai._call_model(st, "A", "openai|test", "day_speech", {},
                                                on_stream=lambda seat, text: snapshots.append(text))
        self.assertEqual(result["speech"], "发言")
        self.assertEqual(rec["failed"], "")
        self.assertEqual(rec["thought"], "一二")
        self.assertEqual(snapshots, ["", "一", "一二", None])
        self.assertEqual(rec["usage"], {"input": 1024, "output": 35, "cached": 768, "reasoning": 15})

    def test_role_distribution_and_determinism(self):
        s1 = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        s2 = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        roles1 = [s1["players"][s]["role"] for s in s1["seats"]]
        roles2 = [s2["players"][s]["role"] for s in s2["seats"]]
        self.assertEqual(roles1, roles2)
        self.assertEqual(sorted(roles1), sorted(mafia_engine.ROLE_ROSTERS[6]))

        s8 = mafia_engine.new_state(77, mafia_engine.default_seats(8))
        roles8 = [s8["players"][s]["role"] for s in s8["seats"]]
        self.assertEqual(sorted(roles8), sorted(mafia_engine.ROLE_ROSTERS[8]))
        self.assertIn("hunter", roles8)

    def test_phase_limits_reach_adapter_without_changing_explicit_thinking(self):
        st = mafia_engine.new_state(4041)
        seen = []

        def transport(platform, token, body):
            seen.append(body.get("max_tokens",body.get("max_completion_tokens")))
            return {"choices":[{"message":{"content":'{"speech":"测试","target":"B","action":"pass"}'}}]}

        with patch("aiarena.models.connections.call", side_effect=transport), patch("aiarena.models.connections.token_for",return_value=""):
            for provider in ("openai|test","flyingrtx|zhipu:glm-4.7-flash"):
                for phase in ("night","day_vote","day_speech","day_speech","hunter_shot"):
                    mafia_ai._call_model(st, "A", provider, phase, {}, extra={"final_ballot":len(seen)%5==3})
            with patch("aiarena.models.connections.settings",return_value={"budget":2048,"mode":"on","effort":"low"}):
                mafia_ai._call_model(st,"A","openai|test","night",{})
        self.assertEqual(seen,[96,112,192,256,96,256,256,512,512,256,2048])

    def test_reasoning_retry_reuses_prompt_and_accounts_for_both_requests(self):
        st = mafia_engine.new_state(4041)
        first = {"choices":[{"finish_reason":"length","message":{"content":""}}],
                 "usage":{"prompt_tokens":109, "completion_tokens":256,
                          "completion_tokens_details":{"reasoning_tokens":256}}}
        second = {"choices":[{"finish_reason":"stop","message":{"content":'{"target":"E"}'}}],
                  "usage":{"prompt_tokens":109, "completion_tokens":12}}
        key = "openrouter|z-ai/glm-5.3-flash"
        with patch("aiarena.models.connections.call",side_effect=[first,second]) as call, patch("aiarena.models.connections.token_for",return_value=""):
            move, rec = mafia_ai._call_model(st,"D",key,"night",{})
        bodies = [c.args[2] for c in call.call_args_list]
        self.assertEqual([b["max_tokens"] for b in bodies],[256,512])
        self.assertTrue(all(b["reasoning"] == {"effort":"low"} and "enable_thinking" not in b for b in bodies))
        self.assertEqual(bodies[0]["messages"],bodies[1]["messages"])
        self.assertEqual(move["target"],"E")
        self.assertFalse(rec["failed"])
        self.assertEqual(rec["attempts"][0]["usage"]["reasoning"],256)
        self.assertEqual(rec["usage"]["output"],12)
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"ORBIT_MAFIA_DB":str(Path(tmp)/"mafia.db")}):
            from games.mafia.runner import MafiaManager
            mgr = MafiaManager()
            try:
                mid = mgr.create(4041,dict.fromkeys(st["seats"],key))
                mgr._record_calls(mid,1,[rec])
                self.assertEqual(mgr.db.execute("SELECT COUNT(*),SUM(input_tokens),SUM(output_tokens) FROM calls WHERE match_id=?", (mid,)).fetchone(),(2,218,268))
            finally:
                mgr.db.close()

    def test_openrouter_required_reasoning_uses_low_without_first_failing(self):
        api = mafia_ai.connections
        state = mafia_engine.new_state(4041)
        reply = {"choices":[{"finish_reason":"stop","message":{"content":'{"target":"E"}'}}]}
        for model, effort in (("glm-5.3-flash","low"), ("glm-5.4","low"), ("glm-5.2","high")):
            key = "openrouter|z-ai/" + model
            with self.subTest(model=model), patch.object(api,"call",return_value=reply) as send, \
                    patch.object(api,"token_for",return_value=""), patch.object(api,"settings",return_value=api.options()):
                move, record = mafia_ai._call_model(state,"D",key,"night",{})
                send.assert_called_once()
                body = send.call_args.args[2]
                self.assertEqual(body["reasoning"],{"effort":effort})
                self.assertEqual(body["max_tokens"],256)
                self.assertNotIn("reasoning_effort",body)
                self.assertFalse(record["failed"])
                self.assertEqual(move["target"],"E")

    def test_only_explicit_mandatory_reasoning_error_permits_one_compatibility_retry(self):
        api = mafia_ai.connections
        state = mafia_engine.new_state(4041)
        key = "openrouter|z-ai/glm-5.2"
        mandatory = api.PlatformError("http","Reasoning is mandatory for this endpoint and cannot be disabled.",400)
        reply = {"choices":[{"finish_reason":"stop","message":{"content":'{"target":"E"}'}}]}
        with patch.object(api,"token_for",return_value=""), patch.object(api,"settings",return_value=api.options({"mode":"off"})):
            with patch.object(api,"call",side_effect=[mandatory,reply]) as send:
                move, record = mafia_ai._call_model(state,"D",key,"night",{})
                first, second = [call.args[2] for call in send.call_args_list]
                self.assertEqual(first["reasoning"],{"effort":"none"})
                self.assertEqual(second,dict(first,reasoning={"effort":"low"}))
                self.assertFalse(record["failed"])
                self.assertEqual(move["target"],"E")
            for status,kind in ((400,"parameters"),(401,"access"),(402,"credits"),(429,"rate")):
                with self.subTest(status=status), patch.object(api,"call",side_effect=api.PlatformError("http","private",status)) as send:
                    _, record = mafia_ai._call_model(state,"D",key,"night",{})
                    send.assert_called_once()
                    self.assertEqual(record["failure_kind"],kind)
            with patch.object(api,"call",side_effect=mandatory) as send:
                _, record = mafia_ai._call_model(state,"D",key,"night",{})
                self.assertEqual(send.call_count,2)
                self.assertEqual(record["failure_kind"],"reasoning")

    def test_no_retry_on_invalid_content_moderation_or_cancelled_room(self):
        st = mafia_engine.new_state(4041)
        for finish, content, active, count in [
            ("stop","{}",True,1), ("content_filter","",True,1),
            ("length",'{"targ',False,1), ("length",'{"targ',True,2),
            ("max_tokens",'{"target":"E"}',True,1),
        ]:
            with self.subTest(finish=finish,content=content,active=active):
                reply = {"choices":[{"finish_reason":finish,"message":{"content":content}}]}
                with patch("aiarena.models.connections.call",return_value=reply) as call, patch("aiarena.models.connections.token_for",return_value=""):
                    mafia_ai._call_model(st,"D","openai|test","night",{},can_retry=lambda:active)
                self.assertEqual(call.call_count,count)
        with patch("aiarena.models.connections.settings",return_value={"budget":256,"mode":"on","effort":"low"}), \
                patch("aiarena.models.connections.token_for",return_value=""), \
                patch("aiarena.models.connections.call",return_value={"choices":[{"finish_reason":"length","message":{}}]}) as call:
            _,rec = mafia_ai._call_model(st,"D","openai|test","night",{})
        self.assertEqual(call.call_count,1)
        self.assertEqual(rec["failure_kind"],"limit")

    def test_final_speaker_vote_is_independent_and_private(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        cfg = {"models":dict.fromkeys(st["seats"], "openai|test")}
        st["remaining_speakers"] = ["F"]
        streams, talks = [], []
        raw = json.dumps({"speech":"我怀疑B","suspect":"B号","vote":{"target":"D","reason":"SEALED"}})
        nested = {"speech":{"vote":{"target":"D","reason":"SEALED"}}}
        self.assertIsNone(mafia_ai._validate(st, "F", "day_speech", nested, {"final_ballot":True}))

        def transport(platform, token, body, publish=None):
            self.assertIsNone(publish)
            return {"choices":[{"message":{"content":raw,"reasoning_content":"SEALED"}}]}

        with patch("aiarena.models.connections.call", side_effect=transport), patch("aiarena.models.connections.token_for",return_value=""):
            speeches, calls = mafia_ai.decide_day_speech(st,cfg,
                on_speech=talks.append, on_stream=lambda s,t: streams.append(t))
        st, events = mafia_engine.step_day_speech(st,speeches)
        rec = calls[-1]
        self.assertNotIn("SEALED",json.dumps([st,events,talks,streams,rec["response"],rec["thought"]]))
        sealed = {"seat":"F","model":"openai|test","turn":st["turn"],"vote":rec["sealed_vote"]}
        with patch.object(mafia_ai, "_call_model", reply):
            votes, _, records = mafia_ai.decide_day_vote(st,cfg,sealed=sealed)
        self.assertEqual(votes["F"]["target"],"D")
        self.assertEqual(len(records),5)
        self.assertNotIn("F", [r["seat"] for r in records])
        self.assertEqual(st["last_speeches"][-1]["suspect"],"B")
        for stale in (dict(sealed,turn=0),dict(sealed,model="old"),dict(sealed,vote={"target":"F"})):
            with patch("aiarena.models.connections.chat",return_value=('{"target":"abstain"}',{})) as send, patch("aiarena.models.connections.token_for",return_value=""):
                votes, _, _ = mafia_ai.decide_day_vote(st,cfg,sealed=stale)
                self.assertEqual(votes["F"]["target"],"abstain")
                self.assertEqual(send.call_count, 6)
        self.assertNotIn("vote",mafia_ai._validate(st,"F","day_speech",{"speech":"发言","vote":{"target":"F"}},{"final_ballot":True}))
        st["pk"] = ["B","D"]
        self.assertNotIn("vote",mafia_ai._validate(st,"D","day_speech",{"speech":"辩护","vote":{"target":"B"}},{"final_ballot":True}))

    def test_full_cycle_witch_save_seer_and_vote_win(self):
        st = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        wolves = mafia_engine.alive_seats(st, team="wolf")
        goods = mafia_engine.alive_seats(st, team="good")
        seer = mafia_engine.alive_seats(st, role="seer")[0]
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        target = next(s for s in goods if s != witch)

        actions = {
            wolves[0]: {"target": target, "note": "首刀"},
            wolves[1]: {"target": target, "note": "同意"},
            seer: {"target": wolves[0], "note": "验狼"},
            witch: {"action": "save", "target": "", "note": "救人"},
        }
        nxt, evs = mafia_engine.step_night(st, actions)
        self.assertEqual(nxt["phase"], "day_speech")
        self.assertEqual(nxt["last_night"]["saved"], target)
        self.assertEqual(nxt["last_night"]["killed"], [])
        self.assertFalse(nxt["witch_potions"]["heal"])
        self.assertEqual(nxt["seer_checks"][0]["target"], wolves[0])
        self.assertEqual(nxt["seer_checks"][0]["team"], "wolf")

        speeches = [{"seat": s, "speech": "测试发言", "suspect": wolves[0]} for s in nxt["seats"]]
        nxt, _ = mafia_engine.step_day_speech(nxt, speeches)
        self.assertEqual(nxt["phase"], "day_vote")

        votes = {s: {"target": wolves[0], "reason": "查杀"} for s in nxt["seats"] if s != wolves[0]}
        nxt, _ = mafia_engine.step_day_vote(nxt, votes)
        self.assertFalse(nxt["players"][wolves[0]]["alive"])
        self.assertEqual(nxt["phase"], "night")
        self.assertEqual(nxt["day"], 2)

        # Witch poisons second wolf on night 2 -> good wins
        actions2 = {
            wolves[1]: {"target": target, "note": "继续"},
            witch: {"action": "poison", "target": wolves[1], "note": "毒狼"},
        }
        nxt, _ = mafia_engine.step_night(nxt, actions2)
        self.assertEqual(nxt["phase"], "done")
        self.assertEqual(nxt["winner_team"], "good")
        self.assertEqual(nxt["result"], "好人阵营胜")

    def test_hunter_shot_on_exile_and_wolf_win(self):
        st = mafia_engine.new_state(77, mafia_engine.default_seats(8))
        hunter = mafia_engine.alive_seats(st, role="hunter")[0]
        wolves = mafia_engine.alive_seats(st, team="wolf")
        goods = mafia_engine.alive_seats(st, team="good")
        st["phase"] = "day_vote"

        # Leave only 2 wolves, hunter, and 1 other good
        keep = {wolves[0], wolves[1], hunter}
        other_good = next(s for s in goods if s != hunter)
        keep.add(other_good)
        for s in st["seats"]:
            if s not in keep:
                st["players"][s]["alive"] = False

        votes = {s: {"target": hunter, "reason": "放逐测试"} for s in keep if s != hunter}
        nxt, evs = mafia_engine.step_day_vote(
            st, votes, hunter_shot={"target": other_good, "note": "误伤"}
        )
        self.assertFalse(nxt["players"][hunter]["alive"])
        self.assertFalse(nxt["players"][other_good]["alive"])
        self.assertEqual(nxt["players"][other_good]["death_cause"], "猎人带走")
        self.assertEqual(nxt["winner_team"], "wolf")
        self.assertEqual(nxt["phase"], "done")

    @patch.object(mafia_ai, "_call_model", reply)
    def test_scripted_match_finishes_cleanly(self):
        st = mafia_engine.new_state(1234, mafia_engine.default_seats(6), max_days=8)
        cfg = {"models": {s: "openai|test" for s in st["seats"]}}
        for _ in range(30):
            if st["phase"] == "done":
                break
            if st["phase"] == "night":
                actions, _ = mafia_ai.decide_night(st, cfg)
                st, _ = mafia_engine.step_night(st, actions)
            elif st["phase"] == "day_speech":
                speeches, _ = mafia_ai.decide_day_speech(st, cfg)
                st, _ = mafia_engine.step_day_speech(st, speeches)
            elif st["phase"] == "day_vote":
                votes, shot, _ = mafia_ai.decide_day_vote(st, cfg)
                st, _ = mafia_engine.step_day_vote(st, votes, hunter_shot=shot)
        self.assertEqual(st["phase"], "done")
        self.assertIn(st["winner_team"], ("good", "wolf", "draw"))

    def test_spoken_names_leave_decision_ids_intact(self):
        models = dict(zip("ABCDEFGH", [
            "fly|dashscope:deepseek-v4.1", "fly|moonshot:kimi-k3", "fly|tencent:HY4-flash",
            "fly|zhipu:GLM-5.4", "openai|gpt-5", "gemini|gemini-3.5", "x|grok-4", "fly|qwen3",
        ]))
        render = speaker_text(models)
        self.assertEqual(list(roster(models).values()), ["蓝色大肥鱼", "Kimi", "混元四", "智谱", "GPT", "Gemini", "Grok", "千问"])
        self.assertEqual(render("A号跟B，C号位投D。E、F、G 号，AB双狼？"), "蓝色大肥鱼跟Kimi，混元四投智谱。GPT、Gemini、Grok，蓝色大肥鱼、Kimi双狼？")
        self.assertEqual(render("GPT、AI、PK、Kimi和HY4聊GLM-5.4"), "GPT、AI、PK、Kimi和混元四聊智谱")
        self.assertEqual(render("一号查杀2号"), "蓝色大肥鱼查杀Kimi")
        frame = {"state": {"log":[{"seat":"A","target":"D","text":"投给 D 号"}],
                           "last_speeches":[{"seat":"B","text":"G，被我逮到了吧？"}],
                           "wolf_history":[{"seat":"C","target":"B","note":"刀B"}]},
                 "events":[{"type":"speech","seat":"B","text":"G，被我逮到了吧？"}]}
        view_frame(frame,models)
        self.assertEqual(frame["state"]["log"][0], {"seat":"A","target":"D","text":"投给智谱"})
        self.assertEqual(frame["state"]["last_speeches"][0]["text"], frame["events"][0]["text"])
        self.assertEqual(frame["state"]["wolf_history"][0]["note"], "刀Kimi")
        response = json.loads(view_response('{"speech":"点E","suspect":"E"}',render))
        self.assertEqual(response, {"speech":"点GPT", "suspect":"E"})
        self.assertEqual(len(set(roster(dict.fromkeys("ABCDEFGH",models["A"])).values())),8)

    def test_table_talk_uses_public_cues_and_avoids_echoes(self):
        st = mafia_engine.new_state(4041)
        st["phase"] = "day_speech"
        self.assertIn("首麦", mafia_ai._speech_cue(st, "A"))
        st["log"].append(dict(type="speech", day=1, turn=1, seat="B", text="我踩A",target="A"))
        self.assertIn("B", mafia_ai._speech_cue(st, "A"))
        st["log"].append(dict(type="speech", day=1, turn=1, seat="C", text="秘密",target="A",secret=True))
        self.assertNotIn("C", mafia_ai._speech_cue(st, "A"))
        value = mafia_ai._validate(st, "A", "day_speech", {"speech":"B怀疑A，我倒想投D。", "suspect":"D号"})
        self.assertEqual(value["suspect"], "D")
        self.assertEqual(value["speech"], "B怀疑A，我倒想投D。")
        for line in ("B疑C", "B怀疑A", "B号 怀疑 C号，D疑E。", "A：「B」",
                     "确认存活，无异常。", "局势尚不明朗", "暂无异常！", "暂无发言"):
            self.assertIsNone(mafia_ai._validate(st, "A", "day_speech", {"speech": line}), line)
        self.assertIsNone(mafia_ai._validate(st, "A", "day_speech", {"speech":"我过，B：跟票，C：我也是。"}))
        self.assertIsNone(mafia_ai._validate(st, "A", "day_speech", {"speech":"中文台词，点人用字母"}))
        for line in ("综合以上分析，D是我验的金水。", "我报验D为狼，昨夜查验所得。",
                     "昨夜验D为狼，今天建议先投D。", "请说明验人依据。", "我是A号预言家。",
                     "A昨晚验了D。", "暂无发言？刚才是谁在说话？"):
            self.assertEqual(mafia_ai._validate(st, "A", "day_speech", {"speech": line})["speech"], line)
        st["pk"] = ["A","F"]
        self.assertIn("自辩", mafia_ai._speech_cue(st, "A"))

    def test_system_prompt_is_static_and_uses_only_seat_names(self):
        st = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        models = {
            "A": "openai|gpt-5",
            "B": "deepseek|deepseek-chat",
            "C": "openai|test",
            "D": "openai|test",
            "E": "openai|test",
            "F": "openai|test",
        }
        p1 = mafia_ai._build_system_prompt(st, "A", models)
        st["day"] = 3
        st["turn"] = 7
        p2 = mafia_ai._build_system_prompt(st, "A", models)
        self.assertEqual(p1, p2)
        self.assertNotIn("gpt-5", p1)
        self.assertNotIn("deepseek-chat", p1)
        self.assertEqual(p1, mafia_ai._build_system_prompt(st,"A",{}))
        self.assertIn("A号女巫",p1)


class TestMafiaRunnerAndHub(unittest.TestCase):
    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_pending_vote_survives_reopen_but_not_model_swap_or_delete(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"ORBIT_MAFIA_DB":str(Path(tmp)/"mafia.db")}):
            from games.mafia.runner import MafiaManager
            mgr = MafiaManager()
            models = dict.fromkeys(mafia_engine.default_seats(), "openai|test")
            mid = mgr.create(1,models)
            rec = {"seat":"F","model":models["F"],"sealed_vote":{"target":"D","reason":"SEALED"}}
            mgr._record_calls(mid,2,[rec])
            mgr.db.commit()
            mgr.db.close()
            mgr = MafiaManager()
            self.assertEqual(mgr._ballot(mid)["vote"]["target"],"D")
            self.assertNotIn("SEALED",json.dumps([mgr.calls(mid),mgr.status_payload(),mgr.frame(mid,0)]))
            with self.assertRaises(ValueError):
                mgr.control({"action":"seat_model","seat":"F","model":"local"})
            self.assertIsNotNone(mgr._ballot(mid))
            mgr.control({"action":"seat_model","seat":"F","model":"openai|other"})
            self.assertIsNone(mgr._ballot(mid))
            mgr._record_calls(mid,3,[rec])
            mgr.control({"action":"delete","target":mid})
            self.assertIsNone(mgr._ballot(mid))
            mgr.db.close()

    def test_catalog_and_leaderboard_support_mafia(self):
        mafia = next(item for item in CATALOG if item["id"] == "mafia")
        self.assertEqual(mafia["status"], "live")
        self.assertEqual(mafia["route"], "/games/mafia")
        lb = global_leaderboard(
            [],
            [],
            [],
            labels={"m1": "Model 1"},
            mafia_matches=[
                {
                    "winner": "A,C",
                    "result": "狼人阵营胜",
                    "config": {"models": {"A": "m1", "B": "m2", "C": "m3"}},
                }
            ],
        )
        m1 = next(r for r in lb if r["model_key"] == "m1")
        self.assertEqual(m1["wins"], 1)
        self.assertEqual(m1["games_breakdown"]["mafia"], 1)

    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_runner_sqlite_crud_and_step(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_MAFIA_DB")
            os.environ["ORBIT_MAFIA_DB"] = str(Path(tmp) / "mafia.db")
            try:
                from games.mafia.runner import MafiaManager

                mgr = MafiaManager()
                seats = mafia_engine.default_seats(6)
                mid = mgr.create(999, {s: "openai|test" for s in seats}, max_days=6)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["state"]["phase"], "night")
                self.assertEqual(f0["state"]["win_rule"], "edge")
                with self.assertRaisesRegex(ValueError, "胜利条件"):
                    mgr.control({"action":"new", "models":dict.fromkeys(seats,"openai|test"), "win_rule":"typo"})
                self.assertEqual(mid, mgr.active_id())
                self.assertEqual(len(f0["state"]["seats"]), 6)

                payload = mgr.status_payload(include_models=True)
                self.assertEqual(payload["id"], mid)
                self.assertTrue(any(m["id"] == mid for m in payload["matches"]))

                # Verify delete falls back cleanly
                mgr.control({"action": "delete", "target": mid})
                self.assertNotEqual(mgr.active_id(), mid)
                with self.assertRaises(ValueError):
                    mgr.control({"action": "play"})
                valid = dict.fromkeys("ABCDEFGH", "openai|test")
                for bad in ({}, {"C":"openai|test"}, *[dict(valid, C=k) for k in ("local", "", None, "gone|model")]):
                    with self.assertRaises(ValueError):
                        mgr.control({"action":"new", "count":8, "models":bad})
                self.assertFalse(mgr.status["running"])
                for alt in ({"win_rule":"city"}, {"win_rule":"parity"}, {"free_interruption":True}):
                    with self.assertRaisesRegex(ValueError, "标准暗牌"):
                        mgr.control({"action": "new", "count": 8, "models":valid, **alt})
                mgr.control({"action": "new", "count": 8, "models":valid})
                self.assertTrue(mgr.match_info(mgr.active_id())["config"]["dark"])
                self.assertEqual(mgr.frame(mgr.active_id(),0)["state"]["win_rule"], "edge")
                self.assertTrue(mgr.status["running"])
                mgr.control({"action": "pause"})
                old_id = mgr.active_id()
                other_id = mgr.create(33, dict.fromkeys(seats, "openai|test"))
                mgr.control({"action": "select", "target": old_id})
                mgr.control({"action": "delete", "target": 1})
                self.assertEqual(mgr.active_id(), old_id)
                with self.assertRaisesRegex(ValueError, "另一窗口"):
                    mgr.control({"action": "play", "id": other_id})
                mgr.db.close()
            finally:
                if old is None:
                    os.environ.pop("ORBIT_MAFIA_DB", None)
                else:
                    os.environ["ORBIT_MAFIA_DB"] = old


if __name__ == "__main__":
    unittest.main()
