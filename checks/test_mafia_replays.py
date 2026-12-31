"""Human councils survive room reuse without opening other seats' private journals."""
import json
import time
import unittest
import zlib
from types import SimpleNamespace

from aiarena.rooms import service as rooms
from games.mafia import engine, player, replays, room
from copy import deepcopy


class CouncilReplays(unittest.TestCase):
    def setUp(self):
        self.api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(self.api.db.close)
        self.req = SimpleNamespace(
            server=SimpleNamespace(access=SimpleNamespace(cookie="arena")), headers={}
        )
        self.room = self.api._create({"game": "mafia", "size": 6, "name": "北风"}, "host", None)
        state = engine.standard(9, lineup={"wolves": 2, "villagers": 1, "specials": ["seer", "witch", "hunter"]})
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
        state = deepcopy(state)
        state["_agency"]["floor"] = {"base": [victim]}
        room.resolve(state, {victim: {"speech": "请解释刚才的投票"}})
        self.assertEqual(state["phase"], "day_vote")
        self.states.append(state)
        state, _ = engine.step_day_vote(state, {s: {"target": victim} for s in state["seats"]})
        self.states.append(state)
        self.assertTrue(state["result"])
        self.room.update(phase="finished", state=state)

    def history(self, actor, *frame):
        return self.api.room_history("mafia", self.req, actor, *frame)

    def test_block_applies_to_private_replay_without_rewriting_other_views(self):
        for st in self.states[1:]:
            replays.checkpoint(self.room, st)
        self.api._save(self.room)
        mid = self.room["replay_id"]
        viewers = [s for s in "BCDE" if s != self.victim]
        viewer = viewers[0]
        member = dict(id=viewer, name="玩家" + viewer, avatar="yi")
        payload = dict(action="read", id=self.room["id"])
        data, _ = self.api.request(self.req, "spectator", payload, member)
        target = data["safety"][self.victim]["key"]
        self.api.request(self.req, "spectator", dict(payload, action="block", seat=self.victim,
                         key=target, blocked=True), member)
        text = "请解释刚才的投票"
        self.assertNotIn(text, str(self.history(viewer, mid, 2)))
        self.assertIn(text, str(self.history(viewers[1], mid, 2)))
        self.assertIn(text, str(self.room["state"]["log"]))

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
            self.assertEqual(item["config"]["seats"], self.room["state"]["seats"])
            for turn, st in enumerate(self.states):
                expected = rooms._view(dict(self.room, state=st), s)["state"]
                view = self.history(actor, mid, turn)["state"]
                for key in ("phase", "day", "players", "log", "potions", "result", "notebooks", "speech_order"):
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

    def test_night_review_follows_recorded_choices_after_copy_changes(self):
        # All decisions are by AI. Only a participant may request the review.
        st = self.states[-1]
        for key in list(self.room["members"]):
            if key != "A":
                self.room["members"].pop(key)
        for row in st["log"]:
            if row["type"] == "witch":
                self.assertEqual(row["potion"], "解药")
                row["text"] = "使用毒药，毒杀"
            if row["type"] == "wolf_chat":
                row["text"] = "与文案无关"
        self.api._save(self.room)
        mid = self.room["replay_id"]
        replay = self.api.room_history("mafia", self.req, "host", mid, 1, review=True)
        self.assertTrue(any(e["type"] == "witch_save" for e in replay["events"]))
        self.assertEqual(replay["state"]["last_night"]["wolf_target"], self.victim)
        self.assertEqual(replay["state"]["witch_saved"], self.victim)
        self.assertEqual(replay["state"]["witch_potions"], {"heal": False, "poison": True})
        self.assertTrue(engine.used_poison({"text": "使用毒药，毒杀 D 号"}))
        self.assertFalse(engine.used_poison({"text": "使用解药（不毒杀）"}))

    def test_reasons_never_cross_phases_seats_or_runoff_boundaries(self):
        rows = [dict(type=kind, seat=seat, day=1, turn=t) for kind, seat, t in (
            ("vote", "B", 4), ("vote", "B", 5), ("hunter", "B", 5), ("vote", "C", 5),
            ("whisper", "B", 5), ("vote", "B", 6), ("badge", "B", 5))]
        notes = [dict(day=1, turn=t, phase=phase, note=text) for phase, t, text in (
            ("day_vote", 4, "首投"), ("day_vote", 5, "复投"), ("hunter_shot", 5, "开枪"),
            ("badge", 5, "传徽"), ("day_vote", 6, "冲突"), ("day_vote", 6, "另一条"))]
        replays._attach_reasons({"log": rows, "notebooks": {"B": notes}})
        self.assertEqual([r.get("decision_note") for r in rows],
                         ["首投", "复投", "开枪", None, None, None, "传徽"])

    def test_review_reveals_only_finished_ai_records_to_participants(self):
        # One AI wolf; the other wolf is a human whose private note must
        # remain private from a participating non-wolf even after the game.
        ai = next(s for s in self.wolves if s != "A")
        human_wolf = next(s for s in self.wolves if s != ai)
        self.room["members"].pop(ai)
        viewer = next(s for s in "ABCDE" if s != ai and s != human_wolf and s not in self.wolves)
        actor = "host" if viewer == "A" else viewer
        final = self.states[-1]
        player.remember(final, ai, {"thought": "核对票型", "memo": "不公开的备忘"}, "night", turn=1)
        player.remember(final, ai, {"thought": "终" * 120 + "不公开的尾部"}, "day_vote", turn=3)
        player.remember(final, human_wolf, {"thought": "不公开的真人判断"}, "night", turn=1)
        self.room["council_activity"] = [
            {"seat": ai, "day": 1, "turn": 1, "phase": "night", "model": "test-model",
             "seconds": 1.25, "input": 100, "output": 20},
            {"seat": ai, "day": 1, "turn": 3, "phase": "day_vote", "model": "test-model",
             "seconds": 2.0},
        ]
        for st in self.states[1:]:
            replays.checkpoint(self.room, st)
        self.api._save(self.room)
        mid = self.room["replay_id"]

        def fetch(actor, turn, review):
            return self.api.room_history("mafia", self.req, actor, mid, turn, review=review)

        saved = self.api.db.execute("SELECT journal FROM mafia_replays WHERE id=?", (-mid,)).fetchone()[0]
        journal = json.loads(zlib.decompress(saved))
        self.assertNotIn("不公开", str(journal))
        self.assertEqual(set(journal["notebooks"]), {ai})
        self.assertEqual(room.view(final, viewer)["notebooks"], {})
        fog = fetch(actor, 1, False)["state"]
        self.assertNotIn("review", fog)
        self.assertEqual(fog["notebooks"], {})
        self.assertNotIn("role", fog["players"][ai])
        full = fetch(actor, 1, True)
        view = full["state"]
        self.assertTrue(view["review"])
        self.assertEqual(view["players"][ai]["role"], "wolf")
        self.assertEqual(view["notebooks"], {ai: [{"day": 1, "turn": 1, "phase": "night", "note": "核对票型"}]})
        self.assertNotIn(human_wolf, view["notebooks"])
        self.assertEqual([(r["seat"], r["type"], r["decision_note"]) for r in view["log"]
                          if "decision_note" in r], [(ai, "wolf_chat", "核对票型")])
        self.assertNotIn("decision_note", str(fetch(actor, 3, False)))
        votes = fetch(actor, 3, True)["state"]["log"]
        self.assertEqual([r["decision_note"] for r in votes if r["type"] == "vote" and "decision_note" in r],
                         ["终" * 120])
        self.assertTrue(any(r["type"] == "wolf_chat" and r["seat"] == ai for r in view["log"]))
        self.assertFalse(any(r["secret"] and r["seat"] == human_wolf for r in view["log"]))
        self.assertTrue(any(e["type"] == "wolf_chat" and e["seat"] == ai for e in full["events"]))
        self.assertEqual([r["seconds"] for r in view["review_activity"]], [1.25])
        self.assertNotIn("test-model", str(full))
        self.assertEqual(fetch(actor,3,False)["state"]["notebooks"], {})
        notes = fetch(actor,3,True)["state"]["notebooks"][ai]
        self.assertEqual([r["note"] for r in notes], ["核对票型", "终" * 120])
        self.assertEqual(len(fetch(actor,3,True)["state"]["review_activity"]),2)
        self.assertEqual(fetch(actor,0,True)["state"]["notebooks"],{})
        for forbidden in ("stranger", "owner", None):
            with self.assertRaises(KeyError):
                fetch(forbidden, 1, True)
        for field in ("_agency", "ticket", "thought", "response"):
            self.assertNotIn(field, view)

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
        self.assertEqual(self.api.room_history("junqi", self.req, "host"), [])


if __name__ == "__main__":
    unittest.main()
