"""Static routes and the lifetime of private plans under fog of war."""

import unittest

from checks.test_junqi_strategy import MODELS, briefing, scenario
from games.junqi import engine as g
from games.junqi import memory, player
from games.junqi.tactics import Board
from games.junqi.variations import Variation


def position(state):
    return Board(memory.project(state, "A", MODELS["A"]))


class Routes(unittest.TestCase):
    def test_route_is_read_only_and_ignores_only_destination_occupancy(self):
        open_line = Variation.start(position(scenario({48: "A军长"})).view)
        self.assertEqual(open_line.route(49, 52)["步数"], 2)
        for target in ("", "A排长", "B排长", "C工兵"):
            state = scenario({48: "A军长", 51: target, 52: "B连长"})
            pos = position(state)
            tool = next(t for t in player.move_tools(pos, pos.menu()) if t.name == "route")
            self.assertFalse(tool.terminal)
            self.assertEqual(tool.parameters["required"], ["from", "to"])
            self.assertEqual(list(tool.parameters["properties"]), ["from", "to"])
            self.assertFalse(tool.parameters["additionalProperties"])
            answer = tool.invoke({"from": 49, "to": 52})
            self.assertEqual(answer["步数"], 3)
            self.assertEqual(answer["起终"], ["西阵右翼4排", "西阵左翼5排"])
            self.assertEqual(pos.board[51][:1], target[:1])
            self.assertEqual(tool.invoke({"from": 49, "to": 49})["步数"], 0)

    def test_rail_walk_avoids_blockers_and_cannot_cross_a_headquarters(self):
        def route(extra, a=1, b=21):
            return Variation.start(position(scenario(extra)).view).route(a, b)

        self.assertEqual(route({})["路径"], [1, 21])
        self.assertEqual(route({}, 1, 55)["步数"], 1)
        self.assertGreater(route({10: "B排长"})["步数"], 1)
        self.assertIsNone(route({5: "B旅长", 6: "B旅长", 1: "B旅长",
                                 34: "B旅长", 126: "B旅长"})["步数"])
        self.assertIsNone(route({}, 27, 22)["步数"])
        self.assertIsNone(route({21: "A地雷"}, 22, 27)["步数"])
        self.assertEqual(route({}, 22, 27)["步数"], 1)
        self.assertGreater(route({}, 115, 116)["步数"], 1)

    def test_engineer_turn_only_with_evidence(self):
        def route(piece, known=False):
            view = position(scenario({0: piece})).view
            if known:
                view["ranks"] = {0: ("工兵",)}
            return Variation.start(view).route(1, 25)

        ordinary = route("")
        self.assertEqual(ordinary["步数"], 2)
        self.assertEqual(route("B工兵"), ordinary)
        self.assertEqual(route("B师长"), ordinary)
        self.assertEqual(route("A工兵")["步数"], 1)
        self.assertEqual(route("B工兵", True), route("A工兵"))

    def test_hidden_flags_cannot_change_menu_or_route(self):
        state = scenario({51: "A师长"})
        old = briefing(state)
        path = Variation.start(position(state).view).route(52, 57)
        self.assertIn("57本(永锁)", str(old["合法行动"]))
        state["board"][56], state["board"][58] = "B连长", "B旗"
        self.assertEqual(old, briefing(state))
        self.assertEqual(path, Variation.start(position(state).view).route(52, 57))
        state["players"]["B"]["revealed"] = True
        self.assertIn("57假本(永锁)", str(briefing(state)["合法行动"]))

    def test_review_uses_the_survivors_actual_movement_class(self):
        pos = position(scenario({10: "B旅长"}))
        entry = {"步": 1, "实际走法": [6, 1], "起格有我子": True, "当时可达": False}
        pos.view.update(turn=1, decisions=[entry], last_execution=[1, "行军", "仍在"])
        for target, status in ((21, "当前受阻"), (25, "清盘也一步不可达")):
            entry["预想下一手"] = [1, target]
            self.assertEqual(player._review(pos, pos.menu())["现在"], status)


class Continuity(unittest.TestCase):
    def test_reaffirmation_cannot_restart_the_archive_clock(self):
        state = scenario({})
        state["turn"] = 13
        state["_journal"] = [
            [t, g.SEATS[(t - 1) % 4], 0, 1, "", "行军"] for t in range(1, 14)
        ]
        goal = memory.update_intent({}, {"goal": "向东，推进！"}, 0)
        for t in (4, 8, 12):
            goal = memory.update_intent(goal, {"goal": "向东 推进。"}, t)
        self.assertEqual(goal["goal"]["as_of"], 0)
        state["_books"] = {"A": {"owner": MODELS["A"], "intent": goal}}
        view = position(state).view
        self.assertNotIn("goal", view["intent"])
        recalled = player._recall(view, None, None)["已归档"]["我的目标"]
        self.assertEqual(recalled["期间"], "本军4手，交战0次")
        self.assertEqual(memory.update_intent(goal, {"goal": "向西推进"}, 13)["goal"]["as_of"], 13)
        self.assertFalse(memory.update_intent(goal, {"goal": None}, 13))
        state["_journal"][1][4:6] = ["A", "失利"]
        view = position(state).view
        self.assertIn("goal", view["intent"])
        self.assertEqual(player._objectives(view, "intent", "A")["我的目标"]["期间"], "本军4手，交战1次")
        state["_losses"] = {"A": [[2, "军长"]]}
        self.assertIn("goal", position(state).view["archived"])

    def test_trail_breaks_on_piece_change_contact_or_missing_history(self):
        rows = [
            [1, "A", 121, 120, "", "行军"], [2, "B", 30, 31, "", "行军"],
            [3, "A", 120, 123, "", "行军"], [4, "D", 92, 93, "", "行军"],
            [5, "A", 123, 124, "", "行军"],
        ]
        view = dict(journal=rows, turn=5, active="A")
        self.assertEqual(player._march(view, 124), "122→121→124→125")
        rows[1] = [2, "B", 30, 120, "A", "失利"]
        self.assertIsNone(player._march(view, 124))
        rows[1][3] = 31
        self.assertIn("122", player._march(view, 124))
        rows[2][2] = 118
        self.assertIsNone(player._march(view, 124))
        rows[2][2] = 120
        del rows[1]
        self.assertIsNone(player._march(view, 124))
