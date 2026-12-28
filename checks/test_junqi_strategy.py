"""Regression cases for hidden-information decisions and structured orders."""

import copy
import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import ai, deployment, orders, room, tools
from games.junqi import engine as g
from games.junqi.banter import conversation
from games.junqi.dialogue import dialogue
from games.junqi.formations import OPENINGS, mirror
from games.junqi.tactics import Position, possible

MODELS = dict.fromkeys(g.SEATS, "local")
MODELS["A"] = "openai|gpt-6-luna"


def scenario(extra):
    state = g.create(0)
    pieces = {
        26: "A旗",
        28: "A排长",
        56: "B旗",
        58: "B连长",
        86: "C旗",
        60: "C排长",
        116: "D旗",
        118: "D营长",
        90: "D旅长",
        30: "B营长",
        0: "A旅长",
        **extra,
    }
    state["board"] = [pieces.get(i, "") for i in range(len(g.POINTS))]
    for s in g.SEATS:
        state["players"][s]["count"] = sum(p.startswith(s) for p in state["board"])
    return state


def briefing(state):
    view = g.command_view(state, state["active"])
    return json.loads(
        ai.prompts(view, ai.menu_for(view), dialogue(MODELS))[1]["content"]
    )


class Strategy(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch("aiarena.models.connections.settings", return_value=connections.options())
        )
        self.enterContext(patch("aiarena.models.connections.token_for", return_value=""))

    def test_full_menu_and_last_json_order(self):
        state = g.create(4)
        data = briefing(state)
        moves = data["全部合法行动"]
        legal = {(a, b) for a, paths in g.moves(state).items() for b in paths}
        self.assertEqual(legal, {(a - 1, b - 1) for _, a, b, *_ in moves})
        self.assertEqual(len(moves), len(legal))
        self.assertGreater(len(moves), 10)
        self.assertEqual(
            data["地形"]["中央连接"],
            [[a + 1, b + 1] for a, b in g.MAP["rails"] if (a < 120) != (b < 120)],
        )
        self.assertEqual(len(data["地形"]["中央连接"]), 12)
        self.assertEqual(len(data["四军"]["南"]["位置和身份"]), 25)
        for side in "东西北":
            self.assertEqual(data["四军"][side]["位置和身份"], [])
            owner = next(s for s in g.SEATS if g.NAMES[s] == side)
            self.assertEqual(
                data["四军"][side]["暗子格"],
                [i + 1 for i, p in enumerate(state["board"]) if p.startswith(owner)],
            )
        response = json.dumps(
            {"move": len(moves), "plan": "试探后沿侧翼进攻", "tactic": "我先控制要道。"}
        )
        with patch(
            "aiarena.models.connections.call",
            return_value={"choices": [{"message": {"content": response}}]},
        ) as send:
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        self.assertFalse(row["failed"])
        self.assertEqual(row["action"], [v - 1 for v in moves[-1][1:3]])
        self.assertEqual(row["plan"], "试探后沿侧翼进攻")
        body = send.call_args.args[2]
        schema = body["response_format"]["json_schema"]
        self.assertTrue(schema["strict"])
        self.assertEqual(
            schema["schema"]["properties"]["move"],
            {"type": "integer", "minimum": 1},
        )
        self.assertEqual(body["max_completion_tokens"], 16384)
        self.assertEqual(body["reasoning_effort"], "medium")

    def test_schema_gateway_fallback_keeps_complete_prompt(self):
        state = g.create(0)
        with patch(
            "aiarena.models.connections.call",
            side_effect=[
                connections.PlatformError("http", "unsupported", 400),
                {"choices": [{"message": {"content": '{"move":12}'}}]},
            ],
        ) as send:
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        first, second = [c.args[2] for c in send.call_args_list]
        self.assertIn("response_format", first)
        self.assertNotIn("response_format", second)
        self.assertEqual(first["messages"], second["messages"])
        self.assertEqual(
            tuple(row["action"]), ai.menu_for(g.view(state, "A"))["12"][:2]
        )
        self.assertFalse(row["failed"])

    def test_orders_are_unambiguous(self):
        menu = ai.menu_for(g.view(g.create(0), "A"))
        for bad in (
            '{"move":1,"move":2}',
            '{"move":false}',
            '{"move":"2"}',
            '{"move":0}',
            '{"move":1.0}',
            '{"move":2,"command":3}',
            '{"move":1}{"move":2}',
            '{"move":3',
            "1 或 2",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                orders.choice(bad, menu)
        self.assertEqual(orders.choice('```json\n{"move":12}\n```', menu)[0], "12")
        self.assertEqual(orders.choice("2｜掩护侧翼", menu)[0], "B")
        with patch(
            "aiarena.models.connections.chat", return_value=('{"move":2}', {"_finish": "length"})
        ):
            row = ai.decide_turn(g.create(0), {"models": MODELS})["A"]
        self.assertTrue(row["failed"])

    def test_opening_custom_mirror_swaps_and_validation(self):
        for name, (code, _) in OPENINGS.items():
            for base in (code, name):
                command = json.dumps(
                    {"formation": base, "mirror": True, "swaps": [[1, 5]]}
                )
                pieces = deployment.parse(command)
                expected = deployment.parse(mirror(code))
                expected[0], expected[4] = expected[4], expected[0]
                self.assertEqual(pieces, expected)
                g.validate(pieces)
        for changes in (
            {"swaps": [[7, 2]]},
            {"swaps": [[27, 1]]},
            {"swaps": [[True, 3]]},
            {"formation": "错阵"},
            {"mirror": "false"},
            {"swaps": "1-2"},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                deployment.parse(json.dumps({"formation": "左翼接力", **changes}))
        for seed in range(64):
            board = g.create(seed)["board"]
            self.assertNotIn(board[26][1:], ("司令", "军长", "工兵", "炸弹"))
            self.assertNotIn(board[28][1:], ("司令", "军长", "工兵", "炸弹"))

    def test_private_plan_persists_in_rooms_only_for_its_author(self):
        state = room.begin(g.SEATS)
        private = "声东击西后转进"
        reply = json.dumps(
            {
                "formation": "左翼接力",
                "plan": private,
                "mines": "封住后路",
                "force": "掩护先头部队",
            }
        )
        with patch("aiarena.models.connections.chat", return_value=(reply, {})):
            answers = {
                s: room.bot(state, task, MODELS)[0]
                for s, task in room.pending(state, {}).items()
            }
        state = room.resolve(state, answers)
        self.assertEqual(briefing(state)["上轮私有计划"], private)
        self.assertNotIn(private, str(room.view(state, "A")))
        with patch(
            "aiarena.models.connections.chat", return_value=('{"move":3,"plan":"改攻铁路"}', {})
        ):
            action, _ = room.bot(state, room.pending(state, {})["A"], MODELS)
        state = room.resolve(state, {"A": action})
        restored = json.loads(json.dumps(state))
        self.assertEqual(g.command_view(restored, "A")["plan"], "改攻铁路")
        for s in "BCD":
            self.assertNotIn("改攻铁路", str(g.command_view(restored, s)))
        self.assertNotIn("改攻铁路", str(g.public_state(state)))

    def test_ledger_and_archived_spectator_do_not_mix(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        mid = manager.create(0, MODELS)
        state = g.create(0)

        def reply(*args, **kwargs):
            args[6]('{"plan":"私有棋路"')
            return '{"move":1,"plan":"私有棋路","tactic":"我先守住要道。"}', {
                "_thought": "私有流"
            }

        messages = []
        with patch("aiarena.models.connections.chat", side_effect=reply):
            rows = manager.decide_turn(
                state, {"models": MODELS}, publish=lambda _, s: messages.append(s)
            )
        after, events = manager.simulate(state, {"A": rows["A"]["action"]})
        with manager.db:
            manager.db.execute(
                "INSERT INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                (mid, 1, json.dumps(after), json.dumps(events)),
            )
        public = manager.frame(mid, 1)
        self.assertEqual(g.command_view(after, "A")["plan"], "私有棋路")
        self.assertIn("我先守住要道", str(public))
        self.assertNotIn("私有", str([public, messages]))
        self.assertNotIn("_tracks", str(public))

    def test_masked_information_invariance(self):
        state = g.create(4)
        other = copy.deepcopy(state)
        for i, p in enumerate(other["board"]):
            if p and p[0] != "A":
                other["board"][i] = p[0] + "军长"
        other["_plans"] = {"C": "不要告诉对手"}
        self.assertEqual(briefing(state), briefing(other))
        self.assertEqual(ai.best_move(state), ai.best_move(other))

    def test_four_tactics(self):
        capture = scenario({55: "A炸弹", 2: "A工兵"})
        capture["players"]["B"]["revealed"] = True
        self.assertEqual(ai.best_move(capture), (55, 56))
        defense = scenario({21: "B司令", 22: "A炸弹", 20: "A连长", 3: "A师长"})
        self.assertEqual(ai.best_move(defense), (22, 21))
        data = briefing(defense)
        ids = data["无论暗子军衔都能清除旗旁威胁的编号"]
        self.assertEqual([data["全部合法行动"][i - 1][1:3] for i in ids], [[23, 22]])
        partner = scenario({81: "D军长", 82: "A炸弹", 15: "A师长"})
        partner["players"]["C"]["revealed"] = True
        self.assertEqual(ai.best_move(partner), (82, 81))
        mine = scenario({50: "A工兵", 51: "B地雷", 52: "A军长", 46: "A司令"})
        after, _ = g.step(mine, {"A": [46, 51]})
        after["active"] = "A"
        self.assertEqual(possible(g.command_view(after, "A"), 51), ("地雷",))
        self.assertEqual(ai.best_move(after), (50, 51))

    def test_rank_bounds_follow_survivors_but_not_their_captors(self):
        state = scenario({34: "B军长", 0: "A师长", 1: "A炸弹"})
        after, _ = g.step(state, {"A": [0, 34]})
        self.assertEqual(
            set(possible(g.command_view(after, "A"), 34)), {"军长", "司令"}
        )
        self.assertIn("旅长", possible(g.command_view(after, "C"), 34))
        self.assertNotIn("_tracks", str(g.view(after, "C")))
        moved, _ = g.step(after, {"B": [34, 0]})
        self.assertNotIn("0", after["_tracks"])
        self.assertEqual(set(possible(g.command_view(moved, "A"), 0)), {"军长", "司令"})
        moved["active"] = "A"
        final, _ = g.step(moved, {"A": [1, 0]})
        self.assertNotIn("0", final["_tracks"])

    def test_rail_raid_before_an_unanswerable_flag_attack(self):
        state = scenario({0: "", 12: "A师长", 21: "A地雷", 90: "D工兵", 30: ""})
        pos = Position(g.command_view(state, "A"))
        self.assertIn(90, pos.raiders)
        self.assertIn((12, 16), pos.guards)
        self.assertNotIn((12, 6), pos.guards)
        data = briefing(state)
        recommended = data["铁路预警"]["可防住该路线的调兵编号"]
        self.assertIn([13, 17], [data["全部合法行动"][i - 1][1:3] for i in recommended])
        defended, _ = g.step(state, {"A": [12, 16]})
        defended["active"] = "D"
        breached, _ = g.step(defended, {"D": [90, 21]})
        self.assertEqual(ai.best_move(breached), (16, 21))

    def test_ordinary_raider_after_engineer_loss_and_defensive_reply(self):
        state = scenario(
            {
                0: "",
                8: "A旅长",
                17: "A团长",
                19: "A排长",
                20: "B排长",
                25: "A地雷",
                27: "A地雷",
            }
        )
        state["_tracks"] = {
            "20": {
                "moved": True,
                "engineer": False,
                "wins": 1,
                "losses": {"A": ["工兵"]},
            }
        }
        pos = Position(g.command_view(state, "A"))
        self.assertNotIn("工兵", pos.enemy[20])
        self.assertEqual(pos.direct_raiders, {20})
        self.assertIn((8, 4), pos.scores)
        self.assertNotIn((8, 4), pos.guards)
        self.assertEqual(pos.best(), (17, 16))
        self.assertIn("连长", pos.guard_risks[19, 24])
        self.assertNotIn("连长", pos.guard_risks[17, 16])
        self.assertIn("旅长", pos.guard_risks[17, 16])
        self.assertEqual(briefing(state)["铁路预警"]["无需猜工兵即可突入"], [21])
        menu = pos.menu()
        for move in [(8, 4), (19, 24)]:
            key = next(k for k, m in menu.items() if m[:2] == move)
            self.assertIsNotNone(tools.risk_check(pos, menu, key))
        defended, _ = g.step(state, {"A": [17, 16]})
        breached, _ = g.step(defended, {"B": [20, 21]})
        breached["active"] = "A"
        self.assertEqual(ai.best_move(breached), (16, 21))
        # Different hidden ranks with identical evidence give identical advice.
        state["board"][20] = "B军长"
        self.assertEqual(
            Position(g.command_view(state, "A")).guard_risks, pos.guard_risks
        )
        state["board"][21] = "A地雷"
        self.assertNotIn(20, Position(g.command_view(state, "A")).raiders)

    def test_mobile_sentry_can_expose_a_straight_rail(self):
        state = scenario({0: "", 24: "A排长", 20: "B排长"})
        pos = Position(g.command_view(state, "A"))
        self.assertFalse(pos.raiders)
        self.assertIn((24, 4), pos.opens_rail)
        self.assertNotIn((24, 23), pos.opens_rail)
        self.assertIn("风险", tools.preview(pos, 24, 4))
        # A guard standing behind the invader can follow it onto the gate.
        state = scenario({0: "", 22: "B排长", 23: "A旅长"})
        pos = Position(g.command_view(state, "A"))
        self.assertNotIn(22, pos.raiders)
        self.assertEqual(pos.gate_replies(pos.board, 22), ["旅长"])

    def test_officer_activity_and_mutual_obstruction(self):
        state = scenario({0: "", 123: "A司令", 124: "A师长", 16: "A军长", 21: "A地雷"})
        state["_journal"] = [[n, "ABCD"[n % 4], 3, 2, "", "行军"] for n in range(32)]
        pos = Position(g.command_view(state, "A"))
        self.assertEqual(pos.reserves, {16: 8, 123: 8, 124: 8})
        self.assertNotIn("inactive", g.public_state(state))
        self.assertTrue(pos.can_redeploy())
        self.assertEqual(pos.blocked_pairs, [(123, 124)])
        self.assertEqual(briefing(state)["主力互堵[格,格]"], [[124, 125]])
        self.assertEqual({a for a, _ in pos.redeploy}, {123, 124})
        for (a, b), (reach, _, freed) in pos.redeploy.items():
            self.assertFalse(pos.counters[a, b])
            board = pos.board.copy()
            board[b], board[a] = board[a], ""
            self.assertEqual(len(g.destinations(board, b)), reach)
            for i in freed:
                self.assertTrue(g.destinations(board, i).keys() - pos.legal[i].keys())
        state["_journal"].extend(
            [[33, "B", 121, 124, "A", "失利"], [34, "A", 120, 123, "", "行军"]]
        )
        view = g.command_view(state, "A")
        self.assertEqual(view["inactive"], {16: 9, 123: 0, 124: 1})
        self.assertFalse(Position(view).redeploy)

    def test_officer_needs_support_that_can_actually_trade(self):
        scores = {}
        for support in ("排长", "炸弹", "司令"):
            state = scenario({0: "A军长", 34: "B排长", 39: "B司令", 33: "A" + support})
            pos = Position(g.command_view(state, "A"))
            scores[support] = pos.scores[0, 34]
            self.assertEqual((0, 34) in pos.unsupported, support == "排长")
            if support == "排长":
                self.assertIn(39, pos.unsupported[0, 34])
                self.assertIn("可能无法换回", str(tools.preview(pos, 0, 34)))
        self.assertGreater(scores["炸弹"], scores["排长"])
        self.assertGreater(scores["司令"], scores["排长"])

    def test_only_suggest_a_cheaper_probe_on_the_same_headquarters(self):
        for other, review in ((55, True), (59, False)):
            state = scenario({51: "A师长", other: "A排长"})
            pos = Position(g.command_view(state, "A"))
            menu = pos.menu()
            key = next(k for k, m in menu.items() if m[:2] == (51, 56))
            self.assertEqual(bool(tools.risk_check(pos, menu, key)), review)
            self.assertIn("永久", tools.preview(pos, 51, 56)["试旗代价"])
            self.assertEqual(pos.best(), (55, 56) if review else (59, 58))

    @patch.dict(os.environ, JUNQI_BARE="0")
    def test_auto_effort_for_blocked_rail_keeps_manual_and_urgent_settings(self):
        model = "flyingrtx|volcengine_ark:deepseek-v4-1-flash-261017"
        state = scenario({0: "", 123: "A司令", 124: "A师长", 16: "A军长", 21: "A地雷"})
        state["_journal"] = [[n, "A", 3, 2, "", "行军"] for n in range(8)]
        for mode, urgent, expected in (
            ("auto", False, "medium"),
            ("on", False, "low"),
            ("auto", True, "low"),  # This intruder cannot be intercepted.
        ):
            opts = connections.options({"mode": mode})
            if urgent:
                state["board"][25] = "B排长"
            with (
                patch.object(connections, "settings", return_value=opts),
                patch.object(
                    connections,
                    "call",
                    return_value={"choices": [{"message": {"content": "1"}}]},
                ) as send,
            ):
                ai.decide_turn(state, {"models": dict(MODELS, A=model)})
            self.assertEqual(send.call_args.args[2]["reasoning_effort"], expected)
            self.assertEqual(opts["mode"], mode)

    def test_unsafe_commentary_does_not_change_the_order(self):
        state = g.create(0)
        reply = '{"move":1,"tactic":"我的军长到达旗位","plan":"预备反击"}'
        with patch("aiarena.models.connections.chat", return_value=(reply, {})):
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        self.assertFalse(row["failed"])
        self.assertEqual(row["broadcast"]["source"], "board")
        self.assertNotIn("军长", row["broadcast"]["text"])
        self.assertEqual(row["plan"], "预备反击")
        self.assertNotIn("mines", deployment._intent('{"mines":"首排三雷"}'))

    def test_mines_reinforcements_and_recapture(self):
        state = scenario({50: "A工兵", 51: "B地雷", 46: "A司令", 53: "B排长"})
        state["players"]["B"]["revealed"] = True
        pos = Position(g.command_view(state, "A"))
        self.assertEqual(pos.backup[50, 51], (46,))
        self.assertGreater(pos.scores[50, 51], pos.scores[46, 51])
        self.assertEqual(pos.best(), (50, 55))  # An open flank beats both risks.
        self.assertIn("47接力", str(briefing(state)["参谋建议[编号,棋子,意图]"]))
        cleared, _ = g.step(state, {"A": (50, 51)})
        retaken, _ = g.step(cleared, {"B": (53, 51)})
        retaken["active"] = "A"
        pos = Position(g.command_view(retaken, "A"))
        self.assertNotIn("地雷", pos.enemy[51])
        self.assertEqual(pos.best(), (46, 51))
        self.assertEqual(pos.notes[pos.best()], "接力抢回旗口")
        self.assertIn("接力抢回旗口", str(briefing(retaken)))

    def test_advice_uses_real_second_moves_and_front_row_history(self):
        state = scenario({52: "A司令", 57: "B地雷", 30: ""})
        state["players"]["B"]["revealed"] = True
        pos = Position(g.command_view(state, "A"))
        self.assertEqual(pos.routes[52, 46], 51)
        self.assertNotEqual(pos.best(), (52, 57))
        for (src, dst), gate in pos.routes.items():
            shadow = pos.board.copy()
            shadow[dst], shadow[src] = shadow[src], ""
            self.assertIn(gate, g.destinations(shadow, dst))
            self.assertIn(gate, g.ROAD[56])
        state = scenario({34: "B师长"})
        state["active"] = "B"
        moved, _ = g.step(state, {"B": (34, 39)})
        self.assertNotIn("炸弹", possible(g.command_view(moved, "A"), 39))

    def test_rank_question_and_targeted_reply_use_the_same_call_as_the_move(self):
        state = scenario({34: "B军长", 0: "A师长", 1: "A排长", 2: "A团长"})
        state, _ = g.step(state, {"A": (0, 34)})
        for seat, move in zip("BCD", [(34, 39), (60, 66), (90, 96)]):
            state, _ = g.step(state, {seat: move})
        models = {**MODELS, "B": "gemini|models/gemini-3.5-flash-lite"}
        # Move 1 exposes the platoon to the known stronger piece on 40 and
        # would trigger a tactical review unrelated to this conversation.
        reply = '{"move":2,"speech":"40？39？","plan":"绝密棋路"}'
        with patch("aiarena.models.connections.chat", return_value=(reply, {})) as chat:
            row = ai.decide_turn(state, {"models": models}, banter=True)["A"]
            chat.assert_called_once()
            self.assertIn("40？39？", chat.call_args.kwargs["messages"][1]["content"])
        report = row["broadcast"]
        self.assertEqual((report["quip"], report["to"]), ("40？39？", "B"))
        state, events = g.step(state, {"A": row["action"]})
        events[0]["report"] = report
        g.remember(state, "A", row["plan"])
        view = g.command_view(dict(state, active="C"), "C")
        self.assertIsNone(conversation(view, dialogue(models)))
        with patch(
            "aiarena.models.connections.chat",
            return_value=('{"move":1,"speech":"你再送一个试试？"}', {}),
        ) as chat:
            answer = ai.decide_turn(state, {"models": models}, banter=True)["B"]
            chat.assert_called_once()
            messages = chat.call_args.kwargs["messages"]
            self.assertIn("40？39？", messages[1]["content"])
            self.assertNotIn("绝密棋路", str(messages))
        other = answer["broadcast"]
        self.assertEqual(other["reply_to"], report["turn"])
        self.assertEqual(other["to"], "A")
        self.assertEqual(other["quip"], "你再送一个试试？")
        state, events = g.step(state, {"B": answer["action"]})
        events[0]["report"] = other
        view = g.command_view(dict(state, active="A"), "A")
        self.assertIsNone(conversation(view, dialogue(models)))

    def test_only_contextual_rank_guesses_can_contain_digits(self):
        speak = dialogue(MODELS)
        self.assertFalse(ai.public_quip("40？39？", speak, []))
        for bad in (
            "我的是40？",
            "40！",
            "39号？",
            "40？38？",
            "我在39",
            "39，40？",
            "旗在四十",
            "司令？",
        ):
            with self.subTest(bad=bad):
                self.assertFalse(ai.public_quip(bad, speak, [], guesses=("40", "39")))
        self.assertFalse(
            ai.public_quip("你再猜猜看！", speak, [], earlier=["你再猜猜看？"])
        )
        self.assertEqual(
            ai.public_quip("40?39?", speak, [], guesses=("40", "39")), "40?39?"
        )

    def test_local_quips_are_public_only_and_do_not_change_moves(self):
        state = g.create(6)
        config = {"models": dict.fromkeys(g.SEATS, "local")}
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        pairs = 0
        with patch("aiarena.models.connections.chat", side_effect=AssertionError):
            for _ in range(36):
                s = state["active"]
                row = manager.decide_turn(state, config)[s]
                move, report, _ = row["action"]
                self.assertEqual(tuple(move), ai.best_move(state))
                if "quip" in report:
                    self.assertNotIn(report["quip"], state.get("_quips", ()))
                    pairs += int("reply_to" in report)
                state, _ = manager.simulate(state, {s: row["action"]})
        self.assertGreater(pairs, 0)
        self.assertTrue(state["_quips"])
        self.assertNotIn("_quips", g.public_state(state))

    def test_only_engineer_turns_identify_engineer(self):
        for dst, known in ((124, True), (54, False)):
            state = scenario({20: "A工兵", 0: "", 30: "", 31: "B营长"})
            after, _ = g.step(state, {"A": [20, dst]})
            view = g.command_view(after, "B")
            self.assertEqual(view["tracks"][dst]["engineer"], known)
            self.assertEqual(Position(view).enemy[dst] == ("工兵",), known)

    def test_automated_effort_does_not_change_manual_settings(self):
        for model in (
            "openrouter|tencent/hy4.1-flash",
            "openai|gpt-6-luna",
            "openrouter|deepseek/deepseek-v4.1-flash-1214",
            "gemini|models/gemini-3.5-flash-lite",
        ):
            provider, name = model.split("|", 1)
            for mode in ("auto", "on", "off"):
                configured = connections.options({"mode": mode, "effort": "high"})
                reply = {"choices": [{"message": {"content": "1"}}]}
                with self.subTest(model=model, mode=mode), patch.object(
                    connections, "call", return_value=reply
                ) as send:
                    connections.chat(provider, "", name, "", 4096, configured)
                    body = send.call_args.args[2]
                    level = body.get("reasoning", {}).get("effort", body.get("reasoning_effort"))
                    self.assertEqual(level, "none" if mode == "off" else "high")
                    self.assertEqual(ai.effort_for(model, configured), "off" if mode == "off" else "high")
                    self.assertEqual(configured["mode"], mode)

    def test_campaign_survives_log_eviction_and_roundtrip(self):
        state = scenario({0: "A师长", 34: "B军长", 1: "A排长"})
        g.remember(state, "A", "目标甲")
        g.remember(state, "B", "目标乙")
        state, _ = g.step(state, {"A": [0, 34]})
        # Repeated camp shuffles leave the very first loss off the public log.
        for index in range(20):
            state["active"] = "A"
            a, b = (1, 6) if index % 2 == 0 else (6, 1)
            state, _ = g.step(state, {"A": [a, b]})
            g.remember(state, "A", "改令" + str(index))
        state["active"] = "A"
        state = json.loads(json.dumps(state))
        self.assertEqual(len(state["log"]), 16)
        view = g.command_view(state, "A")
        self.assertEqual(
            view["orders"], [[0, "目标甲"], [20, "改令18"], [21, "改令19"]]
        )
        self.assertEqual(view["plan"], "改令19")
        self.assertNotIn("目标乙", str(view))
        self.assertEqual(view["campaign"]["A"]["contacts"], 1)
        self.assertEqual(possible(view, 34), ("军长", "司令"))
        self.assertIn("排长", possible(g.command_view(state, "C"), 34))
        seen = briefing(state)["全局"]
        self.assertEqual(len(seen["本席近八步"]), 8)
        self.assertEqual(
            seen["更早的最后交战[步,格,对手,结果]"]["南"], [1, 35, "西", "失利"]
        )
        self.assertIn((1, 6), Position(view).loops)
        for key in ("_campaign", "_orders", "_tracks", "_plans"):
            self.assertNotIn(key, g.public_state(state))
            self.assertNotIn(key, g.view(state, "B"))

    def test_inferred_engineers_count_only_on_observed_losses(self):
        state = scenario({20: "A工兵", 0: "", 30: "", 31: "B营长", 123: "B军长"})
        # A turn at the central junction proves the attacker's identity.
        state, _ = g.step(state, {"A": [20, 124]})
        self.assertTrue(g.command_view(state, "B")["tracks"][124]["engineer"])
        state, _ = g.step(state, {"B": [123, 124]})
        view = g.command_view(state, "C")
        self.assertEqual(view["campaign"]["A"]["engineers"], 1)
        self.assertNotEqual(possible(view, 124), ("工兵",))
        state["board"][1] = "A团长"
        self.assertIn("工兵", possible(g.command_view(state, "B"), 1))
        state["_campaign"]["A"]["engineers"] = 3
        self.assertNotIn("工兵", possible(g.command_view(state, "B"), 1))
        unknown = scenario({0: "A工兵", 34: "B师长"})
        unknown, _ = g.step(unknown, {"A": [0, 34]})
        self.assertNotIn("engineers", unknown["_campaign"]["A"])

    def test_rail_replies_after_a_blocker_moves_and_camp_protection(self):
        state = scenario({0: "A军长", 34: "B师长", 5: "D营长"})
        pos = Position(g.command_view(state, "A"))
        self.assertIn(5, pos.counters[0, 34])
        self.assertEqual(pos.counters[0, 6], ())
        self.assertNotIn("炸弹", pos.enemy[34])
        legacy = dict(state, turn=80)
        self.assertIn("炸弹", possible(g.command_view(legacy, "A"), 34))

    def test_hidden_flag_chance_beats_shuffling_back(self):
        state = scenario({51: "A旅长", 50: ""})
        state["_campaign"] = {"A": {"moves": [[1, 50, 51, "行军"]]}}
        view = g.command_view(state, "A")
        pos = Position(view)
        self.assertEqual(pos.best(), (51, 56))
        self.assertIn((51, 50), pos.loops)
        messages = ai.prompts(view, pos.menu(), dialogue(MODELS))
        self.assertIn("试夺暗旗", messages[0]["content"])
        data = json.loads(messages[1]["content"])
        moves = data["全部合法行动"]
        self.assertTrue(any(m[1:3] == [52, 51] for m in moves))
        self.assertNotIn(
            [52, 51],
            [moves[n - 1][1:3] for n, _, _ in data["参谋建议[编号,棋子,意图]"]],
        )

    def test_correction_numbers_use_the_menu_the_model_saw(self):
        for number, (code, _) in enumerate(OPENINGS.values(), 1):
            for answer in (
                str(number),
                "阵号：" + str(number),
                "阵号 " + str(number) + " 不换位",
            ):
                self.assertEqual(
                    deployment.parse(answer, correction=True), deployment.parse(code)
                )
        self.assertEqual(
            deployment.parse("阵号：４", correction=True),
            deployment.parse(OPENINGS["中央突击"][0]),
        )
        self.assertEqual(
            deployment.parse("阵号：４"), deployment.parse(deployment.FORMATIONS[3][1])
        )

    def test_hidden_possibilities_hold_over_full_games(self):
        # Ground truth is used as a check only, never passed to the scorer.
        for seed in (0, 5, 14, 23):
            state = g.create(seed, max_turns=200)
            while not state["result"]:
                seat = state["active"]
                view = g.command_view(state, seat)
                self.assertTrue(view["tracked_from_start"])
                pos = Position(view)
                for i, options in pos.enemy.items():
                    self.assertIn(state["board"][i][1:], options)
                for i in pos.confirmed:
                    self.assertEqual(state["board"][i][1:], "旗")
                state, _ = g.step(state, {seat: pos.best()})
