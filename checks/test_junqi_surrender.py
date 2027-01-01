"""Concessions are participant actions, not captures or room resets."""

import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from aiarena.rooms.state import _hash, _tasks
from checks import test_junqi_replays
from games.junqi import engine, facts, memory, practice, room, room_usage, social


class Surrender(unittest.TestCase):
    setUp = test_junqi_replays.JunqiReplays.setUp
    history = test_junqi_replays.JunqiReplays.history

    def start(self, humans="A"):
        self.api._edit(self.room, "A", "junqi_first", {"seat": "A"})
        for seat in humans[1:]:
            self.room["members"][seat] = {
                "id": "player:" + seat,
                "name": seat,
                "ready": True,
            }
        self.api._edit(self.room, "A", "start", {})
        self.api._save(self.room)
        self.match = _hash(self.room["matchTag"])
        with self.assertRaises(ValueError):
            self.resign()
        for seat in humans:
            self.api._act(
                self.room,
                seat,
                {"ticket": self.room["ticket"] + seat, "choice": "deploy"},
            )
        self.api._save(self.room)

    def resign(self, seat="A", **fields):
        data = {"id": self.rid, "action": "junqi_surrender", "match": self.match}
        data.update(fields)
        if seat == "A":
            return self.api.request(self.req, "owner", data)[0]
        return self.api.request(self.req, "player", data, {"id": seat})[0]

    def test_solo_paused_keeps_replay_and_does_not_award_captures(self):
        self.start()
        self.room.update(paused=True, pause_reason="暂停")
        self.api._save(self.room)
        with self.assertRaises(ValueError):
            self.resign(match="stale")
        with patch.object(self.api, "_spawn") as spawn:
            end = self.resign()
            spawn.assert_not_called()
        self.assertEqual(end["phase"], "finished")
        self.assertFalse(end["paused"])
        self.assertNotIn("surrender", end)
        self.assertNotIn("prompt", end)
        self.assertEqual(end["state"]["winner"], "B,D")
        self.assertEqual(end["state"]["result"], "东西联军胜 · 南军投降")
        self.assertFalse(
            any(p["score"] or p["flags"] for p in end["state"]["players"].values())
        )
        self.assertTrue(all(not p or p.endswith("?") for p in end["state"]["board"]))
        mid = end["replay_id"]
        self.assertEqual(
            sum(map(bool, self.history("owner", mid, 0)["state"]["board"])), 100
        )
        last = self.history("owner", mid, 1)
        self.assertEqual(last["events"][0]["path"], [])
        self.assertEqual(last["events"][0]["outcome"], "投降")
        with self.assertRaises(ValueError):
            self.resign()
        self.assertEqual(len(self.history()), 1)

    def test_multiplayer_self_only_next_turn_and_last_army(self):
        self.start("ABCD")
        before = self.room["state"]
        with self.assertRaises(ValueError):
            self.resign("B", ticket=self.room["ticket"] + "B")
        with self.assertRaises(ValueError):
            self.resign(ticket="stale")
        now = self.resign(ticket=self.room["ticket"] + "A", target="C")
        self.assertNotIn("surrender", now)
        self.assertFalse(now["canChat"])
        self.assertEqual(now["phase"], "playing")
        live = self.api._load(self.rid)
        self.assertEqual(live["state"]["active"], "B")
        self.assertEqual(
            live["state"]["board"],
            ["" if p.startswith("A") else p for p in before["board"]],
        )
        nxt = self.resign("B", ticket=live["ticket"] + "B")
        self.assertEqual(nxt["state"]["active"], "C")
        live = self.api._load(self.rid)
        self.assertIn("constraints", memory.project(live["state"], "C", "local"))
        end = self.resign("C", ticket=live["ticket"] + "C")
        self.assertEqual(end["state"]["winner"], "B,D")
        self.assertEqual(end["state"]["turn"], 3)

    def test_bot_continues_with_intact_evidence(self):
        game = dict(engine.create(42, human=True), phase="play")
        game = engine.surrender(game, "A", solo=False)
        for _ in range(8):
            seat = game["active"]
            self.assertNotEqual(seat, "A")
            view = memory.project(game, seat, "local")
            self.assertIn("constraints", view)
            self.assertEqual(
                facts.recent(view)[0],
                {"步": 1, "行动": ("队友南" if seat == "C" else "对手南"), "起": None, "终": None, "攻方结果": "投降"},
            )
            answer, _ = room.bot(
                game, (seat, "move", {}), dict.fromkeys("BCD", "local")
            )
            game = room.resolve(game, {seat: answer})
            social.candidates(game, dict.fromkeys("BCD", "local"))

    def test_inflight_response_and_retry_do_not_revive_table(self):
        self.start()
        old = deepcopy(self.room)
        self.api._act(old, "A", {"ticket": old["ticket"] + "A", "choice": "0-6"})
        with patch.object(self.api, "_wake"):
            self.api._save(old)

            def late(*args):
                self.resign()
                return [30, 36], None

            jobs = _tasks(old)
            with patch.object(self.api, "_bot", side_effect=late):
                self.api._turn(old, jobs, "B", jobs["B"])
            with (
                room_usage.scope(self.api, old, "B", "行军", 2),
                patch.object(connections, "call") as send,
            ):
                with self.assertRaises(ValueError):
                    room_usage.chat("openai", "fixture", "gpt-test", "turn", 100, {})
                send.assert_not_called()
        end = self.api._load(self.rid)
        self.assertEqual(end["phase"], "finished")
        self.assertEqual([e["outcome"] for e in end["state"]["log"]], ["投降", "行军"])

    def test_practice(self):
        token = practice.play({"action": "new"})["token"]
        body = {"action": "surrender", "token": token, "turn": 0}
        with self.assertRaises(ValueError):
            practice.play(body)
        board = engine.create(1)["board"]
        practice.play(
            {
                "token": token,
                "action": "start",
                "pieces": [board[i][1:] for i in engine.SLOTS],
            }
        )
        result = practice.play(body)
        self.assertEqual(result["frames"][0]["winner"], "B,D")
        self.assertFalse(result["legal"])
        with self.assertRaises(ValueError):
            practice.play(dict(body, turn=1))
