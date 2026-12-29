"""Regression scenarios for intercepted shots, live seat order and saved orders."""

import json
import os
import unittest
from copy import deepcopy
from unittest.mock import patch

from games.tank import ai, physics, ricochet, runner
from games.tank.bots import exchange

STAY = {"fire": False}
SHOOT = {"fire": True, "move": None, "aim": 0, "plan": "直射"}


def duel(order="AB"):
    state = ricochet.create(1, list(order), 80)
    state["walls"] = state["walls"][:4]
    state["tanks"]["A"].update(x=2.75, y=4)
    state["tanks"]["B"].update(x=3.75, y=4)
    return state


def returning(x, y):
    return dict(x=x, y=y, vx=2.6, vy=0, bounces=1, id=1, owner="A")


class InterceptionTests(unittest.TestCase):
    def assert_conditional_hit(self, state, tick):
        saved = deepcopy(state)
        for enemy, target, at in [(STAY, "B", 23), (dict(fire=False, move=90), "A", tick)]:
            orders = dict.fromkeys(state["seats"], STAY)
            _, events = ricochet.step(state, dict(orders, A=SHOOT, B=enemy))
            self.assertEqual([(e["seat"], e["tick"]) for e in events], [(target, at)])
        warning = ricochet.action_warning(state, "A", SHOOT)
        self.assertEqual(state, saved)
        self.assertIn("自伤预警", warning)
        self.assertIn("未被拦截", warning)
        self.assertIn(f"第{tick}/80步", warning)
        return warning

    def test_old_shell_after_apparent_win(self):
        state = duel()
        state.update(serial=1, shells=[returning(1.27, 4)])
        self.assertIn("旧弹", self.assert_conditional_hit(state, 38))

    def test_fresh_round_rebounds_if_target_dodges(self):
        state = duel()
        state["walls"].append([4, 2, 4, 6])
        self.assertIn("(3.92,4.00)反弹", self.assert_conditional_hit(state, 65))

    def test_interception_without_early_win(self):
        state = ricochet.create(1, list("ABCD"), 80)
        state["walls"] = duel()["walls"] + [[4, 2, 4, 6]]
        state["tanks"].update(duel()["tanks"])
        self.assert_conditional_hit(state, 65)

    def test_safe_shot_does_not_trigger_review(self):
        self.assertEqual(ricochet.action_warning(duel(), "A", SHOOT), "")

    def test_model_can_revise_after_conditional_warning(self):
        state = duel()
        state["walls"].append([4, 2, 4, 6])
        replies = [(json.dumps(dict(fire=fire, aim=0, move=-1)), {}) for fire in (True, False)]
        rows = []
        with (patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", side_effect=replies) as chat):
            result = ai._decide_seat(state, "A", "demo|test",
                                     on_attempt=lambda _, row: rows.append(row))
        self.assertEqual(chat.call_count, 2)
        warning = json.loads(rows[0]["response"])["action_warning"]
        self.assertIn("第65/80步", warning)
        self.assertIn(warning, chat.call_args.kwargs["messages"][-1]["content"])
        self.assertFalse(result["action"]["fire"])


class LiveRules(unittest.TestCase):
    """Characterize existing tie breaking. Changing this needs a rules version."""

    def test_one_shell_overlapping_two_hulls(self):
        times = [physics.contact_time(1, (5, y), (5, y), (4.85, 4.001, 1), (4.8825, 4.001, 1))
                 for y in (3.765, 4.235)]
        self.assertLess(times[1], times[0])
        for order in ("AB", "BA"):
            state = duel(order)
            state["tanks"]["A"].update(x=5, y=3.765)
            state["tanks"]["B"].update(x=5, y=4.235)
            state.update(serial=1, shells=[returning(4.85, 4.001)])
            _, events = ricochet.step(state, {"A": STAY, "B": STAY})
            self.assertEqual([e["seat"] for e in events], [order[0]])
            paths = [[(5, state["tanks"][s]["y"])] * 2 for s in order]
            contact = exchange._contact([(4.85, 4.001, 1), (4.8825, 4.001, 1)],
                                        "A", *order, *paths, precise=True)
            self.assertEqual(contact, (times["AB".index(order[0])], physics.MISS))

    def test_competing_for_the_last_space(self):
        for order in ("AB", "BA"):
            state = duel(order)
            state["tanks"]["A"]["x"] = 5
            state["tanks"]["B"]["x"] = 5.475
            after, _ = ricochet.step(state, {"A": dict(STAY, move=0), "B": dict(STAY, move=180)})
            self.assertGreater(abs(after["tanks"][order[0]]["vx"]), 0)
            self.assertEqual(after["tanks"][order[1]]["vx"], 0)


class SavedOrders(unittest.TestCase):
    def test_replacement_keeps_its_own_order_and_reuses_it_on_resume(self):
        with patch.dict(os.environ, ORBIT_TANK_DB=":memory:"):
            manager = runner.create_manager()
        self.addCleanup(manager.db.close)
        original, replacement = "claude@demo|old", "claude@demo|new"
        mid = manager.create(1, {"A": original, "B": "demo|other"})
        state = manager.frame(mid, 0)["state"]
        with patch.object(manager, "available", return_value=True):
            manager.control({"action": "seat_model", "seat": "A", "model": replacement})
        config = manager.match_info(mid)["config"]
        with (patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", return_value=(
                  json.dumps({"aim": 0, "move": -1, "fire": False}), {}
              )) as chat):
            orders, _ = manager._collect_turn(mid, state, config)
            self.assertEqual(chat.call_count, 2)
            self.assertEqual(manager._collect_turn(mid, state, config)[0], orders)
            self.assertEqual(chat.call_count, 2)
        row = next(c for c in manager.calls(mid) if c["seat"] == "A")
        self.assertEqual((row["model"], row["cast_model"]), ("demo|new", replacement))
        self.assertNotIn("A", manager._pending(mid, 1, {"A": original}))
