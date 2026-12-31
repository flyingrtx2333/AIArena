"""Arena lobby integration for the browser-side cosmology game."""

import base64
import io
import json
import sqlite3
import threading
import unittest
from contextlib import closing
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.http import auth, games
from aiarena.lobby import pages
from aiarena.models import connections, usage_audit
from aiarena.registry import LOCAL_ROUTES, PLAYER_CATALOG, PUBLIC_GAMES, REGISTRY
from games.newworld import guide

ROUTE = "/games/newworld"


class NewWorld(unittest.TestCase):
    def test_owner_route(self):
        self.assertEqual(REGISTRY["newworld"].card["route"], ROUTE)
        self.assertIn(ROUTE, LOCAL_ROUTES)
        self.assertNotIn("newworld", PUBLIC_GAMES)
        self.assertEqual(
            next(g for g in PLAYER_CATALOG if g["id"] == "newworld")["route"], ""
        )
        for lang, prefix in pages.LANGUAGES.items():
            self.assertEqual(pages.page_for(prefix + ROUTE), (lang, ROUTE))
            page = pages.render(lang, ROUTE, "", lambda *_a, **_k: [], spectator=False)
            self.assertIn(b"/games/newworld/game.js", page)
            self.assertNotIn(b"/api/games/", page)
            self.assertNotIn(b"/games/wilds/", page)

    def test_lobby_cards(self):
        html = pages.render("zh-CN", "/", "", lambda *_a, **_k: [], spectator=False)
        for key in ("newworld", "wilds"):
            self.assertIn(f'<a data-game="{key}"'.encode(), html)
            self.assertIn(f"/game-previews/{key}.webp".encode(), html)
        self.assertTrue(REGISTRY["newworld"].local)

    def test_block_world_retains_its_own_entry(self):
        self.assertIn("wilds", PUBLIC_GAMES)
        html = pages.render(
            "zh-CN", "/games/wilds", "", lambda *_a, **_k: [], spectator=False
        )
        self.assertIn(b"/games/wilds/game.js", html)
        self.assertNotIn(b"newworld", html)
        self.assertNotIn(b"valley", html)


