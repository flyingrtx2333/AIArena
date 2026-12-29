"""End-to-end isolation, cost and timing contracts for the live Junqi table."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.cast import slang
from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, chat, memory, recall, room, social, table
from games.junqi import engine as g
from games.junqi.runner import JunqiManager
from games.junqi.tactics import Position

LINEUP = {
    "A": "openrouter|bytedance-seed/seed-2.0-mini",
    "B": "gemini|models/gemini-3.5-flash-lite",
    "C": "flyingrtx|workbuddy_4080:deepseek-v4.1-flash",
    "D": "openai|gpt-6-luna",
}


def reply(**fields):
    return json.dumps(fields, ensure_ascii=False), {
        "prompt_tokens": 123,
        "completion_tokens": 16,
    }


class Transport(unittest.TestCase):
    def test_busy_stream_cannot_secretly_promote_a_fast_turn_to_reasoning(self):
        model = LINEUP["C"]
        platform, name = model.split("|", 1)
        options = ai.transport_options(
            model, {"mode": "off", "effort": "low", "budget": 16384}
        )
        for exc in (
            connections.PlatformError("stream_error", "Model provider unavailable"),
            connections.PlatformError("http", "busy", 503),
        ):
            with (
                patch.object(connections, "call", side_effect=exc) as send,
                self.assertRaises(connections.PlatformError),
            ):
                connections.chat(
                    platform, "", name, "test", 16384, options, lambda _: None
                )
            self.assertEqual(send.call_count, 1)
            payload = send.call_args.args[2]
            self.assertEqual(payload["reasoning_effort"], "none")
            self.assertNotIn("preserve_effort_on_busy", payload)


class Reactions(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch.object(connections, "settings", return_value=connections.options())
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(connections, "chat"))

    def test_cues_follow_the_speakers_side_of_the_public_move(self):
        for defender, expected in (
            ("B排长", ("win", "lose", "win")),
            ("B司令", ("lose", "win", "lose")),
            ("B旅长", ("banter", "banter", "banter")),
        ):
            st, _ = g.step(scenario({1: defender}), {"A": (0, 1)})
            for seat, mood in zip("ABC", expected):
                with self.subTest(defender=defender, seat=seat):
                    data, _, _ = social.context(st, seat, LINEUP, [], g.NAMES)
                    expected_words = slang.sample(
                        mood, game="junqi", seed=f"1:{seat}:0", k=3, game_only=mood == "lose"
                    )
                    self.assertEqual(data["词风参考"], expected_words)
        st, _ = g.step(scenario({51: "A师长", 56: "B排长", 58: "B旗"}), {"A": (51, 56)})
        self.assertEqual(social._mood(st, "A"), "lose")
        self.assertEqual(social._mood(st, "B"), "lose")
        self.assertEqual(
            social._mood(dict(st, result="联军胜", winner="A,C"), "C"), "win"
        )

    def test_missed_flag_is_not_a_clean_defender_win(self):
        for rank in ("排长", "炸弹", "军长"):
            st, _ = g.step(
                scenario({51: "A师长", 56: "B" + rank, 58: "B旗"}), {"A": (51, 56)}
            )
            data, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
            self.assertEqual(social._direct_mood(st, "B", "A", LINEUP), "lose")
            self.assertEqual(
                data["词风参考"], slang.sample("lose", game="junqi", game_only=True, seed="1:B:0")
            )
            self.assertNotIn("连胜那颗", data)
            if rank == "排长":
                self.assertIn("进攻子永锁假本部", data["本步结果"])
            else:
                self.assertNotIn("永锁", data["本步结果"])

    def test_teammate_in_trouble_overrides_stale_mood_on_both_chat_paths(self):
        names = dict(zip(g.SEATS, ("MiniMax", "Kimi", "Gemini", "玩家")))
        protective = set(slang.load()["games"]["junqi"]["lose"])
        self.assertFalse(protective & {"敢不敢碰", "还在嘴硬", "我有说法吧"})
        for pieces, move, report in (
            ({20: "B营长"}, (20, 21), "对手Kimi行军，已贴住队友MiniMax本部"),
            ({20: "B营长", 21: "A排长"}, (20, 21), "对手Kimi吃掉队友MiniMax一子，已贴住"),
            ({1: "B司令"}, (1, 0), "对手Kimi吃掉队友MiniMax一子（我方吃亏"),
        ):
            st = scenario(pieces)
            st.update(active="B", turn=10)
            old = {
                "mood": "幸灾乐祸", "turn": 1,
                "people": {"B": {"model": LINEUP["B"], "turn": 1, "note": "送分童子"}},
            }
            st["_books"] = {"C": {"owner": LINEUP["C"], "social": old}}
            chat.append(st, {"seat": "A", "to": "C", "quip": "还在乐，看我白给了？"})
            st, _ = g.step(st, {"B": move})
            data, _, _ = social.context(st, "C", LINEUP, [], names)
            self.assertIn(report, data["本步结果"])
            self.assertIn("本步未亮旗", data["本步结果"])
            self.assertEqual(data["刚才点名对你说"][0], "队友MiniMax")
            for sender in ("A", "B"):
                question = dict(seat=sender, to="C", turn=11, quip="还敢说吗")
                direct = social.direct_context(st, "C", LINEUP, names, question, [])
                for prompt in (data, direct):
                    self.assertNotRegex(str(prompt), "幸灾乐祸|送分童子")
                    self.assertTrue(set(prompt["词风参考"]) <= protective)
                    self.assertEqual(len(prompt["词风参考"]), 3)
            self.chat.return_value = reply(
                speech="还得是你啊", expression="laugh", mood="幸灾乐祸"
            )
            scene, _ = social.perform(st, LINEUP)
            self.assertFalse(any(r["seat"] == "C" for r in scene["lines"]))
            self.assertNotRegex(str(scene["updates"]["C"]), "幸灾乐祸|送分童子")
            self.assertEqual(old["people"]["B"]["note"], "送分童子")
            self.chat.return_value = reply(speech="现在慌了？", expression="smug")
            line, _ = chat._answer(st, LINEUP, "C", st["_talk"][-1])
            self.assertFalse(line)
            self.assertEqual(social.public_face({"expression": "smug"}, st, "B"),
                             {"expression": "smug"})

    def test_teammate_failed_attack_drops_the_winning_defenders_impression(self):
        st, _ = g.step(scenario({1: "B司令"}), {"A": (0, 1)})
        data = {"上一刻心情": "得意", "对西的印象": "送分童子"}
        social.persona.focus(data, st["log"][0], "C", g.NAMES, LINEUP, {}, None)
        self.assertFalse(data)
        self.assertEqual(social._mood(st, "C"), "lose")

    def test_turn_77_lone_reveal_costs_both_allies_and_ends_the_old_banter(self):
        names = dict(zip(g.SEATS, ("玩家", "GPT", "Claude", "Grok")))
        st = scenario({0: "A炸弹", 1: "D司令", 10: "A排长"})
        st["turn"] = 71
        chat.append(st, {"seat": "C", "to": "A", "quip": "你俩倒挺会接话，先顶住啊"})
        old = {"people": {"A": {"model": LINEUP["A"], "turn": 68, "note": "嘴硬"}}}
        st["_books"] = {s: {"owner": LINEUP[s], "social": old} for s in "BD"}
        st["turn"] = 76
        st, _ = g.step(st, {"A": (0, 1)})
        episode = st["log"][0]
        self.assertEqual(episode["reveal"], ["D"])
        self.assertEqual(social._mood(st, "A"), "win")
        for seat, who in (("D", "你"), ("B", "队友Grok")):
            data, parent, _ = social.context(st, seat, LINEUP, [], names)
            self.assertIsNone(parent)
            self.assertNotIn(recall.TRANSCRIPT, data)
            self.assertIn("没人对你说话", data["发言缘由"])
            self.assertIn("对手玩家主动炸掉了" + who + "的司令", data["本步结果"])
            self.assertIn("我方吃亏", data["本步结果"])
            self.assertNotIn("嘴硬", str(data))
            self.assertEqual(social._direct_mood(st, seat, "A", LINEUP), "lose")
            self.assertTrue(set(data["词风参考"]) <= set(slang.load()["games"]["junqi"]["lose"]))
            self.assertEqual(social.public_face({"expression": "smug"}, st, seat), {})
            book = old.copy()
            social.persona.update(book, episode, seat, names, LINEUP)
            self.assertNotIn("people", book)
            self.assertIn("A", old["people"])
        question = dict(seat="A", to="D", turn=77, quip="还好吗")
        data = social.direct_context(st, "D", LINEUP, names, question, [])
        self.assertNotIn("嘴硬", str(data))
        self.assertNotIn("impression", str(social.schema(names)))

    def test_commander_walking_into_bomb_and_double_reveal_are_distinct(self):
        for defender in ("炸弹", "司令"):
            st, _ = g.step(scenario({0: "A司令", 1: "B" + defender}), {"A": (0, 1)})
            event = st["log"][0]
            for seat in g.SEATS:
                text = social.fact(event, g.NAMES, seat)
                if defender == "炸弹":
                    self.assertIn("时被炸", text)
                    self.assertEqual(social._mood(st, seat), "lose" if seat in "AC" else "win")
                else:
                    self.assertNotIn("炸", text)
                    self.assertNotIn("我方占优", text)
                    self.assertEqual(social._mood(st, seat), "lose")

    def test_turn_71_does_not_answer_conversation_between_other_seats(self):
        st = scenario({0: "A排长", 1: "B军长"})
        st["turn"] = 70
        st["_journal"] = [[68, "B", 3, 4, "C", "攻克", "还敢来碰？接着顶啊", "C"]]
        st, _ = g.step(st, {"A": (0, 1)})
        data, parent, _ = social.context(st, "A", LINEUP, [], g.NAMES)
        self.assertIsNone(parent)
        self.assertNotIn("还敢来碰", str(data))
        self.assertNotIn("刚才点名对你说", data)

    def test_reveal_guard_includes_this_turn_and_only_two_previous_moves(self):
        st = g.create(0)
        st["turn"] = 10
        for age in (None, 0, 1, 2, 3):
            st["log"] = [
                dict(turn=10-i, seat="B", enemy="", outcome="行军",
                     reveal=["A"] if age == i else [])
                for i in range(4)
            ]
            for text in ("还真敢亮啊", "怎么就亮旗了", "你亮了？"):
                line = social.public_speech({"speech": text}, str, st, "C", (), [])
                self.assertEqual(line, text if age in (0, 1, 2) else "")

    def test_cooldowns_change_suggestions_but_not_the_second_speakers_words(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(slang, "FILE", Path(folder) / "slang.json"))
        draft = {
            "version": "test",
            "pools": {
                "win": ["拿下", "收下", "稳了"],
                "lose": ["不亏", "失算"],
                "banter": [],
            },
            "games": {"junqi": {"lose": ["不亏", "失算"]}},
            "banned": [],
            "cooldown_groups": [["扯平", "不亏"]],
        }
        slang.save(draft)
        st, _ = g.step(scenario({1: "B排长"}), {"A": (0, 1)})
        self.chat.side_effect = [
            reply(speech="扯平了"),
            reply(speech="不亏吧", expression="wink"),
        ] * 2
        for win, suggest in (("拿下", False), ("收好了", True)):
            scene, _ = social.perform(st, LINEUP)
            first_call, second_call = self.chat.call_args_list[-2:]
            first_messages = first_call.kwargs["messages"]
            second_messages = second_call.kwargs["messages"]
            self.assertEqual(first_messages[0]["content"], social.STYLE)
            self.assertNotIn(win, social.STYLE + social.DIRECT_STYLE)
            self.assertCountEqual(
                json.loads(first_messages[1]["content"])["词风参考"],
                [win, "收下", "稳了"],
            )
            cues = json.loads(second_messages[1]["content"])["词风参考"]
            self.assertEqual("不亏" in cues, suggest)
            self.assertEqual(scene["lines"][1]["quip"], "不亏吧")
            self.assertEqual(scene["lines"][1]["expression"], "wink")
            draft["pools"]["win"][0] = "收好了"
            draft["cooldown_groups"] = []
            slang.save(draft)

    def test_direct_reply_counts_twelve_spoken_lines_including_the_question(self):
        st = g.create(0)
        chat.append(st, {"seat": "B", "quip": "扯平啦"})
        for _ in range(10):
            chat.append(st, {"seat": "D", "quip": "还有谁"})
            chat.append(st, {"seat": "D", "quip": "", "expression": "wink"})
        self.chat.return_value = reply(speech="不亏吧", expression="sweat")
        for first in ("扯平啦", "还有谁"):
            chat.append(st, {"seat": "A", "to": "C", "quip": "说话啊"})
            question = st["_talk"][-1]
            with patch.object(slang, "sample", wraps=slang.sample) as sample:
                line, _ = chat._answer(st, LINEUP, "C", question)
            excluded = sample.call_args.kwargs["exclude"]
            self.assertEqual(len(excluded), 12)
            self.assertEqual(excluded[-1], question["quip"])
            self.assertEqual(excluded[0], first)
            self.assertEqual(line["quip"], "不亏吧")
            messages = self.chat.call_args.kwargs["messages"]
            self.assertEqual(messages[0]["content"], social.DIRECT_STYLE)
            self.assertEqual(len(json.loads(messages[1]["content"])["词风参考"]), 3)

    def test_direct_move_question_is_excluded_before_it_enters_chat_history(self):
        st, _ = g.step(scenario({1: "B排长"}), {"A": (0, 1)})
        human = {"seat": "A", "turn": 1, "to": "B", "quip": "手滑了吗"}
        self.chat.return_value = reply(speech="点错了", expression="sweat")
        with patch.object(slang, "sample", wraps=slang.sample) as sample:
            scene, _ = social.perform(st, dict(LINEUP, A="玩家"), opening=human)
        self.assertEqual(
            [(c.args[0], c.kwargs["k"]) for c in sample.call_args_list],
            [("lose", 3)],
        )
        for call in sample.call_args_list:
            self.assertIn("手滑了吗", call.kwargs["exclude"])
        self.assertEqual(scene["lines"][0]["quip"], "点错了")

    def test_direct_cues_follow_the_pair_not_the_latest_table_move(self):
        pools = {
            m: set(slang.sample(m, game="junqi", k=100))
            for m in ("win", "lose", "banter")
        }
        for defender, mood in (
            ("B司令", "win"),
            ("B排长", "lose"),
            ("B旅长", "banter"),
        ):
            st, _ = g.step(scenario({1: defender}), {"A": (0, 1)})
            st["turn"] = 2
            st["log"].insert(0, dict(st["log"][0], turn=2, seat="D", enemy="C", outcome="同归于尽"))
            question = {"seat": "A", "turn": 2, "to": "B", "quip": "还敢嘴？"}
            data = social.direct_context(st, "B", LINEUP, g.NAMES, question, [])
            words = data["词风参考"]
            self.assertEqual(len(set(words)), 3)
            self.assertTrue(set(words[:2]) <= pools[mood])
            self.assertIn(words[2], pools["lose" if mood == "lose" else "banter"])
            self.assertEqual(social._direct_mood(st, "B", "D", LINEUP), "team")
            st["turn"] = 14
            self.assertEqual(social._direct_mood(st, "B", "A", LINEUP), "banter")

    def test_direct_uses_personal_result_until_a_newer_exchange(self):
        st = g.create(0)
        event = {
            "turn": 3,
            "other": "A",
            "model": LINEUP["A"],
            "result": "对方送了",
            "won": True,
        }
        st.update(
            turn=5,
            _books={"B": {"owner": LINEUP["B"], "social": {"encounters": [event]}}},
        )
        self.assertEqual(social._direct_mood(st, "B", "A", LINEUP), "win")
        self.assertEqual(
            social._direct_mood(st, "B", "A", dict(LINEUP, A="local")), "banter"
        )
        st["log"] = [{"turn": 5, "seat": "A", "enemy": "B", "outcome": "同归于尽"}]
        self.assertEqual(social._direct_mood(st, "B", "A", LINEUP), "banter")

    def test_only_isolated_model_punctuation_is_converted(self):
        st = g.create(0)
        chat.append(st, {"seat": "A", "to": "C", "quip": "怎么了?"})
        for raw, expected in (("?", "？"), ("!", "！"), ("还敢吗?", "还敢吗?")):
            self.chat.return_value = reply(speech=raw)
            line, _ = chat._answer(st, LINEUP, "C", st["_talk"][0])
            self.assertEqual(line["quip"], expected)
        self.assertEqual(st["_talk"][0]["quip"], "怎么了?")

    def test_unanswered_mention_survives_noise_and_gets_one_quiet_move_reply(self):
        st = scenario({})
        st["turn"] = 10
        chat.append(st, {"seat": "D", "to": "C", "quip": "黑子说话"})
        for _ in range(7):
            chat.append(st, {"seat": "B", "to": "A", "quip": "别替我答"})
        for text in ("看戏", "有瓜", "来了", "坐等"):
            chat.append(st, {"seat": "B", "quip": text})
        st, _ = g.step(st, {"A": (0, 6)})
        models = {**LINEUP, "A": "玩家", "D": "玩家"}
        data, parent, _ = social.context(st, "C", models, [], g.NAMES)
        self.assertEqual(parent["id"], "t1")
        self.assertEqual(data["刚才点名对你说"], ["对手东", "黑子说话"])
        rows = data.pop(recall.TRANSCRIPT)
        self.assertEqual(rows[1:8], [[10, "对手西", "队友南", "别替我答"]] * 7)
        self.assertEqual(rows[-2:], [[10, "对手西", "全桌", "来了"], [10, "对手西", "全桌", "坐等"]])
        self.assertNotIn("别替我答", str(data))
        self.assertFalse({"当面说给你", "口气", "接话", "此刻"} & data.keys())
        self.chat.return_value = reply(speech="你先别跑。", to="")
        scene, costs = social.perform(st, models)
        self.assertEqual([s for s, _ in costs], ["C"])
        self.assertEqual(
            scene["lines"],
            [{"seat": "C", "turn": 11, "to": "D", "reply_to": 10, "quip": "你先别跑"}],
        )
        memory.attach_scene(st, st["log"][0], models, scene)
        self.assertIsNone(social.context(st, "C", models, [], g.NAMES)[1])
        self.assertFalse(social.candidates(st, models)[0])

    def test_mention_window_and_same_turn_reply_order(self):
        st, _ = g.step(scenario({}), {"A": (0, 6)})
        memory.settle(st, "A", None, {"quip": "谁怕谁", "to": "B"})
        chat.append(st, {"seat": "B", "to": "A", "quip": "还嘴硬吗"})
        for age in (2, 3):
            later = dict(st, turn=1 + age, log=[dict(st["log"][0], turn=1 + age)])
            data, parent, _ = social.context(later, "A", LINEUP, [], g.NAMES)
            self.assertEqual(bool(parent), age == 2)
            self.assertIn("还嘴硬吗", str(data))
        chat.append(
            st,
            {"seat": "A", "to": "B", "quote": "t1", "quip": "", "expression": "wink"},
        )
        self.assertIsNone(social.context(st, "A", LINEUP, [], g.NAMES)[1])
        self.assertFalse(social.candidates(st, LINEUP)[0])

    def test_turn_77_attacker_loses_its_own_piece_and_memory_stays_public(self):
        st = scenario({1: "B排长"})
        st.update(active="B", turn=76)
        st, _ = g.step(st, {"B": (1, 0)})
        names = dict(g.NAMES, B="MiniMax", A="玩家")
        private = "仅你知道的本步损失，禁止明说"
        for seat in ("B", "A", "C"):
            data, _, _ = social.context(st, seat, LINEUP, [], names)
            battle = data["本步结果"]
            expected = {
                "B": "你进攻对手玩家失败，你损失一子，对手玩家守子存活（我方吃亏",
                "A": "对手MiniMax进攻你失败，对手MiniMax损失一子，你守子存活（我方占优",
                "C": "对手MiniMax进攻队友玩家失败，对手MiniMax损失一子，队友玩家守子存活（我方占优",
            }
            self.assertIn(expected[seat], battle)
            if seat == "B":
                self.assertEqual(data[private], "排长")
            else:
                self.assertNotIn(private, data)
                self.assertNotIn("排长", str(data))
            book = {}
            social.persona.update(book, st["log"][0], seat, names, LINEUP)
            if seat == "C":
                self.assertNotIn("你的结果", battle)
                self.assertFalse(book)
            else:
                stored = book["encounters"][0]["result"]
                self.assertEqual(stored["步"], 77)
                self.assertEqual(stored["败方"], "MiniMax")
                self.assertEqual(stored["胜方"], "玩家")
                self.assertNotIn("排长", str(book))
                self.assertNotIn("旅长", str(book))

    def test_bomb_capture_does_not_assume_a_surviving_attacker(self):
        st, _ = g.step(scenario({51: "A炸弹"}), {"A": (51, 56)})
        data, _, _ = social.context(st, "A", LINEUP, [], g.NAMES)
        self.assertIn("你夺走对手西的真旗", data["本步结果"])
        self.assertNotIn("存活", data["本步结果"])
        self.assertEqual(data["仅你知道的本步损失，禁止明说"], "炸弹")
        other, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertNotIn("炸弹", str(other))

    def test_named_observer_keeps_public_outcome_without_role_label(self):
        st = scenario({1: "B排长"})
        chat.append(st, {"seat": "B", "to": "C", "quip": "看到了吗"})
        st, _ = g.step(st, {"A": (0, 1)})
        data, parent, _ = social.context(st, "C", LINEUP, [], g.NAMES)
        self.assertIn("队友南吃掉对手西一子（我方占优", data["本步结果"])
        self.assertNotIn("你的身份", data["本步结果"])
        self.assertNotIn("刚刚", data)
        self.assertEqual(parent["quip"], "看到了吗")
        self.assertNotIn("排长", str(data))

    def test_textless_responses_do_not_trigger_another_paid_reply(self):
        for fields in (
            {"expression": "wink"},
            {"speech": "", "expression": "neutral"},
            {"speech": "我的军长在这里", "expression": "neutral"},
            {},
        ):
            with self.subTest(fields=fields):
                self.chat.reset_mock()
                self.chat.return_value = reply(**fields)
                st = scenario({})
                chat.append(st, {"seat": "B", "to": "C", "quip": "你又躲啦"})
                st, _ = g.step(st, {"A": (0, 6)})
                scene, _ = social.perform(st, LINEUP)
                self.assertEqual(
                    bool(scene["lines"]), fields.get("expression") == "wink"
                )
                self.assertEqual(scene["updates"]["C"]["answered"], "t1")
                memory.attach_scene(st, st["log"][0], LINEUP, scene)
                st, _ = g.step(st, {"B": (30, 36)})
                self.assertIsNone(social.context(st, "C", LINEUP, [], g.NAMES)[1])
                self.assertFalse(social.perform(st, LINEUP)[1])
                self.chat.assert_called_once()

    def test_failed_request_does_not_consume_mention(self):
        st = scenario({})
        chat.append(st, {"seat": "B", "to": "C", "quip": "你又躲啦"})
        st, _ = g.step(st, {"A": (0, 6)})
        self.chat.side_effect = TimeoutError()
        scene, _ = social.perform(st, LINEUP)
        memory.attach_scene(st, st["log"][0], LINEUP, scene)
        st, _ = g.step(st, {"B": (30, 36)})
        self.assertEqual(social.context(st, "C", LINEUP, [], g.NAMES)[1]["id"], "t1")
        self.chat.assert_called_once()

    def test_two_recent_lines_cool_ordinary_combat_but_not_flags_or_mentions(self):
        for pieces, move, expected in (
            ({1: "B排长"}, (0, 1), []),
            ({51: "A连长"}, (51, 56), ["A", "B"]),
            ({0: "A司令", 1: "B司令"}, (0, 1), ["A", "B"]),
        ):
            st = scenario(pieces)
            st["turn"] = 4
            st["_journal"] = [[1, "C", 60, 61, "", "行军", "来了", None]]
            chat.append(st, {"seat": "A", "quip": "别急"})
            after, _ = g.step(st, {"A": move})
            self.assertEqual(social.candidates(after, LINEUP)[0], expected)
            if not expected:
                chat.append(st, {"seat": "B", "to": "C", "quip": "看啥呢"})
                after, _ = g.step(st, {"A": move})
                self.assertEqual(social.candidates(after, LINEUP)[0], ["C"])

    def test_real_retort_keeps_words_and_face_together(self):
        st = scenario({0: "B排长", 1: "A师长"})
        st["active"] = "B"
        st, _ = g.step(st, {"B": (0, 1)})
        chat.append(st, {"seat": "A", "quip": "笑死了GPT你这是送人头啊"})
        self.chat.return_value = reply(speech="得意啥，先别急", expression="fierce")
        question = st["_talk"][-1]
        line, _ = chat._answer(st, LINEUP, "B", question)
        self.assertEqual((line["quip"], line["expression"]), ("得意啥，先别急", "fierce"))
        self.assertEqual((line["to"], line["quote"]), ("A", question["id"]))
        self.chat.return_value = reply(speech="", expression="fierce")
        silent, _ = chat._answer(st, LINEUP, "B", question)
        self.assertEqual((silent["quip"], silent["expression"]), ("", "fierce"))

    def test_style_is_not_an_output_filter(self):
        st = g.create(0)
        for text, previous in (
            ("别太得意", "你心虚啦"),
            ("这波我认了", "这波你认了"),
            ("先记你一笔", "该我得意了"),
            ("收到", "快过来"),
            ("我先挪个位置", "你要干嘛"),
            ("这回是真扯平了", "刚才还跟它扯平了"),
        ):
            with self.subTest(text=text):
                self.assertEqual(
                    social.public_speech({"speech": text}, str, st, "A", (), [previous]), text
                )

    def test_public_reaction_keeps_text_with_expression(self):
        st, _ = g.step(scenario({1: "B排长"}), {"A": (0, 1)})
        self.chat.return_value = reply(speech="先记你一笔。", expression="wink")
        scene, _ = social.perform(st, {**LINEUP, "B": "玩家"})
        self.assertEqual(
            scene["lines"], [{"seat": "A", "turn": 1, "expression": "wink", "quip": "先记你一笔"}]
        )

    def test_chat_has_its_own_low_limits(self):
        self.chat.return_value = reply(speech="", expression="neutral")
        for mode in ("auto", "off", "on"):
            opts = {"mode": mode, "effort": "high", "budget": 2048}
            with patch.object(connections, "settings", return_value=opts):
                for model in LINEUP.values():
                    for direct in (False, True):
                        _, row = social.request(model, {}, {}, direct=direct)
                        self.assertFalse(row["failed"])
                        cap, sent = self.chat.call_args.args[4:6]
                        self.assertEqual(cap, 128 if direct else 384)
                        self.assertEqual((sent["mode"], sent["effort"]), ("off", "low"))

    def test_match_charges_real_speakers_and_replays_without_calls(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            m = JunqiManager()
        self.addCleanup(m.db.close)
        mid = m.create(0, LINEUP)
        st = scenario({51: "A师长", 56: "B排长", 58: "B旗"})
        m.status["running"] = True
        p = Position(memory.project(st, "A", LINEUP["A"]))
        n = [x[:2] for x in p.menu().values()].index((51, 56)) + 1
        self.chat.side_effect = [
            reply(move=n, mind=["记 私下换线"]),
            reply(
                speech="居然猜错了？", to="Gemini", expression="blank", mood="不敢信"
            ),
        ]
        actions, decisions = m._collect_turn(mid, st, {"models": LINEUP})
        self.assertEqual(self.chat.call_count, 2)
        move, attacker = self.chat.call_args_list
        self.assertNotIn("speech", str(move.kwargs["messages"]))
        self.assertIn("进攻子永锁假本部", str(attacker.kwargs["messages"]))
        self.assertNotIn("排长", str(attacker.kwargs["messages"]))
        nxt, events = m.simulate(st, actions)
        self.assertNotIn("replies", events[0])
        self.assertEqual(table.at_turn(nxt), [[1, "对手南", "我西", "居然猜错了？"]])
        with m.db:
            m._record_call(mid, 1, "A", decisions["A"])
            m.db.execute(
                "INSERT INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                (mid, 1, json.dumps(nxt), json.dumps(events)),
            )
            m.db.execute("UPDATE matches SET latest=1 WHERE id=?", (mid,))
        calls = m.calls(mid)
        self.assertEqual(
            [(r["seat"], r.get("purpose")) for r in calls],
            [("A", None), ("A", "reaction")],
        )
        self.assertEqual(sum(r["input_tokens"] for r in calls), 246)
        frame = m.frame(mid, 1)
        self.assertEqual(len(frame["chat"]), 1)
        self.assertEqual(m.frame(mid, 0)["chat"], [])
        self.assertEqual(self.chat.call_count, 2)
        for text in ("不应预演", "私下换线", "不敢信", "好骗"):
            self.assertNotIn(text, str([frame, room.view(nxt, "C")]))
        self.assertNotIn("好骗", str(memory.project(nxt, "B", LINEUP["B"])))
        self.assertFalse(social.remember(nxt, "B", {**LINEUP, "B": "other|model"}))
        self.assertNotIn("_books", st)

    def test_same_attacker_does_not_inherit_an_earlier_win_or_other_players_victims(
        self,
    ):
        # Match 11, the 38th move was made by a different piece.
        history = [
            [38, "C", 66, 60, "D", "攻克"],
            [54, "C", 79, 120, "", "行军"],
            [58, "C", 120, 30, "B", "攻克"],
            [59, "D", 19, 20, "", "行军"],
            [62, "C", 30, 31, "D", "攻克"],
            [66, "C", 31, 33, "D", "攻克"],
        ]
        self.assertEqual(social.streak(history[:-1]), ["B", "D"])
        self.assertEqual(social.streak(history), ["B", "D", "D"])
        self.assertEqual(social.streak([*history, [70, "C", 33, 35, "B", "失利"]]), [])

    def test_revenge_on_a_moving_defender_keeps_both_viewpoints_straight(self):
        st = scenario({0: "A旅长", 34: "B排长"})
        st["_journal"] = [[1, "A", 2, 31, "B", "失利"], [2, "B", 31, 34, "", "行军"]]
        st["turn"] = 2
        st, _ = g.step(st, {"A": [0, 34]})
        for s, report in (("A", "你吃掉对手西一子"), ("B", "对手南吃掉你一子")):
            data, _, _ = social.context(st, s, LINEUP, [], g.NAMES)
            self.assertIn("这颗被反吃", data["旧账"])
            self.assertIn(report, data["本步结果"])
        self.assertIsNone(social.previous_capture(st["_journal"], "B", 34, "A"))

    def test_expired_impression_and_uninvolved_seat_do_not_direct_the_reply(self):
        st = scenario({34: "B排长"})
        st["_books"] = {
            "A": {
                "owner": LINEUP["A"],
                "social": {
                    "people": {
                        "B": {"model": LINEUP["B"], "note": "老爱换子", "turn": 3}
                    }
                },
            }
        }
        st["turn"] = 30
        st, _ = g.step(st, {"A": [0, 34]})
        self.chat.side_effect = [
            reply(speech="总算赢了", to="D"),
            reply(expression="sweat"),
        ]
        scene, _ = social.perform(st, LINEUP)
        self.assertNotIn("to", scene["lines"][0])
        self.assertNotIn(
            "老爱换子", self.chat.call_args_list[0].kwargs["messages"][1]["content"]
        )

    def test_failed_interception_and_a_gate_are_not_a_missed_flag(self):
        st = scenario({20: "B师长", 15: "A营长"})
        st, _ = g.step(st, {"A": [15, 20]})
        st, _ = g.step(st, {"B": [20, 21]})
        self.assertEqual(st["log"][0]["hq"], "gate")
        self.chat.side_effect = [
            reply(expression="smug"),
            connections.PlatformError("stream_error", "no available model"),
            reply(expression="sweat"),
        ]
        with patch("time.sleep") as pause:
            scene, costs = social.perform(st, LINEUP)
        pause.assert_called_once_with(1)
        self.assertEqual([s for s, _ in costs], ["B", "A", "A"])
        data = self.chat.call_args_list[0].kwargs["messages"][1]["content"]
        self.assertIn("没拦住", data)
        self.assertIn("不知道这处是真是假", data)
        self.assertEqual(scene["lines"][-1]["expression"], "sweat")
        st["_journal"].insert(0, [0, "B", 21, 26, "A", "失利"])
        self.assertNotEqual(g.hq_alarm(st, 21), "gate")

    def test_expired_reaction_costs_nothing_and_cannot_outlive_caller(self):
        st = scenario({51: "A连长"})
        nxt, _ = g.step(st, {"A": [51, 56]})
        token = connections.request_deadline.set(0)
        try:
            self.assertEqual(social.perform(nxt, LINEUP)[1], [])
            self.assertEqual(connections.request_deadline.get(), 0)
        finally:
            connections.request_deadline.reset(token)
        self.chat.assert_not_called()

    def test_own_words_do_not_prime_the_next_topic(self):
        st = scenario({20: "B排长", 22: "A旅长"})
        st["active"] = "B"
        st, _ = g.step(st, {"B": [20, 21]})
        memory.settle(st, "B", None, {"quip": "差点就吃了", "to": "A"})
        st["active"] = "A"
        st, _ = g.step(st, {"A": [22, 21]})
        data, _, _ = social.context(st, "A", LINEUP, [], g.NAMES)
        self.assertIn("亲手", data["转折"])
        self.assertIn("差点就吃了", str(data))
        theirs, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertEqual(theirs.pop(recall.TRANSCRIPT), [[1, "你", "对手南", "差点就吃了"]])
        self.assertNotIn("差点就吃了", str(theirs))

    def test_gate_rescue_hears_the_ally_and_not_a_premade_line(self):
        st = scenario({20: "B排长", 22: "C旅长"})
        st["active"] = "B"
        st, _ = g.step(st, {"B": [20, 21]})
        self.assertEqual(st["log"][0]["hq"], "gate")
        st, _ = g.step(st, {"C": [22, 21]})
        self.assertEqual(social.rescue(st["log"]), "A")
        self.chat.side_effect = [
            reply(speech="赶上没？", to="豆包"),
            reply(expression="sweat"),
        ]
        scene, costs = social.perform(st, LINEUP)
        self.assertEqual([s for s, _ in costs], ["C", "A"])
        heard = self.chat.call_args.kwargs["messages"][1]["content"]
        self.assertIn("赶上没", heard)
        self.assertIn("清掉", heard)
        self.assertNotIn("旅长", heard)
        self.assertEqual(scene["lines"][1]["expression"], "sweat")

    def test_unavailable_channel_retry_is_bounded_and_does_not_echo_error_text(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            m = JunqiManager()
        self.addCleanup(m.db.close)
        m.create(0, LINEUP)
        m.status["running"] = True
        self.chat.side_effect = [
            connections.PlatformError("stream_error", "no available model SECRET"),
            reply(move=1),
        ]
        with patch("time.sleep") as pause:
            row = m.decide_turn(g.create(0), {"models": LINEUP})["A"]
        pause.assert_called_once_with(2)
        self.assertEqual(self.chat.call_count, 2)
        self.assertFalse(row["failed"])
        self.assertNotIn("SECRET", str(m.calls(m.active_id())))

    def test_no_preplay_on_quiet_move_or_stale_work(self):
        st = scenario({0: "A连长"})
        nxt, _ = g.step(st, {"A": [0, 6]})
        self.assertFalse(social.perform(nxt, LINEUP)[1])
        st = scenario({51: "A连长"})
        nxt, _ = g.step(st, {"A": [51, 56]})
        self.assertFalse(social.perform(nxt, LINEUP, lambda: False)[1])
        self.chat.assert_not_called()
        self.chat.side_effect = [reply(expression="sweat", speech=""), TimeoutError()]
        scene, costs = social.perform(nxt, LINEUP)
        self.assertEqual([s for s, _ in costs], ["A", "B"])
        self.assertTrue(costs[1][1]["failed"])
        self.assertEqual(
            scene["lines"], [{"seat": "A", "turn": 1, "expression": "sweat"}]
        )
        self.assertEqual(nxt["log"][0]["outcome"], "夺旗")

    def test_available_help_is_a_choice_and_the_selected_line_survives_settlement(self):
        st = scenario({114: "A工兵", 113: "D地雷", 112: "B旅长", 116: "D排长", 118: "D旗"})
        st["players"]["D"]["revealed"] = True
        st.update(phase="play")
        st, _ = g.step(st, {"A": (114, 113)})
        chat.append(st, {"seat": "D", "to": "B", "quip": "快来帮我"})
        moves = [m[:2] for m in ai.menu_for(memory.project(st, "B", LINEUP["B"])).values()]
        for move, text in [((112, 113), "我来碰一下"), ((30, 31), "我先顾这边")]:
            with self.subTest(move=move):
                self.chat.reset_mock()
                self.chat.return_value = reply(
                    move=moves.index(move) + 1, reason="私下想法", say={"to": "东", "text": text}
                )
                answer, _ = room.bot(st, ("B", "move", {}), LINEUP)
                self.chat.assert_called_once()
                data = json.loads(self.chat.call_args.kwargs["messages"][1]["content"])
                self.assertEqual(data["时间线"][-1]["发言"], [
                    {"谁": "队友东", "对谁": "我西", "原话": "快来帮我"}
                ])
                self.assertEqual(tuple(answer["move"]), move)
                self.assertNotIn(text, str(st))
                nxt = room.resolve(st, {"B": answer})
                self.assertEqual(nxt["board"][113].startswith("B"), move == (112, 113))
                lines = table.timeline(nxt)
                self.assertEqual([m["quip"] for m in lines], ["快来帮我", text])
                self.assertEqual(lines[-1]["to"], "D")
                self.assertNotIn("私下想法", str(nxt))

    def test_next_player_gets_the_loss_in_its_decision_without_a_second_voice(self):
        st = scenario({0: "A司令", 34: "B师长"})
        st["phase"] = "play"
        answers = {"A": [0, 34]}
        models = {"B": LINEUP["B"]}
        performance, costs = room.reactions(st, answers, models, lambda: True)
        self.assertFalse(costs)
        self.chat.assert_not_called()
        after = room.resolve(st, answers, performance=performance)
        self.chat.return_value = reply(move=1, reason="我换条路试试",
                                       say={"to": "南", "text": "这一口真疼"})
        answer, _ = room.bot(after, ("B", "move", {}), models)
        self.chat.assert_called_once()
        payload = json.loads(self.chat.call_args.kwargs["messages"][1]["content"])
        self.assertEqual(payload["时间线"][-1]["我损"], "师长")
        self.assertNotIn("report", after["log"][0])
        nxt = room.resolve(after, {"B": answer})
        self.assertEqual(room.view(nxt, "A")["chat"][0]["quip"], "这一口真疼")
        self.assertNotIn("我换条路", str(room.view(nxt, "A")))

    def test_broadcasts_prioritize_names_and_respect_explicit_target_and_availability(self):
        st = g.create(0)
        models = dict(LINEUP, A="玩家", C="flyingrtx|workbuddy_4080:glm-5.3-flash")

        def hear(text, target=None, eligible="BCD"):
            line = {"seat": "A", "quip": text, "to": target}
            return social.listeners(st, models, line, eligible)

        self.assertEqual(hear("你们一起上"), ["B", "D"])
        self.assertEqual(hear("谁能阻我？我要打败gpt"), ["D"])
        self.assertEqual(hear("智谱你说说"), ["C"])
        self.assertEqual(hear("队友快来救我"), ["C"])
        self.assertEqual(hear("我想打败GPT", "C"), ["C"])
        self.assertEqual(hear("GPT说话呀", eligible="BC"), [])
        st["players"]["D"]["alive"] = False
        self.assertEqual(hear("你们一起上"), ["B", "C"])
        self.assertEqual(hear("给我等着", "D"), [])
        models["B"] = "local"
        self.assertEqual(hear("你们一起上"), ["C"])

    def test_broadcast_reaches_one_listener_now_and_the_other_at_their_turn(self):
        st = scenario({})
        st["phase"] = "play"
        task = room.pending(st, {})["A"]
        answers = {"A": room.human(st, task, "0-6", "你们一起上啊")}
        self.chat.side_effect = [reply(speech="口气挺大"), reply(speech="我来会会你")]
        performance, costs = room.reactions(
            st, answers, {s: LINEUP[s] for s in "BCD"}, lambda: True
        )
        self.assertEqual([s for s, _ in costs], ["D"])
        first = json.loads(self.chat.call_args.kwargs["messages"][1]["content"])
        self.assertEqual(first["对方刚说"], "你们一起上啊")
        self.assertEqual([r[3] for r in first[recall.TRANSCRIPT]], ["你们一起上啊"])
        after = room.resolve(st, answers, performance=performance)
        self.assertEqual(table.at_turn(after), [[1, "对手南", "全桌", "你们一起上啊"]])
        self.assertEqual([r.get("to") for r in room.view(after, "A")["chat"]], [None, "A"])

    def test_human_question_picks_the_named_player_on_a_quiet_move(self):
        st = scenario({})
        st["phase"] = "play"
        task = room.pending(st, {})["A"]
        with self.assertRaises(ValueError):
            room.human(st, task, "0-6", "@A 等一下")
        with self.assertRaises(ValueError):
            room.human(st, task, "0-6", "@C 旗在左边")
        answers = {"A": room.human(st, task, "0-6", "@C 能过来吗？")}
        self.chat.return_value = reply(speech="等我一下", to="A", expression="sweat")
        performance, costs = room.reactions(
            st, answers, {s: LINEUP[s] for s in "BCD"}, lambda: True
        )
        self.assertEqual([s for s, _ in costs], ["C"])
        self.assertIn("能过来吗", self.chat.call_args.kwargs["messages"][1]["content"])
        after = room.resolve(st, answers, performance=performance)
        self.assertEqual(
            [(l["seat"], l["to"]) for l in room.view(after, "D")["chat"]],
            [("A", "C"), ("C", "A")],
        )
        self.assertEqual(after["log"][0]["replies"][0]["reply_to"], 1)
