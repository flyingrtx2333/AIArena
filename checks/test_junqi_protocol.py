"""The active seat sees a masked board, an actionable menu and its own history."""

import json
from itertools import pairwise
from unittest import TestCase
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import (
    ai,
    analysis,
    atlas,
    memory,
    persona,
    protocol,
    social,
    thinking,
    tools,
)
from games.junqi import engine as g
from games.junqi.tactics import Position

KIMI = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
HY = "flyingrtx|workbuddy_4080:hy4.1-flash"
GEMINI = "gemini|models/gemini-3.5-flash-lite"
LUNA = "openai|gpt-6-luna"
MODELS = {"A": KIMI, "B": GEMINI, "C": HY, "D": LUNA}
NAMES = {"A": "Kimi", "B": "Gemini", "C": "混元四", "D": "GPT"}


def tool(name, ident="c1", **args):
    return {
        "type": "function",
        "id": ident,
        "function": {"name": name, "arguments": json.dumps(args)},
    }


def answer(*calls):
    return "", {"_tool_calls": list(calls), "_finish": "tool_calls"}


def raw(text="", calls=None):
    return {
        "choices": [
            {
                "message": {"content": text, "tool_calls": calls or []},
                "finish_reason": "tool_calls" if calls else "stop",
            }
        ]
    }


