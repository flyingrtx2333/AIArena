import json
import sqlite3
import tempfile
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch

from games.wilds import free_models, freedom, genesis, senses, workbuddy

NAMES = ("小栎", "阿澈", "南星", "岚舟", "初禾", "石青")


class Genesis(unittest.TestCase):
    def test_audit_matches_each_model_and_turn_including_retries(self):
        fields = genesis.usage_audit.FIELDS
        model = genesis.MODELS[1]
        flags = [[m == model for m in genesis.MODELS]]

        def entry(seq, failed, turn=1):
            values = {
                "game": "wilds",
                "seq": seq,
                "turn": turn,
                "model": model,
                "phase": genesis.PHASE,
                "failed": failed,
                "debug": True,
                "reported_total": None if failed else 23,
            }
            return [values.get(k) for k in fields]

        rows = [entry(1, True), entry(2, False)]
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(
                genesis.usage_audit, "batch", return_value={"fields": fields, "rows": rows, "next": ""}
            ),
        ):
            path = Path(tmp) / "usage.sqlite3"
            sqlite3.connect(path).close()
            summary = genesis.audit(path, decisions=flags)
            self.assertEqual(summary["calls"], 2)
            self.assertEqual(summary["missing"], 1)
            self.assertEqual(summary["decisions_with_receipt"], 1)
            rows[1] = entry(2, False, turn=2)
            with self.assertRaisesRegex(RuntimeError, "审计不符"):
                genesis.audit(path, decisions=flags)

    def test_physical_language_and_private_state(self):
        cmds = ["走 -10 8|说 试试", "抛 石 12 -7 3", "搭 木 5 1 1 5 1 2", "私语 阿澈 abc", "吃"]
        plan = freedom.parse(
            json.dumps({"行动": cmds, "醒": 4, "记": "personal", "回想": "abc"}), NAMES[0], NAMES
        )
        self.assertEqual(plan["actions"][2]["boxes"], [[5, 1, 5, 1, 1, 2, "木"]])
        self.assertTrue(all(freedom.valid_action(a, NAMES[0], NAMES) for a in plan["actions"]))
        for cmd in (
            "给 阿澈 石 1",
            "奏 3421",
            "写 碎石",
            "种",
            "靠近 南星",
            "取 木",
            "停",
            "踢 -3 1",
            "造 灯",
            "拾 果 1",
        ):
            self.assertTrue(freedom.valid_action(freedom.command(cmd, NAMES[0], NAMES), NAMES[0], NAMES))
        with self.assertRaises(ValueError):
            freedom.parse('{"行动":["抛 石 0 0 13"]}', NAMES[0], NAMES)
        with self.assertRaises(ValueError):
            freedom.parse('{"行动":["私语 小栎 secret"]}', NAMES[0], NAMES)
        p = freedom.Person(NAMES[0], NAMES)
        p.decide(1, plan)
        self.assertEqual(p.wake, 4)
        p.decide(3, {"actions": []})
        self.assertEqual(p.move(), {"act": "idle"})
        self.assertEqual(p.notes, [[1, "personal"]])
        self.assertEqual(p.query, "")

    def test_self_timing_scope_and_exact_replay(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            calls = []

            def send(t, route, p, messages):
                calls.append((p.name, t))
                self.assertEqual(route, genesis.MODELS[NAMES.index(p.name)])
                memories = json.loads(messages[-1]["content"])
                self.assertEqual(memories["我的名字"], p.name)
                self.assertNotIn("私人笔记", memories["现在"])
                if t > 1:
                    self.assertEqual(memories["珍藏"], p.name + "私有")
                    self.assertEqual("密语" in messages[-1]["content"], p.name in NAMES[:2])
                if t == 1 and p.name == NAMES[0]:
                    moves = ["私语 阿澈 密语", "抛 石 15 1 3", "说 大家好"]
                else:
                    moves = []
                return json.dumps(
                    {
                        "记": p.name + "笔记",
                        "行动": moves,
                        "醒": NAMES.index(p.name) % 5 + 1,
                        "珍藏": p.name + "私有",
                    }
                )

            data, players, summary = genesis.run(folder, 2, send)
            self.assertEqual(len(calls), 12)
            self.assertIn((NAMES[3], 9), calls)
            self.assertEqual([len(p.episodes) for p in players], [10] * 6)
            self.assertEqual(data["turns"][1][0]["act"], "throw")
            self.assertIn("抛出石", players[0].episodes[1]["结果"])
            self.assertEqual(genesis.run(folder, 2), (data, players, summary))
            dest = folder / "record.js"
            genesis.export(folder, dest)
            for key in ["密语", "私有", "笔记", "whisper", "回想"]:
                self.assertNotIn(key, dest.read_text())
            data["turns"][0][1]["whisper"] = "bad"
            (folder / "public.json").write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                genesis.export(folder, dest)
            (folder / "002-0.json").unlink()
            with self.assertRaises(RuntimeError):
                genesis.run(folder, 2, send)
            self.assertEqual(len(calls), 12)

    def test_model_identity_and_enforced_audit(self):
        p = freedom.Person(NAMES[0], NAMES)
        self.assertEqual(len(set(genesis.MODELS)), 6)
        with (
            patch.object(free_models.debug_usage, "chat", return_value=("ok", {})) as request,
            patch.object(free_models.connections, "token_for", return_value=""),
            patch.object(free_models.connections, "labels", return_value=genesis.MODELS),
        ):
            for route in genesis.MODELS:
                free_models.send(Path("db"), "sandbox-test", 5, route, p, [])
                args, kw = request.call_args
                self.assertEqual(args[0] + "|" + args[2], route)
                self.assertEqual(
                    (kw["source"], kw["turn"], kw["path"], kw["phase"]),
                    ("wilds", 5, Path("db"), "sandbox-test"),
                )
                self.assertTrue(kw["single_attempt"])
                self.assertEqual("transport" in kw, route.startswith("mlx|"))
            with self.assertRaises(ValueError):
                free_models.send(Path("db"), "sandbox-test", 5, "openrouter|paid", p, [])
            self.assertEqual(request.call_count, 6)


class WorkBuddy(unittest.TestCase):
    def test_matching_receipts_requires_six_different_seats(self):
        fields = genesis.usage_audit.FIELDS
        rows = []
        for i, phase in enumerate(workbuddy.PHASES):
            values = {
                "game": "wilds",
                "seq": i,
                "turn": 1,
                "model": workbuddy.MODELS[i],
                "phase": phase,
                "failed": False,
                "debug": True,
                "reported_total": 20,
            }
            rows.append([values.get(k) for k in fields])
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(
                genesis.usage_audit, "batch", return_value={"fields": fields, "rows": rows, "next": ""}
            ),
        ):
            path = Path(tmp) / "usage.sqlite3"
            sqlite3.connect(path).close()
            check = partial(genesis.audit, path, workbuddy.PHASE, workbuddy.MODELS, decisions=[[True] * 6])
            self.assertEqual(check()["decisions_with_receipt"], 6)
            rows[-1][fields.index("phase")] = workbuddy.PHASES[0]
            with self.assertRaisesRegex(RuntimeError, "审计不符"):
                check()

    def test_independent_memory_and_workbuddy_only(self):
        ledger = Path("main-usage.sqlite3")
        route = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
        self.assertEqual(workbuddy.MODELS, (route,) * 6)

        def chat(provider, token, model, *args, **kw):
            self.assertEqual(f"{provider}|{model}", route)
            self.assertTrue(kw["single_attempt"])
            self.assertEqual((kw["source"], kw["path"]), ("wilds", ledger))
            self.assertEqual(kw["messages"][0]["content"], senses.LANGUAGE)
            me = json.loads(kw["messages"][1]["content"])
            self.assertNotIn("pose", me)
            name = me["姓名"]
            self.assertEqual(kw["phase"], workbuddy.PHASES[NAMES.index(name)])
            if kw["turn"] > 1:
                self.assertEqual(me["珍藏"], "私有" + name)
            if kw["turn"] == 1:
                self.assertNotIn("声音", me["现在"])
            if kw["turn"] == 2 and name == NAMES[1]:
                self.assertIn([NAMES[0], "听得见吗"], me["现在"]["声音"])
            move = ["说 听得见吗"] if name == NAMES[0] else []
            text = json.dumps({"记": "", "珍藏": "私有" + name, "行动": move})
            return "```json\n" + text + "\n```", {}

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(workbuddy.debug_usage, "chat", side_effect=chat) as request,
            patch.object(workbuddy.connections, "labels", return_value=[route]),
            patch.object(workbuddy.connections, "token_for", return_value=""),
            patch.object(workbuddy.connections, "dispatch_delays", return_value={}),
            patch.object(
                workbuddy.connections,
                "game_settings",
                return_value={"budget": 0, "mode": "on", "effort": "low"},
            ),
        ):
            folder = Path(tmp)
            saved = genesis.run(folder, 1, partial(workbuddy.send, ledger), kimi=True)
            self.assertEqual(request.call_count, 30)
            self.assertEqual(genesis.run(folder, 1, kimi=True), saved)
            self.assertEqual(saved[0]["decisions"], [[True] * 6] * 5)
            dest = folder / "record.js"
            genesis.export(folder, dest, kimi=True)
            self.assertNotIn("私有", dest.read_text())
            with self.assertRaises(ValueError):
                genesis.export(folder, dest, immediate=True)
            with self.assertRaises(RuntimeError):
                workbuddy.send(ledger, 1, "openrouter|moonshotai/kimi-k3.2-flash", saved[1][0], [])
            self.assertEqual(request.call_count, 30)


