"""Eight-player tank games, no network or model credentials."""

import importlib.util
import unittest

from games.tank import ai, physics, prompts, ricochet
from games.tank.runner import TankManager


class EightTanks(unittest.TestCase):
    def setUp(self):
        self.ids = "ABCDEFGH"
        self.state = ricochet.create(17, self.ids, 80, team_mode=True)
        self.state["walls"] = self.state["walls"][:4]
        self.hold = {s: dict(move=None, aim=0, fire=False) for s in self.ids}

    def test_valid_lineups_and_symmetric_starts(self):
        m = object.__new__(TankManager)
        m.validate_models(dict.fromkeys(self.ids, "local"))
        with self.assertRaises(ValueError):
            m.validate_models(dict.fromkeys("ABCDEF", "local"))
        for mode in (True, "false"):
            with self.assertRaises(ValueError):
                m.new_state(17, "ABCD", 80, team_mode=mode)
        for team in (False, True):
            st = m.new_state(17, self.ids, 80, team_mode=team)
            tanks = st["tanks"]
            self.assertEqual(len({t["color"] for t in tanks.values()}), 2 if team else 8)
            coords = {(t["x"], t["y"]) for t in tanks.values()}
            self.assertEqual(len(coords), 8)
            self.assertEqual(coords, {(st["width"] - x, st["height"] - y) for x, y in coords})
            blocked = physics.arena_obstacles(st).tank_blocked
            self.assertFalse(any(blocked(x, y) for x, y in coords))

    def test_friendly_shell_passes_through_and_ends_team_game(self):
        tanks = self.state["tanks"]
        for s in "CDFGH":
            tanks[s].update(alive=False, hp=0)
        tanks["B"].update(x=2.5, y=1.5)
        tanks["E"].update(x=3.5, y=1.5)
        self.hold["A"]["fire"] = True
        st, hits = ricochet.step(self.state, self.hold)
        self.assertEqual([(h["seat"], h["owner"]) for h in hits], [("E", "A")])
        self.assertEqual(st["motion"][-1][0], hits[0]["tick"])
        self.assertTrue(st["tanks"]["B"]["alive"])
        self.assertNotIn("near_miss", st["tanks"]["B"])
        self.assertEqual((st["winner"], st["result"]), ("A,B,C,D", "蓝队胜出"))
        del self.state["teams"]
        st, hits = ricochet.step(self.state, self.hold)
        self.assertEqual(hits[0]["seat"], "B")
        self.assertFalse(st["result"])

    def test_self_hit_and_draws(self):
        tanks = self.state["tanks"]
        tanks["A"]["x"] = .5
        self.hold["A"].update(aim=180, fire=True)
        st, hits = ricochet.step(self.state, self.hold)
        self.assertEqual(hits[0]["owner"], hits[0]["seat"])
        self.assertFalse(st["result"])
        self.state["turn"] = 79
        st, _ = ricochet.step(self.state, self.hold)
        self.assertEqual(st["result"], "平局")
        for s in "BCDFGH":
            tanks[s].update(alive=False, hp=0)
        st, _ = ricochet.step(self.state, self.hold)
        self.assertEqual(st["winner"], "E,F,G,H")
        tanks["E"]["x"] = 17.5
        self.hold["E"]["fire"] = True
        st, hits = ricochet.step(self.state, self.hold)
        self.assertEqual(len(hits), 2)
        self.assertEqual(st["result"], "平局")
        self.assertIsNone(st["winner"])

    def test_team_observations_and_local_play(self):
        self.state["shells"] = [dict(id=1, x=1, y=1.5, vx=2.6, vy=0, owner="B", bounces=1)]
        self.state["serial"] = 1
        system, view = prompts.build_prompts(self.state, "A")
        self.assertIn("4v4", system)
        self.assertIn("友(B)", view)
        self.assertIn("敌(E)", view)
        self.assertIn("友弹", view)
        for st in (self.state, ricochet.create(17, self.ids, 80)):
            orders = ai.decide_turn(st, {"models": dict.fromkeys(self.ids, "local")})
            self.assertEqual(set(orders), set(self.ids))
            nxt, _ = ricochet.step(st, {s: d["action"] for s, d in orders.items()})
            self.assertEqual(nxt["turn"], 1)

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "Requires the tank geometry SDK")
    def test_static_rays_reused_without_caching_other_tanks_or_hazards(self):
        from games.tank.program_view import _rays, features

        self.state["shells"] = [dict(id=1, x=1, y=1.5, vx=2.6, vy=0, owner="B", bounces=1)]
        obs = features(self.state, "A")
        self.assertEqual(obs["moves"][0]["oldHit"], 0)
        self.assertEqual({item["enemy"]["seat"] for item in obs["targets"]}, set("EFGH"))
        before = _rays.cache_info()
        self.state["shells"][0]["owner"] = "E"
        self.state["tanks"]["E"]["x"] = 3.5
        moved = features(self.state, "A")
        self.assertGreater(moved["moves"][0]["oldHit"], 0)
        self.assertEqual(moved["targets"][0]["distance"], 2)
        self.assertGreater(moved["targets"][0]["shots"][0]["hit"], 0)
        self.assertEqual(_rays.cache_info().hits, before.hits + 1)
        self.state["walls"].append([2, 0, 2, 3])
        self.assertEqual(features(self.state, "A")["targets"][0]["shots"][0]["hit"], 0)
        self.assertEqual(_rays.cache_info().misses, before.misses + 1)
