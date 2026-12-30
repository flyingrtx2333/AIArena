"""Attack tempo, partner awareness and speech order on masked boards."""

import json
import unittest
from unittest.mock import patch

from checks.test_junqi_social import LINEUP
from checks.test_junqi_strategy import scenario
from games.junqi import ai, memory, player, social, table
from games.junqi import engine as g
from games.junqi.tactics import Position


def prepare(extra, quiet=10):
    st = scenario({0: "", 30: "", 90: "", 60: "", 21: "A连长", 10: "A营长", **extra})
    st["quiet"] = quiet
    pos = Position(memory.project(st, "A", LINEUP["A"]))
    ids = {move[:2]: i for i, move in enumerate(pos.menu().values(), 1)}
    return pos, ids


class Initiative(unittest.TestCase):
    def test_central_railway_is_neither_friendly_territory_nor_a_rescue(self):
        p, _ = prepare({0: "A团长", 126: "B旅长"})
        self.assertNotIn("", p.friends)
        self.assertIn("中央铁路", ai.board_caption(0, 126, p))

    def test_only_legal_ally_interception_is_certain_to_fail(self):
        st = scenario(
            {0: "", 30: "", 90: "", 60: "", 63: "A工兵", 81: "B旅长", 21: "A连长"}
        )
        v = memory.project(st, "A", LINEUP["A"])
        # A public win precludes both the bomb and the engineer here.
        v["ranks"] = {81: ("排长", "营长", "军长")}
        p = Position(v)
        self.assertIn((63, 81), p.scores)
        actions = player.move_event(p, p.menu(), [])["合法行动"]["工兵64"]
        self.assertIn("=82必败", actions)


class Conversation(unittest.TestCase):
    def test_defender_keeps_the_piece_and_does_not_rehearse_unrelated_losses(self):
        st, _ = g.step(scenario({0: "A排长", 1: "B军长"}), {"A": (0, 1)})
        st["_journal"][:0] = [
            [-2, "B", 3, 4, "C", "失利"],
            [-1, "B", 5, 6, "C", "失利"],
        ]
        data, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertIn("对手南进攻你失败，对手南损失一子，你守子存活", data["本步结果"])
        self.assertNotIn("我方占优", data["本步结果"])
        self.assertNotIn("近几轮你损失了几枚", data)

    def test_missing_the_flag_overrides_ordinary_win_or_loss(self):
        st = scenario({51: "A师长", 56: "B排长", 58: "B旗"})
        st, _ = g.step(st, {"A": (51, 56)})
        for side, note in (("A", "扑空"), ("B", "保住")):
            context, _, _ = social.context(st, side, LINEUP, [], g.NAMES)
            self.assertIn(note, context["本步结果"])
            self.assertNotIn("你赢了这次", str(context))

    def test_first_speaker_can_redirect_reply_to_teammate(self):
        st, _ = g.step(scenario({1: "B旅长"}), {"A": (0, 1)})
        replies = [
            ({"speech": "你那边咋样了", "to": "蓝色大肥鱼"}, {}),
            ({"speech": "我还行啊", "to": "豆包"}, {}),
        ]
        with patch.object(social, "request", side_effect=replies) as request:
            scene, costs = social.perform(st, LINEUP)
        self.assertEqual([s for s, _ in costs], ["A", "C"])
        self.assertEqual(scene["lines"][1]["reply_to"], 1)
        self.assertEqual(request.call_args.args[1]["刚才点名对你说"][-1], "你那边咋样了")

    def test_partner_first_response_survives_journal_and_replay(self):
        st, _ = g.step(scenario({1: "B旅长"}), {"A": (0, 1)})
        scene = {
            "updates": {},
            "lines": [
                {"seat": "C", "to": "A", "quip": "吓死我了", "turn": 1},
                {"seat": "A", "to": "C", "quip": "你也怕啊", "reply_to": 1, "turn": 1},
            ],
        }
        report = memory.settle(
            st,
            "A",
            {"model": LINEUP["A"], "lineup": LINEUP, "scene": scene},
            {},
            LINEUP,
        )
        event = dict(st["log"][0], report=report)
        self.assertEqual(
            [v["seat"] for v in reversed(list(table.voices(event)))], ["C", "A"]
        )
        self.assertEqual(
            [v["seat"] for v in table.journal_chat(st["_journal"][-1])], ["C", "A"]
        )
        self.assertEqual(st["_quips"], ["吓死我了", "你也怕啊"])

    def test_only_own_losses_and_public_wins_of_survivor_are_shared(self):
        st, _ = g.step(scenario({0: "A旅长", 1: "B排长"}), {"A": (0, 1)})
        st["_tracks"] = {
            "1": {"wins": 3, "losses": {"D": ["师长"], "B": ["排长", "工兵"]}}
        }
        data, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertEqual(data["连胜那颗"], ["对手南", 3, 2])
        self.assertNotIn("没死的这颗", data)
        self.assertNotIn("同一枚进攻子", data)
        self.assertNotIn("师长", str(data))
        other, _, _ = social.context(st, "D", LINEUP, [], g.NAMES)
        self.assertIn("对手南吃掉队友西一子", other["本步结果"])
        self.assertNotIn("你的结果", other["本步结果"])
        self.assertNotIn("连胜那颗", other)
        self.assertEqual(
            social.public_speech({"speech": "手确实挺快。"}, str, st, "D", (), ["行，手是真快。"]),
            "手确实挺快",
        )

    def test_response_format_error_is_not_a_configuration_failure(self):
        with (
            patch.object(
                ai.connections, "settings", return_value=ai.connections.options()
            ),
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                side_effect=[
                    ('{"speech":', {}),
                    (json.dumps({"tool": "speak", "speech": "真的？"}), {}),
                ],
            ),
        ):
            _, row = social.request(LINEUP["A"], {}, {}, agent=player.snapshot(g.create(0), "A", LINEUP))
            self.assertIn("格式无效", row["failed"])
            cmd, row = social.request(LINEUP["A"], {}, {}, agent=player.snapshot(g.create(0), "A", LINEUP))
            self.assertFalse(row["failed"])
            self.assertEqual(cmd["speech"], "真的？")

    def test_only_same_piece_repaid(self):
        before = {"seat": "A", "enemy": "B", "path": [0, 1], "outcome": "攻克"}
        now = {"seat": "D", "enemy": "A", "path": [2, 1], "outcome": "同归于尽"}
        self.assertEqual(social.payoff([now, before]), ("B", before))
        self.assertFalse(social.payoff([dict(now, path=[2, 3]), before]))
        self.assertFalse(social.payoff([now, dict(before, enemy="D"), before]))
