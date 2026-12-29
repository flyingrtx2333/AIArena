"""Four-player positions in which a returning shell used to kill its shooter."""

import unittest

from games.tank import physics, ricochet
from games.tank.bots import escape, exchange, solver

# Frozen public frames reconstructed from the old actions. Do not regenerate
# the approach with today's planner: a change in an earlier row can hide a trap.
REPLAYS = {
    37010: [
        ((90, 120), (248, 270), (112, 90), (292, 270)),
        ((22, 85), (202, 268), (158, 92), (315, 263)),
        ((338, 79), (202, 284), (225, 76), (180, 273)),
        ((202, 107), (45, None), (158, None), (68, 287)),
        ((158, 118), (0, 270), (45, 82), (202, 267)),
        ((180, 97), (65, 257), (158, 83), (225, 273)),
        ((225, 93), (345, None), (130, 70), (45, 263)),
    ],
    9013: [
        ((68, 90), (270, 90), (90, 90), (270, 90)),
        ((45, 97), (225, 276), (135, 90), (338, 275)),
        ((338, 87), (112, 257), (248, 103), (45, 260)),
        ((112, None), (292, 270), (68, 90), (89, None)),
        ((0, None), (45, 270), (292, 72), None),
    ],
    9018: [
        ((90, 100), (270, 90), (90, 90), (270, 90)),
        ((45, 90), (225, 276), (135, 90), (315, 264)),
        ((292, 77), (112, 257), (248, 103), (68, 283)),
        ((112, 86), (292, 270), (68, 90), (50, 270)),
        ((50, None), (45, 270), (292, 72), (315, 256)),
    ],
    37016: [
        ((90, 90), (270, 90), (112, 90), (270, 331)),
        ((45, 90), (202, 265), (135, 83), (315, 264)),
        ((292, 77), (135, 259), (0, 93), (68, 283)),
        ((112, 90), (89, None), (45, 112), (248, 270)),
        ((225, 103), None, (90, None), (112, 270)),
        ((200, 88), None, (180, None), (292, 265)),
        ((230, 74), None, (158, None), (202, 248)),
        ((105, 98), None, (22, None), (135, 266)),
        ((202, None), None, (248, None), (105, 255)),
        ((10, None), None, (158, None), (140, None)),
        ((255, None), None, (225, None), (225, 273)),
        ((180, None), None, (270, None), (330, 274)),
        ((225, 82), None, (180, None), (225, 263)),
        ((50, 70), None, (180, None), (338, 286)),
        ((340, 98), None, (180, None), (120, 281)),
    ],
}


def position(seed):
    st = ricochet.create(seed, list("ABCD"), 80)
    for i, turn in enumerate(REPLAYS[seed]):
        actions = {
            seat: {"move": pair[0], "aim": pair[1], "fire": pair[1] is not None}
            for seat, pair in zip("ABCD", turn)
            if pair
        }
        if i == len(REPLAYS[seed]) - 1:
            return st, actions
        st, _ = ricochet.step(st, actions)


