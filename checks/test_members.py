"""Isolated player sessions, mail controls and room capabilities."""

import base64
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.http import lobby
from aiarena.identity import members
from aiarena.identity import owner
from aiarena.rooms import service as rooms

EMAIL = "summer@example.test"
PASS = "Royal sand and clouds 123"
NEW = "Tangerines and quinces 345"
SMTP = {
    "host": "smtp.example.test",
    "port": 465,
    "user": "test-user",
    "sender": "arena@example.test",
    "secret": "fixture-only",
    "daily": 50,
}


class MembersTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.base = Path(root.name) / "owner"
        self.access = owner.Access(owner.Account(self.base), 18770)
        self.req = self.client()
        self.api = members.Members(self.base)
        self.addCleanup(self.api.db.close)
        self.api.mail.save(SMTP)
        self.mailer = patch("smtplib.SMTP_SSL").start()
        self.addCleanup(patch.stopall)

    def client(self):
        return SimpleNamespace(
            headers={"Host": "127.0.0.1:18770"},
            client_address=("127.0.0.1", 123),
            server=SimpleNamespace(
                server_address=("127.0.0.1", 18770), access=self.access
            ),
        )

    def action(self, action, req=None, **data):
        return self.api.request(self.access, req or self.req, action, data)

    def apply(self, action, req=None, **data):
        req = req or self.req
        status, result, cookie = self.action(action, req, **data)
        self.assertEqual(status, 200, result)
        if cookie:
            self.assertIn("HttpOnly", cookie)
            req.headers["Cookie"] = cookie.split(";")[0]
        return result

    def code(self, purpose="register", email=EMAIL, req=None):
        result = self.apply("code", req, purpose=purpose, email=email)
        message = (
            self.mailer.return_value.__enter__.return_value.send_message.call_args.args[
                0
            ]
        )
        self.assertEqual(str(message["To"]), email)
        code = message.get_body(preferencelist=("plain",)).get_content().split("验证码  ")[1][:6]
        html = message.get_body(preferencelist=("html",)).get_content()
        self.assertIn(code, html)
        self.assertIn("AI游戏厅", html)
        self.assertIn("5 分钟内有效", html)
        self.assertIn("cid:mark@arena.flyingrtx.com", html)
        inline = [part for part in message.walk() if part.get_content_type() == "image/png"]
        self.assertEqual(len(inline), 1)
        self.assertEqual(inline[0]["Content-ID"], "<mark@arena.flyingrtx.com>")
        self.assertTrue(code.isdigit())
        self.assertNotIn(code, json.dumps(result))
        return code

    def register(self):
        self.apply(
            "register",
            email=EMAIL.upper(),
            name="听雪",
            new_password=PASS,
            code=self.code(),
        )
        return self.me()

    def me(self, req=None):
        return self.api.profile(self.access, req or self.req)

    def test_member_sees_model_names_without_service_routes(self):
        from aiarena.application import viewer_status

        self.register()
        self.req.server.players = self.api
        role = self.access.role(self.req)
        self.assertEqual(role, "spectator")
        self.assertTrue(lobby.viewer(self.req, False)[0]["member"])
        key = "private-route|vendor/demo-model"
        board = [dict(model_key=key, label="private-route / demo-model"),
                 dict(model_key="other-route|demo-model", label="other-route / demo-model")]
        self.req.app = SimpleNamespace(lobby_summary=lambda **kw: ({}, {}, board, {}))
        self.req.anonymous = lambda role: False
        self.req.send = lambda data, **kw: data
        with patch.object(lobby, "lobby_shared", return_value={}):
            data = lobby.summary(self.req, role, "api/hub/summary")
        self.assertNotIn("-route", json.dumps(data))
        self.assertEqual(len({r["model_key"] for r in data["leaderboard"]}), 2)
        self.assertEqual(board[0]["model_key"], key)
        match = dict(config=dict(models={"A": key}), summary={"model": key, "provider": "private-route"})
        status = viewer_status(dict(matches=[match], models={key: board[0]["label"]}), role)
        self.assertEqual(status["matches"][0]["config"]["models"]["A"], "demo-model")
        self.assertNotIn("private-route", json.dumps(status))
        self.assertEqual(match["summary"]["model"], key)

    def test_email_login_creates_only_after_proof_and_allows_setting_password(self):
        code = self.code("login")
        with self.assertRaisesRegex(ValueError, "验证码"):
            self.action("login", email=EMAIL, code="wrong")
        with self.assertRaisesRegex(ValueError, "验证码"):
            self.action("reset", email=EMAIL, code=code, new_password=PASS)
        self.assertEqual(self.api.db.execute("SELECT count(*) FROM players").fetchone()[0], 0)
        self.apply("login", email=EMAIL.upper(), code=code)
        me = self.me()
        self.assertFalse(me["hasPassword"])
        self.assertEqual(self.access.role(self.req), "spectator")
        self.assertEqual(self.action("login", self.client(), email=EMAIL, password="")[0], 401)
        with self.assertRaisesRegex(ValueError, "验证码"):
            self.action("login", self.client(), email=EMAIL, code=code)
        with self.assertRaisesRegex(ValueError, "验证码"):
            self.action("password", new_password=PASS, code=code)
        self.assertEqual(self.action("code", purpose="password", email="other@example.test")[0], 403)
        self.api.db.execute("UPDATE events SET ts=ts-61")
        self.apply("password", new_password=PASS, code=self.code("password"))
        self.assertTrue(self.me()["hasPassword"])
        self.assertEqual(self.action("code", purpose="password", email=EMAIL)[0], 403)
        other = self.client()
        self.apply("login", other, email=EMAIL, password=PASS)
        self.assertEqual(self.me(other)["id"], me["id"])

    def test_email_login_preserves_existing_account_and_respects_suspension(self):
        first = self.register()
        other = self.client()
        self.api.db.execute("UPDATE events SET ts=ts-61")
        code = self.code("login", req=other)
        self.apply("login", other, email=EMAIL, code=code)
        self.assertEqual(self.me(other), dict(first, devices=2))
        self.assertEqual(self.api.db.execute("SELECT count(*) FROM players").fetchone()[0], 1)
        self.apply("login", self.client(), email=EMAIL, password=PASS)
        self.api._manage_users({"operation": "suspend", "id": first["id"]})
        self.api.db.execute("UPDATE events SET ts=ts-61")
        code = self.code("login", req=other)
        with self.assertRaisesRegex(ValueError, "停用"):
            self.action("login", other, email=EMAIL, code=code)
        self.assertIsNone(self.me(other))

    def test_room_host_is_still_a_player_in_the_catalog(self):
        member = self.register()
        tables = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(tables.db.close)
        role = self.access.role(self.req)
        room, _ = tables.request(self.req, role, dict(action="create", game="junqi", size=4), member)
        self.assertTrue(room["owner"])
        self.req.server.players = self.api
        available = {"junqi", "mafia", "tank", "tetris", "moto"}
        sources = available | {"tycoon"}
        self.req.app = SimpleNamespace(
            private_rooms=tables, sources=sources, public_archives={},
            lobby_summary=lambda **kwargs: ({key: [] for key in sources},
                                            {key: {} for key in sources}, [], {}),
        )
        self.req.anonymous = lambda role: False
        self.req.send = lambda data, **kwargs: data
        for endpoint in ("navigation", "summary"):
            data = lobby.summary(self.req, role, "api/hub/" + endpoint)
            self.assertTrue(data["account"]["member"] and data["canCreateRooms"])
            self.assertEqual({g["id"] for g in data["catalog"] if g["route"]}, available)
            self.assertEqual(set(data["roomGames"]), {"junqi", "mafia"})
        self.assertEqual(set(data["live"]), available)
        with self.assertRaises(rooms.GameUnavailable):
            tables.request(self.req, role, dict(action="create", game="tycoon", size=2), member)

    def test_registration_session_storage_and_scope(self):
        profile = self.register()
        self.assertEqual(profile["email"], EMAIL)
        self.assertEqual(self.access.role(self.req), "spectator")
        for action in ("smtp", "smtp-save", "smtp-test"):
            self.assertEqual(self.action(action, **SMTP)[0], 403)
        for name in ("members.sqlite3", "members.key", "smtp.json"):
            path = self.base.with_suffix("." + name)
            self.assertEqual(path.stat().st_mode & 0o077, 0)
        cookie = self.req.headers["Cookie"]
        store = self.base.with_suffix(".members.sqlite3").read_bytes()
        for value in (PASS, cookie.split("=")[1], SMTP["secret"]):
            self.assertNotIn(value.encode(), store)
        other = owner.Access(self.access.account, 17770, "example.test")
        foreign = self.client()
        foreign.headers.update(
            Host=other.host, Cookie=other.cookie + "=" + cookie.split("=")[1]
        )
        self.assertIsNone(self.api.profile(other, foreign))
        self.apply("profile", name="月光", avatar="gemini")
        again = members.Members(self.base)
        self.addCleanup(again.db.close)
        restored = again.profile(self.access, self.req)
        self.assertEqual(restored["avatar"], "gemini")
        self.assertEqual(restored["name"], "月光")
        self.api.logout(self.access, self.req)
        self.assertIsNone(self.me())
        self.assertEqual(self.action("login", email=EMAIL, password="wrong")[0], 401)
        self.assertEqual(
            self.action("login", email="absent@example.test", password=PASS)[0], 401
        )

    def test_codes_expire_lock_out_and_cannot_replay(self):
        code = self.code()
        with self.assertRaises(members.Limit):
            self.code()
        with self.assertRaises(ValueError):
            self.apply("reset", email=EMAIL, new_password=NEW, code=code)
        for _ in range(5):
            with self.assertRaisesRegex(ValueError, "验证码"):
                self.api._consume(EMAIL, "register", "", "wrong")
        with self.assertRaises(ValueError):
            self.api._consume(EMAIL, "register", "", code)
        with patch("aiarena.identity.members.time.time", return_value=2000000000):
            code = self.code()
        with patch("aiarena.identity.members.time.time", return_value=2000000301):
            with self.assertRaises(ValueError):
                self.api._consume(EMAIL, "register", "", code)
            code = self.code()
            self.api._consume(EMAIL, "register", "", code)
            with self.assertRaises(ValueError):
                self.api._consume(EMAIL, "register", "", code)

    def test_account_deletion_removes_only_its_ai_permissions(self):
        from aiarena.http import members as http_members

        player = self.register()
        tables = rooms.Rooms(":memory:")
        self.addCleanup(tables.close)
        with tables.db:
            tables.db.executemany("INSERT INTO room_ai_permissions VALUES (?, 'openai', 'test', 1, 0)",
                                  [(player["id"],), ("owner",)])
        self.req.path = "/api/member/delete"
        self.req.server.players = self.api
        self.req.app = SimpleNamespace(private_rooms=tables)
        self.req.send = lambda data, status, **kw: status
        self.assertEqual(http_members.post(self.req, {"password": "wrong"}), 401)
        self.assertEqual(tables.db.execute("SELECT count(*) FROM room_ai_permissions").fetchone()[0], 2)
        self.assertEqual(http_members.post(self.req, {"password": PASS}), 200)
        self.assertEqual(tables.db.execute("SELECT account FROM room_ai_permissions").fetchall(), [("owner",)])

    def test_change_password_email_and_reset(self):
        pid = self.register()["id"]
        other = self.client()

        def login(mail, password):
            self.apply("login", other, email=mail, password=password)
            self.assertEqual(self.me(other)["id"], pid)

        login(EMAIL, PASS)
        self.assertEqual(self.me()["devices"], 2)
        self.assertEqual(
            self.action("password", password="wrong", new_password=NEW)[0], 401
        )
        self.apply("password", password=PASS, new_password=NEW)
        self.assertIsNone(self.me(other))
        login(EMAIL, NEW)
        new = "new@example.test"
        code = self.code("email", new)
        with self.assertRaises(ValueError):
            self.api._consume(new, "email", "different", code)
        self.apply("email", email=new, code=code, password=NEW)
        self.assertIsNone(self.me(other))
        self.assertEqual(self.me()["email"], new)
        with patch("aiarena.identity.members.time.time", return_value=2000000000):
            code = self.code("reset", new, other)
            self.apply("reset", other, email=new, new_password=PASS, code=code)
            self.assertIsNone(self.me(other))
            self.assertIsNone(self.me())
            self.assertEqual(self.action("login", email=new, password=NEW)[0], 401)
            login(new, PASS)
            self.apply("logout-all", other)
            self.assertIsNone(self.me(other))

    def test_mail_configuration_and_status(self):
        self.api.mail.config = {}
        self.assertEqual(self.action("code", email=EMAIL, purpose="register")[0], 503)
        with self.assertRaises(ValueError):
            self.api.mail.save(dict(SMTP, secret=""))
        self.api.mail.save(dict(SMTP, daily=2))
        self.api.mail.save(dict(SMTP, daily=2, secret=""))
        with self.assertRaises(ValueError):
            self.api.mail.save(dict(SMTP, secret="", host="other.example.test"))
        self.mailer.side_effect = OSError("local failure")
        status, data, _ = self.action("code", email=EMAIL, purpose="register")
        self.assertEqual(status, 503)
        self.assertNotIn("local failure", str(data))
        self.assertEqual(
            self.api.db.execute("SELECT count(*) FROM codes").fetchone()[0], 0
        )
        self.mailer.side_effect = None
        self.code(email="b@example.test")
        with self.assertRaisesRegex(members.Limit, "今日"):
            self.code(email="c@example.test")
        dash = self.api.dashboard()
        self.assertEqual(dash["today"], 2)
        self.assertEqual([r["status"] for r in dash["recent"]], ["accepted", "failed"])
        self.assertNotIn(SMTP["secret"], str(dash))
        self.assertNotIn(EMAIL, str(dash))

    def test_starttls_and_invalid_address(self):
        self.api.mail.save(dict(SMTP, port=587))
        with patch("smtplib.SMTP") as plain:
            for mail in ["malformed", "a@host", "a@xyz.test\r\nCc: b@xyz.test"]:
                with self.assertRaises(ValueError):
                    self.action("code", email=mail, purpose="register")
            plain.assert_not_called()
            self.apply("code", email=EMAIL, purpose="register")
            conn = plain.return_value.__enter__.return_value
            self.assertEqual(
                [item[0] for item in conn.method_calls],
                ["starttls", "login", "send_message"],
            )
            self.assertTrue(conn.starttls.call_args.kwargs["context"].check_hostname)

    def test_owner_profile_is_separate_from_credentials(self):
        data = {"name": "南风", "avatar": "gemini"}
        self.assertIsNone(self.api.owner_profile())
        self.assertEqual(self.action("owner-profile", **data)[0], 403)
        self.register()
        self.assertEqual(self.action("owner-profile", **data)[0], 403)
        admin = self.client()

        def sign_in():
            token, _ = self.access.account.issue(self.access.cookie)
            admin.headers["Cookie"] = self.access.cookie + "=" + token

        sign_in()
        self.assertEqual(self.action("owner-profile", admin, **data)[0], 403)
        self.access.account.update("manager", NEW)
        sign_in()
        self.assertEqual(self.apply("owner-profile", admin, **data), data)
        self.assertEqual(self.access.role(admin), "owner")
        self.assertEqual(self.me()["name"], "听雪")
        for invalid in ({"avatar": "unknown"}, {"name": " "}, {"name": "<img>"}):
            with self.assertRaises(ValueError):
                self.action("owner-profile", admin, **(data | invalid))
        self.assertTrue(self.access.account.verify("manager", NEW))
        self.access.account.update("newname", PASS)
        restored = members.Members(self.base)
        self.addCleanup(restored.db.close)
        self.assertEqual(restored.owner_profile(), data)
        self.assertEqual(self.action("owner-profile", admin, **data)[0], 403)
        tables = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(tables.db.close)
        for _ in range(2):
            room, _ = tables.request(
                admin, "owner", {"action": "create", "game": "junqi", "size": 4}, data
            )
            self.assertTrue(room["canManageModels"])
            self.assertEqual(room["seats"]["A"]["name"], "南风")
            self.assertEqual(room["seats"]["A"]["avatar"], "gemini")

    def test_private_owner_avatar_can_be_restored_after_preset_switch(self):
        admin = self.client()
        self.access.account.update("manager", NEW)
        token, _ = self.access.account.issue(self.access.cookie)
        admin.headers["Cookie"] = self.access.cookie + "=" + token
        photo = base64.b64encode(b"\x80" * members.AVATAR_BYTES).decode()
        original = self.apply("owner-profile", admin, name="夜风", avatar="custom", pixels=photo)
        old = original["avatar"]
        png = self.api.owner_picture(old)
        self.assertTrue(png)
        switch = dict(name="夜风", avatar="preset", preset="kimi", previousAvatar=old)
        self.assertEqual(self.action("owner-profile", **switch)[0], 403)
        with self.assertRaises(ValueError):
            self.action("owner-profile", admin, **(switch | {"preset": "unknown"}))
        self.assertEqual(self.apply("owner-profile", admin, **switch)["avatar"], "kimi")
        self.assertIsNone(self.api.owner_picture(old))
        self.assertNotIn("canRestoreAvatar", self.api.owner_profile())
        admin.server.players = self.api
        self.assertTrue(lobby.viewer(admin, False)[0]["canRestoreAvatar"])
        self.assertEqual(lobby.viewer(admin, True), (None, None))
        self.apply("owner-profile", admin, name="晨风", avatar="kimi")
        restarted = members.Members(self.base)
        self.addCleanup(restarted.db.close)
        self.assertTrue(restarted.owner_profile(include_backup=True)["canRestoreAvatar"])
        for invalid in (original, switch, dict(name="晨风", avatar="restore", previousAvatar="gemini")):
            with self.assertRaises(ValueError):
                self.action("owner-profile", admin, **invalid)
        restored = self.apply("owner-profile", admin, name="晨风", avatar="restore", previousAvatar="kimi")
        self.assertNotEqual(restored["avatar"], old)
        self.assertIsNone(self.api.owner_picture(old))
        self.assertEqual(restarted.owner_picture(restored["avatar"]), png)
        self.assertFalse(restarted.owner_profile(include_backup=True).get("canRestoreAvatar"))

    def test_owner_uploaded_avatar_and_member_presets(self):
        self.register()
        for preset in members.AVATARS:
            self.apply("profile", name="听雪", avatar=preset)
            self.assertEqual(self.me()["avatar"], preset)
        photo = base64.b64encode(b"\x80" * members.AVATAR_BYTES).decode()
        data = {"name": "夏夜", "avatar": "custom", "pixels": photo}
        self.assertEqual(self.action("owner-profile", **data)[0], 403)
        with self.assertRaises(ValueError):
            self.action("profile", **data)
        admin = self.client()
        self.access.account.update("manager", NEW)
        token, _ = self.access.account.issue(self.access.cookie)
        admin.headers["Cookie"] = self.access.cookie + "=" + token
        saved = self.apply("owner-profile", admin, **data)
        self.assertEqual(set(saved), {"name", "avatar"})
        picture = saved["avatar"]
        self.assertRegex(picture, r"^custom-[0-9a-f]{32}$")
        with self.assertRaises(ValueError):
            self.action("profile", avatar=picture, name="听雪")
        for invalid in (None, 1, "image/png", photo[:-4], photo + "AAAA", "!" * len(photo)):
            with self.assertRaises(ValueError):
                self.action("owner-profile", admin, **(data | {"pixels": invalid}))
        self.assertEqual(self.api.owner_profile(), saved)
        self.apply("owner-profile", admin, name="夏风", avatar=picture)
        restored = members.Members(self.base)
        self.addCleanup(restored.db.close)
        self.assertEqual(restored.owner_profile(), {"name": "夏风", "avatar": picture})
        self.assertTrue(restored.owner_picture(picture).startswith(b"\x89PNG\r\n\x1a\n"))
        changed = self.apply("owner-profile", admin, **data)
        self.assertIsNone(restored.owner_picture(picture))
        with self.assertRaises(ValueError):
            self.action("owner-profile", admin, **saved)
        self.apply("owner-profile", admin, name="夏风", avatar="kimi")
        self.assertIsNone(restored.owner_picture(changed["avatar"]))

    @patch.object(rooms, "PLAYER_GAMES", tuple(rooms.GAMES))
    def test_room_polls_follow_avatars_without_changing_seats_or_nicknames(self):
        profile = self.register()
        admin = self.client()
        self.access.account.update("manager", NEW)
        token, _ = self.access.account.issue(self.access.cookie)
        admin.headers["Cookie"] = self.access.cookie + "=" + token
        self.apply("owner-profile", admin, name="南风", avatar="claude")
        tables = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(tables.db.close)

        def send(req, action, **fields):
            member = self.api.owner_profile() if req is admin else self.me(req)
            return tables.request(
                req, self.access.role(req), {"action": action, **fields}, member,
                avatars_for=self.api.room_avatars,
            )[0]

        room = send(self.req, "create", game="tycoon", size=2)
        rid = room["id"]
        setup = send(self.req, "reserve", id=rid, seat="B", ticket=room["ticket"])
        invite = setup["invites"]["B"]
        self.apply("profile", name="新昵称", avatar="kimi")
        self.assertEqual(send(admin, "read", id=rid, invite=invite)["seats"]["A"]["avatar"], "kimi")
        joined = send(admin, "join", id=rid, invite=invite, name="远山")
        ready = send(admin, "ready", id=rid, ticket=joined["ticket"], ready=True)
        before = send(self.req, "read", id=rid)
        self.assertEqual(send(admin, "read", id=rid, seen=ready["stamp"]), {"unchanged": True})
        self.apply("profile", name="新昵称", avatar="zhipu")
        self.apply("owner-profile", admin, name="南风", avatar="nvidia")
        for req, last in ((self.req, before), (admin, ready)):
            view = send(req, "read", id=rid, seen=last["stamp"])
            self.assertEqual(view["ticket"], last["ticket"])
            self.assertEqual(view["seats"]["A"], dict(last["seats"]["A"], avatar="zhipu"))
            self.assertEqual(view["seats"]["A"]["name"], profile["name"])
            self.assertEqual(view["seats"]["B"], dict(last["seats"]["B"], avatar="nvidia"))
            self.assertEqual(view["seats"]["B"]["name"], "远山")
            self.assertNotIn(profile["id"], json.dumps(view))
            self.assertEqual(send(req, "read", id=rid, seen=view["stamp"]), {"unchanged": True})

    def test_owner_user_management(self):
        player = self.register()
        admin = self.client()
        self.assertEqual(self.action("users", admin)[0], 403)
        self.assertEqual(self.action("users", operation="suspend", id=player["id"])[0], 403)

        def issue_owner():
            token, _ = self.access.account.issue(self.access.cookie)
            admin.headers["Cookie"] = f"{self.access.cookie}={token}"

        issue_owner()
        self.assertEqual(self.action("users", admin)[0], 403)  # Setup incomplete.
        self.access.account.update("manager", NEW)
        issue_owner()
        result = self.apply("users", admin, query=EMAIL.upper(), state="signedIn")
        self.assertEqual((result["found"], result["signedIn"], result["sessions"]), (1, 1, 1))
        self.assertNotIn(EMAIL, json.dumps(result))
        self.assertEqual(
            set(result["users"][0]), {"id", "name", "avatar", "email", "created", "suspended", "devices"}
        )
        for sort in ("old", "sessions", "new"):
            self.assertEqual(self.apply("users", admin, sort=sort)["users"][0]["id"], player["id"])
        with self.assertRaisesRegex(ValueError, "排序"):
            self.apply("users", admin, sort="unsupported")
        self.apply("users", admin, operation="revoke", id=player["id"])
        self.assertIsNone(self.me())
        self.apply("login", email=EMAIL, password=PASS)
        self.apply("users", admin, operation="suspend", id=player["id"])
        self.assertIsNone(self.me())
        self.assertEqual(self.apply("users", admin, state="suspended")["found"], 1)
        with self.assertRaisesRegex(ValueError, "停用"):
            self.apply("login", email=EMAIL, password=PASS)
        self.apply("users", admin, operation="enable", id=player["id"])
        self.assertIsNone(self.me())  # A revoked session cannot be restored.
        self.apply("login", email=EMAIL, password=PASS)
        self.assertEqual(self.me()["id"], player["id"])

    def test_login_throttling(self):
        with patch("aiarena.identity.owner.derive", return_value=b"invalid"):
            for _ in range(10):
                self.assertEqual(
                    self.action("login", email=EMAIL, password="wrong")[0], 401
                )
            with self.assertRaises(members.Limit):
                self.action("login", email=EMAIL, password="wrong")

    @patch.object(rooms, "PLAYER_GAMES", tuple(rooms.GAMES))
    def test_member_rooms_are_private_and_local(self):
        tables = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(tables.db.close)
        member = {"id": "summer", "name": "夏天", "avatar": "gemini"}
        friend = {"id": "autumn", "name": "秋天", "avatar": "yi"}

        def send(actor, action, **data):
            view, _ = tables.request(
                self.client(), "spectator", dict(action=action, **data), actor
            )
            return view

        def create(actor):
            return send(actor, "create", game="tycoon", size=2)

        with self.assertRaises(PermissionError):
            create(None)
        with patch.dict(rooms.MODELS, {"demo|paid": "paid"}):
            first = create(member)
            self.assertEqual(list(first["options"]), ["local"])
            self.assertNotIn("demo|paid", str(first))
            self.assertNotIn("paid", str(first))
            self.assertNotIn("summer", str(first))
            self.assertFalse(first["canManageModels"])
            self.assertFalse(send(friend, "index")["rooms"])
            rid = first["id"]
            other = create(member)
            self.assertNotEqual(other["id"], rid)
            self.assertEqual(list(other["options"]), ["local"])
            self.assertEqual({r["id"] for r in send(member, "index")["rooms"]}, {rid, other["id"]})
            self.assertFalse(send(friend, "index")["rooms"])
            with self.assertRaises(ValueError):
                send(
                    member,
                    "model",
                    seat="B",
                    model="demo|paid",
                    ticket=first["ticket"],
                    id=rid,
                )
            reserved = send(member, "reserve", id=rid, seat="B", ticket=first["ticket"])
            joined = send(friend, "join", id=rid, invite=reserved["invites"]["B"])
            self.assertFalse(joined["owner"])
            self.assertNotIn("closeVersion", send(friend, "index")["rooms"][0])
            with self.assertRaises(PermissionError):
                send(friend, "close", id=rid)
            with self.assertRaises(PermissionError):
                send(friend, "read", id=other["id"])
            self.assertTrue(send(member, "close", id=other["id"], closeVersion=other["closeVersion"])["left"])
            self.assertEqual(send(friend, "read", id=rid)["me"], "B")
            self.assertEqual(send(friend, "read", id=rid)["seats"]["B"]["avatar"], "yi")
            second = create(friend)
            self.assertNotEqual(second["id"], rid)
            self.assertEqual(
                [r["host"] for r in send(friend, "index")["rooms"]], [True, False]
            )
            for actor in (None, friend):
                for op in ("start", "close", "reset", "remove", "model"):
                    with self.assertRaises(PermissionError):
                        send(actor, op, id=rid, ticket=joined["ticket"])
            send(friend, "ready", id=rid, ticket=joined["ticket"], ready=True)
            self.assertTrue(send(member, "read", id=rid)["seats"]["B"]["ready"])
