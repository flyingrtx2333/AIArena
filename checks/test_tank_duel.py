"""Regression positions reconstructed from recorded tank duels."""

import math
import unittest

from games.tank import escape, exchange, radar, ricochet, tactics
from games.tank.physics import (
    HIT_R,
    SHELL_R,
    SHELL_SPEED,
    STEPS,
    TANK_R,
    obstacles,
    shell_speed,
)


def replay(commands, seed=735939, *, legacy=True):
    game = ricochet.create(seed, ["A", "B"], 80)
    if legacy:
        # The Luna vs Flash Lite recordings predate saved projectile rules.
        for key in ricochet.NEW_RULES:
            del game[key]
    for ma, aa, mb, ab in commands:
        game, _ = ricochet.step(
            game,
            {
                "A": {"move": ma, "aim": aa, "fire": aa is not None},
                "B": {"move": mb, "aim": ab, "fire": ab is not None},
            },
        )
    return game


def position(turn):
    commands = [
        (0, None, 180, None),
        (22, None, 225, None),
        (338, 308, 202, 232),
        (0, 302, 180, None),
        (45, None, 202, 211),
        (45, 277, 315, 248),
        (338, 151, 180, None),
        (90, 110, 180, None),
        (202, None, 315, None),
        (338, 101, 0, 281),
        (90, 149, 225, 211),
        (180, None, 248, 186),
    ]
    return replay(commands[: turn - 1])


def crossfire():
    """Start of turn 18 in the rematch. Shell 8 is returning from the right."""
    return replay(
        [
            (22, None, 202, None),
            (45, None, 202, None),
            (68, None, 225, None),
            (0, None, 225, None),
            (45, None, 248, 340),
            (112, None, 112, None),
            (68, None, 45, None),
            (315, 49, 180, 171),
            (158, 26, 135, 200),
            (112, 44, 225, 197),
            (135, 0, 90, 154),
            (270, 353, 90, 200),
            (270, 34, 180, 214),
            (0, 59, 180, 245),
            (22, 99, 202, 279),
            (248, 147, 90, 306),
            (225, 116, 270, 237),
        ]
    )


def wall_approach():
    """Qwen vs DeepSeek, immediately before both headed for the same wall tip."""
    return replay(
        [
            (0, None, 270, None),
            (0, None, 248, None),
            (0, None, 158, None),
            (22, None, 225, None),
            (0, 26, 315, None),
            (22, None, 248, None),
            (90, None, 180, 191),
            (45, None, 45, 192),
            (338, None, 202, None),
            (338, None, 158, 203),
            (180, 283, 225, 216),
            (0, 359, 158, 204),
            (248, None, 135, None),
            (112, 84, 202, 262),
            (45, 81, 338, 97),
            (22, 281, 270, 259),
            (225, 83, 112, 165),
        ],
        seed=12033,
        legacy=False,
    )


