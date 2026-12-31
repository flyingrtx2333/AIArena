"""Fast spectator games use ordinary orders and public or locally observed targets."""

import unittest
from copy import deepcopy

from games.starorbit.simulation import engine, world
from games.starorbit.tools import skirmish


def game(seed):
    return world.start(seed, {"width": 4, "models": dict.fromkeys("ABCD", "电脑")})


class ArraySkirmish(unittest.TestCase):
    def test_ordinary_orders_can_start_interrupt_and_finish_the_array(self):
        phases, missions = set(), set()
        s = game(13)
        while not s["result"]:
            previous = s
            s, trace = skirmish.step(previous)
            self.assertLessEqual(s["turn"], s["deadline"])
            self.assertFalse([e for e in s["events"] if e["kind"] == "invalid"])
            phases.update(e["phase"] for e in s["events"] if e.get("mode") == "array")
            orders = {c: t["orders"] for c, t in trace.items()}
            for c, seq in orders.items():
                for order in seq:
                    if order.startswith("谍 "):
                        _, key, task = order.split()
                        missions.add(task)
                        intel = previous["nations"][c]["known"][key]
                        self.assertEqual(intel["turn"], previous["turn"])
                        self.assertIn(intel["owner"], previous["science"]["bloc"])
            if previous.get("science", {}).get("mode") == "array":
                self.assertEqual(engine.resolve(previous, orders), s)
        self.assertEqual(missions, {"渗透", "破坏"})
        self.assertEqual(phases, {"unlocked", "progress", "broken", "complete"})
        self.assertEqual(s["result"]["reason"], "科技胜利")

    def test_unseen_rival_assets_do_not_change_orders(self):
        s = game(4)
        s["turn"] = 5
        for c in "AB":
            s["nations"][c]["branches"] = ["激光", "导弹", "护盾", "航母", "跃迁"]
        world.observe(s)
        rival = deepcopy(s)
        hidden = next(x for x in rival["stars"] if x.get("vein") and str(x["id"]) not in s["nations"]["A"]["known"])
        hidden.update(owner="B", linked=True, guard=50)
        world.fleet(rival, "B")[0]["at"] = hidden["id"]
        expected = skirmish.step(s)[1]["A"]
        self.assertEqual(skirmish.step(rival)[1]["A"], expected)

    def test_legacy_replay_keeps_the_old_exhibition(self):
        s = dict(game(6), ruleset=20)
        while not s["result"]:
            s, trace = skirmish.step(s)
            self.assertFalse(any(line.startswith("科 ") for t in trace.values() for line in t["orders"]))
        self.assertEqual(s["turn"], 23)
        self.assertEqual(s["result"], {"winners": "C", "reason": "军事统一"})
