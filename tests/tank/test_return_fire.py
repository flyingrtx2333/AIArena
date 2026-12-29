"""Regression positions from public frames. Only the replay knows B's orders."""

import json
import unittest
from unittest.mock import patch

from checks.test_tank_duel import replay
from games.tank import ai, prompts, ricochet


def match34():
    return replay([
        (None, None, 209, 209), (None, 29, 270, None), (None, 24, 20, 204),
        (100, None, None, 204), (0, 19, 90, 199), (None, 199, None, 206),
        (270, 26, None, 206), (None, 30, 200, 210), (None, 31, 20, None),
        (None, 30, 315, 210), (0, 26, 180, 206), (270, 31, 0, 211),
        (180, 29, 0, 209), (None, 25, 100, 205), (100, 205, 80, 210),
        (180, 29, 270, 209), (270, 23, 120, 203), (None, 31, 313, 211), (90, 27, 45, 207),
    ], seed=706629, legacy=False)


def match35():
    return replay([
        (270, 29, 270, 209), (90, 29, 209, 209), (0, 20, 270, 204),
        (225, 21, None, 201), (90, 327, 270, 204), (0, 7, 103, 193),
        (90, 21, None, 201), (180, 90, 0, 194), (180, 12, 180, 192),
        (0, 12, 90, 192), (42, None, None, 199), (0, 16, None, 196),
        (180, 17, 0, 197), (120, 14, 270, 194), (300, 358, 183, 183),
        (175, 9, 90, 189), (270, 13, 90, 193),
    ], seed=515316, legacy=False)


def shot(move, aim=24):
    return prompts.direct_action(dict(move=move, aim=aim, fire=True))


class ReturnFireTests(unittest.TestCase):
    def test_returning_shell_does_not_trigger_another_call_or_drop_radio(self):
        st = match34()
        first = dict(move=180, aim=207, fire=True, radio="这枪能打歪自己", expression="bashful")
        with (patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", return_value=(json.dumps(first), {})) as chat):
            result = ai._decide_seat(st, "A", "demo|blue")
        chat.assert_called_once()
        self.assertEqual(result["action"], prompts.direct_action(first))
        _, events = ricochet.step(st, {"A": result["action"], "B": shot(233, 206)})
        self.assertEqual((events[0]["shell_id"], events[0]["tick"]), (33, 28))

    def test_armed_shell_persists_between_turns(self):
        for move, expected in ((90, [28]), (100, [])):
            st, _ = ricochet.step(match35(), {"A": shot(move), "B": shot(90, 204)})
            _, events = ricochet.step(st, {"A": shot(0), "B": shot(300, 245)})
            self.assertEqual([e["shell_id"] for e in events], expected)

    def test_unarmed_shell_cannot_hurt_its_owner(self):
        st = ricochet.create(1, list("AB"), 80)
        for bounces in (0, 1):
            st.update(walls=[], serial=1, shells=[
                dict(id=1, owner="A", x=2.6, y=1.5, vx=-2.6, vy=0, bounces=bounces)
            ])
            _, events = ricochet.step(st, {"A": {"fire": False}, "B": {"fire": False}})
            self.assertEqual(len(events), bounces)

    def test_relative_motion_and_range_describe_facts_only(self):
        st = match34()
        text = prompts.build_prompts(st, "A")[1]
        for fact in ("上轮向90°移0.85", "相距11.78", "上轮拉近", "车心连线有墙", "本回合新弹够不到"):
            self.assertIn(fact, text)
        self.assertNotIn("方位", text)
        st["tanks"]["B"].update(x=2, y=2)
        self.assertNotIn("本回合新弹够不到", prompts.build_prompts(st, "A")[1])
