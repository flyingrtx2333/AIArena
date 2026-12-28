import json
import unittest
from unittest.mock import patch

from games.mafia import ai, engine, exchange, room


class ExchangeTest(unittest.TestCase):
    def setUp(self):
        self.state = engine.new_state(4041, free_interruption=True)
        self.state["phase"] = "day_speech"

    def day(self, *lines, **options):
        speeches = [dict(seat=s, speech=text, suspect=target)
                    for s, (text, target) in zip(self.state["seats"], lines)]
        for s in self.state["seats"][len(speeches):]:
            speeches.append(dict(seat=s, speech="过。"))
        return engine.step_day_speech(dict(self.state, **options), speeches, allow_reply=True)[0]

    def test_response_priority_and_only_one_extra_slot(self):
        state = self.day(("我是预言家。", ""), ("过。", ""), ("我才是预言家。", ""),
                         ("昨晚验了B，查杀。", "B"), ("我投A。", "A"), ("我也怀疑A。", "A"))
        self.assertEqual(state["duel"], dict(seat="B", source="D", reason="查杀"))
        state = json.loads(json.dumps(state))
        self.assertEqual(ai.speech_order(state), ["B"])
        self.assertIn("正面回D", ai._build_user_prompt(state, "B", "day_speech", {}))
        live = []
        speeches, records = ai.decide_day_speech(state, {}, on_speech=live.append, allow_reply=True)
        self.assertEqual(len(records), 1)
        result, events = engine.step_day_speech(state, speeches, allow_reply=True)
        self.assertEqual(result["phase"], "day_vote")
        self.assertNotIn("duel", result)
        self.assertIsNone(exchange.challenge(result))
        for row in [events[0], result["last_speeches"][0], result["log"][-1], live[0]]:
            self.assertEqual((row["reply_to"], row["challenge"], row["mood"]), ("D", "查杀", "急切反驳"))
        vote = ai._build_user_prompt(result, "F", "day_vote", {})
        self.assertIn(live[0]["text"], vote)
        self.assertIn("昨晚验了B", vote)

    def test_public_claims_only_and_no_extra_turn_in_pk_or_campaign(self):
        self.assertEqual(self.day(("我是猎人。", ""), ("我才是猎人。", ""))["duel"]["reason"], "对跳")
        self.assertEqual(self.day(("过。", ""), ("A，你投谁？", ""))["duel"]["reason"], "点名追问")
        self.assertEqual(self.day(("过。", ""), ("投A。", "A"), ("我也投A。", "A"))["duel"]["reason"], "多人质疑")
        self.assertEqual(self.day(("过。", ""), ("A，你站哪边？", "A"), ("A，你呢？", "A"))["phase"], "day_vote")
        for text in ["A查杀？", "他刚说“我验了A，查杀。”", "如果A查杀，今天怎么投？", "A查杀B。", "我不信A查杀。"]:
            self.assertEqual(self.day(("过。", ""), (text, "A"))["phase"], "day_vote", text)
        for opts in [dict(pk=["A", "B"]), dict(election=["A", "B"])]:
            self.assertEqual(self.day(("过。", ""), ("A查杀。", "A"), **opts)["phase"], "day_vote")
        self.assertEqual(self.day(("B查杀。", "B"), ("过。", ""))["phase"], "day_vote")

    def test_human_room_pauses_for_response_and_keeps_last_speaker_ballot_private(self):
        state = self.state
        for s in self.state["seats"]:
            self.assertNotIn("duel", state)
            state = room.resolve(state, {s: {"speech": "A查杀。" if s == "F" else "先过。"}})
        task, = room.pending(state, {}).values()
        self.assertEqual(task[0], "A")
        self.assertIn("回应F号", room.prompt(state, task)["title"])
        self.assertEqual(room.view(state, "C")["label"], "当面对质")
        answer = room.human(state, task, "", "F，你再说一遍。")
        self.assertEqual(room.resolve(state, {"A": answer})["phase"], "day_vote")
        with patch("aiarena.models.connections.token_for", return_value=""), patch(
            "aiarena.models.connections.chat", return_value=('{"speech":"我不信F。","suspect":"F","vote":{"target":"F"}}', {})
        ) as chat:
            _, records = ai.decide_day_speech(state, {"models":{"A":"openai|test"}}, allow_reply=True)
        chat.assert_called_once()
        self.assertEqual(records[0]["sealed_vote"]["target"], "F")
        self.assertNotIn("vote", json.loads(records[0]["response"]))

    def test_plan_is_captain_only_private_and_expires(self):
        self.state["phase"] = "night"
        extra = {"proposal": dict(target="D", note="试一下")}
        parsed = dict(target="D", plan="C跳")
        task = ("C", "night", extra)
        self.assertEqual(room.human(self.state, task, "D", "我悍跳，试试")["plan"], "C跳")
        self.assertNotIn("plan", ai._validate(self.state, "B", "night", parsed))
        for invalid in ["D跳", "Z藏", "C跳B藏", {}, None]:
            self.assertNotIn("plan", ai._validate(self.state, "C", "night", dict(parsed, plan=invalid), extra))
        action = ai._validate(self.state, "C", "night", parsed, extra)
        state = room.resolve(self.state, {"B": extra["proposal"], "C": action,
                                         "A": {"action": "save", "target": "D"}})
        self.assertTrue(ai.choose_heuristic(state, "C", "signup")["run"])
        self.assertFalse(ai.choose_heuristic(state, "B", "signup")["run"])
        self.assertIn("C悍跳", ai._build_user_prompt(state, "B", "day_speech", {}))
        self.assertIn("C号悍跳", str(room.view(state, "B")))
        self.assertNotIn("悍跳", str(room.view(state, "E")))
        self.assertNotIn("密策", ai._build_user_prompt(state, "E", "day_speech", {}))
        self.assertFalse(exchange.wolf_plan(dict(state, day=2), "B"))
        state["players"]["C"]["alive"] = False
        self.assertFalse(exchange.wolf_plan(state, "B"))

    def test_emotion_follows_public_actions_not_a_hidden_team(self):
        state = self.day(("我保B。", ""), ("过。", ""))
        state["day"] = 2
        self.assertFalse(exchange.delivery(state, "A"))
        state["log"].append(dict(type="vote", seat="B", target="A", day=1, secret=True))
        self.assertFalse(exchange.delivery(state, "A"))
        state["log"][-1]["secret"] = False
        self.assertIn("委屈", exchange.delivery(state, "A"))
