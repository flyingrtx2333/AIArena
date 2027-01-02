"""Apple test identities use a disposable local key and isolated player database."""

import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from aiarena.identity import player_identity as identity
from checks import test_members


class IdentityTest(unittest.TestCase):
    client = test_members.MembersTest.client
    action = test_members.MembersTest.action
    apply = test_members.MembersTest.apply
    code = test_members.MembersTest.code
    register = test_members.MembersTest.register
    me = test_members.MembersTest.me

    def setUp(self):
        test_members.MembersTest.setUp(self)
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        patch("aiarena.identity.player_identity.config", return_value={}).start()
        keys = patch("aiarena.identity.player_identity.keys").start()
        keys.return_value.get_signing_key_from_jwt.return_value = SimpleNamespace(
            key=self.key.public_key()
        )

    def credential(self, flow, **fields):
        now = int(time.time())
        claims = dict(
            sub="test-subject",
            iss=identity.ISSUER,
            aud=identity.APP,
            exp=now + 60,
            iat=now,
            email=test_members.EMAIL,
            email_verified="true",
            nonce=flow["nonce"],
        )
        claims.update(fields)
        claims = {k: v for k, v in claims.items() if v is not None}
        return dict(
            ticket=flow["ticket"], token=jwt.encode(claims, self.key, algorithm="RS256")
        )

    def test_login_pass_and_deletion(self):
        auth = self.credential(self.apply("apple-start"))
        self.apply("apple", **auth)
        first = self.me()
        self.assertEqual(first["email"], test_members.EMAIL)
        self.assertTrue(self.apply("me")["apple"])
        with self.assertRaises(ValueError):
            self.apply("apple", self.client(), **auth)
        code = self.apply("pass-create")
        site = self.client()
        self.apply("pass-login", site, **code)
        self.assertEqual(self.me(site)["id"], first["id"])
        self.assertEqual(self.action("pass-login", self.client(), **code)[0], 401)
        self.apply("profile", site, name="晓星", avatar="kimi")
        self.assertEqual(self.apply("me")["profile"]["name"], "晓星")
        other = self.client()
        self.apply(
            "apple",
            other,
            **self.credential(self.apply("apple-start", other), email=None),
        )
        self.assertEqual(self.me(other)["id"], first["id"])
        with self.assertRaises(ValueError):
            self.apply(
                "apple",
                **self.credential(
                    self.apply("apple-start", purpose="delete"), sub="other"
                ),
            )
        self.apply(
            "apple", **self.credential(self.apply("apple-start", purpose="delete"))
        )
        self.assertIsNone(self.me(site))
        for table in ("players", "apple_accounts", "sessions", "player_library"):
            self.assertEqual(
                self.api.db.execute("SELECT count(*) FROM " + table).fetchone()[0], 0
            )

    def test_existing_email_requires_proof(self):
        registered = self.register()
        phone = self.client()
        self.assertEqual(
            self.action(
                "apple", phone, **self.credential(self.apply("apple-start", phone))
            )[0],
            409,
        )
        self.assertEqual(
            self.action("apple-start", purpose="link", password="wrong")[0], 401
        )
        self.apply(
            "apple",
            **self.credential(
                self.apply("apple-start", purpose="link", password=test_members.PASS)
            ),
        )
        self.apply("apple", phone, **self.credential(self.apply("apple-start", phone)))
        self.assertEqual(self.me(phone)["id"], registered["id"])
        self.api.db.execute(
            "INSERT INTO suspended_players VALUES(?)", (registered["id"],)
        )
        with self.assertRaises(ValueError):
            self.apply(
                "apple", phone, **self.credential(self.apply("apple-start", phone))
            )

    def test_apple_without_email_can_register_return_and_delete(self):
        def login(client, sub, **fields):
            flow = self.apply("apple-start", client)
            self.apply("apple", client, **self.credential(flow, sub=sub, **fields))
            return self.me(client)

        first = login(self.req, "one", email=None, email_verified=None)
        self.assertEqual(first["email"], "")
        self.assertFalse(first["hasPassword"])
        self.assertTrue(self.apply("me")["apple"])
        self.assertEqual(self.apply("me")["profile"]["email"], "")
        self.assertEqual(self.api._manage_users({})["users"][0]["email"], "Apple")
        self.assertEqual(self.action("code", purpose="password", email=test_members.EMAIL)[0], 403)
        self.assertFalse(self.mailer.called)
        other = login(self.client(), "two", email="", email_verified=True)
        self.assertNotEqual(first["id"], other["id"])
        identity = self.api.welcome_identity(first)
        self.assertNotEqual(identity, self.api.welcome_identity(other))
        again = login(self.client(), "one", email_verified=True)
        self.assertEqual(again["id"], first["id"])
        self.assertEqual(again["email"], "")
        self.apply("apple", **self.credential(self.apply("apple-start", purpose="delete"), sub="one"))
        self.assertIsNone(self.me())
        recreated = login(self.client(), "one", email=None, email_verified=None)
        self.assertNotEqual(first["id"], recreated["id"])
        self.assertEqual(identity, self.api.welcome_identity(recreated))

    def test_apple_cannot_claim_an_unverified_email(self):
        existing = self.register()
        self.assertEqual(self.api.welcome_identity(existing), self.api.tag("welcome", test_members.EMAIL))
        for index, verified in enumerate([False, "false", None, 1]):
            phone = self.client()
            auth = self.credential(self.apply("apple-start", phone), sub=str(index), email_verified=verified)
            self.apply("apple", phone, **auth, email=test_members.EMAIL)
            self.assertNotEqual(self.me(phone)["id"], existing["id"])
            self.assertEqual(self.me(phone)["email"], "")
        self.assertFalse(self.apply("me")["apple"])

    def test_apple_private_relay_is_a_verified_contact(self):
        email = "relay@privaterelay.appleid.com"
        auth = self.credential(self.apply("apple-start"), email=email, email_verified=True)
        self.apply("apple", **auth)
        self.assertEqual(self.me()["email"], email)
        self.assertEqual(self.api.welcome_identity(self.me()), self.api.tag("welcome", email))

    def test_invalid_authorization(self):
        for fields in (
            dict(nonce="bad"),
            dict(aud="wrong"),
            dict(iss="wrong"),
            dict(exp=1),
            dict(sub=""),
            dict(sub=None),
        ):
            with self.assertRaises(ValueError):
                self.apply(
                    "apple", **self.credential(self.apply("apple-start"), **fields)
                )
        self.assertIsNone(self.me())
        with self.assertRaises(ValueError):
            self.apply("apple-start", web=True)

    def test_partial_sync_rejects_only_invalid_rows_and_preserves_legacy_atomicity(self):
        from aiarena.registry import SYNC_GAMES
        self.register()
        ref = self.apply("me")["ref"]
        replay = dict(game="moto", id=7, created=123456, players=["A"], turns=10)
        edit = dict(replay=replay, saved=True, position=3, at=10)
        mixed = [dict(edit, replay=replay | {"id": 0}), edit, {"replay": {}},
                 dict(edit, replay=replay | {"game": "unknown"}), None,
                 dict(edit, replay=replay | {"players": []}),
                 dict(edit, replay=replay | {"game": "mystery"})]
        with self.assertRaises(ValueError):
            self.apply("sync", ref=ref, changes=[edit, mixed[0]])
        self.assertFalse(self.apply("sync", ref=ref)["rows"])
        for _ in range(2):
            result = self.apply("sync", ref=ref, changes=mixed, partial=True)
            self.assertEqual(result["rejected"], [0, 2, 3, 4, 5])
            self.assertEqual({r["replay"]["game"] for r in result["rows"]}, {"moto", "mystery"})
        edits = [dict(edit, replay=replay | {"game": key}) for key in SYNC_GAMES]
        result = self.apply("sync", ref=ref, changes=edits)
        self.assertNotIn("rejected", result)
        self.assertEqual({r["replay"]["game"] for r in result["rows"]}, SYNC_GAMES)

    def test_replay_sync_and_offline_clear_with_retired_games(self):
        self.register()
        ref = self.apply("me")["ref"]
        replay = dict(game="tycoon", id=3, created=123456, players=list("ABCD"), turns=25)
        edit = dict(replay=replay, at=10, saved=True, position=9)
        old = [dict(edit, replay=dict(replay, game=game)) for game in ("sanguo", "tiandao")]
        with patch.object(identity, "SYNC_GAMES", identity.SYNC_GAMES | {"sanguo"}), patch.object(identity, "RETIRED_ARCHIVES", {}):
            self.apply("sync", ref=ref, changes=old[:1])
        self.apply("sync", ref=ref, changes=[*old, edit])
        self.assertEqual(self.api.db.execute("SELECT count(*) FROM player_library").fetchone()[0], 2)
        site = self.client()
        self.apply("login", site, email=test_members.EMAIL, password=test_members.PASS)
        self.assertEqual(self.apply("sync", site, ref=ref)["rows"],
                         [dict(replay=replay, saved=True, position=9)])
        self.apply("sync", ref=ref, clear=20)
        self.assertEqual(self.apply("sync", site, ref=ref, changes=[edit])["rows"],
                         [dict(replay=replay, saved=True, position=None)])

    def test_mafia_sync_keeps_journal_length_across_devices_and_old_bookmarks(self):
        self.register()
        ref = self.apply("me")["ref"]
        replay = dict(game="mafia", id=2, created=123456, players=["一", "二"], turns=22)
        site = self.client()
        self.apply("login", site, email=test_members.EMAIL, password=test_members.PASS)
        self.apply("sync", ref=ref, changes=[dict(replay=replay, at=10, position=78, councilEnd=78)])
        synced = dict(replay=replay | {"councilEnd": 78}, position=78, saved=False)
        self.assertEqual(self.apply("sync", site, ref=ref)["rows"], [synced])
        for entry in [dict(at=11, saved=True), dict(at=9, position=32, councilEnd=80)]:
            rows = self.apply("sync", site, ref=ref, changes=[dict(replay=replay, **entry)])["rows"]
            self.assertEqual(rows, [synced | {"saved": True}])
        for end in (False, -1, 20, 1_000_001):
            with self.assertRaises(ValueError):
                self.apply("sync", ref=ref, changes=[dict(replay=replay, at=12, position=30, councilEnd=end)])
        newer = replay | {"turns": 23}
        self.apply("sync", ref=ref, changes=[dict(replay=newer, at=13, position=79)])
        rows = self.apply("sync", ref=ref, changes=[dict(replay=replay, at=14, saved=False)])["rows"]
        self.assertEqual(rows, [dict(replay=newer, position=79, saved=False)])

    def test_sync_and_logout(self):
        self.register()
        ref = self.apply("me")["ref"]
        replay = dict(
            game="mafia", id=2, created=123456, players=["一", "二"], turns=50
        )
        site = self.client()
        self.apply("login", site, email=test_members.EMAIL, password=test_members.PASS)

        def change(at, **fields):
            return dict(replay=replay, at=at, **fields)

        self.apply(
            "sync", ref=ref, changes=[change(101, saved=True), change(102, position=32)]
        )
        rows = self.apply(
            "sync", site, ref=ref, changes=[change(100, saved=False, position=1)]
        )["rows"]
        self.assertEqual(rows, [dict(replay=replay, saved=True, position=32)])
        self.assertIsNone(
            self.apply("sync", site, ref=ref, clear=103)["rows"][0]["position"]
        )
        rows = self.apply(
            "sync", ref=ref, changes=[change(102, position=4), change(104, saved=False)]
        )["rows"]
        self.assertFalse(rows)
        self.assertEqual(self.action("sync", ref="other")[0], 409)
        self.assertEqual(self.action("sync", self.client(), ref=ref)[0], 401)
        code = self.apply("pass-create")
        self.api.logout(self.access, self.req)
        self.assertEqual(self.action("pass-login", self.client(), **code)[0], 401)

    def test_browser_return_requires_starting_tab_and_matching_web_identity(self):
        service = "test.local.web"
        with (
            patch("aiarena.identity.player_identity.config", return_value={"service": service}),
            patch("aiarena.identity.player_identity.apple_service") as exchange,
        ):
            flow = self.apply("apple-start", web=True)
            self.assertEqual(flow["client"], service)
            token = self.credential(flow, aud=service)["token"]
            params = {"state": flow["state"], "code": "local-code", "id_token": token}
            self.assertFalse(
                identity.browser_return(self.api, dict(params, state="wrong"))
            )
            self.assertTrue(identity.browser_return(self.api, params))
            self.assertFalse(identity.browser_return(self.api, params))
            self.assertIsNone(self.me())
            with self.assertRaises(ValueError):
                self.apply("apple", ticket=flow["state"])
            exchange.return_value = {"id_token": token}
            self.apply("apple", ticket=flow["ticket"])
            self.assertEqual(exchange.call_args.kwargs["redirect_uri"], identity.RETURN)
            first = self.me()["id"]
        phone = self.client()
        self.apply("apple", phone, **self.credential(self.apply("apple-start", phone)))
        self.assertEqual(self.me(phone)["id"], first)

    def test_revoke_requires_bound_identity_and_new_code(self):
        self.apply("apple", **self.credential(self.apply("apple-start")))
        with (
            patch("aiarena.identity.player_identity.config", return_value={"team": "local"}),
            patch("aiarena.identity.player_identity.apple_service") as exchange,
        ):
            flow = self.apply("apple-start", purpose="delete")
            with self.assertRaises(ValueError):
                self.apply(
                    "apple", **self.credential(flow, sub="someone-else"), code="bad"
                )
            exchange.assert_not_called()
            flow = self.apply("apple-start", purpose="delete")
            credential = self.credential(flow)
            exchange.side_effect = [
                {"id_token": credential["token"], "refresh_token": "local-refresh"},
                {},
            ]
            self.apply("apple", **credential, code="local-code")
            self.assertEqual(
                [c.args[2] for c in exchange.call_args_list], ["token", "revoke"]
            )
            self.assertIsNone(self.me())

    def test_pass_expiration_and_owner_boundary(self):
        self.register()
        first = self.apply("pass-create")
        second = self.apply("pass-create")
        self.assertEqual(self.action("pass-login", self.client(), **first)[0], 401)
        with self.api.db:
            self.api.db.execute("UPDATE player_passes SET expires=0")
        self.assertEqual(self.action("pass-login", self.client(), **second)[0], 401)
        with patch.object(self.access, "profile", return_value={"setup": False}):
            for action in identity.ACTIONS:
                self.assertEqual(self.action(action)[0], 403)