class Menu(TestCase):
    def setUp(self):
        self.st = g.create(0)
        self.settings = self.enterContext(
            patch("aiarena.models.connections.settings", return_value=connections.options())
        )
        self.enterContext(patch("aiarena.models.connections.token_for", return_value=""))

    def decide(self, model=KIMI, **kwargs):
        return ai.decide_turn(self.st, {"models": dict(MODELS, A=model)}, **kwargs)["A"]

    def test_seat_rotation_and_numbered_legal_destinations(self):
        for s in g.SEATS:
            self.st["active"] = s
            grid = atlas.rows(s)
            start = 30 * g.SEATS.index(s)
            self.assertEqual(grid[-1][6:11], tuple(range(start + 25, start + 30)))
            self.assertCountEqual(
                [i for row in grid for i in row if i is not None], range(129)
            )
            view = memory.project(self.st, s, MODELS[s])
            view.update(names=NAMES, atlas=True, advisor=True)
            p = Position(view)
            menu = p.menu()
            view["routes"] = [ai.orders.binding(p.board, m) for m in menu.values()]
            msg = ai.prompts(view, menu, str, position=p, grouped=True)
            data = json.loads(msg[1]["content"])
            self.assertIn("对局程序", data["来源"])
            self.assertIn(atlas.diagram(p), data.values())
            groups = data["全部合法行动"]
            for n, (a, b, _) in enumerate(menu.values(), 1):
                group = groups[p.board[a][1:] + str(a + 1)]
                self.assertRegex(group, rf"(?:^| ){n}={b + 1}(?:\(| |$)")
            self.assertNotIn("核对", data)

    def test_swapped_unknowns_cannot_influence_map_advice_or_tools(self):
        def observation():
            p = Position(memory.project(self.st, "A", KIMI))
            return (
                atlas.diagram(p),
                atlas.joint_targets(p),
                tools.preview(p, 0, 34),
                p.enemy[34],
            )

        initial = observation()
        b = self.st["board"]
        other = next(i for i in range(30, 34) if b[i] != b[34])
        b[other], b[34] = b[34], b[other]
        self.assertEqual(initial, observation())
        p = Position(memory.project(self.st, "A", KIMI))
        self.assertEqual(analysis.opening_matchup(p, "旅长", 34), (0, 3, 5))
        self.assertTrue(analysis.bad_opening_trade(p, "旅长", 34))
        self.assertIn("排长", p.enemy[34])
        p.view["tracked_from_start"] = False
        self.assertIsNone(analysis.opening_matchup(p, "旅长", 34))

    def test_native_read_then_submit_bound_to_call_ids(self):
        first = tool("inspect_piece", cell=35)
        first["extra_content"] = {"google": {"thought_signature": "opaque"}}
        second = tool("compare_moves", "c2", moves=[1, 2])
        with patch(
            "aiarena.models.connections.chat",
            side_effect=[
                answer(first, second),
                answer(tool("submit_move", move=1, plan="调整", mind=[])),
            ],
        ) as chat:
            row = self.decide(GEMINI)
        self.assertFalse(row["failed"])
        a, b = [call.kwargs for call in chat.call_args_list]
        self.assertEqual(len(a["tools"]), 8)
        self.assertEqual(a["tools"], b["tools"])
        self.assertEqual(a["messages"], b["messages"][:2])
        self.assertEqual(b["tool_choice"]["function"]["name"], "submit_move")
        params = b["tools"][0]["function"]["parameters"]["properties"]
        self.assertEqual(set(params), {"move", "mind", "tactic", "plan"})
        self.assertEqual(params["move"], {"type": "integer", "minimum": 1})
        m = b["messages"]
        self.assertEqual(
            [x["role"] for x in m], ["system", "user", "assistant", "tool", "tool"]
        )
        self.assertEqual([x["tool_call_id"] for x in m[-2:]], ["c1", "c2"])
        self.assertEqual(m[2]["tool_calls"][0], first)
        self.assertNotIn("opaque", str(row))
        self.assertEqual(row["action"], [0, 6])
        self.assertEqual(row["tools"], ["棋子", "比较"])
        self.assertNotIn("quip", row["broadcast"])

    def test_stable_prefix_does_not_hard_code_a_turn_or_hide_legal_moves(self):
        for model in (LUNA, HY, GEMINI):
            st = g.create(0)
            self.st = st
            with patch("aiarena.models.connections.chat", return_value=('{"move":1}', {})) as chat:
                self.decide(model)
                first = chat.call_args_list[0].kwargs
                chat.reset_mock()
                st["quiet"] = 12
                st["board"][0] = ""
                st["players"]["C"]["alive"] = False
                self.decide(model)
                second = chat.call_args_list[0].kwargs
            self.assertEqual(first["messages"][0], second["messages"][0])
            self.assertEqual(first.get("tools"), second.get("tools"))
            self.assertEqual(
                first.get("response_format"), second.get("response_format")
            )
            data = json.loads(second["messages"][1]["content"])
            self.assertIn("一打二", data["局势"])
            self.assertNotIn("工兵核算（编号）", data)
            self.assertNotIn("已折返的同一子", data)
            self.assertNotIn("残局行动顺序，从我开始", data)
            self.assertNotIn("收束", data)
            for a, b in g.MAP["curves"]:
                self.assertIn(f"{a + 1}-{b + 1}", data["弯道"])
            for h in g.HQ:
                self.assertEqual(
                    data["本部相邻格"][str(h + 1)], sorted(j + 1 for j in g.ROAD[h])
                )
            self.assertNotEqual(
                data["合法编号范围"],
                json.loads(first["messages"][1]["content"])["合法编号范围"],
            )

    def test_compare_only_computes_new_evidence_and_preserves_the_chosen_id(self):
        p = Position(memory.project(self.st, "A", KIMI))
        menu = p.menu()
        p.view["compared"] = (1, 3)
        with patch.object(tools, "preview", wraps=tools.preview) as preview:
            _, facts = tools.query(p, menu, ["比较 1 2 2 3"])[0]
        preview.assert_called_once_with(p, *list(menu.values())[1][:2])
        self.assertEqual(set(facts), {1, 2, 3})
        self.assertIn("重点对照", facts[1])
        self.assertIn("分支", facts[2])
        self.assertIn("重点对照", facts[3])

    def test_rejected_arguments_are_useful_but_do_not_save_raw_provider_data(self):
        for val in ['{"move":"1","plan":"private"}', {"move": 1}, "not JSON"]:
            bad = tool("submit_move")
            bad["function"]["arguments"] = val
            bad["extra_content"] = {"google": {"thought_signature": "opaque"}}
            with patch("aiarena.models.connections.chat", return_value=answer(bad)):
                row = self.decide(HY)
            self.assertEqual(row["failure_kind"], "invalid")
            req = row["requests"][0]
            self.assertTrue(req["error"])
            self.assertEqual(req["rejected"][0]["name"], "submit_move")
            self.assertNotIn("opaque", str(row))
            self.assertNotIn("private", str(row))
        self.assertIsNone(ai.cached_tokens({}))
        self.assertEqual(ai.cached_tokens({"cached_tokens": 0}), 0)
        self.assertEqual(ai.cached_tokens({"prompt_cache_hit_tokens": 128}), 128)

    def test_partner_loss_does_not_expose_a_hidden_ally_or_recommend_a_blind_recapture(
        self,
    ):
        from checks.test_junqi_strategy import scenario

        windows = []
        for rank in ("排长", "旅长"):
            st = scenario({0: "A旅长", 2: "B司令", 4: "C" + rank, 21: "A连长"})
            st["active"] = "C"
            st, _ = g.step(st, {"C": (4, 2)})
            st["active"] = "A"
            p = Position(memory.project(st, "A", KIMI))
            menu = p.menu()
            n = next(k for k, m in menu.items() if m[:2] == (0, 2))
            self.assertTrue(analysis.partner_loss(p, 2))
            self.assertIn("追撞强子", str(tools.risk_check(p, menu, n)))
            windows.append(atlas.partner_window(p, menu))
            self.assertIn("队友军衔未知", str(windows[-1]))
            p.view["log"].insert(0, {"seat": "B", "path": [2, 3], "outcome": "行军"})
            self.assertFalse(analysis.partner_loss(p, 2))
        self.assertEqual(*windows)

    def test_common_warnings_never_hide_a_move_specific_risk(self):
        same = "敌人已经离开这个位置，空走不能吃子，新落点可能受到反击"
        d = atlas.action_groups(
            {"工兵2": [(1, 35, [same, "受攻1"])], "师长3": [(2, 35, [same, "疑炸"])]}
        )
        self.assertEqual(d["格注（同一终点共有风险）"][35], same)
        self.assertIn("受攻1", d["全部合法行动"]["工兵2"])
        self.assertNotIn("疑炸", d["全部合法行动"]["工兵2"])
        self.assertIn("疑炸", d["全部合法行动"]["师长3"])
        self.assertEqual(str(d).count(same), 1)

    def test_mine_bound_keeps_casualties_and_tempo_respects_a_supported_breach(self):
        from checks.test_junqi_strategy import scenario

        state = scenario(
            {
                6: "A炸弹",
                51: "B地雷",
                50: "A团长",
                30: "",
                90: "",
                55: "B地雷",
                57: "B地雷",
                38: "B师长",
            }
        )
        v = g.command_view(state, "A")
        ranks = {i: ("地雷", "团长") for i in [51, 55, 57, 58]}
        ranks[56] = ("旗",)
        domains = dict(ranks)
        v.update(
            ranks=ranks, quiet=18, constraints=({i: i for i in ranks}, domains, [])
        )
        p = Position(v)
        lines = analysis.mine_blockade(p)[57]
        self.assertEqual(lines["至少雷数"], 2)
        self.assertEqual(lines["本部外已排除雷的敌子"], [39])
        # One further mine could have been a removed piece.
        domains[54] = ("地雷", "工兵")
        self.assertFalse(analysis.mine_blockade(p))
        m = p.menu()
        ids = {mv[:2]: i for i, mv in enumerate(m.values(), 1)}
        n, _, hits, relay, _ = analysis.bomb_routes(p, ids, 51)[analysis.BOMB_LINES][0]
        self.assertEqual((hits, relay), ([], [51]))
        with patch.object(
            analysis,
            "attack_options",
            return_value=[[1, "团长", [51, 52], "接战", 52, [], []]],
        ):
            self.assertIsNone(tools.risk_check(p, m, list(m)[n - 1]))

    def test_bomb_opens_a_gate_but_it_takes_another_piece_to_follow(self):
        from checks.test_junqi_strategy import scenario

        for src in (46, 6):
            state = scenario({src: "A炸弹", 51: "B地雷", 50: "A团长", 52: "B军长"})
            v = g.command_view(state, "A")
            v["ranks"] = {51: ("地雷", "营长")}
            p = Position(v)
            m = p.menu()
            board = list(p.board)
            _, info = tools.query(p, m, ["拆雷 52"])[0]
            choices = next(rows for k, rows in info.items() if k.startswith("炸弹同灭"))
            self.assertTrue(choices)
            for number, route, risks, relay, blocked in choices:
                self.assertEqual(list(m.values())[number - 1][:2], (src, route[1] - 1))
                self.assertEqual(
                    (route[0], route[-1], relay, blocked), (src + 1, 52, [51], [53])
                )
                shadow = board.copy()
                for a, b in pairwise(route):
                    self.assertIn(b - 1, g.destinations(shadow, a - 1))
                    if b != 52:
                        self.assertFalse(shadow[b - 1])
                    shadow[b - 1], shadow[a - 1] = shadow[a - 1], ""
                self.assertTrue(all(square in route[1:-1] for square, _ in risks))
            self.assertEqual(p.board, board)
            self.assertEqual(p.enemy[51], ("地雷", "营长"))

    def test_unprotected_step_into_a_known_capture_is_distinct_from_a_possible_trade(
        self,
    ):
        from checks.test_junqi_strategy import scenario

        st = scenario({0: "A连长", 2: "B旅长", 21: "A工兵"})
        view = g.command_view(st, "A")
        view["ranks"] = {2: ("旅长", "师长")}
        risk = "下家3能吃，本军无法立即换回"
        self.assertIn(risk, analysis.alerts(Position(view), 0, 1))
        view["board"][4] = "A军长"
        self.assertNotIn(risk, analysis.alerts(Position(view), 0, 1))
        view["board"][4] = ""
        view["ranks"] = {2: ("排长", "旅长")}
        self.assertNotIn(risk, analysis.alerts(Position(view), 0, 1))

    def test_query_after_the_final_result_reports_the_limit(self):
        with self.assertRaisesRegex(ValueError, "超过查询轮数"):
            protocol.unpack(
                *answer(tool("simulate_moves", moves=[5], deep=True)), final=True
            )

    def test_next_player_only_and_engineer_reach_is_not_a_capture(self):
        from checks.test_junqi_strategy import scenario

        st = scenario({0: "A工兵", 2: "B旅长", 4: "A军长", 21: "A连长"})
        view = g.command_view(st, "A")
        view["ranks"] = {2: ("旅长", "团长")}
        p = Position(view)
        self.assertIn([1, "工兵", 3, [5]], analysis.immediate_losses(p))
        line = tools.preview(p, 0, 1)
        self.assertNotIn("下手可进攻", line)
        self.assertNotIn(3, line["若存活下手可试雷旗"])
        self.assertNotIn(3, line.get("下手至多同灭", []))
        view["ranks"] = {2: ("工兵", "旅长")}
        self.assertFalse(
            any(x[0] == 1 for x in analysis.immediate_losses(Position(view)))
        )
        view["players"]["B"]["alive"] = False
        view["ranks"] = {2: ("旅长",)}
        self.assertFalse(analysis.immediate_losses(Position(view)))

    def test_deep_simulation_is_not_lost_after_three_real_queries(self):
        with patch(
            "aiarena.models.connections.chat",
            side_effect=[
                answer(
                    tool("inspect_piece", cell=35),
                    tool("threats", "c2", cell=1),
                    tool("simulate_moves", "c3", moves=[1, 2], deep=True),
                ),
                answer(tool("submit_move", move=1)),
            ],
        ) as chat:
            row = self.decide(HY)
        self.assertFalse(row["failed"])
        self.assertEqual(
            [a["effort"] for a in row["audit"]["attempts"]], ["medium", "high"]
        )
        self.assertEqual(
            len([m for m in chat.call_args.kwargs["messages"] if m["role"] == "tool"]),
            3,
        )

        evidence = json.loads(chat.call_args.kwargs["messages"][-1]["content"])
        result = evidence["结果"]
        self.assertEqual(set(result), {"1", "2"})
        for row in result.values():
            self.assertIn("走法", row)
            for branch in row["分支"].values():
                self.assertIn("旗前路线", branch)
        self.assertNotIn("样本", str(evidence))

    def test_blind_defusal_distinguishes_a_real_relay_from_a_possible_bend(self):
        # Public geometry from game 13. An ally in the centre can only
        # return by turning on a rail. Its rank is private.
        st = g.create(2)
        pieces = {
            26: "A旗",
            56: "B旗",
            86: "C旗",
            116: "D旗",
            60: "C工兵",
            113: "D地雷",
            118: "D营长",
            108: "D团长",
            30: "B工兵",
            123: "A工兵",
        }
        st["board"] = [pieces.get(i, "") for i in range(129)]
        view = g.command_view(st, "C")
        p = Position(view)
        data = tools.preview(p, 60, 113)["拆后接力"]
        self.assertIn("代价", data)
        self.assertIn("未证雷", data["前提"])
        view["ranks"] = {123: ("工兵",)}
        self.assertNotIn("代价", tools.preview(Position(view), 60, 113)["拆后接力"])
        self.assertEqual(view["board"][123], "A?")

    def test_both_flags_revealed_does_not_invent_a_bomb_or_answer_the_wrong_player(
        self,
    ):
        st = self.st
        st["board"][0], st["board"][34] = "A司令", "B司令"
        after, _ = g.step(st, {"A": (0, 34)})
        utterance = {"seat": "A", "turn": 1, "to": "C", "quip": "快看我这边"}
        data, parent, _ = social.context(after, "B", MODELS, [utterance], NAMES)
        self.assertIsNone(parent)
        self.assertIn("旁听", data)
        self.assertNotIn(utterance["quip"], str(data))
        self.assertEqual(data["这一步亮旗的人"], ["Kimi", "Gemini"])
        self.assertNotIn("交换中的未知", data)
        self.assertNotIn("接话", data)
        self.assertEqual(data["刚刚"]["司令阵亡亮旗"], ["Kimi", "Gemini"])

    def test_weak_scout_cannot_be_assumed_to_reach_an_exposed_flag(self):
        st = g.create(2)
        pieces = {
            26: "A旗",
            56: "B旗",
            86: "C旗",
            116: "D旗",
            106: "C排长",
            111: "D地雷",
            118: "D营长",
            90: "D旅长",
            83: "C工兵",
        }
        st["board"] = [pieces.get(i, "") for i in range(129)]
        st["players"]["D"]["revealed"] = True
        p = Position(g.command_view(st, "C"))
        self.assertIn(116, p.confirmed)
        self.assertEqual(analysis.entry_condition(p, 106, 111), "仅胜工兵")
        self.assertIn("仅胜工兵", tools.preview(p, 106, 111)["占格前提"])
        menu = p.menu()
        k = next(k for k, m in menu.items() if m[:2] == (106, 111))
        review = tools.risk_check(p, menu, k)
        self.assertIn("雷仍在", review["试雷代价"])
        self.assertEqual(review["本手能占格的条件"], "仅胜工兵")

    def test_last_engineer_is_a_real_defender_against_a_proven_enemy_engineer(self):
        st = g.create(2)
        pieces = {
            26: "A旗",
            56: "B旗",
            86: "C旗",
            116: "D旗",
            81: "B工兵",
            82: "C工兵",
            30: "B排长",
            60: "C旅长",
            118: "D营长",
            90: "D旅长",
        }
        st["board"] = [pieces.get(i, "") for i in range(129)]
        view = g.command_view(st, "C")
        view["ranks"] = {81: ("工兵",)}
        p = Position(view)
        self.assertEqual(p.field["工兵"], 1)
        self.assertTrue(analysis.trades_for_flag(p, 82, 81))
        self.assertIn("贴旗", tools.preview(p, 82, 81)["确定"])
        self.assertFalse(analysis.alerts(p, 82, 81))

    def test_joint_attack_is_a_public_event_not_a_private_order(self):
        older = {
            "turn": 178,
            "seat": "A",
            "enemy": "B",
            "path": [20, 39],
            "outcome": "同归于尽",
        }
        now = {
            "turn": 180,
            "seat": "C",
            "enemy": "B",
            "path": [125, 128],
            "outcome": "同归于尽",
            "out": {},
            "reveal": [],
        }
        self.assertIs(social.two_fronts([now, older]), older)
        self.assertIsNone(social.two_fronts([now, dict(older, seat="C")]))
        self.assertIsNone(social.two_fronts([now, dict(older, enemy="D")]))
        self.assertIsNone(social.two_fronts([now, dict(older, path=[20, 128])]))

    def test_scout_loss_is_private_and_does_not_recycle_victory_mood(self):
        now = {
            "seat": "C",
            "enemy": "D",
            "outcome": "失利",
            "turn": 80,
            "path": [60, 113],
            "out": {},
            "reveal": [],
        }
        data = {
            "上一刻心情": "窃喜",
            "对GPT的印象": "心虚",
            "仅你知道的本步损失，禁止明说": "工兵",
        }
        persona.focus(data, now, "C", NAMES, MODELS, {}, None)
        self.assertIn("不是雷", data["你刚排除的可能"])
        self.assertNotIn("窃喜", str(data))
        self.assertNotIn("心虚", str(data))
        defender = {}
        persona.focus(defender, now, "D", NAMES, MODELS, {}, None)
        self.assertNotIn("工兵", str(defender))

    def test_allied_exchange_opens_a_real_approach_and_expires_on_reoccupation(self):
        st = g.create(3)
        st["board"] = [""] * 129
        for i, s in {26: "A旗", 56: "B旗", 86: "C旗", 116: "D旗", 92: "D工兵"}.items():
            st["board"][i] = s
        st["players"]["C"]["revealed"] = True
        st["log"] = [
            {
                "path": [82, 81],
                "seat": "C",
                "enemy": "B",
                "turn": 208,
                "outcome": "同归于尽",
            },
            {
                "path": [32, 81],
                "seat": "B",
                "enemy": "C",
                "turn": 207,
                "outcome": "攻克",
            },
        ]
        p = Position(g.command_view(st, "D"))
        menu = p.menu()
        data = atlas.partner_window(p, menu)
        self.assertEqual(data["队友参与互换，旗口已空"], 82)
        (n,) = data["可接力贴旗的编号（仍要看拦截）"]
        self.assertEqual(list(menu.values())[n - 1][:2], (92, 81))
        intervened = [{"path": [80, 81], "outcome": "行军"}, *st["log"]]
        self.assertIsNone(analysis.cleared_by_partner(intervened, "D", 81))

    def test_major_can_challenge_a_guard_only_if_it_cannot_be_taken_cleanly(self):
        st = self.st
        st["quiet"] = 15
        pieces = {
            26: "A旗",
            56: "B旗",
            123: "A军长",
            46: "A工兵",
            50: "B营长",
            51: "B地雷",
            54: "B地雷",
            55: "B地雷",
            52: "B连长",
            59: "B排长",
        }
        st["board"] = [pieces.get(i, "") for i in range(129)]
        for s in "CD":
            st["players"][s]["alive"] = False
        for revealed in (False, True):
            st["players"]["B"]["revealed"] = revealed
            v = g.command_view(st, "A")
            v["tracks"] = {50: {"moved": True, "wins": 0, "origin": 50}}
            p = Position(v)
            line = analysis.challenge(
                p, {m[:2]: i for i, m in enumerate(p.menu().values(), 1)}
            )
            if revealed:
                self.assertEqual(line[4], 51)
                self.assertIn("可同灭", line[3])
            else:
                self.assertIsNone(line)

    def test_single_note_does_not_invalidate_a_legal_submission(self):
        with patch(
            "aiarena.models.connections.chat",
            return_value=answer(tool("submit_move", move=1, mind="记 留意对方连胜子")),
        ) as chat:
            row = self.decide(HY)
        self.assertEqual(row["mind"], [("记", "留意对方连胜子")])
        self.assertFalse(row["failed"])
        chat.assert_called_once()

    def test_foreign_or_ambiguous_tools_never_commit(self):
        a = tool("submit_move", move=1)
        q = tool("recall", "r", turn=1)
        for calls, final in (
            ([a, q], False),
            ([q], True),
            ([q, q], False),
            ([a, a], False),
            ([tool("other", seat="B")], False),
            ([tool("inspect_piece", seat="D", cell=1)], False),
            ([tool("compare_moves", moves=[True])], False),
            ([tool("submit_move", move=True)], True),
            ([tool("submit_move", move=1, speech="越权")], False),
            ([tool("submit_move", move=1, mind=[{}])], False),
        ):
            with self.subTest(calls=calls), self.assertRaises(ValueError):
                protocol.unpack("", {"_tool_calls": calls}, final)
        for usage in ({"_finish": "length"}, {"_finish": "tool_calls"}):
            with patch(
                "aiarena.models.connections.chat",
                return_value=(
                    "",
                    dict(usage, _tool_calls=[tool("submit_move", move=999)]),
                ),
            ):
                self.assertTrue(self.decide()["failed"])

    def test_rejection_in_either_round_retries_as_a_complete_json_exchange(self):
        q = tool("compare_moves", moves=[1, 2])
        for second in (False, True):
            rejected = connections.PlatformError("http", "unsupported tools", 400)
            results = (
                [raw(calls=[q]), rejected]
                if second
                else [rejected, raw('{"ask":["比较 1 2"]}')]
            )
            with patch(
                "aiarena.models.connections.call", side_effect=[*results, raw('{"move":1}')]
            ) as send:
                row = self.decide(GEMINI)
            self.assertFalse(row["failed"])
            self.assertTrue(row["audit"]["json_only"])
            self.assertEqual(send.call_count, 3)
            final = send.call_args.args[2]
            self.assertNotIn("tools", final)
            self.assertEqual(
                [m["role"] for m in final["messages"]],
                ["system", "user", "assistant", "user"],
            )
            self.assertIn("查询结果", json.loads(final["messages"][-1]["content"]))
            self.assertNotIn("tool_calls", final["messages"][-2])

    def test_luna_only_enumerates_ids_during_last_resort_correction(self):
        for repair in (False, True):
            with patch("aiarena.models.connections.chat", return_value=('{"move":1}', {})) as chat:
                row = self.decide(LUNA, correction=repair)
            self.assertFalse(row["failed"])
            self.assertNotIn("tools", chat.call_args.kwargs)
            props = chat.call_args.kwargs["response_format"]["json_schema"]["schema"][
                "properties"
            ]
            self.assertNotIn("route", props)
            if repair:
                self.assertEqual(props["move"]["enum"][0], 1)
                self.assertEqual(list(props), ["move"])
            else:
                self.assertEqual(props["move"], {"type": "integer", "minimum": 1})
                self.assertIn("ask", props)
                self.assertEqual(row["audit"]["effort"], "medium")

    def test_hy_automatic_review_does_not_consume_its_entire_thinking_window(self):
        for phase in ("quiet", "contact", "race", "apply", "repair"):
            self.assertEqual(thinking.choose(HY, phase)["mode"], "off")
        self.assertEqual(thinking.choose(HY, "study")["mode"], "off")
        self.assertEqual(thinking.choose(KIMI, "study")["effort"], "medium")
        for model in MODELS.values():
            for mode, effort in (("auto", "high"), ("on", "low"), ("off", "low")):
                opts = connections.options(
                    {"mode": mode, "effort": effort, "budget": 2048}
                )
                self.settings.return_value = opts
                for phase in ("quiet", "race", "study"):
                    self.assertEqual(thinking.choose(model, phase), opts)

    def test_stream_keeps_only_the_temporary_gemini_signature(self):
        c = tool("threats", cell=3)
        c["extra_content"] = {
            "google": {"thought_signature": "secret"},
            "other": "drop",
        }
        chunks = [
            {"choices": [{"delta": {"tool_calls": [c]}, "finish_reason": "tool_calls"}]}
        ]
        message = connections.read_stream(
            [("data: " + json.dumps(x)).encode() for x in chunks], "", lambda _: None
        )["choices"][0]["message"]
        self.assertEqual(connections.tool_signature(message["tool_calls"][0]), "secret")
        self.assertNotIn("drop", str(message))

    def test_silent_encounters_are_personal_and_dont_follow_replacements(self):
        now = {
            "seat": "A",
            "enemy": "B",
            "outcome": "失利",
            "turn": 7,
            "out": False,
            "reveal": False,
        }
        book = {}
        persona.update(book, now, "A", NAMES, MODELS)
        self.assertIn("主动撞输", book["encounters"][0]["result"])
        self.assertIn("我没动", persona.role(now, "B", NAMES))
        later = dict(now, turn=14, outcome="攻克")
        for models, parent, remember in (
            (MODELS, None, True),
            (dict(MODELS, B=HY), None, False),
            (MODELS, {"turn": 14}, False),
        ):
            data = {}
            persona.focus(data, later, "A", NAMES, models, book, parent)
            self.assertIn("主动吃", data["刚刚"])
            self.assertEqual("记忆中的交锋（非当前）" in data, remember)
        for i in range(10):
            persona.update(book, dict(now, turn=8 + i), "A", NAMES, MODELS)
        self.assertEqual(len(book["encounters"]), 6)
