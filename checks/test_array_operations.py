"""Offline checks for the v21 StarOrbit order menu, using real settlement."""

import unittest
from copy import deepcopy

from games.starorbit.ai import agent, cabinet, operations, strategy
from games.starorbit.simulation import campaign, engine, incidents, world


def battlefield(days=0):
    # Gateways to the core are 4, 10, 16 and 22. B and C supply one mine each.
    s = world.start(12252)
    s.update(turn=12, allies=["BC"], next_story=99, next_front=99)
    for c, n in s["nations"].items():
        n.update(branches=list(campaign.BRANCHES)[:6 if c == "C" else 5],
                 bank=[160, 150, 90], income=[10, 12, 4])
    for c, ids in (("A", [4]), ("B", [0, 10, 11]), ("C", [16, 17])):
        for i in ids:
            s["stars"][i].update(owner=c, linked=True)
    world.observe(s)
    for _ in range(days):
        s = engine.resolve(s, {})
    return s


class ArrayOperations(unittest.TestCase):
    def test_federation_core_owner_can_be_intercepted_even_when_partner_leads(self):
        s = battlefield(2)
        self.assertEqual(s["science"]["bloc"], "BC")
        self.assertTrue(s["nations"]["C"]["progress"])
        self.assertFalse(s["nations"]["B"]["progress"])
        self.assertEqual(engine.resolve(s, {})["result"]["winners"], "BC")
        before = deepcopy(s)
        p = cabinet.plan_menu(s, "A")
        self.assertIn("BC银心阵列2/3", p["messages"][0]["content"])
        self.assertNotRegex(str(p), "领土胜|比影响力|独胜|速追至5项")
        self.assertFalse(p["continuations"])
        orders = next(row.splitlines() for row in p["dispatch"] if "进 4 0 " in row)
        self.assertFalse(strategy.preflight(s, "A", orders))
        stopped = engine.resolve(s, {"A": orders})
        self.assertEqual(stopped["stars"][0]["owner"], "A")
        self.assertEqual(stopped["science"]["days"], 0)
        self.assertIsNone(stopped["result"])
        self.assertEqual(before, s)

    def test_both_commanders_can_defend_without_sharing_private_state(self):
        s = battlefield(2)
        defense = operations.proposals(s, "B")
        self.assertTrue(any("守 0 防御" in row and "谍 11 反谍" in row for row in defense["dispatch"]))
        relief = operations.proposals(s, "C")
        self.assertTrue(any("进 16 0 " in row for row in relief["dispatch"]))
        for c, p in (("B", defense), ("C", relief)):
            for row in p["dispatch"]:
                self.assertNotIn("破坏", row)
                self.assertFalse(strategy.preflight(s, c, row.splitlines()))
        s["nations"]["B"].update(bank=[0, 0, 0], plan="秘密计划")
        s["stars"][0]["linked"] = False
        self.assertEqual(operations.proposals(s, "C"), relief)

    def test_pre_clock_choice_can_split_a_fleet_and_react_to_own_losses(self):
        s = battlefield()
        s["stars"][0].update(owner=None, linked=False)
        world.observe(s)
        before = operations.proposals(s, "A")
        self.assertTrue(any("进 4 0 " in row and "进 1 5 " in row for row in before["dispatch"]))
        world.emit(s, "battle", "昨夜交火", "A", 0, participants=["A", "B"], lost={"A": 2})
        after = operations.proposals(s, "A")
        self.assertIn("昨损2", after["messages"][0]["content"])
        self.assertTrue(any("进 4 0 4 " in row for row in after["dispatch"]))
        for seq in after["dispatch"]:
            self.assertFalse(strategy.preflight(s, "A", seq.splitlines(), reserve=True))

    def test_public_gate_under_fog_and_no_speculative_last_day_intercept(self):
        s = battlefield(1)
        self.assertNotIn("0", s["nations"]["D"]["known"])
        p = cabinet.plan_menu(s, "D")
        self.assertIn("银心归属未知", p["messages"][0]["content"])
        self.assertTrue(any("进 19 22 " in row for row in p["dispatch"]))
        hidden = deepcopy(s)
        hidden["stars"][0].update(owner="C", guard=99, linked=False)
        world.new_ship(hidden, "C", 0, "标准", world.BASE)
        self.assertEqual(cabinet.plan_menu(hidden, "D"), p)
        self.assertIsNone(cabinet.plan_menu(battlefield(2), "D"))

    def test_treaty_withdrawal_is_explicit_and_armistice_is_binding(self):
        s = battlefield(2)
        s["pacts"]["AB"] = "互"
        p = operations.proposals(s, "A")
        attack = next(row for row in p["dispatch"] if "进 4 0 " in row)
        self.assertTrue(attack.startswith("解 B\n"))
        self.assertFalse(strategy.preflight(s, "A", attack.splitlines()))
        s["truces"]["AB"] = {"until": s["turn"] + 2, "payer": ""}
        self.assertIsNone(operations.proposals(s, "A"))

    def test_new_short_orders_are_bounded_and_continuations_use_another_lane(self):
        s = world.start(12252)
        s["turn"] = 3
        world.observe(s)
        p = operations.proposals(s, "A")
        self.assertLessEqual(len(p["dispatch"]), 6)
        self.assertIn("待", p["dispatch"])
        self.assertEqual(p["recipients"], [])
        self.assertTrue(p["check_continuation"])
        choice = p["dispatch"][0].splitlines()
        follow = p["continuations"][0]
        self.assertTrue(follow.startswith("推 "))
        self.assertFalse(operations.continuation_conflict(choice, follow))
        selected = agent.select_plan(p, "1续1\n信 B 密信\n信 全 广播")
        self.assertIn("明日 " + follow, selected)
        self.assertNotIn("密信", selected)
        self.assertIn("信 全 广播", selected)
        same = "推 1 5 2 0 突击"
        self.assertTrue(operations.continuation_conflict(choice, same))
        conflict = dict(p, continuations=[same])
        self.assertEqual(agent.select_plan(conflict, "1续1"), p["dispatch"][0])
        old = operations.proposals(dict(s, ruleset=20), "A")
        self.assertNotIn("recipients", old)
        self.assertNotIn("银心阵列", str(old))
        self.assertIn("明日 " + same, agent.select_plan(old, "1续1"))

    def test_defense_and_replenishment_remain_when_no_neutral_system_is_left(self):
        s = world.start(12252)
        for j in s["stars"][1]["links"]:
            s["stars"][j]["owner"] = "B"
        s["pacts"]["AB"] = "互"
        world.observe(s)
        p = operations.proposals(s, "A")
        self.assertEqual(p["recipients"], ["B"])
        self.assertIn("守 1 防御", p["continuations"])
        self.assertIn("造 1 2", p["continuations"])
        for line in p["continuations"]:
            self.assertFalse(strategy.preflight(s, "A", [line], reserve=True))

    def test_story_responses_are_optional_prechecked_and_take_effect(self):
        for topic, commands in (
            ("signal", ["探 2", "治 2 科研"]),
            ("meteor", ["造 2 2", "治 2 民生"]),
            ("vault", ["治 2 科研", "治 2 民生"]),
        ):
            with self.subTest(topic=topic):
                s = world.start(12252)
                s.update(turn=3, next_story=99, next_front=99)
                s["stars"][2].update(owner="A", linked=True)
                incidents.open_story(s, s["stars"][2], topic)
                world.observe(s)
                if topic == "meteor":
                    self.assertTrue(any("造 2 2" in row for row in cabinet.plan_menu(s, "A")["dispatch"]))
                else:
                    self.assertIsNone(cabinet.plan_menu(s, "A"))
                s = engine.resolve(s, {})
                p = cabinet.plan_menu(s, "A")
                self.assertIn(incidents.brief(s, "A"), p["messages"][0]["content"])
                self.assertLessEqual(len(p["dispatch"]), 8)
                self.assertIn("待", p["dispatch"])
                for cmd in commands:
                    orders = next(row.splitlines() for row in p["dispatch"] if cmd in row.splitlines())
                    self.assertFalse(strategy.preflight(s, "A", orders, reserve=True))
                    self.assertTrue(any(line.startswith("进 ") for line in orders))
                    day = engine.resolve(s, {"A": orders})
                    if cmd == "探 2":
                        self.assertEqual(incidents.pending(day, "A")["topic"], "contact")
                    elif cmd == "造 2 2":
                        self.assertIn("守 2 防御", orders)
                        self.assertTrue(any("拦截成功" in e["text"] for e in day["events"]))
                    else:
                        self.assertEqual(day["stars"][2]["focus"], cmd.split()[-1])
