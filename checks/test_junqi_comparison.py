"""Decision evidence, independent previews and bounded follow-up queries."""

import copy
import json
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_player import MODELS, reply
from checks.test_junqi_strategy import scenario
from games.junqi import ai, effects, memory, player, room_usage
from games.junqi import engine as g
from games.junqi.tactics import Board
from games.junqi.variations import Piece, Variation


def tools(state):
    seat = state["active"]
    pos = Board(memory.project(state, seat, MODELS[seat]))
    menu = pos.menu()
    ids = {(a + 1, b + 1): n for n, (a, b, _) in enumerate(menu.values(), 1)}
    methods = {tool.name: tool.invoke for tool in player.move_tools(pos, menu)}
    return methods, ids, menu


class Comparisons(unittest.TestCase):
    def test_overlapping_comparisons_share_work_only_inside_one_event(self):
        state = g.create(0)
        pos = Board(memory.project(state, "A", MODELS["A"]))
        sim = Variation.start(pos.view)
        with patch.object(Variation, "compare", wraps=sim.compare) as called:
            for events in (1, 2):
                compare = player.move_tools(pos, pos.menu(), sim=sim)[0].invoke
                first = compare({"moves": [1, 2]})
                second = compare({"moves": [2, 3]})
                self.assertEqual(first[1], second[0])
                self.assertEqual(called.call_count, events * 3)

    def test_preview_calculates_only_next_army_until_a_full_query(self):
        state = g.create(0)
        pos = Board(memory.project(state, "A", MODELS["A"]))
        sim = Variation.start(pos.view)
        for src, dst, _ in pos.menu().values():
            for nxt, _ in sim.step(src, dst):
                if not nxt:
                    continue
                self.assertIn("active_routes", vars(nxt))
                self.assertNotIn("routes", vars(nxt))
                self.assertEqual(nxt.active_routes, {
                    k: v for k, v in nxt.routes.items() if nxt.pieces[k[0]].side == nxt.active
                })


    def test_independent_alternatives_include_only_surviving_piece_replies(self):
        state = dict(
            scenario({100: "C军长", 101: "D工兵", 96: "D司令", 106: "D连长"}),
            active="C",
            _agent=True,
        )
        untouched = copy.deepcopy(state)
        query, ids, _ = tools(state)
        a, b = ids[101, 102], ids[101, 96]
        results = query["compare"]({"moves": [a, b, a]})
        self.assertEqual([x["编号"] for x in results], [a, b])
        first = {r["结果"]: r for r in results[0]["分支"]}
        self.assertEqual(set(first), {"攻留守亡", "同灭", "攻亡守留"})
        self.assertIn("97、107→102", str(first["攻留守亡"]["下家可吃或兑落子"]))
        self.assertIn("先手仍能攻我", str(first["攻留守亡"]["下家可吃或兑落子"]))
        self.assertIn(
            "交战我单亡/同灭/对方单亡", str(first["攻留守亡"]["下家可吃或兑落子"])
        )
        for k in ("同灭", "攻亡守留"):
            self.assertNotIn("下家可吃或兑落子", first[k])
        self.assertEqual(results[1]["分支"][0]["结果"], "行军")
        self.assertEqual(state, untouched)
        # Reassign hidden ranks without changing any public evidence.
        state["board"][101], state["board"][96] = (
            state["board"][96],
            state["board"][101],
        )
        self.assertEqual(results, tools(state)[0]["compare"]({"moves": [a, b]}))

    def test_relocating_on_same_line_does_not_escape_non_next_enemy(self):
        state = dict(
            scenario({39: "B团长", 10: "A军长", 0: "", 30: ""}),
            active="B",
            _agent=True,
        )
        query, ids, _ = tools(state)
        line, camp = query["compare"]({"moves": [ids[40, 35], ids[40, 39]]})
        moved = line["分支"][0]
        self.assertFalse(moved.get("下家可吃或兑落子"))
        self.assertIn("若盘面不变仍能攻我", str(moved["非下家对落子"]))
        self.assertIn("11→35", str(moved["非下家对落子"]))
        self.assertNotIn("非下家对落子", camp["分支"][0])
        self.assertEqual(camp["分支"][0]["落点"], "营内免攻")

    def test_engineer_only_original_route_is_not_a_certain_prior_threat(self):
        sim = Variation(
            {0: Piece("A", ("工兵",)), 30: Piece("B", ("工兵", "军长"))},
            "AB",
            "A",
            50,
            0,
        )
        result = sim.compare(1, 0, 120)
        self.assertIn("若为工兵", str(result["原地可能被吃或兑"]))
        current = str(result["分支"][0]["下家可吃或兑落子"])
        self.assertIn("31→121", current)
        self.assertIn("攻原地需工兵", current)
        self.assertNotIn("仍能攻我", current)

    def test_camps_show_same_protection_with_different_targets(self):
        state = dict(scenario({42: "B军长", 50: "A排长"}), active="B", _agent=True)
        query, ids, _ = tools(state)
        comparison = query["compare"]({"moves": [ids[43, 47], ids[43, 37]]})
        for item, targets in zip(comparison, ([51], []), strict=True):
            self.assertEqual(item["原地可能被吃或兑"], "营内免攻")
            branch = item["分支"][0]
            self.assertEqual(branch["落点"], "营内免攻")
            self.assertEqual(branch.get("比原地新增目标", []), targets)

    def test_alternative_coordinates_and_real_continuations_have_distinct_semantics(
        self,
    ):
        state = scenario({})
        query, ids, menu = tools(state)
        a, b = ids[1, 2], ids[1, 6]
        for args in ({"moves": [[1, 2], [1, 6]]}, {"move": a, "moves": [[1, 6]]}):
            data = query["analyze"](args)
            self.assertIn("分别", next(iter(data)))
            self.assertEqual(
                next(iter(data.values())), query["compare"]({"moves": [a, b]})
            )
            self.assertEqual(player.preview_numbers("analyze", args, menu), [a, b])
        seq = query["analyze"]({"moves": [[1, 2], [31, 32]]})
        self.assertEqual([r["后续"] for r in seq[0]], ["轮到西", "轮到北"])

    def test_invalid_line_can_be_repaired_and_followed_up_in_same_four_requests(self):
        state = dict(scenario({}), _agent=True)
        answers = [
            reply("analyze", moves=[[1, 2], [2, 2]]),
            reply("compare", moves=[1, 2]),
            reply("inspect", square=2, after=2),
            reply("play", move=2, reason="我先试试"),
        ]
        with (
            patch.object(room_usage, "chat", side_effect=answers) as send,
            patch.object(connections, "token_for", return_value=""),
        ):
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        self.assertFalse(row["failed"])
        self.assertEqual(send.call_count, 4)
        events = [
            json.loads(call.kwargs["messages"][-1]["content"])
            for call in send.call_args_list
        ]
        self.assertEqual([d.get("剩余查询批次") for d in events], [2, 2, 1, None])
        self.assertIn("轮到西", events[1]["调用未通过"])
        self.assertEqual(events[-1]["本轮仅可提交"], ["play"])
        self.assertEqual(row["requests"][0]["code"], "illegal_line")
        self.assertEqual(row["requests"][-1]["preview_count"], 2)
        self.assertTrue(row["requests"][-1]["chosen_previewed"])
        self.assertEqual(len(row["attempts"]), 3)

    def test_two_distinct_batches_are_delivered_before_play(self):
        state = dict(g.create(0), _agent=True)

        def batch(start):
            return (
                json.dumps(
                    {
                        "calls": [
                            {"tool": "inspect", "square": i}
                            for i in range(start, start + 4)
                        ]
                    }
                ),
                {},
            )

        answers = [batch(91), batch(101), reply("play", move=1, reason="我试试")]
        with (
            patch.object(room_usage, "chat", side_effect=answers) as send,
            patch.object(connections, "token_for", return_value=""),
        ):
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        msgs = send.call_args.kwargs["messages"]
        self.assertFalse(row["failed"])
        self.assertEqual(
            [
                q["结果"]["格"]
                for k in (3, 5)
                for q in json.loads(msgs[k]["content"])["工具结果"]
            ],
            [91, 92, 93, 94, 101, 102, 103, 104],
        )
        self.assertEqual(json.loads(msgs[5]["content"])["本轮仅可提交"], ["play"])

    def test_camp_history_reports_actual_lines_and_stops_at_gaps(self):
        state = dict(scenario({42: "B军长", 50: "A排长"}), active="B", _agent=True)
        state = g.step(state, {"B": [42, 46]})[0]
        view = memory.project(state, "B", MODELS["B"])
        original = copy.deepcopy(view)
        self.assertEqual(
            effects.recent(view, "B"), ["1步 军长43营→47营 行军 可攻无→51 受攻无→无"]
        )
        self.assertEqual(view, original)
        self.assertFalse(effects.recent(dict(view, turn=2), "B"))
        view["players"]["C"]["ko_turn"] = 1
        self.assertFalse(effects.recent(view, "B"))

    def test_restore_lost_piece_with_own_known_rank_only(self):
        state = scenario({0: "A工兵", 1: "B旅长"})
        after = g.step(state, {"A": [0, 1]})[0]
        self.assertEqual(
            effects.recent(memory.project(after, "A", MODELS["A"]), "A"),
            ["1步 工兵1→2 失利"],
        )
        state["board"][1] = "B师长"
        other = g.step(state, {"A": [0, 1]})[0]
        self.assertEqual(
            effects.recent(memory.project(other, "A", MODELS["A"]), "A"),
            ["1步 工兵1→2 失利"],
        )
