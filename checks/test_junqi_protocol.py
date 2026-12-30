"""The active seat sees a masked board, an actionable menu and its own history."""

import json
from unittest import TestCase
from unittest.mock import patch

from aiarena.models import connections
from games.junqi import ai, facts, memory, persona, player, recall, social
from games.junqi import engine as g
from games.junqi.tactics import Board

KIMI = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
HY = "flyingrtx|workbuddy_4080:hy4.1-flash"
GEMINI = "gemini|models/gemini-3.5-flash-lite"
LUNA = "openai|gpt-6-luna"
MODELS = {"A": KIMI, "B": GEMINI, "C": HY, "D": LUNA}
NAMES = {"A": "Kimi", "B": "Gemini", "C": "混元四", "D": "GPT"}


def tool(name, ident="c1", **args):
    return {
        "type": "function",
        "id": ident,
        "function": {"name": name, "arguments": json.dumps(args)},
    }


def answer(*calls):
    return "", {"_tool_calls": list(calls), "_finish": "tool_calls"}


def raw(text="", calls=None):
    return {
        "choices": [
            {
                "message": {"content": text, "tool_calls": calls or []},
                "finish_reason": "tool_calls" if calls else "stop",
            }
        ]
    }


class Menu(TestCase):
    def setUp(self):
        self.st = g.create(0)
        self.settings = self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )

    def decide(self, model=KIMI, **kwargs):
        return ai.decide_turn(self.st, {"models": dict(MODELS, A=model)}, **kwargs)["A"]

    def test_seat_rotation_and_numbered_legal_destinations(self):
        for s in g.SEATS:
            self.st["active"] = s
            grid = facts.rows(s)
            start = 30 * g.SEATS.index(s)
            self.assertEqual(grid[-1][6:11], tuple(range(start + 25, start + 30)))
            self.assertCountEqual(
                [i for row in grid for i in row if i is not None], range(129)
            )
            view = memory.project(self.st, s, MODELS[s])
            p = Board(view)
            menu = p.menu()
            data = player.move_event(p, menu, [])
            self.assertIn(facts.diagram(p), data.values())
            groups = data["合法行动"]
            for n, (a, b, _) in enumerate(menu.values(), 1):
                group = groups[facts.own_piece(p, a) + str(a + 1)]
                self.assertRegex(group, rf"(?:^| ){n}={b + 1}(?![0-9])")
            self.assertNotIn("核对", data)

    def test_rejected_arguments_are_useful_but_do_not_save_raw_provider_data(self):
        for val in ['{"move":"1","plan":"private"}', {"move": 1}, "not JSON"]:
            bad = tool("play")
            bad["function"]["arguments"] = val
            bad["extra_content"] = {"google": {"thought_signature": "opaque"}}
            with patch("aiarena.models.connections.chat", return_value=answer(bad)):
                row = self.decide(HY, native=True)
            self.assertEqual(row["failure_kind"], "invalid")
            req = row["requests"][0]
            self.assertTrue(req["error"])
            self.assertNotIn("opaque", str(row))
            self.assertNotIn("private", str(row))
        self.assertIsNone(ai.cached_tokens({}))
        self.assertEqual(ai.cached_tokens({"cached_tokens": 0}), 0)
        self.assertEqual(ai.cached_tokens({"prompt_cache_hit_tokens": 128}), 128)

    def test_bad_metering_cannot_cancel_an_order(self):
        reply = raw('{"tool":"play","move":2,"reason":"我先走","mind":["记 继续推进"]}')
        usage = {
            "prompt_tokens": 37, "completion_tokens": 9, "total_tokens": 50,
            "prompt_tokens_details": ["bad"], "prompt_cache_hit_tokens": 0,
            "completion_tokens_details": "bad", "cost": 0.125,
        }
        for model, reasoning in ((KIMI, None), (GEMINI, 4)):
            with self.subTest(model=model), patch.object(
                connections, "call", return_value=dict(reply, usage=usage)
            ) as send:
                row = self.decide(model)
                send.assert_called_once()
                self.assertEqual(row["audit"]["chosen"], 2)
                self.assertEqual(row["mind"], [("记", "继续推进")])
                self.assertEqual(row["billing"]["usd"], 0.125)
                self.assertEqual(row["input_tokens"], 37)
                self.assertEqual(row["output_tokens"], 9)
                self.assertEqual(row["reasoning_tokens"], reasoning)
                self.assertEqual(row["cached_tokens"], 0)
                self.assertEqual(row["requests"][0]["cached"], 0)
                self.assertEqual(row["requests"][0]["tools"], ["play"])
        with patch.object(connections, "call", return_value=dict(reply, usage=["bad"])):
            row = self.decide()
            self.assertEqual(row["audit"]["chosen"], 2)
            self.assertIsNone(row["input_tokens"])
        with patch.object(connections, "chat", side_effect=connections.PlatformError(
            "http", "mock", 429, usage={**usage, "prompt_tokens": -1}
        )):
            row = self.decide()
            self.assertEqual(row["failure_kind"], "rate")
            self.assertIsNone(row["input_tokens"])
            self.assertEqual(row["requests"][0]["output"], 9)

    def test_both_flags_revealed_does_not_invent_a_bomb_or_answer_the_wrong_player(
        self,
    ):
        st = self.st
        st["board"][0], st["board"][34] = "A司令", "B司令"
        after, _ = g.step(st, {"A": (0, 34)})
        utterance = {"seat": "A", "turn": 1, "to": "C", "quip": "快看我这边"}
        data, parent, _ = social.context(after, "B", MODELS, [utterance], NAMES)
        self.assertIsNone(parent)
        self.assertNotIn("刚才点名对你说", data)
        self.assertEqual(data.pop(recall.TRANSCRIPT), [[1, "对手Kimi", "对手混元四", "快看我这边"]])
        self.assertNotIn(utterance["quip"], str(data))
        battle = data["本步结果"]
        self.assertIn("对手Kimi和你互换，各损失一子", battle)
        self.assertNotIn("占优", battle)
        self.assertNotIn("交换中的未知", data)
        self.assertNotIn("接话", data)
        self.assertIn("对手Kimi、你司令阵亡亮旗", battle)

    def test_joint_attack_is_a_public_event_not_a_private_order(self):
        older = {
            "turn": 178,
            "seat": "A",
            "enemy": "B",
            "path": [20, 39],
            "outcome": "同归于尽",
        }
        now = {
            "turn": 180,
            "seat": "C",
            "enemy": "B",
            "path": [125, 128],
            "outcome": "同归于尽",
            "out": {},
            "reveal": [],
        }
        self.assertIs(social.two_fronts([now, older]), older)
        self.assertIsNone(social.two_fronts([now, dict(older, seat="C")]))
        self.assertIsNone(social.two_fronts([now, dict(older, enemy="D")]))
        self.assertIsNone(social.two_fronts([now, dict(older, path=[20, 128])]))

    def test_scout_loss_is_private_and_does_not_recycle_victory_mood(self):
        now = {
            "seat": "C",
            "enemy": "D",
            "outcome": "失利",
            "turn": 80,
            "path": [60, 113],
            "out": {},
            "reveal": [],
        }
        data = {
            "上一刻心情": "窃喜",
            "对GPT的印象": "心虚",
            "仅你知道的本步损失，禁止明说": "工兵",
        }
        persona.focus(data, now, "C", NAMES, MODELS, {}, None)
        self.assertIn("不是雷", data["你刚排除的可能"])
        self.assertNotIn("窃喜", str(data))
        self.assertNotIn("心虚", str(data))
        defender = {}
        persona.focus(defender, now, "D", NAMES, MODELS, {}, None)
        self.assertNotIn("工兵", str(defender))

    def test_allied_exchange_opens_a_real_approach_and_expires_on_reoccupation(self):
        st = g.create(3)
        st["board"] = [""] * 129
        for i, s in {26: "A旗", 56: "B旗", 86: "C旗", 116: "D旗", 92: "D工兵"}.items():
            st["board"][i] = s
        st["players"]["C"]["revealed"] = True
        st["log"] = [
            {
                "path": [82, 81],
                "seat": "C",
                "enemy": "B",
                "turn": 208,
                "outcome": "同归于尽",
            },
            {
                "path": [32, 81],
                "seat": "B",
                "enemy": "C",
                "turn": 207,
                "outcome": "攻克",
            },
        ]
        self.assertEqual(social.cleared_by_partner(st["log"], "D", 81), "B")
        intervened = [{"path": [80, 81], "outcome": "行军"}, *st["log"]]
        self.assertIsNone(social.cleared_by_partner(intervened, "D", 81))

    def test_stream_keeps_only_the_temporary_gemini_signature(self):
        c = tool("submit_move", move=3)
        c["extra_content"] = {
            "google": {"thought_signature": "secret"},
            "other": "drop",
        }
        chunks = [
            {"choices": [{"delta": {"tool_calls": [c]}, "finish_reason": "tool_calls"}]}
        ]
        message = connections.read_stream(
            [("data: " + json.dumps(x)).encode() for x in chunks], "", lambda _: None
        )["choices"][0]["message"]
        self.assertEqual(connections.tool_signature(message["tool_calls"][0]), "secret")
        self.assertNotIn("drop", str(message))

    def test_silent_encounters_are_personal_and_dont_follow_replacements(self):
        now = {
            "seat": "A",
            "enemy": "B",
            "outcome": "失利",
            "turn": 7,
            "out": False,
            "reveal": False,
        }
        book = {}
        persona.update(book, now, "A", NAMES, MODELS)
        stored = book["encounters"][0]["result"]
        self.assertEqual(stored["败方"], "Kimi")
        self.assertEqual(stored["你的身份"], "进攻方")
        self.assertEqual(persona.role(now, "B", NAMES)["胜方"], "Gemini")
        later = dict(now, turn=14, outcome="攻克")
        for models, parent, remember in (
            (MODELS, None, True),
            (dict(MODELS, B=HY), None, False),
            (MODELS, {"turn": 14}, False),
        ):
            data = {}
            persona.focus(data, later, "A", NAMES, models, book, parent)
            if remember:
                self.assertEqual(data["记忆中的交锋（非当前）"]["胜方"], "对手Gemini")
            self.assertEqual("记忆中的交锋（非当前）" in data, remember)
        for i in range(10):
            persona.update(book, dict(now, turn=8 + i), "A", NAMES, MODELS)
        self.assertEqual(len(book["encounters"]), 6)

    def test_json_and_function_use_the_same_legal_menu(self):
        for native in (True, False):
            for move in (1, 0, 9999, "1", True, 1.5):
                args = dict(move=move, reason="我先试探一下")
                wire = answer(tool("play", **args)) if native else (json.dumps(dict(tool="play", **args)), {})
                with self.subTest(native=native, move=move), patch.object(connections, "chat", return_value=wire):
                    row = self.decide(native=native)
                    if type(move) is int and move == 1:
                        self.assertEqual(row["audit"]["chosen"], 1)
                        self.assertEqual(row["reason"], args["reason"])
                    else:
                        self.assertNotIn("action", row)
                        self.assertEqual(row["failure_kind"], "invalid")

    def test_invalid_move_diagnostics_distinguish_wire_shapes_without_raw_text(self):
        for bad in ("私密", '{"tool":"play","reason":"私密","move":0}', '{"tool":"私密"}'):
            with patch.object(connections, "chat", return_value=(bad, {})) as send:
                row = self.decide()
            self.assertEqual(len(row["requests"]), player.MOVE_LIMITS.rounds)
            for record in row["requests"]:
                self.assertEqual(record["error"], "invalid")
                self.assertTrue(record["issue"])
            self.assertNotIn("私密", str([row, send.call_args_list]))

    def test_optional_text_never_vetoes_a_legal_move(self):
        for extra in (dict(mind=42), dict(plan=["私密"]), dict(next=[0, 130]), dict(mind=["私密" * 40])):
            with patch.object(connections, "chat", return_value=answer(tool("play", move=1, reason="先稳住", **extra))):
                row = self.decide(native=True)
            self.assertEqual(row["audit"]["chosen"], 1)
            self.assertNotIn("私密", str(row))
            self.assertNotIn("continuation", row)

    def test_rejects_ambiguous_or_obsolete_move_formats(self):
        for bad in ('{"move":1}', '{"tool":"play","move":1,"move":2,"reason":"我走"}',
                    '{"tool":"play","move":1,"reason":"我走","say":null}',
                    '{"tool":"play","move":1,"reason":"我走"}{}', '{"tool":"play","move":1}'):
            with patch.object(connections, "chat", return_value=(bad, {})):
                self.assertNotIn("action", self.decide())
        for calls in ((tool("submit_move", move=1),), (tool("play", move=1, reason="我走"), tool("inspect", square=22))):
            with patch.object(connections, "chat", return_value=answer(*calls)):
                self.assertNotIn("action", self.decide(native=True))

    def test_unsupported_native_transport_does_not_switch_decision_paths(self):
        with patch.object(connections, "call", side_effect=connections.PlatformError("http", "mock", 400)) as send:
            row = self.decide(native=True)
        send.assert_called_once()
        self.assertTrue(send.call_args.args[2]["tools"])
        self.assertEqual(row["failure_kind"], "config")
        self.assertNotIn("action", row)

    def test_raw_tool_reply_is_never_accepted_in_json_mode(self):
        with patch.object(
            connections, "chat", return_value=answer(tool("play", move=1, reason="我走"))
        ):
            row = self.decide(native=False)
        self.assertEqual(row["failure_kind"], "invalid")
        self.assertFalse(row["audit"])
