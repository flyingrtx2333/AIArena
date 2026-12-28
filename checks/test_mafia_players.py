import copy
import json
import os
import random
import time
import tempfile
import threading
import unittest
from unittest.mock import patch

from games.mafia import ai, debrief, engine, forum, player, room


def game(size=6, phase="day_speech", *, free_interruption=True):
    st = engine.new_state(4041, engine.default_seats(size), free_interruption=free_interruption)
    st["phase"] = phase
    forum.enable(st, {"A": "openai|test"})
    return st


def accept(st, task, payload):
    s, phase, extra = task
    result = player.validate(extra.get("view", st), s, phase, payload, extra, ai._validate)
    assert result is not None, (task, payload)
    return result


def settle(st, data):
    jobs = room.pending(st, {})
    assert jobs.keys() == data.keys(), (jobs.keys(), data.keys())
    actions = {k: accept(st, jobs[k], v) for k,v in data.items()}
    assert not room.pending(st, actions)
    return room.resolve(st, actions)


def hear(st, **options):
    return settle(st, {s: {"request": False, **options.get(s, {})} for s in room.pending(st,{})})


class PlayersTest(unittest.TestCase):
    def test_neighbors_are_the_fixed_table_not_the_remaining_speaking_order(self):
        st = game(8, free_interruption=False)
        st["players"]["B"]["alive"] = False
        for seat, adjacent in (("A", "HB"), ("D", "CE"), ("H", "GA")):
            prompt = player.prompt(st, seat, "day_speech", {"floor": "base"})
            facts = json.loads(prompt.splitlines()[1])
            self.assertEqual(facts["紧挨你的两座"], {s: st["_cast"]["names"][s] for s in adjacent})
            self.assertEqual(facts["固定座次（首尾相邻）"], "ABCDEFGH")

    def test_listeners_react_to_the_ballot_before_lights_out(self):
        st = game(8, phase="day_vote", free_interruption=False)
        st = settle(st, {s: {"target": "abstain"} for s in st["seats"]})
        self.assertEqual(st["phase"], "night")
        self.assertIn("白天投票结果", player.prompt(st, *room.pending(st, {})["A"]))
        st = hear(st, A={"expression": "wary"})
        result, night = st["log"][-2:]
        self.assertEqual(result["phase"], "day_vote")
        self.assertEqual(result["reactions"]["A"]["expression"], "wary")
        self.assertNotIn("reactions", night)
        self.assertEqual(night["day"], 2)

    def test_microphone_separates_the_players_own_purpose_from_the_public_line(self):
        st = game(8, free_interruption=False)
        task = ("A", "day_speech", {"floor": "base"})
        text = "我验的你啊。"
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = (json.dumps({"intent": "PRIVATE", "speech": text, "reply_to": "B"}), {})
            move, rec = room.bot(st, task, {"A": "openai|gpt-6-luna"})
            self.assertEqual(chat.call_count, 1)
            system, prompt = chat.call_args.kwargs["messages"]
        self.assertIn(player.MICROPHONE, system["content"])
        self.assertNotIn(player.MICROPHONE, player.system(st, "A", "listen"))
        self.assertIn("顶层先写intent", prompt["content"])
        self.assertEqual(move["_mind"]["intent"], "PRIVATE")
        self.assertEqual(json.loads(rec["response"])["speech"], text)
        self.assertNotIn("PRIVATE", str(rec))
        room.resolve(st, {"A": move})
        self.assertEqual(st["log"][-1]["text"], text)
        self.assertNotIn("PRIVATE", player.prompt(st, "B", "listen", {"can_bid": False}))

    def test_villager_knows_the_check_rule_but_not_the_check(self):
        st = game(8, free_interruption=False)
        seat = engine.alive_seats(st, role="villager")[0]
        st["seer_checks"] = [{"day": 1, "target": seat, "team": "good"}]
        self.assertIn("预言家只能在夜里验", player.system(st, seat, "day_speech"))
        self.assertNotIn("你的查验", player.prompt(st, seat, "day_speech", {"floor":"base"}))

    def test_revealed_role_by_name_overrides_an_old_guess_without_showing_live_cards(self):
        st = game(8, free_interruption=False)
        wolf, partner = engine.alive_seats(st, role="wolf")
        viewer = engine.alive_seats(st, role="villager")[0]
        forum.enable(st, {wolf: "gemini|gemini-3.5-flash-lite", partner: "openai|gpt-6-luna"})
        st["_agency"]["minds"][viewer] = {"beliefs": {wolf: "像好人"}}
        self.assertNotIn("全桌亲眼看过的明牌", player.prompt(st, viewer, "day_vote", {}))
        st["players"][wolf]["alive"] = False
        for phase, extra in (("listen", {"can_bid": False}), ("day_speech", {"floor": "base"}), ("day_vote", {})):
            message = player.prompt(st, viewer, phase, extra)
            self.assertGreater(message.index("全桌亲眼看过的明牌"), message.index("像好人"))
            self.assertIn('"昵称":"Gemini","身份":"狼人"', message)
            self.assertNotIn('"昵称":"GPT","身份"', message)

    def test_closed_microphones_use_only_the_current_public_floor(self):
        st = game(free_interruption=False)
        forum.enable(st, {"A": "openai|gpt-6-luna", "B": "gemini|gemini-3.5-flash-lite"})
        self.assertNotIn("floor", st["_agency"])
        opening = player.prompt(st, "A", "day_speech", {"floor": "base"})
        self.assertIn('剩余发言顺序 ["GPT","Gemini",', opening)
        self.assertEqual(opening.count('["GPT","Gemini",'), 1)
        self.assertNotIn("floor", st["_agency"])
        engine._append_log(st, "speech", "你怎么看，Gemini？", seat="A")
        engine._append_log(st, "speech", "刚才GPT也这么说。", seat="B")
        field = "此话之前就已闭麦，无法回这句"
        for phase, extra in (("listen", {"can_bid": False}), ("day_speech", {"floor": "base"})):
            message = player.prompt(st, "C", phase, extra)
            events = json.loads(next(line[4:] for line in message.splitlines() if line.startswith("新事件 ")))
            self.assertNotIn(field, events[-2])
            self.assertEqual(events[-1][field], ["GPT"])
        self.assertNotIn(field, str(st["log"]))
        st["phase"] = "day_vote"
        prompt = player.prompt(st, "D", "day_vote", {})
        self.assertIn('发言先后（说完即闭麦） ["GPT","Gemini"]', prompt)
        self.assertIn(field, prompt)
        engine._append_log(st, "vote", "投给B", seat="A", target="B")
        st.update(phase="day_speech", pk=["A", "B"])
        runoff = player.prompt(st, "A", "day_speech", {"floor": "base"})
        self.assertNotIn(field, runoff)
        self.assertNotIn("你开场", runoff)
        self.assertIn('剩余发言顺序 ["GPT","Gemini"]', runoff)

    def test_speaker_keeps_the_original_claim_when_a_later_player_misquotes_it(self):
        st = game(8, free_interruption=False)
        forum.enable(st, {"B": "gemini|gemini-3.5-flash-lite", "C": "openai|gpt-6-luna"})
        engine._append_log(st, "speech", "我没说他是狼。", seat="C")
        st["log"][-1].update(beats=[{"expression": "angry", "at": 0.6}],
                             reactions={"D": {"gesture": "shake", "look_at": "C"}})
        for s in "DEFGH":
            engine._append_log(st, "speech", "过。", seat=s)
        st["day"] = 2
        engine._append_log(st, "speech", "GPT昨天说他是狼。", seat="B")
        st["log"][-1].update(reactions={"E": {"gesture": "nod", "look_at": "B"}})
        st["_agency"]["minds"]["A"] = {"seen": len(player.visible(st, "A"))}
        before = copy.deepcopy(st)
        for phase, extra in (("day_speech", {"floor": "base"}), ("day_vote", {})):
            prompt = player.prompt(st, "A", phase, extra)
            self.assertEqual(prompt.count("我没说他是狼。"), 1)
            self.assertIn('"发言人":"GPT","text":"我没说他是狼。"', prompt)
            self.assertIn('"发言人":"Gemini","text":"GPT昨天说他是狼。"', prompt)
            self.assertIn('"神态":"angry"', prompt)
            self.assertNotIn('"D":"shake/看C"', prompt)
            self.assertIn('"E":"nod/看B"', prompt)
            if phase == "day_speech":
                spoken = next(line for line in prompt.splitlines() if "GPT昨天说他是狼。" in line)
                self.assertNotIn("reactions", spoken)
                self.assertLess(prompt.index('"E":"nod/看B"'), prompt.index("我没说他是狼。"))
            self.assertFalse(any("GPT昨天" in line and "我没说" in line for line in prompt.splitlines()))
            self.assertNotIn('"at":0.6', prompt)
        self.assertEqual(st, before)
        st["_agency"]["minds"]["A"]["seen"] = 0
        self.assertIn('"D":"shake/看C"', player.prompt(st, "A", "day_speech", {"floor": "base"}))

    def test_an_unsaid_thought_is_momentary_but_beliefs_and_voice_persist(self):
        st = game(free_interruption=False)
        extra = {"floor": "base"}
        patch = {"intent": "还欠我一句解释", "voice": "短促", "beliefs": {"B": "信不过"}}
        player.remember(st, "A", {"_mind": patch, "_seen": 0}, "listen")
        self.assertIn(patch["intent"], player.prompt(st, "A", "day_speech", extra))
        self.assertNotIn(patch["intent"], player.prompt(st, "B", "day_speech", extra))
        st["turn"] += 1
        for phase, fields in (("day_speech", extra), ("day_vote", {}), ("listen", {"can_bid": False})):
            prompt = player.prompt(st, "A", phase, fields)
            self.assertNotIn(patch["intent"], prompt)
            self.assertIn("短促", prompt)
            self.assertIn("信不过", prompt)
        self.assertEqual(st["_agency"]["history"]["A"][-1]["changes"], patch)

    def test_hunter_knows_their_own_death_before_announcement(self):
        st = game(8, "night", free_interruption=False)
        st["day"] = 3
        hunter = engine.alive_seats(st, role="hunter")[0]
        wolf = engine.alive_seats(st, role="wolf")[0]
        engine._append_log(st, "whisper", "绝密夜聊", seat=wolf, secret=True)
        for ballots, event in [(None, "第3夜被狼人杀死"), ({wolf: hunter}, "第3天被投票放逐")]:
            view = ai._hunter_view(st, hunter, ballots=ballots)
            message = player.prompt(view, hunter, "hunter_shot", {})
            self.assertIn(event, message)
            self.assertNotIn("绝密夜聊", message)
        self.assertTrue(st["players"][hunter]["alive"])

    def test_public_suspect_is_distinct_from_a_claimed_check(self):
        st = game(free_interruption=False)
        claim = "我昨晚验的是B，狼人。F是跟我对跳的，我先投F。"
        engine._append_log(st, "speech", claim, seat="D", target="F")
        st["log"][-1]["reply_to"] = "F"
        for phase, extra in (("listen", {"can_bid": False}), ("day_speech", {"floor": "base"}), ("day_vote", {})):
            message = player.prompt(st, "A", phase, extra)
            fresh = json.loads(next(line.removeprefix("新事件 ") for line in message.splitlines() if line.startswith("新事件 ")))
            row = fresh[-1]
            self.assertEqual((row["text"], row["公开怀疑"], row["reply_to"]), (claim, "F", "F"))
            self.assertNotIn("target", row)
        self.assertEqual(st["log"][-1]["target"], "F")

    def test_farewell_is_spoken_text_not_a_bare_animation_name(self):
        st = game(phase="day_vote", free_interruption=False)
        task = room.pending(st, {})["A"]
        for text, expected in [(" fierce ", ""), ("我这脸叫 fierce，懂了吧？", "我这脸叫 fierce，懂了吧？")]:
            move = accept(st, task, {"vote": {"target": "B", "reason": "跟错票了", "farewell": text}})
            self.assertEqual((move["target"], move["reason"], move["farewell"]), ("B", "跟错票了", expected))

    def test_voice_is_chosen_once_and_private_until_the_game_ends(self):
        st = game(free_interruption=False)
        task = room.pending(st, {})["A"]
        self.assertIn("mind.voice", player.prompt(st, *task))
        voice = "爱反问，被逼急了反而惜字"
        st = settle(st, {"A": {"speech": "那你呢？", "mind": {"voice": voice, "emotion": "好奇"}}})
        st = json.loads(json.dumps(st))
        self.assertNotIn(voice, str(room.view(st, "C")))
        self.assertNotIn(voice, player.prompt(st, *room.pending(st, {})["B"]))
        st = hear(st)
        st = settle(st, {"B": {"speech": "刚才那句算我多嘴。"}})
        # A different provider temporarily acts for this seat.
        task = room.pending(st, {})["A"]
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = ('{"request":false,"mind":{"voice":"改个口气","emotion":"不爽"}}', {})
            move, rec = room.bot(st, task, {"A":"gemini|test"})
            self.assertFalse(rec["failed"])
            self.assertIn(voice, chat.call_args.kwargs["messages"][1]["content"])
            self.assertNotIn(voice, str(rec))
        player.remember(st, "A", move, "listen")
        mem = st["_agency"]["minds"]["A"]
        self.assertEqual((mem["voice"], mem["emotion"]), (voice, "不爽"))
        self.assertNotIn(voice, player.prompt(st, "B", "day_vote", {}))
        st["result"] = "平局"
        self.assertIn(voice, str(player.archive(st)["A"]))
        question = [{"seat":"C", "text":"你当时急了？"}]
        self.assertIn(voice, debrief.prompt(st, "A", question))
        self.assertNotIn(voice, debrief.prompt(st, "B", question))

    def test_ordered_speech_keeps_human_reference_once_across_long_round(self):
        st = engine.new_state(3, engine.default_seats(12))
        st["phase"] = "day_speech"
        forum.enable(st, {"L":"gemini|gemini-3.5-flash-lite"}, {"A":{"name":"小舟"}})
        text = "我觉得geMINi很可疑，昨天你还保我。"
        engine._append_log(st, "speech", "我昨天真保了你。", seat="L")
        engine._append_log(st, "speech", text, seat="A")
        for s in "BCDEFGHI":
            engine._append_log(st, "speech", "第" + s + "个人说的话", seat=s)
        engine._append_log(st, "speech", "双子，你怎么看？", seat="J")
        engine._append_log(st, "speech", "我先过。", seat="K")
        st["_agency"]["minds"]["L"] = {"seen":len(player.visible(st,"L"))}
        st["_agency"]["floor"] = dict(forum.floor(st), base=["L"])
        before = copy.deepcopy(st)
        message = player.prompt(st,"L","day_speech",{"floor":"base"})
        for line in (text, "我昨天真保了你。", "双子，你怎么看？", "我先过。"):
            self.assertEqual(message.count(line), 1)
        self.assertIn('"发言人":"小舟"', message)
        self.assertIn('"refs":{"gemini":"L"}', message)
        self.assertIn("你是本轮最后一位", message)
        earlier = copy.deepcopy(st)
        earlier["_agency"]["floor"]["base"] = ["L", "A"]
        turn = player.prompt(earlier, "L", "day_speech", {"floor": "base"})
        self.assertIn('["Gemini","小舟"]', turn)
        self.assertNotIn("你是本轮最后一位", turn)
        self.assertLess(message.index(text), message.index("双子，你怎么看？"))
        vote = player.prompt(st, "L", "day_vote", {})
        self.assertIn("第B个人说的话", vote)
        self.assertIn("不能用他没回答", vote)
        self.assertEqual(st, before)

    def test_check_dates_and_results_are_only_in_seer_context(self):
        st = game(free_interruption=False)
        seer = engine.alive_seats(st,role="seer")[0]
        first, second = engine.alive_seats(st,role="wolf")[0], engine.alive_seats(st,role="villager")[0]
        st.update(day=2, seer_checks=[{"day":1,"target":first,"team":"wolf"},
                                      {"day":2,"target":second,"team":"good"}])
        for s in st["seats"]:
            facts = json.loads(player.prompt(st,s,"day_speech",{"floor":"base"}).splitlines()[1])
            if s != seer:
                self.assertNotIn("你的查验", facts)
                continue
            self.assertEqual([(r["第几夜"],r["昵称"],r["阵营"]) for r in facts["你的查验"]],
                             [(1,st["_cast"]["names"][first],"狼人"),(2,st["_cast"]["names"][second],"好人")])

    def test_published_abstention_reason_survives_the_short_context_window(self):
        st = game(phase="day_vote",free_interruption=False)
        reason = "弃票是怕这手跟错"
        votes = {s:{"target":"B"} for s in "CDEF"}
        votes.update(A={"target":"abstain","reason":reason}, B={"target":"C"})
        self.assertNotIn(reason, player.prompt(st,"D","day_vote",{}))
        st = room.resolve(st,votes)
        for _ in range(9):
            engine._append_log(st,"speech","之前那票呢？",seat="D")
        st["_agency"]["minds"]["C"] = {"seen":len(player.visible(st,"C"))}
        for kind, extra in (("day_speech", {"floor":"base"}), ("day_vote", {})):
            prompt = player.prompt(st, "C", kind, extra)
            self.assertEqual(prompt.count(reason), 1)
            self.assertIn('"投向":{"A":"弃"',prompt)

    def test_gateway_bursts_spread_only_parallel_workbuddy_tasks(self):
        models = dict.fromkeys("ABCDEFG", "flyingrtx|workbuddy_4080:hy4.1-flash")
        models["H"] = "openai|test"
        for phase in ("listen", "day_vote"):
            tasks = {s:(s,phase,{}) for s in models}
            tasks["G"] = ("G", "day_speech", {"floor":"base"})
            prior = {"E":12.0}
            delay = room._wave_delays(tasks, models, prior)
            self.assertEqual(prior, {"E":12.0})
            self.assertEqual([delay.get(s,0) for s in models], [0,0,0,2.5,12.0,2.5,0,0])

    def test_workbuddy_hy_auto_response_preserves_manual_reasoning(self):
        st = game(phase="night",free_interruption=False)
        key = "flyingrtx|workbuddy_4080:hy4.1-flash"
        task = room.pending(st, {})["B"]
        for mode, effort in (("auto","none"), ("on","low")):
            with patch("aiarena.models.connections.token_for",return_value=""), patch("aiarena.models.connections.call") as call, \
                    patch("aiarena.models.connections.settings",return_value={"mode":mode,"effort":"low","budget":4096}):
                call.return_value = {"choices":[{"finish_reason":"stop","message":{"content":'{"speech":"我来。"}'}}]}
                move, rec = room.bot(st,task,{"B":key})
                self.assertFalse(rec["failed"])
                self.assertEqual(move["speech"],"我来。")
                self.assertEqual(call.call_args.args[2]["reasoning_effort"],effort)

    def test_workbuddy_whisper_retry_is_local_to_one_seat_and_action(self):
        st = game(phase="night", free_interruption=False)
        key = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        task = room.pending(st, {})["B"]
        self.assertEqual(task[1], "whisper")
        for phase in ("whisper", "night"):
            task = ("B", phase, {})
            self.assertFalse(ai._prefer_direct(st, "B", key, phase, "low"))
            room.accept(st, {}, "B", task, key, None, {"failed": "timeout", "failure_kind": "timeout"})
            self.assertTrue(ai._prefer_direct(st, "B", key, phase, "low"))
            self.assertFalse(ai._prefer_direct(st, "C", key, phase, "low"))
            self.assertFalse(ai._prefer_direct(st, "B", key, "day_vote", "low"))
            room.accept(st, {}, "B", task, key, {"speech": "嗯"} if phase == "whisper" else {"target": "A"}, {})
            self.assertFalse(ai._prefer_direct(st, "B", key, phase, "low"))

    def test_only_retry_the_timed_out_workbuddy_ballot_in_direct_mode(self):
        st = game(phase="day_vote", free_interruption=False)
        task = room.pending(st, {})["A"]
        key = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        answers = {}
        opts = {"mode": "auto", "effort": "low", "budget": 4096}
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.call") as call, \
                patch("aiarena.models.connections.settings", return_value=opts):
            call.return_value = {"choices": [{"finish_reason": "stop", "message": {"content": '{"target":"B"}'}}]}

            def decide(effort):
                move, rec = room.bot(st, task, {"A": key})
                self.assertFalse(rec["failed"])
                self.assertEqual(call.call_args.args[2]["reasoning_effort"], effort)
                return move, rec

            decide("low")
            room.accept(st, answers, "A", task, key, None, {"failed": "timeout", "failure_kind": "timeout"})
            self.assertNotIn("A", answers)
            opts["mode"] = "on"
            decide("low")
            opts["mode"] = "auto"
            room.accept(st, answers, "A", task, key, *decide("none"))
            self.assertEqual(answers["A"]["target"], "B")
            self.assertNotIn("retry", st["_agency"])
            decide("low")

    def test_ordered_default_retains_every_ai_observation_without_extra_turns(self):
        self.assertFalse(engine.free_interruption(engine.new_state(1)))
        self.assertTrue(engine.free_interruption({}))  # legacy replay/resume
        st = game(free_interruption=False)
        st["_agency"]["humans"] = ["A"]
        for seat in "BCDEF":
            st["_agency"]["minds"][seat] = {"listen": "turn"}
        original_order = list(forum.floor(st)["base"])
        self.assertEqual(original_order, list("ABCDEF"))
        for speaker in original_order:
            self.assertEqual(forum.next_speaker(st), (speaker, "base"))
            self.assertEqual(forum.hand(st, "A"), "")
            with self.assertRaises(ValueError):
                forum.raise_hand(st, "A")
            task = room.pending(st, {})[speaker]
            self.assertNotIn("more", room.prompt(st, task)["choices"])
            forum.postpone(st, speaker, "base")
            self.assertEqual(forum.next_speaker(st), (speaker, "base"))
            st = settle(st, {speaker: {"speech": "我先说这一轮", "more": True}})
            listeners = room.pending(st, {})
            self.assertEqual(set(listeners), set("BCDEF") - {speaker})
            self.assertTrue(all(t[1] == "listen" and not t[2]["can_bid"] for t in listeners.values()))
            st = settle(st, {s: {"request": True, "mind": {"plan": f"听过{speaker}"}} for s in listeners})
        self.assertEqual(st["phase"], "day_vote")
        self.assertEqual([r["seat"] for r in st["log"] if r["type"] == "speech"], original_order)
        self.assertFalse(any(r.get("interrupt") or r.get("resume") for r in st["log"]))
        for s in "BCDEF":
            self.assertEqual(len([n for n in st["_agency"]["history"][s] if n["phase"]=="listen"]),5)

    def test_public_delivery_belongs_to_the_cast_not_the_role(self):
        models = dict(zip("ABCDEF", ["openai|gpt-6-luna","gemini|models/gemini-3.5-flash-lite"] * 3))
        styles = player.reaction_styles(models)
        self.assertEqual([styles[s]["family"] for s in models],
                         ["GPT", "Gemini", "豆包", "MiniMax", "Kimi", "Grok"])
        self.assertEqual(styles, player.reaction_styles(dict(reversed(list(models.items())))))
        clones = player.reaction_styles(dict.fromkeys("ABCDEFGHIJKL", "route|glm-5.4"))
        self.assertEqual(len({v["hint"] for v in clones.values()}), 12)
        mixed = player.reaction_styles(dict(models, G="fly|doubao", H="fly|hy4-flash"))
        self.assertEqual(mixed["G"]["family"], "豆包")
        self.assertEqual(mixed["H"]["family"], "混元")
        self.assertEqual(len({v["family"] for v in mixed.values()}), 8)
        st = game()
        for seat in models:
            hint = styles[seat]["hint"]
            for phase, extra in (("listen", {"can_bid": True}), ("day_speech", {"floor": "base"})):
                prompt = player.prompt(st, seat, phase, extra, models)
                self.assertIn(hint, prompt)
                self.assertNotIn(models[seat], prompt)
                self.assertEqual(sum(s["hint"] in prompt for s in player.STYLES), 1)
            for phase, extra in (("whisper", {"round": 1, "captain": "B"}), ("day_vote", {}), ("night", {})):
                self.assertNotIn(hint, player.prompt(st, seat, phase, extra, models))
        quiet = accept(st, ("A", "listen", {"can_bid": False}), {"request": False})
        self.assertEqual(player.acting(quiet, st["seats"]), {})


    def test_public_anchors_use_this_line_only_and_are_never_stored(self):
        st = settle(game(), {"A": {"speech": "先听完，我改票。", "expression": "ponder",
                     "beats": [{"on": "我改票", "expression": "wary"}]}})
        self.assertEqual(st["last_speeches"][0]["beats"], [{"at": .85, "expression": "wary"}])
        st = hear(st, B={"look_at":"A", "beats":[{"on":"我改票", "expression":"annoyed"},
                                                   {"on":"查杀", "expression":"doubt"}]})
        self.assertEqual(st["log"][-1]["reactions"]["B"],
                         {"look_at":"A", "beats":[{"at":.85, "expression":"annoyed"}]})
        st = settle(st, {"B":{"speech":"等等，等等。"}})
        payload = {"request":False, "beats":[{"on":"等等", "expression":"sigh"},
                                               {"on":"我改票", "expression":"wary"},
                                               {"on":None, "at":.3, "expression":"relief"}]}
        move = accept(st, ("C","listen",{"can_bid":True}), payload)
        self.assertEqual(move["beats"], [{"at":.3,"expression":"relief"}])
        st["log"][-1].update(secret=True, text="我改票")
        move = accept(st, ("C","listen",{"can_bid":True}), payload)
        self.assertEqual(move["beats"], [{"at":.3,"expression":"relief"}])

    def test_prior_public_faces_affect_suggestions_only_and_reset_after_settlement(self):
        st = settle(game(), {"A":{"speech":"我先问C。", "suspect":"C", "expression":"agree"}})
        st = hear(st, C={"expression":"ponder","gesture":"lean","beats":[{"at":.5,"expression":"wary"}]})
        models = dict.fromkeys(st["seats"], "openai|gpt-6-luna")
        st = settle(st, {"B":{"speech":"C你再说说。","reply_to":"A","suspect":"C"}})
        previous, recent = player.exchange_history(st, "C", "listen")
        self.assertEqual(previous, [{"发言":"A","你":"ponder/lean→wary","怀疑":"C"}])
        self.assertEqual(recent, ["ponder","wary"])
        style = player.reaction_styles(models)["C"]
        hint = player._delivery_context(st, "C", "listen", style)
        self.assertIn("上一句也怀疑你", hint)
        self.assertNotIn("wary警觉", hint)
        self.assertIn("agree会心认同", hint)
        # A secret between public rows cannot change the prompt supplement.
        st["log"].insert(-1, dict(st["log"][-1], secret=True, text="秘密", target="B"))
        self.assertEqual(player._delivery_context(st, "C", "listen", style), hint)
        st = hear(st, C={"expression":"wary"})
        self.assertEqual(st["log"][-1]["reactions"]["C"], {"expression":"wary"})
        self.assertEqual(player.exchange_history(st, "C", "day_speech")[0][-1]["回应"], "A")
        st["log"].append(dict(st["log"][-1],type="vote"))
        self.assertEqual(player.exchange_history(st, "C", "day_speech"), ([], []))

    def test_accept_only_one_complete_action_despite_redundant_closing_brace(self):
        data = {"speech":"A说的是 }", "mind":{"emotion":"PRIVATE"}}
        raw = json.dumps(data,ensure_ascii=False)
        self.assertEqual(player.decode(raw + "}"), data)
        self.assertEqual(player.decode("```json\n"+raw+"\n```"), data)
        for invalid in (raw+raw, raw[:-1], "分析 " + raw, raw + " 所以", "[]"):
            self.assertIsNone(player.decode(invalid))

    def test_appearance_reaction_privacy_and_own_notes(self):
        st = game()
        phrase = "根据目前信息，今天建议先投C。"
        st = settle(st, {"A": {"speech": phrase, "expression": "smug", "intensity": .84,
                               "suspect": "C", "look_at": "B", "mind": {
                                   "persona": "冷静", "emotion": "心里很紧张", "remember": "假装冷静",
                                   "relations": {"B": "私人印象"}, "beliefs": {"E":"我的判断"},
                                   "self":"我的承诺", "plan":"私人目标"}}})
        self.assertNotIn("私人目标", json.dumps(room.view(st,"A"),ensure_ascii=False))
        self.assertNotIn("私人印象", player.prompt(st,"B","listen",{"can_bid": True}))
        self.assertEqual(st["log"][-1]["text"], phrase)
        st = hear(st, B={"expression":"fury","intensity":.68,"look_at":"C","gesture":"shake",
                         "beats":[{"at":.6,"expression":"laugh","intensity":.5},{"at":9,"expression":"bad"}],
                         "mind":{"plan":"不公开", "listen":"direct"}})
        r = st["last_speeches"][0]
        self.assertEqual(r["expression"],"smug")
        self.assertEqual(r["reactions"]["B"]["expression"],"fury")
        self.assertEqual(len(r["reactions"]["B"]["beats"]),1)
        self.assertNotIn("不公开", str(r))
        self.assertEqual(st["log"][-1]["reactions"], r["reactions"])
        self.assertEqual(forum.next_speaker(st), ("B","base"))
        prompt = player.prompt(st, "B", "day_speech", {"floor":"base"})
        self.assertIn("不公开", prompt)
        self.assertIn("smug", prompt)
        self.assertNotIn("心里很紧张",prompt)
        self.assertIn("心里很紧张",player.prompt(st,"A","day_vote",{}))
        self.assertFalse(player.archive(st))
        st["result"] = "终局"
        self.assertIn("我的承诺", str(room.view(st,"D")["notebooks"]))

    def test_bids_withdrawal_resumption_and_fair_queue(self):
        st = settle(game(), {"A":{"speech":"等一下。","more":True}})
        st = hear(st, D={"request":True}, C={"request":True})
        self.assertEqual(tuple(forum.next_speaker(st)), ("C","interrupt"))
        st = settle(st, {"C":{"speech":"A，我认你。","reply_to":"A","intent":"支持"}})
        self.assertTrue(st["log"][-1]["interrupt"])
        self.assertNotIn("intent",st["log"][-1])
        self.assertNotIn("支持",player.prompt(st,"A","listen",{"can_bid":True}))
        self.assertEqual(st["_agency"]["minds"]["C"]["intent"],"支持")
        st = hear(st, D={"request":False}, F={"request":True})
        self.assertEqual(forum.next_speaker(st)[0],"F")
        st = settle(st, {"F":{"pass":True}})
        self.assertEqual(forum.next_speaker(st)[0],"A")
        st = settle(st, {"A":{"speech":"我改主意了。"}})
        self.assertTrue(st["log"][-1]["resume"])
        st = hear(st)
        self.assertEqual(forum.next_speaker(st)[0],"B")
        self.assertEqual(st["_agency"]["floor"]["base"],list("BCDEF"))

    def test_no_forced_response_or_speech_even_on_explicit_accusation(self):
        st = settle(game(), {"A":{"pass":True}})
        self.assertFalse(st["last_speeches"])
        st = settle(st, {"B":{"speech":"我是预言家，昨晚验A是狼。","suspect":"A"}})
        st = hear(st, A={"expression":"smug","mind":{"listen":"turn"}})
        st = settle(st, {"C":{"speech":"A查杀。","suspect":"A"}})
        self.assertNotIn("A",room.pending(st,{}))
        st = hear(st)
        for s in "DEF":
            st = settle(st,{s:{"pass":True}})
        self.assertEqual(st["phase"],"day_vote")
        self.assertNotIn("duel",st)
        self.assertIn("A查杀",player.prompt(st,"A","day_vote",{}))

    def test_everyone_bids_does_not_starve_remaining_players(self):
        st = game()
        base = []
        for i in range(20):
            if st["phase"] == "day_vote":
                break
            s,kind = forum.next_speaker(st)
            if kind == "base":
                base.append(s)
            st = settle(st, {s:{"speech":"在。","more":True}})
            st = hear(st, **{x:{"request": True} for x in st["seats"]})
        self.assertEqual(base,list("ABCDEF"))
        self.assertEqual(st["turn"],12)
        self.assertEqual(st["phase"],"day_vote")

    def test_multi_round_private_pack_can_disagree(self):
        st = game(phase="night")
        st = settle(st,{"B":{"speech":"我想留着D。","more":True,"mind":{"plan":"密谋"}},
                        "C":{"pass":True}})
        self.assertIn("我想留着D",player.prompt(st,"C","whisper",{"round":2,"captain":"C"}))
        self.assertNotIn("密谋",str(room.view(st,"C")))
        for seat in "ADEF":
            self.assertNotIn("我想留着D",str(room.view(st,seat)))
            self.assertNotIn("我想留着D",player.prompt(st,seat,"night",{}))
        st = settle(st,{"B":{"pass":True},"C":{"speech":"我不赞成。"}})
        tasks = room.pending(st,{})
        self.assertEqual(set(tasks), {"C","D"})
        answers = {s:accept(st,t,{"target":"E"}) for s,t in tasks.items()}
        task = room.pending(st,answers)["A"]
        self.assertEqual(task[2]["wolf_target"],"E")
        answers["A"] = accept(st,task,{"action":"save"})
        st = room.resolve(st,answers)
        self.assertEqual(st["last_night"]["saved"],"E")
        self.assertEqual([w["seat"] for w in st["wolf_history"]],["C"])
        self.assertNotIn("刀口",player.prompt(st,"B","listen",{"can_bid":True}))
        self.assertNotIn("密谋",player.prompt(st,"C","listen",{"can_bid":True}))

    def test_public_record_keeps_actual_speaker_and_published_votes_across_days(self):
        st = game(phase="day_vote")
        ballots = {s:{"target":"B" if s!="B" else "A","farewell":"遗言来自"+s} for s in st["seats"]}
        self.assertNotIn("遗言来自",player.prompt(st,"D","day_vote",{}))
        st = room.resolve(st,ballots)
        for _ in range(8):
            engine._append_log(st,"speech","我的记忆也许不准",seat="D")
        st["_agency"]["minds"]["D"]={"seen":len(player.visible(st,"D"))}
        prompt = player.prompt(st,"D","listen",{"can_bid":False})
        self.assertIn('"已发表遗言":{"B":"遗言来自B"}',prompt)
        self.assertIn('"投向":{"A":"B","B":"A"',prompt)
        self.assertNotIn("遗言来自A",prompt)

    def test_night_decision_note_is_requested_and_persisted_even_for_pass(self):
        st = game(phase="night")
        witch = next(s for s in st["seats"] if st["players"][s]["role"] == "witch")
        target = next(s for s in st["seats"] if s != witch and st["players"][s]["team"] == "good")
        for seat in st["seats"]:
            if st["players"][seat]["role"] in ("wolf","seer","witch"):
                prompt = player.prompt(st, seat, "night", {"wolf_target":target})
                self.assertIn("顶层note必填一句简短游戏决策依据",prompt)
        action = accept(st, (witch, "night", {"wolf_target":target}),
                        {"action":"pass","note":"保留解药，等待更多公开信息"})
        nxt,_ = engine.step_night(st,{witch:action})
        record = next(r for r in nxt["log"] if r["type"]=="witch" and r["seat"]==witch)
        self.assertIn("保留解药，等待更多公开信息",record["text"])
        self.assertTrue(record["secret"])

    def test_no_phantom_night_choices(self):
        st = game(phase="night")
        nxt,events = engine.step_night(st,{})
        self.assertEqual(nxt["wolf_history"],[])
        self.assertEqual(nxt["seer_checks"],[])
        self.assertEqual(nxt["last_night"]["killed"],[])
        self.assertFalse(any(r["secret"] for r in nxt["log"]))

    def test_election_voters_do_not_learn_the_pending_death(self):
        st = game(12, "night")
        st["_agency"]["agreed"] = True
        target = next(s for s,p in st["players"].items() if p["role"]=="villager")
        actions = {ai.wolf_order(st)[-1]:{"target":target}}
        st = room.resolve(st,actions)
        self.assertEqual(st["phase"],"signup")
        self.assertTrue(all(p["alive"] for p in st["players"].values()))
        self.assertNotIn("hear",st["_agency"])
        self.assertNotIn("wolf_target",player.prompt(st,target,"signup",{}))
        self.assertNotIn("pending_dawn",room.view(st,target))
        st = settle(st,{s:{"run":s in "AB"} for s in st["seats"]})
        st = settle(st,{"A":{"speech":"参选。"}})
        self.assertFalse(room.pending(st,{})["F"][2]["can_bid"])
        st = hear(st,F={"request":True})
        self.assertEqual(forum.next_speaker(st)[0],"B")

    def test_exact_response_no_private_stream_or_heuristic(self):
        st = game()
        model = {"A":"openai|test"}
        calls = []
        with patch("aiarena.models.connections.token_for",return_value=""), patch("aiarena.models.connections.chat") as chat, \
                patch.object(ai,"choose_heuristic",side_effect=AssertionError):
            chat.return_value = ('{"speech":"暂无发言","mind":{"emotion":"PRIVATE"}}', {"_thought":"secret"})
            move, row = ai._call_model(st,"A",model["A"],"day_speech",model,
                                       lambda *a: calls.append(a), {"floor":"base"})
            self.assertEqual(move["speech"],"暂无发言")
            self.assertNotIn("PRIVATE",str(row)+str(calls))
            self.assertNotIn("secret",str(row))
            self.assertNotIn("心软",str(chat.call_args))
            self.assertNotIn("投票带队",str(chat.call_args))
            chat.return_value = ('{"note":"PRIVATE"}', {"_finish":"stop"})
            move,row = room.bot(st,("A","day_speech",{"floor":"base"}),model)
            self.assertFalse(move)
            self.assertTrue(row["failed"])
            self.assertEqual(len(row["attempts"]),1)
            self.assertNotIn("PRIVATE",str(row))

    def test_partial_ballot_checkpoint_across_restart(self):
        with tempfile.TemporaryDirectory() as td, patch.dict(os.environ,{"ORBIT_MAFIA_DB":td+"/table.db"}):
            from games.mafia.runner import MafiaManager
            models = {s:"openai|test" for s in "ABCDEF"}
            st = game(phase="day_vote")
            m = MafiaManager()
            mid = m.create(4041, models)
            def ask(st,task,models,**options):
                s,kind,_ = task
                if kind=="listen":
                    return {"request":False},None
                if s=="A":
                    # Only the user's explicit pause may leave a decision outstanding.
                    m.control({"action":"pause"})
                    return {}, {"failed":"error","seat":s,"model":models[s]}
                return {"target":"A","_mind":{"emotion":"PRIVATE"},"_seen":1},None
            m.status.update(running=True)
            with patch.object(room,"bot",side_effect=ask):
                self.assertIsNone(m._advance(mid,copy.deepcopy(st),models,lambda *a:None))
            self.assertFalse(m.status["running"])
            self.assertNotIn("PRIVATE",str(m.frame(mid,0)))
            self.assertNotIn("_agency",str(m.frame(mid,0)))
            m.db.close()
            new = MafiaManager()
            new.status.update(running=True)
            def finish(st,task,models,**options):
                if task[1]=="listen":
                    return {"request":False},None
                self.assertEqual(task[0],"A")
                return {"target":"B"},None
            with patch.object(room,"bot",side_effect=finish):
                final,_ = new._advance(mid,st,models,lambda *a:None)
            self.assertFalse(final["players"]["A"]["alive"])
            self.assertEqual(final["_agency"]["minds"]["F"]["emotion"],"PRIVATE")
            new.db.close()

    def test_live_speaker_then_independent_reactions_before_all_listeners_return(self):
        with tempfile.TemporaryDirectory() as td, patch.dict(os.environ, {"ORBIT_MAFIA_DB": td+"/live.db"}):
            from games.mafia.runner import MafiaManager
            m = MafiaManager()
            self.addCleanup(m.db.close)
            models = dict.fromkeys("ABCDEF", "openai|test")
            mid = m.create(4041, models)
            m.status.update(running=True)

            def ask(st, task, models, **options):
                seat, kind, _ = task
                if kind == "day_speech":
                    return accept(st, task, {"speech":"这句公开", "mind":{"intent":"PRIVATE"}}), None
                if seat == "F":
                    until = time.monotonic() + 2
                    while time.monotonic() < until:
                        snapshot = m.status_payload(False)
                        if "B" in snapshot["live_speeches"][0]["reactions"]:
                            break
                        time.sleep(.01)
                    line = snapshot["live_speeches"][0]
                    self.assertEqual(line["text"], "这句公开")
                    self.assertEqual(line["reactions"]["B"], {"expression":"laugh"})
                    self.assertNotIn("request", str(snapshot))
                    self.assertNotIn("PRIVATE", str(snapshot))
                    self.assertNotIn("laugh", player.prompt(st, seat, kind, task[2]).split("本次无台词")[0])
                return accept(st, task, {"request":seat=="B","expression":"laugh",
                                         "mind":{"emotion":"PRIVATE"}}), None

            with patch.object(room, "bot", side_effect=ask):
                final,_ = m._advance(mid,game(),models,lambda *a:None)
            self.assertEqual(len(final["log"][-1]["reactions"]),5)
            self.assertEqual(forum.next_speaker(final)[0],"B")

    def test_complete_tables_include_elections_shots_and_secret_ballots(self):
        # Exercise every real phase with independent, legal wire messages.
        rng = random.Random(55)
        phases = set()
        for size in (6,8,12):
            for seed in range(4):
                st = engine.new_state(seed+1, engine.default_seats(size), max_days=4)
                forum.enable(st, dict.fromkeys(st["seats"],"openai|test"))
                answers = {}
                for _ in range(600):
                    if st["result"]:
                        break
                    tasks = room.pending(st, answers)
                    if not tasks:
                        st = room.resolve(st,answers)
                        answers = {}
                        continue
                    for key,task in tasks.items():
                        s,kind,extra = task
                        phases.add(kind)
                        view = extra.get("view", st)
                        msg = player.prompt(view,s,kind,extra)
                        self.assertNotIn("_agency",msg)
                        opts = list(room.prompt(st,task)["choices"])
                        if kind=="day_speech":
                            data = {"speech":"轮到我了", "more":rng.random()<.1}
                        elif kind=="listen":
                            data = {"request":rng.random()<.05}
                        elif kind=="whisper":
                            data = {"speech":"先商量", "more":rng.random()<.3}
                        elif kind=="signup":
                            data = {"run":s in "ABCD"}
                        elif kind=="night" and st["players"][s]["role"]=="witch":
                            data = {"action":"pass"}
                        else:
                            data = {"target":rng.choice(opts)}
                        data["mind"] = {"remember":"本人的记录"+s}
                        answers[key] = accept(st,task,data)
                self.assertTrue(st["result"], (size,seed,st["phase"]))
                self.assertTrue(player.archive(st))
        self.assertTrue({"signup","whisper","day_speech","listen","day_vote","hunter_shot","badge"} <= phases, phases)

    def test_room_batch_retains_accepted_replies_and_human_bid_on_failure(self):
        from games.mafia import multiplayer as council_table
        from aiarena.rooms import service as rooms
        app = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(app.db.close)
        models = dict.fromkeys("ABCDEF","openai|test")
        state = settle(game(),{"A":{"speech":"各位怎么看？"}})
        state["_agency"]["humans"] = ["F"]
        table = dict(id="tmp", ticket="first", phase="playing", game="mafia", models=models,
                     members={"F":{"id":"owner","name":"玩家","ready":True}}, state=state,
                     answers={},paused=False)
        app.workers.add(table["id"])
        app._save(table)
        desk = rooms._desk(table)
        jobs = rooms._tasks(table)
        app._act(table,"F",{"ticket":"firstF","choice":"bid"})
        app._save(table)
        def respond(room_data,task,models):
            if task[0]=="D":
                return {},{"failed":"invalid","failure_kind":"invalid"}
            return accept(state,task,{"request":False,"mind":{"remember":"PRIVATE"}}),None

        with patch.object(app,"_bot",side_effect=respond), patch.dict(rooms.MODELS, {"openai|test":"test"}):
            council_table._council_batch(app, table,jobs,desk)
        latest = app._load("tmp")
        self.assertFalse(latest["paused"])
        self.assertEqual(latest["answers"], {})
        self.assertIn("PRIVATE", str(latest["state"]["_agency"]["minds"]["B"]))
        self.assertNotIn("D", latest["state"]["_agency"]["minds"])
        self.assertEqual(forum.next_speaker(latest["state"])[0],"F")
        self.assertEqual(rooms._view(latest,"F")["prompt"]["title"],"轮到你接话")
        self.assertNotIn("PRIVATE",str(rooms._view(latest,"F")))

    def test_doubao_turbo_first_answer_keeps_notes_and_respects_manual_reasoning(self):
        model = {"C":"flyingrtx|volcengine_ark:doubao-seed-2-2-turbo-261215"}
        for mode, effort in (("auto", "none"), ("on", "low"), ("off", "none")):
            for phase, extra, action in (
                ("listen", {"can_bid": True}, {"request": True, "expression": "doubt"}),
                ("day_speech", {"floor": "base"}, {"speech": "我想听听A的解释。"}),
                ("day_vote", {}, {"target": "A"}),
            ):
                with self.subTest(mode=mode, phase=phase), patch("aiarena.models.connections.token_for", return_value=""), \
                        patch("aiarena.models.connections.settings", return_value=dict(mode=mode, budget=512, effort="low")), \
                        patch("aiarena.models.connections.call") as send:
                    reply = json.dumps(dict(action, mind={"plan": "PRIVATE"}))
                    send.return_value = {"choices":[{"finish_reason":"stop","message":{"content":reply}}]}
                    move, row = room.bot(game(phase=phase), ("C", phase, extra), model)
                    send.assert_called_once()
                    payload = send.call_args.args[2]
                    self.assertEqual(payload["response_format"], {"type":"json_object"})
                    self.assertEqual(payload["reasoning_effort"], effort)
                    self.assertEqual(payload["max_tokens"], 512)
                    self.assertNotIn("省略 mind", payload["messages"][-1]["content"])
                    self.assertEqual(move["_mind"], {"plan": "PRIVATE"})
                    self.assertNotIn("PRIVATE", str(row))
                    self.assertNotIn("attempts", row)
                    for key, value in action.items():
                        self.assertEqual(move[key], value)

    def test_automatic_direct_response_only_for_listening_on_low_effort_routes(self):
        for key in ("flyingrtx|dashscope:qwen4-35b-a3b", "openai|gpt-6-luna",
                    "gemini|models/gemini-3.5-flash-lite", "openrouter|deepseek/deepseek-v4.1-flash-1214"):
            with self.subTest(key=key):
                self.assert_listener_mode(key)

    def assert_listener_mode(self, key):
        model = {"C": key}
        for mode, expected in (("auto", ["none", "low"]), ("on", ["low", "low"])):
            with self.subTest(mode=mode), patch("aiarena.models.connections.token_for", return_value=""), \
                    patch("aiarena.models.connections.settings", return_value=dict(mode=mode, budget=4096, effort="low")), \
                    patch("aiarena.models.connections.call") as send:
                send.side_effect = [
                    {"choices":[{"finish_reason":"stop", "message":{"content":reply}}]}
                    for reply in ('{"request":false}', '{"target":"A"}')
                ]
                room.bot(game(), ("C", "listen", {"can_bid":True}), model)
                room.bot(game(phase="day_vote"), ("C", "day_vote", {}), model)
                bodies = [a.args[2] for a in send.call_args_list]
                self.assertEqual([body.get("reasoning_effort") or body["reasoning"]["effort"]
                                  for body in bodies], expected)
                listener = bodies[0]
                self.assertEqual(listener.get("max_tokens", listener.get("max_completion_tokens")),
                                 1024 if mode == "auto" else 4096)

    def test_listener_json_envelope_still_checks_the_decision(self):
        for key in ("openai|gpt-6-luna", "gemini|models/gemini-3.5-flash-lite",
                    "openrouter|tencent/hy4.1-flash", "flyingrtx|dashscope:qwen4-35b-a3b"):
            with self.subTest(model=key), patch("aiarena.models.connections.token_for", return_value=""), \
                    patch("aiarena.models.connections.call") as send:
                send.return_value = {"choices":[{"finish_reason":"stop","message":{"content":'{"request":"false"}'}}]}
                move, row = room.bot(game(), ("C","listen",{"can_bid":True}), {"C": key}, can_retry=lambda: False)
                send.assert_called_once()
                body = send.call_args.args[2]
                self.assertEqual(body["response_format"], {"type":"json_object"})
                self.assertNotIn('"request":布尔值', body["messages"][-1]["content"])
                self.assertEqual(row["failure_kind"], "invalid")
                self.assertFalse(move)

    def test_all_reasoning_retry_direct_only_for_optional_auto(self):
        st = game()
        task = ("C","listen",{"can_bid":True})
        model = {"C":"flyingrtx|volcengine_ark:unknown"}
        for mode in ("auto", "on"):
            with self.subTest(mode=mode), patch("aiarena.models.connections.token_for",return_value=""), \
                    patch("aiarena.models.connections.settings",return_value={"mode":mode,"budget":4096,"effort":"low"}), \
                    patch("aiarena.models.connections.chat") as chat:
                limit = 1024 if mode == "auto" else 4096
                chat.side_effect = [
                    ("", {"_finish":"length", "completion_tokens":limit,
                          "completion_tokens_details":{"reasoning_tokens":limit}}),
                    ('{"request":true,"expression":"doubt"}',{"_finish":"stop"}),
                ]
                move,record = room.bot(st,task,model)
                if mode == "auto":
                    self.assertEqual(chat.call_args.args[5]["mode"], "off")
                    self.assertTrue(move["request"])
                    self.assertEqual(record["attempts"][0]["usage"]["reasoning"],1024)
                    player.remember(st,"C",move,"listen")
                    self.assertNotIn("flyingrtx",player.prompt(st,"C","listen",task[2]))
                    chat.side_effect = [('{"request":false}',{"_finish":"stop"})]
                    room.bot(st,task,model)
                    self.assertEqual(chat.call_args.args[5]["mode"],"off")
                    chat.side_effect = [('{"speech":"听到了"}',{"_finish":"stop"})]
                    room.bot(st,("C","day_speech",{"floor":"base"}),model)
                    self.assertEqual(chat.call_args.args[5]["mode"],"auto")
                else:
                    self.assertEqual(chat.call_count,2)
                    self.assertEqual(chat.call_args.args[4],4096)
                    self.assertEqual(chat.call_args.args[5]["mode"],"on")
                    self.assertIn("省略 mind",chat.call_args.kwargs["messages"][-1]["content"])
                    self.assertTrue(move["request"])

    def test_hy_legacy_auto_limits_and_transient_repair(self):
        key = "openrouter|tencent/hy4.1-flash"
        for st in (game(), engine.new_state(4041)):
            st["phase"] = "day_speech"
            task = ("D", "day_speech", {"floor":"base"})
            with self.subTest(autonomous=bool(st.get("_agency"))), patch("aiarena.models.connections.token_for",return_value=""), \
                    patch("aiarena.models.connections.settings",return_value=dict(mode="auto", budget=4096, effort="low")), \
                    patch("aiarena.models.connections.call") as send:
                cut = {"choices":[{"finish_reason":"length","message":{"content":'{"speech":"PRIVATE'}}],
                       "usage":{"completion_tokens":1024}}
                ok = {"choices":[{"finish_reason":"stop","message":{"content":'{"speech":"等等，谁能证明？"}'}}]}
                send.side_effect = [cut,ok]
                move,row = room.bot(st,task,{"D":key})
                self.assertEqual(move["speech"],"等等，谁能证明？")
                payloads = [a.args[2] for a in send.call_args_list]
                self.assertEqual([b["max_tokens"] for b in payloads],[1024,4096])
                self.assertTrue(all(b["reasoning"]=={"effort":"none"} for b in payloads))
                self.assertNotIn("PRIVATE",str(payloads)+str(row))
                send.side_effect = [TimeoutError(),ok]
                move,row = room.bot(st,task,{"D":key})
                self.assertEqual(len(row["attempts"]),1)
                self.assertEqual(move["speech"],"等等，谁能证明？")

    def test_total_outage_keeps_the_same_unanswered_tasks_until_recovery(self):
        for size in (6, 8, 12):
            st = game(size, "night")
            models = dict.fromkeys(st["seats"], "openai|absent")
            answers = {}
            jobs = room.pending(st, answers)
            with patch.object(ai,"choose_heuristic",side_effect=AssertionError), \
                    patch("aiarena.models.connections.chat",side_effect=AssertionError):
                for k, move, row in room.batch(st, jobs, models, {}, None, current=lambda:True):
                    room.accept(st, answers, k, jobs[k], models[k], move, row)
            self.assertFalse(answers)
            self.assertEqual(jobs, room.pending(st, answers))
            self.assertFalse(st["wolf_history"] or st["seer_checks"])
            self.assertTrue(st["_agency"]["retry"])

    def test_hung_and_broken_listener_do_not_delay_or_overwrite_the_others(self):
        tasks = {s:(s,"listen",{"can_bid":True}) for s in "ABC"}
        release,finished = threading.Event(),threading.Event()
        def decide(task):
            if task[0]=="A":
                release.wait(3)
                finished.set()
                return {"request":True},None
            if task[0]=="B":
                raise ValueError("PRIVATE")
            return {"request":True},None

        try:
            with patch.object(room,"LISTEN_SECONDS",.15):
                rows = {k:(move,rec) for k,move,rec in room.collect(tasks,dict.fromkeys(tasks,"openai|test"),decide)}
            self.assertFalse(finished.is_set())
            self.assertEqual(rows["A"][1]["failure_kind"],"timeout")
            self.assertEqual(rows["B"][1]["failure_kind"],"service")
            self.assertNotIn("PRIVATE",str(rows))
            self.assertTrue(rows["C"][0]["request"])
        finally:
            release.set()
        self.assertTrue(finished.wait(1))
        self.assertIsNone(rows["A"][0])
        st = game()
        room.accept(st, {}, "A", tasks["A"], "openai|test", *rows["A"])
        self.assertNotIn("A",st["_agency"]["minds"])
        self.assertNotIn("A",st["_agency"]["history"])
        self.assertEqual(st["_agency"]["direct_listeners"],{"A":"openai|test"})
        self.assertNotIn("openai|test",player.prompt(st,"A","listen",{"can_bid":True}))

    def test_no_ghost_targets_or_lost_hunter_actions(self):
        st = game(phase="night")
        st["_agency"]["agreed"] = True
        actions = {s:room.missed("night") for s in st["seats"]}
        for autonomous in (True,False):
            if not autonomous:
                st.pop("_agency")
            nxt,_ = engine.step_night(st,actions)
            self.assertFalse(nxt["wolf_history"] or nxt["seer_checks"])
            self.assertTrue(all(p["alive"] for p in nxt["players"].values()))
        for kind in ("hunter_shot","badge"):
            self.assertNotIn("target", room.missed(kind))
