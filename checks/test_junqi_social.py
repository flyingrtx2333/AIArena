"""End-to-end isolation, cost and timing contracts for the live Junqi table."""

import itertools
import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, analysis, memory, room, social, tools
from games.junqi import engine as g
from games.junqi.runner import JunqiManager
from games.junqi.tactics import Position

LINEUP = {
    "A": "openrouter|bytedance-seed/seed-2.0-mini",
    "B": "gemini|models/gemini-3.5-flash-lite",
    "C": "flyingrtx|workbuddy_4080:deepseek-v4.1-flash",
    "D": "openai|gpt-6-luna",
}


def reply(**fields):
    return json.dumps(fields, ensure_ascii=False), {
        "prompt_tokens": 123,
        "completion_tokens": 16,
    }


class Transport(unittest.TestCase):
    def test_busy_stream_cannot_secretly_promote_a_fast_turn_to_reasoning(self):
        model = LINEUP["C"]
        platform, name = model.split("|", 1)
        options = ai.transport_options(
            model, {"mode": "off", "effort": "low", "budget": 16384}
        )
        for exc in (
            connections.PlatformError("stream_error", "Model provider unavailable"),
            connections.PlatformError("http", "busy", 503),
        ):
            with (
                patch.object(connections, "call", side_effect=exc) as send,
                self.assertRaises(connections.PlatformError),
            ):
                connections.chat(
                    platform, "", name, "test", 16384, options, lambda _: None
                )
            self.assertEqual(send.call_count, 1)
            payload = send.call_args.args[2]
            self.assertEqual(payload["reasoning_effort"], "none")
            self.assertNotIn("preserve_effort_on_busy", payload)


