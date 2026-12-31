"""Resolve actual simultaneous orders, including the system phase after interception."""

import json
import unittest

from games.starorbit.ai import strategy
from games.starorbit.simulation import engine, world


def approach():
    s = world.start(4)
    s["stars"][2].update(owner="B", guard=9)
    for f in world.fleet(s, "B")[:2]:
        f["at"] = 2
    return s


def dispatch(s, tactic="防御", count=1):
    return engine.resolve(s, {"A": [f"进 1 2 {count} {tactic}"], "B": [f"进 2 1 1 {tactic}"]})


def fights(day):
    return [e for e in day["events"] if e["kind"] == "battle"]


class LaneCombat(unittest.TestCase):
    def test_only_movers_fight_and_stalemate_does_not_swap_stars(self):
        s = approach()
        day = dispatch(s)
        self.assertEqual(day, dispatch(json.loads(json.dumps(s))))
        (lane,) = fights(day)
        self.assertEqual(lane["lane"], [1, 2])
        self.assertEqual(lane["forces"], {"A": 1, "B": 1})
        self.assertTrue(lane["action"]["shots"])
        self.assertNotIn("field", lane["action"])
        self.assertEqual([e["arrived"] for e in day["events"] if "encounter" in e], [0, 0])
        for t in lane["action"]["tracks"]:
            self.assertTrue(t["returned"])
            f = next(f for f in day["ships"] if f["id"] == t["id"])
            self.assertEqual(f["at"], t["src"])
            self.assertNotIn("orbit", f)
        self.assertTrue(engine.visible(day, "B", lane))
        self.assertFalse(engine.visible(day, "D", lane))
        strategy.remember(day, "B")
        self.assertIn("1↔2航道", strategy.history(day["nations"]["B"]))

    def test_survivors_reach_star_defence_with_exact_remaining_hp(self):
        day = dispatch(approach(), "集火", 2)
        lane, landing = fights(day)
        self.assertEqual(lane["lost"], {"B": 1})
        self.assertEqual(landing["at"], 2)
        hp = {t["id"]: t["hp"] for t in lane["action"]["tracks"]}
        for _, _, _, dst, damage in lane["action"]["shots"]:
            hp[dst] -= damage
        fresh = {t["id"]: t["hp"] for t in landing["action"]["tracks"]}
        self.assertEqual(fresh[0], 9)
        self.assertNotIn(6, fresh)
        self.assertNotIn(0, hp)
        self.assertEqual((fresh[1], fresh[2]), (hp[1], hp[2]))
        self.assertLess(min(hp[1], hp[2]), 15)

    def test_retreat_releases_opposing_column(self):
        s = approach()
        world.fleet(s, "A")[0]["hp"] = 6
        day = dispatch(s, "撤退")
        lane, landing = fights(day)
        retreat = next(t for t in lane["action"]["tracks"] if t["of"] == "A")
        self.assertEqual(retreat["rear"], 1)
        self.assertTrue(retreat["returned"])
        self.assertEqual(landing["at"], 1)
        self.assertEqual([e["arrived"] for e in day["events"] if "encounter" in e], [0, 1])

    def test_mutual_kill_neither_side_lands(self):
        day = dispatch(approach(), "突击")
        (lane,) = fights(day)
        self.assertEqual(lane["lost"], {"A": 1, "B": 1})
        self.assertFalse({1, 6}.intersection(f["id"] for f in day["ships"]))

    def test_transit_pact_and_legacy_save_pass_through(self):
        day = dispatch(dict(approach(), pacts={"AB": "通"}))
        self.assertFalse(fights(day))
        self.assertIn(1, [f["id"] for f in world.fleet(day, "A", 2)])
        self.assertIn(6, [f["id"] for f in world.fleet(day, "B", 1)])
        old = dispatch(dict(approach(), ruleset=21))
        self.assertEqual([e["at"] for e in fights(old)], [1, 2])
        self.assertFalse(any("encounter" in e for e in old["events"]))

    def test_mixed_columns_only_target_the_opposing_hostile_moves(self):
        s = approach()
        for c in "CD":
            world.fleet(s, c)[0]["at"] = 1
        s["pacts"] = {"BD": "通"}
        orders = {c: ["进 1 2 1"] for c in "ACD"}
        orders["B"] = ["进 2 1 1"]
        day = engine.resolve(s, orders)
        lane = fights(day)[0]
        self.assertEqual(lane["participants"], ["A", "B", "C"])
        self.assertEqual(day, engine.resolve(s, dict(reversed(orders.items()))))
        tracks = {t["id"]: t for t in lane["action"]["tracks"]}
        for _, _, a, b, _ in lane["action"]["shots"]:
            self.assertNotEqual(tracks[a]["src"], tracks[b]["src"])
        self.assertFalse(any(e.get("lane") for e in engine.resolve(s, {"A": orders["A"], "C": orders["C"]})["events"]))

    def test_contact_names_are_country_names_and_only_discovered(self):
        s = approach()
        for c, nick in zip("ABC", ["沧澜", "铁壁", "玄枢"]):
            s["nations"][c].update(name="provider:kimi-" + nick, nick=nick)
        s["nations"]["A"]["first_contacts"] = {"B": {"turn": 0}}
        brief = world.contact_brief(s, "A")
        self.assertIn("A=沧澜", brief)
        self.assertIn("B=铁壁", brief)
        self.assertNotIn("玄枢", brief)
        self.assertNotIn("kimi", brief)
        self.assertNotIn("铁壁", world.contact_brief(dict(s, ruleset=21), "A"))
