"""One static rule prefix, a bounded seat view and one uncensored choice."""

import json
import re
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_protocol import answer, tool
from checks.test_junqi_strategy import scenario
from games.junqi import ai, facts, memory, room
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
            {"mode": "auto", "effort": "low", "budget": 4096}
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
            prefixes.add(messages[0]["content"].encode())
            data = json.loads(messages[1]["content"])
            self.assertEqual(data["本军"], g.NAMES[seat])
            self.assertEqual(data["步"], i + 1)
            state, _ = g.step(state, {seat: row["action"]})
        self.assertEqual(seats, set(g.SEATS))
        self.assertGreater(len(sizes), 1)
        self.assertEqual(prefixes, {facts.SYSTEM.encode()})
        self.assertIn("区序南西北东", facts.SYSTEM)
        self.assertNotIn("区序", data)

    def test_zero_counter_is_not_removed_with_empty_fields(self):
        state = g.create(0)
        state["quiet"] = 70
        _, request = self.request(state)
        data = json.loads(request["messages"][1]["content"])
        self.assertEqual(data["距无交战和棋"], 0)
        self.assertNotIn("战报", data)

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
            self.assertEqual(data["四军"]["南"], "余3子，已亮旗")
            self.assertEqual(data["四军"]["东"], "余3子")
            self.assertEqual(data["战报"], [[139, "北", 52, 57, "夺西军旗"]])
        self.assertNotIn("四军为[", facts.SYSTEM)
        self.assertIn("炸弹碰雷同灭", facts.SYSTEM)
        self.assertEqual(g.duel("炸弹", "地雷"), 0)

    def test_flag_routes_use_legal_turns_not_track_segments_or_hidden_ranks(self):
        state = scenario(
            {
                60: "",
                70: "C师长",
                78: "C工兵",
                79: "C连长",
                111: "D旅长",
                115: "D营长",
                117: "D排长",
                119: "D地雷",
                122: "C炸弹",
            }
        )
        state["active"] = "C"
        pos = Board(memory.project(state, "C", GLM))
        before = pos.board.copy()
        menu = pos.menu()
        data = json.loads(facts.factual_messages(pos, menu)[1]["content"])
        self.assertEqual(pos.board, before)
        self.assertEqual(data["敌旗候选格的相邻格"]["119"], [114, 118, 120])
        routes = data["攻旗路线"]
        for rank, src in (("师", 71), ("炸", 123)):
            n = number(pos, src, 115)
            self.assertIn(f"{rank}{src}→115→114→119(首步编号{n})", routes)
        for line in routes:
            *cells, n = map(int, re.findall(r"\d+", line))
            self.assertLessEqual(len(cells) - 1, facts.ROUTE_LIMIT)
            self.assertEqual(n, number(pos, *cells[:2]))
            self.assertIn(cells[-1], data["敌旗可能格"])
            self.assertNotEqual(cells[-1], 117)  # All three entrances occupied.
            board = before.copy()
            path = [i - 1 for i in cells]
            for src, dst in zip(path, path[1:]):
                self.assertIn(dst, g.destinations(board, src))
                if dst != path[-1]:
                    self.assertFalse(board[dst])
                board[src], board[dst] = "", board[src]
        state["board"][116], state["board"][118] = "D营长", "D旗"
        other = Board(memory.project(state, "C", GLM))
        self.assertEqual(facts.flag_routes(other, other.menu()), routes)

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
            "plan": "等对手回应",
            "mind": ["记 暂缓回防"],
            "tactic": "我先走这边。",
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
        self.assertEqual(set(schema["properties"]), {"move", "plan", "tactic", "mind"})
        self.assertEqual(schema["required"], ["move"])
        for row in (first, second):
            self.assertEqual(row["action"], [60, 75])
            self.assertEqual(row["audit"]["chosen"], chosen)
            self.assertEqual(row["plan"], command["plan"])
            self.assertEqual(row["mind"], [("记", "暂缓回防")])
            self.assertEqual(row["broadcast"]["text"], command["tactic"])
            self.assertFalse(
                {"draft", "review", "evidence", "tools", "listen", "probe", "combat"}
                & row.keys()
            )
            self.assertEqual(len(row["requests"]), 1)
            self.assertNotIn("quip", row["broadcast"])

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
        self.assertEqual(data["暗子"]["77"][1:], [91, 1, "连"])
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
        groups = facts.actions(pos, pos.menu())
        self.assertIn("=35(同灭)", groups["炸弹1"])
        self.assertIn("=53(必胜)", groups["工兵52"])
        self.assertIn("=53(必败)", groups["排长54"])
        self.assertIn("=31(攻)", groups["工兵52"])
        self.assertIn("=57(攻)", groups["工兵52"])
        self.assertIn("=19(营)", groups["旅长24"])
        self.assertIn("=29(本)", groups["旅长24"])
        st["players"]["B"]["revealed"] = True
        _, params = self.request(st)
        data = json.loads(params["messages"][1]["content"])
        self.assertEqual(data["确定敌旗"], [57])
        self.assertIn("=57(夺旗)", data["合法行动"]["工兵52"])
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
        self.assertEqual(data["暗子"], {"32": "工", "33": "工排连营团", "51": "雷"})

    def test_move_notes_keep_opening_commitment_through_ply_24_only(self):
        state = g.create(0)
        memory.store(state, "A", GLM, "", [("性格", "嘴硬"), ("承诺", "接应对家")])
        pos = Board(memory.project(state, "A", GLM))
        for ply in (1, 24, 25, 100):
            pos.view["turn"] = ply - 1
            messages = facts.factual_messages(pos, pos.menu())
            data = json.loads(messages[1]["content"])
            self.assertEqual(data["步"], ply)
            if ply <= 24:
                self.assertEqual(data["私人笔记"], {"承诺": "接应对家"})
            else:
                self.assertNotIn("私人笔记", data)
        self.assertEqual(pos.view["notes"], {"性格": "嘴硬", "承诺": "接应对家"})

    def test_long_game_keeps_only_last_ten_results_and_own_losses(self):
        state = g.create(4)
        for _ in range(80):
            state, _ = g.step(state, {state["active"]: ai.best_move(state)})
        seat = state["active"]
        state["_journal"][-1].extend(["绝密台词", "A"])
        memory.store(state, seat, GLM, "上次的打算", [("记", "左翼已空")])
        _, params = self.request(state)
        data = json.loads(params["messages"][1]["content"])
        self.assertEqual([r[0] for r in data["战报"]], list(range(71, 81)))
        for record in data["战报"]:
            losses = dict(state["_losses"][seat])
            self.assertEqual(
                record[5:], [losses[record[0]]] if record[0] in losses else []
            )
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
        self.assertEqual(data["上轮私有计划"], "上次的打算")
        self.assertEqual(data["私人笔记"]["events"], [[80, "左翼已空"]])
        _, other = self.request(state, LUNA)
        self.assertNotIn("上次的打算", str(other))
        self.assertNotIn("左翼已空", str(other))
        del state["_journal"]
        _, legacy = self.request(state)
        self.assertEqual(
            json.loads(legacy["messages"][1]["content"])["战报"], data["战报"]
        )
