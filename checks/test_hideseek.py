"""3D warehouse dynamics, fair observations and replay contracts. No model calls."""

import gzip
import json
import math
import unittest
from copy import deepcopy

from games.hideseek import bots, engine
from games.hideseek.runner import EXHIBITION


def first(x=None, z=None, action="", target=""):
    cmd = dict(action=action, target=target)
    if x is not None:
        cmd.update(x=x, z=z)
    return {"moves": [cmd, "wait"]}


def obj(state, key):
    return next(o for o in state["objects"] if o["id"] == key)


def active():
    board = engine.create(5, ["A", "B"], 60)
    board["turn"] = board["prep"]
    return board


class HideSeek(unittest.TestCase):
    def test_recorded_exhibition_is_the_live_physics_run(self):
        recording = json.loads(gzip.decompress(EXHIBITION.read_bytes()))
        board = engine.create(5, ["A", "B"], 60)
        self.assertTrue(45 <= len(recording) <= 60)
        for state, events in recording:
            moves = {s: engine.bot(board, s) for s in board["seats"]}
            board, actual = engine.step(board, moves)
            self.assertEqual(actual, events)
            self.assertEqual(board, state["board"])
        self.assertTrue(board["result"])
        self.assertEqual(board["players"]["A"]["boxes"], 2)
        self.assertGreater(math.dist(*((u["x"], u["z"]) for u in board["units"][::2])), .95)

    def test_grip_stops_at_a_solid_wall(self):
        board = active()
        for _ in range(4):
            board, _ = engine.step(board, {"A": first(19, 3.5, "grab", "C1")})
        crate = obj(board, "C1")
        self.assertLess(crate["x"] + crate["w"]/2, 9.75)
        self.assertLess(board["units"][0]["x"], crate["x"])

    def test_action_validation(self):
        for malformed in ({}, None, {"moves": ["wait"]}, {"moves": ["wait", "jump"]},
                          first(float("nan"), 1), first(True, 3), first(2, None),
                          first(action="teleport"), first(action="grab", target={}),
                          dict(first(1, 2), enemy=True)):
            self.assertFalse(engine.validate(malformed))
        self.assertTrue(engine.validate(first(8, 6, "grab", "C1")))
        self.assertTrue(engine.validate(first(action="lock")))
        self.assertTrue(engine.validate({"moves": ["wait", "wait"]}))

    def test_observations_do_not_expose_unseen_changes(self):
        board = active()
        before = engine.view(board, "B")
        board["units"][0].update(x=3.1, z=3.1, grip="C1")
        obj(board, "C1").update(x=4.6, z=3.1)
        self.assertEqual(engine.view(board, "B"), before)
        self.assertEqual(engine.bot(board, "B"), bots.decide(before))
        before["team"][0]["x"] = 200
        obj(before, "W2")["x"] = 300
        self.assertNotEqual(board["units"][2]["x"], 200)
        self.assertNotEqual(obj(board, "W2")["x"], 300)

    def test_preparation_freezes_seekers_and_hides_construction(self):
        board = engine.create(5, ["A", "B"], 60)
        original = deepcopy(board)
        moved, _ = engine.step(board, {"A": first(8, 6, "grab", "C1"), "B": first(0, 0)})
        self.assertEqual(board, original)
        self.assertAlmostEqual(moved["units"][2]["x"], 28, delta=.02)
        self.assertGreater(obj(moved, "C1")["x"], obj(board, "C1")["x"] + .5)
        blind, builder = engine.view(moved, "B"), engine.view(moved, "A")
        self.assertFalse(blind["enemies"] or blind["lastSeen"])
        self.assertFalse(obj(blind, "C1")["observed"])
        self.assertEqual(obj(blind, "C1")["x"], 7)
        self.assertTrue(obj(builder, "C1")["observed"])
        self.assertEqual(obj(builder, "C1")["x"], obj(moved, "C1")["x"])

    def test_lock_ownership(self):
        board = active()
        board, _ = engine.step(board, {"A": first(7.3, 6, "grab", "C1")})
        self.assertEqual(board["units"][0]["grip"], "C1")
        board, _ = engine.step(board, {"A": first(action="lock", target="C1")})
        self.assertEqual(board["units"][0]["grip"], "")
        self.assertEqual(obj(board, "C1")["lock"], "A")
        x = obj(board, "C1")["x"]
        board["units"][2].update(x=x + 1.55, z=6)
        board, _ = engine.step(board, {"B": first(action="unlock", target="C1")})
        self.assertEqual(obj(board, "C1")["lock"], "A")
        board, _ = engine.step(board, {"B": first(16, 6, "grab", "C1")})
        self.assertEqual(board["units"][2]["grip"], "")
        self.assertAlmostEqual(obj(board, "C1")["x"], x, delta=.02)
        board, _ = engine.step(board, {"A": first(action="unlock", target="C1")})
        self.assertEqual(obj(board, "C1")["lock"], "")

    def test_cover_blocks_sight_and_contact_captures(self):
        board = active()
        board["units"][0].update(x=25, z=2)
        board["units"][2].update(x=29.5, z=2)
        visible, _ = engine.step(board, {})
        self.assertEqual([u["id"] for u in engine.view(visible, "B")["enemies"]], ["A1"])
        obj(visible, "C3").update(x=27.3, z=2)
        visible["units"][0]["x"] = 24
        hidden, _ = engine.step(visible, {})
        fog = engine.view(hidden, "B")
        self.assertFalse(fog["enemies"])
        self.assertAlmostEqual(fog["lastSeen"][0]["x"], 25, delta=.02)
        for _ in range(5):
            hidden, _ = engine.step(hidden, {})
        self.assertFalse(engine.view(hidden, "B")["lastSeen"])
        board["units"][2]["x"] = 26.2
        caught, _ = engine.step(board, {})
        self.assertTrue(caught["units"][0]["caught"])
        self.assertEqual(caught["players"]["B"]["score"], 1)
        self.assertFalse(caught["result"])

    def test_walls_and_replay_samples(self):
        board = active()
        for _ in range(3):
            board, _ = engine.step(board, {"A": first(0, 6)})
            self.assertEqual(len(board["samples"]), 10)
            for frame in board["samples"]:
                self.assertEqual(len(frame), 4 + sum(o["kind"] != "wall" for o in board["objects"]))
                self.assertGreater(frame[0][0], 2.65)
        self.assertLess(board["units"][0]["x"], 3.1)
        self.assertAlmostEqual(board["samples"][-1][0][0], board["units"][0]["x"], delta=.02)

    def test_same_map_roles_ramp_crossing_and_capture(self):
        # Compare role trajectories, never assume a fixed seat is the seeker.
        histories = []
        for seats in (["H", "C"], ["C", "H"]):
            board = engine.create(5, seats, 60)
            history = []
            while not board["result"]:
                moves = {s: engine.bot(board, s) for s in seats}
                for order in moves.values():
                    self.assertTrue(engine.validate(order))
                board, _ = engine.step(board, moves)
                history.extend([frame[i][:3] for i in range(4)] for frame in board["samples"])
            histories.append(history)
            hide, seek = seats
            self.assertEqual(obj(board, "C1")["lock"], hide)
            self.assertAlmostEqual(obj(board, "C1")["x"], 10, delta=.2)
            self.assertEqual(obj(board, "R1")["lock"], seek)
            self.assertEqual(obj(board, "R2")["lock"], hide)
            for i in (1, 2, 3):
                peak = max(range(len(history)), key=lambda t: history[t][i][1])
                self.assertGreater(history[peak][i][1], 2)
                self.assertTrue(any(frame[i][1] < .1 and (frame[i][0] > 18 if i == 1 else frame[i][0] < 9.2)
                                    for frame in history[peak + 1:]))
            self.assertEqual(board["winner"], seek)
            self.assertTrue(all(u["caught"] for u in board["units"][:2]))
            self.assertIn("越障", engine.report(board, seek))
        self.assertEqual(histories[0], histories[1])

    def test_survival_on_timeout(self):
        board = active()
        board["turn"] = board["max_turns"] - 1
        ended, _ = engine.step(board, {"A": {}, "B": {}})
        self.assertEqual(ended["winner"], "A")
        self.assertEqual(ended["players"]["A"]["score"], 2)
        self.assertTrue(ended["result"])
