"""Private traces require the site owner and access to this particular game."""
import json
import sqlite3
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena.http import games
from aiarena.models import connections
from aiarena.rooms.service import Rooms
from checks.test_mafia_dark import table, seats
from checks.test_mafia_protocol import reply, GEMINI
from games.mafia import ai, multiplayer, replays, traces


class TraceTest(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        self.store = SimpleNamespace(db=db, lock=threading.Lock())
        db.execute("CREATE TABLE matches(id INTEGER, result TEXT)")
        db.execute("INSERT INTO matches VALUES(1,''),(2,'win')")
        traces.initialize(db)
        self.st = table()
        self.me = seats(self.st, "villager")[0]
        self.wolf, ally = seats(self.st, "wolf")
        self.st.update(phase="day_vote", pk=[self.wolf, ally])
        self.models = {self.me: GEMINI}
        self.req = SimpleNamespace(app=SimpleNamespace(sources={"mafia": self.store}),
                                   headers={}, server=SimpleNamespace(access=SimpleNamespace(cookie="arena")),
                                   send=lambda item, code=200, **kw: (code, item, kw))
        for item in (patch.object(connections, "settings", return_value=dict(mode="auto", effort="low", budget=4096)),
                     patch.object(connections, "token_for", return_value="FAKE_SECRET")):
            item.start()
            self.addCleanup(item.stop)

    def get(self, query, role="owner"):
        return games.get(self.req, role, "mafia", "traces", urlsplit("?"+query))

    def test_transport_fallback_retry_and_redaction(self):
        refused = connections.PlatformError("bad_request", "PRIVATE_ERROR FAKE_SECRET", 400)
        self.st["_agency"]["memos"][self.me] = "PRIVATE_MEMO"
        good = {"choices":[{"finish_reason":"stop","message":{"content":json.dumps({"target": self.wolf, "thought":"PRIVATE_NOTE"})}}]}
        good["choices"][0]["message"].update(reasoning_content="PRIVATE FAKE_SECRET", thought_signature="OPAQUE")
        good["usage"] = {"note": "PRIVATE", "completion_tokens_details": {"reasoning_tokens": "PRIVATE"}}
        with patch.object(connections, "call", side_effect=[refused,good]) as send, traces.scope(self.store, "1"):
            _, record = ai._call_model(self.st, self.me, GEMINI, "day_vote", self.models)
        self.assertIsNone(connections.request_observer.get())
        self.assertNotIn("PRIVATE", str(record))
        self.assertEqual(self.get("id=1")[0],404)
        self.store.db.execute("UPDATE matches SET result='win'")
        for query in ("id=1", "id=1&seq=1"):
            self.assertEqual(self.get(query, "spectator")[0],403)
        code, listing, options = self.get("id=1")
        self.assertEqual(code,200)
        self.assertIn("no-store", options["cache"])
        self.assertNotIn("BAD_DRAFT",str(listing))
        rows = listing["calls"]
        self.assertEqual([(r["attempt"],r["send"]) for r in rows], [(1,1),(2,1)])
        self.assertEqual(rows[0]["error"],"HTTP 400")
        for r, call in zip(rows,send.call_args_list):
            query = f"id=1&seq={r['seq']}"
            code, data, options = self.get(query)
            self.assertEqual(code,200)
            self.assertEqual(data["request"]["model"],call.args[2]["model"])
            self.assertNotRegex(str(data),"FAKE_SECRET|PRIVATE_ERROR|OPAQUE")
            self.assertEqual(self.get(query.replace("id=1","id=2"))[0],404)
            self.assertNotIn("PRIVATE", str(data))
        self.assertEqual(data["response"]["choices"][0]["finish_reason"],"stop")

    def test_rejected_actions_and_legacy_retries(self):
        invalid = reply("vote", {"target": "BAD_DRAFT"})
        valid = reply("vote", {"target": self.wolf})
        limited = {"choices": [{"finish_reason": "length", "message": {"content": ""}}],
                   "usage": {"completion_tokens": 4096, "completion_tokens_details": {"reasoning_tokens": 4096}}}
        with traces.scope(self.store, "2"), patch.object(
            connections, "call", side_effect=[invalid, valid, limited, limited, valid]
        ):
            for _ in range(3):
                ai._call_model(self.st, self.me, GEMINI, "day_vote", self.models)
        calls = traces.read(self.store, 2)["calls"]
        self.assertEqual([r["accepted"] for r in calls], [False, True, False, False, True])
        self.assertEqual([r["error"] for r in calls], ["目标无效", None, "输出未完成", "输出未完成", None])
        self.assertNotIn("BAD_DRAFT", str(calls))
        self.store.db.execute("UPDATE mafia_traces SET meta=json_set(json_remove(meta,'$.accepted'),'$.error',NULL)")
        legacy = traces.read(self.store, 2)["calls"]
        self.assertEqual([r["error"] for r in legacy], ["回复无效", None, "输出未完成", "输出未完成", None])

    def test_live_room_scope_usage_and_legacy_receipts(self):
        self.assertTrue(self.get("access=1")[1]["rooms"])
        self.assertFalse(self.get("access=1", "spectator")[1]["rooms"])
        api = self.req.app.private_rooms = Rooms(":memory:")
        self.addCleanup(api.close)
        # This test drives the bot itself. Saving the live room must not start a second writer.
        wake = patch.object(api, "_wake")
        wake.start()
        self.addCleanup(wake.stop)
        room = api._create({"game":"mafia","size":8,"name":"北风"}, "owner", None)
        room.update(state=self.st, phase="playing", matchTag="only-this-hand")
        api._save(room)
        query = f"room={room['id']}&match={traces.room_key(room)}"
        response = reply("vote", {"target":self.wolf}, prompt_tokens=123, completion_tokens=46,
                         prompt_cache_hit_tokens=7, completion_tokens_details={"reasoning_tokens":22})
        with patch.object(connections, "call", return_value=response):
            multiplayer.bot(api, room, (self.me,"day_vote",{}), self.models)
        for legacy in (False, True):
            if legacy:
                api.db.execute("UPDATE mafia_traces SET meta=json_remove(meta,'$.usage')")
            code, data, opts = self.get(query)
            self.assertEqual(code,200)
            self.assertIn("no-store",opts["cache"])
            self.assertNotIn("messages", str(data))
            self.assertEqual(data["calls"][0]["usage"], dict(input=123,output=46,cached=7,reasoning=22))
        detail = query + "&seq=1"
        self.assertIn("messages", self.get(detail)[1]["request"])
        self.assertNotIn("tools", self.get(detail)[1]["request"])
        self.assertNotIn("content", str(self.get(detail)[1]))
        # Site owners can also be competing players. Neither a listing nor a
        # direct lookup may identify a secret skill during the game.
        self.st.update(phase="night", pk=[])
        with patch.object(connections, "call", return_value=reply("wolf_vote", {"target": "pass"})):
            multiplayer.bot(api, room, (self.wolf, "night", {}), {self.wolf: GEMINI})
        self.assertEqual(api.db.execute("SELECT count(*) FROM mafia_traces").fetchone()[0], 2)
        self.assertEqual([c["seq"] for c in self.get(query)[1]["calls"]], [1])
        self.assertEqual(self.get(query + "&seq=2")[0], 404)
        for q in (query,detail):
            self.assertEqual(self.get(q, "spectator")[0],403)
            self.assertEqual(self.get(q.replace("match=", "match=stale"))[0],404)
        room.update(creator="other")
        api._save(room)
        self.assertEqual(self.get(detail)[0],404)
        room.update(creator="owner", matchTag="another-hand")
        api._save(room)
        self.assertEqual(self.get(query)[0],404)
        self.assertEqual(self.get(f"room={room['id']}&match={traces.room_key(room)}&seq=1")[0],404)

    def test_room_archive_independent_of_ticket_and_access(self):
        api = self.req.app.private_rooms = Rooms(":memory:")
        self.addCleanup(api.db.close)
        room = api._create({"game":"mafia","size":8,"name":"北风"}, "owner", None)
        room.update(state=self.st,matchTag="match-one")
        with patch.object(connections, "call", return_value=reply("vote", {"target":self.wolf})):
            multiplayer.bot(api, room, (self.me,"day_vote",{}), self.models)
        room.update(ticket="rotated", phase="finished")
        self.st.update(result="胜",winner_team="good")
        replays.save(api.db,room,42,{s:{"name":s} for s in self.st["seats"]})
        replays.prune(api.db)
        query = "id="+str(room["replay_id"])
        self.assertEqual(len(self.get(query)[1]["calls"]),1)
        self.assertEqual(self.get(query+"&seq=1","spectator")[0],403)
        self.assertIn("tools",self.get(query+"&seq=1")[1]["request"])
        self.assertNotIn("trace_key",str(replays.listing(api.db,lambda _: "A")))
        api.db.execute("UPDATE mafia_replays SET audience=?", (json.dumps({"creator":"other","members":{},"id":"another"}),))
        self.assertEqual(self.get(query)[0],404)
        self.assertNotEqual(traces.room_key(room),traces.room_key(dict(room,matchTag="match-two")))
        api.db.execute("DELETE FROM mafia_replays")
        replays.prune(api.db)
        self.assertEqual(api.db.execute("SELECT COUNT(*) FROM mafia_traces").fetchone()[0],0)

    def test_debrief_complete_output_is_accepted_even_at_token_limit(self):
        self.st.update(result="平局", win_reason="测试")
        model = "flyingrtx|workbuddy_4080:minimax-m3.1-flash"
        def response(reason):
            return {"choices":[{"message":{"content":'{"speech":"我投错了。"}'}, "finish_reason":reason}]}
        with traces.scope(self.store, "2"), patch.object(
            connections, "call", side_effect=[response("length"), response("stop")]
        ) as send:
            move, record = ai._call_model(self.st, self.me, model, "debrief", {self.me:model},
                                         extra={"thread":[{"seat":self.wolf,"text":"你好菜啊"}]})
        self.assertEqual(move["speech"], "我投错了。")
        self.assertFalse(record["failed"])
        call, = traces.read(self.store, 2)["calls"]
        self.assertTrue(call["accepted"])
        self.assertIsNone(call["error"])
        self.assertEqual([r.args[2]["max_tokens"] for r in send.call_args_list], [4096])
        self.assertIn("你好菜啊", send.call_args.args[2]["messages"][1]["content"])

    def test_timeout_and_unrelated_requests(self):
        provider, model = GEMINI.split("|")
        with patch.object(connections,"call",side_effect=TimeoutError("FAKE_SECRET")):
            with traces.scope(self.store,"2"), traces.attempt(self.st, self.me, "day_vote", provider, "FAKE_SECRET", 1):
                with self.assertRaises(TimeoutError):
                    connections.chat(provider, "FAKE_SECRET", model, "你好", 512)
            with self.assertRaises(TimeoutError):
                connections.chat(provider, "FAKE_SECRET", model, "不记录", 512)
        row, = self.get("id=2")[1]["calls"]
        self.assertEqual(row["error"], "TimeoutError")
        self.assertIsNone(self.get("id=2&seq=1")[1]["response"])
