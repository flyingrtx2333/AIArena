"""Regression cases for ricochet steering, friendly fire, and model choices."""

import json
import math
import unittest
from copy import deepcopy
from unittest.mock import patch

from games.tank import ai, prompts, ricochet
from games.tank.bots import solver


def play(state, action):
    actions = {seat: {"fire": False} for seat in state["seats"]}
    actions["A"] = action
    return ricochet.step(state, actions)


class TankTacticsTests(unittest.TestCase):
    def test_public_map_keeps_gaps_and_reports_current_sight_lines_only(self):
        walls = [[4, 2, 3, 2], [1, 2, 0, 2], [2, 5, 2, 3]]
        for start, end, screened in (
            ((1.5, 1), (1.5, 3), False),  # between the two horizontal walls
            ((3.5, 1), (3.5, 3), True),
            ((1, 4), (3, 4), True),
            ((1, 1), (3, 3), False),
            ((1, 3), (3, 3), True),  # endpoint
            ((2, 2), (2, 6), True),  # collinear
            ((2, 1), (2, 2), False),
        ):
            a, b = (dict(x=x, y=y) for x, y in (start, end))
            self.assertEqual(prompts._screened(a, b, walls), screened)
            self.assertEqual(prompts._screened(b, a, walls), screened)

    def test_sight_and_new_shell_range_are_independent(self):
        st = ricochet.create(4, list("AB"), 80)
        st["walls"] = st["walls"][:4]
        st["tanks"]["B"].update(x=5.3, y=1.5)
        self.assertIn("车心连线无墙，本回合新弹够不到", prompts.build_prompts(st, "A")[1])
        st["walls"].append([3, 1, 3, 2])
        self.assertIn("车心连线有墙，本回合新弹够不到", prompts.build_prompts(st, "A")[1])
        st["turn"] = 10  # Faster new shells from turn 11, same wall.
        self.assertIn("车心连线有墙\n", prompts.build_prompts(st, "A")[1])

    def test_public_snapshot_includes_all_shells_without_mutating_state(self):
        st = ricochet.create(442194, list("ABCD"), 80)
        st["tanks"]["D"]["alive"] = False
        st["tanks"]["C"]["plan"] = "秘密行动"
        st["shells"] = [
            dict(id=8, owner="D", x=7.5, y=1.5, vx=2.6, vy=0, bounces=0),
            dict(id=9, owner="A", x=2.5, y=1.5, vx=-2.6, vy=0, bounces=1),
        ]
        before = deepcopy(st)
        _, prompt = prompts.build_prompts(st, "A")
        self.assertEqual(st, before)
        self.assertEqual(prompt.count("敌("), 2)
        self.assertEqual(prompt.count("车心连线"), 2)
        self.assertNotIn("秘密行动", prompt)
        self.assertIn("D#8 7.500,1.500 2.600,0.000 0", prompt)
        self.assertIn("A#9 2.500,1.500 -2.600,0.000 1", prompt)
        self.assertNotIn("敌(D)", prompt)

    def test_avoid_a_move_that_survives_this_turn_but_has_no_exit(self):
        st = ricochet.create(735939, list("AB"), 80)
        st["walls"] = st["walls"][:4]
        st["tanks"]["B"]["y"] = 1.5
        self.assertEqual(solver.turn_options(st)["A"].moves[0].angle, 0)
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
        self.assertTrue(all(m.hit for m in solver.turn_options(trapped)["A"].moves))
        choices = solver.turn_options(st)["A"]
        self.assertNotIn(0, [m.angle for m in choices.moves])
        escaped, _ = play(st, choices.choose())
        self.assertTrue(any(m.hit is None for m in solver.turn_options(escaped)["A"].moves))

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
        old = {"fire": True, "aim": 0, "move": 90}
        _, events = play(st, old)
        self.assertEqual(events[0]["shell_id"], 3)
        options = solver.turn_options(st)["A"]
        self.assertNotIn(90, [m.angle for m in options.moves])
        self.assertTrue(play(st, options.choose())[0]["tanks"]["A"]["alive"])

    def test_same_shot_can_be_safe_or_fatal_depending_on_movement(self):
        st = ricochet.create(563546, list("ABCD"), 80)
        options = solver.turn_options(st)["A"]
        danger = {"fire": True, "aim": 153, "move": 68}
        safe = {"fire": True, "aim": 153, "move": 22}
        self.assertFalse(play(st, danger)[0]["tanks"]["A"]["alive"])
        shot = next(s for s in options.shots if s.angle == 153)
        self.assertIn(danger["move"], shot.forbidden)
        self.assertNotIn(safe["move"], shot.forbidden)
        self.assertTrue(play(st, safe)[0]["tanks"]["A"]["alive"])
        for key, (move, shot) in options.menu.items():
            with self.subTest(key=key):
                action = solver._command(move, shot)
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
        action = solver.turn_options(st)["A"].choose()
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

    def test_model_can_choose_any_move_and_hold_fire(self):
        st = ricochet.create(0, list("ABCD"), 80)
        choices = solver.turn_options(st)["A"]
        self.assertTrue(choices.shots)
        self.assertNotIn(37, [m.angle for m, _ in choices.menu.values()])
        self.assertFalse(ai._is_structured_reply("20|侧移|-"))
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                return_value=('{"move":37,"aim":271,"fire":false}', {"prompt_tokens": 420}),
            ) as chat,
        ):
            result = ai._decide_seat(st, "A", "demo|test")
        self.assertEqual(chat.call_count, 1)
        self.assertEqual(result["failed"], "")
        self.assertEqual(result["input_tokens"], 420)
        self.assertEqual(result["action"]["move"], 37)
        self.assertEqual(result["action"]["aim"], 271)
        self.assertFalse(result["action"]["fire"])
        self.assertIn("停火", result["thought"])
        self.assertNotIn("开火", result["thought"])
        self.assertFalse(json.loads(result["response"])["adjusted"])

    def test_match_25_can_fire_from_rest_even_when_local_planner_would_hold_fire(self):
        st = ricochet.create(442194, list("AB"), 80)
        st, _ = ricochet.step(st, {
            "A": dict(move=45, aim=29, fire=True),
            "B": dict(move=202, aim=209, fire=True),
        })
        for options in solver.turn_options(st).values():
            self.assertTrue(options.menu)
            self.assertTrue(all(shot is None for _, shot in options.menu.values()))
        orders = {"blue": dict(move=-1, aim=117, fire=True), "red": dict(move=17, aim=359, fire=False)}
        with (
            patch.object(solver, "turn_options", side_effect=AssertionError),
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", side_effect=lambda *a, **k: (json.dumps(orders[a[2]]), {})),
        ):
            results = ai.decide_turn(st, {"models": {"A": "demo|blue", "B": "demo|red"}})
        actions = {s: result["action"] for s, result in results.items()}
        self.assertEqual(actions["B"]["move"], 17)
        after, _ = ricochet.step(st, actions)
        self.assertEqual(after["serial"], 3)
        a, b = after["tanks"].values()
        self.assertEqual((a["angle"], a["fired"], a["vx"], a["vy"]), (117, True, 0, 0))
        self.assertEqual((b["angle"], b["fired"]), (359, False))

    def test_invalid_command_is_returned_to_the_same_model_once(self):
        st = ricochet.create(563546, list("ABCD"), 80)
        attempts = []
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "chat",
                side_effect=[
                    ("1|153|45|反弹|-", {"prompt_tokens": 300}),
                    ('{"move":22,"aim":153,"fire":true}', {"prompt_tokens": 310}),
                ],
            ) as chat,
            patch.object(solver.Options, "choose", side_effect=AssertionError),
        ):
            result = ai._decide_seat(
                st,
                "A",
                "demo|test",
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
        self.assertEqual(result["action"]["move"], 22)
        self.assertEqual(result["action"]["aim"], 153)
        self.assertTrue(play(st, result["action"])[0]["tanks"]["A"]["alive"])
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
        pts = solver.simulate_shells(st)[1]["pts"]
        for i in range(2):
            st, _ = play(st, {"fire": False})
            for tick, _, shells in st["motion"]:
                x, y, _ = pts[i * 80 + tick]
                self.assertEqual(shells[0][2:], [round(x, 3), round(y, 3)])
        self.assertGreater(pts[-1][2], 1)
