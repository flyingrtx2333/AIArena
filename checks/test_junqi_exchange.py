"""Speech belongs to the model that authored it and the event that actually landed."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, engine, memory, room
from games.junqi.dialogue import dialogue
from games.junqi.dialogue import spoken as render
from games.junqi.tactics import Position

MODELS = {s: "openai|gpt-6-luna" for s in "ABCD"}
SIX = {
    "A": "openrouter|bytedance-seed/seed-2.0-mini",
    "B": "gemini|models/gemini-3.5-flash-lite",
    "C": "flyingrtx|dashscope:deepseek-v4.1-flash-1214",
    "D": "openai|gpt-6-luna",
}


class Exchange(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )
        self.chat = self.enterContext(patch("aiarena.models.connections.chat"))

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
                        "tool": "play", "reason": "我先试试", "move": n,
                        "plan": "不要公开",
                    }
                ),
                {},
            )
            answer, _ = room.bot(st, ("A", "move", {}), MODELS)
            self.chat.assert_called_once()
            prompts.append(self.chat.call_args.kwargs["messages"])
            self.assertEqual(set(self.chat.call_args.kwargs), {"messages", "single_attempt"})
            self.assertNotRegex(str(prompts[-1]), "react|listen")
            self.chat.return_value = (
                json.dumps({"tool": "speak", "speech": spoken, "expression": face, "to": "玩家"}),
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

    def test_public_replay_speaker_ids_order_and_cutoff(self):
        from games.junqi.runner import JunqiManager

        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        mid = manager.create(1, MODELS)
        st = scenario({0: "A排长", 34: "B军长"})
        memory.store(st, "B", MODELS["B"], "", [("记", "秘密记事")])
        report = {
            "model": MODELS["A"],
            "seat": "A",
            "text": "试探一下",
            "quip": "你这也太大了",
            "expression": "doubt",
            "to": "B",
        }
        order = {
            "model": MODELS["A"],
            "lineup": MODELS,
            "scene": {
                "updates": {},
                "lines": [
                    {
                        "seat": "B",
                        "quip": "那可不行",
                        "expression": "wink",
                        "to": "A",
                        "reply_to": 1,
                    }
                ],
            },
        }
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
            ('{"tool":"play","move":999,"reason":"我走"}', {}),
            ('{"tool":"play","move":1,"reason":"我先稳一手"}', {}),
        ]
        decisions = manager.decide_turn(state, {"models": MODELS})
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(len(decisions["A"]["attempts"]), 1)
        self.assertTrue(decisions["A"]["attempts"][0]["failed"])
        self.assertEqual(
            self.chat.call_args_list[0].args[2], self.chat.call_args_list[1].args[2]
        )
        self.assertNotIn("quip", decisions["A"]["action"][1])
        self.chat.reset_mock()
        self.chat.side_effect = TimeoutError()
        with self.assertRaises(TurnPaused):
            manager._collect_turn(mid, state, {"models": MODELS})
        self.assertEqual(self.chat.call_count, 1)
        self.assertEqual(manager.match_info(mid)["latest"], 0)

    def test_address_uses_shared_names_and_does_not_rewrite_analysis_or_history(self):
        speak = dialogue(SIX)
        self.assertEqual(
            [speak(s) for s in "ABCD"], ["豆包", "Gemini", "蓝色大肥鱼", "GPT"]
        )
        self.assertEqual(
            render("西家别缩着，出来遛遛？", speak),
            "Gemini别缩着，出来遛遛？",
        )
        self.assertEqual(render("南边吃得挺欢啊", speak), "豆包吃得挺欢啊")
        self.assertEqual(
            render("deepseek-v4.1-flash-1214，你还来？", speak),
            "蓝色大肥鱼，你还来？",
        )
        self.assertEqual(speak("中路探探，西线吃紧"), "中路探探，西线吃紧")
        self.assertEqual(
            render("蓝色大肥鱼，东靠你本部啦", speak),
            "蓝色大肥鱼，GPT靠你本部啦",
        )
        self.assertEqual(render("这东西，谁敢碰？", speak), "这东西，谁敢碰？")
        self.assertEqual(render("西家，亏了没？", speak), "Gemini，亏了没？")
        for line in (
            "中路探探，看你能挡几时",
            "中路好热闹，大家慢慢走。",
        ):
            self.assertFalse(render(line, speak))
        self.assertEqual(render("稳步推进，别想拦我。", speak), "稳步推进，别想拦我。")
        self.assertEqual(render("完了完了，这也能吃？", speak), "完了完了，这也能吃？")
        self.assertEqual(render("你这是什么东西啊？", speak), "你这是什么东西啊？")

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

    @patch.object(connections, "game_options", lambda: {}, create=True)
    def test_decision_only_reads_configured_budget(self):
        st = engine.create(0)
        cfg = {"models": dict(MODELS, A="flyingrtx|dashscope:deepseek-v4.1-flash-1214")}
        self.chat.return_value = ('{"tool":"play","move":1,"reason":"我先稳一手"}', {})
        for mode, effort in [("auto", "low"), ("auto", "high"), ("on", "low")]:
            with patch(
                "aiarena.models.connections.settings",
                return_value={"mode": mode, "effort": effort, "budget": 8192},
            ):
                ai.decide_turn(st, cfg)
            self.assertEqual(self.chat.call_args.args[5], {"budget": 8192, "provider_default_reasoning": True})
