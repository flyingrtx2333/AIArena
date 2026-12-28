"""Public frames and chosen orders, reconstructed without a live match database."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

import connections
from checks.test_tank_duel import replay
from games.tank import ai, radar, ricochet, tactics

DUEL = [
    (29, 29, None, 209),
    (299, 29, 300, 209),
    (90, None, 0, 213),
    (119, 25, 180, 205),
    (110, None, 270, 201),
    (57, 10, None, 200),
    (5, 5, 120, 185),
    (270, 12, 90, 192),
    (225, None, 270, None),
    (135, 17, 120, 200),
    (90, 20, 0, None),
]


def before(turn):
    return replay(DUEL[: turn - 1], seed=442194, legacy=False)


def match_30_before_rebound():
    return replay(
        [
            (None, 29, 180, 209),
            (225, 34, 212, 212),
            (245, 210, 210, None),
            (161, 30, 318, 210),
            (100, 23, 120, 203),
        ],
        seed=442194,
        legacy=False,
    )


def action(move, aim):
    return tactics.direct_action({"move": move, "aim": aim, "fire": True})


def tool_reply(raw):
    call = {
        "id": "t1",
        "type": "function",
        "function": {"name": "submit_turn", "arguments": raw},
    }
    return {
        "choices": [{"message": {"tool_calls": [call]}, "finish_reason": "tool_calls"}]
    }


class TankRadarTests(unittest.TestCase):
    def test_direct_incoming_hits_before_closest_point(self):
        st = before(4)
        old = deepcopy(st)
        scan = radar.observe(st, "A")
        self.assertTrue(scan.urgent)
        self.assertIn(90, scan.danger)
        self.assertNotIn(119, scan.danger)
        _, text = tactics.build_prompts(st, "A")
        for fact in (
            "敌(B)#2",
            "原地31/80步中弹",
            "38步最近",
            "2.60,2.12",
            "危险移动角",
        ):
            self.assertIn(fact, text)
        self.assertNotIn("-2.27,-1.26", text)
        self.assertEqual(st, old)

    def test_recorded_final_hits_and_the_first_rejected_order(self):
        game26 = replay(
            [
                (29, 29, None, 209),
                (29, 29, None, 209),
                (119, 29, 270, 209),
                (270, 18, 270, 198),
                (119, 5, 90, 198),
                (45, 18, 250, 198),
            ],
            seed=442194,
            legacy=False,
        )
        game28 = replay(
            [
                (45, None, None, 209),
                (270, 28, None, 209),
                (180, 32, 270, 212),
                (0, 25, None, 205),
                (20, 30, 150, 208),
                (0, 33, 213, 213),
                (90, 38, 240, None),
                (20, 28, 135, 28),
            ],
            legacy=False,
        )
        for st, seat, move, aim, shot, tick, kind in (
            (game26, "B", 90, 190, 1, 68, "敌弹"),
            (before(12), "A", 120, 15, 3, 15, "自伤"),
            (before(12), "A", 260, 18, 7, 49, "敌弹"),
            (game28, "A", 300, 40, 1, 31, "敌弹"),
        ):
            with self.subTest(move=move):
                self.assertIn(move, radar.observe(st, seat).danger)
                old = deepcopy(st)
                warning = ricochet.action_warning(st, seat, action(move, aim))
                for fact in (kind, f"{shot}号", f"{tick}/80"):
                    self.assertIn(fact, warning)
                self.assertEqual(st, old)

    def test_match_29_small_change_still_reflects_from_same_wall(self):
        st = replay(
            [
                (180, 29, 209, 209),
                (27, 320, None, 207),
                (45, 14, 270, 207),
                (90, 60, None, 200),
                (90, 6, 180, 194),
                (90, 9, 0, 189),
            ],
            seed=442194,
            legacy=False,
        )
        self.assertIn("aim=0–2", tactics.build_prompts(st, "A")[1])
        for move, aim, tick in ((0, 2, 37), (180, 1, 73)):
            warning = ricochet.action_warning(st, "A", action(move, aim))
            self.assertIn("aim=0–2", warning)
            self.assertIn(f"{tick}/80", warning)
        # Same public position and opponent action as the archive.
        revised = action(270, 170)
        self.assertEqual(ricochet.action_warning(st, "A", revised), "")
        _, events = ricochet.step(st, {"A": revised, "B": action(120, 182)})
        self.assertFalse(events)

    def test_crossfire_reports_both_sides_of_each_boundary(self):
        scan = radar.observe(before(12), "A")
        self.assertEqual(scan.danger, set(range(27, 211)) | set(range(257, 355)))
        self.assertIn("己方旧弹 move=27–210°", scan.motion_risk())
        self.assertIn("敌弹 move=257–354°", scan.motion_risk())
        self.assertIn("0–26,211–256,355–359", scan.motion_risk())

    def test_match_30_fixed_aim_all_drives_against_engine(self):
        st = match_30_before_rebound()
        moves, hold = radar.return_moves(st, "A", 24)
        self.assertEqual(moves, set(range(36, 134)))
        self.assertFalse(hold)
        scan = radar.observe(st, "A")
        self.assertIn("敌弹 move=214–310°", scan.motion_risk())
        self.assertIn("仍可能被新弹击中", scan.motion_risk())
        # Only the test oracle sees B's order. In this frame there are no
        # interceptions or overlapping hit regions, so both sets must match.
        for move in range(-1, 360):
            _, hits = ricochet.step(st, {"A": action(move, 24), "B": action(270, 204)})
            hit = next((e for e in hits if e["seat"] == "A"), {})
            self.assertEqual(hit.get("shell_id") == 10, hold if move == -1 else move in moves, move)
            self.assertEqual(hit.get("shell_id") == 2, move in scan.enemy_danger, move)

    def test_match_30_revised_order_gets_current_angles_for_both_models(self):
        st = match_30_before_rebound()
        original = deepcopy(st)
        first = tool_reply('{"move":45,"aim":24,"fire":true}')
        changed = tool_reply('{"move":60,"aim":24,"fire":true}')
        final = tool_reply('{"move":60,"aim":24,"fire":false}')
        baseline = None
        for model in ("kimi-k3.2-flash", "glm-5.3-flash"):
            attempts = []
            with patch.object(connections, "call", side_effect=[first, changed, final]) as send:
                result = ai._decide_seat(
                    st, "A", "flyingrtx|workbuddy_4080:" + model,
                    on_attempt=lambda seat, row: attempts.append(row),
                )
            self.assertFalse(result["failed"])
            payloads = [c.args[2] for c in send.call_args_list]
            requests = [(p["messages"], p["tools"], p["max_tokens"]) for p in payloads]
            if baseline is None:
                baseline = requests
            self.assertEqual(requests, baseline)
            self.assertEqual(len(attempts), 3)
            for i, tick, upper in ((0, 35, 26), (1, 36, 28)):
                self.assertIsNone(attempts[i]["action"])
                self.assertFalse(attempts[i]["failed"])
                self.assertTrue(json.loads(attempts[i]["response"])["rejected"])
                history = payloads[i + 1]["messages"]
                self.assertEqual([m["role"] for m in history], ["system", "user", "assistant", "tool"])
                warning = history[-1]["content"]
                self.assertIn(f"{tick}/80", warning)
                self.assertIn(f"aim=8–{upper}", warning)
                self.assertIn("保持aim=24°开火，危险走位move=36–133°", warning)
            self.assertIn("最后一次复核", warning)
            self.assertNotIn("aim=8–26", warning)
            self.assertEqual(result["action"], tactics.direct_action(dict(move=60, aim=24, fire=False)))
            after, _ = ricochet.step(st, {"A": result["action"], "B": action(270, 204)})
            self.assertTrue(after["tanks"]["A"]["alive"])
            self.assertEqual(st, original)

    def test_stationary_rebound_and_expired_shot(self):
        st = match_30_before_rebound()
        warning = ricochet.action_warning(st, "A", action(-1, 9))
        self.assertIn("保持move=-1", warning)
        self.assertIn("move=0–184,345–359°、原地(move=-1)", warning)
        st["max_bounces"] = 0
        self.assertEqual(radar.return_moves(st, "A", 9), (frozenset(), False))
        self.assertFalse(ricochet.action_warning(st, "A", action(-1, 9)))

    def test_two_reviews_and_one_technical_retry_have_independent_limits(self):
        st = match_30_before_rebound()
        orders = [('{"move":%d,"aim":24,"fire":true}' % m, {}) for m in (45, 60, 61)]
        for i in range(3):
            replies = orders.copy()
            replies.insert(i, ("", {"_finish": "length"}))
            with self.subTest(cut=i), patch.object(connections, "chat", side_effect=replies) as send:
                result = ai._decide_seat(st, "A", "demo|test")
                self.assertEqual(send.call_count, 4)
                self.assertEqual(result["action"], action(61, 24))
                self.assertIn("36/80", send.call_args.kwargs["messages"][-1]["content"])
                _, hits = ricochet.step(st, {"A": result["action"], "B": action(270, 204)})
                self.assertEqual(hits[0]["owner"], "A")

    def test_revised_drive_can_switch_from_self_hit_to_enemy_or_stall(self):
        st = match_30_before_rebound()
        first = ('{"move":45,"aim":24,"fire":true}', {})
        enemy = ('{"move":215,"aim":24,"fire":false}', {})
        confirm = ('{"move":215,"aim":99,"fire":false}', {})
        blocked = ('{"move":180,"aim":24,"fire":false}', {})
        with patch.object(connections, "chat", side_effect=[blocked, first, confirm]) as send:
            result = ai._decide_seat(st, "A", "demo|test")
            self.assertIn("受阻", send.call_args_list[1].kwargs["messages"][-1]["content"])
            self.assertIn("自伤预警", send.call_args.kwargs["messages"][-1]["content"])
            self.assertEqual(result["action"]["aim"], 99)
        with patch.object(connections, "chat", side_effect=[first, enemy, confirm]) as send:
            result = ai._decide_seat(st, "A", "demo|test")
            self.assertIn("敌弹预警", send.call_args.kwargs["messages"][-1]["content"])
            self.assertEqual(result["action"]["aim"], 99)
        for replies in ([enemy, confirm], [first, blocked]):
            with patch.object(connections, "chat", side_effect=replies) as send:
                result = ai._decide_seat(st, "A", "demo|test")
                self.assertFalse(result["failed"])
                self.assertEqual(send.call_count, 2)

    def test_nemotron_keeps_model_center_reasoning_mode(self):
        model = "nvidia/nemotron-3.5-super-vl:free"
        answer = tool_reply('{"move":29,"aim":29,"fire":true}')
        with (
            patch.dict(connections._router_models, {}, clear=True),
            patch.object(connections, "call", return_value=answer) as send,
        ):
            for mode, effort, expected in (
                ("auto", "low", {"enabled": True}),
                ("auto", "high", {"enabled": True}),
                ("on", "low", {"enabled": True}),
                ("off", "low", {"effort": "none"}),
            ):
                opts = {"mode": mode, "effort": effort, "budget": 4096}
                with patch.object(connections, "settings", return_value=opts):
                    ai._decide_seat(before(1), "A", "openrouter|" + model)
                    self.assertEqual(send.call_args.args[2]["reasoning"], expected)
                    self.assertEqual(opts["mode"], mode)
            connections.chat("openrouter", "", model, "test", 1024)
            self.assertEqual(send.call_args.args[2]["reasoning"], {"enabled": True})

    def test_own_departure_and_expired_shell_do_not_cause_alarm(self):
        st = before(1)
        st.update(max_bounces=0, serial=1)
        st["shells"] = [
            {
                "owner": "A",
                "id": 1,
                "x": 1.5,
                "y": 1.5,
                "vx": -2.6,
                "vy": 0,
                "bounces": 0,
            }
        ]
        self.assertFalse(radar.observe(st, "A").urgent)
        st["shells"][0].update(owner="B", x=0.06, vx=-2.6)
        self.assertFalse(radar.observe(st, "A").urgent)

    def test_relevant_approach_only_on_second_turn(self):
        st = before(1)
        st["walls"] = []
        st["shells"] = [
            {"owner": "B", "id": 9, "x": 6, "y": 1.5, "vx": -2.6, "vy": 0, "bounces": 0}
        ]
        self.assertFalse(radar.observe(st, "A").urgent)
        self.assertIn("下回合", tactics.build_prompts(st, "A")[1])
        st["turn"] = st["max_turns"] - 1
        self.assertNotIn("下回合", tactics.build_prompts(st, "A")[1])

    def test_movement_into_solid_wall_and_effective_slide(self):
        st = before(1)
        st["tanks"]["A"].update(x=0.235, y=1.5)

        def drive(move):
            return tactics.direct_action({"move": move, "aim": 0, "fire": False})

        self.assertIn("受阻", ricochet.action_warning(st, "A", drive(180)))
        self.assertFalse(ricochet.action_warning(st, "A", drive(135)))
        self.assertFalse(ricochet.action_warning(st, "A", drive(-1)))

    def test_static_prefix_and_dynamic_speed(self):
        first, later = (tactics.build_prompts(before(t), "A") for t in (1, 12))
        self.assertEqual(first[0], later[0])
        self.assertEqual(
            first[1].split("【对局程序·")[0], later[1].split("【对局程序·")[0]
        )
        self.assertIn("新弹速度2.6", first[1])
        self.assertIn("新弹速度3", later[1])

    def setUp(self):
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))

    def test_same_seat_gets_identical_battlefield_and_review_across_models(self):
        st = before(5)
        first = tool_reply('{"move":110,"aim":21,"fire":true}')
        last = tool_reply('{"move":110,"aim":21,"fire":false}')
        baseline = None
        for model in (
            "flyingrtx|workbuddy_4080:kimi-k3.2-flash",
            "flyingrtx|workbuddy_4080:glm-5.3-flash",
            "openrouter|z-ai/glm-5.4",
            "openrouter|mistralai/mistral-5-nano",
            "openrouter|nvidia/nemotron-3.5-super-vl:free",
        ):
            with self.subTest(model=model), patch.object(
                connections, "call", side_effect=[first, last]
            ) as send:
                result = ai._decide_seat(st, "A", model)
                self.assertFalse(result["failed"])
                self.assertFalse(result["action"]["fire"])
                requests = [call.args[2] for call in send.call_args_list]
                initial, review = requests
                system, frame = initial["messages"]
                self.assertEqual(system["content"], tactics.SYSTEM_PROMPT)
                for fact in ("横墙段", "竖墙段", "车体半径", "炮弹半径", "命中距离", "在途弹"):
                    self.assertIn(fact, frame["content"])
                self.assertIn("自伤预警", review["messages"][-1]["content"])
                observed = [(r["messages"], r["tools"], r["max_tokens"]) for r in requests]
                if baseline is None:
                    baseline = observed
                self.assertEqual(observed, baseline)

    def test_resumed_turn_keeps_full_map_and_next_turn_radar_across_protocols(self):
        st = before(1)
        st["shells"] = [
            {"owner": "B", "id": 9, "x": 6, "y": 1.5, "vx": -2.6, "vy": 0, "bounces": 0}
        ]
        # Leave the shell a clear path to A, with both wall orientations visible.
        st["walls"] = [(0, 0, 12, 0), (0, 0, 0, 8)]
        expected = tactics.build_prompts(st, "A")[1]
        self.assertIn("敌(B)#9 下回合第", expected)
        connections.profiles["lan"] = {"gbnf": True}
        for model in ("flyingrtx|workbuddy_4080:glm-5.3-flash", "openai|gpt-6-luna", "lan|test"):
            with self.subTest(model=model), patch.object(
                connections, "chat", return_value=('{"move":-1,"aim":0,"fire":false}', {})
            ) as chat:
                ai._decide_seat(st, "A", model, resumed=("", "上次回复被截断。"))
                chat.assert_called_once()
                text = chat.call_args.kwargs["messages"][1]["content"]
                self.assertEqual(text.split("\n【对局程序】")[0], expected)

    def test_enemy_warning_can_be_overridden_and_no_engine_substitution(self):
        raw = '{"move":260,"aim":18,"fire":true}'
        with patch.object(connections, "chat", return_value=(raw, {})) as chat:
            result = ai._decide_seat(before(12), "A", "demo|test")
        self.assertEqual(chat.call_count, 2)
        self.assertEqual(chat.call_args_list[0].args[4], 2048)
        self.assertIn("敌弹", chat.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(result["action"], action(260, 18))

    def test_warning_then_interruption_flattens_history_in_order(self):
        raw = '{"move":110,"aim":21,"fire":true,"radio":"差点","expression":"smug"}'
        final = '{"move":110,"aim":21,"fire":false}'
        for finish in ("length", "stop"):
            for model in ("demo|test", "openai|gpt-6-luna"):
                with self.subTest(finish=finish, model=model):
                    first = (
                        tool_reply(raw)
                        if model.startswith("demo")
                        else {
                            "choices": [
                                {"message": {"content": raw}, "finish_reason": "stop"}
                            ]
                        }
                    )
                    cut = {
                        "choices": [
                            {"message": {"content": ""}, "finish_reason": finish}
                        ]
                    }
                    last = {
                        "choices": [
                            {"message": {"content": final}, "finish_reason": "stop"}
                        ]
                    }
                    with patch.object(
                        connections, "call", side_effect=[first, cut, last]
                    ) as send:
                        result = ai._decide_seat(before(5), "A", model)
                    self.assertFalse(result["failed"])
                    payload = send.call_args.args[2]
                    self.assertEqual(
                        [m["role"] for m in payload["messages"]], ["system", "user"]
                    )
                    text = payload["messages"][-1]["content"]
                    self.assertEqual(text.split("\n【对局程序】")[0], tactics.build_prompts(before(5), "A")[1])
                    self.assertLess(text.index("尚未执行"), text.index("上次回复"))
                    self.assertNotIn("radio", str(payload))
                    self.assertNotIn("expression", str(payload))

    def test_400_during_review_preserves_warning_in_plain_json(self):
        first = tool_reply('{"move":110,"aim":21,"fire":true}')
        last = {
            "choices": [
                {
                    "message": {"content": '{"move":110,"aim":21,"fire":false}'},
                    "finish_reason": "stop",
                }
            ]
        }
        with patch.object(
            connections,
            "call",
            side_effect=[
                first,
                connections.PlatformError("http", "schema", 400),
                last,
            ],
        ) as send:
            result = ai._decide_seat(before(5), "A", "demo|test")
        self.assertFalse(result["failed"])
        payload = send.call_args.args[2]
        self.assertNotIn("tools", payload)
        self.assertNotIn("tool_calls", str(payload))
        self.assertEqual([m["role"] for m in payload["messages"]], ["system", "user"])
        self.assertIn("自伤预警", payload["messages"][-1]["content"])
        self.assertIn("JSON", payload["messages"][0]["content"])
