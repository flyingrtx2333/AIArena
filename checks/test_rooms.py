"""Control plane boundaries, private views and mixed-seat engine regressions."""

import json
import random
import sqlite3
import string
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from games.junqi import room as junqi_room
from games.mafia import multiplayer as council_table
from aiarena.rooms import service as rooms
from checks.mafia_fixtures import POOL, messages
from games.mafia import engine
from games.mafia import room as council
from games.tycoon import room as bay


def request():
    access = SimpleNamespace(cookie="__Host-arena", host="arena.test")
    return SimpleNamespace(server=SimpleNamespace(access=access), headers={})


# Exercise the room engines independently of the current public rollout.
@patch.object(rooms, "PLAYER_GAMES", tuple(rooms.GAMES))
class Table(unittest.TestCase):
    def setUp(self):
        # These fixtures exercise play after everyone has opted in. The real
        # decision flow and transport gate are covered in test_room_consent.
        self.enterContext(patch("aiarena.rooms.consent._allowed", return_value=True))
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "rooms.db"
        self.host = request()
        self.guest = request()
        self.api = rooms.Rooms(self.path, pace=0)
        self.addCleanup(self.close_rooms, self.api)
        self.rid = None

    def close_rooms(self, api):
        # A paused view can arrive before the last worker finishes its SQLite write.
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            with api.lock:
                if not api.workers and not api._threads:
                    api.db.close()
                    return
            time.sleep(.01)
        self.fail("room workers still running during cleanup")

    def send(self, actor, action="read", **fields):
        if action in ("close", "reset") and "closeVersion" not in fields and actor is self.host:
            fields["closeVersion"] = self.send(actor, id=fields.get("id", self.rid))["closeVersion"]
        data, cookie = self.api.request(
            actor,
            "owner" if actor is self.host else "spectator",
            {"id": self.rid, "action": action, **fields},
        )
        if cookie:
            self.assertIn("HttpOnly; SameSite=Strict", cookie)
            self.assertIn("; Secure", cookie)
            actor.headers["Cookie"] = cookie.split(";")[0]
        return data

    def create(self, game="tycoon", size=2):
        out = self.send(self.host, "create", name="房主", game=game, size=size)
        self.rid = out["id"]
        if game == "junqi":
            # Existing scripted matches start with the host in the south.
            return self.send(self.host, "junqi_first", seat="A", ticket=out["ticket"])
        return out

    def test_host_replaces_only_failed_ai_during_speech_without_stale_write(self):
        from checks.test_mafia_players import game
        self.create("mafia",6)
        self.join()
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard,self.rid)
        lite = "flyingrtx|volcengine_ark:doubao-seed-2-1-lite-260915"
        other = POOL[0]
        table = self.api._load(self.rid)
        st = game()
        st.pop("_cast")
        st["_agency"].update(humans=["A","B"],memos={"F":"SAVED"})
        st["_agency"]["floor"] = dict(council.forum.floor(st),base=["F","A"])
        table.update(phase="playing",state=st,answers={},models=dict.fromkeys("ABCDEF",lite))
        council_table.on_load(table,st)
        task = rooms._tasks(table)["F"]
        council.accept(st,{},"F",task,lite,None,{"failed":"service","failure_kind":"timeout"})
        self.api._save(table)
        blocked,release = threading.Event(),threading.Event()

        def ask(snapshot, job, routes, **kwargs):
            if routes["F"] == lite:
                blocked.set()
                release.wait(5)
                return {"speech":"LATE"},None
            self.assertEqual(routes["F"],other)
            self.assertEqual(snapshot["_cast"],st["_cast"])
            self.assertEqual(snapshot["_agency"]["memos"]["F"],"SAVED")
            return {"speech":"NEW"},None

        with patch.dict(rooms.MODELS,{lite:"original",other:"new"},clear=True), patch.object(council,"bot",side_effect=ask):
            guest = self.send(self.guest)
            self.assertNotIn("models",guest)
            self.assertNotIn("options",guest)
            owner = self.send(self.host)
            self.assertEqual(owner["recovery"],dict(seat="F",cause="timeout"))
            args = dict(seat="F",ticket=owner["ticket"],model=other)
            with self.assertRaises(PermissionError):
                self.send(self.guest,"model",**args)
            for change in [dict(all=True),dict(seat="B"),dict(seat="C"),dict(model="missing"),dict(ticket="old")]:
                with self.assertRaises(ValueError):
                    self.send(self.host,"model",**dict(args,**change))
            def wave():
                current = self.api._load(self.rid)
                council_table._council_batch(self.api, current,rooms._tasks(current),rooms._desk(current))
            worker = threading.Thread(target=wave)
            worker.start()
            try:
                self.assertTrue(blocked.wait(2))
                updated = self.send(self.host,"model",**args)
                self.assertNotIn("recovering",updated)
                self.assertFalse(updated["paused"])
                with self.assertRaises(ValueError):
                    self.send(self.host,"model",**args)
                worker.join(1.5)
                self.assertFalse(worker.is_alive())
                self.assertEqual(self.api._load(self.rid)["answers"],{})
                wave()
            finally:
                release.set()
                worker.join(2)
            saved = self.api._load(self.rid)
            self.assertEqual(saved["models"]["F"],other)
            self.assertEqual(saved["state"]["log"][-1]["text"],"NEW")
            self.assertNotIn("interrupt", saved["state"]["log"][-1])
            self.assertEqual(saved["state"]["turn"],st["turn"]+1)

    def test_repair_during_ballot_keeps_human_ticket_and_sealed_answers(self):
        from checks.test_mafia_players import game
        self.create("mafia",6)
        self.join()
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard,self.rid)
        first, second = POOL[:2]
        table = self.api._load(self.rid)
        st = game(phase="day_vote")
        st["_agency"]["humans"] = ["A","B"]
        table.update(phase="playing",state=st,answers={"E":{"target":"A"}},models=dict.fromkeys("ABCDEF",first))
        job = rooms._tasks(table)["D"]
        council_table.recovery.complete(st,"D",job,first,{"failed":"error","failure_kind":"timeout"})
        self.api._save(table)
        with patch.dict(rooms.MODELS,{first:"one",second:"two"},clear=True):
            before = self.send(self.host)
            self.assertEqual(before["recovery"],dict(cause="timeout"))
            self.assertEqual(self.send(self.guest)["recovery"],before["recovery"])
            self.assertEqual(set(before["models"]),set("CDEF"))
            after = self.send(self.host,"model",seat="D",ticket=before["ticket"],model=second)
            self.assertEqual(before["prompt"],after["prompt"])
            saved = self.api._load(self.rid)
            self.assertEqual(saved["answers"],table["answers"])
            self.assertIn("D",rooms._tasks(saved))
            self.assertNotIn("recovery",after)

    def test_poll_fast_path_rechecks_membership_avatars_and_expiry(self):
        self.create("mafia", 6)
        self.join()
        owner = self.send(self.host)
        seen = owner["stamp"]
        with patch.object(self.api, "_load", wraps=self.api._load) as load:
            self.assertEqual(self.send(self.host, seen=seen), {"unchanged": True})
            load.assert_not_called()
        self.assertNotEqual(self.send(self.guest, seen=seen)["stamp"], seen)
        with self.assertRaises(PermissionError):
            self.send(request(), seen=seen)
        changed = self.api.request(self.host, "owner", {"action": "read", "id": self.rid, "seen": seen},
                                   avatars_for=lambda ids: {"owner": "custom-avatar"})[0]
        self.assertEqual(changed["seats"]["A"]["avatar"], "custom-avatar")
        with patch.object(rooms.time, "time", return_value=time.time() + rooms.TTL + 10):
            with self.assertRaises(PermissionError):
                self.send(self.host, seen=changed["stamp"])
        self.send(self.host, "close")
        with self.assertRaises(PermissionError):
            self.send(self.host, seen=seen)

    def test_enter_resumes_only_own_room_or_guest_seat(self):
        self.assertIsNone(self.send(self.guest, "enter", game="tycoon")["joined"])
        with self.assertRaises(ValueError):
            self.send(self.host, "enter", game="no-game")
        self.rid = self.send(self.host, "enter", game="tycoon")["id"]
        self.assertEqual(self.send(self.host, "enter", game="tycoon")["id"], self.rid)
        self.assertEqual(len(self.api._all()), 1)
        self.assertIsNone(self.send(self.guest, "enter", game="tycoon")["joined"])
        self.join()
        self.assertEqual(self.send(self.guest, "enter", game="tycoon")["id"], self.rid)
        self.assertIsNone(self.send(self.guest, "enter", game="junqi")["joined"])

    def join(self):
        return self.send(self.guest, "join", name="七七", invite=self.reserve("B"))

    def start(self):
        return self.send(self.host, "start", ticket=self.send(self.host)["ticket"])

    def test_index_follows_host_and_preserves_room_times(self):
        now = int(time.time())
        with patch.object(rooms.time, "time", return_value=now):
            self.create()
        self.join()
        index, _ = self.api.request(self.guest, "spectator", {"action": "index"},
                                    avatars_for=lambda accounts: {"owner": "qwen"})
        row, = index["rooms"]
        self.assertEqual(row["createdAt"], now)
        self.assertIsNone(row["lastEndedAt"])
        self.assertEqual(row["hostAvatar"], "qwen")
        self.assertFalse(row["host"])
        self.send(self.host, "transfer", seat="B", ticket=self.send(self.host)["ticket"])
        row, = self.send(self.host, "index")["rooms"]
        self.assertEqual(row["hostName"], "七七")
        self.assertIsNone(row["hostAvatar"])
        self.assertFalse(row["host"])

        room = self.api._load(self.rid)
        for offset in (10, 30):
            room["phase"] = "finished"
            with patch.object(rooms.time, "time", return_value=now + offset):
                self.api._save(room)
            with patch.object(rooms.time, "time", return_value=now + offset + 5):
                self.api._save(room)
            self.assertEqual(self.send(self.host, "index")["rooms"][0]["lastEndedAt"], now + offset)
            rooms._lobby(room)
            self.api._save(room)
            row, = self.send(self.guest, "index")["rooms"]
            self.assertEqual((row["createdAt"], row["lastEndedAt"]), (now, now + offset))

    def test_directory_invalidates_on_external_write_rollback_and_expiry(self):
        self.create()
        db = self.api.db

        def rooms_for_host():
            return self.send(self.host, "index")["rooms"]

        self.assertTrue(rooms_for_host())
        with patch.object(rooms, "TTL", -60):
            self.assertEqual(rooms_for_host(), [])
        db.execute("DELETE FROM rooms")
        self.assertEqual(rooms_for_host(), [])
        db.rollback()
        self.assertTrue(rooms_for_host())
        writer = sqlite3.connect(self.path)
        self.addCleanup(writer.close)
        with writer:
            writer.execute("DELETE FROM rooms")
        self.assertEqual(rooms_for_host(), [])

    def test_multi_room_cap_and_independent_invitations(self):
        invitations = {}
        for _ in range(rooms.MAX_ROOMS):
            room = self.create("mafia", 6)
            invitations[room["id"]] = self.reserve("B")
        with self.assertRaisesRegex(ValueError, "上限"):
            self.create("mafia", 6)
        first, second, *_ = invitations
        self.send(self.host, "close", id=first)
        with self.assertRaises(PermissionError):
            self.send(self.guest, id=first, invite=invitations[first])
        self.assertTrue(self.send(self.guest, id=second, invite=invitations[second])["invited"])
        self.assertNotIn(self.create("mafia", 6)["id"], invitations)

    def test_stale_close_cannot_disband_a_new_match(self):
        self.create("tycoon", 2)
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard, self.rid)

        def version():
            return self.send(self.host, "index")["rooms"][0]["closeVersion"]

        lobby = version()
        self.start()
        first = version()
        self.send(self.host, "reset")
        self.start()
        for old in (lobby, first):
            with self.assertRaisesRegex(ValueError, "重新确认"):
                self.send(self.host, "close", closeVersion=old)
        self.assertEqual(self.send(self.host)["phase"], "playing")
        self.assertTrue(self.send(self.host, "close", closeVersion=version())["left"])

    def configured_mafia(self, size):
        key = "openai|test"
        self.enterContext(patch.dict(rooms.MODELS, {key: "test"}, clear=True))
        lobby = self.create("mafia", size)
        return self.send(self.host, "model", ticket=lobby["ticket"], seat="B", model=key, all=True)

    def test_mafia_cannot_start_with_local_or_missing_model(self):
        lobby = self.create("mafia", 6)
        self.assertNotIn("local", lobby["options"])
        self.assertEqual(set(lobby["models"].values()), {""})
        with self.assertRaises(ValueError):
            self.send(self.host, "model", ticket=lobby["ticket"], seat="B", model="local")
        with self.assertRaisesRegex(ValueError, "大模型"):
            self.start()
        self.assertEqual(self.send(self.host)["phase"], "lobby")

    def test_mafia_legacy_seats_pause_before_any_model_request(self):
        self.create("mafia", 6)
        room = self.api._load(self.rid)
        room.update(phase="playing", state=engine.standard(4041, list("ABCDEF")))
        room["models"] = dict.fromkeys("ABCDEF", "local")
        with self.api.lock:
            self.api._save(room)
        for _ in range(100):
            if not self.api.workers:
                break
            time.sleep(.01)
        view = self.send(self.host)
        self.assertTrue(view["paused"])
        self.assertIn("大模型", view["pause_reason"])
        self.assertNotIn("local", view["options"])
        self.assertEqual(view["state"]["turn"], 0)

    def test_mafia_standard_has_no_interruption_switch(self):
        lobby = self.configured_mafia(6)
        self.assertFalse(lobby["free_interruption"])
        self.join()
        # Start without dispatching any bots to external providers.
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard, self.rid)
        fresh = self.send(self.host)
        with self.assertRaises(PermissionError):
            self.send(self.guest, "free_interruption", ticket=fresh["ticket"], enabled=True)
        with self.assertRaises(ValueError):
            self.send(self.host, "free_interruption", ticket=fresh["ticket"], enabled="true")
        with self.assertRaises(ValueError):
            self.send(self.host, "free_interruption", ticket=fresh["ticket"], enabled=True)
        self.send(self.guest, "ready", ticket=fresh["ticket"], ready=True)
        active = self.start()
        self.assertTrue(active["state"]["dark"])
        self.assertFalse(active["state"]["free_interruption"])
        with self.assertRaises(ValueError):
            self.send(self.host, "free_interruption", ticket=active.get("ticket"), enabled=True)
        self.assertFalse(self.api._load(self.rid)["state"]["free_interruption"])

    def test_mafia_lineup_privacy_and_ready(self):
        room = self.configured_mafia(8)
        # Inspect the deal before any bot acts or the first night can resolve.
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard, self.rid)
        self.assertEqual(room["lineup"], council.lineup(8))
        default = engine.standard(1, engine.default_seats(8))
        self.assertIn("2狼、3村民、预言家、女巫、猎人", messages(default, "A")[0]["content"])
        invite = self.reserve("B")
        config = {"wolves": 3, "villagers": 3, "specials": ["hunter", "fool"]}
        self.send(self.host, "lineup", ticket=self.send(self.host)["ticket"], lineup=config)
        self.assertEqual(self.send(self.guest, invite=invite)["lineup"], config)
        player = self.send(self.guest, "join", name="小秋", invite=invite)
        ready = self.send(self.guest, "ready", ticket=player["ticket"], ready=True)
        with self.assertRaises(PermissionError):
            self.send(self.guest, "lineup", ticket=ready["ticket"], lineup=config)
        with self.assertRaises(ValueError):
            self.send(self.host, "lineup", ticket=room["ticket"], lineup=config)
        updated = {"wolves": 3, "villagers": 4, "specials": ["hunter"]}
        edited = self.send(self.host, "lineup", ticket=ready["ticket"], lineup=updated)
        self.assertFalse(edited["seats"]["B"]["ready"])
        with self.assertRaises(ValueError):
            self.start()
        self.send(self.guest, "ready", ticket=edited["ticket"], ready=True)
        self.assertEqual(self.start()["lineup"], updated)
        view = self.send(self.guest)
        self.assertEqual(view["lineup"], updated)
        self.assertNotIn("seed", view["state"])
        self.assertLessEqual(sum("role" in p for p in view["state"]["players"].values()), 3)
        state = self.api._load(self.rid)["state"]
        actual = state["players"]
        self.assertEqual(engine.public_lineup(p["role"] for p in actual.values()), updated)
        self.assertIn("3狼、4村民、猎人", messages(state, "A")[0]["content"])
        with self.assertRaises(ValueError):
            self.send(self.host, "lineup", ticket=edited["ticket"], lineup=config)
        reset = self.send(self.host, "reset")
        self.assertEqual(reset["lineup"], updated)
        smaller = self.send(self.host, "size", size=6, ticket=reset["ticket"])
        self.assertEqual(smaller["lineup"], council.lineup(6))

    def test_mafia_lineup_limits_and_no_specials(self):
        lobby = self.configured_mafia(6)
        self.api.workers.add(self.rid)
        self.addCleanup(self.api.workers.discard, self.rid)
        base = lobby["lineup"]
        for fields in (
            {"wolves": 0, "villagers": 4}, {"wolves": 3, "villagers": 1},
            {"wolves": True, "villagers": 3}, {"villagers": 2.0},
            {"villagers": 0, "specials": list(engine.SPECIALS)},
            {"specials": ["seer", "seer"]}, {"specials": ["wolf", "seer"]},
            {"specials": ["witch"]}, {"specials": "巫猎"}, {"seat": "A"},
        ):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.send(self.host, "lineup", ticket=lobby["ticket"], lineup=base | fields)
        plain = {"wolves": 2, "villagers": 4, "specials": []}
        with self.assertRaisesRegex(ValueError, "至少需要 1 名神职"):
            self.send(self.host, "lineup", ticket=lobby["ticket"], lineup=plain)
        self.assertEqual(self.start()["state"]["win_rule"], "edge")
        self.assertFalse(engine.check_winner(self.api._load(self.rid)["state"]))

    def test_invitation_and_revocation(self):
        owner = self.create()
        index = self.send(self.guest, "index")
        self.assertFalse(index["owner"])
        self.assertEqual(index["rooms"], [])
        with self.assertRaises(PermissionError):
            self.send(self.guest, "read")
        self.assertNotIn("invite", owner)
        first = self.reserve("B")
        self.send(
            self.host, "cancel_invite", seat="B", ticket=self.send(self.host)["ticket"]
        )
        with self.assertRaises(PermissionError):
            self.send(self.guest, "join", invite=first, name="小北")
        guest = self.join()
        listing = self.send(self.guest, "index")["rooms"]
        self.assertEqual([r["id"] for r in listing], [self.rid])
        self.assertFalse(listing[0]["host"])
        self.assertFalse({"invites", "members", "state", "models"}.intersection(listing[0]))
        for field in ("options", "models", "invite", "members", "answers"):
            self.assertNotIn(field, guest)
        self.assertEqual(self.api.joined(self.guest), self.rid)
        for action in (
            "create",
            "rotate",
            "reset",
            "remove",
            "model",
            "start",
            "close",
            "resume",
        ):
            with self.assertRaises(PermissionError):
                self.send(self.guest, action, seat="A", ticket=guest["ticket"])
        with self.assertRaises(ValueError):
            self.start()
        old = self.send(self.host)
        with self.assertRaises(PermissionError):
            self.send(request(), "join", invite=first, name="无座")
        self.send(self.host, "remove", ticket=old["ticket"], seat="B")
        with self.assertRaises(PermissionError):
            self.send(self.guest)
        with self.assertRaises(PermissionError):
            self.send(self.guest, "join", name="小北", invite=first)

    def test_shared_chairs_and_size(self):
        for game, small, large in (("mafia", 6, 12), ("tycoon", 2, 4)):
            room = self.create(game, small)
            self.assertNotIn("invite", room)
            self.assertEqual(room["invites"], {})
            with self.assertRaises(PermissionError):
                self.send(self.guest, invite="")

            def change(size):
                return self.send(
                    self.host, "size", ticket=self.send(self.host)["ticket"], size=size
                )

            grown = change(large)
            self.assertEqual(len(grown["seats"]), large)
            last = list(grown["seats"])[-1]
            link = self.reserve(last)
            with self.assertRaises(ValueError):
                change(small)
            with self.assertRaises(PermissionError):
                self.send(self.guest, "join", invite=link, name="访客", seat="B")
            guest = self.send(self.guest, "join", invite=link, name="访客")
            self.assertEqual(guest["me"], last)
            with self.assertRaises(PermissionError):
                self.send(request(), invite=link)
            with self.assertRaises(ValueError):
                change(small)
            with self.assertRaises(PermissionError):
                self.send(self.guest, "size", size=small, ticket=guest["ticket"])
            self.send(self.guest, "leave", ticket=guest["ticket"])
            self.assertEqual(len(change(small)["seats"]), small)

    def test_pre_migration_links(self):
        self.create("mafia", 6)
        saved = self.api._load(self.rid)
        saved.pop("invites")
        saved.update(invite="legacy")
        self.api._save(saved)
        self.assertEqual(self.send(self.guest, invite="legacy")["seat"], "B")
        self.reserve("D")
        with self.assertRaises(PermissionError):
            self.send(self.guest, invite="legacy")

    def test_reconnect_stale_moves_and_room_isolation(self):
        self.create()
        guest = self.join()
        self.send(self.guest, "ready", ticket=guest["ticket"], ready=True)
        owner = self.start()
        prompt = owner["prompt"]
        move = {"ticket": prompt["ticket"], "choice": next(iter(prompt["choices"]))}
        with self.assertRaises(ValueError):
            self.send(self.guest, "act", seat="A", **move)
        with self.assertRaises(ValueError):
            self.send(self.host, "act", ticket=prompt["ticket"], choice="not-a-move")
        self.send(self.host, "act", **move)
        with self.assertRaises(ValueError):
            self.send(self.host, "act", **move)
        guest = self.send(self.guest)
        self.assertIn("prompt", guest)
        self.assertNotIn("seed", guest["state"])
        self.api = rooms.Rooms(self.path, pace=0)
        self.addCleanup(self.close_rooms, self.api)
        self.assertTrue(self.send(self.guest)["paused"])
        self.send(self.host, "resume")
        self.assertEqual(self.send(self.guest)["prompt"], guest["prompt"])
        self.create("mafia", 8)
        with self.assertRaises(PermissionError):
            self.send(self.guest)

    def test_expiration(self):
        self.create()
        self.join()
        with patch("aiarena.rooms.service.time.time", return_value=time.time() + rooms.TTL + 1):
            with self.assertRaises(PermissionError):
                self.send(self.guest)
            self.assertEqual(self.send(self.host, "index")["rooms"], [])

    def test_cloud_failure_does_not_replace_player(self):
        with (
            patch.dict(rooms.MODELS, {"mock|example": "mock"}),
            patch.object(
                bay, "bot", return_value=("A", {"failed": "private detail"})
            ) as bot,
        ):
            r = self.create()
            self.send(
                self.host, "model", model="mock|example", seat="B", ticket=r["ticket"]
            )
            p = self.start()["prompt"]
            self.send(
                self.host, "act", choice=next(iter(p["choices"])), ticket=p["ticket"]
            )
            for _ in range(100):
                view = self.send(self.host)
                if view["paused"]:
                    break
                time.sleep(0.01)
            self.assertTrue(view["paused"])
            self.assertEqual(view["state"]["turn"], 1)
            self.assertNotIn("private detail", json.dumps(view))
            bot.assert_called_once()

    def reserve(self, seat):
        owner = self.send(self.host)
        return self.send(self.host, "reserve", seat=seat, ticket=owner["ticket"])[
            "invites"
        ][seat]

    def test_junqi_first_army(self):
        room = self.send(self.host, "create", name="房主", game="junqi", size=4)
        self.rid = room["id"]
        self.assertEqual(room["first"], "random")
        with self.assertRaises(ValueError):
            self.send(self.host, "junqi_first", seat="AB", ticket=room["ticket"])
        guest = self.send(self.guest, "join", name="小西", invite=self.reserve("B"))
        with self.assertRaises(PermissionError):
            self.send(self.guest, "junqi_first", seat="D", ticket=guest["ticket"])
        self.send(self.guest, "ready", ticket=guest["ticket"], ready=True)
        for side in ("D", "B", "C", "A", "random"):
            changed = self.send(self.host, "junqi_first", seat=side, ticket=self.send(self.host)["ticket"])
            self.assertFalse(changed["seats"]["B"]["ready"])
            self.assertEqual(self.send(self.guest)["first"], side)
        self.send(self.guest, "ready", ticket=changed["ticket"], ready=True)
        with patch("games.junqi.room.secrets.choice", return_value="B"):
            started = self.start()
        self.assertEqual(started["state"]["first"], "B")
        for actor in (self.host, self.guest):
            self.send(actor, "act", choice="deploy", ticket=self.send(actor)["prompt"]["ticket"])
        self.assertEqual(self.send(self.host)["state"]["active"], "B")
        self.assertIn("legal", self.send(self.guest)["prompt"])

    def test_junqi_choose_army(self):
        room = self.create("junqi", 4)
        self.assertNotIn("invite", room)
        with self.assertRaises(ValueError):
            self.reserve("A")
        west = self.reserve("B")
        north = self.reserve("C")
        with self.assertRaises(ValueError):
            self.start()
        with self.assertRaises(PermissionError):
            self.send(self.guest, "reserve", seat="D")
        with self.assertRaises(PermissionError):
            self.send(self.guest, "join", invite=west, name="越位", seat="C")
        self.assertEqual(self.send(self.guest, invite=west)["position"], "西军")
        guest = self.send(self.guest, "join", invite=west, name="小西")
        self.assertEqual(guest["me"], "B")
        self.assertNotIn("invites", guest)
        with self.assertRaises(PermissionError):
            self.send(request(), "join", invite=west, name="第二位")
        self.assertEqual(self.send(request(), invite=north)["seat"], "C")
        self.send(
            self.host, "cancel_invite", seat="C", ticket=self.send(self.host)["ticket"]
        )
        with self.assertRaises(PermissionError):
            self.send(request(), "join", invite=north, name="已取消")
        self.assertEqual(self.send(self.host)["models"], {"C": "local", "D": "local"})

    def test_junqi_host_can_change_army(self):
        initial = self.create("junqi", 4)
        self.assertEqual(self.send(self.host, "index")["rooms"][0]["game"], "junqi")
        host = self.send(self.host, "swap", seat="D", ticket=initial["ticket"])
        self.assertTrue(host["owner"])
        self.assertEqual(host["me"], "D")
        self.assertTrue(host["seats"]["D"]["ready"])
        guest = self.send(self.guest, "join", invite=self.reserve("A"), name="小南")
        self.assertEqual(guest["me"], "A")
        self.assertFalse(guest["owner"])
        self.assertNotIn("options", guest)
        self.assertEqual(
            self.send(self.guest, "index", game="junqi")["joined"], self.rid
        )
        self.assertIsNone(self.send(self.guest, "index", game="tycoon")["joined"])
        for command in ("start", "swap", "reserve", "model", "close"):
            with self.assertRaises(PermissionError):
                self.send(self.guest, command, seat="B", ticket=guest["ticket"])
        self.send(self.guest, "ready", ready=True, ticket=guest["ticket"])
        swapped = self.send(
            self.host, "swap", seat="B", ticket=self.send(self.host)["ticket"]
        )
        self.assertFalse(swapped["seats"]["A"]["ready"])
        self.assertNotIn("invites", self.send(self.guest))
        with self.assertRaises(ValueError):
            self.send(self.host, "swap", seat="A", ticket=swapped["ticket"])

    def test_junqi_member_swap_requires_the_right_player(self):
        self.create("junqi", 4)
        other = request()
        self.send(self.guest, "join", invite=self.reserve("B"), name="西风")
        room = self.send(other, "join", invite=self.reserve("C"), name="北风")
        room = self.send(self.guest, "rename", ticket=room["ticket"], name="秋风")
        self.assertEqual(room["seats"]["B"]["name"], "秋风")
        with self.assertRaisesRegex(ValueError, "昵称"):
            self.send(self.guest, "rename", ticket=room["ticket"], name="北风")
        room = self.send(other, "ready", ticket=room["ticket"], ready=True)
        pending = self.send(self.guest, "junqi_swap", decision="request", seat="C", ticket=room["ticket"])
        self.assertEqual(pending["seatRequests"], [{"source": "B", "target": "C", "approver": "C"}])
        self.assertTrue(pending["seats"]["C"]["ready"])
        self.assertNotIn("seatRequests", self.send(self.host))
        for user in (self.host, self.guest):
            with self.assertRaises(ValueError):
                self.send(user, "junqi_swap", decision="accept", seat="B", ticket=pending["ticket"])
        with self.assertRaisesRegex(ValueError, "座位已变化"):
            self.send(other, "junqi_swap", decision="accept", seat="B", ticket=room["ticket"])
        moved = self.send(other, "junqi_swap", decision="accept", seat="B", ticket=pending["ticket"])
        self.assertEqual(moved["me"], "B")
        self.assertFalse(moved["seats"]["B"]["ready"])
        self.assertEqual(self.send(self.guest)["me"], "C")
        self.assertEqual(moved["seats"]["C"]["name"], "秋风")
        self.assertNotIn("seatRequests", moved)
        pending = self.send(self.host, "junqi_swap", decision="request", seat="C", ticket=moved["ticket"])
        moved = self.send(self.guest, "junqi_swap", decision="accept", seat="A", ticket=pending["ticket"])
        self.assertEqual(moved["me"], "A")
        self.assertFalse(moved["owner"])
        self.assertTrue(moved["seats"]["C"]["host"])
        self.assertEqual(self.send(self.host)["me"], "C")

    def test_junqi_guest_ai_swap_cancel_decline_reserve_and_start(self):
        self.create("junqi", 4)
        self.send(self.guest, "join", invite=self.reserve("C"), name="北风")

        def swap(user, decision, seat):
            return self.send(user, "junqi_swap", decision=decision, seat=seat, ticket=self.send(user)["ticket"])

        for dest in ("C", "Z"):
            with self.assertRaises(ValueError):
                swap(self.guest, "request", dest)
        pending = swap(self.guest, "request", "D")
        self.assertEqual(pending["seatRequests"][0]["approver"], "A")
        self.assertNotIn("seatRequests", swap(self.guest, "cancel", "D"))
        with self.assertRaises(ValueError):
            swap(self.host, "accept", "C")
        swap(self.guest, "request", "D")
        self.assertNotIn("seatRequests", swap(self.host, "decline", "C"))
        swap(self.guest, "request", "D")
        self.reserve("D")
        with self.assertRaises(ValueError):
            swap(self.host, "accept", "C")
        with self.assertRaises(ValueError):
            swap(self.guest, "request", "D")
        self.send(self.host, "cancel_invite", seat="D", ticket=self.send(self.host)["ticket"])
        self.assertNotIn("seatRequests", self.send(self.guest))
        swap(self.guest, "request", "B")
        moved = swap(self.host, "accept", "C")
        self.assertEqual(set(moved["models"]), {"C", "D"})
        self.assertEqual(self.send(self.guest)["me"], "B")
        self.send(self.guest, "ready", ready=True, ticket=moved["ticket"])
        self.start()
        with self.assertRaisesRegex(ValueError, "当前阶段"):
            self.send(self.guest, "junqi_swap", decision="request", seat="A", ticket=moved["ticket"])

    def test_junqi_host_profile_replaces_only_the_placeholder(self):
        self.create("junqi", 4)
        before = self.start()
        profile = {"name": "小满", "avatar": "custom-" + "a" * 32}

        def read(stamp):
            return self.api.request(
                self.host, "owner", {"id": self.rid, "action": "read", "seen": stamp}, profile
            )[0]

        after = read(before["stamp"])
        self.assertEqual(after["seats"]["A"], dict(before["seats"]["A"], **profile))
        self.assertEqual(before["prompt"], after["prompt"])
        self.assertEqual(before["state"], after["state"])
        self.assertEqual(read(after["stamp"]), {"unchanged": True})
        self.assertEqual(self.send(self.host, "index")["rooms"][0]["hostName"], "小满")
        lobby = self.send(self.host, "reset")
        for alias in ("南风", "房主"):
            lobby = self.send(self.host, "rename", name=alias, ticket=lobby["ticket"])
            self.assertEqual(read("")["seats"]["A"]["name"], alias)

    def test_junqi_private_formation_and_turns(self):
        self.create("junqi", 4)
        guest = self.send(self.guest, "join", name="七七", invite=self.reserve("C"))
        self.assertEqual(guest["me"], "C")
        self.send(self.guest, "ready", ticket=guest["ticket"], ready=True)
        owner = self.start()
        self.assertEqual(owner["state"]["phase"], "deploy")
        for actor, side in [(self.host, "A"), (self.guest, "C")]:
            view = self.send(actor)
            self.assertEqual(len(view["prompt"]["formations"]), 4)
            state = view["state"]
            self.assertNotIn("seed", state)
            self.assertNotIn("plans", state)
            self.assertEqual(sum(p.startswith(side) for p in state["board"]), 25)
            self.assertEqual(sum(p.endswith("?") for p in state["board"]), 75)
        guest = self.send(self.guest)
        deploy = {"ticket": guest["prompt"]["ticket"], "choice": "deploy"}
        with self.assertRaises(ValueError):
            self.send(self.guest, "act", text="1 1-27", **deploy)
        sealed = self.send(self.guest, "act", text="1 1-5", **deploy)
        self.assertNotIn("prompt", sealed)
        self.assertEqual(self.send(self.guest)["state"]["board"][60], "C军长")
        self.assertEqual(self.send(self.host, seen=owner["stamp"]), {"unchanged": True})
        with self.assertRaises(ValueError):
            self.send(self.guest, "act", text="2", **deploy)
        self.send(
            self.host,
            "act",
            choice="deploy",
            text="2",
            ticket=owner["prompt"]["ticket"],
        )

        def turn(actor, n):
            for _ in range(250):
                v = self.send(actor)
                if "prompt" in v:
                    self.assertEqual(v["state"]["turn"], n)
                    self.assertEqual(v["state"]["active"], v["me"])
                    return v["prompt"]
                time.sleep(0.01)
            self.fail("missing human move")

        for actor, other, n in [(self.host, self.guest, 0), (self.guest, self.host, 2)]:
            prompt = turn(actor, n)
            self.assertNotIn("prompt", self.send(other))
            choice = next(iter(prompt["choices"]))
            with self.assertRaises(ValueError):
                self.send(other, "act", ticket=prompt["ticket"], choice=choice)
            with self.assertRaises(ValueError):
                self.send(actor, "act", ticket=prompt["ticket"], choice="26-100")
            self.send(actor, "act", ticket=prompt["ticket"], choice=choice)
        turn(self.host, 4)
        state = self.send(self.host)["state"]
        self.assertEqual([e["seat"] for e in state["log"]], list("DCBA"))
        self.assertEqual(state["chat"], [])
        self.assertEqual(state["chat"], self.send(self.guest)["state"]["chat"])
        for event in state["log"]:
            self.assertNotIn("report", event)

    def test_junqi_simultaneous_deployment_progress_and_partial_resume(self):
        together = threading.Barrier(3, timeout=3)
        release = threading.Event()
        calls = []
        metered = []
        self.api.meter = lambda game, model, row: metered.append(row["seat"])

        def bot(state, task, models, *, correction=False):
            side = task[0]
            calls.append((side, correction))
            if not correction and len(calls) <= 3:
                together.wait()
            row = {"seat": side, "response": "不可公开的布阵"}
            if side == "C" and calls.count(("C", False)) == 1:
                if correction:
                    release.wait(4)
                return None, dict(row, failed="不可公开的错误", failure_kind="budget")
            return junqi_room._pieces(state, side), row

        def until(condition):
            for _ in range(300):
                view = self.send(self.host)
                if condition(view):
                    return view
                time.sleep(.01)
            self.fail("missing deployment update")

        with patch.dict(rooms.MODELS, {"fixture|one": "Mock"}), patch.object(junqi_room, "bot", bot):
            view = self.create("junqi", 4)
            for seat in "BCD":
                view = self.send(self.host, "model", seat=seat, model="fixture|one", ticket=view["ticket"])
            first = self.start()
            try:
                view = until(lambda v: set(v["deployment"]["ready"]) == {"B", "D"}
                             and v["deployment"]["retrying"] == ["C"])
                self.assertEqual(view["prompt"]["ticket"], first["prompt"]["ticket"])
                self.assertEqual(list(view["deployment"]["started"]), ["C"])
                self.assertEqual(set(view["deployment"]["seconds"]), {"B", "D"})
                self.assertEqual(self.send(self.host, seen=view["stamp"]), {"unchanged": True})
                self.assertNotIn("不可公开", str(view))
                self.assertEqual(sum(p.endswith("?") for p in view["state"]["board"]), 75)
                self.send(self.host, "act", ticket=first["prompt"]["ticket"], choice="deploy", text="1")
            finally:
                release.set()
            paused = until(lambda v: v["paused"])
            self.assertEqual(paused["deployment"]["failed"], ["C"])
            self.assertEqual(set(paused["deployment"]["ready"]), set("ABD"))
            self.assertNotIn("不可公开", str(paused))
            self.send(self.host, "resume")
            self.assertNotIn("deployment", until(lambda v: v["state"]["phase"] == "play"))
            self.assertCountEqual(metered, "BCCCD")
            self.assertEqual(calls.count(("C", True)), 1)

    def test_junqi_reset_discards_deployment_and_skips_retry(self):
        started, release = threading.Event(), threading.Event()

        def bot(state, task, models, **options):
            started.set()
            release.wait(3)
            return None, {"failed": "invalid", "failure_kind": "invalid"}

        with patch.dict(rooms.MODELS, {"fixture|one": "Mock"}), patch.object(
            junqi_room, "bot", side_effect=bot
        ) as call:
            view = self.create("junqi", 4)
            for side in "BCD":
                view = self.send(self.host, "model", seat=side, model="fixture|one", ticket=view["ticket"])
            self.start()
            try:
                self.assertTrue(started.wait(2))
                self.send(self.host, "reset")
            finally:
                release.set()
            for _ in range(300):
                with self.api.lock:
                    if not self.api.workers:
                        break
                time.sleep(.01)
            self.assertFalse(self.api.workers)
            self.assertFalse(any(c.kwargs.get("correction") for c in call.call_args_list))
            view = self.send(self.host)
            self.assertEqual(view["phase"], "lobby")
            self.assertNotIn("deployment", view)

    def test_junqi_model_deploy_retry_and_move_privacy(self):
        usage = {
            "prompt_tokens": 42,
            "completion_tokens": 9,
            "_thought": "仅供模型参考",
        }
        metered = []
        self.api.meter = lambda game, model, row: metered.append(
            (game, model, row["input_tokens"], bool(row["failed"]))
        )

        def wait_for(actor, condition):
            for _ in range(250):
                v = self.send(actor)
                if condition(v):
                    return v
                time.sleep(0.01)
            self.fail("timed out waiting for room state")

        with (
            patch.dict(rooms.MODELS, {"fixture|mock": "Test / Mock"}),
            patch("aiarena.models.connections.settings", return_value={"mode": "off", "budget": 256}),
            patch("aiarena.models.connections.token_for", return_value="fixture"),
            patch(
                "aiarena.models.connections.chat",
                side_effect=[
                    ("1 1-27", usage),
                    ("阵号 2 换位 29-1", usage),
                    ('{"tool":"deploy","formation":"左翼接力","plan":"保密阵型"}', usage),
                    ('{"tool":"play","move":1,"reason":"私人决策"}', usage),
                ],
            ) as chat,
        ):
            room = self.create("junqi", 4)
            self.send(
                self.host,
                "model",
                seat="B",
                model="fixture|mock",
                ticket=room["ticket"],
            )
            guest = self.send(
                self.guest, "join", name="仅限真人昵称", invite=self.reserve("C")
            )
            self.send(self.guest, "ready", ready=True, ticket=guest["ticket"])
            self.start()
            failed = wait_for(self.host, lambda v: v["paused"])
            self.assertEqual(failed["state"]["phase"], "deploy")
            self.assertNotIn("prompt", failed)
            self.assertIn("阵型或换位不合法", failed["pause_reason"])
            self.assertEqual(chat.call_count, 2)
            self.assertIn("重选一个阵型名", chat.call_args.kwargs["messages"][0]["content"])
            self.send(self.host, "resume")
            for actor in (self.host, self.guest):
                task = self.send(actor)["prompt"]
                self.send(
                    actor, "act", ticket=task["ticket"], choice="deploy", text="3"
                )
            host = wait_for(self.host, lambda v: "prompt" in v)["prompt"]
            self.send(
                self.host,
                "act",
                ticket=host["ticket"],
                choice=next(iter(host["choices"])),
            )
            view = wait_for(self.guest, lambda v: "prompt" in v)
            self.assertEqual(view["state"]["turn"], 2)
            self.assertEqual(
                metered,
                [
                    ("junqi", "fixture|mock", 42, failed)
                    for failed in (True, True, False, False)
                ],
            )
            self.assertEqual(chat.call_count, 4)
            for req in chat.call_args_list:
                self.assertNotIn("仅限真人昵称", str(req.kwargs["messages"]))
            for actor in (self.host, self.guest):
                public = json.dumps(self.send(actor), ensure_ascii=False)
                for value in ["仅供模型参考", "保密阵型", "私人决策"]:
                    self.assertNotIn(value, public)

    def _junqi_midgame(self, replies):
        """Resume at step 21, isolating action retries from post-move chat."""
        self.enterContext(patch("games.junqi.social.perform",
                                return_value=({"lines": [], "updates": {}}, [])))
        from games.junqi import engine as g

        model = "fixture|mock"
        self.enterContext(patch.dict(rooms.MODELS, {model: "Mock"}))
        self.enterContext(patch("aiarena.models.connections.token_for", return_value="fixture"))
        self.enterContext(
            patch("aiarena.models.connections.settings", return_value={"mode": "on", "budget": 4096})
        )
        self.chat = self.enterContext(patch("aiarena.models.connections.chat", side_effect=replies))
        self.metered = []
        self.api.meter = lambda game, key, row: self.metered.append(
            (bool(row["failed"]), row["output_tokens"])
        )
        self.create("junqi", 4)
        with self.api.lock:
            room = self.api._load(self.rid)
            room["models"]["B"] = model
            state = g.create(0)
            state.update(phase="play", turn=21, active="B")
            room.update(phase="playing", state=state)
            self.api._save(room)
        return state

    def _junqi_wait(self):
        for _ in range(300):
            view = self.send(self.host)
            if view["paused"] or view.get("prompt"):
                return view
            time.sleep(0.01)
        self.fail("No pause or human turn")

    def _junqi_advance(self, view):
        p = view["prompt"]
        self.send(self.host, "act", ticket=p["ticket"], choice=next(iter(p["choices"])))
        return self._junqi_wait()

    def test_junqi_direct_chat_does_not_consume_turn(self):
        from games.junqi import engine as g
        self.create("junqi", 4)
        model = "openai|gpt-6-luna"
        billed = []
        self.api.meter = lambda game, key, row: billed.append((game, key, row["output_tokens"]))
        with self.api.lock:
            room = self.api._load(self.rid)
            room["models"]["B"] = model
            room.update(phase="playing", state=g.create(3))
            room["state"].update(phase="play", active="A")
            self.api._save(room)
        with (
            patch.dict(rooms.MODELS, {model: "GPT"}),
            patch("games.junqi.chat.MERGE_SECONDS", .05),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.characters.profile", return_value={"personality": "毒舌", "setting": "天才棋手"}),
            patch("aiarena.models.connections.chat", return_value=(
                '{"tool":"speak","speech":"你猜我敢不敢","expression":"wink"}', {"completion_tokens": 21}
            )) as chat,
        ):
            view = self.send(self.host)
            self.assertTrue(view["canChat"])
            game = view["markGame"]
            def post(**fields):
                return self.send(self.host, "junqi_chat", markGame=game, **fields)
            sent = post(text="你这颗是40？", to="B")
            self.assertEqual(sent["prompt"]["ticket"], view["prompt"]["ticket"])
            self.assertNotIn("_talk_limits", sent["state"])
            with self.assertRaises(ValueError):
                post(text="别装了", to="B")
            for _ in range(150):
                latest = self.send(self.host)
                if len(latest["state"]["chat"]) == 2:
                    break
                time.sleep(.01)
            chat.assert_called_once()
            prompt = chat.call_args.kwargs["messages"][-1]["content"]
            # Junqi uses the short personality only, not the character backstory.
            self.assertNotIn("天才棋手", prompt)
            self.assertIn("毒舌", prompt)
            self.assertNotIn("司令", prompt)
            self.assertEqual(billed, [("junqi", model, 21)])
            self.assertEqual(latest["state"]["chat"][-1]["quote"], "t1")
            self.assertEqual(latest["state"]["chat"][-1]["seat"], "B")
            self.assertEqual(latest["prompt"]["ticket"], view["prompt"]["ticket"])
            self.assertEqual(latest["state"]["turn"], 0)
            with patch("games.junqi.chat.time.time", return_value=time.time()+2):
                post(text="别装了", to="B")
            self.assertEqual(len(self.api._threads), 0)

    def test_junqi_broadcast_invites_live_models_without_retargeting_the_message(self):
        from games.junqi import chat, engine as g, recall

        self.create("junqi", 4)
        gpt = "openai|gpt-6-luna"
        glm = "flyingrtx|workbuddy_4080:glm-5.3-flash"
        with self.api.lock:
            room = self.api._load(self.rid)
            room["models"].update(B="local", C=glm, D=gpt)
            room.update(phase="playing", state=dict(g.create(0), phase="play"))
            self.api._save(room)
        with (
            patch.dict(rooms.MODELS, {gpt: "GPT", glm: "智谱"}),
            patch.object(chat, "MERGE_SECONDS", 0),
            patch.object(self.api, "_spawn") as spawn,
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.chat", side_effect=[
                ('{"tool":"speak","speech":"先碰到我再说","expression":"smug"}', {}),
                ('{"tool":"speak","speech":"你还真敢来","expression":"wink"}', {}),
                ('{"tool":"speak","speech":"我给你撑腰","expression":"laugh"}', {}),
            ]) as call,
        ):
            view = self.send(self.host)
            def post(**fields):
                spawn.reset_mock()
                self.send(self.host, "junqi_chat", markGame=view["markGame"], **fields)
                if spawn.called:
                    fn, *args = spawn.call_args.args
                    fn(*args)
                    spawn.assert_called_once()
                return self.send(self.host)

            first = post(text="谁能阻我？我要打败GPT")
            line, answer = first["state"]["chat"]
            self.assertNotIn("to", line)
            self.assertEqual((answer["seat"], answer["to"], answer["quote"]), ("D", "A", "t1"))
            self.assertEqual(call.call_count, 1)
            with patch("games.junqi.chat.time.time", return_value=time.time() + 8):
                second = post(text="你们一起上啊")
            self.assertEqual(call.call_count, 3)
            lines = second["state"]["chat"]
            self.assertEqual([r.get("quote") for r in lines[-2:]], ["t3", "t3"])
            self.assertEqual({r["seat"] for r in lines[-2:]}, {"C", "D"})
            last = json.loads(call.call_args.kwargs["messages"][1]["content"])["事件"]
            self.assertEqual(last["发给"], "全桌")
            self.assertEqual(last["对方刚说"], "你们一起上啊")
            self.assertEqual(len(last[recall.TRANSCRIPT]), 4)
            self.assertIn(lines[-2]["quip"], last[recall.TRANSCRIPT][-1][3])
            self.assertEqual(second["prompt"]["ticket"], view["prompt"]["ticket"])
            self.assertEqual(second["state"]["turn"], 0)

    def test_junqi_human_contact_response_is_metered_and_replayed(self):
        import zlib
        from checks.test_junqi_strategy import scenario

        self.create("junqi", 4)
        model = "openai|gpt-6-luna"
        billed, prompts = [], []
        self.api.meter = lambda game, key, row: billed.append((game, key, row["output_tokens"]))
        with self.api.lock:
            table = self.api._load(self.rid)
            st = scenario({114: "A工兵", 113: "D地雷", 116: "D排长", 118: "D旗"})
            st.update(phase="play")
            st["players"]["D"]["revealed"] = True
            table["models"].update(B=model, D=model)
            table.update(phase="playing", state=st)
            self.api._save(table)
        speaking, respond = threading.Event(), threading.Event()
        deciding, release = threading.Event(), threading.Event()
        bot = self.api._bot

        def until_next(room, task, models, **options):
            if task[0] != "B":
                raise ValueError("stop after the joint decision")
            return bot(room, task, models, **options)

        def speak(*args, **kwargs):
            messages = kwargs["messages"]
            data = json.loads(messages[1]["content"])
            if "play(" in messages[0]["content"]:
                prompts.append(messages)
                if len(messages) == 2:
                    deciding.set()
                    release.wait(4)
                    return '{"tool":"inspect","square":114}', {"completion_tokens": 7}
                return '{"tool":"play","move":1,"reason":"私下判断"}', {"completion_tokens": 53}
            if data["玩家"]["身份"] == "我东":
                speaking.set()
                respond.wait(4)
                return '{"tool":"speak","speech":"快来帮我","to":"GPT"}', {"completion_tokens": 41}
            return '{"tool":"speak","speech":"我够不到啊"}', {"completion_tokens": 13}

        with (
            patch.dict(rooms.MODELS, {model: "GPT"}),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.chat", side_effect=speak) as chat,
            patch.object(self.api, "_bot", side_effect=until_next),
        ):
            view = self.send(self.host)
            try:
                moved = self.send(self.host, "act", ticket=view["prompt"]["ticket"], choice="114-113")
                self.assertEqual((moved["state"]["turn"], moved["state"]["active"]), (1, "B"))
                self.assertTrue(speaking.wait(2))
                self.assertTrue(deciding.wait(2))
                self.assertFalse(moved["state"]["chat"])
                self.send(self.host, "mark", markGame=moved["markGame"], piece="B30", ranks=["团长"])
                respond.set()
                for _ in range(200):
                    latest = self.send(self.host)
                    if len(latest["state"]["chat"]) == 2:
                        break
                    time.sleep(.01)
                self.assertEqual(latest["state"]["marks"][30]["ranks"], ["团长"])
                self.assertEqual([m["quip"] for m in latest["state"]["chat"]], ["快来帮我", "我够不到啊"])
            finally:
                respond.set()
                release.set()
                latest = self._junqi_wait()
            self.assertEqual(chat.call_count, 4)
            self.assertCountEqual(billed, [("junqi", model, n) for n in (41, 13, 7, 53)])
            self.assertEqual(len(prompts), 2)
            self.assertNotIn("快来帮我", str(prompts[0]))
            self.assertIn("快来帮我", str(prompts[1][-1]))
            self.assertNotIn("私下判断", str(latest["state"]))
            self.assertNotIn("_books", latest["state"])
            with self.api.lock:
                capture = self.api._load(self.rid)["capture"]
                records = self.api.db.execute(
                    "SELECT frame FROM junqi_frames WHERE capture=? AND turn IN (1,2) ORDER BY turn",
                    (capture,),
                ).fetchall()
                first, second = [json.loads(zlib.decompress(row[0])) for row in records]
                self.assertEqual(first["log"][0]["replies"][0]["quip"], "快来帮我")
                self.assertEqual(first["log"][0]["replies"][1]["quip"], "我够不到啊")
                self.assertNotIn("私下判断", str([first, second]))
                reason = self.api.db.execute(
                    "SELECT thought FROM junqi_thoughts WHERE capture=? AND turn=2", (capture,)
                ).fetchone()
                self.assertEqual(reason[0], "私下判断")

    def test_junqi_correct_once_and_meter_both_calls(self):
        from games.junqi import ai
        from games.junqi import engine as g

        state = self._junqi_midgame(
            [
                ("9999|私有原文", {"completion_tokens": 70}),
                ('{"tool":"play","move":2,"reason":"我先走"}', {"completion_tokens": 3}),
            ]
        )
        view = self._junqi_wait()
        self.assertFalse(view["paused"])
        move = view["state"]["log"][-1]
        self.assertEqual(move["turn"], 22)
        self.assertNotIn("assisted", move)
        self.assertEqual(
            (move["path"][0], move["path"][-1]),
            ai.menu_for(g.view(state, "B"))["B"][:2],
        )
        self.assertEqual(self.metered, [(True, 70), (False, 3)])
        retry = self.chat.call_args.kwargs["messages"]
        self.assertEqual(retry[:-1], self.chat.call_args_list[0].kwargs["messages"])
        self.assertEqual(retry[-1]["role"], "user")
        self.assertIn("调用未通过", retry[-1]["content"])
        self.assertNotIn("私有原文", str(retry) + str(view))

    def test_junqi_repairs_are_scoped_to_a_single_move(self):
        invalid = ("1或2", {"completion_tokens": 5})
        valid = ('{"tool":"play","move":1,"reason":"我先稳一手"}', {})
        self._junqi_midgame([invalid, valid, invalid, valid])
        view = self._junqi_wait()
        self.assertFalse(view["paused"])
        self.assertEqual(view["seats"]["B"]["model"], "mock")
        view = self._junqi_advance(view)
        self.assertFalse(view["paused"])
        self.assertEqual(view["state"]["turn"], 28)
        self.assertFalse(any(e.get("assisted") for e in view["state"]["log"]))
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual([len(c.kwargs["messages"]) for c in self.chat.call_args_list], [2, 3, 2, 3])

    def test_junqi_persistent_failures_pause_and_resume_at_the_same_board(self):
        bad = ("0|错误", {})
        self._junqi_midgame([bad] * 4 + [('{"tool":"play","move":1,"reason":"我先试试"}', {})])
        view = self._junqi_wait()
        self.assertTrue(view["paused"])
        self.assertIn("原模型重试", view["pause_reason"])
        self.assertEqual(view["state"]["turn"], 21)
        self.assertEqual(self.chat.call_count, 4)
        self.send(self.host, "resume")
        view = self._junqi_wait()
        self.assertNotIn("pause_reason", view)
        self.assertFalse(view["paused"])
        self.assertEqual(view["state"]["turn"], 24)
        self.assertEqual(self.chat.call_count, 5)

    def test_junqi_timeout_and_auth_pause_without_retry(self):
        from aiarena.models.connections import PlatformError

        self._junqi_midgame([TimeoutError(), PlatformError("http", "secret", 401)])
        view = self._junqi_wait()
        self.assertTrue(view["paused"])
        self.assertEqual(view["state"]["turn"], 21)
        self.send(self.host, "resume")
        view = self._junqi_wait()
        self.assertTrue(view["paused"])
        self.assertIn("鉴权失败", view["pause_reason"])
        self.assertNotIn("secret", str(view))
        self.assertEqual(self.chat.call_count, 2)

    def test_junqi_reset_during_bad_reply_cancels_correction(self):
        def reset(*args, **kwargs):
            self.send(self.host, "reset")
            return "11", {}

        self._junqi_midgame(reset)
        for _ in range(200):
            with self.api.lock:
                if self.rid not in self.api.workers:
                    break
            time.sleep(0.01)
        self.assertEqual(self.send(self.host)["phase"], "lobby")
        self.chat.assert_called_once()

    def test_mafia_speaker_repairs_only_its_own_turn(self):
        key = "openrouter|deepseek/deepseek-v4.1-flash-1214"
        metered = []
        self.api.meter = lambda game, model, record: metered.append(
            (model, bool(record["failed"]), record["usage"]["output"]))

        def reply(content, size):
            return {"choices": [{"finish_reason": "stop", "message": {"content": content}}],
                    "usage": {"completion_tokens": size}}

        def wait():
            for _ in range(150):
                if not self.api.workers:
                    return self.send(self.host)
                time.sleep(.01)
            self.fail("room did not settle")

        # The host's configured fallback routes must not affect this single-model repair case.
        with patch.dict(rooms.MODELS, {key: "test"}, clear=True), patch("aiarena.models.connections.token_for", return_value=""), \
                patch("aiarena.models.connections.settings", return_value={"mode": "on", "effort": "low", "budget": 4096}), \
                patch("aiarena.models.connections.call") as send:
            self.create("mafia", 6)
            self.join()
            room = self.api._load(self.rid)
            state = engine.standard(4041)
            state.update(phase="day_speech", remaining_speakers=["C", "A"])
            room.update(phase="playing", state=state, paused=True)
            room["models"] = dict.fromkeys("ABCDEF", key)
            self.api._save(room)
            bad = reply('{"thought":"PRIVATE"}', 22)
            send.side_effect = [bad, bad, reply('{"speech":"到我了。"}', 24)]
            self.send(self.host, "resume")
            paused = wait()
            self.assertTrue(paused["paused"])
            self.assertEqual(send.call_count, 2)
            self.assertEqual(paused["state"]["speaker"], "C")
            self.assertTrue(self.send(self.host)["paused"])
            self.send(self.host, "resume")
            recovered = wait()
            self.assertFalse(recovered["paused"])
            self.assertEqual(recovered["state"]["speaker"], "A")
            self.assertIn("prompt", recovered)
            self.assertEqual(recovered["state"]["log"][-1]["type"], "speech")
            self.assertNotIn("pause_reason", recovered)
            self.assertEqual(metered, [(key, True, 22)] * 2 + [(key, False, 24)])
            self.assertEqual(send.call_count, 3)
            first, second = [call.args[2] for call in send.call_args_list[:2]]
            self.assertEqual(first["model"], second["model"])
            self.assertEqual(first["reasoning"], second["reasoning"])
            self.assertEqual((first["max_tokens"], second["max_tokens"]), (4096, 4096))
            self.assertIn("缺少发言", second["messages"][-1]["content"])
            self.assertNotIn("PRIVATE", str(second) + str(recovered) + str(self.send(self.guest)))
            self.api._save(room)
            send.side_effect = [bad, reply('{"speech":"你说都睡了，是怎么知道的？"}', 29)]
            self.send(self.host, "resume")
            view = wait()
            self.assertFalse(view["paused"])
            self.assertEqual(view["state"]["speaker"], "A")
            self.assertIn("prompt", view)
            self.assertEqual(view["state"]["turn"], state["turn"] + 1)
            speech = [r for r in view["state"]["log"] if r["type"] == "speech"]
            self.assertEqual([r["text"] for r in speech], ["你说都睡了，是怎么知道的？"])
            self.assertFalse(speech[0]["target"])
            self.assertEqual(metered[3:], [(key, True, 22), (key, False, 29)])
            self.assertEqual(send.call_count, 5)

    def test_mafia_explicit_resume_of_dark_speaker_and_only_public_thinking_is_visible(self):
        self.create("mafia",6)
        room = self.api._load(self.rid)
        state = engine.standard(4041)
        state.update(phase="day_speech",remaining_speakers=["D","A"], turn=4)
        key = "openrouter|tencent/hy4.1-flash"
        room["models"] = dict.fromkeys("ABCDEF", key)
        for s in "BCEF":
            state["players"][s]["alive"] = False
        room.update(phase="playing",state=state,paused=True,pause_reason="模型输出达到上限，行动不完整。")
        self.api._save(room)
        started,release = threading.Event(),threading.Event()
        def reply(*args,**kwargs):
            started.set()
            release.wait(3)
            return '{"speech":"等等","memo":"PRIVATE"}', {}
        with patch.dict(rooms.MODELS,{key:"test"}), patch("aiarena.models.connections.token_for",return_value=""), \
                patch("aiarena.models.connections.chat",side_effect=reply) as send:
            try:
                self.assertTrue(self.send(self.host)["paused"])
                self.assertFalse(self.send(self.host, "resume")["paused"])
                self.assertTrue(started.wait(1))
                view = self.send(self.host)
                self.assertEqual(view["thinking"], "D")
                self.assertEqual(self.send(self.host,seen=view["stamp"]),{"unchanged":True})
                self.assertTrue(view["state"]["autonomous"])
                self.assertNotIn("pause_reason",view)
                self.assertEqual(send.call_count,1)
            finally:
                release.set()
            for _ in range(100):
                view=self.send(self.host)
                if view.get("prompt"): break
                time.sleep(.01)
            self.assertNotIn("thinking",view)
            self.assertNotIn("PRIVATE",str(view))
            self.assertEqual(view["state"]["turn"],5)
            self.assertNotIn("listenMs",view["prompt"])
            self.assertEqual(view["state"]["speaker"],"A")
            self.assertFalse(view["paused"])
            self.assertEqual(send.call_count,1)

    def test_mafia_restart_no_spontaneous_calls_and_private_ballot_retained(self):
        self.create("mafia",6)
        room = self.api._load(self.rid)
        key = "openrouter|tencent/hy4.1-flash"
        state = engine.standard(4041)
        state.update(phase="day_vote",turn=7)
        room.update(phase="playing",state=state,paused=False,answers={"B":{"target":"C","reason":"SEALED"}})
        room["models"] = dict.fromkeys("ABCDEF", key)
        room["answers"].update({s:{"target":"B"} for s in "DEF"})
        council_table.begin(room)
        self.api.workers.add(self.rid)
        self.api._save(room)
        self.api.workers.discard(self.rid)
        with patch.dict(rooms.MODELS,{key:"test"}), patch("aiarena.models.connections.token_for",return_value=""), \
                patch("aiarena.models.connections.chat",return_value=('{"target":"B","thought":"他刚改口"}',{})) as send:
            self.api = rooms.Rooms(self.path,pace=0)
            self.addCleanup(self.close_rooms,self.api)
            self.assertFalse(self.api.workers)
            send.assert_not_called()
            first = self.send(self.host)
            self.assertFalse(first["paused"])
            self.assertNotIn("thinking",first)
            self.assertNotIn("SEALED",str(first))
            for _ in range(100):
                if not self.api.workers: break
                time.sleep(.01)
            self.assertEqual(send.call_count,1)
            self.assertEqual(self.api._load(self.rid)["answers"]["B"]["reason"],"SEALED")
            self.assertEqual(self.send(self.host,seen=first["stamp"]),{"unchanged":True})
            self.assertIn("prompt",first)


    def test_mafia_repair_boundaries(self):
        state = engine.standard(4041)
        state.update(phase="day_speech", remaining_speakers=["C"])
        key = "openrouter|deepseek/deepseek-v4.1-flash-1214"
        corrected = "我再听一轮。"
        ok = json.dumps({"speech": corrected})
        for finish, text, active, expected, speech in [
            ("stop", '{"say":"我再听一轮。",}', True, 2, corrected),
            ("stop", '[{"公开发言":"我再听一轮。"}]', True, 2, corrected),
            ("stop", '{"speech":"暂无发言"}', True, 1, "暂无发言"),
            ("stop", '{"speech":"甲"} {"speech":"乙"}', True, 2, corrected),
            ("stop", "PRIVATE", True, 2, corrected),
            ("stop", "", True, 2, corrected),
            ("stop", "{}", False, 1, None),
            ("content_filter", "", True, 1, None),
            ("content_filter", "{}", True, 1, None),
            ("length", '{"speech":', False, 1, None),
        ]:
            def response(content, reason):
                return {"choices": [{"finish_reason": reason, "message": {"content": content}}]}
            with self.subTest(text=text, finish=finish), patch("aiarena.models.connections.token_for", return_value=""), \
                    patch("aiarena.models.connections.call", side_effect=[response(text, finish), response(ok, "stop")]) as send:
                move, row = council.bot(state, ("C", "day_speech", {}), {"C": key}, can_retry=lambda: active)
                self.assertEqual(send.call_count, expected)
                self.assertEqual(not row["failed"], speech is not None)
                self.assertEqual(move.get("speech"), speech)
                self.assertNotIn("PRIVATE", str(row))

    @patch("aiarena.models.connections.game_options", return_value={})
    @patch("aiarena.models.connections.settings", return_value={"mode": "on", "effort": "low", "budget": 4096})
    def test_mafia_exhausted_seer_never_peeks_or_repeats_a_sealed_choice(self, settings, overrides):
        key = "openrouter|z-ai/glm-5.3-flash"
        metered = []
        self.api.meter = lambda game, model, record: metered.append(record["usage"]["output"])
        def truncated(platform, token, body):
            if len(metered) >= 2:
                return {"choices":[{"finish_reason":"stop","message":{"content":'{"target":"E","thought":"他刚改口"}'}}],
                        "usage":{"completion_tokens":11}}
            limit = body["max_tokens"]
            return {"choices":[{"finish_reason":"length","message":{"content":"","reasoning_content":"PRIVATE"}}],
                    "usage":{"completion_tokens":limit,"completion_tokens_details":{"reasoning_tokens":limit}}}
        with patch.dict(rooms.MODELS,{key:"test"}), patch("aiarena.models.connections.call",side_effect=truncated), \
                patch("aiarena.models.connections.token_for",return_value=""):
            self.create("mafia",6)
            self.join()
            room = self.api._load(self.rid)
            room.update(phase="playing",state=engine.standard(4041),answers={"B":{"target":"E","note":"SEALED"}})
            room["models"] = dict.fromkeys("ABCDEF", key)
            room["state"]["_agency"]["agreed"] = True
            room["answers"]["C"] = {"target":"E"}
            with self.api.lock:
                self.api._save(room)
            for _ in range(200):
                if not self.api.workers:
                    break
                time.sleep(.01)
            self.assertTrue(self.send(self.host)["paused"])
            self.assertEqual(metered,[4096,4096])
            self.assertEqual(self.api._load(self.rid)["answers"]["B"]["note"], "SEALED")
            self.send(self.host, "resume")
            for _ in range(200):
                if not self.api.workers:
                    break
                time.sleep(.01)
            owner = self.send(self.host)
            self.assertFalse(owner["paused"])
            self.assertIn("prompt", owner)
            self.assertEqual(metered,[4096,4096,11])
            self.assertNotIn("PRIVATE",json.dumps(owner))
            self.assertNotIn("SEALED",json.dumps(owner))
            guest = self.send(self.guest)
            self.assertFalse(guest["paused"])
            for field in ("models","options","pause_reason","ticket","prompt","thinking"):
                self.assertNotIn(field,guest)
            saved = self.api._load(self.rid)
            self.assertEqual(saved["answers"]["D"]["target"],"E")
            self.assertEqual(saved["answers"]["B"]["note"],"SEALED")
            self.assertEqual(saved["models"]["D"],key)
            with self.assertRaises(PermissionError):
                self.send(self.guest,"model",seat="D",model="local")
            with self.assertRaises(ValueError):
                self.send(self.host,"model",seat="D",model="local")
            with patch.object(self.api, "_wake"):
                self.send(self.host,"act",ticket=owner["prompt"]["ticket"],choice="pass")
            final = self.api._load(self.rid)
            self.assertFalse(final["paused"])
            self.assertEqual(final["state"]["seer_checks"][0]["target"], "E")
            self.assertEqual(metered,[4096,4096,11])

    def test_night_progress_is_shared_by_phase_only(self):
        self.create("mafia", 6)
        self.join()
        room = self.api._load(self.rid)
        # A is a villager, B the seer, C/D wolves, F the witch.
        state = engine.standard(0)
        council.forum.enable(state, {"C": "openai|test"}, room["members"])
        room.update(state=state, phase="playing", answers={})
        brain = state["_agency"]
        villager = rooms._view(room, "A")
        self.assertEqual(villager["nightStage"], "whisper")
        self.assertNotIn("prompt", villager)
        brain["agreed"] = True
        villager = rooms._view(room, "A")
        self.assertEqual(villager["nightStage"], "wolf")
        seer = rooms._view(room, "B")
        self.assertIn("prompt", seer)
        self.assertNotIn("nightStage", seer)
        for wolf in ("C", "D"):
            room["answers"][wolf] = {"target": "E", "note": "PRIVATE"}
            self.assertEqual(rooms._view(room, "B"), seer)
            if wolf == "C":
                self.assertEqual(rooms._view(room, "A"), villager)
        self.assertEqual(rooms._view(room, "A")["nightStage"], "seer")
        room["answers"]["B"] = {"target": "D"}
        self.assertEqual(rooms._view(room, "A")["nightStage"], "witch")
        self.assertIn("prompt", rooms._view(room, "F"))
        self.assertNotIn("PRIVATE", str(rooms._view(room, "A")))
        state["day"] = 2
        hidden = rooms._view(room, "A")
        self.assertEqual(hidden["nightStage"], "powers")
        del room["answers"]["B"]
        self.assertEqual(rooms._view(room, "A"), hidden)
        room["answers"]["F"] = {"action": "pass"}
        self.assertEqual(rooms._view(room, "A"), hidden)
        room.update(paused=True)
        self.assertNotIn("nightStage", rooms._view(room, "A"))

    def test_old_rooms_cannot_restart_either_retired_mode(self):
        self.create("mafia", 6)
        for autonomous in (True, False):
            room = self.api._load(self.rid)
            state = engine.standard(2)
            state.pop("dark")
            if not autonomous:
                state.pop("_agency")
            room.update(state=state, phase="playing", paused=True)
            self.api._save(room)
            with patch.object(self.api, "_bot") as bot:
                view = self.send(self.host)
                self.assertTrue(view["paused"])
                self.assertNotIn("prompt", view)
                self.assertNotIn("canManageModels", view)
                with self.assertRaisesRegex(ValueError, "仅供回看"):
                    self.send(self.host, "model", seat="C", model="openai|test", ticket=room["ticket"])
                with self.assertRaisesRegex(ValueError, "仅供回看"):
                    self.send(self.host, "resume")
                bot.assert_not_called()

    def test_same_prompt_hidden_ballots(self):
        self.create("mafia", 6)
        self.join()
        room = self.api._load(self.rid)
        state = engine.standard(123)
        state.update(phase="day_vote")
        room.update(state=state, phase="playing")
        owner = rooms._view(room, "A")
        guest = rooms._view(room, "B")
        self.assertNotIn("nightStage", owner)
        self.api._act(
            room,
            "B",
            {"choice": "A", "ticket": guest["prompt"]["ticket"]},
        )
        self.assertEqual(rooms._view(room, "A", owner["stamp"]), {"unchanged": True})
        self.assertEqual(rooms._view(room, "A"), owner)
        self.assertNotIn("prompt", rooms._view(room, "B"))

    def test_bulk_picker_and_mixed_names(self):
        model = "test|dashscope:qwen3-35b-a3b"
        with patch.dict(rooms.MODELS, {model: "测试 / qwen3-35b-a3b"}):
            owner = self.create("mafia", 6)
            guest = self.send(self.guest, "join", name="千问", invite=self.reserve("B"))
            with self.assertRaises(ValueError):
                self.send(
                    self.host,
                    "model",
                    seat="C",
                    model=model,
                    all=True,
                    ticket=owner["ticket"],
                )
            with self.assertRaises(PermissionError):
                self.send(
                    self.guest,
                    "model",
                    seat="C",
                    model=model,
                    all=True,
                    ticket=guest["ticket"],
                )
            ready = self.send(self.guest, "ready", ticket=guest["ticket"], ready=True)
            picked = self.send(
                self.host,
                "model",
                seat="C",
                model=model,
                all=True,
                ticket=ready["ticket"],
            )
            self.assertEqual(picked["models"], dict.fromkeys("CDEF", model))
            guest_seats = self.send(self.guest)["seats"]
            self.assertEqual(
                {s: {k: v for k, v in p.items() if k != "model"} for s, p in guest_seats.items()},
                {s: {k: v for k, v in p.items() if k != "model"} for s, p in picked["seats"].items()},
            )
            self.assertEqual({s: guest_seats[s]["model"] for s in "CDEF"}, dict.fromkeys("CDEF", "qwen"))
            for secret in ("qwen3-35b-a3b", "dashscope", "test|"):
                self.assertNotIn(secret, str(guest_seats))
            self.assertFalse(picked["seats"]["B"]["ready"])
            self.assertEqual(picked["seats"]["B"]["name"], "千问")
            self.assertEqual(picked["seats"]["C"]["model"], "qwen3-35b-a3b")
            self.assertEqual(len({p["name"] for p in picked["seats"].values()}), 6)

            room = self.api._load(self.rid)
            state = engine.standard(123)
            state["phase"] = "day_vote"
            text = "A号跟B，C、D 号里有狼。AI、GPT、PK"
            state["log"].append(
                {"type": "speech", "text": text, "secret": False, "seat": "F"}
            )
            room.update(state=state, phase="playing")
            view = rooms._view(room, "A")
            self.assertEqual(
                view["state"]["log"][-1]["text"],
                "房主跟千问，小千问、老千问里有狼。AI、GPT、PK",
            )
            self.assertEqual(state["log"][-1]["text"], text)
            self.assertEqual(view["prompt"]["choices"]["B"], "千问")
            self.assertEqual(view["prompt"]["choices"]["C"], "小千问")

    def test_rent_and_winner_names_do_not_change_routes(self):
        self.create()
        self.join()
        room = self.api._load(self.rid)
        state = bay.begin(["A", "B"])
        state["log"] = [{"seat": "A", "text": "付租给 B −60"}]
        room.update(state=state, phase="playing")
        view = rooms._view(room, "A")
        self.assertIn("A", view["prompt"]["choices"])
        self.assertEqual(view["state"]["log"][0]["text"], "付租给 七七 −60")
        state.update(result="B 胜 · 总资产 5000", winner="B")
        room["phase"] = "finished"
        result = rooms._view(room, "B")["state"]
        self.assertEqual(result["result"], "七七 胜 · 总资产 5000")
        self.assertEqual(result["winner"], "B")

    def test_private_roles_and_night_decisions(self):
        state = engine.standard(6)
        state["_agency"]["agreed"] = True
        wolves = engine.alive_seats(state, team="wolf")
        seer = engine.alive_seats(state, role="seer")[0]
        villager = engine.alive_seats(state, role="villager")[0]
        witch = engine.alive_seats(state, role="witch")[0]
        choices = {
            wolves[0]: {"target": villager, "note": "先刀他"},
            seer: {"target": wolves[0]},
        }
        plan = council.pending(state, choices)
        self.assertEqual(set(plan), {wolves[1]})
        self.assertNotIn("先刀他", str(council.prompt(state, plan[wolves[1]])))
        choices[wolves[1]] = {"target": villager}
        self.assertIn(
            "save",
            council.prompt(state, council.pending(state, choices)[witch])["choices"],
        )
        choices[witch] = {"action": "save"}
        nxt = council.resolve(state, choices)
        for s in state["seats"]:
            view = council.view(nxt, s)
            revealed = {key for key, p in view["players"].items() if "role" in p}
            self.assertEqual(revealed, set(wolves) if s in wolves else {s})
            self.assertEqual(bool(view["potions"]), s == witch)
            for key in (
                "seed",
                "last_night",
                "wolf_history",
                "seer_checks",
                "pending_dawn",
            ):
                self.assertNotIn(key, view)
            secrets = {row["type"] for row in view["log"] if row["secret"]}
            expected = (
                {"wolf_chat"}
                if s in wolves
                else {"seer"}
                if s == seer
                else {"witch", "witch_sight"}
                if s == witch
                else set()
            )
            self.assertEqual(secrets, expected)

    def test_all_sizes_complete_with_mixed_seats(self):
        rng = random.Random(71)
        for name, game in rooms.GAMES.items():
            for size in game.sizes:
                for seed in range(6):
                    seats = list(string.ascii_uppercase[:size])
                    with patch("secrets.randbits", return_value=seed):
                        state = game.begin(seats)
                    match = {
                        "state": state,
                        "game": name,
                        "answers": {},
                        "phase": "playing",
                    }
                    for _ in range(1000):
                        rooms._settle(match)
                        if match["phase"] == "finished":
                            break
                        slot, task = next(iter(rooms._tasks(match).items()))
                        if name == "mafia" or task[0] in ("A", "B"):
                            prompt = game.prompt(match["state"], task)
                            key = rng.choice(list(prompt["choices"]) or [""])
                            answer = game.human(
                                match["state"],
                                task,
                                key,
                                "大家说说看" if prompt.get("required") else "",
                            )
                        else:
                            answer, _ = game.bot(
                                match["state"], task, dict.fromkeys(seats, "local")
                            )
                        match["answers"][slot] = answer
                    self.assertTrue(match["state"]["result"])