class NoHints(unittest.TestCase):
    def test_relative_motion_and_no_global_coordinates(self):
        p = senses.Witness(NAMES[0], NAMES)
        view = {"玩家": p.name, "pose": [107, 85, 3], "senses": {"随身": {"石": 2}}}
        self.assertEqual(
            p.parse('{"行动":["走 18 0"]}', view)["actions"], [{"act": "stride", "at": [18, 0]}]
        )
        self.assertEqual(
            p.parse('{"行动":["搭 石 -1 0 0"]}', view)["actions"][0]["boxes"],
            [[106, 85, 106, 85, 3, 3, "石"]],
        )
        self.assertEqual(p.parse('{"行动":["私语 阿澈 南"]}', view)["actions"][0]["whisper"], "南")
        self.assertNotIn("107", str(p.messages(1, view)))
        self.assertEqual(freedom.command("走 5 966", p.name, NAMES), {"act": "reach", "at": [5, 966]})

    def test_recall_comes_from_actual_senses_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            contexts = []

            def send(t, route, p, messages):
                context = json.loads(messages[1]["content"])
                contexts.append(context)
                for hidden in (
                    "游戏",
                    "模拟",
                    "评分",
                    "实验",
                    "观察者",
                    "AI",
                    "系统",
                    "宇宙",
                    "边界",
                    "理论",
                    "为什么",
                    "假设",
                    "岛屿",
                    "任务",
                    "目标",
                    "pose",
                    "世界",
                    "过去的短笺",
                ):
                    self.assertNotIn(hidden, str(messages))
                if t == 1:
                    self.assertNotIn("回想", context)
                    self.assertNotIn("姓名", context["现在"])
                    if p.name == NAMES[0]:
                        return '{"记":"星光","行动":["私语 阿澈 耳旁"],"珍藏":"露珠"}'
                if t == 2:
                    self.assertEqual("耳旁" in str(context), p.name in NAMES[:2])
                    if p.name == NAMES[0]:
                        return '{"行动":["走 10 0"],"回想":"星光"}'
                if p.name != NAMES[0]:
                    self.assertNotIn("星光", str(context))
                    self.assertNotIn("露珠", str(context))
                if t == 3 and p.name == NAMES[0]:
                    self.assertEqual(context["回想"][0]["页"], 1)
                    self.assertEqual(context["珍藏"], "露珠")
                    self.assertEqual(context["脚步"], [6, 0, 0])
                return '{"记":"","行动":[]}'

            folder = Path(tmp)
            record, players, state = genesis.run(folder, 1, send, immediate=True)
            self.assertEqual(len(contexts), 30)
            self.assertEqual(len(players[0].episodes), 5)
            self.assertTrue(all(all(row) for row in record["decisions"]))
            self.assertEqual(genesis.run(folder, 1, immediate=True), (record, players, state))
            self.assertNotIn("耳旁", str(record))
            genesis.export(folder, folder / "record.js", immediate=True)
            with self.assertRaises(ValueError):
                free_models.send(Path("db"), senses.PHASE, 1, genesis.MODELS[0], players[0], [])