class Decisions(unittest.TestCase):
    def setUp(self):
        # Compact baseline JPEG header fixture. The browser tests exercise rendered pixels.
        raw = (
            b"\xff\xd8\xff\xc0\x00\x11\x08\x01\x68\x02\x80\x03"
            + bytes(9)
            + b"\xff\xda\x00\x0c"
            + bytes(10)
            + bytes(8000)
            + b"\xff\xd9"
        )
        self.body = {
            "seat": 0,
            "turn": 1,
            "frame": guide.JPEG + base64.b64encode(raw).decode(),
            "body": ["有些口渴", "胃里空落落的", "手脚轻快", "皮肤发凉"],
            "surroundings": ["前方吹来微风", "湿润的草地", "左方有拍岸声"],
            "posture": [22, 0, 0],
            "hands": ["左手微张", "右手未接触"],
            "memory": ["看见一棵树"],
        }
        self.req = Mock(path="/api/games/newworld/plan")
        for name, value in [
            ("labels", {f"flyingrtx|{m}": m for m in guide.MODELS}),
            ("token_for", ""),
            ("game_settings", {"budget": 4096}),
        ]:
            self.enterContext(patch.object(connections, name, return_value=value))

    def test_owner_and_origin(self):
        req = self.req
        req.app.controls = {}
        req.headers.get_content_type.return_value = "application/json"
        access = req.server.access
        for role in ["deny", "spectator", "owner"]:
            access.role.return_value = role
            self.assertEqual(auth.authorize(req, req.path, False), role == "owner")
        access.same_origin.return_value = False
        self.assertFalse(auth.authorize(req, req.path, False))

    def test_reject_extra_goals_and_provider_overrides(self):
        chat = Mock()
        for bad in [
            {"seat": True},
            {"seat": 2},
            {"model": "override"},
            {"goal": "eat"},
            {"sight": [["Kimi", 1, 1]]},
            {"body": [75, 80, 90]},
            {"sight": [["树", 0, 1]]},
            {"surroundings": ["x"] * 5},
            {"surroundings": ["x", "x", "x", "x\ny"]},
            {"memory": ["a" * 101]},
            {"frame": "https://example.org/frame.jpg"},
            {"frame": guide.JPEG + "not-base64"},
            {"frame": guide.JPEG + "A" * 180001},
            {"posture": [-72, 0, 0]},
            {"hands": ["bad"]},
            {"turn": 0},
            {"time": "24:00"},
        ]:
            with self.assertRaises(ValueError):
                guide.choose(self.body | bad, chat=chat)
        with (
            patch.object(connections, "labels", return_value={}),
            self.assertRaises(ValueError),
        ):
            guide.choose(self.body, chat=chat)
        chat.assert_not_called()

    def test_frame_body_limit_is_owner_and_route_scoped(self):
        payload = json.dumps(self.body).encode()
        req = self.req
        req.headers = {"Content-Length": str(len(payload))}
        req.rfile = io.BytesIO(payload)
        req.server.access.role.return_value = "owner"
        self.assertEqual(auth.read_body(req), self.body)
        req.server.access.role.return_value = "spectator"
        with self.assertRaises(ValueError):
            auth.read_body(req)
        req.path = "/api/games/life/plan"
        req.server.access.role.return_value = "owner"
        with self.assertRaises(ValueError):
            auth.read_body(req)

    def test_impossible_or_incomplete_actions(self):
        for step in [
            {"target": 0},
            {"act": "eat"},
            {"s": 0},
            {"turn": -181},
            {"pitch": 86},
            {"left": [1.2, 0, 1]},
            {"right": [0, 1, 1, -1]},
            {"right": [0, 0, True]},
            {"move": [6, 6]},
            {"bend": 1.2},
            {"mouth": 2},
            {"move": [float("nan"), 0]},
        ]:
            with self.assertRaises(ValueError):
                guide.parse(json.dumps({"steps": [step]}))
        for bad in [
            {"act": "drink"},
            {"steps": []},
            {"steps": [{"s": 1}] * 6},
            {"steps": [{"s": 1}], "say": "<x>"},
        ]:
            with self.assertRaises(ValueError):
                guide.parse(json.dumps(bad))
        with self.assertRaisesRegex(ValueError, "第2段右手画面坐标"):
            guide.parse('{"steps":[{"s":1},{"right":[0,1.2,0]}]}')
        ok = {
            "steps": [
                {
                    "left": [0.2, 0.4, 0.7],
                    "right": [0.3, 0.4, 0.94, 1],
                    "pitch": 40,
                    "turn": 20,
                    "bend": 0.4,
                    "move": [1, -0.2],
                    "mouth": 0.5,
                }
            ],
            "say": "",
        }
        self.assertEqual(guide.parse(json.dumps(ok)), ok)
        observed = ok | {"note": "岸边有一截树枝"}
        self.assertEqual(guide.parse(json.dumps(observed)), observed)
        self.assertEqual(guide.parse(json.dumps(ok | {"note": "<x>"})), ok)
        with self.assertRaises(ValueError):
            guide.choose(
                self.body, chat=Mock(return_value=("{}", {"_finish": "length"}))
            )

    def test_routes_personal_perceptions_and_audits_once(self):
        req = self.req
        db = self.enterContext(closing(sqlite3.connect(":memory:")))
        req.app.usage = SimpleNamespace(db=db, lock=threading.Lock())
        success = (
            json.dumps(
                {
                    "steps": [{"s": 1, "right": [0.3, 0.6, 1]}],
                    "say": "我去水边",
                    "extra": "discard",
                }
            ),
            {"prompt_tokens": 51, "completion_tokens": 19},
        )
        with patch.object(
            connections, "chat", side_effect=[success, OSError("private")]
        ) as chat:
            games.post(req, req.path, self.body)
            req.send.assert_called_once_with(
                {
                    "turn": 1,
                    "seat": 0,
                    "model": guide.MODELS[0],
                    "action": {
                        "steps": [{"s": 1, "right": [0.3, 0.6, 1]}],
                        "say": "我去水边",
                    },
                },
                cache="no-store",
            )
            second = self.body | {"seat": 1, "memory": []}
            with self.assertRaisesRegex(ValueError, "DeepSeek 视觉请求失败"):
                games.post(req, req.path, second)
            self.assertEqual(chat.call_count, 2)
            for i, call in enumerate(chat.call_args_list):
                self.assertEqual(call.args[:3], ("flyingrtx", "", guide.MODELS[i]))
                self.assertEqual(call.args[4], 2048)
                self.assertTrue(call.kwargs["single_attempt"])
                content = call.kwargs["messages"][1]["content"]
                self.assertEqual(
                    content[1],
                    {"type": "image_url", "image_url": {"url": self.body["frame"]}},
                )
                state = json.loads(content[0]["text"])
                self.assertNotIn("眼前", state)
                self.assertEqual(state["右手"], "右手未接触")
                self.assertEqual(state["我"], guide.NAMES[i])
                self.assertEqual(state["记得"], [] if i else self.body["memory"])
                self.assertEqual(state["听见"], "左方有拍岸声")
                self.assertNotIn("时间", state)
                self.assertNotIn("第几次行动", state)
                self.assertNotIn("DeepSeek" if i == 0 else "Kimi", repr(state))
                self.assertIn("皮肤发凉", state["身体感受"])
        page = usage_audit.batch({"extra": (db, req.app.usage.lock)})
        rows = [dict(zip(page["fields"], row, strict=True)) for row in page["rows"]]
        self.assertEqual(
            [(r["game"], r["failed"], r["input"], r["output"]) for r in rows],
            [("newworld", 1, None, None), ("newworld", 0, 51, 19)],
        )
        for private in [
            "我去水边",
            "看见一棵树",
            "private",
            "discard",
            "base64",
            "image_url",
        ]:
            self.assertNotIn(private, repr(rows))
