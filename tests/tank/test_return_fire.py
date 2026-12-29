"""Regression positions from public frames. Only the replay knows B's orders."""

import json
import unittest
from unittest.mock import patch

from checks.test_tank_duel import replay
from games.tank import ai, prompts, radar, ricochet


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
    def decide(self, state, *answers):
        with (patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", side_effect=[
                  (json.dumps(a), {}) for a in answers]) as chat):
            result = ai._decide_seat(state, "A", "demo|blue")
        self.assertFalse(result["failed"])
        self.assertEqual(chat.call_count, len(answers))
        return result["action"], [c.kwargs for c in chat.call_args_list]

    def test_recheck_does_not_ask_for_the_same_performance(self):
        st = match34()
        first = dict(move=180, aim=207, fire=True, radio="这枪能打歪自己", expression="bashful")
        for move in (26, 180):
            order, (initial, review) = self.decide(st, first, dict(move=move, aim=207, fire=True))
            self.assertIn("radio", str(initial["tools"]))
            self.assertNotIn("radio", str(review))
            self.assertNotIn("这枪能打歪自己", str(review))
            self.assertIn("33号炮弹", review["messages"][-1]["content"])
            self.assertIn("28/80", review["messages"][-1]["content"])
            self.assertEqual(order, shot(move, 207))
            after, _ = ricochet.step(st, {"A": order, "B": shot(233, 206)})
            self.assertEqual(after["tanks"]["A"]["alive"], move == 26)

    def test_early_warning_and_last_chance_to_change_drive(self):
        st = match35()
        warning = ricochet.action_warning(st, "A", shot(90))
        for text in ("下回合自伤预警", "28号己弹", "第9步以内", "含原地", "未被拦截"):
            self.assertIn(text, warning)
        self.assertFalse(ricochet.action_warning(st, "A", shot(100)))
        order, _ = self.decide(st, *(dict(move=a, aim=24, fire=True) for a in (90, 100)))
        safe, _ = ricochet.step(st, {"A": order, "B": shot(90, 204)})
        trapped, _ = ricochet.step(st, {"A": shot(90), "B": shot(90, 204)})
        self.assertFalse(radar.observe(safe, "A").danger)
        self.assertEqual(len(radar.observe(trapped, "A").own_danger), 360)
        for state, expected in ((safe, []), (trapped, [28])):
            _, events = ricochet.step(state, {"A": shot(0), "B": shot(300, 245)})
            self.assertEqual([e["shell_id"] for e in events], expected)
        final, _ = self.decide(trapped, dict(move=270, aim=24, fire=True))
        self.assertEqual(final, shot(270))
        st["max_turns"] = 18
        self.assertFalse(ricochet.action_warning(st, "A", shot(90)))

    def test_unarmed_shell_crossing_the_next_drive_cannot_hurt_its_owner(self):
        st = ricochet.create(1, list("AB"), 80)
        st.update(walls=[], serial=1, shells=[
            dict(id=1, owner="A", x=4.6, y=1.5, vx=-2.6, vy=0, bounces=0)
        ])
        self.assertFalse(ricochet.action_warning(st, "A", shot(-1)))
        st["shells"][0]["bounces"] = 1
        self.assertIn("下回合自伤预警", ricochet.action_warning(st, "A", shot(-1)))

    def test_relative_motion_and_range_describe_facts_only(self):
        st = match34()
        text = prompts.build_prompts(st, "A")[1]
        for fact in ("上轮向90°移0.85", "相距11.78", "上轮拉近", "车心连线有墙", "本回合新弹够不到"):
            self.assertIn(fact, text)
        st["tanks"]["B"].update(x=2, y=2)
        self.assertNotIn("本回合新弹够不到", prompts.build_prompts(st, "A")[1])
