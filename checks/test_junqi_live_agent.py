"""New table protocol, with deterministic transport and no customer data."""

import copy
import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import (
    chat,
    memory,
    multiplayer,
    player,
    room,
    room_usage,
    social,
    table,
)
from games.junqi import engine as g
from games.junqi.tactics import Board
from games.junqi.variations import Variation

MODELS = {"A": "openai|gpt-6-luna", "B": "local", "C": "玩家", "D": "local"}


def response(tool, **params):
    return json.dumps({"tool": tool, **params}, ensure_ascii=False), {}


class LiveAgent(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ))
        self.enterContext(
            patch.object(chat, "_models", return_value=set(MODELS.values()))
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.send = self.enterContext(patch.object(room_usage, "chat"))
        self.state = dict(g.create(0), phase="play")
        self.live = {
            "game": "junqi",
            "state": self.state,
            "phase": "playing",
            "paused": False,
            "members": {"C": {}},
            "answers": {},
            "models": MODELS,
            "capture": "demo",
        }

    def start(self):
        multiplayer.begin(self.live)

    def say(self, words):
        chat.send(
            self.live, "C", {"to": "A", "markGame": chat._hash("demo"), "text": words}
        )

    def test_restored_tables_always_project_the_agent_view(self):
        self.start()
        self.assertNotIn("_agent", self.state)
        for flag in (None, False, True):
            st = json.loads(json.dumps(self.state))
            if flag is not None:
                st["_agent"] = flag
            self.assertNotIn("_agent", room.view(st, "C"))
            self.assertIn("piece_tags", memory.project(st, "A", MODELS["A"]))
        self.send.assert_not_called()

    def test_all_human_and_local_tables_keep_original_state(self):
        for seats in [{s: {} for s in g.SEATS}, {"C": {}}]:
            self.live.update(members=seats, models=dict.fromkeys(g.SEATS, "local"))
            self.start()
            self.assertNotIn("_agent", self.state)
        self.send.assert_not_called()

    def test_deploy_and_reload_preserve_agent_and_all_four_public_actors(self):
        self.live["state"] = room.begin(list(g.SEATS))
        self.start()
        st = self.live["state"]
        orders = {s: room._pieces(st, s) for s in g.SEATS}
        st = multiplayer.resolve_wave(dict(self.live, answers=orders), None)
        chat.append(st, {"seat": "A", "to": "C", "quip": "我试试"})
        for seat in g.SEATS:
            i, ds = next(iter(g.moves(st).items()))
            st = room.resolve(st, {seat: [i, next(iter(ds))]})
        st = json.loads(json.dumps(st))
        self.assertNotIn("_agent", st)
        self.assertEqual(st["active"], "A")
        self.send.return_value = response("speak", speech="有点悬")
        chat.append(st, {"seat": "C", "to": "A", "quip": "你那边稳不稳？"})
        line, _ = chat._answer(st, MODELS, "A", st["_talk"][-1])
        self.assertEqual(line["quip"], "有点悬")
        body = json.loads(self.send.call_args.kwargs["messages"][1]["content"])
        timeline = body["记忆"]["最近四步（按先后）"]
        self.assertEqual([e["步"] for e in timeline], [1, 2, 3, 4])
        self.assertEqual(
            [e["谁"][:2] for e in timeline], ["我", "对手", "队友", "对手"]
        )
        self.assertEqual(body["记忆"]["我上次发言之后"]["我实际走过的步数"], [1])
        self.assertNotIn("我的往来", str(body))
        self.assertNotIn("当前进度", body["记忆"])
        self.assertNotIn("下一手轮到", body["事件"])

    def test_no_rank_leak_or_identity_transfer_after_crossing(self):
        self.start()
        initial = memory.project(self.state, "A", MODELS["A"])
        source = next(i for i in g.moves(self.state) if i in initial["piece_tags"])
        dst = next(iter(g.moves(self.state)[source]))
        tag = initial["piece_tags"][source]
        nxt = g.step(self.state, {"A": [source, dst]})[0]
        own = memory.project(json.loads(json.dumps(nxt)), "A", MODELS["A"])
        self.assertEqual(own["piece_tags"][dst], tag)
        self.assertNotIn(source, own["piece_tags"])
        self.assertNotIn(dst, memory.project(nxt, "C", "玩家")["piece_tags"])
        hidden = copy.deepcopy(self.state)
        i, j = next(
            (i, j)
            for i in (30, 31, 32, 33)
            for j in (31, 32, 33, 34)
            if hidden["board"][i] != hidden["board"][j]
        )
        hidden["board"][i], hidden["board"][j] = hidden["board"][j], hidden["board"][i]

        def prompt(st):
            pos = Board(memory.project(st, "A", MODELS["A"]))
            return player.move_event(pos, pos.menu(), [])

        self.assertEqual(prompt(self.state), prompt(hidden))

    def test_menu_tracks_same_rank_and_rail_counterattack_after_capture(self):
        st = dict(
            scenario(
                {
                    70: "C司令",
                    68: "C旅长",
                    69: "C旅长",
                    122: "B师长",
                    99: "D炸弹",
                    60: "",
                    90: "",
                    30: "",
                }
            ),
            active="C",
            _agent=True,
        )
        st["_tracks"] = {"68": {"origin": 64}}
        pos = Board(memory.project(st, "C", "observer"))
        sim = Variation.start(pos.view)
        event = player.move_event(pos, pos.menu(), [])
        self.assertNotEqual(sim.pieces[68].label, sim.pieces[69].label)
        self.assertIn(sim.pieces[69].label[1:] + "70", event["合法行动"])
        self.assertIn(("东", 100), sim.replies_at(70, 122))
        self.assertFalse(sim.replies_at(70, 66))
        group = event["合法行动"]["司令71"]
        self.assertIn("铁路", group)
        self.assertIn("东100", group)
        self.assertNotIn("123行营", group)
        self.assertTrue(
            all("东100" not in item for item in group.split() if "行营" in item)
        )

    def test_no_retry_for_bad_advisory_fields_but_never_accept_an_illegal_move(self):
        self.start()
        self.send.side_effect = [
            response("play", move=9999, reason="错了"),
            response(
                "play",
                move=1,
                reason="我想把路腾开",
                next=None,
                goal=False,
                mind="猜测",
            ),
        ]
        answer, row = room.bot(self.state, ("A", "move", {}), MODELS)
        self.assertTrue(row["agent"])
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(row["requests"][0]["code"], "invalid_value")
        self.assertNotIn("continuation", answer["order"])
        self.assertNotIn("intent", answer["order"])
        self.assertFalse(row["mind"])

    def test_requested_help_reaches_play_and_reply_waits_for_outcome(self):
        self.start()
        self.say("我有点挤，能搭把手吗")
        self.assertNotIn("_after_commit", self.live)
        self.send.side_effect = [
            response("play", move=1, reason="我怕他藏着炸弹", plan="私下记号"),
            response("speak", speech="你先别冲啊"),
        ]
        answer, row = room.bot(self.state, ("A", "move", {}), MODELS)
        self.assertEqual(self.send.call_count, 1)
        self.assertIn("能搭把手吗", str(self.send.call_args.kwargs["messages"]))
        self.live["answers"] = {"A": answer}
        after = multiplayer.resolve_wave(self.live, None)
        self.assertIs(self.live["_after_commit"], multiplayer._react)
        self.assertIsNotNone(social.action_question(after, MODELS))
        self.assertIsNone(social.action_question(after, dict(MODELS, A="new|seat")))
        (desk, scene), costs = room.reactions(after, None, MODELS, lambda: True)
        self.assertEqual(len(costs), 1)
        self.assertEqual(self.send.call_count, 2)
        speech = self.send.call_args.kwargs["messages"]
        event = json.loads(speech[1]["content"])["事件"]
        self.assertEqual(event["提问后我刚走完"], after["turn"])
        recent = json.loads(speech[1]["content"])["记忆"]["最近四步（按先后）"]
        self.assertEqual(recent[-1]["结果"], after["log"][0]["outcome"])
        for word in [
            "私下记号",
            "我怕他藏着炸弹",
            "词风参考",
            "合法行动",
            "下一手轮到",
            "原计划方向",
        ]:
            self.assertNotIn(word, str(speech))
        memory.attach_scene(after, after["log"][0], desk, scene)
        self.assertEqual(
            [r["quip"] for r in table.timeline(after)],
            ["我有点挤，能搭把手吗", "你先别冲啊"],
        )
        own = memory.project(after, "A", MODELS["A"])
        self.assertEqual(own["decisions"][-1]["当时理由"], row["reason"])
        self.assertNotIn("我怕他藏着炸弹", str(room.view(after, "C")))
        self.assertNotIn("decisions", memory.project(after, "A", "new|seat"))
        moves = g.moves(after)
        i = next(iter(moves))
        st = g.step(after, {"B": [i, next(iter(moves[i]))]})[0]
        self.assertIsNone(social.action_question(st, MODELS))

    def test_ordinary_chat_still_works_during_move(self):
        self.start()
        self.say("你咋不吭声了")
        self.assertEqual(self.live["_after_commit"].args[0], [("A", MODELS["A"])])
        self.assertNotIn("on_move", self.state["_talk_limits"])
        self.send.assert_not_called()

    def test_attached_help_waits_until_addressed_seat_moves(self):
        st = dict(g.create(3), phase="play", _agent=True)
        lineup = dict(MODELS, D="玩家")
        i, ds = next(iter(g.moves(st).items()))
        before = room.resolve(
            st,
            {
                "D": {
                    "move": [i, next(iter(ds))],
                    "reaction": {"to": "A", "quip": "快来帮忙"},
                }
            },
        )
        room.reactions(before, None, lineup, lambda: True)
        self.send.assert_not_called()
        i, ds = next(iter(g.moves(before).items()))
        after = room.resolve(before, {"A": [i, next(iter(ds))]})
        self.send.return_value = response("speak", speech="来了来了")
        (_, scene), costs = room.reactions(after, None, lineup, lambda: True)
        self.assertEqual(len(costs), 1)
        self.assertEqual(scene["lines"][0]["to"], "D")
        self.assertEqual(scene["lines"][0]["reply_to"], 1)
