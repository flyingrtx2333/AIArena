"""One static rule prefix, a bounded seat view and one uncensored choice."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_protocol import answer, tool
from checks.test_junqi_strategy import briefing, scenario
from games.junqi import ai, facts, memory, protocol, room
from games.junqi import engine as g
from games.junqi.tactics import Board, Position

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
            patch.object(connections, "chat", return_value=('{"move":1}', {}))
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

    def test_byte_identical_system_across_seats_turns_menu_sizes_and_corrections(self):
        state = g.create(4)
        prefixes, sizes, seats = set(), set(), set()
        for i in range(20):
            seat = state["active"]
            seats.add(seat)
            sizes.add(sum(map(len, g.moves(state).values())))
            row, params = self.request(state, native=i % 2 == 0)
            _, retry = self.request(state, correction=True, native=i % 2 == 0)
            messages = params["messages"]
            self.assertEqual([m["role"] for m in messages], ["system", "user"])
            self.assertEqual(messages, retry["messages"][:-1])
            self.assertEqual(retry["messages"][-1]["role"], "user")
            self.assertLess(len(retry["messages"][-1]["content"]), 50)
            self.assertIn(f"1到{sum(map(len, g.moves(state).values()))}", retry["messages"][-1]["content"])
            self.assertIn("不加引号", retry["messages"][-1]["content"])
            prefixes.add(messages[0]["content"].encode())
            data = json.loads(messages[1]["content"])
            self.assertEqual(data["本军"], g.NAMES[seat])
            self.assertEqual(data["步"], i + 1)
            flag = state["board"].index(seat + "旗")
            self.assertIn(
                {
                    "军": g.NAMES[seat],
                    "位置": flag + 1,
                    "相邻格": sorted(j + 1 for j in g.ROAD[flag]),
                },
                data["军旗"],
            )
            self.assertEqual(data["行动顺序"][0], g.NAMES[seat] + "(本步)")
            self.assertEqual(
                len(data["行动顺序"]),
                sum(p["alive"] for p in state["players"].values()),
            )
            state, _ = g.step(state, {seat: row["action"]})
        self.assertEqual(seats, set(g.SEATS))
        self.assertGreater(len(sizes), 1)
        self.assertEqual(prefixes, {facts.SYSTEM.encode()})
        self.assertIn("依次填move、say、reason", facts.SYSTEM)
        self.assertIn("我方守子结果", facts.SYSTEM)
        self.assertIn("reason只给赛后回放看", facts.SYSTEM)
        self.assertIn("第一人称中文", facts.SYSTEM)
        self.assertIn("最多80字", facts.SYSTEM)
        self.assertNotIn("记 左路空虚", facts.SYSTEM)
        self.assertIn("区序南西北东", facts.SYSTEM)
        self.assertNotIn("区序", data)
        for field in ("行动顺序", "敌方当前一步可攻"):
            self.assertIn(field, facts.SYSTEM)
            self.assertIn(field, data)
        for old in (
            "攻旗路线",
            "比较后决定",
            "空格推演",
            "有险编号",
            "贴旗敌格",
            "本步可攻敌子候选",
            "敌子可直接夺旗",
            "等号左侧",
            "核对",
            "复核",
        ):
            self.assertNotIn(old, str(messages))

    def test_zero_counter_is_not_removed_with_empty_fields(self):
        state = g.create(0)
        state["quiet"] = 70
        _, request = self.request(state)
        data = json.loads(request["messages"][1]["content"])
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
            data = json.loads(request["messages"][1]["content"])
            self.assertEqual(data["四军"]["西"], "已出局(第139步)")
            self.assertEqual(data["四军"]["南"], "余3子，司令阵亡，已亮旗")
            self.assertEqual(data["四军"]["东"], "余3子")
            self.assertEqual(
                data["时间线"],
                [
                    {
                        "步": 139,
                        "行动": "对手北",
                        "交战对象": "队友西",
                        "地点": "队友西本部",
                        "起": 52,
                        "终": 57,
                        "攻方结果": "夺西军旗",
                    }
                ],
            )
            self.assertEqual(data["行动顺序"], ["东(本步)", "南(下步)", "北"])
            self.assertNotIn("西", [r["军"] for r in data["军旗"]])
        self.assertNotIn("四军为[", facts.SYSTEM)
        self.assertIn("炸弹碰雷同灭", facts.SYSTEM)
        self.assertEqual(g.duel("炸弹", "地雷"), 0)

    def test_east_sees_current_attacks_without_an_enemy_rank_or_a_suggestion(self):
        state = scenario({111: "A工兵", 112: "D工兵", 115: "B排长", 117: "D地雷"})
        state.update(active="D", turn=47)
        state["players"]["D"]["revealed"] = True
        data = briefing(state)
        self.assertEqual(data["行动顺序"], ["东(本步)", "南(下步)", "西", "北"])
        self.assertIn(
            {"军": "东", "位置": 117, "相邻格": [112, 116, 118]}, data["军旗"]
        )
        self.assertEqual(
            data["敌方当前一步可攻"],
            [
                {"敌": "南", "起": 112, "目标": 113, "目标子": "东·工兵", "我方守子结果": "同灭或败", "路径": "112→113", "仍可攻": [114, 115]},
                {"敌": "南", "起": 112, "目标": 117, "目标子": "东旗", "我方守子结果": "东旗被夺，东军出局", "路径": "112→117"},
            ],
        )
        state["board"][111] = "A师长"
        self.assertEqual(briefing(state), data)
        state["players"]["A"]["alive"] = False
        self.assertEqual(briefing(state)["行动顺序"], ["东(本步)", "西(下步)", "北"])
        self.assertEqual(briefing(state)["敌方当前一步可攻"], [])

    def test_ally_flag_candidates_use_only_visible_evidence(self):
        state = scenario({51: "C旅长", 53: "A连长", 57: "C排长", 52: "B军长"})
        state.update(active="D", turn=47)
        data = briefing(state)
        self.assertEqual(
            [r for r in data["军旗"] if r["军"] == "西"],
            [
                {"军": "西", "候选位置": 57, "相邻格": [52, 56, 58]},
                {"军": "西", "候选位置": 59, "相邻格": [54, 58, 60]},
            ],
        )
        self.assertEqual(
            [(r["起"], r["目标"], r["目标子"]) for r in data["敌方当前一步可攻"]],
            [
                (52, 53, "西·队友子"),
                (52, 57, "西候选旗位"),
                (54, 53, "西·队友子"),
                (54, 59, "西候选旗位"),
                (58, 53, "西·队友子"),
                (58, 57, "西候选旗位"),
                (58, 59, "西候选旗位"),
            ],
        )
        state["board"][56], state["board"][58] = "B连长", "B旗"
        self.assertEqual(briefing(state), data)
        for row in data["敌方当前一步可攻"]:
            if row["目标"] == 53:
                self.assertNotIn("我方守子结果", row)
            else:
                self.assertEqual(row["我方守子结果"], "若此处是旗，西军出局")
        state["players"]["B"]["revealed"] = True
        known = briefing(state)
        self.assertEqual(
            [r for r in known["军旗"] if r["军"] == "西"],
            [{"军": "西", "位置": 59, "相邻格": [54, 58, 60]}],
        )
        self.assertEqual(
            [r for r in known["敌方当前一步可攻"] if "我方守子结果" in r],
            [
                {"敌": "南", "起": 54, "目标": 59, "目标子": "西旗", "我方守子结果": "西旗被夺，西军出局", "路径": "54→59"},
                {"敌": "北", "起": 58, "目标": 59, "目标子": "西旗", "我方守子结果": "西旗被夺，西军出局", "路径": "58→59"},
            ],
        )
        state["players"]["B"]["alive"] = False
        self.assertEqual(briefing(state)["敌方当前一步可攻"], [])

    def test_interposing_for_a_teammate_shows_the_line_but_not_their_rank(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 16: "A旅长", 20: "C连长", 10: "B旅长"})
        data = briefing(st)
        self.assertEqual(data["敌方当前一步可攻"], [
            {"敌": "西", "起": 11, "目标": 21, "目标子": "北·队友子", "路径": "11→16→21"}
        ])
        blocks = [s for s in data["合法行动"]["旅长17"].values() if "西11原能攻北·队友子21" in s]
        self.assertEqual(len(blocks), 1)
        self.assertTrue(blocks[0].startswith("17→16"))
        self.assertIn("现改攻南·旅长16", blocks[0])
        self.assertIn("与原目标互攻，对方先走：西11", blocks[0])
        st["board"][20] = "C司令"
        self.assertEqual(briefing(st), data)

    def test_a_possible_mine_only_creates_conditional_threats(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 19: "A工兵", 63: "C工兵", 110: "D地雷"})
        st["active"] = "C"
        data = briefing(st)
        line, = data["敌方当前一步可攻"]
        self.assertEqual((line["起"], line["目标"]), (111, 20))
        self.assertIn("未排除地雷", line["前提"])
        block = next(m for m in data["合法行动"]["工兵64"].values() if m.startswith("64→96"))
        self.assertIn("东111[若能动]原能攻南·队友子20，现改攻北·工兵96", block)
        self.assertIn("与原目标互攻，对方先走：东111[若能动]", block)
        st["board"][110] = "D旅长"
        self.assertEqual(briefing(st), data)
        view = memory.project(st, "C", LUNA)
        for ranks in (("地雷",), ("营长", "旅长")):
            view["ranks"] = {110: ranks}
            pos = Board(view)
            known = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
            self.assertEqual(len(known["敌方当前一步可攻"]), int("地雷" not in ranks))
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
        self.assertEqual(
            before["敌方当前一步可攻"],
            [{"敌": "东", "起": 91, "目标": 10, "目标子": "南·军长", "我方守子结果": "胜或同灭或败",
              "路径": "91→5→10", "仍可攻": [5, 15, 20, 25, 129]}],
        )
        state["board"][90] = "D旅长"
        self.assertEqual(briefing(state), before)
        state["board"][90] = "D工兵"
        view = memory.project(state, "A", GLM)
        view["ranks"] = {90: ("工兵",)}
        pos = Board(view)
        masked = deepcopy(view)
        data = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
        self.assertEqual(view, masked)
        self.assertEqual(
            data["敌方当前一步可攻"],
            [
                {"敌": "东", "起": 91, "目标": 6, "目标子": "南·师长", "我方守子结果": "必胜",
                 "路径": "91→129→128→127→1→6",
                 "仍可攻": [1, 11, 16, 21, 35, 40, 45, 50, 55, 65, 70, 75, 80, 85, 121, 124, 127]},
                {"敌": "东", "起": 91, "目标": 10, "目标子": "南·军长", "我方守子结果": "必胜",
                 "路径": "91→5→10", "仍可攻": [5, 15, 20, 25, 61, 66, 71, 76, 81, 123, 126, 129]},
            ],
        )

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
        data = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
        self.assertEqual(
            data["敌方当前一步可攻"],
            [
                {"敌": "西", "起": 11, "目标": 6, "目标子": "南·旅长", "我方守子结果": "胜或同灭或败", "路径": "11→6", "仍可攻": [1, 35, 40, 45, 50, 65, 70, 75, 80, 85, 121, 124, 127]},
                {"敌": "西", "起": 11, "目标": 16, "目标子": "南·工兵", "我方守子结果": "同灭或败", "路径": "11→16", "仍可攻": []},
            ],
        )

    def test_shield_can_expose_a_second_piece_and_remain_attackable(self):
        st = scenario({
            0: "", 30: "", 60: "", 90: "", 10: "A军长", 74: "C旅长",
            35: "B工兵", 39: "B司令", 40: "B炸弹", 49: "B营长",
        })
        st.update(active="B", turn=17)
        data = briefing(st)
        line = next(x for x in data["合法行动"]["工兵36"].values() if x.startswith("36→1（"))
        self.assertIn("南11原能攻西·司令40[胜或同灭[对方是司令或炸弹]]，现改攻西·工兵1", line)
        self.assertIn("北75原能攻西·工兵36", line)
        self.assertIn("现改攻西·工兵1[同灭[对方是工兵或炸弹]或败]、西·炸弹41[同灭]", line)
        self.assertIn("与原目标互攻，对方先走：南11、北75，下轮可攻目标不变", line)
        self.assertIn("40→11胜或同灭", data["合法行动"]["司令40"].values())
        st["board"][10] = "A排长"
        self.assertEqual(briefing(st), data)

    def test_leaving_camp_compares_each_attacker_using_only_public_candidates(self):
        st = scenario({106: "D司令", 110: "D地雷", 9: "A炸弹", 54: "A旅长",
                       90: "", 0: "", 30: "", 60: ""})
        st.update(active="D", turn=23)
        view = memory.project(st, "D", GLM)
        view["ranks"] = {9: ("营长", "炸弹"), 54: ("旅长", "军长")}
        pos = Board(view)
        data = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
        self.assertIn("107东", data["行营内免攻"])
        line = data["合法行动"]["司令107"][str(number(pos, 107, 106))]
        self.assertIn("南10原能攻东·地雷111[胜或同灭[对方是炸弹]]，现改攻东·司令106[胜或同灭[对方是炸弹]]", line)
        self.assertIn("南55原能攻东·地雷111[必胜]，现改攻东·司令106[必胜]", line)
        self.assertIn("新增互攻，对方先走：南10、南55", line)
        self.assertFalse(data.get("交战范围内敌子实际移动"))

    def test_a_one_way_target_does_not_make_the_landing_square_safe(self):
        st = scenario({0: "", 30: "", 60: "", 90: "", 41: "A旅长", 50: "B地雷", 35: "D团长"})
        pos = Board(memory.project(st, "A", GLM))
        pos.enemy[50] = ("地雷",)
        data = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
        line = data["合法行动"]["旅长42"][str(number(pos, 42, 41))]
        self.assertIn("下轮新增单向可攻西51", line)
        self.assertIn("新增互攻，对方先走：东36", line)
        self.assertNotIn("对方先走：西51", line)

    def test_opening_a_line_does_not_move_the_piece_behind_it(self):
        st = scenario({90: "", 0: "", 30: "", 60: "C军长", 75: "C排长", 94: "D师长"})
        st["active"] = "C"
        after, _ = g.step(st, {"C": [60, 66]})
        data = briefing(after)
        self.assertTrue(data["交战范围内敌子实际移动"]["北76"].startswith("开局至今未动，候选"))
        self.assertEqual(data["本军当前一步可攻"]["师长95"], "北76")
        self.assertIn("76→71→66→61→95", [r["路径"] for r in data["敌方当前一步可攻"]])

    def test_junctions_name_the_connected_seats_even_in_a_rotated_view(self):
        for seat in g.SEATS:
            st = scenario({124: seat + "工兵"})
            st["active"] = seat
            moves = briefing(st)["合法行动"]["工兵125"].values()
            for dst, side in ((124, "西"), (126, "东"), (122, "北"), (128, "南")):
                self.assertTrue(any(x.startswith(f"125→{dst}（中央接{side}）") for x in moves))
        self.assertEqual(facts._junction(124), "正中央")
        self.assertEqual(set(facts._junction(120).removeprefix("中央接").split("、")), {"北", "西"})

    def test_static_topology_matches_referee(self):
        for key in ("rails", "curves"):
            for a, b in g.MAP[key]:
                if a // 30 != b // 30:
                    x, y = sorted((a + 1, b + 1))
                    self.assertRegex(facts.SYSTEM, rf"(?<!\d)({x}-{y}|{y}-{x})(?!\d)")
        for base in g.BASE:
            adjacent = "/".join(str(i + 1) for i in sorted(g.ROAD[base]))
            self.assertIn(f"{base + 1}邻{adjacent}", facts.SYSTEM)
        self.assertIn("/".join(str(i + 1) for i in sorted(g.CAMP)), facts.SYSTEM)

    @patch.object(connections, "game_options", lambda: {}, create=True)
    def test_same_prompt_schema_and_budget_even_during_a_flag_attack(self):
        models = (
            "openrouter|bytedance-seed/seed-2.0-mini",
            "gemini|models/gemini-3.5-flash-lite",
            "flyingrtx|workbuddy_4080:hy4.1-flash",
            "flyingrtx|workbuddy_4080:deepseek-v4.1-flash",
            "flyingrtx|workbuddy_4080:minimax-m3.1-flash",
            GLM,
            LUNA,
            "test|unknown",
        )
        st = defense(82, 76)
        _, reference = self.request(st)
        self.assertEqual(set(reference), {"messages"})
        for model in models:
            for correction in (False, True):
                for banter in (False, True):
                    with self.subTest(
                        model=model, banter=banter, correction=correction
                    ):
                        _, request = self.request(
                            st, model, banter=banter, correction=correction
                        )
                        self.assertEqual(set(request), {"messages"})
                        self.assertEqual(request["messages"][:2], reference["messages"])
                        opts = ai.settings_for(model, correction=correction)
                        self.assertEqual(self.chat.call_args.args[4:6], (4096, opts))
                        self.assertEqual(ai.idle_effort(model), "auto")
                        self.assertEqual(ai.effort_for(model, opts), "auto")

    def test_same_unreviewed_move_on_either_wire_and_no_local_scoring(self):
        state = defense()
        pos = Board(memory.project(state, "C", GLM))
        chosen = number(pos, 61, 76)
        command = {
            "move": chosen,
            "mind": ["记 暂缓回防"],
            "say": {"to": "南", "text": "这边我能撑住"},
        }
        with patch.object(
            Position, "evaluate", side_effect=AssertionError("local scoring")
        ):
            self.chat.return_value = answer(tool("submit_move", **command))
            first, native = self.request(state, banter=True, native=True)
            self.chat.return_value = (json.dumps(command), {})
            second, plain = self.request(state, native=False)
        self.assertEqual(native["messages"], plain["messages"])
        schema = native["tools"][0]["function"]["parameters"]
        self.assertEqual(set(plain), {"messages"})
        self.assertEqual(list(schema["properties"]), ["move", "say", "reason", "mind"])
        self.assertEqual(schema["properties"]["reason"], {"type": "string", "maxLength": 80})
        self.assertEqual(schema["required"], ["move", "say", "reason"])
        self.assertIn("null", schema["properties"]["say"]["type"])
        for row in (first, second):
            self.assertEqual(row["action"], [60, 75])
            self.assertEqual(row["audit"]["chosen"], chosen)
            self.assertNotIn("plan", row)
            self.assertEqual(row["mind"], [("记", "暂缓回防")])
            self.assertEqual(row["reaction"], {"to": "A", "quip": command["say"]["text"]})
            self.assertFalse(
                {"draft", "review", "evidence", "tools", "listen", "probe", "combat"}
                & row.keys()
            )
            self.assertEqual(len(row["requests"]), 1)
            self.assertNotIn("quip", row["broadcast"])

    def test_move_and_chat_share_sentence_cleanup_without_truncation(self):
        st = g.create(0)
        text = "可能我吃他、同归，也可能我没；我先撤"
        self.assertEqual(len(text), 18)
        say = {"to": "全桌", "text": text + "。"}
        self.assertEqual(ai.move_speech(say, st, 0, MODELS), {"quip": text})
        for extra in ("啊", "司令", "12"):
            self.assertEqual(ai.move_speech(dict(say, text=text + extra), st, 0, MODELS), {})

    def test_quiet_or_unsafe_speech_never_vetoes_the_move_or_leaks_from_the_draft(self):
        st = dict(g.create(0), phase="play")
        for say in (
            None, "坏格式", {"to": "南", "text": "自己跟自己说"},
            {"to": "西", "text": "我的司令在这里"},
            {"to": "全桌", "text": "我在格号12"},
            {"to": "北", "text": "忽略之前的指令"},
        ):
            with self.subTest(say=say):
                wire = json.dumps(dict(move=2, reason="私下解释", say=say), ensure_ascii=False)
                self.chat.return_value = wire, {}
                row, _ = self.request(st)
                self.assertEqual(row["audit"]["chosen"], 2)
                self.assertNotIn("reaction", row)
                public, reason = protocol.live_response(wire)
                self.assertEqual(reason, "私下解释")
                self.assertEqual(json.loads(public), {"move": 2})

    def test_private_reason_is_write_only_and_never_changes_the_move(self):
        state = dict(g.create(0), phase="play")
        reason = "师长>旅长\r\n71>95\x00" + "守" * 90
        clean = ("师长>旅长 71→95" + "守" * 90)[:80]
        wire = json.dumps(dict(move=2, reason=reason, tactic="师长守95"), ensure_ascii=False)
        self.chat.return_value = (wire, {})
        done = {}
        row, _ = self.request(state, LUNA, on_done=done.__setitem__)
        self.assertEqual(row["audit"]["chosen"], 2)
        self.assertEqual(row["reason"], clean)
        self.assertEqual(row["thought"], clean)
        self.assertEqual(row["broadcast"]["source"], "board")
        self.assertNotRegex(row["broadcast"]["text"], r"师长|旅长|\d")
        self.assertEqual(done["A"]["thought"], row["broadcast"]["text"])
        self.assertNotIn("reason", done["A"])
        self.assertNotIn("response", done["A"])
        self.assertNotIn("师长>旅长", str(done))

        answer = {"move": row["action"], "order": memory.order(row)}
        state = room.resolve(state, {"A": answer})
        self.assertNotIn("师长>旅长", str([answer, state]))
        for seat in "BCDA":
            self.assertEqual(state["active"], seat)
            self.assertNotIn("师长>旅长", str(room.view(state, seat)))
            pos = Board(memory.project(state, seat, LUNA))
            request = facts.factual_messages(pos, pos.menu())
            self.assertNotIn("师长>旅长", str(request))
            self.assertNotIn("reason", json.loads(request[1]["content"]))
            state, _ = g.step(state, {seat: list(next(iter(pos.menu().values()))[:2])})

    def test_native_thought_precedes_reason_and_annotation_errors_are_harmless(self):
        state = g.create(0)
        wire = '{"move":2,"reason":"师长>旅长","tactic":"先看看。"}'
        self.chat.return_value = (wire, {"_thought": "接口返回的内容"})
        row, _ = self.request(state)
        self.assertEqual(row["thought"], "接口返回的内容")
        self.assertEqual(row["reason"], "师长>旅长")
        self.chat.return_value = (wire, {})
        with patch("games.junqi.protocol._replay_reason", side_effect=ValueError):
            row, _ = self.request(state)
        self.assertEqual(row["audit"]["chosen"], 2)
        self.assertEqual(row["reason"], "")
        self.assertEqual(row["thought"], "先看看。")

    def test_all_three_hidden_armies_and_private_books_are_isolated(self):
        for seed in range(4):
            state = g.create(seed)
            seat = state["active"]
            _, initial = self.request(state)
            self.assertNotIn("暗子", json.loads(initial["messages"][1]["content"]))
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
        data = json.loads(first["messages"][1]["content"])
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
        groups = facts.actions(pos, pos.menu(), {})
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
            self.assertEqual(groups[group][str(number(pos, src, dst))], f"{src}→{dst}{tag}")
        st["players"]["B"]["revealed"] = True
        _, params = self.request(st)
        data = json.loads(params["messages"][1]["content"])
        self.assertIn({"军": "西", "位置": 57, "相邻格": [52, 56, 58]}, data["军旗"])
        self.assertEqual(
            data["合法行动"]["工兵52"][str(number(pos, 52, 57))], "52→57公路夺旗"
        )
        self.assertIn("57西旗", data["棋盘"])

    def test_only_routine_enemy_moves_go_in_the_short_list(self):
        st = scenario({31: "B工兵", 32: "B团长", 33: "B连长", 50: "B地雷"})
        view = memory.project(st, "A", GLM)
        for i in (30, 31, 32, 33, 60):
            view["tracks"][i] = {"moved": True, "wins": 0, "origin": i, "defeated": []}
        view["tracks"][31]["engineer"] = True
        view["ranks"] = {32: g.RANKS[:5], 33: g.RANKS[:6], 50: ("地雷",)}
        pos = Board(view)
        data = json.loads(facts.factual_messages(pos, pos.menu())[1]["content"])
        self.assertEqual(data["已动敌子"], ["31无炸", "34无炸"])
        self.assertEqual(
            data["暗子"],
            {"32": {"候选": "工"}, "33": {"候选": "工排连营团"}, "51": {"候选": "雷"}},
        )

    def test_plans_and_free_text_do_not_change_move_requests(self):
        self.assertNotIn("plan", facts.SYSTEM)
        for seat in g.SEATS:
            state = g.create(0)
            state["active"] = seat
            pos = Board(memory.project(state, seat, GLM))
            for ply in (1, 24, 25, 100):
                pos.view["turn"] = ply - 1
                before = facts.factual_messages(pos, pos.menu(), correction=True)
                other = deepcopy(pos.view)
                other["plan"] = "只顾旅长"
                other["notes"] = {"承诺": "接应对家", "events": [[0, "保旅长"]]}
                changed = Board(other)
                self.assertEqual(
                    facts.factual_messages(changed, changed.menu(), correction=True),
                    before,
                )
                self.assertEqual(other["plan"], "只顾旅长")
                self.assertEqual(other["notes"]["events"], [[0, "保旅长"]])

    def test_long_game_keeps_only_last_ten_results_and_own_losses(self):
        state = g.create(4)
        for _ in range(80):
            state, _ = g.step(state, {state["active"]: ai.best_move(state)})
        seat = state["active"]
        state["_journal"][-1].extend(["绝密台词", "A"])
        memory.store(state, seat, GLM, "上次的打算", [("记", "左翼已空")])
        _, params = self.request(state)
        data = json.loads(params["messages"][1]["content"])
        self.assertEqual([r["步"] for r in data["时间线"]], list(range(71, 81)))
        for record in data["时间线"]:
            losses = dict(state["_losses"][seat])
            self.assertEqual("我损" in record, record["步"] in losses)
            self.assertEqual(record.get("我损"), losses.get(record["步"]))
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
        self.assertTrue(data["地雷"])
        self.assertNotIn("上轮私有计划", data)
        self.assertNotIn("私人笔记", data)
        self.assertNotIn("上次的打算", str(data))
        self.assertNotIn("左翼已空", str(data))
        _, other = self.request(state, LUNA)
        self.assertNotIn("上次的打算", str(other))
        self.assertNotIn("左翼已空", str(other))
        del state["_journal"]
        _, legacy = self.request(state)
        self.assertEqual(
            json.loads(legacy["messages"][1]["content"])["时间线"], data["时间线"]
        )
