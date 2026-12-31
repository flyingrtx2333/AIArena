"""Practice counterfactuals, factual reports and the three real local opponents."""

import copy
import unittest

from games.tank import cup_drills, cup_pool, cup_practice, cup_rules, cups, program, ricochet
from tests.tank.test_program import HAS_JS


def order(move=None, aim=0, fire=False):
    return dict(move=move, aim=aim, fire=fire)


def open_map():
    state = ricochet.create(42, "AB", 80)
    state["walls"] = state["walls"][:4]
    return state


class Reports(unittest.TestCase):
    def setUp(self):
        self.state = open_map()
        self.obs = cup_drills.Observation("A", "强攻", 42)
        self.stats = {}

    def advance(self, a, b=None):
        actions = {"A": a, "B": b or order()}
        before = copy.deepcopy(self.state)
        after, _ = ricochet.step(self.state, actions)
        unchanged = copy.deepcopy(after)
        self.obs.record(self.state, actions, after)
        self.assertEqual(self.state, before)
        self.assertEqual(after, unchanged)
        cup_rules.accumulate(self.stats, after, {"A": 0, "B": 0})
        self.state = after

    def finish(self):
        s = self.state
        return self.obs.finish(s["turn"], s["winner"], "", s["events"], self.stats)

    def test_move_avoids_old_projectile_and_does_not_count_enemy_approach(self):
        self.state["tanks"]["B"].update(x=5.5, y=1.5)
        self.advance(order(), order(180, 180, True))
        self.assertEqual(self.obs.approach, 0)
        self.advance(order(90))
        self.assertEqual(self.obs.evaded, 1)
        self.assertEqual(self.obs.longest, 2)
        self.assertIn("避旧弹", self.obs.last[-1])

    def test_car_contact_and_shortened_turn_are_not_walls(self):
        self.state["tanks"]["B"].update(x=2.1, y=1.5)
        self.advance(order(0))
        self.assertEqual((self.obs.walls, self.obs.approach), (0, 1))
        self.advance(order(90, 0, True))
        report = self.finish()
        self.assertTrue(report["kill"])
        self.assertEqual(report["walls"], 0)
        self.assertEqual(report["evaded"], 0)
        self.assertIn("击毁对手", report["report"])

    def test_wall_and_longest_ceasefire(self):
        self.advance(order(180))
        self.advance(order(180))
        self.assertEqual((self.obs.walls, self.obs.longest), (1, 2))
        self.advance(order(0, 0, True))
        self.advance(order())
        self.advance(order())
        self.assertEqual((self.obs.walls, self.obs.longest, self.obs.approach), (1, 2, 1))
        self.assertEqual(len(self.obs.last), 4)

    def test_consecutive_stalls_and_wall_contacts_reset_separately(self):
        for move in (180, 180, 180, 180, 0, None, None, None, 0):
            self.advance(order(move))
        r = self.finish()
        self.assertEqual((r["longestStill"], r["longestBlocked"], r["longest"]), (3, 3, 9))
        self.assertIn("开火0次（0%）", r["report"])

    def test_old_and_new_self_hits_keep_source_turn_and_angle(self):
        cases = []
        for distance, expected in ((.65, "新弹自伤"), (1.65, "旧弹自伤")):
            self.state = open_map()
            self.obs = cup_drills.Observation("A", "强攻", 42)
            self.stats = {}
            self.state["tanks"]["A"]["x"] = distance
            self.advance(order(None, 180, True))
            if not self.state["result"]:
                self.advance(order())
            result = self.finish()
            self.assertEqual(result["selfHit"], expected)
            self.assertIn("第1回合发180°，反弹1次", result["report"])
            self.assertFalse(result["suicide"])
            cases.append(result)
        text = cup_drills.feedback(cases)
        self.assertIn("新弹自伤1，旧弹自伤1", text)
        self.assertIn("开火率67%", text)

    def test_opponent_self_hit_does_not_count_as_kill(self):
        self.state["tanks"]["B"]["x"] = 11.5
        self.advance(order(), order(None, 0, True))
        report = self.finish()
        self.assertEqual(report["outcome"], "胜")
        self.assertTrue(report["suicide"])
        self.assertFalse(report["kill"])


@unittest.skipUnless(HAS_JS, "Requires the macOS tank sandbox")
class LocalPartners(unittest.TestCase):
    def test_bank_partner_beats_idle_target_and_legacy_openings_keep_their_partner(self):
        rules = dict(shell_speed=3.2, speed_cap=5.6, max_bounces=30)
        games = cup_practice.schedule(cup_practice._openings([], rules))
        idle = "function decide(g){return {move:-1,aim:0,fire:false}}"
        with cup_pool.open_pool(1) as lanes:
            def play(state, side, style):
                return lanes[0].executor.submit(cup_practice._play, state, side, idle, cups._turn, style).result()
            style = "反弹"
            for state, side, _ in games[-2:]:
                state["partnerVersion"] = 2
                self.assertEqual(play(state, side, style)["outcome"], "被对手击毁")
            dense, side, _ = games[-1]
            del dense["partnerVersion"]
            legacy = play(dense, side, style)
            self.assertEqual((legacy["turns"], legacy["suicide"]), (3, True))

    def test_all_drills_have_reachable_opponents_and_valid_local_moves(self):
        for st, seat, style in cup_practice.schedule(cup_practice._openings([], {})):
            other = "A" if seat == "B" else "B"
            for side in (seat, other):
                view = program.check_sandbox()(st, side)
                with self.subTest(layout=st["drill"], seat=side):
                    check = """function decide(g) {
                        return {move:-1,aim:0,fire:Number.isFinite(g.pathDistance(g.me,g.enemy))};
                    }"""
                    self.assertTrue(program.execute(check, dict(view))["fire"])
                    self.assertIn("aim", program.execute(cup_drills.partner(st, style), dict(view)))

    def test_action_error_values_are_bounded_and_do_not_echo_strings(self):
        view = program.check_sandbox()(open_map(), "A")
        for value, expected in [("19.75", "19.75"), ("361", "361"), ("'secret'", "string")]:
            with self.assertRaises(program.ScriptError) as raised:
                program.execute("function decide(g){return {move:0,aim:" + value + ",fire:true}}", dict(view))
            self.assertIn("aim 必须是 0..359 的整数", raised.exception.diagnostic)
            self.assertIn(expected, raised.exception.diagnostic)
            self.assertNotIn("secret", raised.exception.diagnostic)

    def test_close_opening_makes_three_different_decisions(self):
        state = open_map()
        state["tanks"]["B"].update(x=5, y=1.5)
        view = program.check_sandbox()(state, "A")
        def choose(name):
            return program.execute(cup_drills.PARTNERS[name], dict(view), checking=True)
        rush, guard, bank = map(choose, ("强攻", "防守", "反弹"))
        self.assertLess(view["moves"][rush["move"] + 1]["dist"], 3.5)
        self.assertGreater(view["moves"][guard["move"] + 1]["dist"], 3.5)
        self.assertTrue(bank["fire"])
        self.assertGreater(view["targets"][0]["shots"][bank["aim"]]["bounces"], 0)
        state["max_bounces"] = 0
        view = program.check_sandbox()(state, "A")
        self.assertTrue(choose("反弹")["fire"])
