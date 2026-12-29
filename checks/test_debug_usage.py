"""A standalone replay must meter actual transports in the owner's database."""

import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from aiarena.models import connections, debug_usage, usage, usage_audit


class DebugUsage(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "usage.db"
        with closing(sqlite3.connect(self.path)) as db:
            usage_audit.initialize_usage_extra(db)
        self.call = self.enterContext(patch.object(connections, "call"))

    def chat(self, **kwargs):
        return debug_usage.chat(
            "openai",
            "PRIVATE",
            "unit",
            "PRIVATE",
            100,
            preference={"mode": "off"},
            source="军棋调试",
            phase="复盘 C",
            turn=18,
            path=self.path,
            **kwargs,
        )

    def rows(self):
        with closing(sqlite3.connect(self.path)) as db:
            page = usage_audit.batch({"extra": (db, threading.Lock())})
            self.assertNotIn("PRIVATE", str(list(db.iterdump())))
            return [dict(zip(page["fields"], row, strict=True)) for row in page["rows"]]

    def test_count_actual_attempts_with_existing_observer(self):
        self.call.side_effect = [
            connections.PlatformError("provider", "PRIVATE", 400, {"prompt_tokens": 3}),
            {
                "choices": [
                    {"message": {"content": "PRIVATE", "reasoning_content": "PRIVATE"}}
                ],
                "usage": {
                    "prompt_tokens": 13,
                    "completion_tokens": 8,
                    "total_tokens": 21,
                    "completion_tokens_details": {"reasoning_tokens": 5},
                },
            },
        ]
        sent = []

        def wrap(send, body):
            sent.append(body)
            return send(body)

        ctx = connections.request_observer.set(wrap)
        try:
            # A rejected tool schema triggers a second send. Plain text 400s
            # must not retry by silently changing the reasoning settings.
            result = self.chat(
                tools=[{"type": "function", "function": {"name": "submit_turn"}}],
                tool_choice={"type": "function", "function": {"name": "submit_turn"}},
                parallel_tool_calls=False,
                tool_fallback=[{"role": "user", "content": "PRIVATE"}],
            )
            self.assertEqual(result[0], "[已隐藏]")
            self.assertIs(connections.request_observer.get(), wrap)
        finally:
            connections.request_observer.reset(ctx)
        self.assertEqual(len(sent), 2)
        self.assertIs(sent[0]["parallel_tool_calls"], False)
        self.assertNotIn("tools", sent[1])
        self.assertEqual(sent[0]["reasoning_effort"], sent[1]["reasoning_effort"])
        ok, bad = self.rows()
        self.assertEqual(
            (ok["game"], ok["phase"], ok["turn"], ok["model"]),
            ("军棋调试", "复盘 C", 18, "openai|unit"),
        )
        self.assertEqual(
            (ok["reported_total"], ok["reasoning"], ok["failed"]), (21, 5, 0)
        )
        self.assertEqual((bad["input"], bad["output"], bad["failed"]), (3, None, 1))

    def test_preflight_failure_and_duplicate_observer_make_no_calls(self):
        with (
            patch.object(self, "path", self.path.with_name("absent.db")),
            self.assertRaises(FileNotFoundError),
        ):
            self.chat()
        ctx = connections.usage_observer.set(lambda *args: None)
        try:
            with self.assertRaises(RuntimeError):
                self.chat()
        finally:
            connections.usage_observer.reset(ctx)
        self.call.assert_not_called()
        self.assertEqual(self.rows(), [])

    def test_malformed_reply_keeps_counters_and_adapter_error(self):
        self.call.return_value = {"choices": [None], "usage": {"total_tokens": 14}}
        with self.assertRaises(connections.PlatformError):
            self.chat(single_attempt=True)
        (row,) = self.rows()
        self.assertEqual((row["reported_total"], row["failed"]), (14, 1))

    def test_failed_send_keeps_unknown_counts(self):
        self.call.side_effect = OSError("PRIVATE")
        with self.assertRaises(OSError):
            self.chat(single_attempt=True)
        (row,) = self.rows()
        self.assertEqual((row["input"], row["output"], row["failed"]), (None, None, 1))

    def test_repeat_import_is_atomic_and_legacy_upgrade_keeps_keys(self):
        with debug_usage.ledger(self.path) as db:
            for _ in range(2):
                debug_usage.record(
                    db,
                    "调试",
                    "A",
                    "openai|unit",
                    {"prompt_tokens": 5},
                    1.23,
                    False,
                    event="PRIVATE",
                    created=100,
                )
            usage_audit.record_extra(db, threading.Lock(), "test", "unit", {}, 1, True)
        a, b = self.rows()
        self.assertEqual(
            (a["turn"], a["phase"], b["phase"], b["created"]), (None, "", "A", 100)
        )
        with closing(sqlite3.connect(":memory:", uri=True)) as clone:
            usage.copy_usage(self.path, clone)
            usage.copy_usage(self.path, clone)
            self.assertEqual(
                clone.execute("select count(*) from usage_debug").fetchone()[0], 1
            )
