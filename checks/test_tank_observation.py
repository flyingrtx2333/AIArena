"""Public frames and chosen orders, reconstructed without a live match database."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_tank_duel import replay
from games.tank import ai, prompts, ricochet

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


def tool_reply(raw):
    call = {
        "id": "t1",
        "type": "function",
        "function": {"name": "submit_turn", "arguments": raw},
    }
    return {
        "choices": [{"message": {"tool_calls": [call]}, "finish_reason": "tool_calls"}]
    }


class ObservationTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.object(connections, "game_options", return_value={}))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))

    def test_airborne_shells_do_not_change_the_budget(self):
        st = before(2)
        self.assertTrue(st["shells"])
        raw = '{"move":-1,"aim":0,"fire":false}'
        for seat, model in (("A", "demo|glm"), ("B", "demo|kimi")):
            for mode, saved, expected in (("on", 512, 512), ("off", 4096, 4096), ("on", 4096, 4096)):
                opts = dict(mode=mode, budget=saved, effort="low")
                with patch.object(connections, "settings", return_value=opts), patch.object(
                    connections, "chat", return_value=(raw, {})
                ) as chat:
                    ai._decide_seat(st, seat, model)
                chat.assert_called_once()
                self.assertEqual(chat.call_args.args[4], expected)
                self.assertEqual(chat.call_args.args[5], dict(opts, budget=expected))

    def test_nemotron_keeps_model_center_reasoning_mode(self):
        model = "nvidia/nemotron-3.5-super-vl:free"
        answer = tool_reply('{"move":29,"aim":29,"fire":true}')
        with (
            patch.object(connections, "call", return_value=answer) as send,
        ):
            for mode, effort, expected in (
                ("on", "low", {"effort": "low"}),
                ("on", "high", {"effort": "high"}),
                ("off", "low", {"effort": "none"}),
            ):
                opts = {"mode": mode, "effort": effort, "budget": 4096}
                with patch.object(connections, "settings", return_value=opts):
                    ai._decide_seat(before(1), "A", "openrouter|" + model)
                    self.assertEqual(send.call_args.args[2]["reasoning"], expected)
                    self.assertEqual(opts["mode"], mode)
            connections.chat("openrouter", "", model, "test", 1024)
            self.assertEqual(send.call_args.args[2]["reasoning"], {"effort": "low"})

    def test_static_prefix_and_dynamic_speed(self):
        first, later = (prompts.build_prompts(before(t), "A") for t in (1, 12))
        self.assertEqual(first[0], later[0])
        self.assertEqual(
            first[1].split("【ASCII 地图】")[0], later[1].split("【ASCII 地图】")[0]
        )
        self.assertIn("新弹速度2.6", first[1])
        self.assertIn("新弹速度3", later[1])

    def test_recorded_impacts_remain_unchanged(self):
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
                orders = {s: {"fire": False} for s in st["seats"]}
                orders[seat] = dict(move=move, aim=aim, fire=True)
                _, events = ricochet.step(st, orders)
                hit = next(e for e in events if e["seat"] == seat)
                self.assertEqual((hit["shell_id"], hit["tick"]), (shot, tick))
                self.assertEqual(hit["owner"] == seat, kind == "自伤")

    def test_ascii_walls_are_edges_not_solid_cells(self):
        for seed in range(30):
            st = ricochet.create(seed, list("ABCD"), 80)
            st["walls"] = [[u, v, x, y] for x, y, u, v in st["walls"]]
            text = prompts._ascii_map(st)
            self.assertTrue(text.isascii())
            header, *grid = text.splitlines()
            self.assertEqual(len(grid), 17)
            for x in range(13):
                self.assertTrue(header[4 + 5*x:].startswith(str(x)))
            actual = set()
            for j, row in enumerate(grid):
                if not j % 2:
                    self.assertEqual(int(row[:4]), j // 2)
                for x in range(13):
                    i = 4 + 5*x
                    if j % 2 and row[i] == "|":
                        actual.add((x, j // 2, x, j // 2 + 1))
                    if not j % 2 and row[i+1:i+5] == "----":
                        actual.add((x, j // 2, x + 1, j // 2))
            expected = set()
            for a, b, c, d in st["walls"]:
                for x in range(min(a, c), max(a, c)):
                    expected.add((x, b, x+1, b))
                for y in range(min(b, d), max(b, d)):
                    expected.add((a, y, a, y+1))
            self.assertEqual(actual, expected)

    def test_shared_cell_keeps_all_letters_without_hiding_wall(self):
        st = ricochet.create(1, list("ABCD"), 80)
        for i, tank in enumerate(st["tanks"].values()):
            tank.update(x=.25 + .5 * (i % 2), y=.25 + .5 * (i // 2))
        self.assertIn("|ABCD", prompts._ascii_map(st))
        st["tanks"]["C"]["alive"] = False
        self.assertIn("|ABD ", prompts._ascii_map(st))
        self.assertNotIn("C", prompts._ascii_map(st))

    def test_map_marks_eight_current_shell_directions_and_keeps_exact_velocities(self):
        st = ricochet.create(1, list("AB"), 80)
        velocities = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]
        st["shells"] = [
            dict(id=i + 8, owner="B", x=i + .5, y=2.5, vx=vx, vy=vy, bounces=i)
            for i, (vx, vy) in enumerate(velocities)
        ]
        chart = prompts._ascii_map(st)
        self.assertTrue(chart.isascii())
        row = chart.splitlines()[6]
        self.assertEqual([row[5 + 5*i:9 + 5*i].strip() for i in range(8)],
                         ["8>", "9v>", "10v", "11v<", "12<", "13^<", "14^", "15^>"])
        for seat in st["seats"]:
            text = prompts.build_prompts(st, seat)[1]
            self.assertIn(chart, text)
            self.assertIn("B#15 7.500,2.500 1.000,-1.000 7", text)
            self.assertNotIn("方位", text)

    def test_flight_direction_is_independent_of_observer_and_current_launch_speed(self):
        st = ricochet.create(21, list("AB"), 80)
        self.assertEqual(prompts._shells(st, "A"), "无在途弹")
        st["turn"] = 14
        st["tanks"]["B"].update(x=9.013, y=5.676)
        st["shells"] = [
            dict(id=1, owner="A", x=6.048, y=4.021, vx=2.274, vy=1.261, bounces=0),
            dict(id=2, owner="B", x=9.013, y=5.676, vx=-2.6, vy=0, bounces=1),
        ]
        saved = deepcopy(st)
        a, b = (prompts._shells(st, seat) for seat in "AB")
        self.assertIn("己弹在我右下方", a)
        self.assertIn("敌弹在我左上方，距我3.40格", b)
        for text in (a, b):
            self.assertIn("向右下29°飞行，速度2.60格/回合", text)
        self.assertIn("己弹与我同点，距我0.00格，向左180°", b)
        self.assertEqual(st, saved)

    def test_map_spills_crowded_shells_without_moving_tanks_or_walls(self):
        st = ricochet.create(1, list("AB"), 80)
        st["tanks"]["A"].update(x=.5, y=1.5)
        empty = prompts._ascii_map(st).splitlines()
        st["shells"] = [dict(id=1, x=.2, y=1.6, vx=1, vy=1)]
        self.assertIn("|A1v>", prompts._ascii_map(st))
        st["shells"].append(dict(id=123, x=.6, y=1.9, vx=-1, vy=-1))
        chart = prompts._ascii_map(st).splitlines()
        self.assertEqual(chart[-1], "* (0,1) 1v> 123^<")
        self.assertIn("| A* ", chart[4])
        self.assertEqual(chart[4][9:], empty[4][9:])
        self.assertEqual(chart[:4] + chart[5:-1], empty[:4] + empty[5:])

    def test_match_38_first_valid_order_is_executed_without_tactical_feedback(self):
        st = ricochet.create(658529, list("ABCD"), 80)
        history = []
        for orders in (
            [(0, 0), (180, 180), (180, 180), (180, None)],
            [(270, 0), (None, 270), (90, 90), (None, None)],
            [(0, 14), (180, 270), (0, 90), (None, None)],
        ):
            st, _ = ricochet.step(st, {
                seat: dict(move=m, aim=a, fire=a is not None) for seat, (m, a) in zip("ABCD", orders)
            })
            history.append(prompts.turn_report(st))
        view = dict(st, recent_report="\n".join(history))
        before_call = deepcopy(view)
        order = dict(move=112, aim=112, fire=True)
        for key in ("demo|test", "openai|gpt-6-luna"):
            with patch.object(connections, "chat", return_value=(json.dumps(order), {})) as chat:
                result = ai._decide_seat(view, "C", key)
            chat.assert_called_once()
            messages = chat.call_args.kwargs["messages"]
            self.assertEqual(len(messages), 2)
            prompt = messages[1]["content"]
            for fact in ("ASCII 地图", "我(C) 10.500,2.350", "B#5 ", *history):
                self.assertIn(fact, prompt)
            for term in ("危险", "安全", "反弹回自己", "预警", "复核", "最近(", "墙段", "移动角 ", "方位"):
                self.assertNotIn(term, prompt)
            self.assertEqual(result["action"], prompts.direct_action(order))
            self.assertEqual(before_call, view)
        _, events = ricochet.step(st, {"A": dict(move=0, aim=13), "B": dict(move=280, aim=292),
                                      "C": result["action"], "D": dict(fire=False)})
        self.assertEqual([(e["seat"], e["owner"], e["tick"]) for e in events], [("C", "C", 26)])

    def test_both_protocols_get_identical_frame_after_truncation(self):
        st = before(12)
        text = prompts.build_prompts(st, "A")[1]
        for model in ("demo|test", "openai|gpt-6-luna"):
            with patch.object(connections, "chat", side_effect=[
                ("", {"_finish": "length"}), ('{"move":90,"aim":0,"fire":false}', {})
            ]) as chat:
                result = ai._decide_seat(st, "A", model, interrupted=True)
            self.assertFalse(result["failed"])
            self.assertEqual(chat.call_count, 2)
            for call in chat.call_args_list:
                self.assertTrue(call.kwargs["messages"][1]["content"].startswith(text))
