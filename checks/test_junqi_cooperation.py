"""Attack tempo, partner awareness and speech order on masked boards."""

import json
import unittest
from unittest.mock import patch

from checks.test_junqi_social import LINEUP
from checks.test_junqi_strategy import scenario
from games.junqi import ai, analysis, briefing, memory, social, table, tools
from games.junqi import engine as g
from games.junqi.tactics import Position


def prepare(extra, quiet=10):
    st = scenario({0: "", 30: "", 90: "", 60: "", 21: "A连长", 10: "A营长", **extra})
    st["quiet"] = quiet
    pos = Position(memory.project(st, "A", LINEUP["A"]))
    ids = {move[:2]: i for i, move in enumerate(pos.menu().values(), 1)}
    return pos, ids


class Initiative(unittest.TestCase):
    def test_last_mobile_unit_cannot_capture_two_flags(self):
        st = scenario({51: "A军长", 0: "", 60: "", 86: ""})
        st["players"]["C"]["alive"] = False
        st["players"]["B"]["revealed"] = True
        p = Position(memory.project(st, "A", LINEUP["A"]))
        self.assertTrue(analysis.last_army(p))
        menu = p.menu()
        choice = next(k for k, v in menu.items() if v[1] == 56)
        self.assertIn("锁死", tools.risk_check(p, menu, choice)["复核"])
        self.assertNotIn(analysis.reply(p.view)[1], g.HQ)
        self.assertFalse(analysis.flag_window(p, 51, 51))
        p.view.update(
            advisor=True,
            plan="下一步拿下西军旗",
            routes=[ai.orders.binding(p.board, m) for m in menu.values()],
        )
        prompt = ai.prompts(p.view, menu, str, position=p, grouped=True)[-1]["content"]
        self.assertNotIn("下一步拿下西军旗", prompt)
        self.assertIn("夺旗后也会锁死的编号", prompt)
        self.assertNotIn("静态夺旗路径", prompt)
        st["players"]["D"]["alive"] = False
        self.assertFalse(
            analysis.last_army(Position(memory.project(st, "A", LINEUP["A"])))
        )

    def test_only_exit_never_reopens_review_to_capture_a_losing_flag(self):
        # A replay-shaped stand-in for game 12, moves 315 and 321.
        st = scenario({0: "", 60: "", 86: "", 117: "A军长"})
        st["players"]["C"]["alive"] = False
        st["players"]["D"]["revealed"] = True
        p = Position(memory.project(st, "A", LINEUP["A"]))
        p.loops.add((117, 112))
        menu = p.menu()
        key = next(k for k, m in menu.items() if m[:2] == (117, 112))
        self.assertTrue(analysis.only_exit(p, 112))
        self.assertEqual(analysis.alerts(p, 117, 112), [])
        self.assertIsNone(tools.risk_check(p, menu, key))
        self.assertEqual(analysis.reply(p.view), (117, 112))
        self.assertFalse(analysis.flag_window(p, 112, 117))
        win, _ = g.step(st, {"A": (117, 116)})
        info, _, _ = social.context(win, "A", LINEUP, [], g.NAMES)
        self.assertIn("真旗", info["决定性事件"])
        self.assertIn("无棋可走", info["你的后果"])
        end, _ = g.step(win, {"B": (30, 31)})
        self.assertEqual(end["result"], "东西联军胜")
        info, _, _ = social.context(end, "A", LINEUP, [], g.NAMES)
        self.assertIn("无棋可走", info["决定性事件"])
        self.assertNotIn("前因", info)
        self.assertEqual(info["终局"], "你们输了")

    def test_encirclement_requires_observed_mines_and_one_remaining_enemy(self):
        st = scenario({0: "A师长", 1: "B连长", 30: "", 90: "", 116: "", 118: ""})
        st["players"]["D"]["alive"] = False
        st["players"]["B"]["revealed"] = True
        for i in g.ROAD[56]:
            st["board"][i] = "B地雷"
        v = memory.project(st, "A", LINEUP["A"])
        v["ranks"] = {i: ("地雷",) for i in g.ROAD[56]}
        v["ranks"][1] = ("军长", "旅长")

        def lines(view):
            p = Position(view)
            ids = {m[:2]: n for n, m in enumerate(p.menu().values(), 1)}
            return analysis.containment(p, ids)

        self.assertEqual(lines(v)["仅余活动敌子"], 2)
        self.assertIn("直接拦截", str(lines(v)))
        v["ranks"][51] = ("地雷", "排长")
        self.assertFalse(lines(v))

    def test_two_sided_attack_uses_no_ally_rank(self):
        lines = []
        for ally in ("工兵", "司令"):
            for target in ("师长", "连长"):
                pos, ids = prepare({0: "A团长", 2: "B" + target, 4: "C" + ally})
                self.assertEqual(pos.board[4], "C?")
                options = analysis.attack_options(pos, ids)
                self.assertEqual(
                    options[0][:6], [ids[0, 2], "团长", [1, 3], "现在打", 3, [5]]
                )
                lines.append(options)
        self.assertTrue(all(line == lines[0] for line in lines))

    def test_central_railway_is_neither_friendly_territory_nor_a_rescue(self):
        p, _ = prepare({0: "A团长", 126: "B旅长"})
        self.assertNotIn("", p.friends)
        self.assertIn("中央铁路", ai.board_caption(0, 126, p))

    def test_vacated_rail_can_open_a_teammate_attack(self):
        p, ids = prepare({0: "C排长", 1: "A工兵", 2: "B旅长"})
        self.assertNotIn(2, g.destinations(p.board, 0))
        option = analysis.attack_options(p, ids)[0]
        n, _, (a, b), _, target, ally, _ = option
        self.assertEqual((a, target, ally), (2, 3, [1]))
        self.assertEqual(n, ids[a - 1, b - 1])
        after = p.board.copy()
        after[b - 1], after[a - 1] = after[a - 1], ""
        self.assertIn(2, g.destinations(after, 0))

    def test_review_compares_shuffle_without_forcing_attack(self):
        for quiet in (0, 10):
            p, ids = prepare({0: "A团长", 2: "B旅长", 4: "C连长"}, quiet)
            menu = p.menu()
            choice = list(menu)[ids[10, 5] - 1]
            before = p.board.copy()
            review = tools.risk_check(p, menu, choice) or {}
            self.assertEqual("抢先手" in str(review), bool(quiet))
            if quiet:
                self.assertEqual(review["暂选"], [ids[10, 5], 11, 6])
            self.assertEqual(p.board, before)
            self.assertEqual(p.menu(), menu)

    def test_no_competing_orders_during_flag_attack(self):
        p, ids = prepare({0: "A团长", 2: "B旅长", 4: "C连长", 21: "D师长"})
        self.assertTrue(p.intruders)
        self.assertFalse(analysis.attack_options(p, ids))

    def test_scout_not_sent_to_attack_a_moving_piece(self):
        p, ids = prepare({0: "A工兵", 2: "B旅长", 4: "C连长"})
        self.assertIn((0, 2), ids)
        for n, _, path, *_ in analysis.attack_options(p, ids):
            self.assertNotEqual(n, ids[0, 2])
            self.assertEqual(ids[path[0] - 1, path[1] - 1], n)

    def test_partner_loss_discourages_another_small_piece_without_leaking_its_rank(
        self,
    ):
        for ally in ("C排长", "C连长"):
            st = scenario({0: "A营长", 2: "B团长", 4: ally, 21: "A连长"})
            st["active"] = "C"
            st, _ = g.step(st, {"C": (4, 2)})
            st["active"] = "A"
            p = Position(memory.project(st, "A", LINEUP["A"]))
            self.assertEqual(p.view["tracks"][2]["defeated"], [])
            self.assertIn("追撞强子", str(analysis.alerts(p, 0, 2)))
            ids = {m[:2]: i for i, m in enumerate(p.menu().values(), 1)}
            self.assertNotIn(ids[0, 2], [r[0] for r in analysis.attack_options(p, ids)])
            self.assertIn((0, 2), ids)

    def test_continuation_only_for_the_same_seat_and_same_target(self):
        st = scenario(
            {
                0: "A团长",
                2: "B旅长",
                4: "C连长",
                21: "A连长",
                10: "A营长",
                60: "",
                90: "",
                30: "",
            }
        )
        st["turn"] = 1
        st["_books"] = {
            "A": {
                "owner": LINEUP["A"],
                "audit": {
                    "owner": LINEUP["A"],
                    "turn": 1,
                    "dst": 0,
                    "route": "团长6>1",
                    "result": "行军",
                    "follow": [1, 3],
                },
            }
        }
        v = memory.project(st, "A", LINEUP["A"])
        p = Position(v)
        ids = {m[:2]: i for i, m in enumerate(p.menu().values(), 1)}
        self.assertEqual(analysis.continuation(p, ids)[0], ids[0, 2])
        self.assertNotIn("follow_path", memory.project(st, "A", LINEUP["B"]))
        self.assertNotIn("follow_path", memory.project(st, "C", LINEUP["C"]))
        st["_journal"] = [[2, "B", 2, 1, "", "行军"], [3, "D", 3, 2, "", "行军"]]
        st["turn"] = 3
        self.assertNotIn("follow_path", memory.project(st, "A", LINEUP["A"]))

    def test_speculative_ally_warning_is_distinct_from_a_known_engineer(self):
        p, _ = prepare({0: "A团长", 2: "B旅长", 4: "C连长"})
        with (
            patch.object(analysis, "gates", return_value=[[87, 82, 3, [], ["工兵"]]]),
            patch.object(analysis, "reinforce", return_value=[]),
        ):
            self.assertFalse(analysis.urgent_gate(p))
            p.scouts = {2}
            self.assertTrue(analysis.urgent_gate(p))

    def test_double_attack_trade_does_not_invent_a_bomb(self):
        st = scenario(
            {
                0: "",
                30: "",
                90: "",
                60: "",
                86: "",
                126: "D司令",
                93: "A工兵",
                9: "A师长",
                111: "D地雷",
                114: "D排长",
            }
        )
        st["players"]["C"]["alive"] = False
        st.update(active="D", quiet=23)
        v = memory.project(st, "D", LINEUP["D"])
        for bomb in (False, True):
            v["ranks"] = {
                9: ("军长", "司令") + (("炸弹",) if bomb else ()),
                93: ("工兵",),
            }
            p = Position(v)
            m = p.menu()
            ids = {move[:2]: n for n, move in enumerate(m.values(), 1)}
            code = list(m)[ids[126, 90] - 1]
            review = tools.risk_check(p, m, code)
            if bomb:
                self.assertIn("炸弹", str(review))
            else:
                self.assertIsNone(review)
                double = analysis.attack_options(p, ids)[0]
                self.assertEqual(double[2], [127, 91])
                self.assertIn("同时威胁", double[3])

    def test_hidden_partner_can_cover_a_scout_without_sharing_ranks(self):
        for defender in ("B师长", "B排长", ""):
            st = scenario(
                {
                    0: "",
                    30: "",
                    90: "",
                    60: "",
                    86: "",
                    126: "D司令",
                    93: "A工兵",
                    51: "B地雷",
                    111: "D地雷",
                    114: "D排长",
                    46: defender,
                }
            )
            st["players"]["C"]["alive"] = False
            st["players"]["B"]["revealed"] = True
            st["active"] = "D"
            v = memory.project(st, "D", LINEUP["D"])
            v["ranks"] = {93: ("工兵",)}
            p = Position(v)
            self.assertEqual(analysis.urgent_gate(p), not defender)
            if defender:
                self.assertIn([57, 52, 94, [47], []], analysis.gates(p))


