"""Integration checks for turn ordering, archived stories, decision visibility and effects."""

import json
import unittest
from copy import deepcopy

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import engine
from games.starorbit.simulation import incidents
from games.starorbit.tools import skirmish
from games.starorbit.ai import strategy
from games.starorbit.simulation import tactical
from games.starorbit.simulation import world


def game(seed=17):
    return world.start(seed, {"models": dict.fromkeys("ABCD", "电脑"), "width": 4})


def story(topic, at=2):
    s = game()
    s["next_story"] = 99
    x = s["stars"][at]
    x["owner"] = "A"
    incidents.open_story(s, x, topic, "潮汐议会")
    return s


def play(s, *orders):
    for order in orders:
        s = engine.resolve(s, {"A": [order] if order else []})
        assert not any(e["kind"] == "invalid" for e in s["events"])
    return s


class Stories(unittest.TestCase):
    def test_same_orders_cover_buys_one_more_day_in_sol(self):
        s = dict(game(5), ruleset=21)  # Recorded approach to Sol before lane interceptions.
        for _ in range(3):
            s, _ = skirmish.step(s)
        self.assertEqual((s["incidents"][0]["topic"], s["incidents"][0]["at"]), ("meteor", 9))
        day, trace = skirmish.step(s)
        orders = {c: t["orders"] for c, t in trace.items()}
        archived = json.loads(json.dumps(s))
        self.assertEqual(engine.resolve(archived, orders), day)
        # No new rolls, new decisions or different damage rules in the comparison.
        archived["incidents"][0].pop("field")
        baseline = engine.resolve(archived, orders)
        self.assertEqual((baseline["stars"][9]["owner"], day["stars"][9]["owner"]), ("D", "B"))
        before, after = [next(e for e in frame["events"] if e["at"] == 9 and e["kind"] == "battle")
                         for frame in (baseline, day)]
        self.assertEqual(before["forces"], after["forces"])
        self.assertEqual((before["lost"], after["lost"]), ({"B": 2, "D": 1}, {"B": 1, "D": 1}))
        field = after["action"]["field"]
        self.assertEqual([h["delta"] for h in field["hits"]], [-1, -1])
        for h in field["hits"]:
            self.assertTrue(any(shot[1:4] == [h["tick"], h["src"], h["dst"]]
                                for shot in after["action"]["shots"]))
        for a in after["action"]["tracks"]:
            left = a["hp"] - sum(d for _, _, _, j, d in after["action"]["shots"] if j == a["id"])
            self.assertEqual(left == 0, "death" in a)

    def test_terrain_requires_the_right_manoeuvre_and_never_stacks(self):
        shooter = dict(id=1, of="A", src=1, tactic="突击")
        target = dict(id=6, of="B", tactic="防御")
        for key, delta in (("cover", -2), ("sling", 2), ("echo", 2)):
            used = set()
            args = (key, shooter, target, 3, 10, 3, {"A"}, used)
            self.assertEqual(tactical.field_hit(*args), delta)
            self.assertEqual(tactical.field_hit(*args), 0)
        self.assertEqual(tactical.field_hit("echo", shooter, target, 3, 10, 3, set(), set()), 0)
        self.assertEqual(tactical.field_hit("sling", dict(shooter, src=None), target, 3, 10, 3, set(), set()), 0)
        self.assertEqual(tactical.field_hit("rescue", shooter, target, 2, 2, 3, set(), set()), -1)
        self.assertEqual(tactical.field_hit("rescue", shooter, target, 2, 2, 4, set(), set()), 0)
        self.assertEqual(tactical.field_hit("cover", shooter, target, 1, 1, 5, set(), set()), 0)
        self.assertEqual(tactical.field_hit("sling", shooter, dict(target, id=0), 2, 9, 2, set(), set()), 0)

    def test_forward_intel_expires_and_legacy_frame_is_unchanged(self):
        s = game()
        s["turn"] = 2
        world.new_ship(s, "B", 1, "标准", world.BASE)
        world.observe(s)
        world.emit(s, "battle", "交火", "A", 1)
        incidents.forecast(s)
        e = s["front_event"]
        self.assertEqual(e["due"], 3)
        for c in "AB":
            self.assertIn(e["title"], cabinet.packet(s, c))
            self.assertIn(e["title"], agent._empire_state(s, c)["battlefield"])
        self.assertFalse(incidents.battle_brief(s, "D"))
        old = engine.resolve(dict(s, ruleset=18), {})
        today = engine.resolve(s, {})
        self.assertNotIn("front_event", today)
        for state, expected in ((old, False), (today, True)):
            action = next(v["action"] for v in state["events"] if v["kind"] == "battle")
            self.assertEqual("field" in action, expected)

    def test_deterministic_day_three_and_restored_frames(self):
        premieres = set()
        for seed in range(1, 8):
            s = play(game(seed), "", "")
            self.assertFalse(s.get("incidents"))
            before = deepcopy(s)
            a = play(s, "")
            b = play(json.loads(json.dumps(s)), "")
            self.assertEqual(s, before)
            self.assertEqual(a, b)
            self.assertEqual(len(a["incidents"]), 1)
            e = a["incidents"][0]
            premieres.add(e["topic"])
            self.assertEqual(e["due"], 5)
            self.assertTrue(e["at"])
        self.assertEqual(premieres, {"meteor", "signal"})

    def test_impact_interception_evacuation_and_recovery(self):
        s = story("meteor")
        x = s["stars"][2]
        x["links"].append(1)
        s["stars"][1]["links"].append(2)
        hit = play(s, "", "")
        self.assertEqual(hit["stars"][2]["shutdown"], 3)
        self.assertIn("陨石撞击", hit["events"][-1]["text"])
        off = play(hit, "")
        back = play(off, "")
        self.assertEqual(back["nations"]["A"]["income"][0] - off["nations"]["A"]["income"][0], x["prod"][0])
        saved = play(s, "", "治 2 民生")
        self.assertEqual(saved["stars"][2]["shutdown"], 2)
        safe = play(s, "", "造 2 2")
        self.assertNotIn("shutdown", safe["stars"][2])
        self.assertIn("拦截成功", safe["events"][-1]["text"])
        self.assertEqual(len(world.fleet(safe, "A", 2)), 2)

    def test_unrest_context_secession_and_last_home_protection(self):
        s = story("revolt")
        self.assertIsNone(play(s, "", "")["stars"][2]["owner"])
        calm = play(s, "治 2 民生", "")
        self.assertEqual(calm["stars"][2]["owner"], "A")
        self.assertEqual(calm["stars"][2]["morale"], 100)
        armed = play(s, "造 2 2", "")
        self.assertEqual(armed["stars"][2]["owner"], "A")
        self.assertEqual(armed["stars"][2]["shutdown"], 2)
        s["stars"][1]["owner"] = None
        s["ships"] = [f for f in s["ships"] if f["of"] != "A"]
        saved = play(s, "", "")
        self.assertEqual(world.owned(saved, "A"), [2])
        self.assertFalse(saved["nations"]["A"]["dead"])
        self.assertFalse(incidents.eligible(saved, saved["stars"][2], "revolt"))
        s = game()
        x = s["stars"][2]
        x.update(owner="A", linked=True)
        self.assertFalse(incidents.eligible(s, x, "revolt"))
        x["morale"] = 23
        self.assertTrue(incidents.eligible(s, x, "revolt"))

    def test_paid_scan_persists_for_one_stage_only(self):
        s = story("signal", 1)
        scanned = play(s, "探 1")
        self.assertTrue(incidents.pending(scanned, "A")["scanned"])
        self.assertFalse(scanned["nations"]["A"]["scans"])
        response = play(json.loads(json.dumps(scanned)), "")
        e = incidents.pending(response, "A")
        self.assertEqual(e["topic"], "contact")
        self.assertIn("潮汐议会", e["story"])
        self.assertFalse(e.get("scanned"))
        silent = play(response, "", "")
        exchange = play(response, "", "探 1")
        station = play(response, "治 1 民生", "")
        self.assertFalse(silent["stars"][1].get("landmark"))
        self.assertEqual(exchange["nations"]["A"]["bank"][2] - silent["nations"]["A"]["bank"][2], 5)
        self.assertEqual(station["stars"][1]["landmark"]["bonus"], [0, 0, 1])
        self.assertEqual(station["nations"]["A"]["income"][2], silent["nations"]["A"]["income"][2] + 1)
        self.assertFalse(station["nations"]["A"].get("branches"))
        self.assertIsNone(station["result"])

    def test_changed_owner_does_not_inherit_an_unavoidable_disaster(self):
        s = play(story("meteor"), "")
        s["stars"][2]["owner"] = "B"
        s = play(s, "")
        self.assertEqual(s["events"][-1]["phase"], "transfer")
        self.assertEqual(incidents.pending(s, "B")["due"], s["turn"] + 1)
        self.assertIsNone(incidents.pending(s, "A"))
        self.assertNotIn("shutdown", s["stars"][2])
        saved = engine.resolve(s, {"B": ["造 2 2"]})
        self.assertIn("拦截成功", saved["events"][-1]["text"])
        s["stars"][2]["owner"] = "C"
        self.assertEqual(play(s, "")["events"][-1]["phase"], "closed")

    def test_archaeology_trade_refugees_power_and_repair(self):
        s = play(story("ruins"), "探 2", "")
        self.assertEqual(incidents.pending(s, "A")["topic"], "vault")
        self.assertIn("图谱", play(s, "治 2 科研", "")["events"][-1]["text"])
        s = play(story("market"), "", "治 2 贸易")
        self.assertEqual(s["stars"][2]["landmark"]["bonus"], [0, 2, 0])
        s = play(story("refugees"), "", "治 2 民生")
        self.assertEqual(s["stars"][2]["population"], 3)
        s = play(story("flare"), "", "探 2")
        self.assertIn("蓄能", s["events"][-1]["text"])
        s = story("yard", 1)
        s["ships"][0]["hp"] = 1
        self.assertEqual(play(s, "", "")["ships"][0]["hp"], 15)

    def test_late_capture_cannot_push_contact_beyond_the_deadline(self):
        s = story("signal")
        s["turn"] = 33
        s["incidents"][0].update(start=32, due=34)
        s["stars"][2]["owner"] = "B"
        self.assertFalse(play(s, "")["incidents"])

    def test_fog_and_owner_only_wake_and_orders(self):
        s = story("signal", 1)
        s["turn"] = 1
        e = s["incidents"][0]
        e["start"] = 1
        for c in "AB":
            s["nations"][c]["standing"] = {"issued": 1, "days": [["待"]], "conditions": []}
        self.assertIn("前超光速", strategy.wake(s, "A"))
        self.assertFalse(engine.visible(s, "B", s["events"][0]))
        self.assertNotIn("前超光速", cabinet.packet(s, "B"))
        self.assertNotIn("incident", agent._empire_state(s, "B"))
        self.assertIn("探 1", agent._empire_state(s, "A")["incident"])
        self.assertIn("探 1", cabinet.request(s, "A", target=150000)["messages"][1]["content"])
        self.assertIn("探 1", brain.brief(s, "A"))
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 200))

    def test_offline_exhibition_is_bounded_and_has_followups(self):
        s = game(4)
        found = set()
        while not s["result"]:
            s, _ = skirmish.step(s)
            events = s.get("incidents", [])
            self.assertLessEqual(len(events), 2)
            self.assertEqual(len({e["c"] for e in events}), len(events))
            self.assertTrue(all(e["due"] <= s["deadline"] for e in events))
            self.assertTrue(all(min(n["bank"]) >= 0 for n in s["nations"].values()))
            found.update(e["topic"] for e in s["events"] if e.get("phase") == "resolved")
        self.assertTrue({"contact", "meteor", "revolt"} <= found)
        self.assertLessEqual(s["turn"], s["deadline"])
