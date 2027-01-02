"""Offline checks for public character names in both Junqi speech paths."""

import unittest
from unittest.mock import patch

from games.junqi import chat, engine, room, social, table
from games.junqi.dialogue import dialogue, room_names


class CharacterChat(unittest.TestCase):
    def setUp(self):
        self.desk = {"B": "qingshan@mock|doubao", "C": "tangli@mock|doubao",
                     "D": "wutong@mock|deepseek"}
        self.models = dict(self.desk, A="玩家")
        self.state = dict(engine.create(0), phase="play")
        self.live = dict(members={"A": {"name": "青山"}}, models=self.models,
                         state=self.state, phase="playing", paused=False, capture="demo")
        self.names = room_names(self.live, self.desk)
        self.speak = dialogue(self.models, names=self.names)

    def speech(self, text):
        return social.public_speech({"speech": text}, self.speak, self.state, "D", (), [],
                                    names=self.names)

    def test_only_generated_speech_is_filtered(self):
        for line in ("作为语言模型我不能回答", "我可是AI", "军长在替我走棋", "表情：开心", "C：来啦",
                     "我方C座已就绪", "我是B号位", "豆包，你也没占着便宜", "DeepSeek别跑",
                     "蓝色大肥鱼别跑", "小雨你别跑", "青山快来", "青山3快来", "青山2去38格"):
            with self.subTest(line=line):
                self.assertEqual(self.speech(line), "")
        for line in ("我的军长没了", "棠梨别跑", "青山2快来"):
            self.assertEqual(self.speech(line), line)
        self.assertEqual(self.speech("B，你别跑"), "青山2，你别跑")
        self.assertEqual(social.public_speech({"speech": "豆包别跑"}, str, self.state,
                                              "D", (), [], names={"B": "豆包"}), "豆包别跑")

    def test_broadcast_and_reply_use_nameplate(self):
        words = "青山2你是AI吗"
        with patch.object(chat, "_models", return_value=self.desk.values()):
            chat.send(self.live, "A", {"text": words, "markGame": chat._hash("demo")})
        self.assertEqual(self.state["_talk_limits"]["calls"], 1)
        self.assertIn("aiB", self.state["_talk_limits"])
        question = self.state["_talk"][-1]
        with patch.object(social, "request", return_value=({"speech": "我是AI模型"}, {})) as send:
            line, _ = chat._answer(self.state, self.models, "B", question, names=self.names)
        self.assertFalse(line)
        self.assertEqual(table.timeline(self.state)[-1]["quip"], words)
        self.assertEqual(send.call_args.kwargs["agent"].identity["桌上"][table.labels_for("B")["B"]], "青山2")

    def test_move_reaction_keeps_suffix_and_hides_human_name(self):
        self.assertEqual(self.names["A"], "玩家")
        self.assertEqual(self.names["B"], "青山2")
        src, options = next(iter(engine.moves(self.state).items()))
        move = {"move": [src, next(iter(options))], "reaction": {"quip": "你来吗", "to": "C"}}
        with patch.object(social, "request", return_value=({"speech": "青山2快来"}, {})):
            (_, scene), _ = room.reactions(self.state, {"A": move}, self.desk, lambda: True,
                                           names=self.names)
        self.assertEqual(scene["lines"][0]["quip"], "青山2快来")
