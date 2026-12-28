"""Version 11 cloud packets, exhausted budgets and simultaneous turn replay."""

import unittest
from copy import deepcopy
from unittest.mock import patch

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import campaign
from games.starorbit.simulation import engine
from games.starorbit.ai import operations
from games.starorbit.ai import inference as provider
from games.starorbit.ai import strategy
from games.starorbit.simulation.world import fleet, new_ship, observe, start


class Plans(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "style": "quality",
            "limit": 256,
            "targetTokens": 150000,
        }
        self.s = start(12252, self.cfg)
        self.s["turn"] = 3
        observe(self.s)

    def crisis(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        s = self.s
        s["turn"] = 21
        s["ships"] = [f for f in s["ships"] if f["of"] != "A"]
        for i in (5, 23, 24):
            s["stars"][i].update(owner="D", linked=True)
        s["stars"][1]["linked"] = True
        for seat in ("A", "D"):
            s["nations"][seat].update(
                branches=list(campaign.BRANCHES), bank=[100, 100, 100]
            )
        s["wars"] = ["AD"]
        s["nations"]["D"]["progress"] = {"科技胜利": 2}
        observe(s)

    def test_interception_from_empty_yard_changes_a_decisive_turn(self):
        self.crisis()
        s = self.s
        self.assertFalse(fleet(s, "A"))
        snapshot = deepcopy(s)
        prompt = cabinet.dispatch(s, "A")
        self.assertEqual(s, snapshot)
        self.assertFalse(prompt["continuations"])
        line = next(x for x in prompt["dispatch"] if "进 1 5 " in x)
        self.assertTrue(line.startswith("造 1 "))

        def play(order):
            all_orders = {
                "command": {c: {"text": order if c == "A" else "待"} for c in "ABCD"}
            }
            return brain.turn(s, self.cfg, None, saved=all_orders)

        loss, _ = play("待")
        self.assertEqual(loss["result"]["winners"], "D")
        rescued, trace = play(line)
        self.assertEqual(rescued["stars"][5]["owner"], "A")
        self.assertFalse(rescued["result"])
        self.assertNotIn("retry", trace["A"])
        self.assertEqual(play(line), (rescued, trace))

    def test_can_only_choose_a_whole_named_plan(self):
        prompt = cabinet.dispatch(self.s, "A")
        self.assertTrue(prompt["continuations"])
        selected = prompt["dispatch"][0]
        self.assertEqual(agent.select_plan(prompt, "选1"), selected)
        self.assertEqual(agent.select_plan(prompt, "N1"), selected)
        self.assertEqual(
            agent.select_plan(prompt, "N1续N1"),
            selected + "\n明日 " + prompt["continuations"][0],
        )
        self.assertEqual(
            agent.select_plan(prompt, "选择：1 续1\n说明：抢矿\n战 B"),
            selected + "\n明日 " + prompt["continuations"][0] + "\n说明 抢矿",
        )
        self.assertEqual(
            agent.select_plan(prompt, "选1，说明 先争矿"), selected + "\n说明 先争矿"
        )
        for text in [
            "",
            "选1 2",
            "N1, N2",
            "1 续1 2",
            "N1续N99",
            "选1，2",
            "选0",
            "选1续99",
            "选1，进 3 5 9",
            "说明 选1",
            "选1续0",
            "选999",
            "战 B\n选1",
        ]:
            self.assertEqual(agent.select_plan(prompt, text), "")

    def test_allied_solo_victory_can_be_intercepted_without_forcing_a_split(self):
        self.crisis()
        s = self.s
        s.update(allies=["ABD"], wars=[])
        prompt = cabinet.dispatch(s, "A")
        self.assertIn("退出与BD的联盟", prompt["messages"][0]["content"])
        line = next(q for q in prompt["dispatch"] if "进 1 5 " in q)
        self.assertTrue(line.startswith("解 D\n造 1 "))
        self.assertIn("待", prompt["dispatch"])
        self.assertFalse(strategy.preflight(s, "A", line.splitlines()))
        self.assertFalse(any("进 1 5 " in q for q in cabinet.dispatch(
            dict(s, ruleset=14), "A"
        )["dispatch"]))
        blocked = engine.resolve(s, {"A": line.splitlines()})
        self.assertEqual(blocked["allies"], ["BD"])
        self.assertFalse(blocked["result"])
        self.assertEqual(engine.resolve(s, {"A": ["待"]})["result"]["winners"], "D")
        self.assertEqual(s["allies"], ["ABD"])
        # A treaty without the guaranteed peace period is also retractable.
        s.update(allies=[], pacts={"AD": "互"})
        self.assertIn(line, cabinet.dispatch(s, "A")["dispatch"])
        s["truces"]["AD"] = {"until": 23, "payer": ""}
        self.assertFalse(any(
            "解 D" in q or "进 1 5 " in q for q in cabinet.dispatch(s, "A")["dispatch"]
        ))

    def test_interrupted_race_warns_both_planning_and_treaty_review_then_expires(self):
        self.crisis()
        s = self.s
        s["stars"][5]["linked"] = False
        new_ship(s, "A", 5, "标准", s["nations"]["A"]["tech"]["标准"])
        observe(s)
        campaign.races(s, "ABCD")
        self.assertEqual(s["nations"]["D"]["progress"], {})
        self.assertEqual(campaign.recent_races(s, "A"), {"D": {"科技胜利": 21}})
        self.assertFalse(campaign.recent_races(s, "D"))
        p = cabinet.dispatch(s, "A")
        text = p["messages"][0]["content"]
        self.assertIn("续封D◆", text)
        self.assertIn("第21日中断", text)
        self.assertIn("最快第24日", text)
        self.assertFalse(any("和 D" in q for q in p["dispatch"]))
        self.assertIn("停战将撤出驻舰", cabinet.packet(s, "A"))
        review = cabinet.review(s, "A", ["进 1 5 3 集火"], {"D1": ("D", "A", "和", "和")}, [])
        self.assertIn("停战将阻止已下令进军5星", review)
        self.assertIn("独胜风险", review)
        self.assertNotIn("第21日中断", cabinet.countdown(dict(s, deadline=23), "A"))
        # Hidden economy and supply cannot reveal the source of the reset.
        s["stars"][5]["linked"] = True
        s["nations"]["D"]["bank"] = [0, 1, 2]
        self.assertEqual(p, cabinet.dispatch(s, "A"))
        s["stars"][5]["linked"] = False
        s["turn"] += 3
        campaign.races(s, "ABCD")
        self.assertFalse(campaign.recent_races(s, "A"))

    def test_broadcast_is_visible_but_only_the_commander_can_reopen(self):
        s = self.s
        s["events"] = [
            dict(kind="broadcast", c="D", to="ABC", private="", body="速援5星\n重议", text="战报"),
            dict(kind="mail", c="D", to="C", private="CD", body="秘密目标", text="密信"),
        ]
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=14), "A", 150000, 1200))
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1200))
        self.assertFalse(cabinet.use_dispatch(s, "C", 150000, 1200))
        p = cabinet.dispatch(s, "A")
        self.assertIn("D广播(不可信)「速援5星 重议」", p["messages"][0]["content"])
        self.assertNotIn("秘密目标", str(p))
        self.assertEqual(agent.select_plan(p, "重议"), "重议")
        self.assertFalse(agent.select_plan(p, "重议\n战 D"))
        self.assertFalse(agent.select_plan(dict(p, reopen=False), "重议"))
        self.assertEqual(agent.select_plan(p, "1\n重议"), p["dispatch"][0])

    def test_relief_targets_the_blocked_link_and_does_not_count_a_second_blockade(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        s = self.s
        s["wars"] = ["AD"]
        s["nations"]["A"].update(interrupted={"科技胜利": 2}, bank=[100, 100, 100])
        for i, links in {1: [2], 2: [1, 3], 3: [2, 4], 4: [3]}.items():
            s["stars"][i].update(links=links, owner="A", linked=i == 1)
        for i in (2, 4):
            new_ship(s, "D", i, "标准", s["nations"]["D"]["tech"]["标准"])
        observe(s)
        p = cabinet.dispatch(s, "A")
        text = p["messages"][0]["content"]
        self.assertIn("己方科技胜利2/3", text)
        self.assertIn("可复联2星", text)
        self.assertIn("守2集火", text)
        self.assertIn("守 2 集火", p["dispatch"][0])
        self.assertFalse(strategy.preflight(s, "A", p["dispatch"][0].splitlines(), reserve=True))

    def test_last_day_has_a_joint_interception_and_scoring_option(self):
        self.crisis()
        s = self.s
        s["turn"] = s["deadline"] - 1
        s.update(wars=["AC"], allies=["AD"])
        for i, links in {1: [5, 2, 3], 2: [1, 3, 4], 3: [1, 2], 4: [2], 5: [1]}.items():
            s["stars"][i].update(
                links=links, owner={2: "C", 5: "D"}.get(i, "A"),
                linked=i != 4, guard=0,
            )
        for _ in range(5):
            new_ship(s, "A", 3, "标准", s["nations"]["A"]["tech"]["标准"])
        observe(s)
        p = cabinet.dispatch(s, "A")
        both = next(q for q in p["dispatch"] if "进 1 5 " in q and "进 3 2 " in q)
        self.assertTrue(both.startswith("解 D\n"))
        self.assertFalse(strategy.preflight(s, "A", both.splitlines()))
        self.assertIn("兼争C2复联1星", p["messages"][0]["content"])

    def test_replan_is_one_separate_billed_phase_before_any_offers_are_opened(self):
        s = self.s
        saved = {"command": {c: {"text": "待"} for c in "ABCD"}}
        saved["command"]["A"]["text"] = "重议"
        saved["command"]["B"]["text"] = "信 A 当日尚未送达"
        full = {"A": {"text": "计划 控制晶脉\n进 1 5 2 集火\n信 B 会合", "input": 90, "output": 20}}
        phases = []
        with patch("games.starorbit.ai.inference.Inference.batch", return_value=full) as batch:
            ai = provider.Inference()
            after, trace = brain.turn(s, self.cfg, ai, phases.append, saved=saved)
            batch.assert_called_once()
            requests = batch.call_args.args[0]
            self.assertEqual(list(requests), ["A"])
            self.assertIn("tools", requests["A"])
            self.assertNotIn("当日尚未送达", str(requests))
        self.assertIn("自主重议", phases)
        self.assertEqual(trace["A"]["orders"], ["进 1 5 2 集火"])
        self.assertEqual(trace["A"]["command"]["text"], "重议")
        self.assertEqual(trace["A"]["replan"], full["A"])
        saved["replan"] = full
        self.assertEqual((after, trace), brain.turn(s, self.cfg, None, saved=saved))

    def test_aliases_never_override_typed_routes_or_consume_a_second_fleet(self):
        trace = {}
        reply = {"text": "移 4 13 3 突击\n移 5 13 6 集火\n移 7 5 2 防御\n进 4 13 3 突击\n进 5 2 6 集火"}
        clean = brain.unique_commands(self.s, "A", reply, trace)
        self.assertEqual(clean["text"], "进 7 5 2 防御\n进 4 13 3 突击\n进 5 2 6 集火")
        self.assertEqual(trace["duplicates"], ["移 4 13 3 突击"])
        self.assertEqual(trace["conflicts"], ["移 5 13 6 集火"])
        self.assertEqual(brain.unique_commands(dict(self.s, ruleset=14), "A", reply, {}), reply)

    def test_active_policy_does_not_crowd_out_the_last_move(self):
        self.s["stars"][1]["focus"] = "贸易"
        seq = ["治 1 贸易"] + [f"探 {i}" for i in range(1, 8)] + ["进 1 5 2 突击"]
        trace = {}
        result, _, bad = brain.parse(self.s, "A", {"text": "\n".join(seq)}, trace=trace)
        self.assertFalse(bad)
        self.assertEqual(trace, {"unchanged": ["治 1 贸易"]})
        self.assertEqual(result, seq[1:])

    def test_supply_cut_and_spare_mine_are_both_actionable(self):
        s = self.s
        # Two routes from home. Star 2 is the only link to mine 4.
        roads = {1: [2, 3], 2: [1, 4, 6], 3: [1, 5], 4: [2], 5: [3], 6: [2]}
        for i, links in roads.items():
            s["stars"][i].update(
                links=links, owner="A" if i < 5 else "B", linked=True,
                vein=i in (3, 4, 5), guard=0,
            )
        s["nations"]["A"].update(
            branches=list(campaign.BRANCHES), bank=[240, 160, 90],
            progress={"科技胜利": 2},
        )
        observe(s)
        self.assertEqual(operations.supply_risks(s, "A", [3, 4])[2], [4])
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1200))
        prompt = cabinet.dispatch(s, "A")
        combined = next(
            seq for seq in prompt["dispatch"]
            if "守 2 防御" in seq and "进 3 5 " in seq
        )
        self.assertFalse(strategy.preflight(s, "A", combined.splitlines()))
        self.assertIn("谍 4 反谍", combined)
        self.assertIn("谍 3 反谍", combined)
        self.assertNotIn("进 2 6 ", combined)
        self.assertFalse(prompt["continuations"])
        # A second supply route removes the bottleneck.
        s["stars"][4]["links"].append(3)
        s["stars"][3]["links"].append(4)
        self.assertNotIn(2, operations.supply_risks(s, "A", [3, 4]))

    def test_last_day_distinguishes_sabotage_from_too_late_infiltration(self):
        self.crisis()
        s = self.s
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1100))
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=11), "A", 150000, 1100))
        prompt = cabinet.dispatch(s, "A")
        self.assertIn("阻断D科技2/3", prompt["messages"][0]["content"])
        self.assertFalse(any("谍 5 渗透" in seq for seq in prompt["dispatch"]))
        s["nations"]["A"]["agents"] = {"5": "D"}
        prompt = cabinet.dispatch(s, "A")
        self.assertTrue(any("谍 5 破坏" in seq for seq in prompt["dispatch"]))

    def test_possible_blockade_needs_two_current_observations(self):
        s = self.s
        # The only reachable target is a heavily guarded route to a rival mine.
        for i, links in {1: [2], 2: [1, 3], 3: [2]}.items():
            s["stars"][i].update(
                links=links, owner="A" if i == 1 else "D",
                vein=i == 3, guard=28 if i == 2 else 0,
            )
        s["nations"]["D"]["progress"] = {"科技胜利": 2}
        s["nations"]["A"]["scans"] = [3]
        observe(s)
        prompt = cabinet.dispatch(s, "A")
        self.assertTrue(any("进 1 2 " in line for line in prompt["dispatch"]))
        self.assertIn("尝试断供3", prompt["messages"][0]["content"])
        s["stars"][2]["linked"] = not s["stars"][2]["linked"]
        self.assertEqual(prompt, cabinet.dispatch(s, "A"))
        s["nations"]["A"]["known"]["3"]["turn"] -= 1
        stale = cabinet.dispatch(s, "A")
        self.assertFalse(any("进 1 2 " in line for line in stale["dispatch"]))

    def test_do_not_sell_an_existing_blockade_as_a_new_supply_cut(self):
        self.crisis()
        s = self.s
        for i, links in {1: [2], 2: [1, 5], 5: [2]}.items():
            s["stars"][i].update(links=links, owner="A" if i == 1 else "D", guard=0)
        for _ in range(5):
            new_ship(s, "A", 2, "标准", s["nations"]["A"]["tech"]["标准"])
        observe(s)
        legacy = cabinet.dispatch(dict(s, ruleset=13), "A")
        self.assertIn("尝试断供5", legacy["messages"][0]["content"])
        p = cabinet.dispatch(s, "A")
        text = p["messages"][0]["content"]
        self.assertNotIn("尝试断供5", text)
        self.assertIn("战后留舰", text)
        self.assertIn("进 2 5 ", p["dispatch"][0])
        self.assertIn("待", p["dispatch"])
        s["stars"][2]["linked"] = not s["stars"][2]["linked"]
        self.assertEqual(p, cabinet.dispatch(s, "A"))

    def test_a_two_day_window_can_stage_at_a_visible_neighbor_under_fog(self):
        s = self.s
        s["turn"] += 1
        for i, links in {1: [2], 2: [1, 5], 5: [2]}.items():
            s["stars"][i].update(links=links, owner="A" if i == 1 else "D", guard=0)
        s["nations"]["D"]["progress"] = {"科技胜利": 1}
        observe(s)
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1200))
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=13), "A", 150000, 1200))
        p = cabinet.dispatch(s, "A")
        self.assertIn("◆5归属未知", p["messages"][0]["content"])
        self.assertIn("进 1 2 ", p["dispatch"][0])
        self.assertFalse(p["continuations"])
        self.assertFalse(any("进 2 5 " in seq for seq in p["dispatch"]))
        # An unobserved change of owner must not affect today's choice.
        hidden = deepcopy(s)
        hidden["stars"][5].update(owner="B", guard=70)
        self.assertEqual(p, cabinet.dispatch(hidden, "A"))
        after = engine.resolve(s, {"A": p["dispatch"][0].splitlines()})
        self.assertEqual(after["nations"]["A"]["known"]["5"]["owner"], "D")
        s["nations"]["D"]["progress"] = {"科技胜利": 2}
        self.assertNotIn("抢位", cabinet.dispatch(s, "A")["messages"][0]["content"])

    def test_tool_caps_and_order_overflow_are_distinct_from_bad_syntax(self):
        s = self.s
        p = cabinet.request(s, "A", target=150000)
        props = p["tools"][0]["function"]["parameters"]["properties"]
        self.assertEqual(props["orders"]["maxItems"], 8)
        self.assertEqual(props["moves"]["maxItems"], 5)
        seq = [f"探 {i}" for i in range(1, 10)]
        saved = {"command": {c: {"text": "待"} for c in "ABCD"}}
        saved["command"]["A"]["text"] = "\n".join(seq + ["这不是军令"])
        after, trace = brain.turn(s, self.cfg, None, saved=saved)
        self.assertEqual(trace["A"]["bad"], ["这不是军令"])
        self.assertEqual(trace["A"]["overflow"], ["探 9"])
        self.assertEqual(trace["A"]["orders"], seq[:8])
        self.assertTrue(any("超出当日军令上限8" in e["text"] for e in after["events"]))

    def test_public_war_goal_is_defensible_before_the_first_enemy_ship_arrives(self):
        s = self.s
        s["stars"][5].update(owner="D", guard=0)
        s["objectives"] = {"DA": 1}
        s["wars"] = ["AD"]
        observe(s)
        p = cabinet.dispatch(s, "A")
        self.assertIn("D索取1", p["messages"][0]["content"])
        self.assertIn("强制停战3日", p["messages"][0]["content"])
        self.assertTrue(any(seq.startswith("造 1 ") and "守 1 防御" in seq for seq in p["dispatch"]))
        for seq in p["dispatch"]:
            orders = [line.split() for line in seq.splitlines()]
            sent = sum(int(v[3]) for v in orders if v[:2] == ["进", "1"])
            built = sum(int(v[2]) for v in orders if v[:2] == ["造", "1"])
            self.assertLessEqual(sent, built)
        # Public intent is sufficient. Neither private reserves nor plans are observed.
        s["nations"]["D"].update(bank=[0, 0, 0], plan="取消行动")
        self.assertEqual(p, cabinet.dispatch(s, "A"))
        s["objectives"].clear()
        self.assertNotIn("D索取1", cabinet.dispatch(s, "A")["messages"][0]["content"])

    def test_rejected_correction_cannot_redirect_or_shrink_an_attack(self):
        self.crisis()
        s = self.s
        commands = {c: {"text": "待"} for c in "ABCD"}
        commands["A"] = {"text": "造 1 3\n进 1 5 3 突击\n进 1 5 6 集火"}
        saved = {"command": commands, "retry": {"A": {"text": "进 1 2 8 集火"}}}
        after, trace = brain.turn(s, self.cfg, None, saved=saved)
        self.assertFalse(trace["A"]["repaired"])
        self.assertTrue(trace["A"]["kept_valid"])
        self.assertIn("进 1 5 6 集火", trace["A"]["preflight"])
        self.assertEqual(trace["A"]["orders"], ["造 1 3", "进 1 5 3 突击"])
        self.assertEqual((after, trace), brain.turn(s, self.cfg, None, saved=saved))
        # A nonessential blueprint failure need not spend another call in a crisis.
        commands["A"]["text"] = "研 超限 8 6 6 2 2\n造 1 3\n进 1 5 3 突击"
        _, clean = brain.turn(s, self.cfg, None, saved={"command": commands})
        self.assertEqual(clean["A"]["orders"], trace["A"]["orders"])
        self.assertIn("数值超出范围", clean["A"]["local_check"])
        self.assertNotIn("retry", clean["A"])

    def test_free_form_orders_warn_of_maintenance_cost_before_building(self):
        s = self.s
        s["nations"]["A"].update(bank=[300, 100, 50], income=[20, 1, 10])
        prompt = cabinet.request(s, "A", target=150000)
        self.assertIn("连续缺能会退役", prompt["messages"][-1]["content"])
        s["nations"]["A"]["income"][1] = 300
        prompt = cabinet.request(s, "A", target=150000)
        self.assertNotIn("连续缺能会退役", prompt["messages"][-1]["content"])

    def test_reserve_includes_launch_cost_and_does_not_change_legal_orders(self):
        s = self.s
        s["nations"]["A"]["bank"] = [300, 10, 50]
        order = ["造 1 3", "进 1 2 2 集火"]
        self.assertFalse(strategy.preflight(s, "A", order[:1], reserve=True))
        self.assertIn("两日", strategy.preflight(s, "A", order, reserve=True)[0])
        self.assertFalse(strategy.preflight(s, "A", order))
        n = s["nations"]["A"]
        _, plan = strategy.split(
            {"text": "明日 造 1 3\n明日 进 1 2 2 集火"},
            brain.lines, brain.normalize, s, "A",
        )
        n["standing"] = dict(plan, delegated=True)
        s["turn"] += 1
        observe(s)
        self.assertIn("两日", strategy.wake(s, "A"))
        self.assertEqual(strategy.wake(dict(s, ruleset=12), "A"), "")

    def test_overextended_navy_gets_recovery_options_on_review_day(self):
        s = self.s
        s["turn"] = 5
        s["nations"]["A"].update(bank=[300, 40, 50], income=[12, -10, 3])
        s["ships"] += [dict(f, id=f["id"] + 100) for f in fleet(s, "A")]
        observe(s)
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=12), "A", 150000, 1100))
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1100))
        menu = cabinet.dispatch(s, "A")["dispatch"]
        self.assertIn("治 1 贸易", menu)
        self.assertIn("建 1 电站 0 5 0", menu)
        self.assertFalse(any("造 " in order for order in menu))
        before = deepcopy(s)
        recovered = engine.resolve(s, {"A": ["建 1 电站 0 5 0"]})
        idle = engine.resolve(s, {})
        self.assertEqual(s, before)
        self.assertEqual(
            recovered["nations"]["A"]["income"][1] - idle["nations"]["A"]["income"][1],
            5,
        )

    def test_one_gap_can_reconnect_a_cluster_but_not_a_blockaded_colony(self):
        s = self.s
        for i, links in {1: [2], 2: [1, 3], 3: [2, 4], 4: [3]}.items():
            s["stars"][i].update(links=links, owner="B" if i == 2 else "A", linked=i == 1)
        observe(s)
        prompt = cabinet.dispatch(s, "A")
        self.assertIn("可复联2星", prompt["messages"][0]["content"])
        s["wars"] = ["AB"]
        fleet(s, "B")[0]["at"] = 3
        observe(s)
        self.assertNotIn("可复联", cabinet.dispatch(s, "A")["messages"][0]["content"])

    def test_final_interception_takes_priority_over_a_broadcast_and_energy_saving(self):
        self.crisis()
        s = self.s
        s["nations"]["A"].update(bank=[80, 18, 0], income=[8, -50, 0])
        s["events"] = [
            {"kind": "broadcast", "c": "B", "to": "ACD", "private": "", "text": "停火", "body": "停火"}
        ]
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1100))
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=12), "A", 150000, 1100))
        menu = cabinet.dispatch(s, "A")["dispatch"]
        self.assertIn("进 1 5 ", menu[0])
        self.assertIn("待", menu)
        s["nations"]["D"]["progress"]["科技胜利"] = 1
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 1100))
        self.assertFalse(any("造 " in seq for seq in cabinet.dispatch(s, "A")["dispatch"]))

    def test_provider_preserves_exact_orders_before_archiving(self):
        prompt = cabinet.dispatch(self.s, "A")
        key = self.cfg["models"]["A"]
        with (
            patch("aiarena.models.connections.token_for", return_value=""),
            patch(
                "aiarena.models.connections.chat",
                return_value=(
                    "选1\n说明 保卫补给线",
                    {"prompt_tokens": 252, "completion_tokens": 11},
                ),
            ) as send,
        ):
            answer = provider.remote(key, prompt, 1024)
        self.assertEqual(answer["text"], prompt["dispatch"][0] + "\n说明 保卫补给线")
        self.assertEqual(answer["input"] + answer["output"], 263)
        self.assertEqual(send.call_count, 1)
        messages = send.call_args.kwargs["messages"]
        self.assertEqual([m["role"] for m in messages], ["system", "user"])
        self.assertIn("对局程序", messages[0]["content"])
        self.assertEqual(messages[1:], prompt["messages"])

    def test_plans_use_no_hidden_state(self):
        self.crisis()
        s = self.s
        old = cabinet.dispatch(s, "A")
        self.assertNotIn("23>", old["messages"][0]["content"])
        s["nations"]["D"]["bank"] = [999, 999, 999]
        s["nations"]["D"]["plan"] = "隐秘行动"
        s["stars"][23].update(owner="B", guard=999)
        fleet(s, "D")[0]["hp"] = 1
        self.assertEqual(old, cabinet.dispatch(s, "A"))
        s["nations"]["A"]["known"]["5"]["turn"] -= 1
        self.assertFalse(
            any(
                "进 1 5 " in row for row in cabinet.dispatch(s, "A").get("dispatch", [])
            )
        )

    def test_truce_forbids_attack_and_war_but_not_intelligence(self):
        self.crisis()
        s = self.s
        s["wars"] = []
        s["nations"]["D"]["progress"] = {"外交胜利": 2}
        self.assertIn("战 D", cabinet.dispatch(s, "A")["dispatch"])
        s["truces"]["AD"] = {"until": 23, "payer": ""}
        s["pacts"]["AD"] = "互"
        s["nations"]["A"]["agents"] = {"5": "D"}
        menu = cabinet.dispatch(s, "A")["dispatch"]
        self.assertFalse(
            any("战 D" in row or "进 1 5 " in row or "解 D" in row for row in menu)
        )
        self.assertTrue(any("谍 5 破坏" in row for row in menu))

    def test_all_choices_pass_the_combined_checks(self):
        for size in [3, 4, 6, 8]:
            cfg = dict(
                self.cfg, models=dict.fromkeys("ABCDEFGH"[:size], "openai|gpt-6-luna")
            )
            s = start(12256, cfg)
            s["turn"] = 2
            observe(s)
            for c in s["nations"]:
                p = operations.proposals(s, c)
                for i, cmds in enumerate(p["dispatch"], 1):
                    seq = agent.select_plan(p, "选 " + str(i)).splitlines()
                    self.assertEqual(seq, cmds.splitlines())
                    self.assertFalse(strategy.preflight(s, c, seq))
                    trace = {}
                    brain.unique_commands(s, c, {"text": cmds}, trace)
                    self.assertFalse(trace)

    def test_energy_crisis_does_not_order_more_ship_upkeep(self):
        s = self.s
        s["nations"]["A"].update(bank=[500, 12, 100], income=[12, -20, 10])
        self.assertFalse(
            any("造 " in row for row in cabinet.dispatch(s, "A")["dispatch"])
        )
        s["nations"]["A"]["bank"] = [0, 0, 0]
        s["ships"] = [f for f in s["ships"] if f["of"] != "A"]
        self.assertIn("tools", cabinet.dispatch(s, "A"))

    def test_day_thirty_obeys_the_campaign_clock(self):
        for version, legacy in [(10, True), (11, False)]:
            s = dict(deepcopy(self.s), turn=30, ruleset=version)
            engine.finish(s)
            self.assertFalse(s["result"])
            self.assertEqual(any(e["kind"] == "extra" for e in s["events"]), legacy)

    def test_full_council_when_it_matters(self):
        s = self.s
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 1020))
        s["events"] = [
            {"kind": "mail", "c": "B", "to": "A", "private": "AB", "text": "来信"}
        ]
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 1020))
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 400))
        self.assertFalse(cabinet.use_dispatch(s, "A", None, 400))

    def test_continuation_cancels_if_already_captured(self):
        s = self.s
        cmd = cabinet.dispatch(s, "A")["continuations"][0]
        target = int(cmd.split()[2])
        _, plan = strategy.split(
            {"text": "明日 " + cmd}, brain.lines, brain.normalize, s, "A"
        )
        s["nations"]["A"]["standing"] = dict(plan, delegated=True)
        s["turn"] += 1
        s["stars"][target]["owner"] = "A"
        observe(s)
        self.assertIn("已属我方", strategy.wake(s, "A"))
