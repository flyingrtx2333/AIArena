"""Room transitions, audience safety and participant-only conversations."""
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from games.mafia import multiplayer as council_table
from aiarena.rooms import service as rooms
from games.mafia import ai, debrief, engine, identity
from checks.mafia_fixtures import POOL, discussion
from games.mafia import room as council


def client():
    return SimpleNamespace(server=SimpleNamespace(access=SimpleNamespace(cookie="arena", host=None)), headers={})


class Social(unittest.TestCase):
    def setUp(self):
        # These fixtures exercise play after everyone has opted in. The real
        # decision flow and transport gate are covered in test_room_consent.
        self.enterContext(patch("aiarena.rooms.consent._allowed", return_value=True))
        self.api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(self.api.close)
        self.host, self.guest, self.third = client(), client(), client()
        self.member = {"id": "friend", "name": "小舟", "avatar": "yi"}
        self.wake = patch.object(self.api, "_wake")
        self.wake.start()
        self.addCleanup(self.wake.stop)
        first = self.send(self.host, "create", game="mafia", size=6, name="晚风")
        self.id = first["id"]
        self.first = first
        self.enterContext(patch.dict(rooms.MODELS, {key: key for key in POOL}))
        self.edit("model", seat="B", model=POOL[-1], all=True)

    def send(self, actor, action="read", **fields):
        result, cookie = self.api.request(
            actor, "owner" if actor is self.host else "spectator",
            dict({"id": getattr(self, "id", None), "action": action}, **fields),
            member=self.member if actor is self.guest else None)
        if cookie:
            actor.headers["Cookie"] = cookie.split(";")[0]
        return result

    def edit(self, action, **fields):
        return self.send(self.host, action, ticket=self.send(self.host)["ticket"], **fields)

    def join(self):
        v = self.edit("reserve", seat="B")
        self.send(self.guest, "join", invite=v["invites"]["B"])
        return self.send(self.guest, "ready", ready=True, ticket=self.send(self.guest)["ticket"])

    def test_enter_joined_then_choose_never_creates(self):
        self.join()
        self.assertEqual(self.send(self.guest, "enter", game="mafia")["me"], "B")
        self.send(self.guest, "create", game="mafia", size=8)
        self.assertEqual(self.send(self.guest, "enter", game="mafia"), {"choose": True})
        self.assertEqual(len(self.api._all()), 2)

    def test_add_remove_and_fill_do_not_change_others(self):
        self.join()
        reserved = self.edit("reserve", seat="F")
        opened = self.edit("openSeats", count=2)
        self.assertEqual(opened["invites"]["F"], reserved["invites"]["F"])
        self.assertTrue(opened["seats"]["B"]["ready"])
        self.send(self.third, "join", invite=opened["invites"]["C"], name="青云")
        self.edit("remove", seat="C")
        with self.assertRaises(ValueError):
            self.edit("start", fill=True)
        self.edit("cancel_invite", seat="F")
        self.assertTrue(self.edit("size", size=6)["seats"]["B"]["ready"])
        self.assertEqual(self.edit("start", fill=True)["phase"], "playing")
        with self.assertRaises(PermissionError):
            self.send(self.third, "join", invite=opened["invites"]["D"], name="青云")

    def test_saved_setup_and_closed_or_reset_requires_current_match(self):
        self.edit("size", size=8)
        self.edit("model", seat="B", model=POOL[-1], all=True)
        self.edit("swap", seat="C")
        started = self.edit("start")
        reset = self.send(self.host, "reset", closeVersion=started["closeVersion"])
        new = self.edit("start")
        for action in ("close", "reset", "rematch"):
            for version in ({}, {"closeVersion": started["closeVersion"]}, {"closeVersion": reset["closeVersion"]}):
                with self.assertRaisesRegex(ValueError, "重新确认"):
                    self.send(self.host, action, **version)
        self.assertEqual(self.send(self.host)["match"], new["match"])
        self.assertEqual(self.send(self.guest, "index")["previous"], {})
        quick = self.send(self.host, "quick", game="mafia", size=6, name="新局")
        self.assertEqual(quick["me"], "C")
        self.assertEqual(len(quick["seats"]), 8)
        self.assertEqual(quick["phase"], "playing")
        self.assertNotEqual(quick["id"], self.id)

    def test_host_transfer_separates_management_from_billing(self):
        key = POOL[0]
        provider, model_id = key.split("|", 1)
        bare_model = model_id.split(":", 1)[-1].split("/", 1)[-1]
        with patch.dict(rooms.MODELS, {key: "test"}):
            self.edit("model", seat="C", model=key)
            reserved = self.edit("reserve", seat="B")
            preview = self.send(self.guest, "read", invite=reserved["invites"]["B"])
            for secret in (key, provider + "|", model_id, bare_model):
                self.assertNotIn(secret, str(preview))
            self.send(self.guest, "join", invite=reserved["invites"]["B"])
            joined = self.send(self.guest)
            for secret in (key, provider + "|", model_id, bare_model):
                self.assertNotIn(secret, str(joined))
            v = self.edit("transfer", seat="B")
            self.assertFalse(v["owner"])
            with self.assertRaises(PermissionError):
                self.send(self.host, "start", ticket=v["ticket"])
            manager = self.send(self.guest)
            self.assertTrue(manager["owner"])
            self.assertEqual(manager["options"], {})
            self.assertFalse(manager["canManageModels"])
            for secret in (key, provider + "|", model_id, bare_model):
                self.assertNotIn(secret, str(manager))
            self.assertEqual(self.send(self.host, "index")["rooms"][0]["hostName"], "小舟")
            self.send(self.host, "leave", ticket=manager["ticket"])
            self.assertEqual(self.send(self.guest)["me"], "B")
            self.assertEqual(self.send(self.host, "index")["rooms"], [])

    def test_presence_and_approved_spectator_is_public_only(self):
        self.join()
        self.send(self.guest, "social", away=True)
        self.assertEqual(self.send(self.host, "social")["presence"]["B"], "away")
        with patch.object(time, "monotonic", return_value=time.monotonic()+25):
            self.assertEqual(self.send(self.host, "social")["presence"]["B"], "offline")
        token = self.send(self.third, "watch_apply", code=self.first["code"], name="阿明")
        self.assertEqual(self.send(self.third, "watch", **token), {"waiting": True})
        key = self.send(self.host, "social")["audience"][0]["key"]
        with self.assertRaises(PermissionError):
            self.send(self.guest, "social", key=key, decision="allow")
        self.send(self.host, "social", key=key, decision="allow")
        v = self.edit("start")
        d = self.api._load(self.id)
        d["state"]["log"].append(dict(type="seer", secret=True, text="SECRET", seat="A"))
        self.api._save(d)
        live = self.send(self.third, "watch", **token)
        self.assertEqual(set(live), {"title","label","players","events"})
        self.assertNotIn("SECRET", str(live))
        self.assertNotIn(v["match"], str(live))
        self.assertNotIn("role", str(live))
        with self.assertRaises(PermissionError):
            self.send(self.third, "social")
        self.send(self.host, "social", key=key, decision="remove")
        with self.assertRaises(PermissionError):
            self.send(self.third, "watch", **token)

    def test_no_out_of_turn_raise(self):
        d = self.api._load(self.id)
        d.update(phase="playing", matchTag=rooms._new_ticket(), state=engine.standard(4041))
        d["state"].update(phase="day_speech", remaining_speakers=list("BCDEFA"))
        council_table.begin(d)
        self.api._save(d)
        view = self.send(self.host)
        self.assertNotIn("floor", view)
        with self.assertRaises(ValueError):
            self.send(self.host, "raise", match=view["match"], floor="stale")
        self.assertEqual(self.api._load(self.id)["ticket"], d["ticket"])

    @patch.object(ai.connections, "game_options", return_value={})
    def test_debrief_real_transport_uses_configured_budget(self, overrides):
        state = engine.standard(4)
        state.update(result="平局", win_reason="测试")
        answer = {"choices": [{"message": {"content": '{"speech":"晚上好。"}'}, "finish_reason": "stop"}]}
        # Stub the wire only. Mocking chat itself skips provider preset validation.
        for model, budget in [
            ("gemini|models/gemini-3.5-flash-lite", 4096),
            ("flyingrtx|workbuddy_4080:hy4.1-flash", 4096),
            ("openai|gpt-6-luna", 256),
            ("flyingrtx|kimi-k3", 4096),
        ]:
            opts = ai.connections.options({"budget": budget})
            with self.subTest(model=model), patch.object(ai.connections, "settings", return_value=opts), \
                 patch.object(ai.connections, "token_for", return_value="fixture"), \
                 patch.object(ai.connections, "call", return_value=answer) as transport:
                move, record = council.bot(state, ("B", "debrief", {"thread": [{"seat": "A", "text": "hi"}]}),
                                           {"B": model})
                self.assertFalse(record["failed"])
                self.assertEqual(move["speech"], "晚上好。")
                transport.assert_called_once()
                payload = transport.call_args.args[2]
                self.assertEqual(payload.get("max_tokens", payload.get("max_completion_tokens")), budget)
                self.assertEqual(opts["budget"], budget)

    def test_debrief_malformed_reply_has_one_retry(self):
        state = engine.standard(4)
        state.update(result="平局", win_reason="测试")
        models = {"B": "openai|fixture"}
        state["_cast"] = identity.cast(state["seats"], models)
        def malformed(*args, **kwargs):
            self.assertEqual(args[4], 8192)
            self.assertEqual(args[5]["mode"], "on")
            return "malformed", {"_finish": "stop"}
        with patch.object(ai.connections, "settings", return_value={"budget": 8192, "mode": "on", "effort": "high"}), \
             patch.object(ai.connections, "token_for", return_value="fixture"), \
             patch.object(ai.connections, "chat", side_effect=malformed) as request:
            _, record = ai._call_model(state, "B", models["B"], "debrief", models,
                                       extra={"thread": [{"seat": "A", "text": "为什么投我？"}]})
            self.assertTrue(record["failed"])
            self.assertEqual(request.call_count, 2)

    def test_debrief_failed_wave_refunds_only_the_missing_reply(self):
        self.join()
        room = self.api._load(self.id)
        room["models"].update(C=POOL[0], D=POOL[1])
        st = engine.standard(4041)
        room.update(phase="playing", state=st, matchTag=rooms._new_ticket())
        council_table.begin(room)
        st.update(result="平局", winner_team="draw", winner="", win_reason="测试", phase="done")
        room.update(phase="finished")
        self.api._save(room)
        view = self.send(self.host)
        mid, match = view["replay_id"], view["match"]
        question = dict(match=match, text="@GPT @Gemini hi", request_id="partial-wave")
        started, release = threading.Event(), threading.Event()
        def reply(room, task, routes):
            if task[0] == "C":
                return {}, {"failed": "private detail", "failure_kind": "timeout"}
            started.set()
            release.wait(3)
            return {"speech": "你好呀。"}, {}
        with patch.object(self.api, "_bot", side_effect=reply) as bot:
            self.assertEqual(self.send(self.host, "discuss", **question)["remaining"], 10)
            try:
                self.assertTrue(started.wait(2))
                partial = self.send(self.host, "discuss", **question)
                self.assertEqual(partial["pending_seats"], ["D"])
                self.assertEqual(partial["remaining"], 11)
                self.assertEqual(self.send(self.guest, "discussion", match=match)["remaining"], 12)
                self.assertEqual(partial["messages"][-1]["cause"], "timeout")
                self.assertNotIn("private detail", str(partial))
            finally:
                release.set()
            for _ in range(200):
                result = self.send(self.host, "discussion", match=match)
                if not result["pending"]:
                    break
                time.sleep(.01)
            self.assertNotIn(mid, self.api.discussing)
            self.assertEqual(bot.call_count, 2)
            self.assertEqual(result["remaining"], 11)
            self.assertNotIn("暂时无法回答", discussion(st, "C", result["messages"] + [{"seat":"A","text":"你好"}]))
        # Failed replies remain free after reopening the room.
        with self.api.lock:
            debrief.append(self.api.db, mid, {"seat":"A", "text":"hi", "responders":["C"]})
            debrief.append(self.api.db, mid, {"seat":"C", "to":"A", "error":True, "text":"暂时无法回答"})
        self.assertEqual(self.send(self.host, "discussion", match=match)["remaining"], 11)

    def test_debrief_smart_reply_is_bounded_and_idempotent(self):
        d = self.api._load(self.id)
        d["models"].update(C=POOL[0], D=POOL[1], E=POOL[2])
        st = engine.standard(4041)
        d.update(phase="playing", state=st, matchTag=rooms._new_ticket())
        council_table.begin(d)
        for seat in ("C", "D"):
            engine._append_log(st, "wolf_chat", "首夜提出袭击A", seat=seat, target="A", secret=True)
        engine._append_log(st, "speech", "OTHER_SECRET", seat="E", secret=True)
        st.update(result="平局", winner_team="draw", winner="", win_reason="测试", phase="done")
        d.update(phase="finished")
        self.api._save(d)
        v = self.send(self.host)
        mid, match = v["replay_id"], v["match"]
        calls = []
        def reply(room, task, routes):
            calls.append(task[0])
            context = discussion(room["state"], task[0], task[2]["thread"])
            self.assertNotIn("OTHER_SECRET", context)
            self.assertIn("首夜提出袭击" + st["_cast"]["names"]["A"], context)
            return {"speech": "首夜我确实提议过袭击你。"}, {}
        with patch.dict(rooms.MODELS, {k: "test" for k in POOL[:3]}), patch.object(self.api, "_bot", side_effect=reply):
            req = dict(match=match, text="开局为什么要打我？", request_id="smart-wave-1")
            response = self.send(self.host, "discuss", **req)
            self.assertEqual(response["pending_seats"], ["C", "D"])
            self.assertEqual(response["remaining"], 10)
            for _ in range(200):
                with self.api.lock:
                    if mid not in self.api.discussing:
                        break
                time.sleep(.01)
            retry = self.send(self.host, "discuss", **req)
            self.assertEqual(len(retry["messages"]), 3)
            self.assertEqual(retry["remaining"], 10)
            self.assertEqual(calls, ["C", "D"])
            self.assertEqual(self.send(self.host, "discussion", match=match)["remaining"], 10)
            self.assertEqual(calls, ["C", "D"])
        row = debrief.question(st, "A", {"text":"@"+st["_cast"]["names"]["C"]+" @"+st["_cast"]["names"]["D"]+" 怎么看？"}, [])
        self.assertEqual(debrief.respondents(st, row, rooms._desk(d), []), ["C", "D"])

    def test_private_postmatch_answer_survives_rematch(self):
        self.join()
        d = self.api._load(self.id)
        d["models"]["C"] = POOL[0]
        s = engine.standard(4041)
        d.update(phase="playing", state=s, matchTag=rooms._new_ticket())
        council_table.begin(d)
        s.update(result="平局", winner_team="draw", winner="", win_reason="测试", phase="done")
        s["_agency"]["memos"] = {"D": "OTHER PRIVATE_TRAIT", "C": "MY_PLAN SELF"}
        d.update(phase="finished")
        self.api._save(d)
        v = self.send(self.host)
        mid = v["replay_id"]
        with self.assertRaises(PermissionError):
            self.send(self.third, "discussion", match=v["match"])
        wait = threading.Event()
        self.addCleanup(wait.set)

        def reply(room, task, routes):
            wait.wait(3)
            return {"speech":"我当时没有投票。"}, {}
        with patch.dict(rooms.MODELS,{POOL[0]:"GPT"}), patch.object(self.api, "_bot", side_effect=reply):
            resp = self.send(self.guest, "discuss", match=v["match"], text="@GPT 你投了谁？")
            self.assertEqual(resp["pending"],"C")
            prompt = discussion(s, "C", resp["messages"])
            self.assertIn("SELF", prompt)
            self.assertIn("MY_PLAN", prompt)
            self.assertNotIn("PRIVATE_TRAIT", prompt)
            self.assertNotIn("OTHER", prompt)
            self.assertIn("小舟问你：", prompt)
            with self.assertRaises(ValueError):
                self.send(self.host, "rematch", closeVersion=v["closeVersion"])
            self.send(self.guest, "again", ready=True, match=v["match"])
            new = self.send(self.host, "rematch", closeVersion=v["closeVersion"])
            self.assertNotEqual(v["match"],new["match"])
            self.assertEqual(new["seats"]["C"],v["seats"]["C"])
            wait.set()
            for _ in range(200):
                with self.api.lock:
                    if mid not in self.api.discussing:
                        break
                time.sleep(.01)
            frame = self.api.room_history("mafia", self.host, "owner", mid, s["turn"])
            self.assertEqual(len(frame["state"]["discussion"]), 2)
            with self.assertRaises(ValueError):
                self.send(self.guest, "discuss", match=v["match"], text="hello")
            self.assertNotIn("discussion",self.send(self.guest)["state"])
