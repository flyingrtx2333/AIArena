"""Strategy checks use only synthetic observations and the tournament sandbox."""

import unittest

from games.tank import cup_drills, cups, program, ricochet
from tests.tank.benchmark_astra import STRATEGY, Highlights, duel
from tests.tank.test_program import HAS_JS


@unittest.skipUnless(HAS_JS, "Requires the macOS tank sandbox")
class AstraTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = STRATEGY.read_text(encoding="utf-8")

    def decide(self, state, seat):
        view = program.check_sandbox()(state, seat)
        order = program.execute(self.source, view, checking=True)
        return order, view

    def test_both_seats_and_speed_limits(self):
        for seat, speed, bounces in [("A", 2, 0), ("B", 8, 99)]:
            with self.subTest(seat=seat):
                state = ricochet.create(510, "AB", 80)
                state.update(shell_speed=speed, speed_cap=speed, max_bounces=bounces)
                order, view = self.decide(state, seat)
                repeat, duplicate = self.decide(state, seat)
                self.assertEqual(order, repeat)
                self.assertEqual(view["memory"], duplicate["memory"])

    def test_finishes_exposed_stationary_target(self):
        state = ricochet.create(51, "AB", 80)
        state["walls"] = state["walls"][:4]
        state["tanks"]["B"].update(x=2.1, y=1.5)
        order, _ = self.decide(state, "A")
        after, events = ricochet.step(state, {"A": order, "B": dict(move=None, aim=0, fire=False)})
        self.assertEqual(after["winner"], "A")
        self.assertEqual(events[0]["owner"], "A")

    def test_evades_returning_shell_before_firing(self):
        state = ricochet.create(17, "AB", 80)
        state["walls"] = state["walls"][:4]
        state.update(turn=9, serial=1, shells=[
            dict(id=1, owner="A", x=3.1, y=1.5, vx=-2.6, vy=0, bounces=1)
        ])
        order, view = self.decide(state, "A")
        self.assertGreater(view["moves"][0]["oldHit"], 0)
        self.assertIsNotNone(order["move"])
        self.assertFalse(view["moves"][order["move"] + 1]["oldHit"])
        after, _ = ricochet.step(state, {"A": order, "B": dict(move=None, aim=0, fire=False)})
        self.assertTrue(after["tanks"]["A"]["alive"])

    def test_long_shot_only_under_sustained_pressure(self):
        hold = dict(move=None, aim=0, fire=False)
        for count in (4, 5):
            with self.subTest(incoming=count):
                state = ricochet.create(53, "AB", 80)
                state.update(turn=5, walls=state["walls"][:4], serial=count, shells=[
                    dict(id=i+1, owner="B", x=6.5, y=5.3+0.35*i, vx=-2.6, vy=0, bounces=0)
                    for i in range(count)
                ])
                view = program.check_sandbox()(state, "A")
                view["memory"] = {"quiet": 5}
                order = program.execute(self.source, view, checking=True)
                self.assertEqual(order["fire"], count == 5)
                if order["fire"]:
                    for turn in range(4):
                        state, _ = ricochet.step(state, {"A": order if turn == 0 else hold, "B": hold})
                        self.assertEqual(state["winner"], "A" if turn == 3 else None)

    def test_leaves_room_to_evade_the_second_wave(self):
        state = ricochet.create(53, "AB", 80)
        state["walls"][4:] = [[9, 1, 8, 1]]
        state.update(turn=18, shell_speed=2.4, speed_cap=4.4, max_bounces=12, serial=2, shells=[
            dict(id=1, owner="B", x=10.2, y=1.9, vx=-2.2, vy=0.9, bounces=7),
            dict(id=2, owner="B", x=3.2, y=1.2, vx=2.7, vy=0.9, bounces=6),
        ])
        state["tanks"]["A"].update(x=8.2, y=2.4, vx=-0.6, vy=-0.6, angle=152, fired=True)
        state["tanks"]["B"].update(x=10.4, y=4.3, vx=-0.4, vy=-0.8, angle=196, fired=True)
        order, _ = self.decide(state, "A")
        after, _ = ricochet.step(state, {"A": order, "B": dict(move=None, aim=0, fire=False)})
        self.assertTrue(after["tanks"]["A"]["alive"])
        # Count actual next-turn headings, independently of the bot's sampled routes.
        moves = program.check_sandbox()(after, "A")["moves"]
        self.assertGreaterEqual(sum(not m["oldHit"] for m in moves), 100)

    def test_dodges_a_third_bank_across_turns_and_returns_fire(self):
        state = ricochet.create(50, "AB", 80)
        state["walls"][4:] = [[3, 1, 4, 1], [9, 3, 9, 2], [5, 1, 5, 0]]
        state.update(turn=5, shell_speed=8, speed_cap=8, max_bounces=99)
        state["tanks"]["A"].update(x=3.19, y=0.77, vx=0.33, vy=0, angle=331, fired=True)
        state["tanks"]["B"].update(x=10.06, y=3.99, vx=0.21, vy=-0.82, angle=199, fired=True)
        shot = dict(move=None, aim=207, fire=True)
        hold = dict(move=None, aim=0, fire=False)
        # The previous landing survives the first turn but loses all exits.
        trap, _ = ricochet.step(state, {"A": dict(move=111, aim=11, fire=True), "B": shot})
        self.assertTrue(all(m["oldHit"] for m in program.check_sandbox()(trap, "A")["moves"]))

        memory = {}
        observer = Highlights("A")
        for i in range(3):
            view = program.check_sandbox()(state, "A")
            if i == 1:
                self.assertGreaterEqual(sum(not m["oldHit"] for m in view["moves"]), 100)
            view["memory"] = memory
            action = program.execute(self.source, view, checking=True)
            memory = view["memory"]
            actions = {"A": action, "B": shot if not i else hold}
            after, _ = ricochet.step(state, actions)
            observer.record(state, actions, after)
            self.assertTrue(after["tanks"]["A"]["alive"])
            state = after
        self.assertEqual(state["winner"], "A")
        self.assertEqual([(e["turn"], e["bounces"]) for e in observer.evades], [(7, 3)])
        self.assertEqual((observer.finish["fired"], observer.finish["bounces"]), (6, 3))
        self.assertFalse(observer.summary(True)["counter"])  # Launched before the dodge.

    def test_runs_in_cup_as_second_seat(self):
        frame = cups._pack(ricochet.create(129, "AB", 8))
        row = duel((dict(seat="B"), frame, cup_drills.PARTNERS["强攻"]), self.source)
        self.assertFalse(row["fault"])
        self.assertIn(row["turns"], range(1, 9))


