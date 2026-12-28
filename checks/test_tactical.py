"""Spatial combat regression fixtures. No providers, network, or disk archives."""

import json
import unittest
from collections import Counter
from copy import deepcopy
from math import dist
from unittest.mock import patch

from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from aiarena.models import connections
from games.starorbit.tools import counterplay
from games.starorbit.ai import inference as provider
from games.starorbit.ai import strategy
from games.starorbit.simulation.engine import resolve
from games.starorbit.simulation.world import fleet, observe, start


def contact():
    s = start(4)
    s["stars"][2]["owner"] = "B"
    for f in fleet(s, "B")[:4]:
        f["at"] = 2
    observe(s)
    return s


def battle(s):
    return next(e for e in s["events"] if e["kind"] == "battle")


def close_contact(stance):
    s = contact()
    s["ships"] = fleet(s, "A")[:2] + fleet(s, "B")[:2]
    points = [[10, 2, 0], [10, 2, 3], [13, 2, 1], [13, 2, 4]]
    for f, point in zip(s["ships"], points, strict=True):
        f.update(at=2, orbit=point)
        if f["of"] == "A":
            f["tactic"] = stance
    return s


class SpatialCombat(unittest.TestCase):
    def test_focus_splits_a_lethal_salvo_without_rewriting_history(self):
        s = close_contact("集火")
        s["ships"][2]["hp"] = 1
        old = battle(resolve(dict(s, ruleset=8), {}))["action"]
        day = resolve(s, {})
        new = battle(day)["action"]
        self.assertEqual(day, resolve(json.loads(json.dumps(s)), {}))
        self.assertNotIn("cues", old)
        self.assertEqual(old["shots"][:2], [[1, 2, 1, 6, 1], [1, 2, 2, 6, 0]])
        self.assertEqual(new["cues"], [[1, 2, "转火", 7]])
        self.assertEqual(new["shots"][:2], [[1, 2, 1, 6, 1], [1, 2, 2, 7, 3]])
        # Both in-range and hostile are necessary for the second shot.
        s["ships"][3]["orbit"] = [19, 2, 4]
        data = battle(resolve(s, {}))["action"]
        self.assertFalse(any(t == 1 and k == 2 for t, _, k, _, _ in data["shots"]))

    def test_defender_needs_a_live_escort_to_fall_back(self):
        s = close_contact("防御")
        s["ships"][0]["hp"] = 5
        old = battle(resolve(dict(s, ruleset=8), {}))["action"]
        new = battle(resolve(s, {}))["action"]
        self.assertIn([1, 1, "后撤", 2], new["cues"])
        self.assertNotEqual(new["tracks"][0]["path"][3], old["tracks"][0]["path"][3])
        del s["ships"][1]
        self.assertNotIn("cues", battle(resolve(s, {}))["action"])

    def test_tactical_counterplay_is_read_only_and_changes_real_losses(self):
        s = contact()
        config = {
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "style": "quality",
            "limit": 256,
        }
        saved = {
            "command": {
                c: {"text": "进 1 2 3 突击" if c == "A" else "待"} for c in "ABCD"
            }
        }
        day, trace = brain.turn(s, config, None, saved=saved)
        frame = {"state": day, "trace": trace}
        frozen = deepcopy((s, frame))
        baseline = counterplay.variants(s, frame, "A", 0, 2)
        self.assertEqual(baseline["actual"], baseline["variants"][2])
        guard = counterplay.variants(s, frame, "A", 0, 2, "防御")
        self.assertEqual(guard["actual"], baseline["actual"])
        self.assertEqual((guard["original_tactic"], guard["tactic"]), ("突击", "防御"))
        self.assertEqual(guard["actual"]["lost"], 2)
        self.assertEqual(
            (guard["variants"][2]["lost"], guard["variants"][2]["other"]), (0, 2)
        )
        with self.assertRaisesRegex(ValueError, "战术"):
            counterplay.variants(s, frame, "A", 0, 2, "待")
        self.assertEqual((s, frame), frozen)

    def test_same_three_against_four_can_reverse_the_outcome(self):
        s = contact()
        before = deepcopy(s)
        strike = resolve(s, {"A": ["进 1 2 3 突击"]})
        guard = resolve(s, {"A": ["进 1 2 3 防御"]})
        self.assertEqual(before, s)
        self.assertEqual(battle(strike)["forces"], {"A": 3, "B": 4})
        self.assertEqual(battle(strike)["forces"], battle(guard)["forces"])
        self.assertEqual(battle(guard)["lost"], {"B": 2})
        self.assertFalse(fleet(resolve(strike, {}), "A", 2))
        day2 = resolve(guard, {})
        self.assertEqual(day2["stars"][2]["owner"], "A")
        self.assertEqual(len(fleet(day2, "A", 2)), 2)
        self.assertFalse(fleet(day2, "B", 2))
        self.assertFalse(any(f.get("orbit") for f in fleet(day2, at=2)))

    def test_damage_matches_paths_and_log_exactly(self):
        s = contact()
        s["stars"][2]["guard"] = 7
        orders = {"A": ["进 1 2 5 突击"], "B": ["守 2 集火"]}
        day = resolve(s, orders)
        self.assertEqual(day, resolve(json.loads(json.dumps(s)), orders))
        e = battle(day)
        data = e["action"]
        tracks = {t["id"]: t for t in data["tracks"]}
        self.assertIn(0, tracks)
        self.assertLessEqual(data["steps"], 64)
        self.assertTrue(data["shots"])
        hp = {k: a["hp"] for k, a in tracks.items()}
        dead = Counter()
        for launch, hit, src, dst, damage in data["shots"]:
            self.assertLess(launch, hit)
            self.assertLessEqual(hit, data["steps"])
            a, b = tracks[src], tracks[dst]
            self.assertNotEqual(a["of"], b["of"])
            self.assertLessEqual(launch, a.get("death", 64))
            self.assertLessEqual(launch, b.get("death", 64))
            self.assertLessEqual(
                dist(a["path"][launch if src else 0], b["path"][launch if dst else 0]),
                5.8 + 2.65 * (a["stats"][3] - 1),
            )
            hp[dst] -= damage
            self.assertGreaterEqual(hp[dst], 0)
            if not hp[dst] and damage:
                self.assertEqual(hit, b["death"])
                if dst:
                    dead[b["of"]] += 1
        self.assertEqual(dict(dead), e["lost"])
        self.assertTrue(all(t["src"] == 1 for t in tracks.values() if t["of"] == "A"))
        for f in fleet(day, "A", 2):
            self.assertEqual(f["hp"], hp[f["id"]])

    def test_continuity_and_new_local_orders(self):
        first = resolve(contact(), {"A": ["进 1 2 3 防御"]})
        previous = {a["id"]: a["path"][-1] for a in battle(first)["action"]["tracks"]}
        self.assertIn("交战中", cabinet.chart(first, "A"))
        self.assertFalse(strategy.preflight(first, "A", ["守 2 集火"]))
        self.assertTrue(strategy.preflight(first, "C", ["守 2 集火"]))
        cmd = brain.parse(first, "A", {"text": "守 2 集火"})[0]
        self.assertEqual(cmd, ["守 2 集火"])
        second = resolve(first, {"A": cmd})
        for t in battle(second)["action"]["tracks"]:
            self.assertEqual(t["path"][0], previous[t["id"]])
            if t["of"] == "A":
                self.assertEqual(t["tactic"], "集火")
        self.assertNotIn("path", cabinet.packet(first, "C"))
        # Leaving the system clears local coordinates, even if the enemy leaves too.
        away = resolve(first, {"A": ["进 2 1 3"]})
        self.assertFalse(any("orbit" in f for f in away["ships"]))

    def test_mutual_kills_and_protected_ships(self):
        s = contact()
        s["ships"] = [fleet(s, c)[0] for c in "ABC"]
        for f in s["ships"]:
            f.update(at=2, hp=1)
        s["pacts"] = {"AC": "通", "BC": "通"}
        s["ships"][0]["orbit"] = [8, 2, 0]
        s["ships"][1]["orbit"] = [12, 2, 0]
        day = resolve(s, {})
        e = battle(day)
        self.assertEqual(e["lost"], {"A": 1, "B": 1})
        shots = e["action"]["shots"]
        self.assertEqual(len(shots), 2)
        self.assertEqual(shots[0][1], shots[1][1])
        self.assertTrue(all(fleet(day, c) == [] for c in "AB"))
        self.assertEqual(len(fleet(day, "C")), 1)

    def test_older_archives_use_original_rules(self):
        s = contact()
        s["ruleset"] = 7
        old = resolve(s, {"A": ["进 1 2 3 防御"]})
        self.assertNotIn("action", battle(old))
        self.assertFalse(any("orbit" in f for f in old["ships"]))
        self.assertNotIn("守 星号", cabinet.request(s, "A")["messages"][0]["content"])


