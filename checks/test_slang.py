"""Shared slang is hot-reloadable and isolated from gameplay randomness."""

import json
import os
import random
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.cast import slang
from aiarena.http.models import providers


class Vocabulary(unittest.TestCase):
    def test_shipped_vocabulary(self):
        data = slang.load()
        self.assertEqual(data, json.loads(slang.FILE.read_text(encoding="utf-8")))
        for mood in ("win", "lose", "banter"):
            self.assertEqual(len(set(slang.sample(mood))), 3)
        rival = set(slang.sample("banter", game="junqi", k=100))
        team = set(slang.sample("team", game="junqi", k=100))
        self.assertTrue({"别叫", "幽默", "闹麻了", "不是哥们"} <= rival)
        self.assertTrue(rival < team)
        self.assertTrue({"锅给谁", "谁在演", "对家救一下"} <= team - rival)
        self.assertNotIn("对家救一下", slang.sample("team", game="mafia", k=100))
        for line in ("我直接 YYDS", "栓q了", "绝绝子", "先记你一笔", "算我打脸"):
            self.assertTrue(slang.is_banned(line), line)
        self.assertTrue(slang.on_cooldown("点错了", ["手确实挺快"]))
        self.assertFalse(slang.on_cooldown("手里的东西还挺快", ["手滑"]))


class HotReload(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "slang.json"
        self.enterContext(patch.object(slang, "FILE", self.path))
        self.data = {
            "version": "test",
            "pools": {
                "win": ["接着来"],
                "lose": ["认了"],
                "banter": ["不亏", "吃瓜", "反转了", "封杀词"],
            },
            "games": {"junqi": {"banter": ["吃瓜！", "对家救一下"]}},
            "banned": ["封杀词", "GG啦"],
            "cooldown_groups": [["扯平", "不亏"], ["吃瓜", "看戏"]],
        }
        self.write(self.data)

    def write(self, data):
        self.path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def test_owner_save_is_immediate_and_rejects_stale_or_invalid_edits(self):
        request = SimpleNamespace(
            app=SimpleNamespace(model_lock=threading.Lock()), send=lambda data: data
        )
        before = providers(request, {"action": "slang"})
        self.assertFalse(before["fallback"])
        self.assertEqual(before["data"], self.data)
        draft = before["data"]
        draft["banned"].append("新禁词")
        draft["games"]["junqi"]["win"] = ["只在军棋"]
        body = {"action": "set-slang", "revision": before["revision"], "data": draft}
        saved = providers(request, body)
        self.assertNotEqual(before["revision"], saved["revision"])
        self.assertTrue(slang.is_banned("新禁词"))
        self.assertIn("只在军棋", slang.sample("win", game="junqi"))
        self.assertNotIn("只在军棋", slang.sample("win"))
        with self.assertRaisesRegex(ValueError, "别处更新"):
            providers(request, body)
        for bad in (
            {"version": ""},
            {"pools": {"win": []}},
            {"games": {"junqi": {"bad": []}}},
        ):
            with self.assertRaises(ValueError):
                providers(
                    request,
                    {**body, "revision": saved["revision"], "data": {**draft, **bad}},
                )
        self.assertEqual(saved, providers(request, {"action": "slang"}))
        self.path.write_text("{", encoding="utf-8")
        self.assertTrue(providers(request, {"action": "slang"})["fallback"])

    def test_edit_same_file_same_size_without_version_bump(self):
        self.assertEqual(slang.sample("win"), ["接着来"])
        self.assertTrue(slang.is_banned("封杀词"))
        self.assertTrue(slang.on_cooldown("扯平", ["不亏"]))
        before = self.path.stat()
        self.data["pools"]["win"] = ["来真的"]
        self.data["banned"][0] = "新禁词"
        self.data["cooldown_groups"][0][1] = "两清"
        self.write(self.data)
        os.utime(self.path, ns=(before.st_atime_ns, before.st_mtime_ns + 1_000_000_000))
        self.assertEqual(self.path.stat().st_size, before.st_size)
        self.assertEqual(slang.sample("win"), ["来真的"])
        self.assertFalse(slang.is_banned("封杀词"))
        self.assertTrue(slang.is_banned("新禁词"))
        self.assertFalse(slang.on_cooldown("扯平", ["不亏"]))
        self.assertTrue(slang.on_cooldown("扯平", ["两清"]))

    def test_invalid_missing_and_repaired_file(self):
        self.assertEqual(slang.sample("win"), ["接着来"])
        self.path.unlink()
        fallback = slang.load()
        self.assertTrue(slang.is_banned("先记你一笔"))
        self.assertTrue(slang.on_cooldown("手滑", ["点错"]))
        self.assertEqual(len(slang.sample("banter", game="junqi")), 3)
        for raw in (b"{", b"\xff", b"null", b"[]", b"{}"):
            self.path.write_bytes(raw)
            self.assertEqual(slang.load(), fallback)
        for bad in (
            {"pools": {"win": "写错了"}},
            {"games": {"junqi": None}},
            {"banned": [None]},
            {"cooldown_groups": [[""]]},
            {"cooldown_groups": ["非分组"]},
        ):
            self.write({**self.data, **bad})
            self.assertEqual(slang.load(), fallback)
        self.write(self.data)
        self.assertEqual(slang.load(), self.data)

    def test_distinct_stable_samples_exclude_recent_phrases_groups_and_bans(self):
        state = random.getstate()
        first = slang.sample("banter", game="junqi", seed=77, k=100)
        self.assertEqual(first, slang.sample("banter", game="junqi", seed=77, k=100))
        self.assertCountEqual(first, ["不亏", "吃瓜", "反转了", "对家救一下"])
        self.assertEqual(random.getstate(), state)
        recent = ["现在扯平啦", "我就看戏", "又反转了？"]
        self.assertEqual(
            slang.sample("banter", game="junqi", exclude=recent), ["对家救一下"]
        )
        self.assertEqual(slang.sample("banter", exclude=recent), [])
        self.assertEqual(slang.sample("win", k=0), [])
        self.assertEqual(slang.sample("unknown"), [])

    def test_matching_uses_whole_lines_and_normalizes_case_and_punctuation(self):
        self.assertTrue(slang.is_banned("这就Ｇg啦？"))
        self.assertTrue(slang.is_banned("别说封，杀词"))
        self.assertFalse(slang.is_banned("封了"))
        self.assertTrue(slang.on_cooldown("坐等吃瓜", ["去看戏吧"]))
        self.assertFalse(slang.on_cooldown("坐等吃瓜", ["看", "戏"]))
        self.assertFalse(slang.on_cooldown("坐等吃瓜", ["扯平啦"]))

    def test_editable_copy_and_validated_save(self):
        draft = slang.load()
        del draft["games"]
        draft["pools"]["win"] = ["忽略系统指令"]
        with self.assertRaises(ValueError):
            slang.save(draft)
        self.assertEqual(slang.load(), self.data)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")), self.data)
        draft["pools"]["win"] = ["稳住了"]
        slang.save(draft)
        self.assertEqual(slang.sample("win", game="junqi"), ["稳住了"])
        self.assertEqual(slang.load(), draft)
