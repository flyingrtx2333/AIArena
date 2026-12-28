"""Small masked positions reproducing the choices and dialogue at plies 94–110."""

import json
import os
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, analysis, memory, room, social, tools
from games.junqi import engine as g
from games.junqi.tactics import Position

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


def numbers(st):
    pos = Position(memory.project(st, "D", LUNA))
    return {m[:2]: n for n, m in enumerate(pos.menu().values(), 1)}


class Continuity(unittest.TestCase):
    def setUp(self):
        self.settings = self.enterContext(
            patch.object(connections, "settings", return_value=connections.options())
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.chat = self.enterContext(patch.object(connections, "chat"))

    def test_stand_in_effort_and_critical_second_request(self):
        cast = "qwen@" + DEEP
        opts = ai.settings_for(cast, correction=True)
        self.settings.assert_called_with(*DEEP.split("|", 1))
        self.assertEqual(ai.effort_for(cast, opts), "off")
        self.assertEqual(ai.effort_for(cast), "medium")
        st = front()
        move = numbers(st)[76, 81]
        for model in (cast, LUNA):
            with self.subTest(model=model):
                self.chat.side_effect = [
                    ('{"ask":["棋子 84"]}', {}),
                    (json.dumps({"move": move}), {}),
                ]
                row = ai.decide_turn(st, {"models": dict(LINEUP, D=model)})["D"]
                self.assertFalse(row["failed"])
                self.assertEqual(row["model"], model)
                self.assertEqual(
                    [r["phase"] for r in row["requests"]], ["race", "race"]
                )
                self.assertEqual([r["effort"] for r in row["requests"]], ["high"] * 2)
                self.assertEqual(row["action"], [76, 81])

    @patch.dict(os.environ, JUNQI_BARE="0")
    def test_commander_exposure_escalates_only_the_review(self):
        st = front()
        st["_journal"] = []
        st["board"][76] = ""
        draft = numbers(st)[108, 114]
        self.chat.side_effect = [(json.dumps({"move": draft}), {}), ('{"move":1}', {})]
        row = ai.decide_turn(st, {"models": LINEUP})["D"]
        self.assertEqual([r["effort"] for r in row["requests"]], ["low", "medium"])
        self.assertEqual(row["audit"]["chosen"], 1)

    def test_changed_target_is_tracked_without_recommending_the_vacated_cell(self):
        st = front()
        st.update(
            turn=93,
            _journal=[
                [91, "D", 102, 108, "", "行军"],
                [92, "A", 20, 54, "", "行军"],
                [93, "C", 114, 119, "D", "攻克"],
            ],
        )
        st["_books"] = {
            "D": {
                "owner": LUNA,
                "audit": {
                    "owner": LUNA,
                    "turn": 91,
                    "dst": 108,
                    "route": "司令103>109",
                    "result": "行军",
                    "follow": [109, 115],
                },
            }
        }
        st["_plans"] = {"D": "下手压115"}
        v = memory.project(st, "D", LUNA)
        self.assertEqual(v["task"]["原目标棋子现格"], 120)
        self.assertEqual(v["task"]["原计划待重估"], "下手压115")
        self.assertEqual(v["plan"], "")
        self.assertNotIn("follow_path", v)
        self.assertNotIn("task", memory.project(st, "D", DEEP))
        self.assertIn("攻东，攻克", tools._record(v, st["_journal"][-1]))
        self.assertEqual(list(analysis.exposed_scouts(Position(v))), [[128, 55]])
        self.assertTrue(ai.committed_risk(Position(v), 108, 114))
        st["_journal"].extend(
            [
                [94, "D", 108, 119, "C", "同归于尽"],
                [95, "C", 118, 119, "", "行军"],
            ]
        )
        st["turn"] = 95
        self.assertIsNone(
            memory.follow_piece(
                st["board"],
                st["_journal"],
                95,
                {"turn": 91, "square": 114, "side": "C"},
            )
        )

    @patch.dict(os.environ, JUNQI_BARE="0")
    def test_side_move_does_not_erase_a_staged_attack_or_commit_a_draft(self):
        st = front()
        ids = numbers(st)
        wait = ids[112, 106]
        self.chat.side_effect = [
            (json.dumps({"move": wait, "plan": "先调兵", "mind": ["记 草稿"]}), {}),
            (json.dumps({"move": wait, "plan": "工兵先去接应"}), {}),
        ]
        row = ai.decide_turn(st, {"models": LINEUP})["D"]
        self.assertEqual(self.chat.call_count, 2)
        messages = self.chat.call_args.kwargs["messages"]
        data = json.loads(messages[1]["content"])
        self.assertEqual(data["本席真旗"], ["东", 117])
        self.assertEqual(json.loads(messages[-2]["content"])["plan"], "先调兵")
        self.assertNotIn("草稿", str(messages))
        review = json.loads(messages[-1]["content"])
        self.assertEqual(
            review["仍能贴本部[到位步,编号,后果]"][0][:2], [97, ids[76, 81]]
        )
        st, _ = g.step(st, {"D": row["action"]})
        memory.settle(st, "D", memory.order(row), {})
        st = json.loads(json.dumps(st))
        st["active"] = "D"
        self.chat.side_effect = [(json.dumps({"move": numbers(st)[76, 81]}), {})]
        ai.decide_turn(st, {"models": LINEUP})
        data = json.loads(self.chat.call_args.kwargs["messages"][1]["content"])
        entry = data["前线可续攻，先核对拦截"][0]
        self.assertEqual(entry["走法"], "师长77>82")
        self.assertEqual(entry["若守住下手能试"], [87])
        self.assertEqual(entry["可能拦截源"], [84])
        self.assertNotIn("草稿", str(data))
        st["board"][81] = "C军长"
        self.assertFalse(
            list(analysis.staged_entries(Position(memory.project(st, "D", LUNA))))
        )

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
            patch.object(tools, "history", side_effect=KeyError("private value")),
            self.assertRaisesRegex(RuntimeError, "决策处理异常"),
        ):
            ai.decide_turn(st, cfg)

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
        self.assertEqual(view["task"]["时间"], nxt["turn"])
        a, b = answer["move"]
        self.assertEqual(
            view["task"]["行动"], f"代走 {st['board'][a][1:]}{a + 1}>{b + 1}"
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
        self.assertIn("还没结束", data["此刻"])
        self.chat.return_value = (
            '{"speech":"这下收工了，辛苦。","expression":"smug"}',
            {},
        )
        scene, _ = social.perform(st, LINEUP)
        self.assertFalse(any(r.get("quip") for r in scene["lines"] if r["seat"] == "D"))
        self.assertTrue(
            social.stale("行，今天就盯着我打是吧。", [], ["行，今天我这边挺热闹。"])
        )


class FlagDefense(unittest.TestCase):
    def position(self, foe, regiment, *, attacker="师长", guard="排长"):
        st = scenario(
            {
                0: "",
                21: "A排长",
                60: "",
                90: "",
                108: "D司令",
                regiment - 1: "C团长",
                66: "C师长",
                83: "C" + guard,
                84: "C地雷",
                85: "C地雷",
                87: "C连长",
                88: "C排长",
                foe - 1: "D" + attacker,
            }
        )
        st.update(active="C", turn=98)
        view = memory.project(st, "C", DEEP)
        # Earlier public combat ruled out ranks below battalion commander.
        view.update(
            advisor=True, atlas=True, names=g.NAMES, ranks={foe - 1: g.RANKS[3:]}
        )
        p = Position(view)
        data = json.loads(
            ai.prompts(view, p.menu(), str, position=p, grouped=True)[1]["content"]
        )
        return st, p, data

    def test_camp_approach_and_conditional_recovery(self):
        _, _, data = self.position(76, 62)
        self.assertEqual(
            data["战局研判"]["借营突袭"]["敌可借营攻我真旗"], [76, 77, 82, 87]
        )
        st, p, data = self.position(77, 62)
        danger = data["本军旗口失守风险"]
        self.assertEqual(danger["本军真旗"], ["北", 87])
        self.assertEqual(danger["若不变阵，本军能回击但必败"], [[84, "排长"]])
        self.assertFalse(danger["应对直冲"])
        n, rank, path, stops = danger["仅当敌缓一手才赶得上"][0]
        self.assertIn(n, p.view["compared"])
        self.assertEqual((rank, path), ("师长", [67, 61, 81, 82]))
        self.assertIn("师长", stops)
        self.assertNotIn("军长", stops)
        self.assertEqual(
            danger, self.position(77, 62, attacker="军长")[2]["本军旗口失守风险"]
        )
        self.assertNotIn("本军旗口失守风险", self.position(77, 62, guard="司令")[2])
        # Replay the line with an intervening quiet move by the attacker.
        for seat, src, dst in (
            ("C", 67, 61),
            ("D", 109, 108),
            ("C", 61, 81),
            ("D", 77, 82),
            ("C", 81, 82),
        ):
            st["active"] = seat
            st, events = g.step(st, {seat: [src - 1, dst - 1]})
        self.assertEqual(events[0]["outcome"], "同归于尽")
        self.assertEqual(st["board"][86], "C旗")

    def test_false_block_is_flagged_even_when_model_spent_its_query(self):
        _, p, data = self.position(77, 61)
        danger = data["本军旗口失守风险"]
        n, rank, path, stops = danger["应对直冲"][0]
        self.assertEqual((rank, path, stops), ("团长", [61, 81, 82], ["营长", "团长"]))
        menu = p.menu()
        original = next(k for k, m in menu.items() if m[:2] == (60, 75))
        review = tools.risk_check(p, menu, original)
        self.assertIn("76打不到82", str(review["风险"]))
        missed = list(menu).index(original) + 1
        evidence = tools.simulation_context(p, menu, [("试算", [[missed], [n]])])
        rows = evidence["试算走法[子,起,终,条件]"]
        self.assertIn("76打不到82", str(rows[missed]))
        self.assertNotIn("打不到", str(rows[n]))
        self.assertEqual(evidence["旗防"], danger)
        _, _, late = self.position(82, 76)
        self.assertIn("必败拦截", late["守旗时序"])
