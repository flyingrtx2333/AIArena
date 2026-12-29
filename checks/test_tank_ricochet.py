import unittest

from games.tank import physics, reactions, ricochet
from games.tank.bots import exchange, solver


class RicochetTests(unittest.TestCase):
    def setUp(self):
        self.state = ricochet.create(8842, ["A", "B"], 80)
        self.state["walls"] = self.state["walls"][:4]

    def test_graze_uses_actual_closest_pass_and_expires_after_one_frame(self):
        still = {s: {"fire": False} for s in "AB"}
        b = dict(id=7, owner="B", x=2.8, y=1.82, vx=-2.6, vy=0, bounces=0)
        self.state["shells"] = [b]
        after, events = ricochet.step(self.state, still)
        self.assertFalse(events)
        self.assertEqual(after["tanks"]["A"]["near_miss"],
                         dict(tick=40, shell_id=7, owner="B", bounces=0))
        self.assertEqual(reactions.speaker(after), "A")
        self.assertNotIn("near_miss", self.state["tanks"]["A"])
        after["shells"] = []
        still["A"]["radio"] = "好险！"
        quiet, _ = ricochet.step(after, still)
        self.assertNotIn("near_miss", quiet["tanks"]["A"])
        self.assertEqual(quiet["tanks"]["A"]["last_radio_turn"], 2)
        self.assertIsNone(reactions.speaker(quiet))

    def test_incoming_receding_unarmed_and_lethal_shells_do_not_count_as_dodges(self):
        still = {s: {"fire": False} for s in "AB"}
        b = dict(id=7, owner="B", x=2.8, y=1.82, vx=-2.6, vy=0, bounces=0)
        for change in (dict(x=4.2), dict(x=1.42), dict(owner="A"), dict(y=1.5)):
            self.state["shells"] = [dict(b, **change)]
            after, _ = ricochet.step(self.state, still)
            self.assertNotIn("near_miss", after["tanks"]["A"])
        self.state["shells"] = [dict(b, owner="A", bounces=1)]
        after, _ = ricochet.step(self.state, still)
        self.assertEqual(reactions.moment(after, "A"), "self")

    def test_returning_shot(self):
        state, events = ricochet.step(
            self.state, {"A": {"aim": 180, "move": 180}, "B": {"aim": 225, "move": 225}}
        )
        self.assertEqual(state["winner"], "B")
        self.assertEqual(events[0]["seat"], events[0]["owner"])
        self.assertEqual(events[0]["bounces"], 1)
        self.assertTrue(self.state["tanks"]["A"]["alive"])

    def test_legacy_frames_keep_original_speed_and_unlimited_bounces(self):
        state = self.state
        for key in ricochet.NEW_RULES:
            del state[key]
        first, _ = ricochet.step(state, {"A": {"aim": 0}, "B": {"fire": False}})
        self.assertEqual(first["shells"][0]["vx"], 2.0)
        state["shells"] = [
            {"id": 0, "owner": "A", "x": 6, "y": 4, "vx": 4, "vy": 0, "bounces": 0}
        ]
        for _ in range(45):
            state, _ = ricochet.step(
                state, {"A": {"aim": 0, "move": 90}, "B": {"aim": 180, "move": 270}}
            )
            state["shells"] = [b for b in state["shells"] if b["id"] == 0]
        self.assertGreaterEqual(state["shells"][0]["bounces"], 15)

    def test_new_shots_match_forecast_and_reach_farther(self):
        self.state["tanks"]["B"].update(x=3.9, y=1.5)
        options = solver.turn_options(self.state)["A"]
        shot = next(s for s in options.shots if s.angle == 0)
        post, hits = ricochet.step(self.state, {"A": {"aim": 0}, "B": {"fire": False}})
        self.assertEqual(self.state["shell_speed"], 2.6)
        self.assertEqual(post["winner"], "A")
        self.assertEqual(hits[0]["tick"], shot.tick)
        self.assertLess(shot.tick, physics.STEPS)

    def test_only_new_shots_accelerate_and_the_forecast_matches_the_hit(self):
        st = self.state
        st["turn"] = 9
        fire = {"A": {"aim": 0}, "B": {"fire": False}}
        first, _ = ricochet.step(st, fire)
        second, _ = ricochet.step(first, fire)
        self.assertEqual((first["muzzle_speed"], second["muzzle_speed"]), (2.6, 2.8))
        self.assertEqual([b["vx"] for b in second["shells"]], [2.6, 2.8])
        self.assertEqual(physics.shell_speed(first, ahead=1), 3.0)
        st["tanks"]["B"].update(x=10.8, y=1.5)
        for turn in (19, 20, 65):
            st["turn"] = turn
            self.assertEqual(physics.shell_speed(st), 4.6)
            airborne, _ = ricochet.step(st, fire)
            self.assertEqual(airborne["shells"][0]["vx"], 4.6)
            pts = solver.simulate_shells(airborne)[1]["pts"]
            path = [(10.8, 1.5)] * (physics.STEPS + 1)
            tick = exchange.hit_tick(path, pts, False)
            post, hits = ricochet.step(airborne, {s: {"fire": False} for s in "AB"})
            self.assertEqual(post["winner"], "A")
            self.assertEqual(hits[0]["tick"], tick)

    def corridor(self):
        st = self.state
        st["walls"].extend([[5, 3, 5, 5], [6, 3, 6, 5]])
        st["shells"] = [
            {
                "id": 7,
                "owner": "A",
                "x": 5.5,
                "y": 4,
                "vx": st["shell_speed"],
                "vy": 0,
                "bounces": 0,
            }
        ]
        return st, {s: {"fire": False} for s in st["seats"]}

    def test_ten_banks_then_expire_on_eleventh_impact(self):
        st, still = self.corridor()
        pts = solver.simulate_shells(st, 5 * physics.STEPS)[7]["pts"]
        impacts = []
        for _ in range(4):
            st, _ = ricochet.step(st, still)
            impacts.extend(st["impacts"])
        self.assertEqual([i["expired"] for i in impacts], [False] * 10 + [True])
        self.assertEqual(pts[-1][2], 10)
        self.assertEqual(len(pts), 3 * physics.STEPS + impacts[-1]["tick"])
        self.assertFalse(st["shells"])

    def test_saved_three_bank_match_keeps_original_limit_and_speed(self):
        st, still = self.corridor()
        for key in ("accelerate_after", "speed_step", "speed_cap", "subtick_hits"):
            del st[key]
        st.update(max_bounces=3, turn=30)
        self.assertEqual(physics.shell_speed(st), 2.6)
        pts = solver.simulate_shells(st)[7]["pts"]
        first, _ = ricochet.step(st, still)
        self.assertEqual(first["shells"][0]["bounces"], 3)
        self.assertEqual(len(first["impacts"]), 3)
        self.assertTrue(all(not hit["expired"] for hit in first["impacts"]))
        # There is a real, short dangerous interval at the start of turn two.
        path = [(5.2, 4)] * (physics.STEPS + 1)
        self.assertLess(
            exchange.hit_tick(path, pts, True, physics.STEPS), physics.STEPS
        )
        self.assertEqual(
            exchange.hit_tick(path, pts, True, 2 * physics.STEPS), exchange.MISS
        )
        solver.turn_options(first)  # Includes lookahead past the last point.
        second, hits = ricochet.step(first, still)
        self.assertFalse(hits)
        self.assertFalse(second["shells"])
        self.assertEqual(len(second["impacts"]), 1)
        end = second["impacts"][0]
        self.assertTrue(end["expired"])
        self.assertEqual(physics.STEPS + end["tick"], len(pts))
        for tick, _, shots in second["motion"]:
            self.assertEqual(bool(shots), tick < end["tick"])
        third, _ = ricochet.step(second, still)
        self.assertEqual(third["impacts"], [])

    def test_corner_counts_once_and_terminal_impact_cannot_kill(self):
        b = {
            "id": 8,
            "owner": "B",
            "x": 0.06,
            "y": 0.06,
            "vx": -1.8,
            "vy": -1.8,
            "bounces": 9,
        }
        blocked = physics.obstacles(self.state["walls"], physics.SHELL_R)
        self.assertTrue(physics.advance(b, blocked, self.state["max_bounces"]))
        self.assertEqual((b["bounces"], b["vx"], b["vy"]), (10, 1.8, 1.8))
        b.update(y=1.5, vx=-2.6, vy=0)
        self.state["tanks"]["A"].update(x=0.24)
        self.state["shells"] = [b]
        pts = solver.simulate_shells(self.state)[8]["pts"]
        self.assertEqual(len(pts), 1)
        post, hits = ricochet.step(self.state, {s: {"fire": False} for s in "AB"})
        self.assertFalse(hits)
        self.assertFalse(post["shells"])
        self.assertEqual(post["impacts"][0]["tick"], 1)

    def test_simultaneous_hits(self):
        state, events = ricochet.step(
            self.state, {"A": {"aim": 180, "move": 180}, "B": {"aim": 0, "move": 0}}
        )
        self.assertEqual(len(events), 2)
        self.assertIsNone(state["winner"])
        self.assertEqual(state["result"], "平局")

    def test_shot_order_cannot_decide_a_close_finish(self):
        st = self.state
        st["tanks"]["B"].update(x=4.5, y=1.5)
        st["shells"] = [
            {
                "id": 1,
                "owner": "A",
                "x": 4.21,
                "y": 1.5,
                "vx": 2.6,
                "vy": 0,
                "bounces": 0,
            },
            {
                "id": 2,
                "owner": "B",
                "x": 1.77,
                "y": 1.5,
                "vx": -2.6,
                "vy": 0,
                "bounces": 0,
            },
        ]
        still = {s: {"fire": False} for s in "AB"}
        for _ in range(2):
            opts = {}
            for seat, tank in st["tanks"].items():
                path = [(tank["x"], tank["y"])] * (physics.STEPS + 1)
                move = solver.Move(None, path, 0, None)
                opts[seat] = solver.Options([move], [], seat)
            exchange.evaluate(st, opts, solver.simulate_shells(st))
            end, hits = ricochet.step(st, still)
            self.assertEqual(end["winner"], "B")
            self.assertEqual([e["shell_id"] for e in hits], [2])
            self.assertEqual(opts["B"].races["10"].wins, 1)
            self.assertEqual(opts["A"].races["10"].losses, 1)
            st["shells"].reverse()
        # Equal arrival times really are a draw, including with B's shot first.
        st["shells"][1]["x"] = 1.79
        st["shells"].reverse()
        end, hits = ricochet.step(st, still)
        self.assertEqual(len(hits), 2)
        self.assertEqual(end["result"], "平局")

    def test_four_players(self):
        state = ricochet.create(41, list("ABCD"), 80)
        with self.assertRaises(ValueError):
            ricochet.step(state, {})
        state, _ = ricochet.step(
            state, {seat: opts.choose() for seat, opts in solver.turn_options(state).items()}
        )
        self.assertEqual(len(state["motion"][0][2]), 4)
