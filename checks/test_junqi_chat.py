"""Only public, already-played moves can prompt or appear in table talk."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import ai, banter, memory
from games.junqi import engine as g
from games.junqi.dialogue import dialogue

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

    def test_local_seat_never_answers_or_starts_a_conversation(self):
        for turn, log in (
            (3, []),
            (12, [event(12, "B", "你敢再来吗？", "A")]),
            (12, [event(12, "A", enemy="B", outcome="攻克")]),
        ):
            self.state.update(turn=turn, log=log)
            row = ai.decide_turn(self.state, {"models": LOCAL}, banter=True)["A"]
            self.assertNotIn("quip", row["broadcast"])
            self.assertNotIn("probe", row)
            self.assertNotIn("listen", row)

    def test_pending_local_lines_cannot_enter_a_mixed_room(self):
        st, _ = g.step(self.state, {"A": ai.best_move(self.state)})
        lineup = {**LOCAL, "C": "玩家", "D": "openai|test"}
        scene = {"updates": {}, "lines": [
            {"seat": side, "quip": side + "发言"} for side in "ABCD"
        ]}
        memory.attach_scene(st, st["log"][0], lineup, scene)
        event = st["log"][0]
        self.assertNotIn("report", event)
        self.assertEqual([r["seat"] for r in event["replies"]], ["C", "D"])
        self.assertEqual(set(st["_quips"]), {"C发言", "D发言"})

    def test_public_chatter_does_not_enter_move_call(self):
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
        self.assertNotIn("喊话情境", payload)
        self.assertNotIn("你敢再来吗？", str(payload))
        self.assertNotIn("私有测试标记", str(payload))
        self.assertNotIn("quip", report)
        chat.return_value = ('{"move":1}', {})
        report = ai.decide_turn(self.state, config, banter=True)["A"]["broadcast"]
        self.assertNotIn("quip", report)

    def test_public_lines_reject_repeats_and_invalid_content(self):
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

    def test_result_discards_pending_local_lines_and_preserves_model_speech(self):
        manager = self.manager()
        self.state.update(max_turns=13)
        move = ai.best_move(self.state)
        for model in ("local", "openai|gpt-6-luna"):
            report = {"model": model, "quip": "对家，在？", "to": "C", "reply_to": 11}
            end, events = manager.simulate(self.state, {"A": (move, report, "")})
            self.assertIn("和棋", end["result"])
            actual = events[0]["report"]
            if model == "local":
                self.assertNotIn("quip", actual)
                self.assertFalse(end.get("_quips"))
                self.assertNotIn("reply_to", actual)
                self.assertNotIn("to", actual)
            else:
                self.assertEqual(actual, report)
