"""Two victory paths and two-seat countries in new StarOrbit campaigns."""

import unittest

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import campaign
from games.starorbit.simulation import engine
from games.starorbit.simulation import world
from checks.test_first_contact import introduce


def game(seats="ABC"):
    return introduce(world.start(42, {
        "models": dict.fromkeys(seats, "openai|gpt-6-luna"),
        "style": "quality",
        "width": 7,
        "limit": 256,
    }), seats)


def eliminate(s, seat, victor):
    for star in s["stars"]:
        if star["owner"] == seat:
            star["owner"] = victor
    s["ships"] = [ship for ship in s["ships"] if ship["of"] != seat]
    return engine.resolve(s, {})


def research(s, seat, total):
    s["nations"][seat]["branches"] = list(campaign.BRANCHES)[:total]


JOIN = {"B": ["盟 C"], "C": ["盟 B"]}


class Federation(unittest.TestCase):
    def test_no_territory_win_or_diplomacy_shortcut(self):
        s = game()
        self.assertNotIn("joint", s)
        self.assertFalse(engine.resolve(s, {"B": ["盟 C"]})["allies"])
        for star in s["stars"]:
            if not star["owner"]:
                star["owner"] = "B"
        s = engine.resolve(s, JOIN)
        self.assertEqual(world.countries(s), ["A", "BC"])
        for _ in range(9):
            s = engine.resolve(s, {})
            self.assertFalse(s["streak"])
            self.assertIsNone(s["result"])
        self.assertEqual(len(world.owned(s, "B")), 20)
        self.assertEqual(eliminate(s, "A", "B")["result"],
                         {"winners": "BC", "reason": "军事统一"})

    def test_last_two_cannot_sign_directly_or_via_an_offer(self):
        for s in [game("AB"), eliminate(game(), "C", "A")]:
            self.assertEqual(world.countries(s), ["A", "B"])
            for orders, offers in [
                ({"A": ["盟 B"], "B": ["盟 A"]}, {}),
                ({"B": ["收 A1"]}, {"A1": ["A", "B", "盟", "盟"]}),
            ]:
                nxt = engine.resolve(s, orders, offers)
                self.assertFalse(nxt["allies"])
                self.assertIsNone(nxt["result"])
                self.assertTrue(any("最后两个" in e["text"] for e in nxt["events"]))
            self.assertEqual(eliminate(s, "B", "A")["result"],
                             {"winners": "A", "reason": "军事统一"})

    def test_two_commanders_share_current_sightings_until_split(self):
        s = game()
        home = str(s["nations"]["C"]["home"])
        self.assertNotIn(home, s["nations"]["B"]["known"])
        s = engine.resolve(s, JOIN)
        self.assertEqual(s["nations"]["B"]["known"][home]["source"], "C")
        self.assertEqual(s["nations"]["B"]["known"][home]["turn"], 1)
        s = engine.resolve(s, {"B": ["解 C"]})
        self.assertEqual(s["nations"]["B"]["known"][home]["turn"], 1)
        self.assertEqual(s["nations"]["C"]["known"][home]["turn"], 2)

    def test_two_pairs_never_collapse_into_one_country(self):
        s = game("ABCD")
        s = engine.resolve(s, {"A": ["联 BC"], "B": ["联 AC"], "C": ["联 AB"]})
        self.assertFalse(s["allies"])
        s = engine.resolve(s, {**JOIN, "A": ["盟 D"], "D": ["盟 A"]})
        self.assertEqual(world.countries(s), ["AD", "BC"])
        s = engine.resolve(s, {"A": ["盟 B"], "B": ["盟 A"]})
        self.assertEqual(world.countries(s), ["AD", "BC"])
        self.assertIsNone(s["result"])
        s = eliminate(s, "B", "D")
        self.assertEqual(world.countries(s), ["AD", "C"])
        self.assertIsNone(s["result"])
        s = engine.resolve(s, {"D": ["解 A"]})
        self.assertEqual(world.countries(s), ["A", "C", "D"])

    def test_science_requires_a_complete_tree_and_uninterrupted_lead(self):
        s = game()
        research(s, "A", 5)
        for _ in range(3):
            s = engine.resolve(s, {})
        self.assertIsNone(s["result"])
        research(s, "A", 6)
        research(s, "B", 4)
        for day in [1, 2]:
            s = engine.resolve(s, {})
            self.assertEqual(s["science"]["days"], day)
            self.assertIsNone(s["result"])
        research(s, "B", 5)
        s = engine.resolve(s, {})
        self.assertIsNone(s["result"])
        self.assertEqual(s["science"]["days"], 0)
        self.assertIn("银心阵列已开放", cabinet.countdown(s, "A"))
        self.assertIn("优先军事统一", cabinet.countdown(dict(s, ruleset=20), "A"))
        self.assertFalse(s["nations"]["A"]["progress"])
        s = eliminate(s, "B", "C")
        self.assertEqual(s["science"]["days"], 1)
        s = engine.resolve(s, {})
        self.assertIsNone(s["result"])
        self.assertEqual(engine.resolve(s, {})["result"],
                         {"winners": "A", "reason": "科技胜利"})

    def test_no_pooled_tech_or_inherited_countdown(self):
        s = game()
        research(s, "B", 3)
        s["nations"]["C"]["branches"] = list(campaign.BRANCHES)[3:]
        s = engine.resolve(s, JOIN)
        self.assertEqual(s["science"], {"days": 0, "levels": {"A": 0, "BC": 3}})
        research(s, "C", 6)
        research(s, "A", 4)
        s = engine.resolve(engine.resolve(s, {}), {})
        self.assertEqual(s["science"]["days"], 2)
        split = engine.resolve(s, {"C": ["解 B"]})
        self.assertIsNone(split["result"])
        self.assertEqual(split["science"]["days"], 1)
        joined = engine.resolve(split, JOIN)
        self.assertEqual(joined["science"]["days"], 1)
        self.assertEqual(engine.resolve(s, {})["result"],
                         {"winners": "BC", "reason": "科技胜利"})

    def test_no_score_win_on_deadline(self):
        s = game()
        s["turn"] = s["deadline"] - 3
        research(s, "A", 5)
        for _ in range(3):
            s = engine.resolve(s, {})
        self.assertGreater(s["influence"]["A"], s["influence"]["B"])
        self.assertEqual(s["result"], {"winners": "", "reason": "平局"})

    def test_military_brief_only_offers_multi_party_leagues_before_federations(self):
        s = game("ABCD")
        self.assertIn("联 其他成员字母", campaign.military_brief(dict(s, ruleset=16), "B"))
        for version in (17, 20, world.RULESET):
            with self.subTest(version=version):
                text = campaign.military_brief(dict(s, ruleset=version), "B")
                self.assertNotIn("联 其他成员字母", text)
                self.assertIn("建造须在今日开始时的己星进行", text)

    def test_every_decision_path_teaches_the_same_rules(self):
        s = engine.resolve(game(), JOIN)
        text = [brain.talk_prompt(s, "B"), brain.joint_prompt(s, "B"),
                brain.military(s, "B", []), cabinet.review(s, "B", [], {}, [])]
        for request in [
            agent.build_request(s, "B", "joint"), cabinet.request(s, "B"),
            cabinet.request(s, "B", target=150000), cabinet.dispatch(s, "B"),
        ]:
            self.assertNotIn("federate", [t["function"]["name"] for t in request.get("tools", [])])
            text.append(" ".join(m["content"] for m in request["messages"]))
        for prompt in text:
            self.assertIn(world.VICTORY, prompt)
            self.assertNotRegex(prompt, "领土胜|经济胜利|外交胜利|截止高分胜|独胜需|联 国串|联 其他国串")
        research(s, "C", 6)
        s = engine.resolve(s, {})
        self.assertIn("速追至5项", cabinet.countdown(s, "A"))
        self.assertIn("守住领地", cabinet.countdown(s, "B"))
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 300))