class SurvivalTests(unittest.TestCase):
    def test_a_new_volley_can_block_a_single_escape_route(self):
        st, actions = position(37010)
        # D used to have just one corridor, cut off by A's 108° shot on
        # turn 8. No future rival command is available to the planner.
        side = solver.turn_options(st)["D"]
        for row in side.menu:
            state, _ = ricochet.step(st, {**actions, "D": solver._command(*side.menu[row])})
            for volley in [
                ((25, 108), (0, 338), (90, 36)),
                ((68, 101), (180, None), (338, 28)),
            ]:
                cmd = solver.turn_options(state)["D"].choose()
                rivals = {
                    key: {"move": move, "aim": aim, "fire": aim is not None}
                    for key, (move, aim) in zip("ABC", volley)
                }
                state, _ = ricochet.step(state, {**rivals, "D": cmd})
                self.assertTrue(state["tanks"]["D"]["alive"], (row, cmd))

    def test_own_round_is_dangerous_on_its_late_return_not_on_departure(self):
        st = ricochet.create(9013, list("ABCD"), 80)
        side = solver.turn_options(st)["B"]
        shot = next(shot for shot in side.shots if shot.angle == 90)
        self.assertGreater(len(shot.path), 6 * physics.STEPS)
        # The actual position at the end of turn 6, off the firing axis.
        point = (10.72, 6.471)
        self.assertEqual(escape._return_turn(point, [shot.path]), 7)
        self.assertIsNone(escape._return_turn(point, [shot.path[: 6 * physics.STEPS]]))

    def test_fourth_turn_return_can_cut_off_the_only_corridor(self):
        start = (2.5, 1.5)
        blocked = physics.obstacles(
            [[0, 1.25, 12, 1.25], [0, 1.75, 12, 1.75], [2.2, 1, 2.2, 2]], physics.TANK_R
        )
        pts = [
            (9.5 - 2 * i / physics.STEPS, 1.5, 1) for i in range(4 * physics.STEPS + 1)
        ]
        hazards = [(pts, True, 1)]
        self.assertTrue(escape._exits(start, blocked, hazards, 1, True)[0])
        self.assertFalse(escape._exits(start, blocked, hazards, 1, True, extra=True)[0])

    def test_a_kill_only_ends_the_last_duel(self):
        moves = [solver.Move(0, [], 0, None), solver.Move(45, [], -1, None)]
        shot = solver.Shot(90, "B", False, 0, 50, [], [])
        for duel, expected in [(True, 0), (False, 45)]:
            side = solver.Options(moves, [shot], "test")
            for key in ("11", "21"):
                side.races[key] = exchange.Race(wins=3, trials=3)
            side.space["11"] = escape.Space(0, 1, 1, 1.0)
            side.space["21"] = escape.Space(3, 0, 1)
            side.shortlist(duel=duel)
            self.assertEqual(side.choose()["move"], expected)

    def test_returning_shell_does_not_close_every_route_after_firing(self):
        for seed, seat in [(9013, "B"), (9018, "B"), (37016, "D")]:
            with self.subTest(seed=seed):
                st, actions = position(seed)
                choices = solver.turn_options(st)[seat]
                self.assertTrue(any(shot for _, shot in choices.menu.values()))
                for row in choices.menu:
                    cmd = solver._command(*choices.menu[row])
                    after, _ = ricochet.step(st, {**actions, seat: cmd})
                    self.assertTrue(after["tanks"][seat]["alive"])
                    if seed == 37016:
                        self.assertFalse(after["tanks"]["A"]["alive"])
                    self.assertTrue(has_escape(after, seat), (seed, cmd))

    def test_follow_old_shell_until_expiry_and_respect_explicit_horizon(self):
        st = ricochet.create(9013, list("ABCD"), 80)
        st, _ = ricochet.step(
            st, {k: {"fire": k == "B", "aim": 90, "move": 270} for k in "ABCD"}
        )
        shell = st["shells"][0].copy()
        pts = solver.simulate_shells(st)[shell["id"]]["pts"]
        wall = physics.obstacles(st["walls"], physics.SHELL_R)
        self.assertGreater(len(pts), 5 * physics.STEPS)
        for x, y, bounces in pts[1:]:
            self.assertTrue(physics.advance(shell, wall, st["max_bounces"]))
            self.assertEqual(
                (x, y, bounces), (shell["x"], shell["y"], shell["bounces"])
            )
        self.assertFalse(physics.advance(shell, wall, st["max_bounces"]))
        self.assertEqual(solver.simulate_shells(st, 17)[shell["id"]]["pts"], pts[:18])


def has_escape(st, seat):
    # Independent two-turn search at engine resolution. Don't assume any
    # tank will fire again, or that a future kill removes an airborne shot.
    tank = st["tanks"][seat]
    blocked = physics.obstacles(st["walls"], physics.TANK_R)
    tracks = solver.simulate_shells(st, 2 * physics.STEPS)

    def safe(start, offset):
        for angle in (None, *escape.HEADINGS, *range(0, 360, 5)):
            path = escape.path(start, angle, blocked, ())
            if all(
                exchange.hit_tick(path, tr["pts"], tr["owner"] == seat, offset)
                > physics.STEPS
                for tr in tracks.values()
            ) and (offset or safe(path[-1], physics.STEPS)):
                return True
        return False

    return safe((tank["x"], tank["y"]), 0)
