"""Resolve the array after battles, counterintelligence and supply, without models."""

import unittest

from checks.test_federation import research
from checks.test_first_contact import introduce
from games.starorbit.simulation import world
from games.starorbit.simulation.engine import resolve, visible


def contest():
    # A's supply lane is 1–3–5–0. Mines 5 and 11 connect to each other and to 0.
    s = world.start(42)
    for i in (3, 5, 0, 11):
        s["stars"][i]["owner"] = "A"
    s["stars"][9]["owner"] = "B"
    research(s, "A", 6)
    research(s, "B", 5)
    world.observe(s)
    return s


def phases(s):
    return [e["phase"] for e in s["events"] if e["kind"] == "race" and e.get("mode") == "array"]


class StarArray(unittest.TestCase):
    def test_unlock_and_complete_without_revealing_targets(self):
        s = resolve(contest(), {})
        self.assertEqual(phases(s), ["unlocked", "progress"])
        self.assertEqual(s["science"], {
            "levels": {"A": 6, "B": 5, "C": 0, "D": 0}, "days": 1, "mode": "array", "bloc": "A",
        })
        self.assertEqual(s["nations"]["A"]["progress"], {"科技胜利": 1})
        self.assertIn("A银心阵列1/3", world.alliance_brief(s, "C"))
        self.assertNotIn("11", s["nations"]["C"]["known"])
        for event in s["events"]:
            if event["kind"] == "race":
                self.assertTrue(visible(s, "C", event))
                self.assertIsNone(event["at"])
                self.assertNotIn("11", event["text"])
        s = resolve(s, {})
        self.assertEqual(phases(s), ["progress"])
        self.assertFalse(s["result"])
        s = resolve(s, {})
        self.assertEqual(phases(s), ["complete"])
        self.assertEqual(s["result"], {"winners": "A", "reason": "科技胜利"})

    def test_sabotage_on_decisive_day_and_defensive_sweep(self):
        s = resolve(resolve(contest(), {}), {"B": ["谍 11 渗透"]})
        raid = {"B": ["谍 11 破坏"]}
        broken = resolve(s, raid)
        self.assertEqual(phases(broken), ["broken"])
        self.assertEqual(broken["science"], {"levels": s["science"]["levels"], "days": 0})
        self.assertFalse(broken["nations"]["A"]["progress"])
        self.assertEqual(broken["stars"][11]["offline"], 5)
        for day in (4, 5, 6):
            broken = resolve(broken, {})
            self.assertEqual(broken["science"]["days"], int(day == 6))
        saved = resolve(s, {**raid, "A": ["谍 11 反谍"]})
        self.assertEqual(saved["result"], {"winners": "A", "reason": "科技胜利"})

    def test_cut_supply_without_occupying_the_center(self):
        s = contest()
        world.fleet(s, "D")[0]["at"] = 22
        s = resolve(s, {})
        cut = resolve(s, {"D": ["进 22 3 1 突击"]})
        self.assertEqual(cut["stars"][0]["owner"], "A")
        self.assertFalse(cut["stars"][0]["linked"])
        self.assertEqual(phases(cut), ["broken"])
        self.assertFalse(cut["science"]["days"])

    def test_nonaggression_blocks_entry_but_a_hostile_fleet_can_cut_supply(self):
        s = contest()
        world.fleet(s, "A")[0]["at"] = 11
        world.fleet(s, "B")[0]["at"] = 9
        world.observe(s)
        s = resolve(s, {"A": ["互 B", "守 11 防御"], "B": ["互 A"]})
        move = "进 9 11 1 防御"
        denied = resolve(s, {"B": [move]})
        self.assertTrue(any(e["kind"] == "invalid" for e in denied["events"]))
        self.assertEqual(denied["science"]["days"], 2)
        blocked = resolve(s, {"B": ["战 A", move]})
        self.assertEqual(blocked["stars"][11]["owner"], "A")
        self.assertFalse(blocked["stars"][11]["linked"])
        self.assertEqual(phases(blocked), ["broken"])
        repeated = resolve(s, {"A": ["守 11 防御"], "B": ["战 A", move]})
        self.assertEqual(repeated["ships"], blocked["ships"])
        self.assertEqual(repeated["science"], blocked["science"])

    def test_capture_by_another_full_tech_bloc_restarts_the_clock(self):
        s = contest()
        research(s, "B", 6)
        for i in (11, 17):
            s["stars"][i]["owner"] = "B"
        s["stars"][23]["owner"] = "A"
        world.fleet(s, "B")[0]["at"] = 11
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["science"]["days"], 2)
        taken = resolve(s, {"B": ["进 11 0 1 突击"]})
        self.assertEqual(phases(taken), ["broken", "progress"])
        self.assertEqual(taken["science"]["bloc"], "B")
        self.assertEqual(taken["science"]["days"], 1)
        self.assertFalse(taken["result"])

    def test_federation_combines_supplied_assets_but_not_research_or_streaks(self):
        s = introduce(contest(), "AB")
        s["stars"][11]["owner"] = "B"
        research(s, "A", 4)
        research(s, "C", 5)
        join = {"A": ["盟 B"], "B": ["盟 A"]}
        s = resolve(s, join)
        self.assertEqual(phases(s), ["unlocked"])
        self.assertEqual(s["science"]["days"], 0)
        research(s, "B", 6)
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["science"]["bloc"], "AB")
        self.assertEqual(s["nations"]["B"]["progress"], {"科技胜利": 2})
        self.assertEqual(resolve(s, {})["result"], {"winners": "AB", "reason": "科技胜利"})
        split = resolve(s, {"A": ["解 B"]})
        self.assertEqual(phases(split), ["broken"])
        self.assertEqual(resolve(split, join)["science"]["days"], 1)

    def test_switching_routes_resets_both_ways(self):
        s = contest()
        research(s, "B", 4)
        s["nations"]["B"]["bank"] = [100, 100, 100]
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["science"]["days"], 2)
        s = resolve(s, {"B": ["科 航母"]})
        self.assertEqual(phases(s), ["unlocked", "progress"])
        self.assertEqual(s["science"]["days"], 1)
        s["ships"] = [f for f in s["ships"] if f["of"] != "B"]
        for i in world.owned(s, "B"):
            s["stars"][i]["owner"] = "C"
        s = resolve(s, {})
        self.assertEqual(phases(s), ["broken"])
        self.assertNotIn("mode", s["science"])
        self.assertEqual(s["science"]["days"], 1)

    def test_old_campaigns_keep_original_victory_conditions(self):
        for version in range(17, 21):
            with self.subTest(version=version):
                s = dict(contest(), ruleset=version)
                self.assertNotIn("阵列", world.victory_rule(s))
                for _ in range(3):
                    s = resolve(s, {})
                    self.assertFalse(phases(s))
                    self.assertFalse(s["science"]["days"])
                self.assertIsNone(s["result"])
