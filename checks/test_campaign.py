"""Campaign orders are deterministic and scoped to one empire's observations."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.simulation import campaign
from aiarena.models import connections
from games.starorbit.ai import grammar
from games.starorbit.ai import inference as provider
from games.starorbit.ai import strategy
from games.starorbit.simulation.engine import resolve, visible
from checks.test_first_contact import introduce
from games.starorbit.simulation.world import fleet, order_limit, start


class CampaignTests(unittest.TestCase):
    def setUp(self):
        self.s = start(12252, {"models": dict.fromkeys("ABCD", "local"), "width": 4})

    def test_assets_and_fog(self):
        s = resolve(self.s, {"A": ["建 1 基地 2 1 3"]})
        q = agent.run_query_tool(s, "A", {}, "inspect_star", {"star_id": 1})
        self.assertEqual(q["facilities"], [{"name": "基地", "stats": [2, 1, 3]}])
        self.assertTrue(q["supplied"])
        self.assertEqual(len(q["units"]), 5)
        self.assertEqual(q["guard"], s["stars"][1]["guard"])
        self.assertNotIn(
            "facilities",
            agent.run_query_tool(s, "B", {}, "inspect_star", {"star_id": 1}),
        )
        self.assertNotIn(
            "基地", json.dumps(agent._empire_state(s, "B"), ensure_ascii=False)
        )

    def test_named_wing_and_selection(self):
        commands = ["编 远征 集火 3,5", "调 远征 2", "进 1 3 1 4"]
        self.assertFalse(strategy.preflight(self.s, "A", commands))
        s = resolve(self.s, {"A": commands + ["进 1 4 1 3"]})
        self.assertEqual(
            [(f["id"], f["tactic"]) for f in fleet(s, "A", 2)],
            [(3, "集火"), (5, "集火")],
        )
        self.assertEqual([f["id"] for f in fleet(s, "A", 3)], [4])
        self.assertEqual(sum(e["kind"] == "invalid" for e in s["events"]), 1)
        self.assertTrue(strategy.preflight(self.s, "A", ["编 甲 防御 1,1"]))
        self.assertTrue(strategy.preflight(self.s, "A", ["编 甲 防御 6"]))
        self.assertTrue(strategy.preflight(self.s, "A", ["进 1 2 2 1"]))

    def test_withdrawal_and_fire(self):
        s = self.s
        s["stars"][2]["owner"] = "B"
        s["ships"] = [f for f in s["ships"] if f["of"] != "B" or f["id"] == 6]
        enemy = fleet(s, "B")[0]
        enemy.update(at=2, stats=[5, 3, 2, 4, 1])
        played = resolve(s, {"A": ["编 警戒 撤退 1", "调 警戒 2"]})
        self.assertTrue(any(e["kind"] == "retreat" for e in played["events"]))
        self.assertEqual(len(fleet(played, "A", 1)), 5)
        self.assertEqual(played["stars"][2]["owner"], "B")
        self.assertEqual(fleet(s, "A")[0]["hp"], 15)
        attack = resolve(s, {"A": ["进 1 2 1 1"]})
        self.assertEqual(len(fleet(attack, "A")), 4)

    def test_limit_applies_to_preview_parser_and_settlement(self):
        for i in (2, 3):
            self.s["stars"][i]["owner"] = "A"
        self.assertEqual(order_limit(self.s, "A"), 9)
        cmds = ["探 1"] * 10
        self.assertFalse(
            agent.run_query_tool(self.s, "A", {}, "preview_orders", {"orders": cmds})[
                "valid"
            ]
        )
        orders, _, bad = brain.parse(self.s, "A", {"text": "\n".join(cmds)})
        self.assertEqual(len(orders), 9)
        self.assertEqual(len(bad), 1)
        s = resolve(self.s, {"A": cmds})
        self.assertEqual(sum(e["kind"] == "scan" for e in s["events"]), 9)

    def test_nonaggression_passage_secret_and_breach(self):
        introduce(self.s, "AB")
        self.s["stars"][2]["owner"] = "B"
        s = resolve(self.s, {"A": ["互 B", "进 1 2 1"], "B": ["互 A"]})
        self.assertFalse(fleet(s, "A", 2))
        self.assertFalse(s["wars"])
        s = resolve(s, {"A": ["通 B", "进 1 2 1"], "B": ["通 A"]})
        self.assertEqual(s["stars"][2]["owner"], "B")
        self.assertEqual(len(fleet(s, "A", 2)), 1)
        self.assertNotIn("AB", s["wars"])
        s = resolve(s, {"B": ["收 A1"]}, {"A1": ["A", "B", "密", "密"]})
        secret = next(e for e in s["events"] if e["kind"] == "pact")
        self.assertFalse(visible(s, "C", secret))
        self.assertNotIn("AB", agent._empire_state(s, "C")["pacts"])
        self.assertEqual(s["nations"]["A"]["known"]["5"]["source"], "B")
        self.assertNotIn("AB", s["allies"])
        s = resolve(s, {"A": ["战 B"]})
        self.assertIn("AB", s["wars"])
        self.assertNotIn("AB", s["pacts"])
        strategy.remember(s, "B")
        self.assertEqual(s["nations"]["B"]["trust"]["A"], -4)
        self.assertEqual(
            agent._empire_state(s, "B")["diplomatic_memory"]["A"]["毁约"], 1
        )

    def test_aid_is_private_and_persistent(self):
        introduce(self.s, "AB")
        s = resolve(self.s, {"B": ["收 A1"]}, {"A1": ["A", "B", "晶5", "无"]})
        for c in s["nations"]:
            strategy.remember(s, c)
        self.assertEqual(s["nations"]["B"]["trust"]["A"], 2)
        self.assertNotIn("trust", s["nations"]["C"])

    def test_unanimous_federation_exit(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        votes = {"A": ["联 BC"], "B": ["联 AC"], "C": ["联 AB"]}
        self.assertEqual(resolve(self.s, dict(list(votes.items())[:2]))["allies"], [])
        s = resolve(self.s, votes)
        self.assertEqual(s["allies"], ["ABC"])
        s = resolve(s, {"A": ["战 C"]})
        self.assertEqual(s["allies"], ["BC"])
        self.assertEqual(s["wars"], ["AC"])

    def test_research_colony_and_alternate_victories(self):
        self.s["ruleset"] = 2  # Legacy science race allowed multiple unlocks per day.
        self.assertTrue(strategy.preflight(self.s, "A", ["科 航母"]))
        for i in (2, 3):
            self.s["stars"][i]["owner"] = "A"
        self.s["nations"]["A"]["bank"] = [200] * 3
        s = resolve(
            self.s, {"A": ["科 " + x for x in campaign.BRANCHES] + ["治 1 科研"]}
        )
        self.assertEqual(s["nations"]["A"]["progress"]["科技胜利"], 1)
        self.assertIsNone(s["result"])
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["result"], {"winners": "A", "reason": "科技胜利"})
        self.assertEqual(s["stars"][1]["population"], 2)
        self.assertEqual(s["stars"][1]["focus"], "科研")
        self.s.pop("ruleset")  # Legacy replay.
        s = resolve(self.s, {c: ["议 推举 B"] for c in "ACD"})
        cancel = resolve(s, {"C": ["议 科研共享"]})
        self.assertNotIn("外交胜利", cancel["nations"]["B"]["progress"])
        self.assertEqual(
            resolve(resolve(s, {}), {})["result"],
            {"winners": "B", "reason": "外交胜利"},
        )

    def test_economic_path_and_council(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        s = self.s
        for i in [2, 3, 4, 0, 16]:
            s["stars"][i]["owner"] = "A"
        for i in (1, 2, 3):
            s["stars"][i].update(focus="贸易", population=3, morale=70)
        s["nations"]["A"]["bank"] = [150] * 3
        s["stars"][1]["works"] = [
            {"name": "工业园", "stats": [5, 5, 0]} for _ in range(10)
        ]
        s = resolve(s, {c: ["议 制裁 B"] for c in "ACD"})
        self.assertEqual(s["council"]["law"], "制裁 B")
        self.assertEqual(
            s["nations"]["B"]["bank"][0], 60 + s["nations"]["B"]["income"][0]
        )
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["result"], {"winners": "A", "reason": "经济胜利"})

    def test_espionage_is_deferred_and_countered(self):
        self.s["stars"][2]["owner"] = "B"
        s = resolve(self.s, {"B": ["建 2 堡垒 1 1 1", "研 先锋 1 1 1 1 1"]})
        self.assertTrue(strategy.preflight(s, "A", ["谍 2 破坏"]))
        s = resolve(s, {"A": ["谍 2 渗透"]})
        prev = deepcopy(s)
        self.assertFalse(strategy.preflight(s, "A", ["谍 2 破坏"]))
        self.assertEqual(prev, s)
        blocked = resolve(s, {"A": ["谍 2 破坏"], "B": ["谍 2 反谍"]})
        self.assertTrue(blocked["stars"][2]["works"])
        self.assertFalse(resolve(s, {"A": ["谍 2 破坏"]})["stars"][2]["works"])
        self.assertIn("先锋", resolve(s, {"A": ["谍 2 窃取"]})["nations"]["A"]["tech"])
        misled = resolve(s, {"A": ["谍 2 误导"]})
        self.assertTrue(agent._empire_state(misled, "B")["unverified"])
        self.assertFalse(agent._empire_state(misled, "C")["unverified"])

    def test_adapter_and_lan_grammar(self):
        calls = [
            {
                "name": "form_wing",
                "arguments": {"name": "长 风", "tactic": "集火", "ship_ids": [2, 5]},
            },
            {"name": "move_wing", "arguments": {"name": "长 风", "to_star": 2}},
            {"name": "research_branch", "arguments": {"branch": "导弹"}},
        ]
        commands = agent.tool_calls_to_dsl(calls).splitlines()
        self.assertEqual(commands, ["编 长风 集火 2,5", "调 长风 2", "科 导弹"])
        self.assertFalse(strategy.preflight(self.s, "A", commands))
        rule = grammar.lan_orders(grammar.spec(self.s, "A", "orders"), True)
        self.assertIn("导弹", rule)
        self.assertNotIn("航母", rule)
        ai = provider.Inference()
        ai.publish = lambda _c, _s: None
        ai.style = "quality"
        with patch.dict(
            connections.profiles, {"lan-test": {"gbnf": True, "models": ["q"]}}
        ):
            self.assertTrue(ai.constrained_lan("lan-test|q"))
            self.assertFalse(ai.constrained_lan("openai|gpt-6-luna"))

    def test_luna_accepts_native_tools(self):
        response = {
            "choices": [{"message": {"content": "待"}, "finish_reason": "stop"}]
        }
        with patch.object(connections, "call", return_value=response) as send:
            connections.chat(
                "openai",
                "",
                "gpt-6-luna",
                "",
                128,
                tools=agent.tools_for(self.s, "A", "action"),
            )
        payload = send.call_args.args[2]
        self.assertTrue(payload["tools"])
        self.assertEqual(payload["reasoning_effort"], "low")

    def test_events_and_repairs_are_reproducible(self):
        s = self.s
        s["ruleset"] = 17  # Legacy saves retain the simultaneous day-six anomaly.
        for _ in range(5):
            s = resolve(s, {})
        a, b = resolve(s, {}), resolve(s, {})
        self.assertEqual(a, b)
        self.assertEqual(sum(e["kind"] == "anomaly" for e in a["events"]), 4)
        seq = ["进 1 2 1", "造 2 1"]
        self.assertEqual(
            strategy.repair(s, "A", seq, {1: "非法"}, ["造 1 2", "进 1 2 1"]),
            ["进 1 2 1", "造 1 2"],
        )

    def test_preview_shows_balance_after_valid_orders(self):
        old = deepcopy(self.s)
        result = agent.run_query_tool(
            self.s,
            "A",
            {},
            "preview_orders",
            {"orders": ["造 1 5", "造 1 5", "进 1 2 1"]},
        )
        self.assertFalse(result["valid"])
        self.assertEqual(result["remaining_mineral_energy_crystal"], [20, 53, 18])
        self.assertEqual(self.s, old)
        self.assertIn("独赢", agent.system_prompt("action"))

    def test_overtime_keeps_majority_race_alive(self):
        self.s.update(turn=39, quiet=9)
        self.s.pop("ruleset")  # Legacy replay.
        s = resolve(self.s, {c: ["议 推举 A"] for c in "ABC"})
        self.assertIsNone(s["result"])
        s = resolve(resolve(s, {}), {})
        self.assertEqual(s["result"], {"winners": "A", "reason": "外交胜利"})

    def test_council_cannot_award_a_solo_win(self):
        s = self.s
        s["council"] = {"ballots": dict.fromkeys("ABCD", "推举 A"), "law": "推举 A"}
        for _ in range(4):
            s = resolve(s, {c: ["议 推举 A"] for c in "ABCD"})
            self.assertIsNone(s["result"])
            self.assertFalse(s["council"]["ballots"])
            self.assertFalse(s["council"].get("law"))
            self.assertEqual(sum(e["kind"] == "invalid" for e in s["events"]), 4)
        introduce(s, "ABC")
        s = resolve(s, {c: ["议 救援 A"] for c in "ABC"})
        self.assertEqual(s["council"]["law"], "救援 A")
        self.assertFalse(resolve(s, {"B": ["议 弃权"]})["council"]["law"])
        self.assertNotIn(
            "推举", grammar.lan_orders(grammar.spec(s, "A", "orders"), True)
        )
        self.assertNotIn("推举", str(agent.tools_for(s, "A", "action")))

    def test_diplomatic_victory_needs_two_trade_days_and_three_days_ahead(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        s = self.s
        s["allies"] = ["AB"]
        s["pacts"] = {"AC": "通"}
        offers = {"A1": ["A", "B", "矿8", "能8"], "A2": ["A", "C", "矿8", "晶3"]}
        orders = {"B": ["收 A1"], "C": ["收 A2"]}
        one = resolve(s, orders, offers)
        self.assertEqual(one["diplomacy"]["counts"]["A"], 0)
        two = resolve(one, orders, offers)
        self.assertEqual(two["nations"]["A"]["partners"], ["B", "C"])
        self.assertEqual(two["nations"]["A"]["progress"], {"外交胜利": 1})
        three = resolve(two, {})
        self.assertIsNone(three["result"])
        self.assertEqual(
            resolve(three, {})["result"], {"winners": "A", "reason": "外交胜利"}
        )
        broken = resolve(three, {"A": ["解 C"]})
        self.assertFalse(broken["nations"]["A"]["progress"])
        self.assertNotIn("AC", broken["exchanges"])
        self.assertFalse(resolve(three, {"D": ["战 A"]})["nations"]["A"]["progress"])
        tied = deepcopy(three)
        tied["pacts"]["BC"] = "互"
        tied["exchanges"]["BC"] = [2, 3]
        self.assertFalse(resolve(tied, {})["diplomacy"]["leader"])
        two["turn"] = 10
        self.assertFalse(resolve(two, {})["diplomacy"]["leader"])

    def test_diplomatic_qualification_rejects_degenerate_trades(self):
        s = introduce(self.s, "AB")
        s["pacts"] = {"AB": "互"}
        for offer in [
            ("矿10", "无"),
            ("矿1", "能10"),
            ("矿9", "矿20"),
            ("晶2", "矿8"),
            ("矿999", "能8"),
        ]:
            s = resolve(s, {"B": ["收 A1"]}, {"A1": ["A", "B", *offer]})
            self.assertFalse(s["exchanges"])
        s = resolve(
            s,
            {"B": ["收 A1", "收 A2"]},
            {"A1": ["A", "B", "能8", "矿8"], "A2": ["A", "B", "矿8", "晶3"]},
        )
        self.assertEqual(s["exchanges"]["AB"], [s["turn"]])
        self.assertFalse(s["nations"]["A"]["partners"])
        self.assertFalse(campaign.briefing(s, "C")["partnership_days"])

    def test_navy_budget_matches_preflight_and_actual_attrition(self):
        s = self.s
        s["nations"]["A"]["bank"] = [999, 999, 999]
        quota = campaign.navy(s, "A")
        self.assertEqual(
            (quota["supported"], quota["limit"], quota["room"]), (9, 13, 8)
        )
        self.assertTrue(strategy.preflight(s, "A", ["造 1 8", "造 1 1"]))
        s = resolve(s, {"A": ["造 1 8", "造 1 1"]})
        self.assertEqual(len(fleet(s, "A")), 13)
        self.assertEqual(s["nations"]["A"]["navy"]["energy_per_day"], 13)
        self.assertIn(
            "运力不足", next(e["text"] for e in s["events"] if e["kind"] == "invalid")
        )
        s["nations"]["A"]["bank"][1] = 0
        s["stars"][1]["prod"][1] = 0
        one = resolve(s, {})
        self.assertEqual(len(fleet(one, "A")), 13)
        two = resolve(one, {})
        self.assertEqual(len(fleet(two, "A")), 11)
        self.assertTrue(any(e["kind"] == "attrition" for e in two["events"]))
        two["nations"]["A"]["bank"][1] = 100
        self.assertEqual(len(fleet(resolve(two, {}), "A")), 11)

    def test_public_rationale_and_one_order_tactics(self):
        text = agent.tool_calls_to_dsl(
            [
                {
                    "name": "set_plan",
                    "arguments": {"summary": "抢占航道", "reason": "敌舰逼近首都"},
                }
            ]
        )
        s, _, _ = brain.open_round(self.s, {"A": {"text": text}})
        self.assertEqual(
            s["nations"]["A"]["rationale"], {"day": 1, "text": "敌舰逼近首都"}
        )
        args = {
            "from_star": 1,
            "to_star": 2,
            "ships": 2,
            "tactic": "侦察",
            "ship_ids": [1, 2],
        }
        move = agent.tool_calls_to_dsl([{"name": "move_fleet", "arguments": args}])
        self.assertEqual(move, "进 1 2 2 1,2 侦察")
        self.assertFalse(strategy.preflight(s, "A", [move]))
        s = resolve(s, {"A": [move]})
        self.assertEqual([f.get("tactic") for f in fleet(s, "A", 2)], ["侦察", "侦察"])
        self.assertTrue(all("tactic" not in f for f in fleet(s, "A", 1)))

    def test_briefing_only_suggests_known_targets_and_affordable_tech(self):
        s = self.s
        n = s["nations"]["A"]
        n["known"] = {"2": {"owner": "B", "ships": {"B": 3}, "turn": 0, "works": 1}}
        s["stars"][3]["owner"] = "D"
        q = agent._empire_state(s, "A")["strategy_options"]
        self.assertEqual([t["star"] for t in q["intel_targets"]], [2])
        self.assertEqual(q["fronts"]["1"]["hostile_neighbors"], [2])
        self.assertEqual(set(q["affordable_branches"]), {"激光", "导弹", "护盾"})
        n["agents"] = {"2": "B"}
        n["branches"] = ["导弹"]
        self.assertIn("航母", campaign.briefing(s, "A")["affordable_branches"])
        self.assertIn("破坏", campaign.briefing(s, "A")["intel_targets"][0]["missions"])
        n["bank"] = [0, 0, 0]
        self.assertFalse(campaign.briefing(s, "A")["affordable_branches"])
        self.assertFalse(campaign.briefing(s, "A")["intel_targets"])

    def test_action_explanation_is_not_an_order(self):
        text = agent.tool_calls_to_dsl(
            [
                {
                    "name": "research_branch",
                    "arguments": {"branch": "护盾", "reason": "边境失血，先补防御"},
                }
            ]
        )
        cfg = {"models": dict.fromkeys("ABCD", "API"), "limit": 512, "style": "quality"}
        talk = {c: {"text": "计划 保卫母星\n说明 海盗来袭"} for c in "ABCD"}
        action = {c: {"text": text} for c in "ABCD"}
        result, trace = brain.turn(
            self.s, cfg, None, saved_talk=talk, saved={"action": action}
        )
        self.assertEqual(trace["B"]["orders"], ["科 护盾"])
        self.assertEqual(trace["B"]["explanation"], "边境失血，先补防御")
        self.assertEqual(trace["B"]["bad"], [])
        self.assertEqual(result["nations"]["B"]["rationale"]["day"], 1)
        self.assertNotIn("说明", "".join(result["nations"]["C"]["report"]))

    def test_local_grammar_supports_modern_commands_and_pricing(self):
        from unittest.mock import Mock

        tok = Mock()
        tok.encode.return_value = [0]
        tok.eos_token_id = 42
        s = self.s
        s["nations"]["A"]["bank"] = [200] * 3
        s["nations"]["A"]["known"]["2"] = {"owner": "B", "turn": 0, "ships": {}}
        spec = grammar.spec(s, "A", "orders")
        g = grammar.Grammar(tok, spec)
        self.assertIn("护盾", g.fields("科", [], [])[0])
        self.assertEqual(g.fields("谍", ["谍", "2"], [])[1], ["渗透"])
        self.assertEqual(g.fields("谍", ["谍", "1"], [])[1], ["反谍"])
        self.assertEqual(max(g.fields("造", [], [])[1]), 8)
        self.assertIn("防御", g.fields("进", ["进", "1", "2", "1"], [])[-1])
        tok.decode.return_value = "科 护盾\n造 1 8\n谍 2 渗透\n"
        g.allowed()
        self.assertFalse(g.fields("造", [], [])[1])
        self.assertIn("跃迁", g.fields("科", [], [])[0])
        self.assertEqual(len(spec["units"]), 5)
        self.assertEqual(s["nations"]["A"]["bank"], [200] * 3)
