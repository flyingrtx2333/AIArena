"""Accepted private notes never travel with a public action, including after settlement."""

import json
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.mafia_fixtures import discussion, request, validate
from checks.test_mafia_dark import seats, table
from games.mafia import ai, player, room
from games.mafia import engine as e


class MemoryTest(unittest.TestCase):
    def test_memo_is_one_overwrite_not_a_log_of_patches(self):
        st = table()
        seat = "A"
        for move, expected in [
            ({"memo": "记甲"}, "记甲"),
            ({"speech": "过"}, "记甲"),
            ({"memo": "改主意"}, "改主意"),
            ({"memo": ""}, ""),
        ]:
            player.remember(st, seat, move, "day_speech")
            self.assertEqual(e.agent_view(st, seat)["memo"], expected)
            self.assertNotIn("记甲", request(st, "B"))
        self.assertFalse(st["_agency"]["history"])

    def test_wolves_share_the_chat_never_the_thought_or_memo(self):
        st = table()
        wolf, ally = seats(st, "wolf")
        human = seats(st, "villager")[0]
        move = validate(st, wolf, "whisper", {"speech": "先刀谁？", "thought": "狼的私密判断", "memo": "狼的备忘"})
        room.resolve(st, {wolf: move, ally: {"speech": ""}})
        self.assertIn("第1夜密议第1轮 · 你：先刀谁？", request(st, wolf, "night"))
        self.assertIn(st["_cast"]["names"][wolf] + "：先刀谁？", request(st, ally, "night"))
        self.assertNotIn("先刀谁？", request(st, human))
        self.assertIn("狼的备忘", request(st, wolf, "night"))
        ballot = validate(st, wolf, "night", {"target": "pass", "thought": "空刀私密判断"})
        st = room.resolve(st, {wolf: ballot, ally: {"target": "pass"}})
        self.assertNotRegex(str(st["wolf_history"]) + str(st["log"]), "私密判断|备忘")
        st.update(phase="done", result="已结束", win_reason="测试")
        for seat in st["seats"]:
            text = discussion(st, seat, [{"seat": human, "text": "你当时怎么看？"}])
            for value in ("狼的备忘", "狼的私密判断", "空刀私密判断"):
                self.assertEqual(value in text, seat == wolf)
                self.assertNotIn(value, str(room.view(st, seat)))
                self.assertEqual(value in str(e.agent_view(st, seat, phase="debrief")), seat == wolf)

    def test_hunter_vote_is_known_only_to_shooter_before_last_shot(self):
        st = table()
        hunter = seats(st, "hunter")[0]
        target = seats(st, "villager")[0]
        st["phase"] = "day_vote"
        ballot = {s: {"target": hunter} for s in e.voters(st)}
        ballot[hunter] = {"target": "abstain", "memo": "射手备忘"}
        ballot[target]["memo"] = "其他人的备忘"
        shot = room.pending(st, ballot)["shot"]
        view = shot[2]["view"]
        text = request(view, hunter, "hunter_shot")
        self.assertIn("射手备忘", text)
        self.assertNotIn("其他人的备忘", text)
        ballot["shot"] = validate(view, hunter, "hunter_shot", {"target": target, "thought": "开枪私密注记"})
        st = room.resolve(st, ballot)
        self.assertNotIn("开枪私密注记", str(st["log"]))
        self.assertEqual(st["_agency"]["history"][hunter][-1]["note"], "开枪私密注记")

    def test_raw_reasoning_and_private_fields_never_enter_stream_or_call_record(self):
        st = table()
        st.update(phase="day_speech", remaining_speakers=["A", "B"])
        data = {"memo": "私人备忘", "thought": "私密" * 80, "speech": "看我这一票。"}
        with (
            patch.object(connections, "token_for", return_value=""),
            patch.object(connections, "chat", return_value=(json.dumps(data), {"_thought": "原生推理"})) as chat,
        ):
            move, row = ai._call_model(st, "A", "openai|fixture", "day_speech", {})
        self.assertIsNone(chat.call_args.kwargs["publish"])
        self.assertNotRegex(str(row), "私密|私人备忘|原生推理")
        self.assertEqual(st["_agency"]["memos"], {})
        room.resolve(st, {"A": move})
        self.assertEqual(len(st["_agency"]["history"]["A"][0]["note"]), 120)
        self.assertIn("看我这一票。", request(st, "B", "day_speech"))
        self.assertNotRegex(str(e.agent_view(st, "B")) + str(room.view(st, "B")), "私密|私人备忘|原生推理")

    def test_debrief_must_answer_after_settlement(self):
        st = table()
        self.assertIsNone(validate(st, "A", "debrief", {"speech": "不该看到我"}))
        st.update(phase="done", result="已结束")
        for bad in (
            {},
            {"speech": ""},
            {"speech": "字" * 301},
            {"speech": "我说", "memo": "重写"},
            {"pass": True},
        ):
            self.assertIsNone(validate(st, "A", "debrief", bad))
        self.assertEqual(validate(st, "A", "debrief", {"speech": "我投错了"}), {"speech": "我投错了"})
