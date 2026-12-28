"""Only public, already-played moves can prompt or appear in table talk."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import ai, banter
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.junqi.heckles import CALLBACKS, EXCHANGES

LOCAL = dict.fromkeys(g.SEATS, "local")


def event(turn, seat, line="", target="", parent=None, **changes):
    item = {
        "turn": turn,
        "seat": seat,
        "enemy": "",
        "path": [0, 1],
        "outcome": "行军",
        "reveal": [],
        "out": {},
        **changes,
    }
    if line:
        item["report"] = {
            "quip": line,
            "to": target,
            "reply_to": parent,
            "model": "local",
            "text": "私有测试标记",
        }
    return item


class TableTalk(unittest.TestCase):
    def setUp(self):
        self.speak = dialogue(LOCAL)
        self.state = g.create(0)
        self.state.update(active="A", turn=12)

    def opportunity(self, *log, seat="A"):
        self.state.update(active=seat, log=list(log))
        return banter.conversation(g.command_view(self.state, seat), self.speak)

    def test_chain_uses_actual_quotes_and_four_distinct_players(self):
        lines = EXCHANGES["ping"][0]
        opening = event(10, "A", lines[0], "C")
        self.assertIsNone(self.opportunity(opening, seat="B"))
        answer = self.opportunity(opening, seat="C")
        self.assertEqual(answer.lines(), (lines[1],))
        second = event(11, "C", lines[1], "A", 10)
        third = self.opportunity(second, opening, seat="D")
        self.assertEqual((third.target, third.reply_to), ("C", 11))
        self.assertEqual(third.lines(), (lines[2],))
        last = event(12, "D", lines[2], "C", 11)
        punch = self.opportunity(last, second, opening, seat="B")
        self.assertEqual(punch.lines(), (lines[3],))
        self.assertNotIn("私有测试标记", punch.context)
        for line in lines[:3]:
            self.assertIn(line, punch.context)
        self.assertIsNone(self.opportunity(last, second, opening, seat="C"))
        self.assertIsNone(self.opportunity(last, second, seat="B"))
        end = event(13, "B", lines[3], "D", 12)
        self.assertIsNone(self.opportunity(end, last, second, opening))
        second["report"]["quip"] = "对家我真没掉线。"
        self.assertIsNone(self.opportunity(second, opening, seat="D"))

    def test_cloud_heckle_uses_same_move_call_and_never_fills_in_speech(self):
        self.state["log"] = [
            event(12, "C", "你敢再来吗？", "B", 11),
            event(11, "B", "敢不敢单挑？", "C"),
        ]
        config = {"models": {**LOCAL, "A": "openai|gpt-6-luna"}}
        self.enterContext(
            patch("aiarena.models.connections.settings", return_value=connections.options())
        )
        self.enterContext(patch("aiarena.models.connections.token_for", return_value=""))
        chat = self.enterContext(
            patch(
                "aiarena.models.connections.chat",
                return_value=('{"move":1,"speech":"对家你先把手稳住。"}', {}),
            )
        )
        report = ai.decide_turn(self.state, config, banter=True)["A"]["broadcast"]
        chat.assert_called_once()
        payload = json.loads(chat.call_args.kwargs["messages"][1]["content"])
        cue = payload["喊话情境"]
        self.assertIn("你敢再来吗？", cue)
        self.assertIn("敢不敢单挑？", cue)
        self.assertNotIn("私有测试标记", cue)
        self.assertEqual((report["reply_to"], report["to"]), (12, "C"))
        self.assertEqual(report["quip"], "对家你先把手稳住。")
        chat.return_value = ('{"move":1}', {})
        report = ai.decide_turn(self.state, config, banter=True)["A"]["broadcast"]
        self.assertNotIn("quip", report)

    def test_real_reversal_outranks_ordinary_reply(self):
        boast = event(11, "B", "就这？有本事再来。", "A")
        attack = event(12, "A", enemy="B", outcome="攻克")
        moment = self.opportunity(attack, boast)
        self.assertEqual(moment.kind, "payback")
        self.assertIn("有本事再来", moment.context)
        attack["outcome"] = "失利"
        self.assertIsNone(self.opportunity(attack, boast))
        attack.update(enemy="D", outcome="攻克")
        self.assertIsNone(self.opportunity(attack, boast))
        attack["out"] = {"C": "军旗被夺"}
        self.assertEqual(self.opportunity(attack, boast).kind, "alone")

    def test_specific_taunt_is_only_cashed_in_once(self):
        boast = event(4, "B", "哥们，送子还包邮啊？", "A")
        attack = event(8, "A", enemy="B", outcome="攻克")
        moment = self.opportunity(attack, boast)
        self.assertEqual(moment.lines(), (CALLBACKS["包邮"][0],))
        comeback = event(9, "A", moment.lines()[0], "B")
        again = event(12, "A", enemy="B", outcome="攻克")
        self.assertIsNone(self.opportunity(again, comeback, attack, boast))

    def test_all_exchange_lines_are_speakable_and_no_repeat_after_32(self):
        for group in (*EXCHANGES.values(), CALLBACKS.values()):
            for sequence in group:
                for line in sequence:
                    self.assertEqual(banter.public_quip(line, self.speak, []), line)
        earlier = ["敢不敢来？"] + ["哎呀"] * 32
        self.assertFalse(
            banter.public_quip(earlier[0], self.speak, [], earlier=earlier)
        )
        for line in ("去死吧", "你妈呢", "返回格式", "军长在这里", "40！"):
            self.assertFalse(banter.public_quip(line, self.speak, []))

    def manager(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        return manager

    def test_replay_has_only_spoken_prefix_including_older_turns(self):
        manager = self.manager()
        mid = manager.create(9, LOCAL)
        other = manager.create(10, LOCAL)
        for match, t, line in (
            (mid, 2, "在吗？"),
            (other, 3, "串桌了"),
            (mid, 22, "吱。"),
            (mid, 23, "别剧透！"),
        ):
            state = dict(self.state, turn=t, phase="play", _plans={"A": "不要给观众看"})
            manager.db.execute(
                "INSERT INTO frames VALUES(?,?,?,?)",
                (match, t, json.dumps(state), json.dumps([event(t, "C", line, "A")])),
            )
        frame = manager.frame(mid, 22)
        self.assertEqual([row["quip"] for row in frame["chat"]], ["在吗？", "吱。"])
        self.assertEqual(
            set(frame["chat"][0]), {"turn", "seat", "model", "to", "reply_to", "quip"}
        )
        self.assertNotIn("chat", frame["state"])
        self.assertNotIn("私有测试标记", str(frame["chat"]))
        self.assertEqual(manager.frame(mid, 0)["chat"], [])

    def test_result_replaces_only_local_unsettled_joke(self):
        manager = self.manager()
        self.state.update(max_turns=13)
        move = ai.best_move(self.state)
        for model in ("local", "openai|gpt-6-luna"):
            report = {"model": model, "quip": "对家，在？", "to": "C", "reply_to": 11}
            end, events = manager.simulate(self.state, {"A": (move, report, "")})
            self.assertIn("和棋", end["result"])
            actual = events[0]["report"]
            if model == "local":
                self.assertNotEqual(actual["quip"], report["quip"])
                self.assertNotIn("reply_to", actual)
                self.assertNotIn("to", actual)
            else:
                self.assertEqual(actual, report)
