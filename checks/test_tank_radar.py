"""Public frames and chosen orders, reconstructed without a live match database."""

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
        self.assertIn("0–26,211–256,355–359", scan.motion_risk())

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
