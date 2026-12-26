"""Control plane boundaries, private views and mixed-seat engine regressions."""

import json
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from games import rooms


def request():
    access = SimpleNamespace(cookie="__Host-arena", host="arena.test")
    return SimpleNamespace(server=SimpleNamespace(access=access), headers={})


class Table(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "rooms.db"
        self.host = request()
        self.guest = request()
        self.api = rooms.Rooms(self.path, pace=0)
        self.addCleanup(self.api.db.close)
        self.rid = None

    def send(self, actor, action="read", **fields):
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

    def create(self, game="junqi", size=4):
        out = self.send(self.host, "create", name="房主", game=game, size=size)
        self.rid = out["id"]
        return out

    def start(self):
        return self.send(self.host, "start", ticket=self.send(self.host)["ticket"])

    def reserve(self, seat):
        owner = self.send(self.host)
        return self.send(self.host, "reserve", seat=seat, ticket=owner["ticket"])[
            "invites"
        ][seat]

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
        self.assertTrue(all("report" not in e for e in state["log"]))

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
            patch("connections.settings", return_value={"mode": "off", "budget": 256}),
            patch("connections.token_for", return_value="fixture"),
            patch(
                "connections.chat",
                side_effect=[
                    ("1 1-27", usage),
                    ("2|保密阵型|封路", usage),
                    ("1|私人决策", usage),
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
                    for failed in (True, False, False)
                ],
            )
            self.assertEqual(chat.call_count, 3)
            for req in chat.call_args_list:
                self.assertNotIn("仅限真人昵称", str(req.kwargs["messages"]))
            for actor in (self.host, self.guest):
                public = json.dumps(self.send(actor), ensure_ascii=False)
                for value in ["仅供模型参考", "保密阵型", "私人决策"]:
                    self.assertNotIn(value, public)

    def _junqi_midgame(self, replies):
        """Resume at step 21 with only the model transport mocked."""
        from games.junqi import engine as g

        model = "fixture|mock"
        self.enterContext(patch.dict(rooms.MODELS, {model: "Mock"}))
        self.enterContext(patch("connections.token_for", return_value="fixture"))
        self.enterContext(
            patch("connections.settings", return_value={"mode": "auto", "budget": 4096})
        )
        self.chat = self.enterContext(patch("connections.chat", side_effect=replies))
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

    def test_junqi_correct_once_and_meter_both_calls(self):
        from games.junqi import ai
        from games.junqi import engine as g

        state = self._junqi_midgame(
            [
                ("11|私有原文", {"completion_tokens": 70}),
                ("编号：2。", {"completion_tokens": 3}),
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
        self.assertIn("只输出一个合法编号", retry[0]["content"])
        self.assertNotIn("私有原文", str(retry) + str(view))

    def test_junqi_assistance_lasts_one_move_and_resets_streak(self):
        from games.junqi import ai

        invalid = ("1或2", {"completion_tokens": 5})
        state = self._junqi_midgame([invalid, ("", {}), ("1", {}), invalid, invalid])
        view = self._junqi_wait()
        move = view["state"]["log"][-1]
        self.assertTrue(move["assisted"])
        self.assertEqual((move["path"][0], move["path"][-1]), ai.best_move(state))
        self.assertEqual(view["seats"]["B"]["model"], "mock")
        view = self._junqi_advance(view)
        self.assertNotIn("assisted", view["state"]["log"][2])
        view = self._junqi_advance(view)
        self.assertFalse(view["paused"])
        self.assertTrue(view["state"]["log"][2]["assisted"])
        self.assertEqual(self.chat.call_count, 5)

    def test_junqi_persistent_failures_pause_before_third_substitution(self):
        bad = ("0|错误", {})
        self._junqi_midgame([bad] * 6 + [("1", {})])
        view = self._junqi_wait()
        view = self._junqi_advance(view)
        view = self._junqi_advance(view)
        self.assertTrue(view["paused"])
        self.assertIn("西军连续三轮", view["pause_reason"])
        self.assertEqual(view["state"]["turn"], 29)
        self.assertEqual(sum(bool(e.get("assisted")) for e in view["state"]["log"]), 2)
        self.assertEqual(self.chat.call_count, 6)
        self.send(self.host, "resume")
        view = self._junqi_wait()
        self.assertNotIn("pause_reason", view)
        self.assertFalse(view["paused"])
        self.assertEqual(view["state"]["turn"], 32)

    def test_junqi_timeout_assists_but_auth_pauses_without_retry(self):
        from connections import PlatformError

        self._junqi_midgame([TimeoutError(), PlatformError("http", "secret", 401)])
        view = self._junqi_wait()
        self.assertTrue(view["state"]["log"][-1]["assisted"])
        view = self._junqi_advance(view)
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
