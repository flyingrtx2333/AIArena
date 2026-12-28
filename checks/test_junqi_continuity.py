"""Small masked positions reproducing the choices and dialogue at plies 94–110."""

import json
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, facts, memory, room, social
from games.junqi import engine as g

LUNA = "openai|gpt-6-luna"
DEEP = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
LINEUP = {"A": "玩家", "B": "local", "C": DEEP, "D": LUNA}


def front():
    state = scenario(
        {
            76: "D师长",
            112: "D工兵",
            83: "C排长",
            88: "C连长",
            108: "D司令",
            119: "C军长",
            127: "D工兵",
            54: "A连长",
        }
    )
    state.update(
        active="D",
        turn=99,
        _journal=[
            [97, "D", 75, 76, "", "行军"],
            [98, "A", 8, 4, "", "行军"],
            [99, "C", 61, 60, "", "行军"],
        ],
    )
    return state


class Continuity(unittest.TestCase):
    def setUp(self):
        self.settings = self.enterContext(
            patch.object(connections, "settings", return_value=connections.options())
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(connections, "chat"))

    def test_internal_errors_are_logged_without_leaking_or_replacing_the_order(self):
        st = g.create(0)
        move = next(m for m in g.moves(st) if m != ai.best_move(st)[0])
        dst = next(iter(g.moves(st)[move]))
        menu = ai.menu_for(memory.project(st, "A", LUNA))
        n = [m[:2] for m in menu.values()].index((move, dst)) + 1
        self.chat.return_value = (json.dumps({"move": n, "tactic": "先调一下。"}), {})
        cfg = {"models": dict(LINEUP, A=LUNA)}
        with (
            self.assertLogs(ai.__name__, level="ERROR") as logs,
            patch.object(memory, "notes", side_effect=AttributeError("private value")),
        ):
            row = ai.decide_turn(st, cfg, correction=True)["A"]
        self.assertNotIn("private value", str(logs.output))
        self.assertIn("AttributeError", str(logs.output))
        self.assertFalse(row["failed"])
        self.assertEqual(row["action"], [move, dst])
        self.assertEqual(row["audit"]["chosen"], n)
        self.assertEqual(row["broadcast"]["text"], "先调一下。")
        with (
            self.assertLogs(ai.__name__, level="ERROR"),
            patch.object(facts, "recent", side_effect=KeyError("private value")),
            self.assertRaisesRegex(RuntimeError, "决策处理异常"),
        ):
            ai.decide_turn(st, cfg)

    def test_tactic_error_preserves_private_memory_and_accepted_move(self):
        st = front()
        st["phase"] = "play"
        self.chat.return_value = (
            '{"move":2,"plan":"保留后手","mind":["记 左路空虚"],"tactic":"先等等。"}',
            {},
        )
        with (
            self.assertLogs(ai.__name__, level="ERROR") as logs,
            patch.object(ai, "dialogue", side_effect=RuntimeError("private value")),
        ):
            row = ai.decide_turn(st, {"models": LINEUP})["D"]
        self.assertNotIn("private value", str(logs.output))
        self.assertEqual(row["audit"]["chosen"], 2)
        self.assertFalse(row["failed"])
        self.assertEqual(row["broadcast"]["source"], "board")
        nxt, _ = g.step(st, {"D": row["action"]})
        memory.settle(nxt, "D", memory.order(row), row["broadcast"])
        view = memory.project(nxt, "D", LUNA)
        self.assertEqual(view["plan"], "保留后手")
        self.assertEqual(view["notes"]["events"][-1], [nxt["turn"], "左路空虚"])
        for text in ("保留后手", "左路空虚"):
            self.assertNotIn(text, str(row["broadcast"]))
            self.assertNotIn(text, str(g.public_state(nxt)))

    def test_public_tactic_checks_the_full_rendered_line(self):
        st = g.create(0)
        cfg = {"models": dict(LINEUP, A=LUNA, B="gemini|gemini-3.5-flash")}
        line = "B，先帮我看住左边那条路，等我回来再行动。"
        for text in (
            "司 令", "司\t令", "司\u200b令", "军\ufeff长", "工\u2060兵",
            "军旗就在左边", "右边是旗", "用炸换他", "左边埋了雷", "盯住㉗",
            line + "司令",
        ):
            with self.subTest(text=text):
                self.chat.return_value = (json.dumps({"move": 1, "tactic": text}), {})
                row = ai.decide_turn(st, cfg)["A"]
                self.assertEqual(row["audit"]["chosen"], 1)
                self.assertEqual(row["broadcast"]["source"], "board")
        self.chat.return_value = (json.dumps({"move": 1, "tactic": line}), {})
        row = ai.decide_turn(st, cfg)["A"]
        self.assertEqual(row["broadcast"]["text"], line.replace("B", "Gemini"))
        self.assertEqual(ai.public_tactic("我先回防护旗。", 0), "我先回防护旗。")

    def test_assisted_room_move_supersedes_the_last_audit(self):
        st = front()
        st["phase"] = "play"
        memory.store(st, "D", LUNA, "旧计划")
        self.chat.return_value = ('{"move":999,"tactic":"不该上屏"}', {})
        answer, row = room.bot(st, ("D", "move", {}), LINEUP, correction=True)
        self.assertTrue(row["failed"])
        self.assertNotIn("不该上屏", str(answer))
        nxt = room.resolve(st, {"D": answer})
        view = memory.project(nxt, "D", LUNA)
        self.assertEqual(view["plan"], "")
        self.assertEqual(view["last_execution"][0], nxt["turn"])
        a, b = answer["move"]
        self.assertEqual(
            nxt["_books"]["D"]["audit"]["route"], f"代走 {st['board'][a][1:]}{a + 1}>{b + 1}"
        )

    def test_coordinates_do_not_escape_into_public_text(self):
        for text in (
            "盯住二十七",
            "盯住２７",
            "盯住一〇九",
            "盯住十七",
            "一百二十",
            "二 十 七",
        ):
            self.assertEqual(ai.public_tactic(text, 0), "")
            self.assertEqual(ai.public_quip(text, str, []), "")
        self.assertEqual(ai.public_tactic("先等一手。", 0), "先等一手。")

    def test_flag_is_not_game_over_and_last_challenge_is_still_relevant(self):
        st = front()
        st["players"]["B"]["alive"] = False
        st["board"] = ["" if p.startswith("B") else p for p in st["board"]]
        st, _ = g.step(st, {"D": [76, 81]})
        memory.settle(
            st,
            "D",
            None,
            {"quip": "下回合见真章。", "to": "C"},
            LINEUP,
            scene={
                "updates": {},
                "lines": [
                    {"seat": "C", "to": "D", "quip": "你先过我这关"},
                ],
            },
        )
        st["active"] = "D"
        st, _ = g.step(st, {"D": [81, 86]})
        self.assertFalse(st["result"])
        data, parent, _ = social.context(st, "D", LINEUP, [], g.NAMES)
        self.assertEqual(parent["quip"], "你先过我这关")
        self.assertIn("一对一", data["局面"])
        self.assertNotIn("终局", data)
        self.assertNotIn("此刻", data)
        self.assertEqual(data["本步结果"]["夺旗方"], "东")
        self.assertEqual(data["本步结果"]["被夺旗方"], "北")
        self.assertEqual(data["本步结果"]["出局"]["北"], "军旗被夺")
        self.chat.return_value = (
            '{"speech":"这下收工了，辛苦。","expression":"smug"}',
            {},
        )
        scene, _ = social.perform(st, LINEUP)
        self.assertFalse(any(r.get("quip") for r in scene["lines"] if r["seat"] == "D"))
        self.assertTrue(
            social.stale("行，今天就盯着我打是吧。", [], ["行，今天我这边挺热闹。"])
        )
