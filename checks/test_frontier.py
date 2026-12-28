"""Boundary rules and command packets, without providers."""

import unittest
from copy import deepcopy
from unittest.mock import Mock

from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import campaign
from games.starorbit.simulation import frontier
from games.starorbit.ai import strategy
from games.starorbit.simulation.engine import resolve
from checks.test_first_contact import introduce
from games.starorbit.simulation.world import fleet, observe, owned, start


class Frontier(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "style": "quality",
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "limit": 256,
        }
        self.s = start(12252, self.cfg)

    def test_symmetric_veins_and_link_bonus(self):
        s = self.s
        self.assertEqual(
            [x["id"] for x in s["stars"] if x.get("vein")], [5, 11, 17, 23]
        )
        for i in [5, 11]:
            s["stars"][i]["owner"] = "A"
        s = resolve(s, {})
        self.assertEqual(frontier.mines(s, "A"), [5])
        self.assertEqual(s["nations"]["A"]["income"][2], 8)
        self.assertEqual(s["influence"]["A"], 12)

    def test_cannot_rush_research_or_win_behind_closed_borders(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        s = self.s
        n = s["nations"]["A"]
        n["bank"] = [1000] * 3
        for i in [5, 6, 11]:
            s["stars"][i]["owner"] = "A"
        self.assertEqual(set(strategy.preflight(s, "A", ["科 导弹", "科 激光"])), {1})
        s = resolve(s, {"A": ["科 导弹", "科 激光"]})
        self.assertEqual(s["nations"]["A"]["branches"], ["导弹"])
        self.assertFalse(strategy.preflight(s, "A", ["科 激光"]))
        for name in ["激光", "护盾", "隐身", "航母", "跃迁"]:
            s = resolve(s, {"A": ["科 " + name]})
        self.assertEqual(s["nations"]["A"]["progress"], {"科技胜利": 1})
        cut = deepcopy(s)
        cut["stars"][6]["owner"] = None
        self.assertEqual(resolve(cut, {})["nations"]["A"]["progress"], {})
        self.assertEqual(resolve(resolve(s, {}), {})["result"]["reason"], "科技胜利")

    def test_sabotage_and_counterspy(self):
        s = self.s
        s["stars"][11]["owner"] = "B"
        s["stars"][6]["owner"] = "A"
        observe(s)
        s = resolve(s, {"A": ["谍 11 渗透"]})
        self.assertEqual(frontier.mines(s, "B"), [11])
        guarded = resolve(s, {"B": ["谍 11 反谍"], "A": ["谍 11 破坏"]})
        self.assertEqual(frontier.mines(guarded, "B"), [11])
        for day in range(3):
            s = resolve(s, {"A": ["谍 11 破坏"]} if not day else {})
            self.assertEqual(frontier.mines(s, "B"), [])
        self.assertEqual(frontier.mines(resolve(s, {}), "B"), [11])

    def test_war_objective_and_guaranteed_truce(self):
        s = self.s
        s["stars"][5]["owner"] = "B"
        s["pacts"]["AB"] = "互"
        observe(s)
        seq = ["战 B 5", "进 1 5 3 集火"]
        self.assertFalse(strategy.preflight(s, "A", seq))
        s = resolve(s, {"A": seq})
        self.assertEqual(s["stars"][5]["owner"], "A")
        self.assertFalse(s["wars"] or s["objectives"])
        for i in range(3):
            s = resolve(s, {"B": ["战 A", "解 A"]})
            self.assertFalse(s["wars"])
            self.assertEqual(len([e for e in s["events"] if e["kind"] == "invalid"]), 2)
        self.assertFalse(s["truces"])
        self.assertEqual(resolve(s, {"B": ["战 A"]})["wars"], ["AB"])

    def test_conditional_peace_is_atomic(self):
        s = introduce(self.s, "AB")
        s["wars"] = ["AB"]
        s["stars"][8]["owner"] = "B"

        def accept(give, take):
            return resolve(s, {"B": ["收 A1"]}, {"A1": ["A", "B", give, take]})

        self.assertTrue(accept("和", "矿900")["wars"])
        self.assertEqual(accept("和", "星8")["stars"][8]["owner"], "A")
        paid = accept("能12", "和")
        self.assertEqual(
            paid["nations"]["A"]["bank"][1], 65 - 12 + paid["nations"]["A"]["income"][1]
        )
        self.assertFalse(paid["wars"])
        vassal = accept("和", "属")
        for _ in range(4):
            vassal = resolve(vassal, {})
            self.assertTrue(any(e["kind"] == "tribute" for e in vassal["events"]))
        self.assertFalse(vassal["truces"])
        self.assertFalse(
            any(e["kind"] == "tribute" for e in resolve(vassal, {})["events"])
        )

    def test_deadline_and_precedence(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        self.s["turn"] = 35
        self.assertEqual(resolve(self.s, {})["result"]["reason"], "影响力平局")
        self.s["stars"][2]["owner"] = "C"
        self.assertEqual(
            resolve(self.s, {"A": ["科 激光"]})["result"],
            {"reason": "影响力胜利", "winners": "A"},
        )
        self.s["nations"]["A"]["branches"] = list(campaign.BRANCHES)
        for i in (5, 6, 11):
            self.s["stars"][i]["owner"] = "A"
        self.s["nations"]["A"]["progress"] = {"科技胜利": 2}
        self.assertEqual(resolve(self.s, {})["result"]["reason"], "科技胜利")

    def test_hidden_fleet_and_treaty_never_change_prompt(self):
        s = self.s
        before = cabinet.packet(s, "A")
        s["pacts"]["BC"] = "密"
        s["nations"]["B"]["plan"] = "暗号月亮"
        s["stars"][11]["owner"] = "D"
        s["stars"][11]["offline"] = 5
        fleet(s, "C")[0]["at"] = 11
        self.assertEqual(before, cabinet.packet(s, "A"))
        self.assertLess(len(before), 2100)
        for i in s["stars"][1]["links"]:
            s["stars"][i]["owner"] = "B"
        observe(s)
        self.assertIn("没有已确认", cabinet.packet(s, "A"))
        self.assertEqual(owned(s, "A"), [1])

    def test_command_review_repairs_and_cached_replay(self):
        introduce(self.s, "AB")
        commands = {c: {"text": "计划 守备\n说明 邻国扩张\n待"} for c in "ABCD"}
        commands["A"]["text"] = "计划 抢占晶脉\n造 1 12\n进 1 5 3\n盟 B\n信 B 私下协商"
        ai = Mock()
        ai.batch.side_effect = [
            commands,
            {"B": {"text": "收 A1"}},
            {"A": {"text": "造 1 1"}},
        ]
        s, t = brain.turn(self.s, self.cfg, ai)
        self.assertEqual(s["allies"], ["AB"])
        self.assertTrue(t["A"]["repaired"])
        self.assertEqual(t["A"]["orders"], ["造 1 1", "进 1 5 3"])
        self.assertEqual(s["nations"]["C"]["rationale"]["text"], "邻国扩张")
        self.assertEqual(
            [list(x.args[0]) for x in ai.batch.call_args_list],
            [list("ABCD"), ["B"], ["A"]],
        )
        self.assertLess(len(ai.batch.call_args.args[0]["A"]), 500)
        saved = {
            p: {c: r[p] for c, r in t.items() if p in r}
            for p in ("command", "confirm", "retry")
        }
        self.assertEqual((s, t), brain.turn(self.s, self.cfg, None, saved=saved))
        del saved["command"]["C"]
        resume = Mock()
        resume.batch.return_value = {"C": commands["C"]}
        self.assertEqual((s, t), brain.turn(self.s, self.cfg, resume, saved=saved))
        self.assertEqual(list(resume.batch.call_args.args[0]), ["C"])

    def test_quiet_day_reuses_orders(self):
        commands = {c: {"text": "计划 建设\n科 导弹\n明日 科 航母"} for c in "ABCD"}
        s, _ = brain.turn(self.s, self.cfg, None, saved={"command": commands})
        s, t = brain.turn(s, self.cfg, None)
        self.assertTrue(all("executed" in r for r in t.values()))
        self.assertEqual(s["nations"]["B"]["branches"], ["导弹", "航母"])

    def test_routed_turn_is_one_tool_with_unambiguous_fields(self):
        from games.starorbit.ai import agent

        req = cabinet.request(self.s, "D")
        self.assertEqual(len(req["tools"]), 1)
        fields = req["tools"][0]["function"]["parameters"]["properties"]
        lanes = fields["moves"]["items"]["properties"]["route"]["enum"]
        self.assertIn("19>23", lanes)
        self.assertNotIn("19>2", lanes)
        out = agent.tool_calls_to_dsl(
            [
                {
                    "name": "submit_turn",
                    "arguments": {
                        "nick": "星海幽影",
                        "color": "宝蓝",
                        "goal": "争取晶脉",
                        "basis": "北面有空星",
                        "research": "导弹",
                        "orders": ["造 19 1", "信 B 不会开战\n战 A"],
                        "moves": [{"route": "19>23", "ships": 2, "tactic": "突击"}],
                    },
                }
            ],
            phase="command",
        )
        saved = {c: {"text": "待"} for c in "ABC"}
        saved["D"] = {"text": out}
        s, t = brain.turn(self.s, self.cfg, None, saved={"command": saved})
        self.assertEqual(s["nations"]["D"]["nick"], "星海幽影")
        self.assertFalse(s["wars"])
        self.assertEqual(t["D"]["orders"], ["科 导弹", "造 19 1", "进 19 23 2 突击"])
        self.assertEqual(len(fleet(s, "D", 23)), 2)

    def test_alt_names_and_already_active_policies(self):
        saved = {
            c: {"text": f"{c}国 玄垒 白银\n研 导弹\n明 日造 {n['home']} 1"}
            for c, n in self.s["nations"].items()
        }
        s, t = brain.turn(self.s, self.cfg, None, saved={"command": saved})
        self.assertTrue(
            all(
                n["nick"] == "玄垒" and n["branches"] == ["导弹"]
                for n in s["nations"].values()
            )
        )
        self.assertFalse(any(r["bad"] for r in t.values()))
        self.assertTrue(s["nations"]["A"]["standing"])
        s, t = brain.turn(s, self.cfg, None, saved={"command": saved})
        self.assertEqual(t["B"]["unchanged"], ["科 导弹"])
        self.assertFalse(t["B"].get("retry"))

    def test_protected_routes_and_disclosed_zero_shipyards(self):
        s = self.s
        s["stars"][2]["owner"] = "A"
        s["stars"][3]["owner"] = "B"
        s["pacts"] = {"AB": "互"}
        s["truces"] = {"AB": {"until": 3, "payer": ""}}
        observe(s)
        request = cabinet.request(s, "A")
        routes = request["tools"][0]["function"]["parameters"]["properties"]["moves"][
            "items"
        ]["properties"]["route"]["enum"]
        self.assertNotIn("1>3", routes)
        self.assertIn("1>2", routes)
        self.assertIn("2A 0舰", request["messages"][1]["content"])
        self.assertIn("5空◆", request["messages"][1]["content"])

    def test_named_construction_alias_preserves_communications(self):
        from games.starorbit.ai import agent

        args = {
            "orders": [
                "造 20 标准 1",
                "造 20 2 标准",
                "信 B 造 20 标准 1",
                "研究 激光",
                "制裁 D",
            ]
        }
        result = agent.tool_calls_to_dsl(
            [{"name": "submit_turn", "arguments": args}], phase="command"
        )
        self.assertEqual(
            result.splitlines(),
            [
                "造 20 1 标准",
                "造 20 2 标准",
                "信 B 造 20 标准 1",
                "科 激光",
                "议 制裁 D",
            ],
        )
