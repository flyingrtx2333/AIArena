"""Freeze raw simulation frames independently of the local players' choices."""

import hashlib
import json
import random
import unittest

from games.tank import radar, ricochet


def replay_digest(seed):
    rng = random.Random(seed)
    state = ricochet.create(seed, list("ABCD"), 15)
    digest = hashlib.sha256()
    for _ in range(15):
        if state["result"]:
            raise AssertionError("snapshot must exercise all 15 turns")
        actions = {
            s: {"move": rng.choice([None, rng.randrange(360)]),
                "aim": rng.randrange(360), "fire": rng.random() < .28}
            for s in state["seats"]
        }
        state, events = ricochet.step(state, actions)
        # Include ordering, subframes, impacts and the final outcome in the byte contract.
        digest.update(json.dumps([state, events], ensure_ascii=False, separators=(",", ":")).encode())
    return digest.hexdigest()


def rebound():
    state = ricochet.create(442194, list("AB"), 80)
    for ma, aa, mb, ab in [
        (None, 29, 180, 209), (225, 34, 212, 212), (245, 210, 210, None),
        (161, 30, 318, 210), (100, 23, 120, 203),
    ]:
        state, _ = ricochet.step(state, {
            "A": {"move": ma, "aim": aa, "fire": aa is not None},
            "B": {"move": mb, "aim": ab, "fire": ab is not None},
        })
    return state


SNAPSHOTS = {
    1: "93b4ae0f25e70cea3271a752eb0e599044b89e27d5df54121e0b1d110a4ebed2",
    5: "049a4f708a649484e81677379d61f3c202c957a2c5c6d830430f151db512f6f4",
    28: "274fa669d5883302b57274b920e942cc7b817389960ceab282764539f627bf80",
    40: "33531f1333d8664d7a4fe14d0bab661c014a85e852cd20badb7561c8821e2393",
    42: "a28653f6fa3165642e7a1106b656f49ac7d29c8a7e90dc7c2e9b914003ac9c13",
}


class FrameTests(unittest.TestCase):
    def test_ricochet_frames(self):
        self.assertEqual(len(SNAPSHOTS), 5)
        for seed, expected in SNAPSHOTS.items():
            with self.subTest(seed=seed):
                self.assertEqual(replay_digest(seed), expected)

    def test_mirrored_subtick_hits(self):
        for order in ("AB", "BA"):
            state = ricochet.create(1, list(order), 15)
            state["walls"] = state["walls"][:4]
            state["tanks"]["A"].update(x=5.0, y=4.0)
            state["tanks"]["B"].update(x=7.0, y=4.0)
            after, events = ricochet.step(state, {"A": {"aim": 0}, "B": {"aim": 180}})
            self.assertTrue(state["subtick_hits"])
            self.assertEqual({e["seat"] for e in events}, {"A", "B"})
            self.assertEqual(len({e["tick"] for e in events}), 1)
            self.assertFalse(any(t["alive"] for t in after["tanks"].values()))
            self.assertEqual((after["result"], after["winner"]), ("平局", None))

    def test_public_rebound_baseline(self):
        state = rebound()
        self.assertEqual(radar.observe(state, "A").describe(), (
            "在途弹(本回合，未计他车截弹)\n"
            "敌(B)#2 敌弹来向299° 原地不相交，80步最近(0.38,1.16)距0.71\n"
            "远弹 己5 敌3\n"
            "在途弹危险移动角 敌弹 move=214–310°。与在途弹不相交的移动角 0–213,311–359°，"
            "仍可能被新弹击中。按其他车静止估算，不计新弹或提前终局。"
        ))
        self.assertEqual(radar.return_arcs(state, "A", 45), "8–26,133–205")
