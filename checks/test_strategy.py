import sys
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.ai import brain
from games.starorbit.ai import strategy
from games.starorbit.simulation import world
from checks.test_first_contact import introduce


class Plans(unittest.TestCase):
    def setUp(self):
        self.conf = {
            "models": {c: "API" for c in "ABC"},
            "limit": 72,
            "style": "quality",
        }
        self.initial = world.start(3, self.conf)
        self.ai = Mock()
        self.ai.batch.side_effect = [
            {c: {"text": "计划 备战"} for c in "ABC"},
            {
                c: {"text": f"待\n明日 造 {n['home']} 1\n后日 待\n重议 矿<10"}
                for c, n in self.initial["nations"].items()
            },
        ]
        self.state, self.trace = brain.turn(self.initial, self.conf, self.ai)

    def test_quiet(self):
        original = deepcopy(self.state)
        day2, t = brain.turn(self.state, self.conf, self.ai)
        day3, u = brain.turn(day2, self.conf, self.ai)
        self.assertEqual(self.ai.batch.call_count, 2)
        self.assertEqual(self.state, original)
        for c in "ABC":
            self.assertEqual(len(world.fleet(day3, c)), 6)
            self.assertEqual(t[c]["executed"], 1)
            self.assertEqual(u[c]["orders"], ["待"])
            self.assertNotIn("standing", day3["nations"][c])
            self.assertNotIn("action", t[c])

    def test_letter_interrupt(self):
        introduce(self.state, "AB")
        self.state["nations"]["A"].pop("standing")
        self.ai.batch.side_effect = [
            {"A": {"text": "盟 B\n信 B 秘密"}},
            {"A": {"text": "待"}, "B": {"text": "收 A1"}},
        ]
        day, t = brain.turn(self.state, self.conf, self.ai)
        self.assertEqual(list(self.ai.batch.call_args_list[-2].args[0]), ["A"])
        prompts = self.ai.batch.call_args.args[0]
        self.assertEqual(list(prompts), ["A", "B"])
        self.assertIn("秘密", prompts["B"])
        self.assertIn("AB", day["allies"])
        self.assertEqual(len(world.fleet(day, "B")), 5)
        self.assertEqual(t["C"]["executed"], 1)
        self.assertNotIn("standing", day["nations"]["B"])
        self.assertIn("wake", t["B"])

    def test_quick_requires_consent_and_quiet(self):
        for n in self.state["nations"].values():
            n.pop("standing")
        self.state["wars"] = ["AB"]
        self.ai.batch.side_effect = [
            {c: {"text": "计划 防御\n快决"} for c in "ABC"},
            {c: {"text": "待"} for c in "ABC"},
        ]
        brain.turn(self.state, self.conf, self.ai)
        self.assertEqual(self.ai.quick, {"C"})

    def test_no_automatic_downgrade(self):
        from unittest.mock import patch

        from games.starorbit.ai import inference as provider

        client = provider.Inference()
        client.phase = "action"
        client.style = "quality"
        client.publish = Mock()
        client.quick = {"A"}
        key = "flyingrtx|dashscope:deepseek-v4.1-flash-1017"
        for mode in ("auto", "on"):
            with (
                patch(
                    "aiarena.models.connections.settings",
                    return_value={"budget": 2048, "mode": mode, "effort": "high"},
                ),
                patch("games.starorbit.ai.inference.remote", return_value={"text": "待"}) as call,
            ):
                client.batch({"A": "待"}, {"A": key}, 64, {})
                self.assertEqual(call.call_args.args[3]["mode"], mode)
                self.assertEqual(call.call_args.args[3]["effort"], "high")

    def test_conditions_and_fog(self):
        s = self.state
        n = s["nations"]["A"]
        n["bank"][0] = 0
        self.assertEqual(strategy.wake(s, "A"), "矿<10")
        plan = n["standing"]
        plan["conditions"] = ["敌到 6"]
        plan["days"][0] = ["待"]
        n["known"]["6"] = {"turn": 0, "ships": {"B": 2}}
        self.assertFalse(strategy.wake(s, "A"))
        n["known"]["6"]["turn"] = 1
        self.assertEqual(strategy.wake(s, "A"), "敌到 6")
        world.emit(s, "battle", "战斗", "A", participants=["A"])
        self.assertEqual(strategy.wake(s, "A"), "战斗")
        self.assertFalse(strategy.wake(s, "C"))

    def test_invalid_orders(self):
        s = self.state
        n = s["nations"]["A"]
        for orders in [
            ["造 1 1 未知"],
            ["进 1 1 1"],
            ["造 1 12"],
            ["造 1 5", "造 1 5"],
        ]:
            n["standing"]["days"][0] = orders
            original = deepcopy(s)
            self.assertTrue(strategy.wake(s, "A"))
            self.assertEqual(s, original)

    def test_recover_from_cache(self):
        introduce(self.state, "AB")
        self.state["nations"]["A"].pop("standing")
        saved = {"A": {"text": "信 B 私信"}}
        done = {"action": {"A": {"text": "待"}, "B": {"text": "待"}}}
        day, t = brain.turn(self.state, self.conf, None, saved_talk=saved, saved=done)
        self.assertNotIn("standing", day["nations"]["B"])
        self.assertEqual(t["C"]["executed"], 1)
