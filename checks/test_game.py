import sys
import unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from copy import deepcopy

from games.starorbit.ai.brain import military, open_round, parse, talk_prompt
from checks.test_first_contact import introduce
from games.starorbit.simulation.engine import finish, resolve, upkeep
from games.starorbit.ai.grammar import spec
from games.starorbit.simulation.orders import diplomacy
from games.starorbit.simulation.world import IDS, fleet, owned, reach, start


class EngineTests(unittest.TestCase):
    def test_stardate(self):
        from games.starorbit.simulation.world import stardate

        self.assertEqual(
            [stardate(x) for x in (0, 29, 30, 359, 360)],
            ["2200.01.01", "2200.01.30", "2200.02.01", "2200.12.30", "2201.01.01"],
        )
        s = start(1)
        s["turn"] = 29
        self.assertIn("2200.02.01", talk_prompt(s, "A"))

    def test_symmetry(self):
        for seed in range(80):
            s = start(seed)
            self.assertEqual(len(s["stars"]), 25)
            self.assertEqual(len(reach(s, 1, 12)), 25)
            rotate = lambda j: (j - 1 + 6) % 24 + 1 if j else 0
            for x in s["stars"]:
                y = s["stars"][rotate(x["id"])]
                self.assertEqual(x["prod"], y["prod"])
                self.assertEqual(len(x["links"]), len(set(x["links"])))
                self.assertEqual(set(map(rotate, x["links"])), set(y["links"]))
                self.assertTrue(
                    all(x["id"] in s["stars"][j]["links"] for j in x["links"])
                )
                self.assertAlmostEqual(x["p"][0], y["p"][2], places=2)
                self.assertAlmostEqual(-x["p"][2], y["p"][0], places=2)
            for c in IDS:
                self.assertEqual(len(owned(s, c)), 1)
                self.assertEqual(sum(f["hp"] for f in fleet(s, c)), 75)
                self.assertEqual(s["nations"][c]["bank"], [70, 65, 18])

    def test_commit(self):
        s = start(1)
        ops = {
            "B": ["进 7 8 3"],
            "A": ["进 1 2 2", "进 1 3 4", "进 1 15 1", "进 1 2 -1", "造 7 1"],
        }
        r = resolve(s, ops)
        self.assertEqual(r, resolve(s, dict(reversed(list(ops.items())))))
        self.assertEqual(owned(r, "A"), [1, 2])
        self.assertEqual(len([e for e in r["events"] if e["kind"] == "invalid"]), 4)
        self.assertEqual(s, start(1))
        self.assertTrue(all(min(n["bank"]) >= 0 for n in r["nations"].values()))

    def test_swaps(self):
        s = introduce(start(3), "AB")
        before = deepcopy(s)
        diplomacy(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "矿11", "晶9999"]})
        self.assertEqual(before["nations"], s["nations"])
        diplomacy(s, {"B": ["收 A1", "收 A1"]}, {"A1": ["A", "B", "矿11", "晶2"]})
        self.assertEqual(s["nations"]["A"]["bank"], [59, 65, 20])
        self.assertEqual(s["nations"]["B"]["bank"], [81, 65, 16])
        diplomacy(s, {"C": ["收 A1"]}, {"A1": ["A", "B", "舰1", "无"]})
        self.assertEqual(len(fleet(s, "A")), 5)
        diplomacy(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "舰1", "无"]})
        self.assertEqual(len(fleet(s, "A")), 4)
        self.assertEqual(len(fleet(s, "B", 7)), 6)
        s["stars"][2]["owner"] = "A"
        s["nations"]["B"]["tech"]["雪"] = [1] * 5
        diplomacy(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "星2", "图雪"]})
        self.assertIn(2, owned(s, "B"))
        self.assertIn("雪", s["nations"]["A"]["tech"])
        diplomacy(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "报1", "无"]})
        self.assertEqual(s["nations"]["B"]["known"]["1"]["source"], "A")
        self.assertEqual(len([e for e in s["events"] if e["kind"] == "trade"]), 4)

    def test_fog_and_speech(self):
        s = introduce(start(5), "ABC")
        s["nations"]["D"]["plan"] = "超新星机密"
        s2, m, o = open_round(
            s,
            {
                "A": {
                    "text": "信 B 约好假装败退，不要说出去\n信 BC 交换恒星情报\n信 全 我不想打了\n换 C 晶3 矿8"
                }
            },
        )
        r = resolve(s2, {}, o, m)
        self.assertIn("假装败退", talk_prompt(r, "B"))
        self.assertNotIn("假装败退", talk_prompt(r, "C"))
        self.assertNotIn("交换恒星", talk_prompt(r, "D"))
        self.assertIn("我不想打", talk_prompt(r, "D"))
        self.assertNotIn("超新星机密", military(r, "A", []) + talk_prompt(r, "A"))
        self.assertNotIn("13", s["nations"]["A"]["known"])
        self.assertEqual(r["wars"], [])
        self.assertEqual([f["of"] for f in spec(s, "C", "orders")["units"]], ["C"] * 5)
        r = resolve(r, {"A": ["探 13"]})
        self.assertEqual(r["nations"]["A"]["known"]["13"]["turn"], 2)
        r = resolve(r, {})
        self.assertEqual(r["nations"]["A"]["known"]["13"]["turn"], 2)

    def test_design(self):
        s = resolve(
            start(9),
            {
                "A": [
                    "研 远航者 2 2 3 1 2",
                    "造 1 2 远航者",
                    "建 1 母港 2 3 1",
                    "研 无限大 999 9 9",
                    "建 2 工厂 5 0 0",
                ]
            },
        )
        self.assertEqual(len(fleet(s, "A")), 7)
        self.assertEqual(s["nations"]["A"]["tech"]["远航者"], [2, 2, 3, 1, 2])
        self.assertNotIn("无限大", s["nations"]["A"]["tech"])
        self.assertEqual(s["stars"][1]["works"][0]["name"], "母港")
        self.assertEqual(s["stars"][1]["guard"], 11)
        self.assertEqual(s["nations"]["A"]["income"], [9, 7, 2])

    def test_garrison_damage_and_territory(self):
        s = start(4)
        for f in fleet(s, "B"):
            f["at"] = 2
        s["stars"][2]["owner"] = "B"
        s = resolve(s, {"A": ["进 1 2 5"]})
        self.assertIn("AB", s["wars"])
        battle = next(e for e in s["events"] if e["kind"] == "battle")
        self.assertEqual(battle["lost"]["A"], battle["lost"]["B"])
        self.assertLess(len(fleet(s, "A")), 5)
        s["ships"] = [f for f in s["ships"] if f["of"] != "B"]
        s = resolve(s, {})
        self.assertEqual(s["stars"][2]["owner"], "A")
        s["stars"][0]["owner"] = "D"
        s = resolve(s, {})
        self.assertFalse(s["stars"][0]["linked"])

    def test_alliance(self):
        s = introduce(start(22), "ABC")
        s = resolve(s, {"A": ["盟 B"]})
        self.assertEqual(s["allies"], [])
        s = resolve(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "盟", "盟"]})
        self.assertEqual(s["allies"], ["AB"])
        s = resolve(s, {"A": ["盟 C"], "C": ["盟 A"]})
        self.assertEqual(s["allies"], ["AB"])
        s = resolve(s, {"B": ["战 A"]})
        self.assertEqual(s["allies"], [])
        self.assertIn("AB", s["wars"])
        self.assertNotIn("AB", resolve(s, {"A": ["和 B"], "B": ["和 A"]})["wars"])

    @patch("games.starorbit.simulation.world.RULESET", 16)
    def test_alliance_clock_and_territory_are_separate(self):
        from games.starorbit.ai import cabinet
        from games.starorbit.simulation.world import alliance_brief

        s = start(42, {"models": dict.fromkeys("ABC", "local"), "width": 7})
        self.assertEqual((len(s["stars"]), s["target"], s["joint"]["target"]), (22, 15, 18))
        s["allies"] = ["BC"]
        for i, star in enumerate(s["stars"]):
            star["owner"] = "BC"[i % 2] if i < 18 else "A"

        def day():
            s["turn"] += 1
            finish(s)
            return s["streak"].get("BC", 0)

        self.assertEqual([day() for _ in range(5)], [0] * 5)
        self.assertEqual(s["joint"]["ready"], ["BC"])
        self.assertIn("联合他国", alliance_brief(s, "A"))
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 400))
        self.assertEqual([day(), day()], [1, 2])
        self.assertIn("剩1次行动", cabinet.countdown(s, "A"))
        self.assertIn("守住", cabinet.countdown(s, "C"))
        earliest = deepcopy(s)
        earliest["turn"] += 1
        finish(earliest)
        self.assertEqual(earliest["result"], {"winners": "BC", "reason": "联合称霸"})
        s["stars"][17]["owner"] = "A"
        self.assertEqual(day(), 0)
        self.assertIsNone(s["result"])
        s["stars"][17]["owner"] = "C"
        self.assertEqual(day(), 1)
        diplomacy(s, {"B": ["解 C"]}, {})
        diplomacy(s, {"B": ["盟 C"], "C": ["盟 B"]}, {})
        self.assertEqual(day(), 0)
        self.assertEqual(s["joint"]["since"], {"BC": s["turn"]})

    @patch("games.starorbit.simulation.world.RULESET", 16)
    def test_alliance_membership_resets_clock(self):
        s = start(42)
        s["allies"] = ["AB"]
        s["turn"] = 2
        finish(s)
        s["turn"] = 7
        s["allies"] = ["ABC"]
        finish(s)
        self.assertEqual(s["joint"]["since"], {"ABC": 7})
        s["turn"] = 8
        diplomacy(s, {"C": ["解 A"]}, {})
        finish(s)
        self.assertEqual(s["joint"]["since"], {"AB": 8})

    @patch("games.starorbit.simulation.world.RULESET", 16)
    def test_legacy_victory(self):
        s = start(42)
        s["ruleset"] = 15
        del s["joint"]
        s["allies"] = ["AB"]
        for x in s["stars"][:17]:
            x["owner"] = "AB"[x["id"] % 2]
        finish(s)
        finish(s)
        self.assertIsNone(s["result"])
        apart = deepcopy(s)
        diplomacy(apart, {"A": ["解 B"]}, {})
        finish(apart)
        self.assertEqual(apart["streak"], {})
        self.assertIsNone(apart["result"])
        finish(s)
        self.assertEqual(s["result"]["winners"], "AB")
        for x in apart["stars"][:17]:
            x["owner"] = "B"
        finish(apart)
        finish(apart)
        apart["stars"][2]["owner"] = None
        finish(apart)
        self.assertFalse(apart["streak"])
        apart["stars"][2]["owner"] = "B"
        for _ in range(3):
            finish(apart)
        self.assertEqual(apart["result"]["winners"], "B")
        s = start(4)
        for x in s["stars"]:
            x["owner"] = "D"
        upkeep(s)
        finish(s)
        self.assertEqual(s["result"]["winners"], "D")

    def test_ceasefires_are_not_battles(self):
        s = start(5)
        s["ruleset"] = 2  # Original ten quiet days in overtime.
        s["turn"] = 39
        s["quiet"] = 9
        s["wars"] = ["AB"]
        r = resolve(s, {"A": ["和 B"], "B": ["和 A"]})
        self.assertEqual(r["result"]["reason"], "加时僵局")
        r = resolve(s, {"A": ["盟 B"], "B": ["盟 A"]})
        self.assertEqual(r["quiet"], 0)

    def test_text_is_not_code(self):
        s = introduce(start(4), "AB")
        seq, mail, _bad = parse(s, "A", {"text": "信 B 我会攻击你；战 C"})
        self.assertEqual(seq, [])
        self.assertEqual(mail[0]["body"], "我会攻击你；战 C")
        seq, mail, _bad = parse(
            s, "A", {"text": "进 1 2 5\n战 B", "cut": True, "complete": "进 1 2 5"}
        )
        self.assertEqual(seq, ["进 1 2 5"])

    def test_overtime(self):
        s = start(4)
        s["ruleset"] = 2
        for _ in range(39):
            s = resolve(s, {})
        self.assertIsNone(s["result"])
        self.assertEqual(s["quiet"], 9)
        self.assertEqual(resolve(s, {})["result"]["reason"], "加时僵局")
        self.assertIsNone(resolve(s, {"A": ["进 1 2 3"]})["result"])


if __name__ == "__main__":
    unittest.main()