class HighlightTests(unittest.TestCase):
    def test_dense_counter_requires_a_barrage_on_the_qualifying_dodge(self):
        observer = Highlights("A")
        observer.peak = 23
        observer.evades = [dict(turn=3, shells=23), dict(turn=7, shells=11)]
        observer.finish = dict(fired=9, turn=10)
        self.assertTrue(observer.summary(True)["counter"])
        self.assertFalse(observer.summary(True)["dense_counter"])
        observer.evades[-1]["shells"] = 12
        self.assertTrue(observer.summary(True)["dense_counter"])
        self.assertFalse(observer.summary(False)["dense_counter"])

    def test_dense_turn_counts_new_rounds_and_bank_dodge(self):
        state = ricochet.create(51, "AB", 80)
        state.update(walls=state["walls"][:4], shell_speed=8, speed_cap=8, max_bounces=99, serial=11)
        state["shells"] = [
            dict(id=1, owner="B", x=0.5, y=1.5, vx=-3.2, vy=0, bounces=0),
            *(dict(id=i, owner="B", x=4, y=3+i*0.21, vx=5, vy=0, bounces=0) for i in range(2, 12)),
        ]
        actions = dict(A=dict(move=90, aim=0, fire=True), B=dict(move=None, aim=180, fire=False))
        after, _ = ricochet.step(state, actions)
        observer = Highlights("A")
        observer.record(state, actions, after)
        info = observer.summary(False)
        self.assertEqual((info["dense_turns"], info["peak"]), (1, 12))
        self.assertEqual([(e["shell_id"], e["bounces"]) for e in info["evades"]], [(1, 1)])
        self.assertFalse(info["bank_loss"])

    def test_new_shot_after_dodging_counts_only_for_a_real_kill(self):
        first = dict(A=dict(move=90, aim=0, fire=False), B=dict(move=None, aim=180, fire=True))
        reply = dict(A=dict(move=None, aim=350, fire=True), B=dict(move=None, aim=0, fire=False))
        # From 6.5 the opponent's own return beats the reply to its tank.
        for x, killer in [(6.5, "B"), (7.2, "A")]:
            with self.subTest(x=x):
                state = ricochet.create(51, "AB", 80)
                state.update(walls=state["walls"][:4], shell_speed=8, speed_cap=8, max_bounces=99)
                state["tanks"]["B"].update(x=x, y=1.5)
                observer = Highlights("A")
                after, _ = ricochet.step(state, first)
                observer.record(state, first, after)
                self.assertEqual(len(observer.evades), 1)
                self.assertFalse(observer.summary(True)["counter"])
                end, hits = ricochet.step(after, reply)
                observer.record(after, reply, end)
                self.assertEqual(end["winner"], "A")
                self.assertEqual(hits[0]["owner"], killer)
                self.assertEqual(observer.summary(True)["counter"], killer == "A")
                self.assertFalse(observer.summary(False)["counter"])
                self.assertEqual(observer.peak, 2)
