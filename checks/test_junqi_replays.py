"""Private Junqi replays follow participants, even after the room is reused."""

import json
import time
import unittest
from types import SimpleNamespace

from games import rooms
from games.junqi import engine


class JunqiReplays(unittest.TestCase):
    def setUp(self):
        self.api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(self.api.db.close)
        self.req = SimpleNamespace(
            server=SimpleNamespace(access=SimpleNamespace(cookie="arena")), headers={}
        )
        self.room = self.api._create(
            {"game": "junqi", "size": 4, "name": "房主"}, "owner", None
        )
        self.rid = self.room["id"]

    def history(self, actor="owner", *frame):
        return self.api.junqi_history(self.req, actor, *frame)

    def manage(self, action):
        return self.api.request(
            self.req, "owner", {"id": self.rid, "action": action}
        )[0]

    def play(self, limit):
        room = self.room
        guests = [rooms._hash("g" * 43), "player:friend", "player:other"]
        for side, identity in zip("BCD", guests):
            room["members"][side] = {"id": identity, "name": side, "ready": True}
        self.api._edit(room, "A", "start", {})
        room["state"]["max_turns"] = limit
        for side in "ABCD":
            self.api._act(
                room, side, {"ticket": room["ticket"] + side, "choice": "deploy"}
            )
            self.api._save(room)
        while True:
            state = room["state"]
            yield state
            if state["result"]:
                return
            side = state["active"]
            src, paths = next(iter(engine.moves(state).items()))
            self.api._act(
                room, side,
                {"ticket": room["ticket"] + side, "choice": f"{src}-{next(iter(paths))}"},
            )
            self.api._save(room)

    def test_whole_match_visibility_and_reuse(self):
        game = self.play(24)
        opening = next(game)
        self.assertEqual(self.history(), [])
        with self.assertRaises(KeyError):
            self.history("owner", -1, 0)
        states = [opening, *game]
        [rec] = self.history()
        mid = rec["id"]
        self.assertLess(mid, 0)
        self.assertEqual((rec["start"], rec["latest"]), (0, 24))
        self.assertEqual(self.manage("read")["replay_id"], mid)
        self.assertNotIn("player:friend", json.dumps(rec))
        for turn, expected in enumerate(states):
            self.assertEqual(self.history("friend", mid, turn)["state"], engine.public_state(expected))
        self.assertEqual(self.history(None), [])
        with self.assertRaises(KeyError):
            self.history("stranger", mid, 1)
        self.req.headers["Cookie"] = f"arena_room_{self.rid}=" + "g" * 43
        self.assertEqual(self.history(None), [rec])
        self.req.headers.clear()
        self.assertNotIn("replay_id", self.manage("reset"))
        self.room = self.api._load(self.rid)
        list(self.play(4))
        self.manage("close")
        second, first = self.history()
        self.assertNotEqual(second["id"], mid)
        self.assertEqual(first, rec)
        self.assertEqual(self.history("owner", mid, 0)["state"], opening)

    def test_reset_drops_unfinished_frames(self):
        next(self.play(24))
        self.manage("reset")
        self.assertEqual(self.history(), [])
        self.assertIsNone(self.api.db.execute("SELECT 1 FROM junqi_frames").fetchone())

    def test_private_photos_do_not_become_replay_assets(self):
        self.room["members"]["A"]["avatar"] = "custom-" + "a" * 32
        game = self.play(2)
        next(game)
        self.room["members"]["C"]["avatar"] = "gemini"
        list(game)
        [rec] = self.history()
        self.assertNotIn("avatar", rec["roomSeats"]["A"])
        self.assertEqual(rec["roomSeats"]["C"]["avatar"], "gemini")
        header = self.api.db.execute("SELECT header FROM junqi_replays").fetchone()[0]
        self.assertNotIn("custom-", header)

    def test_import_only_retained_moves_once(self):
        state = engine.create(21, max_turns=24, human=True)
        state["phase"] = "play"
        while not state["result"]:
            src, paths = next(iter(engine.moves(state).items()))
            state, _ = engine.step(state, {state["active"]: [src, next(iter(paths))]})
        self.room.update(state=state, phase="finished")
        with self.api.db as db:
            db.execute(
                "INSERT INTO rooms VALUES (?,?,?)",
                (self.rid, time.time(), json.dumps(self.room)),
            )
            rooms.import_finished(db)
            rooms.import_finished(db)
        [rec] = self.history()
        self.assertEqual((rec["start"], rec["latest"]), (8, 24))
        self.assertEqual(self.history("owner", rec["id"], 24)["state"], engine.public_state(state))
        with self.assertRaises(KeyError):
            self.history("owner", rec["id"], 7)
        for event in state["log"]:
            before = self.history("owner", rec["id"], event["turn"] - 1)["state"]
            self.assertEqual(before["active"], event["seat"])
            self.assertEqual(before["board"][event["path"][0]][:1], event["seat"])
            self.assertEqual(before["board"][event["path"][-1]][:1], event["enemy"])
