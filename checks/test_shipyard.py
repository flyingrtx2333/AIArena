"""StarOrbit naval projects, tactical effects and versioned archive projections."""

from copy import deepcopy
import unittest
from unittest.mock import patch

from games.starorbit.ai import sovereign
from games.starorbit.simulation import galaxy_age, orders, tactical, technology, world


def game():
    config = dict(models=dict.fromkeys("ABCD", "电脑"), civilizations=True, width=7)
    return world.start(31223, config)


class Shipyard(unittest.TestCase):
    def setUp(self):
        self.s = game()
        self.n = self.s["nations"]["A"]
        self.n["bank"] = [500, 500, 500]
        self.n["economy"].update(alloy=200, rare=100)
        self.home = str(self.n["home"])

    def research(self, goal="焚天神兵", fork="甲"):
        sovereign.apply(
            self.s, "A", '{"策":"科研","研":"%s","装":"%s"}' % (goal, fork), "复盘", []
        )
        for _ in range(32):
            self.s["turn"] += 1
            technology.advance(self.s, "A", 100)
            if goal in technology.available(self.n):
                return
        self.fail("指定研究未解锁")

    def test_cross_path_projects_use_one_queue_and_both_doctrines_have_an_endgame(self):
        self.research(fork="乙")
        r = self.n["research"]
        self.assertEqual(r["projects"], ["天启", "焚天神兵"])
        self.assertIn("蜂巢母舰", technology.available(self.n))
        self.assertNotIn("泰坦", technology.available(self.n))
        self.assertNotIn("project", self.n["agent"])
        self.assertEqual(r["count"] + len(r["projects"]), self.s["turn"])
        for path, level in {
            "火控": 4,
            "电子": 3,
            "舰工": 6,
            "动力": 4,
            "遗产": 3,
        }.items():
            self.assertEqual(technology.level(self.n, path), level)
        self.assertNotIn("无畏舰", technology.available(self.n))

    def test_research_waits_for_crystals_without_deducting_research_twice(self):
        self.research("无畏舰")
        r = self.n["research"]
        r["projects"].clear()
        r["points"] = 24
        self.n["bank"][2] = 5
        technology.advance(self.s, "A", 0)
        self.assertEqual((r["next"], r["points"], self.n["bank"][2]), ("无畏舰", 24, 5))
        self.n["bank"][2] += 1
        technology.advance(self.s, "A", 0)
        self.assertEqual(
            (r["projects"], r["points"], self.n["bank"][2]), (["无畏舰"], 0, 0)
        )

    def test_route_bill_matches_actual_deductions_with_shared_shipbuilding_levels(self):
        start = technology.shipyard(self.s)["yards"]["A"]["routes"]
        steps, points, crystals = start["焚天神兵"]
        self.assertEqual(steps, 6 + 4 + 3 + 4 + 3 + 2)
        self.assertEqual(start["泰坦"], start["蜂巢母舰"])
        self.research()
        self.assertEqual(self.s["turn"], steps)
        self.assertEqual(self.n["bank"][2], 500 - crystals)
        self.assertEqual(self.n["research"]["points"], steps * 100 - points)
        remaining = technology.shipyard(self.s)["yards"]["A"]["routes"]
        self.assertEqual(list(remaining), ["无畏舰"])

    def test_new_hull_fitting_and_price_match_preview_and_cannot_be_cloned(self):
        with self.assertRaises(world.Invalid):
            technology.construct(self.s, "A", self.home, "天启")
        self.research()
        preview = technology.shipyard(self.s)["yards"]["A"]
        self.assertIn("泰坦", preview["available"])
        stats, alloy, rare = preview["designs"]["焚天神兵"]
        bank = self.n["bank"][:]
        technology.construct(self.s, "A", self.home, "焚天神兵")
        f = self.s["ships"][-1]
        self.assertEqual((f["stats"], f["weapon"]), (stats, "焚天光矛"))
        self.assertEqual(
            self.n["bank"], [bank[0] - sum(stats) // 2, bank[1] - 3, bank[2]]
        )
        self.assertEqual(self.n["economy"]["alloy"], 200 - alloy)
        self.assertEqual(self.n["economy"]["rare"], 100 - rare)
        self.assertNotIn("commission", self.n["agent"])
        self.n["research"]["tree"]["火控"].extend(["同步瞄准", "重力炮"])
        self.assertEqual(f["stats"], stats)
        before = deepcopy(self.s)
        for order in (f"船 {self.home} 焚天神兵", f"造 {self.home} 2 焚天神兵"):
            with self.assertRaises(world.Invalid):
                orders.issue(self.s, "A", order, {})
        self.assertEqual(self.s, before)
        self.s["ships"].remove(f)
        technology.construct(self.s, "A", self.home, "焚天神兵")

    def test_commission_preserves_relief_and_keeps_an_emergency_screen(self):
        self.research()
        self.s["turn"] = 27
        galaxy_age.crisis(self.s)
        galaxy_age.pledge(self.s, "A", 12)
        _, alloy, _ = technology.design(self.n, "焚天神兵")
        self.n["economy"]["alloy"] = alloy

        def choices():
            commands = []
            sovereign.execute(self.s, "A", commands)
            return [v.split()[-1] for v in commands if v.startswith("船 ")]

        self.assertEqual(choices(), [])
        self.s["ships"].remove(world.fleet(self.s, "A")[0])
        self.assertEqual(choices(), ["护卫舰"])
        self.n["economy"]["alloy"] += 12
        self.assertEqual(choices(), ["焚天神兵"])

    def test_capital_weapons_trade_range_for_fire_rate_and_have_counters(self):
        target = dict(id=1, ship="巡洋舰", stats=[4, 4, 4, 3, 1], plating="力场")

        def hit(weapon, distance=7):
            return technology.salvo(dict(weapon=weapon), target, distance, 10, 3)

        self.assertEqual(hit("光束"), (7, 8))
        self.assertEqual(hit("天启脉冲炮"), (11, 8))
        self.assertEqual(hit("蜂群机翼"), (9, 5))
        self.assertEqual(hit("裂界重炮"), (9, 8))
        self.assertEqual(hit("焚天光矛"), (17, 12))
        self.assertEqual(hit("焚天光矛", 6), (3, 12))
        target["ship"] = "无畏舰"
        self.assertEqual(hit("焚天光矛"), (15, 12))
        self.assertEqual(hit("光束", 6), (7, 8))

    def test_tactical_track_preserves_special_weapon_and_impact(self):
        self.research()
        technology.construct(self.s, "A", self.home, "焚天神兵")
        weapon = self.s["ships"][-1]
        other = world.fleet(self.s, "B")[0]
        weapon.update(orbit=[0, 2, 0])
        other.update(at=int(self.home), orbit=[8, 2, 0])
        self.s["ships"] = [weapon, other]
        site = self.s["stars"][int(self.home)]
        site.update(guard=0)
        _, action = tactical.engage(self.s, site)
        firing = next(t for t in action["tracks"] if t["id"] == weapon["id"])
        self.assertEqual(firing["weapon"], "焚天光矛")
        self.assertTrue(
            any(shot[2] == weapon["id"] and shot[-1] > 0 for shot in action["shots"])
        )

    def test_old_save_projects_do_not_leak_into_rules_or_charges(self):
        with patch.object(world, "RULESET", 28):
            s = game()
        n = s["nations"]["A"]
        n["bank"][2] = 999
        n["agent"]["fork"] = "乙"
        for _ in range(65):
            technology.advance(s, "A", 100)
        self.assertNotIn("projects", n["research"])
        before = deepcopy(s)
        preview = technology.shipyard(s)
        self.assertEqual(s, before)
        self.assertEqual(preview["yards"]["A"]["available"], list(technology.STANDARD))
        self.assertIsNone(preview["yards"]["A"]["next"])
        with self.assertRaises(world.Invalid):
            technology.construct(s, "A", str(n["home"]), "蜂巢母舰")
