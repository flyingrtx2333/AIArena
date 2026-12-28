"""Seat-scoped recall against the decision input, not a spectator's finished replay."""

import copy
import json
import random
import unittest
from unittest.mock import patch

from games.mafia import ai, engine, room
from games.mafia.memory import TableMemory, assertions


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.state = engine.new_state(4041)
        self.state.update(day=4, phase="day_speech")

    def say(self, day, seat, text, target="", **extra):
        self.state["log"].append(dict(day=day, seat=seat, text=text, target=target, type="speech",
                                      turn=day*3, **extra))

    def vote(self, day, seat, target, runoff=False, kind="vote"):
        self.state["log"].append(dict(day=day, seat=seat, target=target, text="", type=kind,
                                      turn=day*3 + 1 + runoff))

    def prompt(self, seat, phase="day_speech"):
        return ai._build_user_prompt(self.state, seat, phase, {})

    def test_day_four_remembers_exact_old_support_under_pressure(self):
        self.say(1, "C", "我保E。")
        self.say(2, "D", "这事过了吧。")
        self.say(4, "C", "今天先听E解释。", "E")
        before = copy.deepcopy(self.state)
        prompt = self.prompt("E")
        self.assertIn("C1日说「我保E」，4日点了E", prompt)
        self.assertNotIn("投了E", prompt)
        self.assertEqual(prompt.count("我保E"), 1)
        self.assertEqual(self.state, before)
        restored = json.loads(json.dumps(self.state))
        self.assertEqual(prompt, ai._build_user_prompt(restored, "E", "day_speech", {}))
        response = ai._table_talk(restored, "E", "C", random.Random(2))
        self.assertEqual(response["suspect"], "C")
        self.assertIn("我保E", response["speech"])

    def test_untagged_friend_room_question_restores_my_own_words(self):
        self.say(1, "E", "我就想看谁第一个着急。")
        self.say(2, "E", "第二天的另一段话。")
        self.say(4, "D", "E，第一天你怎么说的？")
        self.assertIn("谁第一个着急", self.prompt("E"))
        self.assertNotIn("谁第一个着急", self.prompt("F"))
        with patch("aiarena.models.connections.token_for", return_value=""), patch(
            "aiarena.models.connections.chat", return_value=('{"speech":"我记得。","suspect":""}', {})
        ) as call:
            move, _ = room.bot(self.state, ("E", "day_speech", {}), {"E": "openai|test"})
        call.assert_called_once()
        self.assertEqual(move["speech"], "我记得。")
        self.assertIn("谁第一个着急", call.call_args.kwargs["messages"][1]["content"])

    def test_changed_role_is_a_pair_of_public_claims_not_a_role_reveal(self):
        self.say(1, "C", "我是平民。")
        self.say(2, "C", "我是村民。")
        self.assertFalse(TableMemory(self.state).events)
        self.say(4, "C", "我才是猎人。")
        self.assertIn("C1日说「我是平民」，4日说「我才是猎人」", self.prompt("F"))
        self.assertNotIn("C狼人", self.prompt("F"))
        for line in ("我不是猎人", "“我保A。我是女巫。你呢？”", "要是你认我，我保E", "我投F？", "B说他是民"):
            self.assertEqual(list(assertions(line)), [])
        self.assertEqual(list(assertions("我保十二号。")), [("support", "L", "我保十二号")])

    def test_pledges_are_compared_with_first_exile_ballot_only(self):
        self.say(1, "B", "我投D。", "F", campaign=True)
        self.vote(1, "B", "A", kind="election_vote")
        self.say(1, "B", "我今天就投F。", "E")
        self.vote(1, "B", "F")
        self.vote(1, "B", "E", runoff=True)
        first = TableMemory(self.state).recall("F")
        self.assertIn("复投改成E", first.brief())
        self.assertNotIn("却投", first.brief())
        self.say(2, "B", "我投F。")
        self.vote(2, "B", "D")
        self.assertIn("B2日说「我投F」，却投了D", self.prompt("F"))

    def test_repeat_votes_and_small_bloc_require_different_days(self):
        for day in (1, 3):
            for s, t in zip("ABCD", "EEFF"):
                self.vote(day, s, t)
            if day == 1:
                self.assertFalse(TableMemory(self.state).events)
        mem = TableMemory(self.state)
        self.assertIn("又投E", mem.recall("E").brief())
        self.assertTrue(any("又和B都投E" in event.brief() for event in mem.events))

    def test_discussion_is_not_a_pledge_and_is_not_repeated(self):
        self.say(1, "C", "E我听不懂。", "E")
        self.vote(1, "C", "F")
        self.say(4, "C", "A你站哪边？", "A")
        cue = TableMemory(self.state).recall("A")
        self.assertIn("点了E，首票投了F", cue.brief())
        self.assertNotIn("却投", cue.brief())
        self.assertIsNone(TableMemory(self.state).recall("D"))
        self.say(4, "A", cue.question("A"), "C")
        self.assertIsNone(TableMemory(self.state).recall("F", actor="C"))

    def test_standing_is_personal_and_updates_after_a_vote(self):
        self.say(1, "D", "我保E。")
        self.say(2, "E", "我不信B。")
        prompt = self.prompt("E")
        self.assertIn("1日D说「我保E」", prompt)
        self.assertIn("2日E说「我不信B」", prompt)
        self.assertNotIn("我保E", self.prompt("A"))
        self.vote(2, "D", "E")
        self.assertIn("D1日说「我保E」，2日投了E", self.prompt("E"))

    def test_repeated_accusation_addresses_current_speaker(self):
        self.say(1, "C", "谁再问问E？", "E")
        self.say(3, "C", "E你别溜。", "E")
        cue = TableMemory(self.state).recall("E")
        self.assertIn("又点我", cue.question("E"))
        self.assertIn("又点E", cue.question("F"))

    def test_hidden_future_and_unsealed_state_do_not_change_public_recall(self):
        expected = self.prompt("F")
        self.say(1, "B", "我投A。", "A", secret=True)
        self.say(5, "D", "我是猎人。", "F")
        self.state.update(last_votes={"A": "F"}, pending_vote={"target": "B"},
                          seer_checks=[dict(day=1, target="B", team="wolf")], witch_saved="E")
        self.state["wolf_history"] = [dict(seat="B", day=1, target="E", note="密议内容")]
        self.assertEqual(self.prompt("F"), expected)
        self.assertIn("1夜B狼", self.prompt("D"))
        self.assertIn("你救过E", self.prompt("A"))
        self.assertNotIn("密议内容", self.prompt("B"))
        self.assertIn("密议内容", self.prompt("C", "night"))
        self.state["wolf_history"].append(dict(seat="C", day=3, target="A", note="昨天密议"))
        self.assertIn("1夜E", self.prompt("B", "night"))
        self.assertNotIn("昨天密议", self.prompt("E", "night"))

    def test_clues_do_not_cross_matches_or_force_a_new_vote(self):
        self.say(1, "D", "F，我保你。")
        self.vote(2, "D", "F")
        self.assertIn("F，我保你", self.prompt("F"))
        other = engine.new_state(4041)
        other.update(day=4, phase="day_speech")
        self.assertIsNone(TableMemory(other).recall("F"))
        self.assertNotIn("我保你", ai._build_user_prompt(other, "F", "day_speech", {}))