class Briefing(unittest.TestCase):
    def test_semantic_locations(self):
        self.assertIn("东前线", briefing.location(94))
        self.assertIn("本部", briefing.location(86))
        self.assertEqual(briefing.location(124), "中央铁路中心")
        self.assertIn("西南", briefing.location(126))

    def test_ordinary_gemini_move_respects_low_effort_and_manual_setting(self):
        p, _ = prepare({0: "A团长", 2: "B旅长", 4: "C连长"})
        with patch.object(
            ai.connections, "settings", return_value=ai.connections.options()
        ):
            self.assertFalse(ai.critical(p))
            self.assertEqual(ai.turn_settings(LINEUP["B"], p, False)["effort"], "low")
            crisis, _ = prepare({0: "A团长", 2: "B旅长", 4: "C连长", 21: "D师长"})
            self.assertEqual(
                ai.turn_settings(LINEUP["B"], crisis, False)["effort"], "medium"
            )
        manual = dict(ai.connections.options(), mode="off")
        with patch.object(ai.connections, "settings", return_value=manual):
            self.assertEqual(ai.turn_settings(LINEUP["B"], crisis, False), manual)

    def test_program_messages_use_model_specific_identifiers(self):
        p, _ = prepare({0: "A团长", 2: "B旅长", 4: "C连长"})
        for coded in (True, False):
            menu = p.menu()
            p.view.update(
                advisor=True,
                coded=coded,
                routes=[ai.orders.binding(p.board, m) for m in menu.values()],
            )
            msgs = briefing.briefing(p.view, menu, str, position=p, grouped=True)
            data = json.loads(msgs[-1]["content"])
            self.assertTrue(data["来源"].startswith("对局程序"))
            self.assertIn("地段", str(data))
            self.assertEqual("M1:" in str(data["全部合法行动"]), coded)
            self.assertEqual("move整数" in msgs[0]["content"], not coded)
            follow = tools.finish(msgs, review={"暂选": [1]}, coded=coded)
            self.assertIn("对局程序", json.loads(follow[-1]["content"])["来源"])
            self.assertEqual(
                json.loads(follow[-2]["content"])["move"], "M1" if coded else 1
            )

    def test_gemini_route_is_an_atomic_enum_even_with_a_query(self):
        st = g.create(0)
        st["active"] = "B"
        p = Position(memory.project(st, "B", LINEUP["B"]))
        routes = [ai.orders.binding(p.board, m) for m in p.menu().values()]
        with (
            patch.object(
                ai.connections, "settings", return_value=ai.connections.options()
            ),
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                side_effect=[
                    (json.dumps({"route": routes[1], "ask": ["比较 1 2"]}), {}),
                    (json.dumps({"route": routes[0]}), {}),
                ],
            ) as call,
        ):
            row = ai.decide_turn(st, {"models": LINEUP}, native=False)["B"]
        self.assertFalse(row["failed"])
        self.assertEqual(row["audit"]["draft"], 2)
        self.assertEqual(row["audit"]["chosen"], 1)
        for turn in call.call_args_list:
            props = turn.kwargs["response_format"]["json_schema"]["schema"][
                "properties"
            ]
            self.assertNotIn("move", props)
            self.assertEqual(props["route"]["enum"], routes)
        draft = json.loads(call.call_args.kwargs["messages"][-2]["content"])
        self.assertEqual(draft["route"], routes[1])
        self.assertNotIn("move", draft)

    def test_only_legal_ally_interception_is_certain_to_fail(self):
        st = scenario(
            {0: "", 30: "", 90: "", 60: "", 63: "A工兵", 81: "B旅长", 21: "A连长"}
        )
        v = memory.project(st, "A", LINEUP["A"])
        # A public win precludes both the bomb and the engineer here.
        v["ranks"] = {81: ("排长", "营长", "军长")}
        p = Position(v)
        self.assertIn((63, 81), p.scores)
        self.assertFalse(p.ally_intercepts)
        self.assertFalse(ai.critical(p))
        self.assertIn("必败", analysis.ally_rescue(p, {(63, 81): 1})[0]["本手直接拦截"])


