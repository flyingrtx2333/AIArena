import unittest

from engine import resolve
from world import core_goal, start


class SilverCoreTests(unittest.TestCase):
    def setUp(self):
        self.s = start(6, {"mode": "core", "models": dict.fromkeys("ABCD", "local")})
        self.s["ships"][0]["at"] = 0

    def test_three_days(self):
        s = self.s
        for day in range(1, 4):
            s = resolve(s, {})
            self.assertEqual(s["core"], {"holder": "A", "days": day})
            self.assertEqual(bool(s["result"]), day == 3)
        self.assertEqual(s["result"], {"winners": "A", "reason": "银心霸主"})

    def test_ally_interrupts(self):
        s = resolve(resolve(self.s, {}), {})
        s["allies"] = ["AB"]
        s["ships"][5]["at"] = 0
        s = resolve(s, {})
        self.assertIsNone(s["result"])
        self.assertEqual(s["core"]["days"], 0)
        self.assertTrue(any(e["kind"] == "core" for e in s["events"]))

    def test_withdrawal(self):
        s = resolve(self.s, {})
        s = resolve(s, {"A": [f"进 0 {s['stars'][0]['links'][0]} 1"]})
        self.assertEqual(s["core"]["days"], 0)
        self.assertEqual(s["stars"][0]["owner"], "A")

    def test_classic(self):
        s = start(6)
        s["ships"][0]["at"] = 0
        for _ in range(4):
            s = resolve(s, {})
        self.assertIsNone(s["result"])
        self.assertNotIn("core", s)
        self.assertFalse(core_goal(s))
