"""Regression cases for ricochet steering, friendly fire, and model choices."""

import json
import math
import unittest
from copy import deepcopy
from unittest.mock import patch

from games.tank import ai, ricochet, tactics


def play(state, action):
    actions = {seat: {"fire": False} for seat in state["seats"]}
    actions["A"] = action
    return ricochet.step(state, actions)


class TankTacticsTests(unittest.TestCase):
    def test_avoid_a_move_that_survives_this_turn_but_has_no_exit(self):
        st = ricochet.create(735939, list("AB"), 80)
        st["walls"] = st["walls"][:4]
        st["tanks"]["B"]["y"] = 1.5
        self.assertEqual(tactics.options(st, "A").moves[0].angle, 0)
        st["shells"] = [
            {
                "id": 0,
                "owner": "B",
                "x": 4.75,
                "y": 1.5,
                "vx": -2,
                "vy": 0,
                "bounces": 0,
            }
        ]
        trapped, events = play(st, {"move": 0, "fire": False})
        self.assertFalse(events)
        self.assertTrue(all(m.hit for m in tactics.options(trapped, "A").moves))
        choices = tactics.options(st, "A")
        self.assertNotIn(0, [m.angle for m in choices.moves])
        escaped, _ = play(st, choices.choose())
        self.assertTrue(any(m.hit is None for m in tactics.options(escaped, "A").moves))

    def test_crossing_a_returning_shell(self):
        # Match 17: A drove down across its own turn-2 shell on turn 9.
        st = ricochet.create(735939, list("AB"), 80)
        st.update(turn=8, serial=16)
        st["tanks"]["A"].update(x=1.5, y=1.85208, vx=0, vy=-0.85)
        st["shells"] = [
            {
                "id": 3,
                "owner": "A",
                "x": 2.37,
                "y": 2.35,
                "vx": -2,
                "vy": 0,
                "bounces": 1,
            },
        ]
        old = ricochet.parse_reply("1|0|90|下移避弹寻机|-")
        _, events = play(st, old)
        self.assertEqual(events[0]["shell_id"], 3)
        options = tactics.options(st, "A")
        self.assertNotIn(90, [m.angle for m in options.moves])
        self.assertIsNone(options.parse("1|0|90|下移避弹寻机|-"))
        self.assertTrue(play(st, options.choose())[0]["tanks"]["A"]["alive"])

    def test_same_shot_can_be_safe_or_fatal_depending_on_movement(self):
        st = ricochet.create(563546, list("ABCD"), 80)
        options = tactics.options(st, "A")
        danger = ricochet.command({"aim": 153, "move": 68})
        safe = ricochet.command({"aim": 153, "move": 22})
        self.assertFalse(play(st, danger)[0]["tanks"]["A"]["alive"])
        shot = next(s for s in options.shots if s.angle == 153)
        self.assertIn(danger["move"], shot.forbidden)
        self.assertNotIn(safe["move"], shot.forbidden)
        self.assertTrue(play(st, safe)[0]["tanks"]["A"]["alive"])
        for key, (move, shot) in options.pairs().items():
            with self.subTest(key=key):
                action = options.parse(f"{key}|绕开对面炮线|-")
                self.assertEqual(action["move"], move.angle)
                self.assertEqual(action["aim"], shot.angle if shot else None)
                self.assertTrue(play(st, action)[0]["tanks"]["A"]["alive"])

    def test_preserves_only_escape_even_when_it_reverses_course(self):
        st = ricochet.create(735939, list("AB"), 80)
        st["walls"] = st["walls"][:4]
        st["tanks"]["A"].update(x=3, y=4, vx=0.85, vy=0)
        # Only the left side is open. A horizontal pair brackets the tank.
        st["shells"] = [
            {"id": i, "owner": "B", "x": x, "y": y, "vx": 0, "vy": vy, "bounces": 0}
            for i, (x, y, vy) in enumerate(
                ((3, 3.2, 2), (3, 4.8, -2), (3.4, 3.2, 2), (3.4, 4.8, -2))
            )
        ]
        action = ricochet.suggest(st, "A")
        nxt, _ = play(st, action)
        self.assertTrue(nxt["tanks"]["A"]["alive"])
        self.assertLess(nxt["tanks"]["A"]["x"], 3)

    def test_no_blind_fire_or_opening_oscillation(self):
        st = ricochet.create(735939, list("AB"), 80)
        before = deepcopy(st)
        actions = ai.decide_turn(st, {"models": {"A": "local", "B": "local"}})
        self.assertEqual(st, before)
        self.assertFalse(actions["A"]["action"]["fire"])
        for _ in range(4):
            st, _ = ricochet.step(st, {s: d["action"] for s, d in actions.items()})
            actions = ai.decide_turn(st, {"models": {"A": "local", "B": "local"}})
        a, b = st["tanks"].values()
        self.assertLess(math.hypot(a["x"] - b["x"], a["y"] - b["y"]), 6)

    def test_model_can_choose_a_nondefault_move_and_hold_fire(self):
        st = ricochet.create(0, list("ABCD"), 80)
        choices = tactics.options(st, "A")
        self.assertTrue(choices.shots)
        hold = next(k for k, (_, shot) in choices.pairs().items() if not shot)
        self.assertNotEqual(hold, next(iter(choices.pairs())))
        self.assertIsNone(choices.parse("99|乱选|-"))
        self.assertIsNone(choices.parse("距离20米"))
        self.assertTrue(ai._is_structured_reply("20|侧移|-"))
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                return_value=(hold + "|开火！|-", {"prompt_tokens": 420}),
            ) as chat,
        ):
            result = ai._decide_seat(st, "A", "demo|test")
        self.assertEqual(chat.call_count, 1)
        self.assertEqual(result["failed"], "")
        self.assertEqual(result["input_tokens"], 420)
        self.assertEqual(result["action"]["move"], choices.pairs()[hold][0].angle)
        self.assertFalse(result["action"]["fire"])
        self.assertIn("停火", result["thought"])
        self.assertNotIn("开火", result["thought"])
        self.assertFalse(json.loads(result["response"])["adjusted"])

    def test_formatted_codes_are_checked_against_the_live_menu(self):
        choices = tactics.options(ricochet.create(735939, list("AB"), 80), "A")
        self.assertEqual(list(choices.pairs()), list("12345"))
        expected = choices.parse("3|哈")
        self.assertIsNotNone(expected)
        for reply in (
            "编号：３｜哈",
            "**3**|哈",
            "方案三|哈",
            "我选第3个|哈",
            "选行 3|哈",
            "3\n|哈",
            "3|\n哈",
            "```text\n3|哈\n```",
            '{"choice":3,"radio":"哈"}',
        ):
            self.assertEqual(choices.parse(reply), expected, reply)
        for reply in (
            "10°",
            "1 或 2",
            "110",
            "方案99",
            "1.5",
            "02",
            "99 10",
            "10,99",
            "6",
            "0",
            "1 3",
            "1, 2",
            "1|2",
            "1\n2",
            "1|哈\n2",
            "1|153|45|反弹|-",
            "无法判断方案编号。",
            "不清楚可选方案编号。",
            '{"move":3}',
            '{"choice":1,"choice":2}',
        ):
            self.assertIsNone(choices.parse(reply), reply)

    def test_invalid_command_is_returned_to_the_same_model_once(self):
        st = ricochet.create(563546, list("ABCD"), 80)
        choices = tactics.options(st, "A")
        attempts = []
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                side_effect=[
                    ("1|153|45|反弹|-", {"prompt_tokens": 300}),
                    ("方案二", {"prompt_tokens": 310}),
                ],
            ) as chat,
            patch.object(tactics.Options, "choose", side_effect=AssertionError),
        ):
            result = ai._decide_seat(
                st,
                "A",
                "demo|test",
                choices=choices,
                on_attempt=lambda s, r: attempts.append(r),
            )
        self.assertEqual(chat.call_count, 2)
        first, second = chat.call_args_list
        self.assertEqual(first.args[:3], second.args[:3])
        original = first.kwargs["messages"]
        retry = second.kwargs["messages"]
        self.assertEqual(len(original), 2)
        self.assertEqual(retry[:2], original)
        self.assertEqual([m["role"] for m in retry[2:]], ["assistant", "user"])
        self.assertEqual(retry[2]["content"], "1|153|45|反弹|-")
        self.assertIn("submit_turn", retry[3]["content"])
        self.assertIsNone(attempts[0]["action"])
        self.assertTrue(attempts[0]["failed"])
        self.assertEqual(sum(a["input_tokens"] for a in attempts), 610)
        self.assertEqual(result["action"], choices.parse("2"))
        self.assertFalse(json.loads(result["response"])["adjusted"])

    def test_exact_path_after_multiple_wall_bounces(self):
        st = ricochet.create(735939, list("AB"), 80)
        st["shells"] = [
            {
                "id": 1,
                "owner": "A",
                "x": 0.45,
                "y": 0.35,
                "vx": -1.6,
                "vy": -1.2,
                "bounces": 0,
            }
        ]
        pts = tactics.simulate_shells(st)[1]["pts"]
        for i in range(2):
            st, _ = play(st, {"fire": False})
            for tick, _, shells in st["motion"]:
                x, y, _ = pts[i * 80 + tick]
                self.assertEqual(shells[0][2:], [round(x, 3), round(y, 3)])
        self.assertGreater(pts[-1][2], 1)
