"""Only facts visible to the acting seat, before and after a single move."""

import copy
import unittest

from checks.test_junqi_strategy import scenario
from games.junqi import engine as g, memory, player
from games.junqi.tactics import Board
from games.junqi.variations import Variation


def observe(state):
    pos = Board(memory.project(state, state["active"], "test"))
    return player.move_event(pos, pos.menu(), [])


class Front(unittest.TestCase):
    def test_mobility_and_individual_return(self):
        state = scenario({12: "A司令", **{i: "A排长" for i in g.ROAD[18] if i != 12}})
        view = memory.project(state, "A", "test")
        sim = Variation.start(view)
        for tool in (sim.compare, sim.simulate):
            row = tool(1, 12, 18)["分支"][0]
            self.assertEqual(row["可达格数"], [len(g.moves(view)[12]), 1])
            self.assertEqual(row["走后可达"], [13])
            self.assertEqual(row["唯一出口"], "原起点")
        after, _ = g.step(state, {"A": [12, 18]})
        after["active"] = "A"
        sim = Variation.start(memory.project(after, "A", "test"))
        self.assertTrue(sim.compare(1, 18, 12)["同子返回上次起点"])
        after["_journal"].append([2, "B", 5, 18, "A", "攻克"])
        self.assertNotIn(18, Variation.start(memory.project(after, "A", "test")).previous)

    def test_immobile_survivor_has_an_explicit_empty_exit_list(self):
        state = scenario({23: "A旅长", 28: ""})
        sim = Variation.start(memory.project(state, "A", "test"))
        for tool in (sim.compare, sim.simulate):
            row = tool(1, 23, 28)["分支"][0]
            self.assertEqual(row["可达格数"][1], 0)
            self.assertEqual(row["走后可达"], [])
            self.assertNotIn("唯一出口", row)

    def test_only_unconfirmed_bends_are_grouped(self):
        state = scenario({1: "B工兵", 51: "A地雷", 30: ""})
        view = memory.project(state, "A", "test")
        sim = Variation.start(view)
        pairs = {(1, 0), (1, 51)}
        lines = sim.exchanges(pairs)
        self.assertEqual(list(lines.pop("仅若为工兵").values()), [["2→52"]])
        self.assertEqual(list(lines.values()), [["2→1"]])
        self.assertIn("2→52", str(sim.inspect(52)["仅若为工兵"]))
        view["board"][1] = "B工兵"
        known = Variation.start(view).exchanges(pairs)
        self.assertNotIn("仅若为工兵", known)
        self.assertIn(["2→52"], known.values())

    def test_gate_only_counts_a_surviving_flag_and_direct_owner_routes(self):
        state = scenario({16: "A炸弹", 20: "B旅长", 21: "A地雷", 22: "A地雷"})
        sim = Variation.start(memory.project(state, "A", "test"))
        key = "旗前格若被敌占守军可回击（前后）"
        self.assertEqual(set(sim.gate_guards), {22})
        for tool in (sim.compare, sim.simulate):
            row = tool(1, 16, 20)["分支"][0]
            self.assertEqual(row[key]["22"], [["南炸弹17"], []])
            self.assertNotIn("可达格数", row)
        other = copy.deepcopy(state)
        other["board"][56], other["board"][58] = other["board"][58], other["board"][56]
        self.assertEqual(sim.compare(1, 16, 20),
                         Variation.start(memory.project(other, "A", "test")).compare(1, 16, 20))
        state["players"]["B"]["revealed"] = True
        self.assertIn(52, Variation.start(memory.project(state, "A", "test")).gate_guards)

    def test_archive_by_observation_and_keep_public_promises(self):
        state = scenario({})
        state["turn"] = 6
        state["players"]["D"].update(ko_turn=5, alive=False)
        state["_books"] = {"A": dict(owner="test", intent={
            "goal": dict(as_of=4, value="旧目标"),
            "concern": dict(as_of=5, value="新问题"),
            "promise": dict(as_of=3, value=[3, "我南", "全桌", "我试试"]),
        }, audit=dict(turn=5, dst=0, result="行军", owner="test"),
            decisions=[{"步": 5, "实际走法": [2, 1], "当时理由": "旧理由",
                        "当时计划": "旧计划内容", "预想下一手": [1, 2]}])}
        before = copy.deepcopy(state)
        row = observe(state)
        self.assertNotIn("我的目标", row)
        self.assertIn("新问题", str(row))
        self.assertNotIn("旧理由", str(row))
        self.assertNotIn("原设想", str(row))
        view = memory.project(state, "A", "test")
        self.assertIn("旧目标", str(player._recall(view, None, None)))
        self.assertIn("promise", view["intent"])
        self.assertEqual(state, before)
        state["_losses"] = {"A": [[6, "军长"]]}
        self.assertNotIn("待解决", observe(state))
        self.assertNotIn("archived", memory.project(state, "A", "other"))

    def test_legacy_book_with_no_turn_is_not_an_agent_decision(self):
        state = scenario({})
        state["turn"] = 5
        state["players"]["D"].update(ko_turn=5, alive=False)
        state["_books"] = {"A": {"owner": "test", "audit": {"version": 2, "owner": "test"}}}
        state["_plans"] = {"A": "过期的行军计划"}
        self.assertNotIn("过期的行军计划", str(observe(state)))
        memory.store(state, "A", "test", "新写的计划")
        self.assertIn("新写的计划", str(observe(state)))

    def test_only_idle_mobile_and_not_recently_defending(self):
        state = scenario({12: "A军长", **{i: "A连长" for i in g.ROAD[12]}})
        state["_journal"] = [[i, "A", 2, 3, "", "行军"] for i in range(1, 5)]
        state["turn"] = 4
        key = "距上次移动或防守的本军手数"
        self.assertEqual(observe(state)[key], {"旅长A1": 4})
        state["_journal"].append([5, "B", 1, 0, "A", "失利"])
        state["turn"] = 5
        self.assertNotIn(key, observe(state))
