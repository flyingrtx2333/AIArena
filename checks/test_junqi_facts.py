"""One static rule prefix, a bounded seat view and one uncensored choice."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_protocol import answer, tool
from checks.test_junqi_strategy import briefing, scenario
from games.junqi import ai, facts, memory, player, room
from games.junqi import engine as g
from games.junqi.tactics import Board, Position
from games.junqi.variations import Variation

GLM = "flyingrtx|workbuddy_4080:glm-5.3-flash"
LUNA = "openai|gpt-6-luna"
MODELS = {"A": "玩家", "B": "local", "C": GLM, "D": LUNA}


def defense(foe=77, regiment=61):
    state = scenario(
        {
            0: "",
            21: "A排长",
            60: "",
            90: "",
            108: "D司令",
            regiment - 1: "C团长",
            66: "C师长",
            83: "C排长",
            84: "C地雷",
            85: "C地雷",
            87: "C连长",
            88: "C排长",
            foe - 1: "D师长",
        }
    )
    state.update(active="C", turn=98, phase="play")
    # The survivor defeated this observer's company commander earlier.
    state["_tracks"] = {
        str(foe - 1): {
            "origin": 90,
            "wins": 1,
            "moved": True,
            "engineer": False,
            "losses": {"C": ["连长"]},
        }
    }
    return state


def number(pos, a, b):
    return [row[:2] for row in pos.menu().values()].index((a - 1, b - 1)) + 1


ATTACKS = "对手当前可攻（不含未证工兵转弯）"


def preview(pos, src, dst):
    return Variation.start(pos.view).compare(number(pos, src, dst), src - 1, dst - 1)


class Facts(unittest.TestCase):
    def setUp(self):
        self.options = connections.options(
            {"mode": "on", "effort": "low", "budget": 4096}
        )
        self.enterContext(
            patch.object(connections, "settings", return_value=self.options)
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(
            patch.object(connections, "chat", return_value=('{"tool":"play","move":1,"reason":"我先稳一手"}', {}))
        )

    def request(self, state, model=GLM, **options):
        seat = state["active"]
        self.chat.reset_mock()
        row = ai.decide_turn(
            state, {"models": dict(MODELS, **{seat: model})}, **options
        )[seat]
        self.chat.assert_called_once()
        self.assertFalse(row["failed"])
        return row, self.chat.call_args.kwargs

    def test_one_player_one_event_with_no_legacy_briefing(self):
        for seed in range(4):
            state = g.create(seed)
            seat = state["active"]
            _, call = self.request(state)
            messages = call["messages"]
            self.assertEqual(len(messages), 2)
            payload = json.loads(messages[1]["content"])
            self.assertEqual(payload["玩家"]["身份"], "我" + g.NAMES[seat])
            self.assertEqual(payload["事件"]["轮到我走"], 1)
            self.assertIn("合法行动", payload["事件"])
            self.assertNotRegex(str(payload), "参谋|复核|重点对照|词风参考")
            self.assertIn("compare", messages[0]["content"])

    def test_zero_counter_is_not_removed_with_empty_fields(self):
        state = g.create(0)
        state["quiet"] = 70
        _, request = self.request(state)
        data = json.loads(request["messages"][1]["content"])["事件"]
        self.assertEqual(data["距无交战和棋"], 0)
        self.assertNotIn("战报", data)
        self.assertEqual(data["时间线"], [])

    def test_timeline_links_the_survivor_not_the_square_or_the_speaker(self):
        view = dict(active="A", turn=9, log=[], losses={2: "排长", 6: "炸弹"}, journal=[
            [1, "D", 80, 81, "", "行军"],
            [2, "A", 82, 81, "D", "失利"],
            [3, "B", 120, 123, "", "行军"],
            [4, "C", 77, 82, "", "行军"],
            [5, "D", 81, 82, "C", "攻克"],
            [6, "A", 83, 82, "D", "同归于尽"],
            [7, "B", 123, 124, "", "行军"],
            [8, "C", 78, 83, "", "行军"],
            [9, "D", 87, 82, "", "行军"],
        ])
        lines = [[6, "队友北", "我南", "刚才谁吃亏了"], [6, "我南", "队友北", "我啊"]]
        first, loss, _, _, win, trade, _, _, other = facts.recent(view, lines)
        self.assertEqual(first["地点"], "队友北本部门口")
        self.assertEqual(loss["我损"], "排长")
        self.assertEqual(loss["交战后"], "我南的棋子离场，对手东的棋子仍在82")
        self.assertEqual(loss["守子上次出现步"], 1)
        self.assertEqual(win["交战后"], "队友北的棋子离场，对手东的棋子占住83")
        self.assertEqual((win["行动子上次出现步"], win["守子上次出现步"]), (2, 4))
        self.assertEqual(trade["交战后"], "我南的棋子和对手东的棋子都离场，83变空")
        self.assertEqual([m["谁"] for m in trade["发言"]], ["队友北", "我南"])
        self.assertEqual(trade["守子上次出现步"], 5)
        self.assertNotIn("守子上次出现步", other)

    def test_incomplete_legacy_history_cannot_link_across_a_gap(self):
        view = dict(active="B", turn=4, losses={}, log=[], journal=[
            [1, "C", 62, 121, "", "行军"],
            [4, "C", 121, 124, "", "行军"],
        ])
        first, speech, last = facts.recent(view, [[2, "我西", "全桌", "怎么样"]])
        self.assertEqual(first["地点"], "中央接北")
        self.assertEqual(set(speech), {"步", "发言"})
        self.assertNotIn("行动子上次出现步", last)

    def test_capture_names_the_defender_and_elimination_overrides_reveal(self):
        state = scenario({51: "C团长"})
        state.update(active="C", turn=138, _campaign={"B": {"reveal": 41}})
        state["players"]["B"]["revealed"] = True
        state["players"]["A"]["revealed"] = True
        state, _ = g.step(state, {"C": [51, 56]})
        for legacy in (False, True):
            if legacy:
                del state["_journal"]
            _, request = self.request(state)
            data = json.loads(request["messages"][1]["content"])["事件"]
            self.assertEqual(data["四军"]["西"], "已出局(第139步)")
            self.assertEqual(data["四军"]["南"], "余3子，司令阵亡，已亮旗")
            self.assertEqual(data["四军"]["东"], "余3子")
            self.assertEqual(data["时间线"], ["139步 对手北52→57队友西本部 攻队友西 夺西军旗"])
            self.assertEqual(data["行动顺序"], ["东(本步)", "南(下步)", "北"])
            self.assertNotIn("西", [r[0] for r in data["军旗"]])
        self.assertNotIn("四军为[", facts.RULES)
        self.assertIn("炸弹碰雷同灭", facts.RULES)
        self.assertEqual(g.duel("炸弹", "地雷"), 0)

    def test_east_sees_current_attacks_without_an_enemy_rank_or_a_suggestion(self):
        state = scenario({111: "A工兵", 112: "D工兵", 115: "B排长", 117: "D地雷"})
        state.update(active="D", turn=47)
        state["players"]["D"]["revealed"] = True
        data = briefing(state)
        self.assertEqual(data["行动顺序"], ["东(本步)", "南(下步)", "西", "北"])
        self.assertIn(["东", 117, "确定"], data["军旗"])
        threats = str(data[ATTACKS]["南"])
        self.assertIn("112→117", threats)
        self.assertIn("112→113", threats)
        self.assertNotIn("南工", threats)
        state["board"][111] = "A师长"
        self.assertEqual(briefing(state), data)
        state["players"]["A"]["alive"] = False
        self.assertEqual(briefing(state)["行动顺序"], ["东(本步)", "西(下步)", "北"])
        self.assertNotIn("南", briefing(state)[ATTACKS])

    def test_ally_flag_candidates_use_only_visible_evidence(self):
        state = scenario({51: "C旅长", 53: "A连长", 57: "C排长", 52: "B军长"})
        state.update(active="D", turn=47)
        data = briefing(state)
        self.assertEqual([r for r in data["军旗"] if r[0] == "西"],
                         [["西", 57, "可能"], ["西", 59, "可能"]])
        self.assertNotIn("军长", str(data[ATTACKS]))
        state["board"][56], state["board"][58] = "B连长", "B旗"
        self.assertEqual(briefing(state), data)
        state["players"]["B"]["revealed"] = True
        known = briefing(state)
        self.assertEqual([r for r in known["军旗"] if r[0] == "西"], [["西", 59, "确定"]])
        self.assertIn("54→59", str(known[ATTACKS]))
        self.assertIn("58→59", str(known[ATTACKS]))

    def test_interposing_for_a_teammate_shows_the_line_but_not_their_rank(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 16: "A旅长", 20: "C连长", 10: "B旅长"})
        data = briefing(st)
        self.assertIn("11→21", str(data[ATTACKS]))
        pos = Board(memory.project(st, "A", GLM))
        pos.view["ranks"] = {10: ("旅长", "师长")}
        branch = preview(pos, 17, 16)["分支"][0]
        self.assertIn("11→21", str(branch["我方其他子解除受攻"]))
        self.assertIn("11→16", str(branch["下家可吃或兑落子"]))
        st["board"][20] = "C司令"
        self.assertEqual(briefing(st), data)

    def test_a_possible_mine_only_creates_conditional_threats(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 19: "A工兵", 63: "C工兵", 110: "D地雷"})
        st["active"] = "C"
        data = briefing(st)
        self.assertIn("若能动", str(data[ATTACKS]))
        self.assertIn("111→20", str(data[ATTACKS]))
        branch = preview(Board(memory.project(st, "C", LUNA)), 64, 96)["分支"][0]
        self.assertIn("若能动", str(branch))
        st["board"][110] = "D旅长"
        self.assertEqual(briefing(st), data)
        view = memory.project(st, "C", LUNA)
        for ranks in (("地雷",), ("营长", "旅长")):
            view["ranks"] = {110: ranks}
            pos = Board(view)
            known = json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))
            self.assertEqual(len(known[ATTACKS]["东"]), int("地雷" not in ranks))
            self.assertNotIn("若能动", str(known))

    def test_incoming_outcomes_follow_the_engine_and_only_mobile_attackers(self):
        labels = {1: "必败", 0: "同灭", -1: "必胜"}
        for defender in (*g.RANKS, "地雷", "炸弹"):
            for actor in (*g.RANKS, "炸弹"):
                self.assertEqual(
                    facts.outcomes(defender, (actor, "旗", "地雷"), defending=True),
                    labels[g.duel(actor, defender)],
                )
        self.assertEqual(
            facts.outcomes("军长", ("军长", "师长", "工兵"), defending=True),
            "胜或同灭",
        )

    def test_only_proven_engineers_turn_and_the_masked_board_stays_unchanged(self):
        state = scenario({0: "", 30: "", 60: "", 90: "D工兵", 5: "A师长", 9: "A军长"})
        state["turn"] = 47
        before = briefing(state)
        self.assertIn("91→10", str(before[ATTACKS]))
        self.assertNotIn("91→6", str(before[ATTACKS]))
        state["board"][90] = "D旅长"
        self.assertEqual(briefing(state), before)
        state["board"][90] = "D工兵"
        view = memory.project(state, "A", GLM)
        view["ranks"] = {90: ("工兵",)}
        pos = Board(view)
        masked = deepcopy(view)
        data = json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))
        self.assertEqual(view, masked)
        self.assertIn("91→6", str(data[ATTACKS]))
        self.assertIn("91→129→128→127→1→6", str(Variation.start(view).inspect(91)))

    def test_current_reach_respects_blockers_camps_hq_and_known_mines(self):
        state = scenario(
            {
                0: "",
                30: "",
                60: "",
                90: "",
                5: "A旅长",
                6: "A排长",
                10: "B营长",
                15: "A工兵",
                20: "A司令",
                51: "A师长",
                53: "A师长",
                54: "B地雷",
            }
        )
        state.update(turn=47)
        state["players"]["B"]["revealed"] = True
        view = memory.project(state, "A", GLM)
        view["ranks"] = {54: ("地雷",)}
        pos = Board(view)
        data = json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))
        self.assertEqual(list(data[ATTACKS]["西"].values()), [["11→6"], ["11→16"]])

    def test_shield_can_expose_a_second_piece_and_remain_attackable(self):
        st = scenario({
            0: "", 30: "", 60: "", 90: "", 10: "A军长", 74: "C旅长",
            35: "B工兵", 39: "B司令", 40: "B炸弹", 49: "B营长",
        })
        st.update(active="B", turn=17)
        data = briefing(st)
        branch = preview(Board(memory.project(st, "B", GLM)), 36, 1)["分支"][0]
        self.assertIn("75→41", str(branch["我方其他子新增受攻"]))
        self.assertIn("11→40", str(branch["我方其他子解除受攻"]))
        self.assertIn("75→1", str(branch["下家可吃或兑落子"]))
        self.assertIn("11→1", str(branch["非下家对落子"]))
        self.assertIn("=11胜或同灭", str(data["合法行动"]))
        st["board"][10] = "A排长"
        self.assertEqual(briefing(st), data)

    def test_leaving_camp_compares_each_attacker_using_only_public_candidates(self):
        st = scenario({106: "D司令", 110: "D地雷", 9: "A炸弹", 54: "A旅长",
                       90: "", 0: "", 30: "", 60: ""})
        st.update(active="D", turn=23)
        view = memory.project(st, "D", GLM)
        view["ranks"] = {9: ("营长", "炸弹"), 54: ("旅长", "军长")}
        pos = Board(view)
        data = json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))
        self.assertIn(107, data["我在行营内免攻"])
        branch = preview(pos, 107, 106)["分支"][0]
        self.assertIn("10→106", str(branch["下家可吃或兑落子"]))
        self.assertNotIn("55→106", str(branch["下家可吃或兑落子"]))
        self.assertIn("106→55", str(branch["若局面不变该子再走可攻"]))

    def test_a_one_way_target_does_not_make_the_landing_square_safe(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 41: "A旅长", 45: "", 39: "B连长", 50: "B地雷", 35: "D团长"})
        pos = Board(memory.project(st, "A", GLM))
        pos.view["ranks"] = {50: ("地雷",)}
        branch = preview(pos, 42, 41)["分支"][0]
        self.assertIn(51, branch["比原地新增目标"])
        self.assertIn("36→41", str(branch["非下家对落子"]))
        self.assertNotIn("51→41", str(branch))

    def test_opening_a_line_does_not_move_the_piece_behind_it(self):
        st = scenario({90: "", 0: "", 30: "", 60: "C军长", 75: "C排长", 94: "D师长"})
        st["active"] = "C"
        after, _ = g.step(st, {"C": [60, 66]})
        data = briefing(after)
        self.assertNotIn(76, data.get("已动敌子", []))
        self.assertIn("76→95", str(data[ATTACKS]))
        view = memory.project(after, "D", LUNA)
        self.assertIn("76→71→66→61→95", str(Variation.start(view).inspect(76)))

    def test_junctions_name_the_connected_seats_even_in_a_rotated_view(self):
        for seat in g.SEATS:
            st = scenario({124: seat + "工兵"})
            st["active"] = seat
            moves = " ".join(briefing(st)["合法行动"].values())
            for dst, side in ((124, "西"), (126, "东"), (122, "北"), (128, "南")):
                self.assertIn(f"={dst}（中央接{side}铁路）", moves)
        self.assertEqual(facts._junction(124), "正中央")
        self.assertEqual(set(facts._junction(120).removeprefix("中央接").split("、")), {"北", "西"})

    def test_static_topology_matches_referee(self):
        for key in ("rails", "curves"):
            for a, b in g.MAP[key]:
                if a // 30 != b // 30:
                    x, y = sorted((a + 1, b + 1))
                    self.assertRegex(facts.RULES, rf"(?<!\d)({x}-{y}|{y}-{x})(?!\d)")
        for base in g.BASE:
            adjacent = "/".join(str(i + 1) for i in sorted(g.ROAD[base]))
            self.assertIn(f"{base + 1}邻{adjacent}", facts.RULES)
        self.assertIn("/".join(str(i + 1) for i in sorted(g.CAMP)), facts.RULES)

    def test_same_schema_and_budget_even_during_a_flag_attack(self):
        for model in (GLM, LUNA):
            for state in (g.create(1), defense()):
                _, call = self.request(state, model)
                budget = ai.settings_for(model)["budget"]
                self.assertEqual(self.chat.call_args.args[4], min(4096, budget or 4096) if model == LUNA else budget)
                self.assertTrue(call["single_attempt"])
                self.assertIn("play(", call["messages"][0]["content"])
                self.assertNotIn("speak(", str(call))

    def test_same_unreviewed_move_on_either_wire_and_no_local_scoring(self):
        state = defense()
        with patch.object(Position, "best", side_effect=AssertionError("local substitution")):
            first, _ = self.request(state)
            self.chat.return_value = answer(tool("play", move=1, reason="我先试试"))
            native, _ = self.request(state, native=True)
        self.assertEqual(first["action"], native["action"])

    def test_only_a_validated_play_can_change_memory(self):
        st = defense()
        self.chat.side_effect = [
            ('{"tool":"play","move":1,"reason":"作废","speech":"抢答","plan":"丢弃"}', {}),
            ('{"tool":"play","move":2,"reason":"我先试试看","plan":"防守"}', {"_thought": "原始推理"}),
        ]
        order, row = room.bot(st, ("C", "move", {}), MODELS)
        self.assertEqual(row["audit"]["chosen"], 2)
        self.assertEqual(row["reason"], "我先试试看")
        self.assertNotRegex(str(row), "作废|抢答|丢弃|原始推理")
        nxt = room.resolve(st, {"C": order})
        self.assertEqual(memory.project(nxt, "C", GLM)["plan"], "防守")
        self.assertNotRegex(str(g.public_state(nxt)), "防守|我先试试看")

    def test_all_three_hidden_armies_and_private_books_are_isolated(self):
        for seed in range(4):
            state = g.create(seed)
            seat = state["active"]
            _, initial = self.request(state)
            self.assertNotIn("暗子", json.loads(initial["messages"][1]["content"])["事件"])
            changed = deepcopy(state)
            for s in g.SEATS:
                if s == seat:
                    continue
                offset = 30 * g.SEATS.index(s)
                board = changed["board"]
                other = next(
                    i
                    for i in range(offset + 1, offset + 5)
                    if board[i] != board[offset]
                )
                board[offset], board[other] = board[other], board[offset]
                board[offset + 26], board[offset + 28] = (
                    board[offset + 28],
                    board[offset + 26],
                )
                memory.store(changed, s, GLM, "私密计划", [("记", "隐秘情报")])
                changed.setdefault("_losses", {})[s] = [[3, "师长"]]
                _, actual = self.request(changed)
                self.assertEqual(initial, actual)

    def test_post_contact_hidden_identity_and_non_owner_losses_do_not_affect_payload(
        self,
    ):
        st = defense(77, 62)
        before = deepcopy(st)
        room.bot(st, ("C", "move", {}), MODELS)
        first = self.chat.call_args.kwargs
        self.assertEqual(st, before)
        data = json.loads(first["messages"][1]["content"])["事件"]
        record = data["暗子"]["77"]
        self.assertIn("师", record["候选"])
        self.assertEqual(
            (record["原格"], record["胜数"], record["吃我"]), (91, 1, "连")
        )
        st["board"][76] = "D军长"
        st["board"][21] = "A炸弹"
        st["_tracks"]["76"]["losses"]["A"] = ["团长"]
        room.bot(st, ("C", "move", {}), MODELS)
        self.assertEqual(self.chat.call_args.kwargs, first)

    def test_menu_labels_terrain_and_attacks_without_guessing_outcomes(self):
        st = scenario(
            {
                0: "A炸弹",
                23: "A旅长",
                28: "",
                34: "B军长",
                51: "A工兵",
                53: "A排长",
                52: "B地雷",
            }
        )
        pos = Board(memory.project(st, "A", GLM))
        pos.enemy[52] = ("地雷",)
        groups = player.move_event(pos, pos.menu(), [])["合法行动"]
        for group, dst, tag in (
            ("炸弹1", 35, "同灭"),
            ("工兵52", 53, "必胜"),
            ("排长54", 53, "必败"),
            ("工兵52", 31, "同灭或败"),
            ("工兵52", 57, "公路夺旗或胜或同灭或败"),
            ("旅长24", 19, "行营"),
            ("旅长24", 29, "公路入本部"),
        ):
            src = int(group[2:])
            label = facts.own_piece(pos, src - 1) + str(src)
            self.assertIn(f"{number(pos, src, dst)}={dst}{tag}", groups[label])
        st["players"]["B"]["revealed"] = True
        _, params = self.request(st)
        data = json.loads(params["messages"][1]["content"])["事件"]
        self.assertIn(["西", 57, "确定"], data["军旗"])
        self.assertIn(f"{number(pos, 52, 57)}=57公路夺旗", str(data["合法行动"]))
        self.assertIn("57西旗", data["棋盘"])

    def test_only_routine_enemy_moves_go_in_the_short_list(self):
        st = scenario({31: "B工兵", 32: "B团长", 33: "B连长", 50: "B地雷"})
        view = memory.project(st, "A", GLM)
        for i in (30, 31, 32, 33, 60):
            view["tracks"][i] = {"moved": True, "wins": 0, "origin": i, "defeated": []}
        view["tracks"][31]["engineer"] = True
        view["ranks"] = {32: g.RANKS[:5], 33: g.RANKS[:6], 50: ("地雷",)}
        pos = Board(view)
        data = json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))
        self.assertEqual(data["已动敌子"], ["31无炸", "34无炸"])
        self.assertEqual(
            data["暗子"],
            {"32": {"候选": "工"}, "33": {"候选": "工排连营团"}, "51": {"候选": "雷"}},
        )

    def test_private_notes_loaded_only_by_recall(self):
        state = g.create(0)
        memory.store(state, "A", GLM, "先接应", [("记", "左边空虚")])
        pos = Board(memory.project(state, "A", GLM))
        event = player.move_event(pos, pos.menu(), [])
        self.assertIn("先接应", str(event))
        self.assertNotIn("左边空虚", str(event))
        tools = {t.name: t.invoke for t in player.move_tools(pos, pos.menu())}
        self.assertIn("左边空虚", str(tools["recall"]({})))

    def test_long_game_keeps_only_last_ten_results_and_own_losses(self):
        state = g.create(4)
        for _ in range(80):
            state, _ = g.step(state, {state["active"]: ai.best_move(state)})
        seat = state["active"]
        state["_journal"][-1].extend(["绝密台词", "A"])
        memory.store(state, seat, GLM, "上次的打算", [("记", "左翼已空")])
        _, params = self.request(state)
        data = json.loads(params["messages"][1]["content"])["事件"]
        self.assertEqual([int(r.split("步")[0]) for r in data["时间线"]], list(range(71, 81)))
        losses = dict(state["_losses"][seat])
        for turn, record in enumerate(data["时间线"], 71):
            self.assertEqual("我损" in record, turn in losses)
            if turn in losses:
                self.assertIn(losses[turn], record)
        for key in (
            "地形",
            "铁路接点",
            "弯道",
            "本部相邻格",
            "来源",
            "棋谱列",
            "行动列",
            "全部棋谱",
            "旗前变化",
            "原位受攻",
            "绝密台词",
            "重点对照",
            "参谋",
            "复核",
        ):
            self.assertNotIn(key, str(data))
        self.assertNotIn("地雷", data)
        self.assertNotIn("上轮私有计划", data)
        self.assertNotIn("私人笔记", data)
        self.assertIn("上次的打算", str(data))
        self.assertNotIn("左翼已空", str(data))
        _, other = self.request(state, LUNA)
        self.assertNotIn("上次的打算", str(other))
        self.assertNotIn("左翼已空", str(other))
        del state["_journal"]
        _, legacy = self.request(state)
        self.assertEqual(
            json.loads(legacy["messages"][1]["content"])["事件"]["时间线"], data["时间线"]
        )
