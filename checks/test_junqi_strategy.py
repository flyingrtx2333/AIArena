"""Regression cases for hidden-information decisions and structured orders."""

import copy
import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import ai, banter, deployment, memory, player, room
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.junqi.formations import OPENINGS, mirror
from games.junqi.tactics import Board, Position, possible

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
    seat = state["active"]
    pos = Board(memory.project(state, seat, MODELS[seat]))
    return json.loads(json.dumps(player.move_event(pos, pos.menu(), [])))


class Strategy(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )

    @patch.object(connections, "game_options", lambda: {}, create=True)
    def test_luna_initial_round_can_submit_with_query_settings(self):
        state = g.create(0)
        with patch(
            "aiarena.models.connections.call",
            return_value={"choices": [{"message": {"content": '{"tool":"play","move":12,"reason":"我先稳一手"}'}}]},
        ) as send:
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        send.assert_called_once()
        payload = send.call_args.args[2]
        self.assertEqual(set(payload), {"model", "messages", "max_completion_tokens", "reasoning_effort"})
        self.assertEqual(payload["max_completion_tokens"], 4096)
        self.assertEqual(payload["reasoning_effort"], "low")
        self.assertEqual(row["requests"][0]["method"], "json")
        self.assertEqual(row["requests"][0]["effort"], "low")
        self.assertEqual(
            tuple(row["action"]), ai.menu_for(g.view(state, "A"))["12"][:2]
        )
        self.assertFalse(row["failed"])

    @patch.object(connections, "game_options", lambda: {}, create=True)
    def test_room_query_effort_only_on_verified_routes(self):
        for model in (
            "openai|gpt-6-luna", "openrouter|tencent/hy4.1-flash",
            "deepseek|deepseek-v4-flash", "bailian|qwen4", "lan|local-test",
        ):
            with (
                self.subTest(model=model),
                patch.object(connections, "settings", return_value=connections.options(
                    {"mode": "on", "effort": "high", "budget": 2048}
                )),
                patch.object(connections, "call", return_value={
                    "choices": [{"message": {"content": '{"tool":"play","move":1,"reason":"我先稳一手"}'}}]
                }) as send,
            ):
                for correction in (False, True):
                    _, row = room.bot(g.create(0), ("A", "move", {}), {"A": model}, correction=correction)
                    self.assertFalse(row["failed"])
                    body = send.call_args.args[2]
                    limit = "max_completion_tokens" if model.startswith("openai|") else "max_tokens"
                    self.assertEqual(body[limit], 2048)
                    if model == "openai|gpt-6-luna":
                        self.assertEqual(body["reasoning_effort"], "low")
                    else:
                        self.assertFalse(set(body) - {"model", "messages", limit, "provider"})
                self.assertEqual(send.call_count, 2)

    def test_incomplete_or_filtered_orders_never_land(self):
        state = g.create(0)
        for finish in ("length", "content_filter"):
            with patch.object(connections, "chat", return_value=('{"tool":"play","move":2,"reason":"我走"}', {"_finish": finish})):
                row = ai.decide_turn(state, {"models": MODELS})["A"]
            self.assertNotIn("action", row)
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

    def test_deployment_plan_is_private_to_its_own_agent(self):
        state = room.begin(g.SEATS)
        private = "声东击西后转进"
        reply = json.dumps(
            {
                "tool": "deploy",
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
        self.assertEqual(g.command_view(state, "A")["plan"], private)
        self.assertIn(private, str(briefing(state)))
        self.assertNotIn(private, str(room.view(state, "A")))
        with patch(
            "aiarena.models.connections.chat",
            return_value=('{"tool":"play","reason":"我先走","move":3,"mind":["记 改攻铁路"]}', {}),
        ):
            action, _ = room.bot(state, room.pending(state, {})["A"], MODELS)
        state = room.resolve(state, {"A": action})
        restored = json.loads(json.dumps(state))
        saved = memory.project(restored, "A", MODELS["A"])
        self.assertEqual(saved["plan"], "")
        self.assertEqual(saved["notes"]["events"][-1][1], "改攻铁路")
        restored["active"] = "A"
        self.assertNotIn("改攻铁路", str(briefing(restored)))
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
            self.assertIsNone(args[6])
            return '{"tool":"play","move":1,"mind":["记 私有棋路"],"reason":"我先守住要道。"}', {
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
        self.assertEqual(after["_books"]["A"]["events"][-1][1], "私有棋路")
        self.assertNotIn("我先守住要道", str(public))
        self.assertNotIn("私有", str([public, messages]))
        self.assertNotIn("_tracks", str(public))

    def test_replay_uses_stored_thought_not_the_done_callback(self):
        from games.junqi.runner import JunqiManager

        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        mid = manager.create(0, MODELS)
        reason = "他工兵已经摸到我旗边了，我只能拿工兵跟他换。"
        wire = json.dumps(dict(tool="play", move=1, reason=reason), ensure_ascii=False)
        done, live = {}, []

        def reply(*args, **kwargs):
            self.assertIsNone(args[6])
            return wire, {"_thought": "诊断详情"}

        with patch.object(connections, "chat", side_effect=reply):
            row = manager.decide_turn(
                g.create(0), {"models": MODELS}, on_done=done.__setitem__,
                publish=lambda _, s: live.append(s),
            )["A"]
        self.assertEqual(done["A"]["thought"], row["action"][1]["text"])
        self.assertNotIn(reason, str([done, live, row["action"][:2]]))
        with manager.db:
            manager._record_call(mid, 1, "A", row)
            self.assertNotIn(reason, str(manager.calls(mid)))
            manager.db.execute("UPDATE matches SET result='和棋' WHERE id=?", (mid,))
        archived = manager.calls(mid)[0]
        self.assertEqual(archived["thought"], reason)
        self.assertEqual(archived["reason"], reason)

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
        actions = " ".join(data["合法行动"].values())
        self.assertIn("=22同灭", actions)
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
        self.assertIn("=17行营", data["合法行动"]["师长13"])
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
        self.assertGreater(scores["炸弹"], scores["排长"])
        self.assertGreater(scores["司令"], scores["排长"])

    def test_unsafe_commentary_does_not_change_the_order(self):
        state = g.create(0)
        reply = '{"tool":"play","move":1,"reason":"我的军长到达旗位","mind":["记 预备反击"]}'
        with patch("aiarena.models.connections.chat", return_value=(reply, {})):
            row = ai.decide_turn(state, {"models": MODELS})["A"]
        self.assertFalse(row["failed"])
        self.assertEqual(row["broadcast"]["source"], "board")
        self.assertNotIn("军长", row["broadcast"]["text"])
        self.assertEqual(row["mind"], [("记", "预备反击")])
        self.assertNotIn("mines", deployment._intent('{"mines":"首排三雷"}'))

    def test_mines_reinforcements_and_recapture(self):
        state = scenario({50: "A工兵", 51: "B地雷", 46: "A司令", 53: "B排长"})
        state["players"]["B"]["revealed"] = True
        pos = Position(g.command_view(state, "A"))
        self.assertEqual(pos.backup[50, 51], (46,))
        self.assertGreater(pos.scores[50, 51], pos.scores[46, 51])
        self.assertEqual(pos.best(), (50, 55))  # An open flank beats both risks.
        cleared, _ = g.step(state, {"A": (50, 51)})
        retaken, _ = g.step(cleared, {"B": (53, 51)})
        retaken["active"] = "A"
        pos = Position(g.command_view(retaken, "A"))
        self.assertNotIn("地雷", pos.enemy[51])
        self.assertEqual(pos.best(), (46, 51))
        self.assertIn(51, pos.retake)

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

    def test_only_contextual_rank_guesses_can_contain_digits(self):
        speak = dialogue(MODELS)
        self.assertFalse(banter.public_quip("40？39？", speak, []))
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
                self.assertFalse(banter.public_quip(bad, speak, [], guesses=("40", "39")))
        self.assertFalse(
            banter.public_quip("你再猜猜看！", speak, [], earlier=["你再猜猜看？"])
        )
        self.assertEqual(
            banter.public_quip("40?39?", speak, [], guesses=("40", "39")), "40?39?"
        )

    def test_local_seats_play_silently_without_changing_moves(self):
        state = g.create(6)
        config = {"models": dict.fromkeys(g.SEATS, "local")}
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager

            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        with patch("aiarena.models.connections.chat", side_effect=AssertionError):
            for _ in range(36):
                s = state["active"]
                row = manager.decide_turn(state, config)[s]
                move, report, _ = row["action"]
                self.assertEqual(tuple(move), ai.best_move(state))
                self.assertNotIn("quip", report)
                state, events = manager.simulate(state, {s: row["action"]})
                self.assertNotIn("quip", events[0]["report"])
                self.assertFalse(events[0].get("replies"))
        self.assertFalse(state.get("_quips"))
        self.assertNotIn("_quips", g.public_state(state))

    def test_only_engineer_turns_identify_engineer(self):
        for dst, known in ((124, True), (54, False)):
            state = scenario({20: "A工兵", 0: "", 30: "", 31: "B营长"})
            after, _ = g.step(state, {"A": [20, dst]})
            view = g.command_view(after, "B")
            self.assertEqual(view["tracks"][dst]["engineer"], known)
            self.assertEqual(Position(view).enemy[dst] == ("工兵",), known)

    def test_provider_transport_preserves_manual_settings(self):
        for model in (
            "openrouter|tencent/hy4.1-flash",
            "openai|gpt-6-luna",
            "openrouter|deepseek/deepseek-v4.1-flash-1214",
            "gemini|models/gemini-3.5-flash-lite",
        ):
            provider, name = model.split("|", 1)
            for mode in ("on", "off"):
                configured = connections.options({"mode": mode, "effort": "high"})
                reply = {"choices": [{"message": {"content": "1"}}]}
                with (
                    self.subTest(model=model, mode=mode),
                    patch.object(connections, "call", return_value=reply) as send,
                ):
                    connections.chat(provider, "", name, "", 4096, configured)
                    body = send.call_args.args[2]
                    level = body.get("reasoning", {}).get(
                        "effort", body.get("reasoning_effort")
                    )
                    self.assertEqual(level, "none" if mode == "off" else "high")
                    self.assertEqual(
                        ai.effort_for(model, configured),
                        "off" if mode == "off" else "high",
                    )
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
        self.assertNotIn("orders", view)
        self.assertEqual(view["plan"], "改令19")
        self.assertNotIn("目标乙", str(view))
        self.assertEqual(view["campaign"]["A"]["contacts"], 1)
        self.assertEqual(possible(view, 34), ("军长", "司令"))
        self.assertIn("排长", possible(g.command_view(state, "C"), 34))
        seen = briefing(state)
        self.assertEqual([int(r.split("步")[0]) for r in seen["时间线"]], list(range(12, 22)))
        self.assertEqual(
            seen["暗子"]["35"], {"候选": "军司", "原格": 35, "胜数": 1, "吃我": "师"}
        )
        self.assertNotIn("上轮私有计划", seen)
        self.assertNotIn("目标甲", str(seen))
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
        self.assertIn("=51〔西31〕", briefing(state)["合法行动"]["旅长52"])

    def test_reselection_accepts_only_a_named_formation_and_human_numbers_are_unchanged(self):
        for name, (code, _) in OPENINGS.items():
            wire = json.dumps({"tool": "deploy", "formation": name})
            with patch.object(connections, "chat", return_value=(wire, {})):
                row = deployment.submit("A", MODELS, "A", correction=True)
            self.assertFalse(row["failed"])
            self.assertEqual(row["action"]["pieces"], deployment.parse(code))
        for bad in ('4', '{"tool":"deploy","formation":"左翼接力","swaps":[[1,5]]}',
                    '{"tool":"play","move":1,"reason":"我先走"}'):
            with patch.object(connections, "chat", return_value=(bad, {})):
                row = deployment.submit("A", MODELS, "A", correction=True)
            self.assertEqual(row["failure_kind"], "invalid")
            self.assertIsNone(row["action"]["pieces"])
        self.assertEqual(deployment.parse("阵号：４"), deployment.parse(deployment.FORMATIONS[3][1]))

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
