"""Offline transport only, including the normal game ledger and the duo ledger."""

import json
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.http import auth
from aiarena.models import connections, usage_audit
from aiarena.registry import PLAYER_CATALOG, PLAYER_GAMES, PUBLIC_GAMES
from games.windbell import guide, runner


def response(text):
    return {
        "choices": [{"finish_reason": "stop", "message": {"content": text}}],
        "usage": {"prompt_tokens": 12, "completion_tokens": 8, "total_tokens": 20},
    }


class Windbell(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(self.directory) / "test.db"
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.models = {"云姐": guide.DEFAULT, "春雨": "flyingrtx|deepseek-chat"}
        self.enterContext(
            patch.object(
                connections,
                "labels",
                return_value=dict.fromkeys(self.models.values(), "offline"),
            )
        )
        self.transport = self.enterContext(patch.object(connections, "call"))

    def game(self):
        game = self.enterContext(closing(runner.WindbellManager(self.path)))
        game.start()
        return game

    def test_private(self):
        self.assertIn("windbell", PUBLIC_GAMES)
        self.assertNotIn("windbell", PLAYER_GAMES)
        self.assertFalse(
            next(g for g in PLAYER_CATALOG if g["id"] == "windbell")["route"]
        )
        for path in ("/api/games/windbell/control", "/api/games/windbell/plan"):
            req = Mock(path=path)
            req.app.controls = ("/api/games/windbell/control",)
            req.headers.get_content_type.return_value = "application/json"
            for role in ("player", "deny", "owner"):
                req.server.access.role.return_value = role
                self.assertEqual(auth.authorize(req, req.path, False), role == "owner")

    def test_invalid(self):
        game = self.game()
        for models in (
            {},
            {"云姐": "local"},
            {"云姐": "local", "陌生人": "local"},
            {"云姐": "local", "小禾": "missing"},
        ):
            with self.assertRaises(ValueError):
                game.control({"action": "new", "models": models})
        for text in ("{}", "[]", '{"place":"海洋"}', "null"):
            with self.assertRaises(ValueError):
                guide.parse(text)
        for body in (
            {},
            {"seat": True, "turn": 1, "view": "x"},
            {"seat": 0, "turn": 29, "view": "x"},
        ):
            with self.assertRaises(ValueError):
                guide.choose(body)
        self.transport.assert_not_called()

    def step(self, game):
        game.control({"action": "step"})
        end = time.monotonic() + 5
        while time.monotonic() < end:
            with game.lock:
                if not (game.status["busy"] or game.status["running"]):
                    return
            time.sleep(0.01)
        self.fail("step did not finish")

    def test_restore_pending_and_meter_once(self):
        data = {
            "place": "广场",
            "say": "明天来旅舍参加晚会",
            "plan": "去广场",
            "importance": 4,
            "reflection": "",
        }
        good = response(json.dumps(data))
        self.transport.side_effect = [good, TimeoutError("PRIVATE"), good]
        game = self.game()
        game.control({"action": "new", "models": self.models})
        mid = game.active_id()
        self.assertFalse(game.status["running"])
        self.step(game)
        self.assertEqual(game.status_payload()["pending"], ["云姐"])
        self.assertEqual(game.match_info(mid)["latest"], 0)
        with self.assertRaises(ValueError):
            game.control({"action": "seat_model", "seat": "云姐", "model": "local"})
        game.close()
        game = self.game()
        self.step(game)
        self.assertFalse(game.status_payload()["pending"])
        self.assertEqual(game.match_info(mid)["latest"], 1)
        self.assertEqual(self.transport.call_count, 3)
        self.assertEqual(
            [call.args[2]["model"] for call in self.transport.call_args_list],
            [guide.MODEL, "deepseek-chat", "deepseek-chat"],
        )
        self.assertNotIn(
            "晚会", self.transport.call_args_list[2].args[2]["messages"][1]["content"]
        )
        self.assertEqual(
            [m["model"] for m in game.frame(mid, 1)["state"]["history"][0]],
            list(self.models.values()),
        )
        self.assertEqual([c["seat"] for c in game.calls(mid)], ["云姐", "春雨", "春雨"])
        self.assertNotIn("PRIVATE", str(game.calls(mid)))
        for deleted in (False, True):
            if deleted:
                game.control({"action": "delete", "target": mid})
            audit = usage_audit.batch({"windbell": (game.db, game.lock)})
            records = [
                dict(zip(audit["fields"], row, strict=True)) for row in audit["rows"]
            ]
            self.assertEqual([r["reported_total"] for r in records], [20, None, 20])
            self.assertEqual([r["failed"] for r in records], [0, 1, 0])
            self.assertTrue(
                all(
                    r["category"] == "debug"
                    and r["phase"] == "windbell-party-v2"
                    and r["turn"] == 1
                    and r["match"] == mid
                    and r["deleted"] == deleted
                    for r in records
                )
            )
            self.assertNotIn("晚会", str(records))

    def test_stale_lineup_and_local(self):
        game = self.game()
        game.control({"action": "new", "models": dict.fromkeys(self.models, "local")})
        with self.assertRaises(ValueError):
            game.control({"action": "play", "models": self.models})
        for _ in range(28):
            self.step(game)
        self.assertEqual(game.match_info(game.active_id())["result"], "两日结束")
        with self.assertRaises(ValueError):
            game.control({"action": "play"})
        self.assertFalse(game.calls(game.active_id()))
        self.transport.assert_not_called()

    def test_campus_places_and_local_lineup(self):
        game = self.game()
        self.assertEqual(len(runner.CAMPUS), 25)
        self.assertEqual(set(runner.CAMPUS), set(runner.CAST))
        self.assertEqual(set(runner.CAMPUS.values()), set(guide.CAMPUS_PLACES))
        self.assertEqual(game.match_info(game.active_id())["config"]["scene"], "campus")
        models = dict.fromkeys(runner.CAMPUS, "local")
        with self.assertRaises(ValueError):
            game.control({"action": "new", "scene": "unknown", "models": models})
        game.control({"action": "new", "scene": "campus", "models": models, "seed": 91})
        mid = game.active_id()
        initial = game.frame(mid, 0)["state"]
        self.assertEqual(
            {s: p["place"] for s, p in initial["players"].items()}, runner.CAMPUS
        )
        self.step(game)
        state = game.frame(mid, 1)["state"]
        self.assertEqual(state["scene"], "campus")
        self.assertEqual(len(state["history"][0]), 25)
        for action in state["history"][0]:
            self.assertIn(action["place"], guide.CAMPUS_PLACES)
            self.assertEqual(action["model"], "local")
        self.assertFalse(game.calls(mid))
        self.transport.assert_not_called()

    def test_campus_decisions_restart_and_audit(self):
        game = self.game()
        game.control({"action": "new", "scene": "campus", "models": self.models})
        mid = game.active_id()

        def answer(place, say=""):
            return response(
                json.dumps(
                    {
                        "place": place,
                        "say": say,
                        "plan": "散步",
                        "reflection": "",
                        "importance": 5,
                    }
                )
            )

        self.transport.side_effect = [
            answer("图书馆", "明晚到时间广场参加银杏音乐会"),
            answer("旅舍"),  # A valid harbor destination must not settle a campus turn.
            answer("东湖"),
        ]
        self.step(game)
        self.assertEqual(game.status_payload()["pending"], ["云姐"])
        game.close()
        game = self.game()
        self.step(game)
        self.assertEqual(self.transport.call_count, 3)
        requests = [call.args[2]["messages"] for call in self.transport.call_args_list]
        self.assertIn("清水河校园", requests[0][0]["content"])
        self.assertIn("、".join(guide.CAMPUS_PLACES), requests[0][0]["content"])
        self.assertNotIn("旅舍", requests[0][0]["content"])
        self.assertIn("银杏音乐会", requests[0][1]["content"])
        self.assertNotIn("银杏音乐会", requests[2][1]["content"])
        state = game.frame(mid, 1)["state"]
        self.assertEqual([m["place"] for m in state["history"][0]], ["图书馆", "东湖"])
        self.assertIn("银杏音乐会", runner.observations(state)["春雨"])
        audit = usage_audit.batch({"windbell": (game.db, game.lock)})
        records = [
            dict(zip(audit["fields"], row, strict=True)) for row in audit["rows"]
        ]
        self.assertEqual([r["failed"] for r in records], [0, 1, 0])
        self.assertTrue(
            all(
                r["phase"] == "windbell-campus-v1" and r["match"] == mid
                for r in records
            )
        )
        self.assertNotIn("音乐会", str(records))

    def test_archive_missing_scene_stays_in_harbor(self):
        game = self.game()
        game.control(
            {"action": "new", "models": {"云姐": guide.DEFAULT, "小禾": "local"}}
        )
        mid = game.active_id()
        # Old archives predate the scene key in both replay frames and match settings.
        with game.lock, game.db:
            game.db.execute(
                "UPDATE matches SET config=json_remove(config, '$.scene') WHERE id=?",
                (mid,),
            )
            game.db.execute(
                "UPDATE frames SET state=json_remove(state, '$.scene') WHERE match_id=?",
                (mid,),
            )
        game.close()
        game = self.game()
        self.assertEqual(
            game.frame(mid, 0)["state"]["players"]["云姐"]["place"], "旅舍"
        )
        self.transport.return_value = response(
            json.dumps(
                {
                    "place": "栈桥",
                    "say": "",
                    "plan": "看海",
                    "reflection": "",
                    "importance": 2,
                }
            )
        )
        self.step(game)
        self.transport.assert_called_once()
        system, user = self.transport.call_args.args[2]["messages"]
        self.assertIn("、".join(guide.PLACES), system["content"])
        self.assertIn("晚会", user["content"])
        self.assertNotIn("音乐会", user["content"])
        self.assertEqual(
            game.frame(mid, 1)["state"]["players"]["云姐"]["place"], "栈桥"
        )
        self.assertIn(
            game.frame(mid, 1)["state"]["players"]["小禾"]["place"], guide.PLACES
        )

    def test_duo_meter_is_scoped(self):
        with closing(sqlite3.connect(self.path)) as db:
            usage_audit.initialize_usage_extra(db)
        self.transport.return_value = response('{"answer":"A"}')
        with patch("aiarena.models.usage.locations", return_value=(None, self.path)):
            body = {
                "mode": "duo",
                "session": "a" * 32,
                "seat": 0,
                "turn": 5,
                "model": guide.DEFAULT,
                "view": "个人经历",
            }
            self.assertEqual(guide.choose(body), {"answer": "A"})
            rows = guide.choose({"mode": "usage", "session": body["session"]})["rows"]
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["input_tokens"], 12)
            self.assertNotIn("个人经历", str(rows))
            self.assertEqual(
                guide.choose({"mode": "usage", "session": "b" * 32})["rows"], []
            )