class Reactions(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch.object(connections, "settings", return_value=connections.options())
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(connections, "chat"))

    def test_match_charges_real_speakers_and_replays_without_calls(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            m = JunqiManager()
        self.addCleanup(m.db.close)
        mid = m.create(0, LINEUP)
        st = scenario({51: "A师长", 56: "B排长", 58: "B旗"})
        m.status["running"] = True
        p = Position(memory.project(st, "A", LINEUP["A"]))
        n = [x[:2] for x in p.menu().values()].index((51, 56)) + 1
        self.chat.side_effect = [
            reply(move=n, plan="私下换线", speech="不应预演"),
            reply(
                speech="居然猜错了？", to="Gemini", expression="blank", mood="不敢信"
            ),
            reply(speech="你就待那吧", to="豆包", expression="smug", impression="好骗"),
        ]
        actions, decisions = m._collect_turn(mid, st, {"models": LINEUP})
        self.assertEqual(self.chat.call_count, 3)
        move, attacker, guard = self.chat.call_args_list
        self.assertNotIn("speech", str(move.kwargs["messages"]))
        self.assertIn("永远困在假本部", str(attacker.kwargs["messages"]))
        self.assertNotIn("排长", str(attacker.kwargs["messages"]))
        self.assertIn("排长", str(guard.kwargs["messages"]))
        self.assertIn("居然猜错了", str(guard.kwargs["messages"]))
        self.assertNotIn("不敢信", str(guard.kwargs["messages"]))
        self.assertEqual(guard.args[2], LINEUP["B"].split("|")[1])
        nxt, events = m.simulate(st, actions)
        self.assertEqual(events[0]["replies"][0]["reply_to"], 1)
        self.assertEqual(events[0]["replies"][0]["addressee"], "豆包")
        with m.db:
            m._record_call(mid, 1, "A", decisions["A"])
            m.db.execute(
                "INSERT INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                (mid, 1, json.dumps(nxt), json.dumps(events)),
            )
            m.db.execute("UPDATE matches SET latest=1 WHERE id=?", (mid,))
        calls = m.calls(mid)
        self.assertEqual(
            [(r["seat"], r.get("purpose")) for r in calls],
            [("A", None), ("A", "reaction"), ("B", "reaction")],
        )
        self.assertEqual(sum(r["input_tokens"] for r in calls), 369)
        frame = m.frame(mid, 1)
        self.assertEqual(len(frame["chat"]), 2)
        self.assertEqual(m.frame(mid, 0)["chat"], [])
        self.assertEqual(self.chat.call_count, 3)
        for text in ("不应预演", "私下换线", "不敢信", "好骗"):
            self.assertNotIn(text, str([frame, room.view(nxt, "C")]))
        self.assertNotIn("好骗", str(memory.project(nxt, "B", LINEUP["B"])))
        self.assertFalse(social.remember(nxt, "B", {**LINEUP, "B": "other|model"}))
        self.assertNotIn("_books", st)

    def test_same_attacker_does_not_inherit_an_earlier_win_or_other_players_victims(
        self,
    ):
        # Match 11, the 38th move was made by a different piece.
        history = [
            [38, "C", 66, 60, "D", "攻克"],
            [54, "C", 79, 120, "", "行军"],
            [58, "C", 120, 30, "B", "攻克"],
            [59, "D", 19, 20, "", "行军"],
            [62, "C", 30, 31, "D", "攻克"],
            [66, "C", 31, 33, "D", "攻克"],
        ]
        self.assertEqual(social.streak(history[:-1]), ["B", "D"])
        self.assertEqual(social.streak(history), ["B", "D", "D"])
        self.assertEqual(social.streak([*history, [70, "C", 33, 35, "B", "失利"]]), [])

    def test_revenge_on_a_moving_defender_keeps_both_viewpoints_straight(self):
        st = scenario({0: "A旅长", 34: "B排长"})
        st["_journal"] = [[1, "A", 2, 31, "B", "失利"], [2, "B", 31, 34, "", "行军"]]
        st["turn"] = 2
        st, _ = g.step(st, {"A": [0, 34]})
        for s, fact in (("A", "你赢了"), ("B", "你输了")):
            data, _, _ = social.context(st, s, LINEUP, [], g.NAMES)
            self.assertIn("这颗被反吃", data["旧账"])
            self.assertIn(fact, data["你这一步的实际结果，以此为准"])
        self.assertIsNone(social.previous_capture(st["_journal"], "B", 34, "A"))

    def test_expired_impression_and_uninvolved_seat_do_not_direct_the_reply(self):
        st = scenario({34: "B排长"})
        st["_books"] = {
            "A": {
                "owner": LINEUP["A"],
                "social": {
                    "people": {
                        "B": {"model": LINEUP["B"], "note": "老爱换子", "turn": 3}
                    }
                },
            }
        }
        st["turn"] = 30
        st, _ = g.step(st, {"A": [0, 34]})
        self.chat.side_effect = [
            reply(speech="这回可算赢了", to="D"),
            reply(expression="sweat"),
        ]
        scene, _ = social.perform(st, LINEUP)
        self.assertNotIn("to", scene["lines"][0])
        self.assertNotIn(
            "老爱换子", self.chat.call_args_list[0].kwargs["messages"][1]["content"]
        )

    def test_failed_interception_and_a_gate_are_not_a_missed_flag(self):
        st = scenario({20: "B师长", 15: "A营长"})
        st, _ = g.step(st, {"A": [15, 20]})
        st, _ = g.step(st, {"B": [20, 21]})
        self.assertEqual(st["log"][0]["hq"], "gate")
        self.chat.side_effect = [
            reply(expression="smug"),
            connections.PlatformError("stream_error", "no available model"),
            reply(expression="sweat"),
        ]
        with patch("time.sleep") as pause:
            scene, costs = social.perform(st, LINEUP)
        pause.assert_called_once_with(1)
        self.assertEqual([s for s, _ in costs], ["B", "A", "A"])
        data = self.chat.call_args_list[0].kwargs["messages"][1]["content"]
        self.assertIn("没拦住", data)
        self.assertIn("不知道这处是真是假", data)
        self.assertEqual(scene["lines"][-1]["expression"], "sweat")
        st["_journal"].insert(0, [0, "B", 21, 26, "A", "失利"])
        self.assertNotEqual(g.hq_alarm(st, 21), "gate")

    def test_expired_reaction_costs_nothing_and_cannot_outlive_caller(self):
        st = scenario({51: "A连长"})
        nxt, _ = g.step(st, {"A": [51, 56]})
        token = connections.request_deadline.set(0)
        try:
            self.assertEqual(social.perform(nxt, LINEUP)[1], [])
            self.assertEqual(connections.request_deadline.get(), 0)
        finally:
            connections.request_deadline.reset(token)
        self.chat.assert_not_called()

    def test_own_words_do_not_prime_the_next_topic(self):
        self.assertTrue(social.stale("别拆成自家门框。", ["门槛是空的？白激动了。"]))
        self.assertTrue(social.stale("这回是真扯平了", ["刚才还跟它扯平了"]))
        self.assertFalse(social.stale("你还真敢吃啊？", ["刚才还跟它扯平了"]))
        st = scenario({20: "B排长", 22: "A旅长"})
        st["active"] = "B"
        st, _ = g.step(st, {"B": [20, 21]})
        memory.settle(st, "B", None, {"quip": "差点就吃了", "to": "A"})
        st["active"] = "A"
        st, _ = g.step(st, {"A": [22, 21]})
        data, _, _ = social.context(st, "A", LINEUP, [], g.NAMES)
        self.assertIn("亲手", data["你刚经历"])
        self.assertIn("差点就吃了", str(data))
        theirs, _, _ = social.context(st, "B", LINEUP, [], g.NAMES)
        self.assertNotIn("差点就吃了", str(theirs))

    def test_gate_rescue_hears_the_ally_and_not_a_premade_line(self):
        st = scenario({20: "B排长", 22: "C旅长"})
        st["active"] = "B"
        st, _ = g.step(st, {"B": [20, 21]})
        self.assertEqual(st["log"][0]["hq"], "gate")
        st, _ = g.step(st, {"C": [22, 21]})
        self.assertEqual(social.rescue(st["log"]), "A")
        self.chat.side_effect = [
            reply(speech="赶上没？", to="豆包"),
            reply(expression="sweat"),
        ]
        scene, costs = social.perform(st, LINEUP)
        self.assertEqual([s for s, _ in costs], ["C", "A"])
        heard = self.chat.call_args.kwargs["messages"][1]["content"]
        self.assertIn("赶上没", heard)
        self.assertIn("清掉", heard)
        self.assertNotIn("旅长", heard)
        self.assertEqual(scene["lines"][1]["expression"], "sweat")

    def test_unavailable_channel_retry_is_bounded_and_does_not_echo_error_text(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            m = JunqiManager()
        self.addCleanup(m.db.close)
        m.create(0, LINEUP)
        m.status["running"] = True
        self.chat.side_effect = [
            connections.PlatformError("stream_error", "no available model SECRET"),
            reply(move=1),
        ]
        with patch("time.sleep") as pause:
            row = m.decide_turn(g.create(0), {"models": LINEUP})["A"]
        pause.assert_called_once_with(2)
        self.assertEqual(self.chat.call_count, 2)
        self.assertFalse(row["failed"])
        self.assertNotIn("SECRET", str(m.calls(m.active_id())))

    def test_no_preplay_on_quiet_move_or_stale_work(self):
        st = scenario({0: "A连长"})
        nxt, _ = g.step(st, {"A": [0, 6]})
        self.assertFalse(social.perform(nxt, LINEUP)[1])
        st = scenario({51: "A连长"})
        nxt, _ = g.step(st, {"A": [51, 56]})
        self.assertFalse(social.perform(nxt, LINEUP, lambda: False)[1])
        self.chat.assert_not_called()
        self.chat.side_effect = [reply(expression="sweat", speech=""), TimeoutError()]
        scene, costs = social.perform(nxt, LINEUP)
        self.assertEqual([s for s, _ in costs], ["A", "B"])
        self.assertTrue(costs[1][1]["failed"])
        self.assertEqual(
            scene["lines"], [{"seat": "A", "turn": 1, "expression": "sweat"}]
        )
        self.assertEqual(nxt["log"][0]["outcome"], "夺旗")

    def test_human_move_prompts_only_actual_opponent_before_replay(self):
        st = scenario({0: "A司令", 34: "B师长"})
        st["phase"] = "play"
        answers = {"A": [0, 34]}
        self.chat.return_value = reply(speech="40？39？", to="A", expression="doubt")
        performance, costs = room.reactions(
            st, answers, {"B": LINEUP["B"]}, lambda: True
        )
        self.assertEqual([s for s, _ in costs], ["B"])
        self.assertNotIn("司令", self.chat.call_args.kwargs["messages"][1]["content"])
        after = room.resolve(st, answers, performance=performance)
        self.assertEqual(room.view(after, "A")["chat"][0]["quip"], "40？39？")
        self.assertNotIn("report", after["log"][0])

    def test_human_question_picks_the_named_player_on_a_quiet_move(self):
        st = scenario({})
        st["phase"] = "play"
        task = room.pending(st, {})["A"]
        with self.assertRaises(ValueError):
            room.human(st, task, "0-6", "@A 等一下")
        with self.assertRaises(ValueError):
            room.human(st, task, "0-6", "@C 旗在左边")
        answers = {"A": room.human(st, task, "0-6", "@C 能过来吗？")}
        self.chat.return_value = reply(speech="等我一下", to="A", expression="sweat")
        performance, costs = room.reactions(
            st, answers, {s: LINEUP[s] for s in "BCD"}, lambda: True
        )
        self.assertEqual([s for s, _ in costs], ["C"])
        self.assertIn("能过来吗", self.chat.call_args.kwargs["messages"][1]["content"])
        after = room.resolve(st, answers, performance=performance)
        self.assertEqual(
            [(l["seat"], l["to"]) for l in room.view(after, "D")["chat"]],
            [("A", "C"), ("C", "A")],
        )
        self.assertEqual(after["log"][0]["replies"][0]["reply_to"], 1)

    def test_one_round_deepening_is_authorized_by_the_player(self):
        st = g.create(0)
        st["active"] = "C"
        self.chat.side_effect = [reply(move=1, ask=["深算"]), reply(move=1)]
        row = ai.decide_turn(st, {"models": LINEUP})["C"]
        self.assertFalse(row["failed"])
        self.assertEqual(row["tools"][0], "深算")
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(row["audit"]["attempts"][-1]["effort"], "medium")

    def test_no_imaginary_block_when_every_defender_is_out_of_reach(self):
        for defense in ("", "A师长"):
            st = scenario(
                {0: "", 10: "A旅长", 21: "B师长", 22: defense, 30: "", 90: ""}
            )
            p = Position(memory.project(st, "A", "local"))
            self.assertEqual(p.intruders, {21})
            self.assertEqual(analysis.no_interception(p), not defense)
            self.assertEqual(ai.critical(p), bool(defense))

    def test_endgame_skips_the_eliminated_seat_and_routes_stop_at_contact(self):
        st = scenario({0: "", 5: "A旅长", 20: "A团长", 60: "", 86: ""})
        st["players"]["C"]["alive"] = False
        st["quiet"] = 17
        p = Position(memory.project(st, "A", LINEUP["A"]))
        ids = {m[:2]: n for n, m in enumerate(p.menu().values(), 1)}
        lines = analysis.approach(p, ids)
        self.assertTrue(lines)
        for number, _, path, *_ in lines:
            cells = [i - 1 for i in path]
            self.assertEqual(number, ids[tuple(cells[:2])])
            board = p.board.copy()
            for a, b in itertools.pairwise(cells):
                self.assertIn(b, g.destinations(board, a))
                if b != cells[-1]:
                    self.assertFalse(board[b])
                board[a], board[b] = "", board[a]
        self.chat.return_value = reply(move=1)
        ai.decide_turn(st, {"models": LINEUP}, banter=False)
        first = self.chat.call_args_list[0].kwargs["messages"]
        self.assertIn("一打二", first[1]["content"])
        self.assertIn("本轮行动顺序", first[1]["content"])

    def test_last_scout_is_warned_before_and_after_the_only_exit_is_blocked(self):
        for trapped in (False, True):
            st = scenario(
                {
                    60: "",
                    86: "",
                    30: "",
                    90: "",
                    80: "" if trapped else "D师长",
                    82: "D师长" if trapped else "A工兵",
                    87: "A工兵" if trapped else "",
                }
            )
            st["players"]["C"]["alive"] = False
            p = Position(memory.project(st, "A", "local"))
            m = p.menu()
            path = (87, 86) if trapped else (82, 87)
            choice = next(n for n, move in m.items() if move[:2] == path)
            r = tools.risk_check(p, m, choice)
            if trapped:
                self.assertIn("先不动", str(r))
                self.assertIn("其他棋子", r["复核"])
            else:
                self.assertIn("原路退出", str(r))
                self.assertIn("进营避险", str(r))
                self.assertFalse(analysis.scout_trap(p, 82, 76))

    def test_contested_rail_requires_an_actual_second_piece(self):
        for backup in ("A团长", "A工兵", ""):
            st = scenario({5: backup, 34: "B连长"})
            p = Position(memory.project(st, "A", "local"))
            ids = {m[:2]: n for n, m in enumerate(p.menu().values(), 1)}
            routes = analysis.supported_push(p, ids)
            if backup == "A团长":
                self.assertTrue(routes)
                for n, _, a, b, attacks, risk, cover in routes:
                    self.assertEqual(ids[a - 1, b - 1], n)
                    self.assertEqual(cover, [6])
                    self.assertIn(31, risk)
                    self.assertIn(31, attacks)
            else:
                self.assertEqual(routes, [])

    def test_no_spurious_engineer_capture_and_personal_path(self):
        st = scenario({0: "A工兵", 15: "A工兵", 34: "B连长"})
        st.update(
            turn=4,
            _journal=[
                [1, "A", 6, 0, "", "行军"],
                [2, "B", 31, 30, "", "行军"],
                [3, "C", 61, 60, "", "行军"],
                [4, "D", 91, 90, "", "行军"],
            ],
        )
        p = Position(memory.project(st, "A", LINEUP["A"]))
        self.assertIn((0, 6), p.loops)
        self.assertIn("必损工兵", tools.preview(p, 0, 34)["确定"])
        key = next(k for k, m in p.menu().items() if m[:2] == (0, 34))
        self.assertIn("不能占格", tools.risk_check(p, p.menu(), key)["确定代价"])
