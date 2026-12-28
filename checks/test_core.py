import unittest
from unittest.mock import patch

from games.starorbit.simulation.engine import resolve
from games.starorbit.tools.skirmish import step
from games.starorbit.simulation.world import start


class TerritoryVictoryTests(unittest.TestCase):
    def test_center_counts_like_any_other_system(self):
        for mode in ("classic", "core"):
            with self.subTest(mode=mode):
                s = start(6, {"mode": mode, "models": dict.fromkeys("ABCD", "local")})
                self.assertNotIn("core", s)
                s["ships"][0]["at"] = 0
                for _ in range(4):
                    s = resolve(s, {})
                self.assertEqual(s["stars"][0]["owner"], "A")
                self.assertIsNone(s["result"])
                self.assertNotIn("core", s)

    def test_resume_preserves_old_snapshot_but_drops_countdown(self):
        old = start(6)
        old["ships"][0]["at"] = 0
        old["stars"][0]["owner"] = "A"
        old["core"] = {"holder": "A", "days": 2}
        s = resolve(old, {})
        self.assertEqual(old["core"]["days"], 2)
        self.assertIsNone(s["result"])
        self.assertNotIn("core", s)
        self.assertFalse(any(e["kind"] == "core" for e in s["events"]))

    @patch("games.starorbit.simulation.world.RULESET", 16)
    def test_territory_streak_still_wins(self):
        s = start(6)
        for x in s["stars"]:
            if x["owner"] is None and x["id"] != 0:
                x["owner"] = "A"
        for day in range(1, 4):
            s = resolve(s, {})
            self.assertEqual(s["streak"], {"A": day})
            self.assertEqual(bool(s["result"]), day == 3)
        self.assertEqual(s["result"], {"winners": "A", "reason": "独立称霸"})

    def test_exhibition_expands_and_finishes(self):
        s = start(6, {"width": 4, "models": dict.fromkeys("ABCD", "电脑")})
        for _ in range(60):
            s, _ = step(s)
            self.assertFalse(any(e["kind"] in ("invalid", "core") for e in s["events"]))
            if s["result"]:
                break
        self.assertIsNotNone(s["result"])
        self.assertEqual(s["result"]["reason"], "军事统一")
