"""Speech belongs to the model that authored it and the event that actually landed."""

import json
import os
import sqlite3
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, engine, memory, orders, replays, room, table, tools
from games.junqi.dialogue import dialogue
from games.junqi.dialogue import spoken as normalize_speech
from games.junqi.tactics import Position

MODELS = {s: "openai|gpt-6-luna" for s in "ABCD"}
SIX = {
    "A": "openrouter|bytedance-seed/seed-2.0-mini",
    "B": "gemini|models/gemini-3.5-flash-lite",
    "C": "flyingrtx|dashscope:deepseek-v4.1-flash-1214",
    "D": "openai|gpt-6-luna",
}


def take(on, speech, face):
    return {"on": on, "speech": speech, "expression": face, "intensity": 0.83}


def listen(state, seat, *lines):
    _, choices = table.branches({"listen": list(lines)}, dialogue(MODELS))
    memory.store(state, seat, MODELS[seat], "", [("记", "秘密记事")], choices)


class Exchange(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch("aiarena.models.connections.settings", return_value=connections.options())
        )
        self.enterContext(patch("aiarena.models.connections.token_for", return_value=""))
        self.chat = self.enterContext(patch("aiarena.models.connections.chat"))

    def test_gate_reaction_hears_the_intruder_not_the_old_chat(self):
        st = scenario({110: "A工兵", 111: "D地雷"})
        st, (e,) = engine.step(st, {"A": (110, 111)})
        e["report"] = {"to": "D", "quip": "还笑得出来嘛"}
        st["active"] = "D"
        view = memory.project(st, "D", SIX["D"])
        cue, messages, rival, _ = table.context(view)
        self.assertIn("贴住你本部", cue)
        self.assertIn("还笑得出来嘛", cue)
        self.assertEqual((rival, messages[0]["turn"]), ("A", 1))

    def test_seed_untimed_attack_shares_review_and_does_not_force_speech(self):
        st = scenario({0: "A旅长", 34: "B旅长"})
        menu = Position(memory.project(st, "A", SIX["A"])).menu()
        n = next(i for i, m in enumerate(menu.values(), 1) if m[:2] == (0, 34))
        move = {"move": f"M{n}", "route": "旅长1>35"}
        self.chat.side_effect = [
            (json.dumps({**move, "speech": "先探探东线啦～"}), {}),
            (
                json.dumps(
                    {**move, "react": [take("同归于尽", "你也舍得？", "doubt")]}
                ),
                {},
            ),
        ]
        row = ai.decide_turn(st, {"models": SIX}, banter=True)["A"]
        self.assertEqual(self.chat.call_count, 2)
        review = json.loads(self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertIn("演出核对", review)
        self.assertCountEqual(review["可用战果"], ["攻克", "同归于尽", "失利"])
        self.assertEqual(row["combat"]["同归于尽"]["quip"], "你也舍得？")
        self.chat.reset_mock()
        self.chat.side_effect = [(json.dumps(move), {})]
        silent = ai.decide_turn(st, {"models": SIX}, banter=True)["A"]
        self.chat.assert_called_once()
        self.assertNotIn("quip", silent["broadcast"])

    def test_seed_speak_requires_matching_route_and_no_duplicate_field(self):
        routes = ["工兵23>22"]
        cmd = {"move": 1, "route": routes[0], "speak": "这就没了？"}
        for change in ({"speech": "另一句"}, {"move": 2}, {"route": "军长23>22"}):
            invalid = {**cmd, **change}
            orders.normalize_speech(invalid, routes)
            self.assertIn("speak", invalid)
        orders.normalize_speech(cmd, routes)
        self.assertEqual(cmd["speech"], "这就没了？")
        self.assertNotIn("speak", cmd)

    def test_no_repeat_invitation_after_an_immediate_answer(self):
        st = engine.create(0)
        st, (e,) = engine.step(st, {"A": ai.best_move(st)})
        e["report"] = {"quip": "你急啥", "to": "B"}
        e["replies"] = [{"seat": "B", "to": "A", "quip": "手滑了"}]
        view = memory.project(st, "B", SIX["B"])
        cue = table.context(view)[0]
        self.assertIn("手滑了", cue)
        self.assertNotIn("点名", cue)

    def test_tired_topic_keeps_only_the_fresh_direct_question(self):
        st = engine.create(0)
        st.update(
            turn=169,
            active="D",
            log=[
                {
                    "turn": t,
                    "seat": s,
                    "enemy": "",
                    "outcome": "行军",
                    "report": {"to": dst, "quip": q},
                }
                for t, s, dst, q in [
                    (169, "A", "D", "你门口那是什么？"),
                    (168, "C", "D", "回头连门一起拆。"),
                    (165, "C", "D", "门槛是空的？白激动了。"),
                ]
            ],
        )
        cue, replies, _, _ = table.context(memory.project(st, "D", SIX["D"]))
        self.assertIn("同一个梗", cue)
        self.assertIn("你门口那是什么", cue)
        self.assertNotIn("门槛", cue)
        self.assertEqual([e["turn"] for e in replies], [169])
        names = {"A": "豆包"}
        self.assertFalse(table._tired_topic(st["log"], names, 174))
        for e in st["log"]:
            e["report"]["quip"] = "豆包你来啊"
        self.assertFalse(table._tired_topic(st["log"], names, 169))

    def test_quiet_turn_does_not_resurface_the_previous_conversation(self):
        st = engine.create(0)
        st.update(
            turn=157,
            active="A",
            log=[
                {"turn": t, "seat": s, "enemy": "", "outcome": "行军"}
                for t, s in [(157, "D"), (156, "C"), (155, "A"), (154, "D"), (153, "C")]
            ],
        )
        st["log"][-1]["report"] = {"to": "D", "quip": "少得意，门还没关呢。"}
        cue, replies, _, _ = table.context(memory.project(st, "A", SIX["A"]))
        self.assertNotIn("门还没关", cue)
        self.assertFalse(replies)
        st["log"][0]["report"] = {"to": "A", "quip": "你也想来？"}
        cue, replies, _, _ = table.context(memory.project(st, "A", SIX["A"]))
        self.assertIn("你也想来", cue)
        self.assertEqual(replies[0]["turn"], 157)

    def test_other_battle_does_not_restart_a_stale_exchange(self):
        st = engine.create(0)
        st.update(
            turn=8,
            active="A",
            log=[
                {"turn": 8, "seat": "D", "enemy": "C", "outcome": "失利"},
                {
                    "turn": 6,
                    "seat": "B",
                    "enemy": "",
                    "report": {"to": "A", "quip": "真稳吗？"},
                },
                {
                    "turn": 5,
                    "seat": "A",
                    "enemy": "",
                    "report": {"to": "B", "quip": "稳住"},
                },
                {
                    "turn": 2,
                    "seat": "B",
                    "enemy": "",
                    "report": {"to": "A", "quip": "放心吧"},
                },
            ],
        )
        view = memory.project(st, "A", SIX["A"])
        cue = table.context(view)[0]
        self.assertNotIn("真稳吗", cue)
        self.assertNotIn("稳住", cue)
        st["log"][0].update(enemy="A", path=[90, 4])
        view = memory.project(st, "A", SIX["A"])
        self.assertIn("真稳吗", table.context(view)[0])

    def test_only_the_actual_combat_result_reaches_the_speaker(self):
        prompts = []
        for defender, spoken, face in (
            ("排长", "接住了吧？", "smug"),
            ("旅长", "都别走了", "sigh"),
            ("军长", "你那是啥呀？", "startle"),
        ):
            st = scenario({0: "A旅长", 34: "B" + defender})
            st["phase"] = "play"
            pos = Position(memory.project(st, "A", MODELS["A"]))
            n = next(
                n
                for n, (a, b, _) in enumerate(pos.menu().values(), 1)
                if (a, b) == (0, 34)
            )
            self.chat.reset_mock()
            self.chat.return_value = (
                json.dumps(
                    {
                        "move": n,
                        "speech": "接住了吧？",
                        "to": "西",
                        "when": "攻克",
                        "expression": "smug",
                        "react": [
                            take("失利", "你那是啥呀？", "startle"),
                            take("同归于尽", "都别走了", "sigh"),
                        ],
                        "listen": [take("挡住", "没过去吧", "wink")],
                        "plan": "不要公开",
                    }
                ),
                {},
            )
            answer, _ = room.bot(st, ("A", "move", {}), MODELS)
            self.chat.assert_called_once()
            prompts.append(self.chat.call_args.kwargs["messages"])
            schema = self.chat.call_args.kwargs["response_format"]["json_schema"][
                "schema"
            ]
            self.assertFalse({"react", "listen"} & set(schema["required"]))
            self.chat.return_value = (
                json.dumps({"speech": spoken, "expression": face, "to": "B"}),
                {},
            )
            scene, _ = room.reactions(
                st, {"A": answer}, {"A": MODELS["A"]}, lambda: True
            )
            after = room.resolve(
                st, {"A": json.loads(json.dumps(answer))}, performance=scene
            )
            public = room.view(after, "D")
            self.assertEqual(after["_quips"], [spoken])
            r = public["log"][0]["report"]
            self.assertEqual((r["quip"], r["expression"], r["to"]), (spoken, face, "B"))
            for text in (
                "不要公开",
                "没过去吧",
                "接住了吧？",
                "都别走了",
                "你那是啥呀？",
            ):
                if text != spoken:
                    self.assertNotIn(text, str(public))
            self.assertNotIn("没过去吧", str(memory.project(after, "A", MODELS["A"])))
        self.assertTrue(all(p == prompts[0] for p in prompts))

    def test_ordinary_move_silence_does_not_cancel_interjections(self):
        st = scenario({34: "B军长", 0: "A排长"})
        st["phase"] = "play"
        listen(
            st,
            "B",
            take("挡住", "差点吓到我了", "wink"),
            take("被吃", "怎么就没了", "pout"),
        )
        listen(st, "C", take("队友失利", "对家别冲动", "sweat"))
        listen(st, "D", take("队友得手", "", "star"))
        before = json.dumps(st)
        after = room.resolve(st, {"A": [0, 34]})
        self.chat.assert_not_called()
        self.assertEqual(before, json.dumps(st))
        public = room.view(after, "A")
        self.assertNotIn("report", public["log"][0])
        self.assertEqual([r["seat"] for r in public["log"][0]["replies"]], list("BCD"))
        self.assertEqual(
            [(r["seat"], r["to"]) for r in public["chat"]], [("B", "A"), ("C", "A")]
        )
        self.assertEqual(after["_quips"], ["差点吓到我了", "对家别冲动"])
        self.assertNotIn("怎么就没了", str(public))
        self.assertNotIn("秘密记事", str(public))
        self.assertNotIn("model", str(public["log"]))
        self.assertFalse(table.interjections(after, {}))
        view = memory.project(after, "B", MODELS["B"])
        self.assertIn("对家别冲动", table.context(view)[0])
        self.assertIn(
            "差点吓到我了",
            str(tools.query(Position(view), Position(view).menu(), ["回忆 1"])),
        )
        with sqlite3.connect(":memory:") as db:
            replays.initialize(db)
            replays._write(db, "session", st)
            replays._write(db, "session", after)
            self.assertEqual(replays._chat(db, "session", 0), [])
            self.assertEqual(replays._chat(db, "session", 1), public["chat"])

    def test_public_replay_speaker_ids_order_and_cutoff(self):
        from games.junqi.runner import JunqiManager

        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        mid = manager.create(1, MODELS)
        st = scenario({0: "A排长", 34: "B军长"})
        listen(st, "B", take("挡住", "那可不行", "wink"))
        report = {
            "model": MODELS["A"],
            "seat": "A",
            "text": "试探一下",
            "quip": "你这也太大了",
            "expression": "doubt",
            "to": "B",
        }
        order = {"model": MODELS["A"], "lineup": MODELS, "when": "失利"}
        nxt, events = manager.simulate(st, {"A": ([0, 34], report, order)})
        manager.db.execute(
            "INSERT INTO frames VALUES (?,?,?,?)",
            (mid, 1, json.dumps(nxt), json.dumps(events)),
        )
        self.assertEqual(manager.frame(mid, 0)["chat"], [])
        public = manager.frame(mid, 1)
        self.assertEqual(
            [(r["seat"], r["turn"], r["expression"]) for r in public["chat"]],
            [("A", 1, "doubt"), ("B", 1, "wink")],
        )
        self.assertEqual(public["chat"][1]["reply_to"], 1)
        self.assertEqual([x["addressee"] for x in public["chat"]], ["小GPT", "GPT"])
        self.assertNotIn("秘密记事", str(public))
        self.assertNotIn("listen", str(public))

    def test_interjection_expires_on_deadline_withdrawal_or_switch(self):
        st = scenario({34: "B军长"})
        listen(st, "B", take("挡住", "能过算我输", "smug"))
        after, _ = engine.step(st, {"A": [0, 34]})
        self.assertFalse(table.interjections(after, {}, dict(MODELS, B="local")))
        self.assertNotIn("listen", after["_books"]["B"])
        st["turn"] = 4
        memory.store(st, "B", MODELS["B"], "")
        self.assertIn("listen", st["_books"]["B"])
        view = memory.project(st, "B", MODELS["B"])
        self.assertEqual(view["ready_reactions"], ["挡住"])
        self.assertNotIn("能过算我输", str(view))
        st["turn"] = 12
        memory.store(st, "B", MODELS["B"], "")
        self.assertNotIn("listen", st["_books"]["B"])
        listen(st, "B", take("被碰", "哎哟", "sweat"))
        listen(st, "B", take("静默", "", "neutral"))
        self.assertNotIn("listen", st["_books"]["B"])

    def test_false_headquarters_is_not_a_generic_win_or_a_mobile_raider(self):
        for defender, fact in (
            ("排长", "不能再动"),
            ("旅长", "两枚都没了"),
            ("军长", "守子还在"),
        ):
            st = scenario({53: "A旅长", 58: "B" + defender})
            listen(st, "D", take("队友失利", "我来救", "startle"))
            listen(st, "C", take("队友得手", "漂亮", "laugh"))
            st, (event,) = engine.step(st, {"A": (53, 58)})
            self.assertEqual(event["hq"], "miss")
            self.assertFalse(table.interjections(st, {}))
            for seat in engine.SEATS:
                st["active"] = seat
                cue = table.context(memory.project(st, seat, SIX[seat]))[0]
                self.assertIn(fact, cue)
                self.assertNotIn("守子是", cue)

    def test_falling_flag_defender_still_gets_last_word(self):
        st = scenario({51: "A旅长", 56: "B旗"})
        st["phase"] = "play"
        listen(
            st,
            "B",
            take("丢旗", "哎呀晚了一步", "cry"),
            take("逃过试旗", "呼，吓死了", "sigh"),
        )
        after = room.resolve(st, {"A": [51, 56]})
        self.assertFalse(after["players"]["B"]["alive"])
        self.assertEqual(after["_quips"], ["哎呀晚了一步"])
        self.assertNotIn("吓死", str(room.view(after, "C")))

    def test_repeated_setup_and_stale_boast_from_match_six(self):
        self.assertTrue(
            table.repeated_hook("中路探一探，别藏啦", ["中路探探，看你能挡几时"])
        )
        self.assertTrue(
            table.repeated_hook(
                "中路防线可没那么好过，别高兴太早。", ["中路防线稳得很，不急。"]
            )
        )
        st = engine.create(1)
        st.update(
            turn=9,
            active="B",
            log=[
                {
                    "turn": t,
                    "seat": s,
                    "enemy": "",
                    "outcome": "行军",
                    "report": {"quip": q, "expression": "smug"},
                }
                for t, s, q in (
                    (9, "A", "前排在此，谁敢来犯？"),
                    (8, "D", "西边先别急着邀功。"),
                    (7, "C", "空城计？我偏不钻。"),
                    (6, "B", "中路大开，谁来过招？"),
                )
            ],
        )
        view = memory.project(st, "B", MODELS["B"])
        cue = table.context(view)
        self.assertIn("中路大开，谁来过招？", cue[0])
        result, _ = table.reaction(
            {"to": "全桌"}, "中路大开，恭候多时。", cue, dialogue(MODELS), view
        )
        self.assertNotIn("quip", result)
        for face in ("smug", "wink"):
            report = table.landed(
                {"enemy": "A", "outcome": "失利"},
                {"model": MODELS["B"]},
                {"quip": "过界那子，我先接着。", "expression": face},
                [],
            )
            self.assertFalse(report)

    def test_bad_branch_never_becomes_a_private_or_reserved_message(self):
        args = {
            "listen": [
                None,
                {},
                take("被吃", "军旗在东边", "bad"),
                take("未知", "不许播", "cry"),
                take("挡住", "秘密|消息", "doubt"),
                take("被贴", "快来救我", "sweat"),
            ]
        }
        _, takes = table.branches(args, dialogue(MODELS))
        self.assertEqual(takes["挡住"], {"expression": "doubt", "intensity": 0.83})
        self.assertEqual(set(takes), {"挡住", "被贴"})

    def test_match_eight_move_labels_are_unambiguous_across_providers(self):
        st = engine.create(0)
        cfg = {"models": dict(MODELS, A="flyingrtx|workbuddy_4080:hy4.1-flash")}
        moves = ai.menu_for(engine.view(st, "A"))
        src, dst, _ = list(moves.values())[3]
        for reply in ("M4", '{"move":"M4"}'):
            self.chat.return_value = (reply, {})
            row = ai.decide_turn(st, cfg, correction=True)["A"]
            self.assertFalse(row["failed"])
            self.assertEqual(row["action"], [src, dst])
        for bad in ("M0", "M04", f"M{len(moves)+1}", "M4:7", "M4 M5", '{"move":"M4"'):
            with self.assertRaises(ValueError):
                orders.choice(bad, moves)

    def test_match_eight_routine_moves_do_not_seed_the_next_conversation(self):
        speak = dialogue(SIX)
        filler = (
            "走这步探探路啦", "探一步试试呀", "来探探这步路哦",
            "探下这步路呀，看看有没有硬茬", "探探路，别又翻车。", "探这步路，看看情况~",
            "我去探探那边，稳得很啦", "这步先占营啦～", "这步推进探路啦～",
            "这步先稳住阵地", "左边我先踩一脚看看。", "wink 稳住哈~", "我守好营啦～",
            "先挪个位置哈", "我换个地方啦",
        )
        for text in filler:
            self.assertEqual(normalize_speech(text, speak), "")
        tease = "你咋又来探路了？"
        self.assertEqual(normalize_speech(tease, speak), tease)
        self.assertEqual(normalize_speech("探什么探，别光说不练。", speak), "探什么探，别光说不练。")
        self.assertEqual(normalize_speech("刚才换子亏啦wink", speak), "刚才换子亏啦")
        self.assertEqual(normalize_speech("wink 还敢碰？", speak), "还敢碰？")
        self.assertEqual(normalize_speech("你这也叫稳？", speak), "你这也叫稳？")
        self.assertEqual(normalize_speech("换个位置你就不敢了？", speak), "换个位置你就不敢了？")
        self.assertEqual(normalize_speech("东的子贴你那了快堵呀！", speak), "GPT的子贴你那了快堵呀！")
        self.assertEqual(normalize_speech("东西呢？", speak), "东西呢？")
        st = engine.create(0)
        st.update(turn=46, active="C", log=[
            {"turn": 46, "seat": "A", "enemy": "", "outcome": "行军", "report": {"quip": filler[-1]}},
            {"turn": 45, "seat": "D", "enemy": "A", "outcome": "失利", "report": {}},
        ])
        view = memory.project(st, "C", SIX["C"])
        view["names"] = {s: speak(s) for s in engine.SEATS}
        cue = table.context(view)[0]
        self.assertNotIn(filler[-1], cue)
        self.assertIn(speak("D") + "撞" + speak("A"), cue)

    def test_seed_conflicting_legal_orders_show_both_bindings_for_the_author(self):
        st = engine.create(0)
        moves = list(ai.menu_for(engine.view(st, "A")).values())
        routes = [orders.binding(st["board"], move[:2]) for move in moves[:2]]
        self.chat.side_effect = [
            (json.dumps({"move": n, "route": routes[1]}), {}) for n in ("M1", "M2")
        ]
        row = ai.decide_turn(st, {"models": SIX}, native=False)["A"]
        self.assertEqual(row["action"], list(moves[1][:2]))
        msgs = self.chat.call_args.kwargs["messages"]
        self.assertEqual(json.loads(msgs[-2]["content"])["move"], "M1")
        self.assertIn(
            {"M1": routes[0], "M2": routes[1]}, json.loads(msgs[-1]["content"]).values()
        )

    def test_seed_coded_menu_and_exact_retry_pair(self):
        st = engine.create(0)
        cfg = {"models": dict(MODELS, A="openrouter|bytedance-seed/seed-2.0-mini")}
        moves = ai.menu_for(engine.view(st, "A"))
        src, dst, _ = list(moves.values())[1]
        self.chat.return_value = ('{"move":"M2"}', {})
        row = ai.decide_turn(st, cfg, native=False)["A"]
        self.assertEqual(row["action"], [src, dst])
        self.assertIn(
            f"M2:{dst + 1}", self.chat.call_args.kwargs["messages"][1]["content"]
        )
        self.chat.return_value = (f"{src + 1}>{dst + 1}", {})
        self.assertEqual(
            ai.decide_turn(st, cfg, correction=True, native=False)["A"]["action"], [src, dst]
        )
        for bad in ("125", "126", "0>1", "1>1", "1>2 或 2>3"):
            with self.assertRaises(ValueError):
                orders.choice(bad, moves)

    def test_listener_can_recall_a_direct_exchange_after_log_rollover(self):
        st = engine.create(0)
        st.update(
            turn=40,
            active="A",
            log=[
                {
                    "turn": 40,
                    "seat": "B",
                    "enemy": "",
                    "report": {"to": "A", "quip": "你还来吗"},
                }
            ],
        )
        st["_journal"] = [[2, "A", 0, 1, "", "行军", "这次算你的", "B", {}]]
        self.assertIn(
            "这次算你的", table.context(memory.project(st, "A", MODELS["A"]))[0]
        )

    def test_old_interjections_count_as_the_speakers_own_openers_only(self):
        st = engine.create(0)
        st.update(turn=246, active="B", log=[{"seat": "A", "turn": 245, "enemy": ""}])
        st["_journal"] = [
            [
                210,
                "A",
                1,
                2,
                "",
                "行军",
                "",
                "",
                {},
                [{"seat": "B", "quip": "防线稳固，你们继续。", "to": "A"}],
            ],
            [220, "B", 1, 2, "", "行军", "有点悬啊", "A", {}],
            [226, "B", 1, 2, "", "行军", "吓我一跳", "A", {}],
        ]
        view = memory.project(st, "B", MODELS["B"])
        cue = table.context(view)
        self.assertNotIn("防线稳固", cue[0])
        self.assertIn("吓我一跳", cue[0])
        report = {"quip": "防线，稳固得很！", "expression": "fierce", "to": "A"}
        event = {"enemy": "", "outcome": "行军"}
        order = {"model": MODELS["B"]}
        for state in (st, view):
            own = table.landed(event, order, report, table.previous(state, "B"))
            self.assertEqual(own, {"expression": "fierce"})
            other = table.landed(event, order, report, table.previous(state, "C"))
            self.assertEqual(other, report)

    def test_public_transport_retry_meters_same_player_and_never_substitutes(self):
        from aiarena.matches.arcade import TurnPaused
        from games.junqi.runner import JunqiManager

        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        manager.status["running"] = True
        mid = manager.create(0, MODELS)
        state = engine.create(0)
        self.chat.side_effect = [
            TimeoutError(),
            ('{"move":1,"expression":"sweat","speech":"吓一跳"}', {}),
        ]
        decisions = manager.decide_turn(state, {"models": MODELS})
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(len(manager.calls(mid)), 1)
        self.assertTrue(manager.calls(mid)[0]["failed"])
        self.assertEqual(
            self.chat.call_args_list[0].args[2], self.chat.call_args_list[1].args[2]
        )
        self.assertNotIn("quip", decisions["A"]["action"][1])
        self.chat.reset_mock()
        self.chat.side_effect = TimeoutError()
        with self.assertRaises(TurnPaused):
            manager._collect_turn(mid, state, {"models": MODELS})
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(manager.match_info(mid)["latest"], 0)

    def test_generic_defense_waits_through_quiet_turns_and_yields_to_specific_outcome(
        self,
    ):
        for defender, expected in (
            ("军长", "别吓我"),
            ("排长", "哎呀亏了"),
            ("旅长", "别吓我"),
        ):
            st = scenario({34: "B" + defender})
            st.update(phase="play")
            listen(
                st,
                "B",
                take("被碰", "别吓我", "sweat"),
                take("被吃", "哎呀亏了", "pout"),
            )
            st["turn"] = 8
            memory.store(st, "B", MODELS["B"], "")
            after = room.resolve(st, {"A": [0, 34]})
            self.assertEqual(after["_quips"], [expected])
            self.assertNotIn("until", str(room.view(after, "A")))
            self.assertNotIn("listen", after["_books"]["B"])

    def test_address_uses_shared_names_and_does_not_rewrite_analysis_or_history(self):
        speak = dialogue(SIX)
        self.assertEqual(
            [speak(s) for s in "ABCD"], ["豆包", "Gemini", "蓝色大肥鱼", "GPT"]
        )
        self.assertEqual(
            normalize_speech("西家别缩着，出来遛遛？", speak),
            "Gemini别缩着，出来遛遛？",
        )
        self.assertEqual(normalize_speech("南边吃得挺欢啊", speak), "豆包吃得挺欢啊")
        self.assertEqual(
            normalize_speech("deepseek-v4.1-flash-1214，你还来？", speak),
            "蓝色大肥鱼，你还来？",
        )
        self.assertEqual(speak("中路探探，西线吃紧"), "中路探探，西线吃紧")
        self.assertEqual(
            normalize_speech("蓝色大肥鱼，东靠你本部啦", speak),
            "蓝色大肥鱼，GPT靠你本部啦",
        )
        self.assertEqual(
            normalize_speech("这东西，谁敢碰？", speak), "这东西，谁敢碰？"
        )
        view = memory.project(engine.create(0), "A", SIX["A"])
        view["names"] = {s: speak(s) for s in engine.SEATS}
        report, _ = table.reaction(
            {}, "西家，亏了没？", table.context(view), speak, view
        )
        self.assertEqual((report["quip"], report["to"]), ("Gemini，亏了没？", "B"))
        for line in (
            "中路探探，看你能挡几时",
            "中路好热闹，大家慢慢走。",
            "稳步推进，别想拦我。",
        ):
            self.assertFalse(normalize_speech(line, speak))
        self.assertEqual(
            normalize_speech("完了完了，这也能吃？", speak), "完了完了，这也能吃？"
        )
        self.assertEqual(
            normalize_speech("你这是什么东西啊？", speak), "你这是什么东西啊？"
        )

    def test_nickname_reply_and_social_history_still_route_by_seat(self):
        st = engine.create(0)
        for s in "ABC":
            st, _ = engine.step(st, {s: list(ai.best_move(st))})
        st["log"][0]["report"] = {"to": "D", "quip": "你敢吗"}
        self.chat.return_value = (
            json.dumps({"move": 1, "to": "蓝色大肥鱼", "speech": "你等我下"}),
            {},
        )
        row = ai.decide_turn(st, {"models": SIX}, banter=True)["D"]
        self.assertEqual(row["broadcast"]["to"], "C")
        self.assertEqual(row["broadcast"]["reply_to"], 3)
        args = self.chat.call_args.kwargs
        cue = json.loads(args["messages"][1]["content"])["喊话情境"]
        self.assertIn("蓝色大肥鱼对GPT", cue)
        self.assertNotIn("北对东", cue)
        recipients = args["response_format"]["json_schema"]["schema"]["properties"][
            "to"
        ]["enum"]
        self.assertEqual(recipients, ["豆包", "Gemini", "蓝色大肥鱼", "全桌", ""])

    def test_gate_counter_is_tied_to_the_same_piece_and_actual_result(self):
        for rank, expected in [
            ("工兵", "差那么一点啊"),
            ("排长", "被你逮到了"),
            ("旅长", "没撞动吧"),
        ]:
            # In the third case the invading piece outranks the counter.
            invader = "D军长" if rank == "旅长" else "D工兵"
            st = scenario(
                {
                    34: "D旅长",
                    20: invader,
                    21: "A地雷" if invader == "D工兵" else "A工兵",
                    22: "A" + rank,
                }
            )
            st.update(active="D", phase="play")
            after, _ = engine.step(st, {"D": [20, 21]})
            self.assertEqual(after["log"][0]["hq"], "gate")
            listen(
                after,
                "D",
                take("互换", "差那么一点啊", "sigh"),
                take("被吃", "被你逮到了", "pout"),
                take("挡住", "没撞动吧", "wink"),
            )
            self.assertNotIn("差那么一点啊", str(room.view(after, "A")))
            settled = room.resolve(after, {"A": [22, 21]})
            reply = settled["log"][0]["replies"][0]
            self.assertEqual(
                (reply["seat"], reply["to"], reply["quip"]), ("D", "A", expected)
            )
            self.assertNotIn("gate", reply)
            self.assertNotIn("listen", settled["_books"]["D"])
            self.assertNotIn("replies", room.resolve(after, {"A": [0, 34]})["log"][0])

    def test_gate_counter_never_uses_a_stale_being_attacked_or_named_line(self):
        st = scenario({20: "D工兵", 21: "A地雷", 22: "A工兵"})
        st.update(active="D", phase="play")
        listen(
            st,
            "D",
            take("被碰", "还真盯上我了。", "doubt"),
            take("互换", "换掉就行", "smug"),
        )
        after, _ = engine.step(st, {"D": [20, 21]})
        # Also covers a save from before gate-bound reactions.
        settled = room.resolve(after, {"A": [22, 21]})
        self.assertNotIn("replies", settled["log"][0])
        view = memory.project(after, "A", SIX["A"])
        view["names"] = {s: dialogue(SIX)(s) for s in "ABCD"}
        self.assertIn("GPT已经贴住", table.context(view)[0])
        self.assertIn("丢了雷", table.context(view)[0])
        self.assertNotIn("地雷", str(memory.project(after, "D", SIX["D"])["losses"]))
        generic = take("被碰", "还真盯上我了。", "doubt")
        listen(after, "D", generic)
        self.assertNotIn("replies", room.resolve(after, {"A": [22, 21]})["log"][0])

    def test_failed_assault_cannot_leave_an_imagined_counterattack_pending(self):
        st = scenario({20: "D工兵", 21: "A军长"})
        st.update(active="D", phase="play")
        view = memory.project(st, "D", SIX["D"])
        n = next(
            n
            for n, (a, b, _) in enumerate(Position(view).menu().values(), 1)
            if (a, b) == (20, 21)
        )
        self.chat.return_value = (
            json.dumps({"move": n, "listen": [take("互换", "就差一点", "sigh")]}),
            {},
        )
        with patch.object(ai, "consult", return_value=None):
            answer, _ = room.bot(st, ("D", "move", {}), SIX)
        self.assertNotIn("gate_attempt", answer["order"])
        after = room.resolve(st, {"D": answer})
        self.assertEqual(after["log"][0]["outcome"], "失利")
        self.assertNotIn("listen", after["_books"]["D"])

    def test_private_affect_and_relationships_are_sparse_and_per_seat(self):
        state = engine.create(0)
        patch = memory.notes(
            [
                "信心 低",
                "压力 高",
                "对家信任 没接应",
                "东 记得还他一手",
                "心情 有点破防",
            ]
        )
        memory.store(state, "A", MODELS["A"], "", patch)
        own = memory.project(state, "A", MODELS["A"])
        self.assertEqual(own["notes"], dict(patch))
        self.assertNotIn("没接应", str(memory.project(state, "C", MODELS["C"])))
        self.assertNotIn("有点破防", str(engine.public_state(state)))

    def test_explicit_thinking_preference_overrides_auto_tuning(self):
        st = engine.create(0)
        cfg = {"models": dict(MODELS, A="flyingrtx|dashscope:deepseek-v4.1-flash-1214")}
        self.chat.return_value = ('{"move":1}', {})
        for mode, effort, expected in [
            ("auto", "low", "auto"),
            ("auto", "high", "auto"),
            ("on", "low", "on"),
        ]:
            with patch(
                "aiarena.models.connections.settings",
                return_value={"mode": mode, "effort": effort, "budget": 8192},
            ):
                ai.decide_turn(st, cfg)
            self.assertEqual(self.chat.call_args.args[5]["mode"], expected)
