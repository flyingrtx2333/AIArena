"""Long-term diplomacy and the late-research trade-off in new campaigns."""

import unittest
from copy import deepcopy

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import campaign
from games.starorbit.simulation import frontier
from games.starorbit.ai import strategy
from games.starorbit.simulation.engine import resolve
from games.starorbit.simulation.world import record_contacts, start


class Commerce(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "limit": 256,
            "style": "quality",
        }
        self.s = start(12252, self.cfg)
        for d in "BC":
            i = str(self.s["nations"][d]["home"])
            self.s["nations"]["A"]["known"][i] = deepcopy(
                self.s["nations"][d]["known"][i]
            )
        record_contacts(self.s, "A", self.s["nations"]["A"])
        self.offers = {"A1": ["A", "B", "商矿8", "商晶3"]}
        self.accept = {"B": ["收 A1"]}

    def test_distant_traders_need_first_contact(self):
        fresh = start(12252, self.cfg)
        self.assertNotIn("可提商约国", cabinet.packet(fresh, "A"))
        self.assertFalse(resolve(fresh, self.accept, self.offers).get("contracts"))
        s, events, offers = brain.open_round(fresh, {"A": {"text": "商 B 矿8 晶3"}})
        self.assertFalse(offers)
        self.assertIn("未探明", events[0]["text"])
        self.assertEqual(brain.open_round(fresh, {})[0], s)
        self.assertEqual(fresh, start(12252, self.cfg))

    def test_sign_delivery_maturity_and_replay(self):
        cmd = agent.tool_calls_to_dsl(
            [
                {
                    "name": "submit_turn",
                    "arguments": {
                        "nick": "长夜",
                        "color": "白银",
                        "motto": "将故乡带向群星",
                        "orders": ["商 B 矿8 晶3"],
                    },
                }
            ],
            phase="command",
        )
        saved = {
            "command": {c: {"text": cmd if c == "A" else "待"} for c in "ABCD"},
            "confirm": {"B": {"text": "收 A1"}},
        }
        s, t = brain.turn(self.s, self.cfg, None, saved=saved)
        self.assertEqual((s, t), brain.turn(self.s, self.cfg, None, saved=saved))
        self.assertIn("将故乡带向群星", cabinet.packet(s, "A"))
        self.assertFalse(t["A"]["bad"])
        self.assertIn("商约余2日", cabinet.packet(s, "B"))
        self.assertNotIn("商约余", cabinet.packet(s, "C"))
        self.assertNotIn("将故乡", cabinet.packet(s, "C"))
        self.assertEqual(s["pacts"]["AB"], "互")
        self.assertEqual(s["exchanges"], {"AB": [1]})
        self.assertEqual(s["nations"]["A"]["partners"], [])
        self.assertEqual(s["nations"]["A"]["bank"], [69, 72, 23])
        s = resolve(s, {})
        self.assertEqual(s["nations"]["B"]["partners"], ["A"])
        s = resolve(s, {})
        self.assertEqual(s["contracts"], {})
        self.assertEqual(s["exchanges"], {"AB": [1, 2, 3]})
        self.assertFalse(any(e["kind"] == "trade" for e in resolve(s, {})["events"]))

    def test_breach_cancels_future_legs(self):
        s = resolve(self.s, self.accept, self.offers)
        for order in ("战 A", "解 A"):
            ended = resolve(s, {"B": [order]})
            self.assertFalse(ended["contracts"] or ended["exchanges"])
            self.assertTrue(any(e.get("relation") == "中止" for e in ended["events"]))
            self.assertFalse(any(e["kind"] == "trade" for e in ended["events"]))
            self.assertFalse(ended["nations"]["A"]["partners"])

    def test_no_free_energy_no_cross_funding(self):
        self.s["nations"]["B"]["bank"][2] = 0
        before = resolve(self.s, {})
        failed = resolve(self.s, self.accept, self.offers)
        for c in "AB":
            self.assertEqual(before["nations"][c]["bank"], failed["nations"][c]["bank"])
        self.assertFalse(failed["contracts"] or failed["exchanges"])
        self.assertFalse(frontier.valid_goods("矿0", "能8"))
        self.assertFalse(frontier.valid_goods("矿8", "矿9"))
        self.assertFalse(frontier.valid_goods("晶三", "能8"))
        self.s["nations"]["A"]["bank"][0] = 1
        self.s["nations"]["B"]["bank"][2] = 10
        s = resolve(
            self.s,
            {"B": ["收 A1"], "C": ["收 A2"]},
            dict(self.offers, A2=["A", "C", "商矿8", "商能8"]),
        )
        self.assertEqual(len(s["contracts"]), 1)
        self.assertEqual(s["nations"]["A"]["bank"][0], 0)

    def test_protection_and_no_secret_disclosure(self):
        self.s["wars"] = ["AB"]
        self.assertFalse(resolve(self.s, self.accept, self.offers).get("contracts"))
        self.s["wars"] = []
        self.s["pacts"]["AB"] = "密"
        s = resolve(self.s, self.accept, self.offers)
        self.assertEqual(s["pacts"]["AB"], "密")
        self.assertNotIn("三日商约", cabinet.packet(s, "C"))
        self.assertIn("三日商约", cabinet.review(s, "B", [], self.offers, []))
        self.assertFalse(
            resolve(self.s, dict(self.accept, A=["战 B"]), self.offers).get("contracts")
        )

    def test_coalition_rivals_can_cut_off_diplomatic_win(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        signed = resolve(
            self.s,
            {"B": ["收 A1"], "C": ["收 A2"]},
            dict(self.offers, A2=["A", "C", "商能8", "商矿8"]),
        )
        s = resolve(signed, {})
        self.assertEqual(s["nations"]["A"]["progress"], {"外交胜利": 1})
        s = resolve(s, {})
        self.assertEqual(resolve(s, {})["result"]["reason"], "外交胜利")
        self.assertFalse(resolve(s, {"C": ["解 A"]})["result"])

    def test_real_price_visible_and_used_only_in_new_games(self):
        n = self.s["nations"]["A"]
        n.update(branches=["导弹", "护盾", "航母", "跃迁"], bank=[24, 18, 24])
        self.assertEqual(
            campaign.affordable_research(n, self.s), {"激光": [24, 18, 24]}
        )
        self.assertIn("[24, 18, 24]", cabinet.packet(self.s, "A"))
        self.assertTrue(strategy.preflight(self.s, "A", ["科 激光", "造 1 1"]))
        old = deepcopy(self.s)
        old["ruleset"] = 4
        self.assertFalse(strategy.preflight(old, "A", ["科 激光", "造 1 1"]))
        n["branches"].append("激光")
        self.assertEqual(campaign.research_price(self.s, n, "隐身"), [40, 30, 48])
        self.assertNotIn(
            "research",
            cabinet.request(self.s, "A")["tools"][0]["function"]["parameters"][
                "properties"
            ],
        )

    def test_three_supplied_trade_ports_can_be_blockaded(self):
        s = self.s
        s["nations"]["A"]["bank"] = [500] * 3
        for x in s["stars"]:
            if x["id"] in (0, 2, 3, 4, 5, 6, 9, 10, 11, 22, 24):
                x.update(owner="A", linked=True)
        s["stars"][1].update(works=[{"name": "能源", "stats": [5, 5, 0]}])
        base = resolve(s, {})
        self.assertGreater(sum(base["nations"]["A"]["income"]), 100)
        self.assertFalse(base["nations"]["A"]["progress"])
        s["ruleset"] = 5
        self.assertEqual(resolve(s, {})["nations"]["A"]["progress"], {"经济胜利": 1})
        s["ruleset"] = 6
        s = resolve(s, {"A": ["治 1 贸易", "治 2 贸易", "治 3 贸易"]})
        for day in range(2, 7):
            s = resolve(s, {})
        self.assertEqual(frontier.ports(s, "A"), [1, 2, 3])
        self.assertEqual(s["nations"]["A"]["progress"], {"经济胜利": 1})
        self.assertFalse(resolve(s, {"A": ["治 2 工业"]})["nations"]["A"]["progress"])
        self.assertEqual(resolve(resolve(s, {}), {})["result"]["reason"], "经济胜利")

    def test_only_confirmed_interception_and_exact_movement(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        from games.starorbit.simulation.world import observe

        s = self.s
        for i in (2, 7):
            s["stars"][i].update(owner="B", focus="贸易", population=3, morale=80)
        observe(s)
        s["nations"]["B"]["progress"] = {"经济胜利": 2}
        warning = cabinet.countdown(s, "A")
        self.assertIn("商港2敌", warning)
        self.assertNotIn("商港7敌", warning)
        self.assertNotIn(
            "1>2今可派", cabinet.countdown(dict(s, truces={"AB": {}}), "A")
        )
        for line in ["进 2 起 5 7 突击", "进 起 2 终 5 7 突击", "进 2 至 5 7 突击"]:
            self.assertEqual(brain.normalize(line, s, "A"), "进 2 5 7 突击")
        self.assertEqual(
            brain.normalize("进 2 起 5 7 突击", dict(s, ruleset=5), "A"),
            "进 2 起 5 7 突击",
        )
        self.assertEqual(
            brain.normalize("信 B 进 2 起 5 7 突击", s, "A"), "信 B 进 2 起 5 7 突击"
        )

    def test_burst_does_not_crowd_out_a_move_or_change_schedule(self):
        commands = (
            "造 1 3 [标准]\n" * 11
            + "进 1>2 3 突击\n进 1 2 3 突击\ntomorrow 造 1 3\n明日 造 1 3 标准\n后日 造 1 3"
        )
        saved = {
            "command": {c: {"text": commands if c == "A" else "待"} for c in "ABCD"}
        }
        state, trace = brain.turn(self.s, self.cfg, None, saved=saved)
        self.assertEqual(trace["A"]["orders"], ["造 1 3 标准", "进 1 2 3 突击"])
        self.assertEqual(len(trace["A"]["duplicates"]), 12)
        self.assertFalse(trace["A"]["bad"])
        self.assertEqual(
            state["nations"]["A"]["standing"]["days"], [["造 1 3"], ["造 1 3"]]
        )
        self.assertEqual(state["stars"][2]["owner"], "A")
        self.assertEqual(
            brain.normalize("造 己星 1 标准舰 2", self.s, "A"), "造 1 2 标准"
        )
        self.assertEqual(
            brain.normalize("进 1>2 3 突击", dict(self.s, ruleset=6), "A"),
            "进 1>2 3 突击",
        )
        self.assertEqual(
            brain.normalize("信 B 进 1>2 3 突击", self.s, "A"), "信 B 进 1>2 3 突击"
        )

    def test_different_strengths_and_tactics_are_separate(self):
        trace = {}
        raw = {"text": "造 1 1\n造 1 2\n进 1 2 1 突击\n进 1 2 1 侦察\n进 1 3 1 突击"}
        self.assertEqual(brain.unique_commands(self.s, "A", raw, trace), raw)
        self.assertFalse(trace)
