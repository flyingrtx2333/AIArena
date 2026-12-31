"""Offline tests for private memory, independent decisions and restart boundaries."""

import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.agents import Rejected
from games.wilds import agents as ex
from games.wilds.resident import Resident

NAMES = ("小栎", "阿澈", "南星", "岚舟", "初禾", "石青")
WAIT = {"act": "wait"}


def reply(actions, **fields):
    return (json.dumps({"tool": "decide", "actions": actions, **fields}, ensure_ascii=False), {})


def view(name, **fields):
    return {
        "玩家": name,
        "眼前的人": [],
        "环境": {"天": "晴"},
        "上次": {"听": [], "结果": "停留"},
        "水位": 14,
        "火": [],
        "附近文字": [],
        "球": None,
        "地上物品": [],
        "可见物资": [],
        "果丛": [],
        **fields,
    }


class AgentTests(unittest.TestCase):
    def setUp(self):
        ex.FOLDER.mkdir(parents=True, exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=ex.FOLDER)
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.enterContext(redirect_stdout(None))

    def test_private_recall_and_no_shared_context(self):
        a, b = [Resident(name, NAMES) for name in NAMES[:2]]
        a.journal.append([2, "只属于甲的记忆"])
        a.goal = "自己的打算甲"
        send = Mock(
            side_effect=[
                ('{"tool":"recall","query":"甲"}', {}),
                reply([WAIT], remember="新的回忆", interests="音乐"),
            ]
        )
        d = a.think(3, view(a.name), [], send)
        self.assertIn("只属于甲的记忆", send.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(len(a.journal), 1)
        a.commit(3, view(a.name), d)
        self.assertEqual(a.interests, "音乐")
        self.assertEqual(a.goal, "自己的打算甲")
        self.assertEqual(a.journal[-1], [3, "新的回忆"])
        self.assertEqual(b.recall({"query": "甲"}), {"日志": [], "亲历": []})
        other = Mock(return_value=reply([WAIT]))
        b.think(3, view(b.name), [], other)
        self.assertNotIn("甲", other.call_args.kwargs["messages"][-1]["content"])
        with self.assertRaises(ValueError):
            b.think(4, view(a.name), [], other)
        self.assertEqual(other.call_count, 1)

    def test_local_interrupt_or_continue(self):
        a, b = [Resident(name, NAMES) for name in NAMES[:2]]
        for p in (a, b):
            p.commit(1, view(p.name), {"actions": [WAIT, {"act": "go", "at": [1, 1]}]})
        self.assertFalse(a.triggers(view(a.name)))
        tell = view(a.name, 上次={"听": [["say", b.name, "听见了吗"]], "结果": "休息"})
        self.assertIn("听到新消息", a.triggers(tell))
        self.assertIn(
            "行动受挫", a.triggers(view(a.name, 上次={"听": [], "结果": "无路", "受挫": {"why": "阻挡"}}))
        )
        self.assertIn("环境变化", a.triggers(view(a.name, 环境={"天": "雪"})))
        self.assertIn("可见资源变化", a.triggers(view(a.name, 可见物资=[["木", [1, 2]]])))
        ask = Mock(return_value=reply([{"act": "wait", "say": "听见了"}]))
        d = ex.choose(a, 2, tell, self.folder / "a.json", ask)
        old = ex.choose(b, 2, view(b.name), self.folder / "b.json", ask)
        self.assertIsNone(old)
        self.assertEqual(ask.call_count, 1)
        self.assertIn("听见了吗", ask.call_args.kwargs["messages"][1]["content"])
        self.assertEqual(a.commit(2, tell, d)["say"], "听见了")
        self.assertEqual(b.commit(2, view(b.name), old)["act"], "go")
        self.assertEqual(a.pending, [])

    def test_invalid_command_is_never_wait(self):
        p = Resident(NAMES[0], NAMES)
        ask = Mock(return_value=reply([{"act": "go", "at": [1000, 1]}], remember="不可写"))
        with self.assertRaises(Rejected):
            ex.choose(p, 1, view(p.name), self.folder / "bad.json", ask)
        self.assertEqual(ask.call_count, 3)
        self.assertFalse((self.folder / "bad.json").exists())
        self.assertFalse(p.journal)
        self.assertFalse(p.pending)

    def test_sync_submission_and_whisper(self):
        observed = {}

        def make(t, i):
            def send(*, messages):
                observed[t, i] = messages[1]["content"]
                if t == 1 and i == 0:
                    return reply(
                        [{"act": "wait", "whisper_to": NAMES[1], "whisper": "私下见面"}],
                        remember="秘密笔记",
                        goal="私人目标",
                    )
                return reply([WAIT])

            return send

        archive, players = ex.run(self.folder, 1, make, None)
        for i in range(6):
            self.assertNotIn("私下见面", observed[1, i])
            if i != 1 and i != 0:
                self.assertNotIn("私下见面", observed[2, i])
            if i != 0:
                self.assertNotIn("秘密笔记", observed[2, i])
        self.assertIn("私下见面", observed[2, 1])
        self.assertIn("秘密笔记", observed[2, 0])
        self.assertEqual(players[0].goal, "私人目标")
        ex.export(self.folder, self.folder / "public.js")
        source = (self.folder / "public.js").read_text()
        for term in ("私人目标", "私下见面", "秘密笔记", "whisper"):
            self.assertNotIn(term, source)
        archive["turns"][0][0]["goal"] = "私人目标"
        ex.origins.atomic(self.folder / "public.json", archive)
        with self.assertRaises(ValueError):
            ex.export(self.folder, self.folder / "public.js")

    def test_resume_after_partial_turn(self):
        calls = []

        def factory(t, i):
            def send(*, messages):
                calls.append((t, i))
                if (t, i) == (2, 3) and calls.count((2, 3)) == 1:
                    raise RuntimeError("中断")
                return reply([WAIT], remember=f"私人记录{t}")

            return send

        with self.assertRaises(RuntimeError):
            ex.run(self.folder, 1, factory, None)
        self.assertEqual(json.loads((self.folder / "progress.json").read_text())["turn"], 1)
        data, players = ex.run(self.folder, 1, factory, None)
        self.assertEqual(len(calls), 31)
        self.assertEqual(len(players[3].episodes), 5)
        again, restored = ex.run(self.folder, 1, factory, None)
        self.assertEqual(again, data)
        self.assertEqual(players, restored)
        self.assertEqual(len(calls), 31)
        file = self.folder / "0001-0.json"
        file.write_text((self.folder / "0001-1.json").read_text())
        with self.assertRaisesRegex(RuntimeError, "存档"):
            ex.run(self.folder, 1, factory, None)

    def test_never_reissue_settled_decisions(self):
        send = Mock(return_value=reply([WAIT]))
        ex.run(self.folder, 1, lambda *_: send, None)
        send.reset_mock()
        (self.folder / "0001-2.json").unlink()
        with self.assertRaisesRegex(RuntimeError, "缺少个人存档"):
            ex.run(self.folder, 1, lambda *_: send, None)
        send.assert_not_called()

    def test_free_transport(self):
        with (
            patch.object(ex.connections, "token_for", return_value=""),
            patch.object(ex.debug_usage, "chat", return_value=reply([WAIT])) as chat,
        ):
            ex.transport(Path("test"), 501, ex.PHASE)(messages=[])
        args, kw = chat.call_args
        self.assertTrue(args[2].endswith(":free"))
        self.assertEqual(
            (kw["path"], kw["turn"], kw["phase"], kw["source"]), (Path("test"), 501, ex.PHASE, "wilds")
        )
        self.assertTrue(kw["single_attempt"])
