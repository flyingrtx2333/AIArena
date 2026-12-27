"""Human councils survive room reuse without opening other seats' private journals."""
import json
import time
import unittest
from types import SimpleNamespace

from games import rooms
from games.mafia import engine, replays


class CouncilReplays(unittest.TestCase):
    def setUp(self):
        self.api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(self.api.db.close)
        self.req = SimpleNamespace(
            server=SimpleNamespace(access=SimpleNamespace(cookie="arena")), headers={}
        )
        self.room = self.api._create({"game": "mafia", "size": 6, "name": "北风"}, "host", None)
        state = engine.new_state(9, max_days=1)
        for s in state["seats"][1:]:
            self.room["members"][s] = {"id": "player:" + s, "name": "玩家" + s, "ready": True}
        self.room["members"]["F"]["id"] = rooms._hash("g" * 43)
        wolves = engine.alive_seats(state, role="wolf")
        seer = engine.alive_seats(state, role="seer")[0]
        witch = engine.alive_seats(state, role="witch")[0]
        victim = engine.alive_seats(state, role="villager")[0]
        self.wolves, self.victim, self.seer = wolves, victim, seer
        self.states = [state]
        actions = {w: {"target": victim} for w in wolves}
        actions[seer] = {"target": wolves[0]}
        actions[witch] = {"action": "save"}
        state, _ = engine.step_night(state, actions)
        self.states.append(state)
        state, _ = engine.step_day_speech(state, [{"seat": victim, "speech": "请解释刚才的投票"}])
        self.states.append(state)
        state, _ = engine.step_day_vote(state, {s: {"target": victim} for s in state["seats"]})
        self.states.append(state)
        self.assertTrue(state["result"])
        self.room.update(phase="finished", state=state)

    def history(self, actor, *frame):
        return self.api.room_history("mafia", self.req, actor, *frame)

    def test_private_projection_and_reset(self):
        for st in self.states[1:]:
            replays.checkpoint(self.room, st)
        self.api._save(self.room)
        mid = self.room["replay_id"]
        self.assertLess(mid, 0)
        self.assertEqual(self.history("owner"), [])
        self.assertEqual(self.history(None), [])
        self.assertEqual(self.history("stranger"), [])
        with self.assertRaises(KeyError):
            self.history("owner", mid, 1)
        for turn in (-1, 4):
            with self.assertRaises(KeyError):
                self.history("host", mid, turn)
        self.req.headers["Cookie"] = "arena_room_" + self.room["id"] + "=" + "g" * 43
        for s in "ABCDEF":
            actor = "host" if s == "A" else None if s == "F" else s
            [item] = self.history(actor)
            self.assertEqual((item["me"], item["id"]), (s, mid))
            for turn, st in enumerate(self.states):
                expected = rooms._view(dict(self.room, state=st), s)["state"]
                view = self.history(actor, mid, turn)["state"]
                for key in ("phase", "day", "players", "log", "potions", "result", "notebooks"):
                    self.assertEqual(view[key], expected[key], (s, turn, key))
                for field in ("ticket", "_agency", "seer_checks", "seed", "answers", "members"):
                    self.assertNotIn(field, view)
                    self.assertNotIn(field, item)
        rooms._lobby(self.room)
        self.assertNotIn("council_turns", self.room)
        self.assertNotIn("replay_id", self.room)
        self.api._save(self.room)
        self.assertEqual(self.history("host", mid, 2)["state"]["last_speeches"][0]["seat"], self.victim)
        self.assertEqual(self.history("host", mid, 3)["state"]["last_votes"], self.states[-1]["last_votes"])

    def test_closing_one_of_two_rooms_keeps_the_private_replay(self):
        for st in self.states[1:]:
            replays.checkpoint(self.room, st)
        self.api._save(self.room)
        mid = self.room["replay_id"]
        member = {"id": "host", "name": "北风", "avatar": "gemini"}

        def send(action, **kwargs):
            return self.api.request(self.req, "spectator", dict(action=action, **kwargs), member)[0]

        other = send("create", game="mafia", size=8)
        finished = next(r for r in send("index")["rooms"] if r["phase"] == "finished")
        send("close", id=finished["id"], closeVersion=finished["closeVersion"])
        self.assertEqual([r["id"] for r in send("index")["rooms"]], [other["id"]])
        self.assertEqual(send("read", id=other["id"])["ticket"], other["ticket"])
        self.assertEqual(self.history("host", mid, 3)["state"]["last_votes"], self.states[-1]["last_votes"])
        self.assertEqual(self.history("B")[0]["me"], "B")
        self.assertEqual(self.history("B", mid, 1)["state"]["phase"], self.states[1]["phase"])
        self.assertEqual(self.history("stranger"), [])

    def test_import_once_before_expiry(self):
        db = self.api.db
        end = int(time.time()) - 2 * rooms.TTL
        db.execute("INSERT INTO rooms VALUES (?,?,?)", (self.room["id"], end, json.dumps(self.room)))
        rooms.import_finished(db)
        rooms.import_finished(db)
        db.execute("DELETE FROM rooms")
        [item] = self.history("host")
        self.assertEqual(item["created"], end)
        for turn, st in enumerate(self.states):
            result = self.history("host", item["id"], turn)["state"]
            self.assertEqual(result["phase"], st["phase"])
            self.assertEqual(result["players"][self.victim]["alive"], turn < 3)
            self.assertEqual(bool(result["result"]), turn == 3)
        self.assertEqual(self.api.junqi_history(self.req, "host"), [])


if __name__ == "__main__":
    unittest.main()
