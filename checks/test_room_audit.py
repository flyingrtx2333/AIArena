"""Room calls join the owner's ledger once, independently of player billing."""
import json
import sqlite3
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena.application import Application
from aiarena.http import models
from aiarena.models import usage_audit as audit
from aiarena.rooms import service
from aiarena.rooms.state import _hash
from games.junqi import room_usage


class RoomAudit(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        sources = {"extra": (db, threading.Lock())}
        self.store = SimpleNamespace(db=db, lock=sources["extra"][1], sources=sources,
                                     snapshots=audit.SnapshotCache(sources))
        self.app = Application.__new__(Application)
        self.app.usage = self.store
        self.rooms = self.app.private_rooms = service.Rooms(":memory:", self.app.meter_room)
        self.addCleanup(self.rooms.close)
        self.request = SimpleNamespace(app=self.app, headers={}, accepts_gzip=lambda: False,
                                       send=lambda data, status=200, **opts: (status, data, opts.get("etag")))

    def fetch(self, role="owner", snapshot=False):
        return models.usage(self.request, role, urlsplit("/api/hub/usage?snapshot=" + str(int(snapshot))))

    def test_retries_replay_and_new_game_in_same_room(self):
        model = "x|unit"
        room = dict(game="junqi", id="PRIVATE", matchTag="PRIVATE1", phase="playing")
        row = dict(seconds=2, failed="", input_tokens=5, output_tokens=3,
                   attempts=[dict(seconds=1, failed="PRIVATE")])
        with patch.object(service, "_models", return_value=[model]), \
             patch.object(service, "hooks", return_value=SimpleNamespace(bot=lambda *args: (None, row))):
            self.rooms._bot(room, ("B", "move", {}), {"B": model})
        room["matchTag"] = "PRIVATE2"
        with room_usage.scope(self.rooms, room, "B", "互动", 1):
            self.app.meter_room("junqi", model, row)
        self.assertIsNone(audit.room_match.get())
        self.assertEqual(self.fetch("player")[0], 403)
        _, raw, tag = self.fetch(snapshot=True)
        self.assertTrue(tag)
        block = json.loads(raw)
        self.assertNotIn("PRIVATE", str(block))
        self.assertNotIn(_hash("PRIVATE1"), str(block))
        new, ok, failed = [dict(zip(block["fields"], r, strict=True)) for r in block["rows"]]
        self.assertEqual(ok["category"], "room")
        self.assertEqual(ok["match"], failed["match"])
        self.assertEqual(failed["failed"], 1)
        self.assertNotEqual(new["match"], ok["match"])
        self.request.headers["If-None-Match"] = tag
        self.assertEqual(self.fetch(snapshot=True)[0], 304)
        with self.rooms.db:
            self.rooms.db.execute("INSERT INTO junqi_replays VALUES (7,'c',?,'{}')",
                                  (json.dumps({"matchTag": "PRIVATE1"}),))
        status, raw, fresh = self.fetch(snapshot=True)
        self.assertEqual(status, 200)
        self.assertNotEqual(tag, fresh)
        block = json.loads(raw)
        self.assertEqual([r[2] for r in block["rows"]], [new["match"], -7, -7])
        self.assertEqual(block, json.loads(json.dumps(self.fetch()[1])))
        self.assertEqual(self.store.db.execute("SELECT count(*) FROM usage_extra").fetchone()[0], 3)
        self.assertNotIn("PRIVATE", str(list(self.store.db.iterdump())))

    def test_debug_legacy_and_other_usage_stay_separate(self):
        db = self.store.db
        audit.initialize_debug(db)
        for game in ("mafia", "mafia", "strike", "test"):
            audit.record_extra(db, self.store.lock, game, "p|m", {}, 1, False)
        with db:
            db.execute("INSERT INTO usage_debug VALUES (2,'private','',NULL)")
        with audit.room_scope("PRIVATE"):
            self.app.meter_room("mafia", "p|m", dict(usage={"input": 9}, seconds=3, failed=""))
        with self.rooms.db:
            self.rooms.db.execute("INSERT INTO mafia_replays VALUES (5,'c','{}','{}',X'00',?)",
                                  (_hash("PRIVATE"),))
        with patch.object(audit, "PAGE_SIZE", 2):
            block = json.loads(self.fetch(snapshot=True)[1])
        self.assertEqual([(r[-1], r[2]) for r in block["rows"]], [
            ("room", -5), ("debug", None), ("other", None), ("debug", None), ("room", None)])
        self.assertEqual(block["rows"][0][7], 9)