class Conversation(unittest.TestCase):
    def test_defender_keeps_the_piece_and_does_not_rehearse_unrelated_losses(self):
        st, _ = g.step(scenario({0: "A排长", 1: "B军长"}), {"A": (0, 1)})
        st["_journal"][:0] = [
            [-2, "B", 3, 4, "C", "失利"],
            [-1, "B", 5, 6, "C", "失利"],
        ]
        data, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertIn("你没动也没损失", data["你这一步的实际结果，以此为准"])
        self.assertNotIn("近几轮你损失了几枚", data)

    def test_missing_the_flag_overrides_ordinary_win_or_loss(self):
        st = scenario({51: "A师长", 56: "B排长", 58: "B旗"})
        st, _ = g.step(st, {"A": (51, 56)})
        for side, note in (("A", "扑空"), ("B", "保住")):
            context, _, _ = social.context(st, side, LINEUP, [], g.NAMES)
            self.assertIn(note, context["你这一步的实际结果，以此为准"])
            self.assertNotIn("你赢了这次", str(context))

    def test_first_speaker_can_redirect_reply_to_teammate(self):
        st, _ = g.step(scenario({1: "B旅长"}), {"A": (0, 1)})
        replies = [
            ({"speech": "你那边咋样了", "to": "蓝色大肥鱼"}, {}),
            ({"speech": "我还行啊", "to": "豆包"}, {}),
        ]
        with patch.object(social, "request", side_effect=replies) as request:
            scene, costs = social.perform(st, LINEUP)
        self.assertEqual([s for s, _ in costs], ["A", "C"])
        self.assertEqual(scene["lines"][1]["reply_to"], 1)
        self.assertEqual(request.call_args.args[1]["刚才桌上"][-1], "你那边咋样了")

    def test_partner_first_response_survives_journal_and_replay(self):
        st, _ = g.step(scenario({1: "B旅长"}), {"A": (0, 1)})
        scene = {
            "updates": {},
            "lines": [
                {"seat": "C", "to": "A", "quip": "吓死我了", "turn": 1},
                {"seat": "A", "to": "C", "quip": "你也怕啊", "reply_to": 1, "turn": 1},
            ],
        }
        report = memory.settle(
            st,
            "A",
            {"model": LINEUP["A"], "lineup": LINEUP, "scene": scene},
            {},
            LINEUP,
        )
        event = dict(st["log"][0], report=report)
        self.assertEqual(
            [v["seat"] for v in reversed(list(table.voices(event)))], ["C", "A"]
        )
        self.assertEqual(
            [v["seat"] for v in table.journal_chat(st["_journal"][-1])], ["C", "A"]
        )
        self.assertEqual(st["_quips"], ["吓死我了", "你也怕啊"])

    def test_only_own_losses_and_public_wins_of_survivor_are_shared(self):
        st, _ = g.step(scenario({0: "A旅长", 1: "B排长"}), {"A": (0, 1)})
        st["_tracks"] = {
            "1": {"wins": 3, "losses": {"D": ["师长"], "B": ["排长", "工兵"]}}
        }
        data, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertEqual(data["没死的这颗"]["你自己在它身上折了几颗"], 2)
        self.assertNotIn("师长", str(data))
        other, _, _ = social.context(st, "D", LINEUP, [], g.NAMES)
        self.assertIn("白掉一颗", other["你旁观了队友这次交手"])
        self.assertNotIn("没死的这颗", other)
        self.assertTrue(social.stale("手确实挺快。", [], ["行，手是真快。"]))

    def test_response_format_error_is_not_a_configuration_failure(self):
        with (
            patch.object(
                ai.connections, "settings", return_value=ai.connections.options()
            ),
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                side_effect=[
                    ('{"speech":', {}),
                    (json.dumps(json.dumps({"speech": "真的？"})), {}),
                ],
            ),
        ):
            _, row = social.request(LINEUP["A"], {}, {})
            self.assertIn("格式无效", row["failed"])
            cmd, row = social.request(LINEUP["A"], {}, {})
            self.assertFalse(row["failed"])
            self.assertEqual(cmd["speech"], "真的？")

    def test_only_same_piece_repaid(self):
        before = {"seat": "A", "enemy": "B", "path": [0, 1], "outcome": "攻克"}
        now = {"seat": "D", "enemy": "A", "path": [2, 1], "outcome": "同归于尽"}
        self.assertEqual(social.payoff([now, before]), ("B", before))
        self.assertFalse(social.payoff([dict(now, path=[2, 3]), before]))
        self.assertFalse(social.payoff([now, dict(before, enemy="D"), before]))