class DuelTests(unittest.TestCase):
    def test_leave_space_before_and_after_the_wall_tip(self):
        st = wall_approach()
        wall = obstacles(st["walls"], SHELL_R)

        def outcomes(frame, sides):
            for side in sides.values():
                self.assertGreaterEqual(
                    len({m.angle for m, _ in side.menu.values()}), 2
                )
                self.assertTrue(any(shot for _, shot in side.menu.values()))
            for a in sides["A"].pairs():
                for b in sides["B"].pairs():
                    actions = {"A": sides["A"].parse(a), "B": sides["B"].parse(b)}
                    post, _ = ricochet.step(frame, actions)
                    yield [(t["x"], t["y"]) for t in post["tanks"].values()]

        for a, b in outcomes(st, tactics.turn_options(st)):
            self.assertGreater(math.dist(a, b), 1)

        # Force the original round 18 choices. At round 19 the old menu
        # called all five routes risky, hiding the south-west exit.
        st, _ = ricochet.step(
            st, {"A": {"move": 338, "fire": False}, "B": {"move": 202, "aim": 102}}
        )
        opts = tactics.turn_options(st)
        speed = shell_speed(st, ahead=1)
        for a, b in outcomes(st, opts):
            self.assertFalse(exchange._point_blank(a, b, speed, wall))
        # Also check the original opponent's rushes, even though its new
        # menu no longer contains them all.
        for angle in (270, 202, 292, 315):
            post, hits = ricochet.step(
                st, {"A": opts["A"].parse("1"), "B": {"move": angle, "aim": 93}}
            )
            self.assertFalse(hits)
            a, b = [(t["x"], t["y"]) for t in post["tanks"].values()]
            self.assertFalse(exchange._point_blank(a, b, speed, wall))
        threats = [opts["A"].counters.get(k) or opts["A"].races.get(k) for k in opts["A"].menu]
        self.assertTrue(any(r and r.point_blank for r in threats))
        self.assertTrue(any(r and r.shared_exit for r in threats))
        _, prompt = tactics.build_prompts(st, "A")
        self.assertNotIn("贴脸", prompt)
        self.assertNotIn("出掩体", prompt)

    def test_short_slide_preserves_cover_in_a_four_player_match(self):
        # In turn 12 the two slides end just 0.249 tiles apart. Only the
        # shorter one keeps the wall between B and C.
        st = ricochet.create(25003, list("ABCD"), 80)
        for commands in [
            ((112, 90), (248, 270), (90, 120), (248, 270)),
            ((338, 93), (315, 277), (158, 95), (225, 271)),
            ((90, 125), (90, 239), (292, 80), (315, 227)),
            ((112, 135), (215, 263), (45, 81), (112, 212)),
            ((90, None), (180, 287), (45, 111), (165, 289)),
            ((30, 133), (275, None), (90, 252), (315, 340)),
            (None, (280, 348), (0, None), (45, None)),
            (None, (22, None), (245, None), (22, None)),
            (None, (270, None), (330, 257), (320, None)),
            (None, (110, 325), (45, 162), (315, None)),
            (None, (68, 289), (158, None), (68, None)),
        ]:
            st, _ = ricochet.step(
                st,
                {
                    seat: {"move": cmd[0], "aim": cmd[1], "fire": cmd[1] is not None}
                    for seat, cmd in zip("ABCD", commands)
                    if cmd
                },
            )
        wall = obstacles(st["walls"], SHELL_R)

        def exposed(cmd):
            post, hits = ricochet.step(
                st,
                {
                    "B": {"move": 292, "aim": 328},
                    "C": cmd,
                    "D": {"move": 315, "fire": False},
                },
            )
            self.assertFalse(hits)
            b, c = [post["tanks"][s] for s in "BC"]
            return exchange._point_blank(
                (b["x"], b["y"]), (c["x"], c["y"]), shell_speed(post), wall
            )

        self.assertTrue(exposed({"move": 90, "aim": 100}))
        command = tactics.options(st, "C").parse("1")
        self.assertTrue(command["fire"])
        self.assertFalse(exposed(command))

    def test_parallel_attack_can_take_a_wider_exit_with_the_same_shot(self):
        st = replay(
            [
                (45, 29, 202, 209),
                (22, 28, 225, 208),
                (45, 24, 225, 208),
                (68, 17, 248, 197),
                (315, 5, 135, 185),
                (68, 26, 248, 206),
                (90, 296, 270, 116),
                (90, None, 270, None),
            ],
            seed=35003,
            legacy=False,
        )
        sides = tactics.turn_options(st)
        a, b = (o.parse("1") for o in sides.values())
        self.assertNotEqual((a["move"] + 180) % 360, b["move"])
        self.assertEqual((a["aim"] + 180) % 360, b["aim"])
        self.assertEqual(
            max(o.space[next(iter(o.menu))].exits for o in sides.values()), 3
        )

    def test_shared_exit_requires_cover_and_a_passable_peek(self):
        def danger(walls):
            return exchange._shared_exit(
                (6.72, 4.5),
                (7.28, 4.5),
                SHELL_SPEED,
                obstacles(walls, SHELL_R),
                obstacles(walls, TANK_R),
            )

        self.assertFalse(danger([]))
        self.assertTrue(danger([[7, 4, 7, 5]]))
        self.assertFalse(danger([[7, 3, 7, 6]]))
        self.assertFalse(danger([[7, 4, 7, 5], [6, 4, 8, 4], [6, 5, 8, 5]]))

    def test_shared_exit_needs_time_to_peek_and_shoot(self):
        st = wall_approach()
        for remaining, expected in [(3, True), (2, False), (1, False)]:
            st["max_turns"] = st["turn"] + remaining
            sides = tactics.turn_options(st)
            self.assertEqual(
                any(r.shared_exit for o in sides.values() for r in o.counters.values()),
                expected,
            )

    def test_grade_contact_risk_by_fraction_of_counterplans(self):
        low = exchange.Race(trials=18, point_blank=2)
        high = exchange.Race(trials=18, point_blank=14)
        self.assertGreater(high.trade_penalty, low.trade_penalty)
        self.assertEqual(
            low.trade_penalty, exchange.Race(trials=9, point_blank=1).trade_penalty
        )
        self.assertGreater(
            high.trade_penalty, exchange.Race(trials=18, shared_exit=14).trade_penalty
        )

    def test_mirrored_approach_keeps_both_flanks_and_stable_row_numbers(self):
        st = ricochet.create(23015, ["A", "B"], 80)
        options = tactics.turn_options(st)
        retry = tactics.turn_options(st)
        for seat, side in options.items():
            self.assertEqual(side.pairs(), retry[seat].pairs())
            self.assertFalse(side.races)
            self.assertEqual(side.parse("1"), side.choose())
        left, right = options["A"], options["B"]
        # The original pair followed the same rotated route into returning
        # shells. Both routes must remain legal even when their order changes.
        mirrored = (left.parse("1")["move"] + 180) % 360
        self.assertNotEqual(mirrored, right.parse("1")["move"])
        self.assertIn(mirrored, [move.angle for move, _ in right.menu.values()])
        self.assertEqual((left.parse("1")["aim"] + 180) % 360, right.parse("1")["aim"])

    def test_keep_an_exit_against_a_certain_point_blank_reply(self):
        # A short path wins against more passive replies, but all of the
        # opponent's strongest replies would pin it against the muzzle.
        moves = [tactics.Move(248, [], 0, None), tactics.Move(22, [], -2.4, None)]
        shot = tactics.Shot(99, "A", False, 1, 65, [], [])
        side = tactics.Options(moves, [shot], "8008/B/22")
        for index, wins, danger in [(1, 2, 5), (2, 1, 0)]:
            key = f"{index}1"
            side.races[key] = exchange.Race(wins=wins, trials=7)
            side.counters[key] = exchange.Race(trials=5, point_blank=danger)
            side.space[key] = escape.Space(exits=3, trapped=0, trials=1)
        side.shortlist()
        self.assertEqual(side.parse("1")["move"], 22)
        self.assertEqual(side.parse("1")["aim"], 99)

    def test_dont_round_a_corner_into_point_blank_fire(self):
        # Qwen and DeepSeek, turn 8. Behind the partition neither can hit
        # the other yet. Both originally took the short way around the wall.
        st = replay(
            [
                (0, None, 225, None),
                (22, None, 180, None),
                (90, None, 248, None),
                (0, None, 248, None),
                (315, 12, 225, 228),
                (0, 311, 180, None),
                (45, 65, 225, 211),
            ],
            legacy=False,
        )
        trapped, _ = ricochet.step(
            st, {"A": {"move": 135, "fire": False}, "B": {"move": 202, "fire": False}}
        )
        commands = {"A": {"move": 202, "aim": 24}, "B": {"move": 45, "aim": 204}}
        # The archive counted both arrivals in tick 10. Replaying its
        # commands under the new rules, A's hit at 9.085 precedes B's at 9.284.
        old = trapped.copy()
        del old["subtick_hits"]
        end, hits = ricochet.step(old, commands)
        self.assertEqual([e["tick"] for e in hits], [10, 10])
        self.assertEqual(end["result"], "平局")
        end, hits = ricochet.step(trapped, commands)
        self.assertEqual([(e["seat"], e["tick"]) for e in hits], [("B", 10)])
        self.assertEqual(end["winner"], "A")

        options = tactics.turn_options(st)
        for side in options.values():
            self.assertTrue(any(c.point_blank for c in side.counters.values()))
            self.assertGreater(len({m.key for m, _ in side.menu.values()}), 1)
            self.assertTrue(any(shot for _, shot in side.menu.values()))
        wall = obstacles(st["walls"], SHELL_R)
        for a in options["A"].pairs():
            for b in options["B"].pairs():
                actions = {"A": options["A"].parse(a), "B": options["B"].parse(b)}
                after, _ = ricochet.step(st, actions)
                points = [(t["x"], t["y"]) for t in after["tanks"].values()]
                self.assertFalse(
                    exchange._point_blank(*points, SHELL_SPEED, wall), (a, b)
                )

        st["max_turns"] = st["turn"] + 1
        for side in tactics.turn_options(st).values():
            self.assertFalse(any(c.point_blank for c in side.counters.values()))

    def test_point_blank_requires_two_shooters_and_accounts_for_cover(self):
        wall = obstacles([[7, 4, 7, 5]], SHELL_R)
        self.assertFalse(
            exchange._point_blank((6.72, 4.5), (7.28, 4.5), SHELL_SPEED, wall)
        )
        # The centre line clips the tip but both flanks are exposed.
        self.assertTrue(
            exchange._point_blank((6.77, 5.08), (7.24, 5.02), SHELL_SPEED, wall)
        )
        self.assertFalse(exchange._point_blank((2, 2), (2.9, 2), SHELL_SPEED, wall))
        self.assertTrue(exchange._point_blank((2, 2), (2.75, 2), SHELL_SPEED, wall))
        self.assertFalse(exchange._point_blank((2, 2), (2.75, 2), 2.0, wall))

    def test_only_surviving_pairs_risk_another_exchange(self):
        race = exchange.Race()
        for hit, incoming in [(3, 4), (4, 3), (4, 4)]:
            race.record(hit, incoming, True, True)
        self.assertEqual(race.shared_exit, 0)
        self.assertEqual(
            (race.wins, race.losses, race.trades, race.point_blank), (1, 1, 1, 0)
        )
        race.record(exchange.MISS, exchange.MISS, True)
        self.assertEqual(race.point_blank, 1)

    def test_point_blank_anticipates_next_round_acceleration(self):
        st = ricochet.create(8842, ["A", "B"], 80)
        st["walls"] = st["walls"][:4]
        st["tanks"]["B"].update(x=2.34, y=1.5)
        # At 0.84 tiles a lateral dodge works at 2.6 but not at 2.8.
        choices = {}
        for seat, tank in st["tanks"].items():
            path = [(tank["x"], tank["y"])] * (STEPS + 1)
            choices[seat] = tactics.Options(
                [tactics.Move(None, path, 0, None)], [], seat
            )
        for completed, danger in [(8, 0), (9, 1)]:
            st["turn"] = completed
            exchange.evaluate(st, choices, {})
            for side in choices.values():
                self.assertEqual(side.counters["10"].point_blank, danger)

    def test_do_not_let_a_fresh_shot_pin_us_against_a_returning_shell(self):
        state = crossfire()
        enemy = {"move": 180, "aim": 108}
        follow_up = {"move": 158, "aim": 94}
        trapped, _ = ricochet.step(state, {"A": enemy, "B": {"move": 225, "aim": 275}})
        for angle, shell in [(None, 22), (202, 8)]:
            _, events = ricochet.step(
                trapped, {"A": follow_up, "B": {"move": angle, "fire": False}}
            )
            self.assertEqual(events[0]["shell_id"], shell)

        choices = tactics.options(state, "B")
        self.assertIsNone(choices.parse("1|275|225|移动|-"))
        self.assertNotIn(225, [m.angle for m, _ in choices.pairs().values()])
        self.assertGreaterEqual(len({m.key for m, _ in choices.pairs().values()}), 2)
        for key in choices.pairs():
            after, _ = ricochet.step(state, {"A": enemy, "B": choices.parse(key)})
            self.assertTrue(after["tanks"]["B"]["alive"], key)
            if not after["result"]:
                exits = tactics.options(after, "B")
                self.assertTrue(exits.pairs())
                for reply in exits.pairs():
                    end, _ = ricochet.step(
                        after, {"A": follow_up, "B": exits.parse(reply)}
                    )
                    self.assertTrue(end["tanks"]["B"]["alive"], (key, reply))

    def test_do_not_count_on_a_kill_to_escape_our_own_rebound(self):
        state = replay(
            [
                (22, None, 225, None),
                (45, None, 180, None),
                (0, None, 202, None),
                (0, None, 180, None),
                (22, None, 202, None),
                (0, 78, 180, 258),
                (0, 100, 180, 280),
                (158, 121, 338, 301),
                (225, 71, 45, 251),
                (0, 61, 180, 241),
                (112, 114, 292, 288),
                (202, 99, 22, 279),
                (90, 54, 270, 229),
                (202, 4, 22, 178),
            ],
            seed=5203,
        )
        enemy = {"move": 90, "aim": 236}
        reply = {"move": 180, "aim": 247}
        trapped, _ = ricochet.step(state, {"A": {"move": 270, "aim": 31}, "B": enemy})
        _, hits = ricochet.step(trapped, {"A": {"move": 95, "fire": False}, "B": reply})
        self.assertEqual((hits[0]["owner"], hits[0]["seat"]), ("A", "A"))
        after, _ = ricochet.step(state, {"A": ricochet.suggest(state, "A"), "B": enemy})
        self.assertTrue(after["tanks"]["A"]["alive"])
        if not after["result"]:
            end, _ = ricochet.step(
                after, {"A": ricochet.suggest(after, "A"), "B": reply}
            )
            self.assertTrue(end["tanks"]["A"]["alive"])

    def test_skipping_distant_ticks_matches_every_physics_step(self):
        st = crossfire()
        blocked = obstacles(st["walls"], TANK_R)
        tracks = tactics.simulate_shells(st)
        for angle in [None, *range(0, 360, 15)]:
            pos = (st["tanks"]["B"]["x"], st["tanks"]["B"]["y"])
            for offset in (0, STEPS, 2 * STEPS):
                path = escape.path(pos, angle, blocked, ())
                pos = path[-1]
                for tr in tracks.values():
                    pts = tr["pts"]
                    own = tr["owner"] == "B"
                    expected = next(
                        (
                            i
                            for i in range(1, STEPS + 1)
                            if (not own or pts[i + offset][2])
                            and math.dist(path[i], pts[i + offset][:2]) < HIT_R
                        ),
                        STEPS + 1,
                    )
                    self.assertEqual(
                        exchange.hit_tick(path, pts, own, offset), expected
                    )

    def test_two_barrels_can_fire_together_but_not_two_aims_of_one_barrel(self):
        masks = escape._scenario_masks([[None, "left", "right"], [None, "other"]])
        self.assertFalse(masks["left"] & masks["right"])
        self.assertTrue(masks["left"] & masks["other"])

    def test_third_turn_detects_return_through_a_narrow_corridor(self):
        # Only one route fits. The incoming shell reaches it in turn three.
        point = (2.5, 1.5)
        blocked = obstacles(
            [[0, 1.25, 12, 1.25], [0, 1.75, 12, 1.75], [2.2, 1, 2.2, 2]], TANK_R
        )
        pts = [(7.5 - 2 * i / STEPS, 1.5, 1) for i in range(3 * STEPS + 1)]
        hazards = [(pts, True, 1)]
        self.assertTrue(escape._exits(point, blocked, hazards, 1, third=False)[0])
        self.assertFalse(escape._exits(point, blocked, hazards, 1, third=True)[0])

    def test_preserve_retreats_until_after_the_shot_race(self):
        state = replay(
            [
                (90, None, 248, None),
                (0, None, 225, None),
                (338, None, 270, None),
                (22, 12, 270, None),
                (0, None, 158, 191),
                (0, 307, 180, None),
                (315, None, 248, 223),
            ]
        )
        reply = {"move": 338, "aim": 243}
        _, ev = ricochet.step(state, {"A": {"move": 292, "aim": 21}, "B": reply})
        self.assertEqual((ev[0]["seat"], ev[0]["tick"]), ("A", 80))
        options = tactics.options(state, "A")
        self.assertGreaterEqual(len({m.key for m, _ in options.pairs().values()}), 2)
        for key in options.pairs():
            after, _ = ricochet.step(state, {"A": options.parse(key), "B": reply})
            self.assertTrue(after["tanks"]["A"]["alive"], key)

    def test_constrained_target_in_turn_12(self):
        state = position(12)
        reply = {"move": 248, "aim": 186}
        options = tactics.options(state, "A")
        for key in options.pairs():
            act = options.parse(key)
            self.assertTrue(act["fire"])
            after, _ = ricochet.step(state, {"A": act, "B": reply})
            self.assertEqual(after["winner"], "A", key)

    def test_back_out_of_direct_fire_in_turn_13(self):
        state = position(13)
        reply = {"move": 112, "aim": 0}
        before, _ = ricochet.step(state, {"A": {"move": 270, "aim": 180}, "B": reply})
        self.assertEqual(before["winner"], "B")
        choices = tactics.options(state, "A")
        action = choices.choose()
        after, _ = ricochet.step(state, {"A": action, "B": reply})
        self.assertEqual(after["winner"], "A", action)
        self.assertNotIn(
            (270, 180), [(m.angle, s.angle) for m, s in choices.pairs().values() if s]
        )

    def test_close_range_menu_offers_a_route_past_the_ricochet(self):
        state = replay(
            [
                (22, None, 202, None),
                (45, None, 202, None),
                (45, None, 180, None),
                (22, 152, 202, 209),
                (22, None, 202, None),
                (68, None, 90, 216),
                (22, 163, 202, 197),
                (338, 170, 315, 191),
            ]
        )
        options = tactics.turn_options(state)
        # The sole reply must still be explicitly chosen, never defaulted.
        self.assertEqual(list(options["B"].pairs()), ["1"])
        self.assertIsNone(options["B"].parse("方案二"))
        enemy = options["B"].parse("1")
        self.assertEqual((enemy["move"], enemy["aim"]), (135, 300))
        survived = []
        for key in options["A"].pairs():
            act = options["A"].parse(key)
            post, hits = ricochet.step(state, {"A": act, "B": enemy})
            if post["tanks"]["A"]["alive"]:
                survived.append(act["move"])
            else:
                self.assertEqual((hits[0]["shell_id"], hits[0]["bounces"]), (9, 1))
        self.assertIn(248, survived)

    def test_early_banks_need_to_reach_the_enemy_in_time(self):
        opts = tactics.options(position(3), "A")
        self.assertTrue(any(s.bounces and s.tick > 240 for s in opts.shots))
        self.assertTrue(all(not s for _, s in opts.pairs().values()))

    def test_public_observation_has_geometry_without_engine_predictions(self):
        state = position(12)
        choices = tactics.turn_options(state)["A"]
        state["tanks"]["B"]["plan"] = "不应公开的计划"
        system, prompt = tactics.build_prompts(state, "A")
        for term in ("停火", "不应公开", "预判", "菜单", "choice", "submit_turn"):
            self.assertNotIn(term, prompt)
        self.assertIn("墙段", prompt)
        self.assertIn("在途弹", prompt)
        scan = radar.observe(state, "A")
        self.assertEqual(len(scan.now) + len(scan.later) + scan.distant_enemy + scan.distant_own,
                         len(state["shells"]))
        self.assertEqual(system, tactics.SYSTEM_PROMPT)
        self.assertLess(prompt.index("墙段"), prompt.index("【对局程序·第12回合】"))
        self.assertIn("submit_turn", system)
        self.assertIsNone(choices.parse("10|停火"))
        command = choices.parse(next(iter(choices.pairs())) + "|停火避弹")
        self.assertIn("直射", command["plan"])
        self.assertNotIn("停火", command["plan"])
        self.assertFalse(command["radio"])

    def test_shot_races_match_live_duel_on_every_close_pair(self):
        from games.tank.exchange import Race

        for turn in (10, 12, 13):
            st = position(turn)
            choices = tactics.turn_options(st)
            for key, (ma, sa) in choices["A"].menu.items():
                race = Race()
                for j, mb in enumerate(choices["B"].moves, 1):
                    outcomes = []
                    for _, sb in choices["B"].replies(j, mb):
                        _, events = ricochet.step(
                            st,
                            {
                                "A": {
                                    "fire": bool(sa),
                                    "aim": sa.angle if sa else None,
                                    "move": ma.angle,
                                },
                                "B": {
                                    "fire": bool(sb),
                                    "aim": sb.angle if sb else None,
                                    "move": mb.angle,
                                },
                            },
                        )
                        ticks = {e["seat"]: e["tick"] for e in events}
                        outcomes.append((ticks.get("B", 81), ticks.get("A", 81)))
                    race.record(*min(outcomes, key=lambda pair: pair[1]))
                self.assertEqual(choices["A"].races[key], race, (turn, key))