class CommandBudget(unittest.TestCase):
    def test_routes_and_orders_survive_compaction(self):
        s = contact()
        compact = cabinet.request(s, "A")
        old = cabinet.request(dict(s, ruleset=8), "A")

        def routes(req):
            props = req["tools"][0]["function"]["parameters"]["properties"]
            return props["moves"]["items"]["properties"]["route"]["enum"]

        self.assertEqual(routes(compact), routes(old))
        self.assertIn("1>2", routes(compact))
        self.assertLess(
            len(json.dumps(compact, ensure_ascii=False).encode()),
            len(json.dumps(old, ensure_ascii=False).encode()),
        )
        self.assertNotIn("→2,3,5,6", compact["messages"][1]["content"])
        s["truces"]["AB"] = {"until": 3}
        limited = cabinet.request(s, "A")
        self.assertNotIn("1>2", routes(limited))
        self.assertIn("→2,3,5,6", limited["messages"][1]["content"])

    def test_tactical_detail_never_changes_request(self):
        day = resolve(contact(), {"A": ["进 1 2 4 集火"]})
        expected = {c: cabinet.request(day, c) for c in "ABC"}
        battle(day)["action"] = {
            "shots": ["private"] * 1000,
            "cues": [[2, 1, "转火", 9]],
        }
        for c in "ABC":
            self.assertEqual(cabinet.request(day, c), expected[c])

    def test_schema_fallback_keeps_routes(self):
        q = cabinet.request(contact(), "A")
        sample = {"choices": [{"finish_reason": "stop", "message": {"content": "待"}}]}
        with patch.object(
            connections,
            "call",
            side_effect=[connections.PlatformError("http", "unsupported", 400), sample],
        ) as call:
            connections.chat(
                "openai",
                "",
                "test-model",
                "",
                512,
                messages=q["messages"],
                tools=q["tools"],
            )
        fallback = call.call_args.args[2]
        self.assertNotIn("tools", fallback)
        self.assertIn("1>2", fallback["messages"][0]["content"])
        self.assertNotIn("1>2", q["messages"][0]["content"])

    def test_auto_caps_apply_before_reservation_and_dispatch(self):
        ai = provider.Inference()
        ai.style = "quality"
        ai.compact_campaign = True
        opts = {"mode": "auto", "budget": 4096, "effort": "low"}
        with (
            patch("aiarena.models.connections.settings", return_value=opts),
            patch("games.starorbit.ai.inference.remote", return_value={"text": "待"}) as run,
        ):
            for model in ("openai|gpt-6-luna", "gemini|models/gemini-3.5-flash-lite"):
                for ai.phase, cap in [
                    ("command", 1024),
                    ("retry", 192),
                    ("confirm", 128),
                ]:
                    self.assertEqual(ai.options(model)["budget"], cap)
                    day = ai.batch({"A": "待"}, {"A": model}, 72, {})
                    self.assertEqual(run.call_args.args[2], cap)
                    self.assertEqual(day["A"]["diagnostics"]["budget"], cap)
            ai.phase = "command"
            self.assertEqual(ai.options("lan|sample")["budget"], 4096)
            opts["budget"] = 256
            self.assertEqual(ai.options(model)["budget"], 256)
            opts.update(budget=4096, mode="on")
            self.assertEqual(ai.options(model)["budget"], 4096)
            opts["mode"] = "auto"
            ai.compact_campaign = False
            self.assertEqual(ai.options(model)["budget"], 4096)
