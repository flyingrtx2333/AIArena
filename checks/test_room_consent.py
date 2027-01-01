"""Consent is personal and precedes model transport, including retries and legacy rooms."""
import sqlite3
import tempfile
import unittest
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

from aiarena.models import connections
from aiarena.rooms import consent, service
from checks.test_room_codes import client
from games.junqi import room_usage

A, B = "openai|gpt-6-luna", "deepseek|deepseek-chat"


class RoomConsent(unittest.TestCase):
    def setUp(self):
        self.api = service.Rooms(":memory:")
        self.addCleanup(self.api.close)
        self.spawn = self.enterContext(patch.object(self.api, "_spawn"))
        self.enterContext(patch.dict(service.MODELS, {A: "GPT", B: "DeepSeek"}, clear=True))
        self.host, self.other = client(), client()
        self.create()

    def create(self):
        first = self.send(self.host, "create", game="junqi", size=4, name="秋天")
        self.id = first["id"]
        self.assertNotIn("aiPrivacy", first)

    def send(self, who, action="read", **kw):
        view, cookie = self.api.request(who, "owner" if who is self.host else "spectator",
                                        dict(id=kw.pop("id", getattr(self, "id", "")), action=action, **kw))
        if cookie:
            who.headers["Cookie"] = cookie.split(";")[0]
        return view

    def edit(self, action, **kw):
        return self.send(self.host, action, ticket=self.send(self.host)["ticket"], **kw)

    def select(self, key=A):
        return self.edit("model", seat="B", model=key, all=True)

    def decide(self, who, allow=True):
        return self.send(who, "ai_consent", scope=self.send(who)["aiPrivacy"]["scope"], allow=allow)

    def test_no_proxy_or_implicit_grant_and_no_spectator_disclosure(self):
        self.select()
        offer = self.edit("reserve", seat="C")
        invite = offer["invites"]["C"]
        self.assertNotIn("aiPrivacy", self.send(self.other, invite=invite))
        guest = self.send(self.other, "join", invite=invite, name="小舟")
        self.assertEqual(guest["aiPrivacy"]["providers"], ["OpenAI"])
        self.assertNotIn(A, str(guest))
        self.send(self.other, "ready", ticket=guest["ticket"], ready=True)
        before = self.decide(self.host)
        self.assertEqual(before["aiPrivacy"]["waiting"], 1)
        with self.assertRaises(ValueError):
            self.send(self.other, "ai_consent", scope=before["aiPrivacy"]["scope"], allow=True)
        with self.assertRaises(PermissionError):
            self.send(client(), "ai_consent", scope=guest["aiPrivacy"]["scope"], allow=True)
        with self.assertRaisesRegex(ValueError, "第三方 AI"):
            self.edit("start", allow=True)
        self.spawn.assert_not_called()
        self.decide(self.other)
        self.assertEqual(self.send(self.host, seen=before["stamp"])["aiPrivacy"]["waiting"], 0)
        self.assertEqual(self.edit("start")["phase"], "playing")
        self.assertTrue(self.spawn.called)

    def test_scope_change_and_room_reuse(self):
        original = self.select()["aiPrivacy"]
        with self.assertRaises(ValueError):
            self.decide(self.host, "true")
        self.decide(self.host)
        self.assertFalse(self.select(B)["aiPrivacy"]["allowed"])
        with self.assertRaises(ValueError):
            self.send(self.host, "ai_consent", scope=original["scope"], allow=True)
        self.assertFalse(self.select()["aiPrivacy"]["allowed"])
        self.decide(self.host)
        self.create()
        self.assertNotEqual(self.select()["aiPrivacy"]["scope"], original["scope"])
        self.assertTrue(consent.pending(self.api._load(self.id)))

    def account_decision(self, info, allow=True):
        return self.send(self.host, "ai_consent", scope=info["scope"],
                         accountScope=info["accountScope"], allow=allow)

    def test_account_grants_follow_provider_across_games_not_seats(self):
        initial = self.select()["aiPrivacy"]
        self.account_decision(initial)
        self.assertFalse(self.select(B)["aiPrivacy"]["allowed"])
        self.assertTrue(self.select()["aiPrivacy"]["allowed"])
        lineup = self.edit("model", seat="C", model=B)["aiPrivacy"]
        self.assertFalse(lineup["allowed"])
        with self.assertRaises(ValueError):
            self.send(self.host, "ai_consent", scope=lineup["scope"],
                      accountScope=initial["accountScope"], allow=True)
        self.account_decision(lineup)
        self.id = self.send(self.host, "create", game="mafia", size=6, name="秋天")["id"]
        self.assertTrue(self.select(B)["aiPrivacy"]["allowed"])
        guest = self.edit("reserve", seat="C")["invites"]["C"]
        joined = self.send(self.other, "join", invite=guest, name="来客")["aiPrivacy"]
        self.assertNotIn("accountScope", joined)
        self.assertFalse(joined["allowed"])
        with self.assertRaises(ValueError):
            self.send(self.other, "ai_consent", scope=joined["scope"],
                      accountScope=initial["accountScope"], allow=True)
        self.assertTrue(self.decide(self.other)["aiPrivacy"]["allowed"])
        self.account_decision(self.send(self.host)["aiPrivacy"], False)
        self.assertTrue(self.select()["aiPrivacy"]["allowed"])

    def test_account_grant_survives_service_restart(self):
        self.account_decision(self.select()["aiPrivacy"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "rooms.db"
            with closing(sqlite3.connect(path)) as db:
                self.api.db.backup(db)
            with closing(service.Rooms(path)) as restarted:
                created = restarted.request(client(), "owner", dict(action="create", game="junqi",
                                            size=4, name="秋天"))[0]
                selected = restarted.request(client(), "owner", dict(action="model", id=created["id"],
                                             ticket=created["ticket"], seat="B", model=A, all=True))[0]
                self.assertTrue(selected["aiPrivacy"]["allowed"])

    def test_withdrawal_does_not_restore_legacy_room_grant(self):
        self.select()
        legacy = self.id
        self.assertNotIn("accountScope", self.decide(self.host)["aiPrivacy"])
        self.create()
        shared = self.account_decision(self.select()["aiPrivacy"])
        self.account_decision(shared["aiPrivacy"], False)
        self.id = legacy
        self.assertFalse(self.send(self.host)["aiPrivacy"]["allowed"])
        self.assertTrue(self.decide(self.host)["aiPrivacy"]["allowed"])

    def test_withdrawal_in_another_room_invalidates_poll_and_worker(self):
        self.account_decision(self.select()["aiPrivacy"])
        self.edit("start")
        playing = self.api._load(self.id)
        stamp = self.send(self.host)["stamp"]
        self.assertTrue(self.send(self.host, seen=stamp)["unchanged"])
        with consent.guard(self.api, playing):
            check = connections.inference_guard.get()
            check("openai")
            self.create()
            other = self.select()["aiPrivacy"]
            self.assertTrue(other["allowed"])
            self.account_decision(other, False)
            with self.assertRaises(PermissionError):
                check("openai")
        self.api.workers.clear()
        self.spawn.reset_mock()
        blocked = self.send(self.host, id=playing["id"], seen=stamp)
        self.assertFalse(blocked["aiPrivacy"]["allowed"])
        self.spawn.assert_not_called()
        self.account_decision(other)
        resumed = self.send(self.host, id=playing["id"], seen=blocked["stamp"])
        self.assertTrue(resumed["aiPrivacy"]["allowed"])
        self.spawn.assert_called_once()

    def test_invited_account_reuses_decision_on_another_device_only_for_itself(self):
        self.select()

        def join(player, seat):
            invitation = self.edit("reserve", seat=seat)["invites"][seat]
            return self.api.request(client(), "spectator", dict(action="join", id=self.id,
                                    invite=invitation), player)[0]["aiPrivacy"]

        alice = dict(id="alice-id", name="小鹿", avatar="yi")
        first = join(alice, "C")
        self.api.request(client(), "spectator", dict(action="ai_consent", id=self.id, allow=True,
                         scope=first["scope"], accountScope=first["accountScope"]), alice)
        self.assertEqual(self.send(self.host)["aiPrivacy"]["waiting"], 1)
        self.create()
        self.select()
        self.assertTrue(join(alice, "B")["allowed"])
        self.assertFalse(join(dict(alice, id="bob-id", name="小舟"), "D")["allowed"])
        self.assertEqual(self.send(self.host)["aiPrivacy"]["waiting"], 2)
        with patch.object(consent, "ACCOUNT_VERSION", "new-disclosure"):
            self.assertEqual(self.send(self.host)["aiPrivacy"]["waiting"], 3)

    def test_withdraw_stops_existing_worker_and_resume(self):
        self.select()
        self.decide(self.host)
        self.edit("start")
        room = self.api._load(self.id)
        with room_usage.scope(self.api, room, "B", "回复", 1), patch.object(connections, "call") as send:
            connections.inference_guard.get()("openai")
            with self.assertRaises(PermissionError):
                connections.inference_guard.get()("deepseek")
            @contextmanager
            def queued(model, payload):
                self.decide(self.host, False)
                yield

            token = connections.usage_guard.set(queued)
            try:
                with self.assertRaises(PermissionError):
                    connections.chat("openai", "", "gpt-6-luna", "fixture", 256, {"mode": "off", "budget": 256})
            finally:
                connections.usage_guard.reset(token)
            send.assert_not_called()
        self.assertIsNone(connections.inference_guard.get())
        legacy = self.api._load(self.id)
        self.assertNotIn("inference", legacy["members"]["A"])
        self.api.workers.clear()
        self.spawn.reset_mock()
        self.api._wake(legacy)
        self.spawn.assert_not_called()
        legacy["paused"] = True
        self.api._save(legacy)
        for op in ("resume", "discuss", "junqi_chat", "act"):
            with self.assertRaisesRegex(ValueError, "第三方 AI"):
                self.send(self.host, op)
        self.assertTrue(self.decide(self.host)["aiPrivacy"]["allowed"])
        self.assertFalse(self.send(self.host, "resume")["paused"])

    def test_quick_start_requires_new_consent(self):
        self.select()
        self.decide(self.host)
        self.edit("start")
        quick = self.send(self.host, "quick", game="junqi", size=4, name="秋天")
        self.assertEqual(quick["phase"], "lobby")
        self.assertFalse(quick["aiPrivacy"]["allowed"])

    def test_public_actor_requires_consent_before_reserving_credits(self):
        from aiarena.billing import wallet
        from aiarena.models import catalog

        profiles = Path(self.enterContext(tempfile.TemporaryDirectory())) / "profiles"
        self.enterContext(patch.object(connections, "FILE", profiles))
        connections._write_json(catalog._public_path(), {"xiaoyu": {"route": A, "open": True}})
        player = dict(id="private-player", name="秋天", avatar="yi")

        def ask(action, view=None, **kw):
            body = dict(action=action, **kw)
            if view:
                body.update(id=view["id"], ticket=view["ticket"])
            return self.api.request(self.other, "spectator", body, player)[0]

        with self.api.db:
            balance = wallet.read(self.api.db, player["id"], "claim")["balance"]
        room = ask("create", game="mafia", size=6)
        chosen = ask("model", room, seat="B", model="xiaoyu", all=True)
        self.assertEqual(chosen["aiPrivacy"]["providers"], ["OpenAI"])
        self.assertNotIn(A, str(chosen))
        quote = dict(points=1, rateVersion=chosen["credit"]["version"])
        with self.assertRaisesRegex(ValueError, "第三方 AI"):
            ask("start", chosen, **quote)
        self.assertEqual(self.api.db.execute("SELECT COUNT(*) FROM credit_games").fetchone()[0], 0)
        self.spawn.assert_not_called()
        approved = ask("ai_consent", chosen, scope=chosen["aiPrivacy"]["scope"], allow=True)
        playing = ask("start", approved, **quote)
        self.assertEqual(playing["phase"], "playing")
        self.assertEqual(playing["usageCredit"]["balance"], balance)
        self.assertTrue(playing["aiPrivacy"]["allowed"])

    def test_mix_only_basic_public_actors_preserves_people_and_pending_consent(self):
        from aiarena.models import catalog

        profiles = Path(self.enterContext(tempfile.TemporaryDirectory())) / "profiles"
        self.enterContext(patch.object(connections, "FILE", profiles))
        premium = "tencent|glm-5.4"
        self.enterContext(patch.dict(service.MODELS, {premium: "GLM"}))
        connections._write_json(catalog._public_path(), {
            "xiaoyu": {"route": A, "open": True},
            "nanxing": {"route": B, "open": True},
            "moli": {"route": A, "open": False},
            "shian": {"route": premium, "open": True},
        })
        player = dict(id="private-player", name="秋天", avatar="yi")

        def ask(action, view=None, **kw):
            body = dict(action=action, **kw)
            if view:
                body.update(id=view["id"], ticket=view["ticket"])
            return self.api.request(self.other, "spectator", body, player)[0]

        for game, size in (("mafia", 6), ("junqi", 4)):
            room = ask("create", game=game, size=size)
            self.assertTrue(room["canMixModels"])
            seats = list(room["models"])
            invited = ask("reserve", room, seat=seats[-1], byCode=True)
            mixed = ask("mix_models", invited, seat=seats[0])
            self.assertEqual(set(mixed["models"].values()), {"xiaoyu", "nanxing"})
            self.assertEqual(mixed["me"], room["me"])
            self.assertTrue(mixed["seats"][seats[-1]]["reserved"])
            self.assertFalse(mixed["aiPrivacy"]["allowed"])
            self.assertEqual(mixed["phase"], "lobby")
            self.assertNotIn(A, str(mixed))
            self.assertNotIn(B, str(mixed))
            with self.assertRaisesRegex(ValueError, "座位已变化"):
                ask("mix_models", invited, seat=seats[0])
        self.spawn.assert_not_called()
