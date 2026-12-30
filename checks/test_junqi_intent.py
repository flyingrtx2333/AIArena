"""No provider or database needed. Exercise real settlements and idle events."""

import copy
import json
import os
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.agents import Rejected
from aiarena.models import connections
from checks.test_junqi_player import MODELS, reply
from checks.test_junqi_strategy import scenario
from games.junqi import (
    ai,
    chat,
    memory,
    multiplayer,
    player,
    room,
    room_usage,
    thinking,
)
from games.junqi import engine as g


class PlayerIntent(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch.dict(os.environ, AIARENA_JUNQI_REFLECT="1")
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(
            patch.object(
                ai,
                "settings_for",
                return_value={"budget": 0, "provider_default_reasoning": True},
            )
        )
        self.send = self.enterContext(patch.object(room_usage, "chat"))
        self.state = dict(scenario({6: "A连长"}), phase="play")
        chat.append(self.state, {"seat": "A", "to": "C", "quip": "我一会儿跟你"})
        chat.append(self.state, {"seat": "D", "to": "A", "quip": "你走错了吧"})
        self.send.return_value = reply(
            "play",
            move=1,
            reason="我先挪一步",
            goal="个人长期目标",
            concern="尚未解决",
            study="查一下对面的来路",
            promise=1,
        )
        answer, row = room.bot(self.state, ("A", "move", None), MODELS, allow_study=True)
        self.assertNotIn("个人长期目标", row["response"])
        self.assertNotIn("查一下对面的来路", row["response"])
        self.assertNotIn("intent", self.state.get("_books", {}).get("A", {}))
        self.after = room.resolve(self.state, {"A": answer})
        self.waiting = g.step(self.after, {"B": [30, 31]})[0]
        self.send.reset_mock()

    def test_only_tagged_free_rooms_offer_study(self):
        self.send.return_value = reply("play", move=1, reason="我先试试")
        for tag, charge, enabled in (("", False, False), ("match", True, False), ("match", False, True)):
            live = {"state": self.state, "id": "r", "matchTag": tag, "charge": charge}
            multiplayer.bot(None, live, ("A", "move", None), MODELS)
            self.assertEqual("study=" in self.send.call_args.kwargs["messages"][0]["content"], enabled)
        self.assertNotIn("allow_study", self.state)
        self.assertIn("决策", room.pause_reason({}, "A", "unknown"))

    def test_only_explicit_private_questions_schedule_work(self):
        s = self.waiting
        self.assertEqual(thinking.candidate(s), "A")
        self.assertNotIn("study", memory.project(s, "A", "replacement"))
        self.assertNotIn("查一下对面的来路", str(player.snapshot(s, "A", MODELS)))
        self.assertNotIn("查一下对面的来路", str(room.view(s, "C")))
        self.assertTrue(thinking.apply(s, "A", MODELS["A"], 2, {}))
        self.assertNotIn("study", memory.project(s, "A", MODELS["A"]))
        live, service = self.live()
        book = live["state"]["_books"]["A"]
        book.pop("reviewed")
        book.pop("study")
        self.assertIn("concern", book["intent"])
        self.assertIsNone(thinking.candidate(live["state"]))
        thinking.background(service, live)
        with self.assertRaises(Rejected):
            player.reflect(live["state"], "A", MODELS, self.send, [])
        self.send.assert_not_called()

    def test_question_expires_on_next_move_even_if_background_skipped(self):
        s = self.waiting
        for move in [[60, 61], [90, 91]]:
            s = g.step(s, {s["active"]: move})[0]
            self.assertNotIn("study", memory.project(s, "A", MODELS["A"]))
        self.send.return_value = reply("play", move=1, reason="再看看")
        with patch.dict(os.environ, AIARENA_JUNQI_REFLECT="0"):
            answer, _ = room.bot(s, ("A", "move", None), MODELS)
        self.assertNotIn("study", str(self.send.call_args.kwargs["messages"]))
        after = room.resolve(s, {"A": answer})
        self.assertNotIn("study", memory.project(after, "A", MODELS["A"]))

    def test_only_bound_to_spoken_words_private_until_settled(self):
        s = json.loads(json.dumps(self.waiting))
        me = MODELS["A"]
        pinned = player.snapshot(s, "A", MODELS).memory["跟进中的原话"]
        self.assertEqual(
            (pinned["我说"], pinned["此后我实际走过的步数"]), ("我一会儿跟你", [1])
        )
        self.assertNotIn("个人长期目标", str(player.snapshot(s, "A", MODELS)))
        self.assertNotIn("个人长期目标", str(room.view(s, "C")))
        self.assertNotIn("intent", memory.project(s, "A", "other"))
        self.assertNotIn(
            "跟进中的原话", player.snapshot(s, "A", dict(MODELS, A="other")).memory
        )
        self.assertEqual(memory.project(s, "A", me)["intent"]["goal"]["as_of"], 0)
        self.assertFalse(thinking.apply(s, "A", "other", 2, {}))
        self.assertFalse(thinking.apply(s, "A", me, 1, {}))
        self.assertTrue(
            thinking.apply(s, "A", me, 2, {"goal": "新目标", "promise": None})
        )
        self.assertFalse(thinking.apply(s, "A", me, 2, {"goal": "重复"}))
        self.assertNotIn("跟进中的原话", player.snapshot(s, "A", MODELS).memory)
        for move in [[60, 61], [90, 91]]:
            s = g.step(s, {s["active"]: move})[0]
        self.send.return_value = reply("play", move=1, reason="换个方向", concern="")
        answer, _ = room.bot(s, ("A", "move", None), MODELS)
        prompt = self.send.call_args.kwargs["messages"][1]["content"]
        self.assertIn("新目标", prompt)
        self.assertIn("尚未解决", prompt)
        self.assertNotIn("个人长期目标", prompt)
        after = room.resolve(s, {"A": answer})
        current = memory.objectives(after, "A", me)
        self.assertNotIn("concern", current)
        self.assertEqual(current["goal"], {"as_of": 2, "value": "新目标"})
        self.assertIn("concern", memory.objectives(s, "A", me))

    def test_nonexistent_quote_or_wrong_tool_cannot_be_submitted(self):
        for cmd in [
            reply("play", move=1, reason="代走"),
            reply("speak", speech="越权"),
            reply("remember", promise=2),
            reply("remember", promise="自己编造"),
        ]:
            with self.subTest(cmd=cmd):
                trace = []
                with self.assertRaises(Rejected):
                    player.reflect(
                        self.waiting, "A", MODELS, lambda cmd=cmd, **kw: cmd, trace
                    )
                self.assertEqual(len(trace), 2)
        with self.assertRaises(Rejected):
            player.reflect(self.state, "A", MODELS, self.send, [])
        self.send.assert_not_called()

    def test_observe_as_seat_analyze_as_actual_actor(self):
        def ask(state):
            logs = []

            def send(**kwargs):
                logs.append(copy.deepcopy(kwargs["messages"]))
                if len(logs) == 1:
                    return reply("analyze", moves=[[61, 62]])
                return reply("remember", concern="新观察")

            self.assertEqual(
                player.reflect(state, "A", MODELS, send, []), {"concern": "新观察"}
            )
            return logs

        prior = copy.deepcopy(self.waiting)
        logs = ask(self.waiting)
        self.assertEqual(prior, self.waiting)
        self.assertIn("北", logs[1][-1]["content"])
        self.assertNotIn("此分支不可走", logs[1][-1]["content"])
        self.assertNotIn("北排长", str(logs))
        self.assertIn("个人长期目标", str(logs))
        self.assertIn("查一下对面的来路", str(logs))
        prior["board"][60] = "C司令"
        self.assertEqual(logs, ask(prior))

    def live(self):
        self.enterContext(
            patch("aiarena.rooms.state._models", return_value=MODELS.values())
        )
        live = {
            "id": "r",
            "phase": "playing",
            "members": {"C": {}},
            "state": copy.deepcopy(self.waiting),
            "models": MODELS,
            "ticket": "t",
            "matchTag": "m",
            "paused": False,
        }
        service = SimpleNamespace(
            lock=threading.Lock(), _load=lambda _: live, _save=Mock(), meter=Mock()
        )
        return live, service

    def test_after_commit_only_in_opted_in_unbilled_rooms(self):
        live, service = self.live()
        live.update(state=self.after, answers={"B": [30, 31]})
        with patch.object(multiplayer.social, "candidates", return_value=([], False)):
            state = multiplayer.resolve_wave(live, None)
        live["state"] = state
        job = live.pop("_after_commit")
        for change in ({"paused": True}, {"charge": "metered"}, {"matchTag": None}):
            with patch.dict(live, **change):
                job(service, copy.deepcopy(live))
        with patch.dict(os.environ, AIARENA_JUNQI_REFLECT="0"):
            job(service, live)
        self.send.assert_not_called()
        self.send.side_effect = [
            reply("inspect", square=1),
            reply("remember", goal="观察后的目标"),
        ]
        job(service, copy.deepcopy(live))
        job(service, copy.deepcopy(live))
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(service.meter.call_count, 2)
        self.assertEqual(service._save.call_count, 1)
        self.assertEqual(self.send.call_args.args[4], 3072)
        self.assertIn("观察后的目标", str(memory.objectives(state, "A", MODELS["A"])))

    def test_late_completion_and_pause_do_not_cost_another_request(self):
        for tool, args in (
            ("inspect", {"square": 1}),
            ("remember", {"goal": "已过期"}),
        ):
            live, service = self.live()

            def send(*a, live=live, tool=tool, args=args, **kw):
                live["ticket"] = "new"
                return reply(tool, **args)

            self.send.side_effect = send
            thinking.background(service, copy.deepcopy(live))
            service._save.assert_not_called()
            service.meter.assert_called_once()
            self.assertNotIn("已过期", str(live))

    def test_background_is_nonblocking_and_cannot_cross_reassignment(self):
        live, service = self.live()
        gate = threading.BoundedSemaphore(1)
        with patch.object(thinking, "_slots", gate):
            with gate:
                thinking.background(service, copy.deepcopy(live))
            self.send.assert_not_called()

            def reassign(*args, **kwargs):
                self.assertFalse(service.lock.locked())
                live["model_changes"] = {"A": 2}
                return reply("remember", goal="前任的目标")

            self.send.side_effect = reassign
            thinking.background(service, copy.deepcopy(live))
            service._save.assert_not_called()
            self.assertTrue(gate.acquire(blocking=False))
            gate.release()

    def test_failure_is_metered_and_never_commits_a_draft(self):
        live, service = self.live()
        self.send.side_effect = [reply("inspect", square=1), TimeoutError("private")]
        with self.assertLogs(thinking.__name__, "WARNING") as paused:
            thinking.background(service, copy.deepcopy(live))
        self.assertNotIn("private", str(paused.output))
        self.assertEqual(service.meter.call_count, 2)
        self.assertEqual(service.meter.call_args.args[2]["failed"], "TimeoutError")
        service._save.assert_not_called()
        self.assertFalse(live["paused"])
