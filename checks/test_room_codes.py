"""Six-digit lobby invitations stay separate from private seat links."""
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.rooms import service as rooms


def client(ip="127.0.0.1"):
    access = SimpleNamespace(cookie="arena", host="arena.test", edge_key=None)
    return SimpleNamespace(server=SimpleNamespace(access=access), headers={}, client_address=(ip, 100))


class RoomCodes(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "rooms.db"
        self.api = rooms.Rooms(self.path, pace=0)
        self.addCleanup(lambda: self.api.db.close())
        self.host, self.guest = client(), client()

    def send(self, req, action, member=None, **body):
        data, cookie = self.api.request(req, "owner" if req is self.host else "spectator",
                                       dict(action=action, **body), member)
        if cookie:
            req.headers["Cookie"] = cookie.split(";")[0]
        return data

    def reserve(self, room, seat, by_code=True):
        return self.send(self.host, "reserve", id=room["id"], ticket=room["ticket"], seat=seat, byCode=by_code)

    def test_unreleased_games_are_owner_only_even_with_an_invitation(self):
        member = dict(name="秋天", id="friend", avatar="yi")
        room = self.reserve(self.send(self.host, "create", game="tycoon", size=2, name="北风"), "B")
        self.assertIn("tycoon", self.send(self.host, "index")["games"])
        for player in (None, member):
            self.assertEqual(set(self.send(self.guest, "index", player)["games"]), {"junqi", "mafia"})
            for action, fields in (
                ("create", dict(game="tycoon", size=2)), ("quick", dict(game="tycoon")),
                ("enter", dict(game="tycoon")), ("lookup", dict(code=room["code"])),
                ("watch_apply", dict(code=room["code"])),
                ("read", dict(id=room["id"], game="junqi")),
                ("join", dict(id=room["id"], invite=room["invites"]["B"])),
            ):
                with self.subTest(action=action, member=bool(player)), self.assertRaises(rooms.GameUnavailable):
                    self.send(self.guest, action, player, **fields)

    def test_codes_are_unique_stable_and_allow_leading_zeroes(self):
        with patch("aiarena.rooms.service.secrets.randbelow", side_effect=[7, 7, 12]):
            first, second = [self.send(self.host, "create", game="mafia", size=6, name="南风") for _ in range(2)]
        self.assertEqual((first["code"], second["code"]), ("000007", "000012"))
        self.api.db.close()
        self.api = rooms.Rooms(self.path)
        for r in (first, second):
            self.assertEqual(self.send(self.host, "lookup", code=r["code"])["id"], r["id"])
        reset = self.send(self.host, "reset", id=first["id"], closeVersion=first["closeVersion"])
        self.assertEqual(reset["code"], first["code"])
        self.send(self.host, "close", id=first["id"], closeVersion=reset["closeVersion"])
        with self.assertRaisesRegex(ValueError, "无效"):
            self.send(self.host, "lookup", code=first["code"])

    def test_preserve_earlier_labels_without_opening_private_links(self):
        room = self.reserve(self.send(self.host, "create", game="mafia", size=6, name="夏天"), "B", False)
        with self.api.db as db:
            db.execute("UPDATE rooms SET data=json_remove(data,'$.code','$.code_seats')")
        self.api.db.close()
        self.api = rooms.Rooms(self.path)
        [entry] = self.send(self.host, "index")["rooms"]
        self.assertEqual(entry["code"], rooms._legacy_code(room["id"]))
        with self.assertRaisesRegex(ValueError, "暂无开放座位"):
            self.send(self.guest, "lookup", code=entry["code"])
        joined = self.send(self.guest, "join", id=room["id"], invite=room["invites"]["B"], name="朋友")
        self.assertEqual(joined["me"], "B")

    @patch.object(rooms, "PLAYER_GAMES", tuple(rooms.GAMES))
    def test_every_game_only_offers_explicit_code_seats(self):
        for key, game in rooms.GAMES.items():
            with self.subTest(game=key):
                room = self.send(self.host, "create", game=key, size=max(game.sizes), name="北风")
                code = room["code"]
                room = self.reserve(self.reserve(room, "B", False), "C")
                preview = self.send(self.guest, "lookup", code=code)
                self.assertEqual(set(preview), {"choices", "nickname", "host", "title"})
                self.assertFalse(any(t in json.dumps(preview) for t in room["invites"].values()))
                [choice] = preview["choices"]
                self.assertEqual(choice["seat"], "C")
                self.assertEqual(choice["position"], room["seats"]["C"]["position"])
                with self.assertRaises(ValueError):
                    self.send(self.guest, "join", code=code, seat="B", offer=choice["offer"], name="客人")
                join = dict(code=code, seat="C", offer=choice["offer"])
                with self.assertRaisesRegex(ValueError, "昵称"):
                    self.send(self.guest, "join", **join, name="北风")
                player = self.send(self.guest, "join", **join, name="小舟")
                self.assertEqual((player["me"], player["id"]), ("C", room["id"]))
                self.assertFalse(player["owner"])
                self.assertEqual(self.send(self.guest, "lookup", code=code)["id"], room["id"])
                with self.assertRaises(ValueError):
                    self.send(client(), "join", **join, name="别人")
                self.assertTrue(self.send(client(), "read", id=room["id"], invite=room["invites"]["B"])["invited"])

    def test_reservation_changes_and_racing_joiners(self):
        room = self.reserve(self.send(self.host, "create", game="mafia", size=6, name="北风"), "B")
        code = room["code"]
        [old] = self.send(self.guest, "lookup", code=code)["choices"]
        room = self.send(self.host, "cancel_invite", id=room["id"], seat="B", ticket=room["ticket"])
        room = self.reserve(room, "B")
        with self.assertRaisesRegex(ValueError, "座位已变化"):
            self.send(self.guest, "join", code=code, name="旧邀请", **old)
        [choice] = self.send(self.guest, "lookup", code=code)["choices"]

        def take(name):
            try:
                return self.send(client(), "join", code=code, name=name, **choice)["me"]
            except ValueError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(take, ("小舟", "夏天")), ["B", None])

    @patch.object(rooms, "PLAYER_GAMES", tuple(rooms.GAMES))
    def test_account_reentry_and_expiry(self):
        room = self.reserve(self.send(self.host, "create", game="tycoon", size=2, name="北风"), "B")
        member = dict(name="秋天", id="friend", avatar="yi")
        code = room["code"]
        info = self.send(self.guest, "lookup", member, code=code)
        self.assertEqual(info["nickname"], "秋天")
        joined = self.send(self.guest, "join", member, code=code, **info["choices"][0])
        self.assertEqual(joined["seats"]["B"]["avatar"], "yi")
        self.assertEqual(self.send(client(), "lookup", member, code=code)["id"], room["id"])
        with self.api.db as db:
            db.execute("UPDATE rooms SET updated=0")
        with self.assertRaises(ValueError):
            self.send(client(), "lookup", member, code=code)

    def test_failed_lookups_are_limited_per_source(self):
        for _ in range(10):
            with self.assertRaisesRegex(ValueError, "暂无开放座位"):
                self.send(self.guest, "lookup", code="000000")
        with self.assertRaisesRegex(ValueError, "尝试次数过多"):
            self.send(self.guest, "lookup", code="111111")
        with self.assertRaisesRegex(ValueError, "暂无开放座位"):
            self.send(client("192.0.2.2"), "lookup", code="111111")
        self.api.code_window -= 61
        with self.assertRaisesRegex(ValueError, "六位"):
            self.send(self.guest, "lookup", code="12345")
