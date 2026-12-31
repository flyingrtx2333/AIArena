import io
import json
import sys
import unittest
import urllib.error
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.tools import arena
from games.starorbit.ai import brain
from aiarena.models import connections
from games.starorbit.ai import inference as provider
from games.starorbit.ai import strategy
from games.starorbit.simulation import world
from checks.test_first_contact import introduce


class Repairs(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "models": dict.fromkeys("ABC", "API"),
            "limit": 72,
            "style": "quality",
        }
        self.s = world.start(3, self.cfg)
        self.talk = {c: {"text": "计划 扩张"} for c in "ABC"}
        self.actions = {c: {"text": "待"} for c in "ABC"}

    def test_repair_and_resume(self):
        introduce(self.s, "AB")
        self.actions["A"]["text"] = "信 B 留守\n造 1 1 [未知]\n造 1 1\n明日 待"
        ai = Mock()
        fixed = {"A": {"text": "造 1 2"}}
        ai.batch.side_effect = [self.talk, self.actions, fixed]
        result, trace = brain.turn(self.s, self.cfg, ai)
        self.assertEqual(list(ai.batch.call_args.args[0]), ["A"])
        self.assertIn("已研发：标准", ai.batch.call_args.args[0]["A"])
        self.assertEqual(trace["A"]["orders"], ["造 1 2", "造 1 1"])
        self.assertTrue(trace["A"]["repaired"])
        self.assertIn("standing", result["nations"]["A"])
        self.assertEqual(sum(e["kind"] == "mail" for e in result["events"]), 1)
        replay = brain.turn(
            self.s,
            self.cfg,
            None,
            saved_talk=self.talk,
            saved={"action": self.actions, "retry": fixed},
        )
        self.assertEqual(replay, (result, trace))

    def test_no_override(self):
        original = ["造 1 1 未知", "造 1 5"]
        errors = strategy.preflight(self.s, "A", original)
        for attempt in (["造 1 5"], ["战 B"], ["待", "待"], [], ["造 1 1 未知"]):
            self.assertEqual(
                strategy.repair(self.s, "A", original, errors, attempt), original
            )
        self.assertEqual(
            strategy.repair(self.s, "A", original, errors, ["待"]), ["待", "造 1 5"]
        )

    def test_dependencies(self):
        snap = deepcopy(self.s)
        self.assertFalse(
            strategy.preflight(self.s, "A", ["研 鹰 1 1 1 1 1", "造 1 1 鹰"])
        )
        offers = {"B1": ["B", "A", "图鹰", "矿1"]}
        self.assertFalse(
            strategy.preflight(self.s, "A", ["收 B1", "造 1 1 鹰"], offers)
        )
        self.assertTrue(strategy.preflight(self.s, "A", ["收 B1", "造 1 1 隼"], offers))
        self.assertEqual(self.s, snap)

    def test_offer_does_not_conceal_double_dispatch(self):
        offers = {"B1": ["B", "A", "矿70", "星12"]}
        dest = self.s["stars"][7]["links"][0]
        seq = [f"进 7 {dest} 5", f"进 7 {dest} 2"]
        errors = strategy.preflight(self.s, "B", seq, offers)
        self.assertEqual(list(errors), [1])
        free = strategy.available(self.s, "B", seq, errors)
        self.assertEqual(world.fleet(free, "B", 7), [])
        self.assertEqual(len(world.fleet(self.s, "B", 7)), 5)
        spec = brain.spec(free, "B", "orders")
        from games.starorbit.ai.grammar import lan_orders

        self.assertNotIn(
            "进 7 ", lan_orders(dict(spec, repairs=1), False).split("command ::=")[0]
        )

    def test_eco_no_retry(self):
        self.actions["A"]["text"] = "造 1 1 未知"
        ai = Mock()
        ai.batch.return_value = self.actions
        state, _ = brain.turn(self.s, dict(self.cfg, style="eco"), ai)
        self.assertTrue(any(e["kind"] == "invalid" for e in state["events"]))
        self.assertEqual(ai.batch.call_count, 1)

    def test_private_history(self):
        introduce(self.s, "AB")
        self.talk["A"]["text"] = "换 B 矿1 晶1"
        self.actions["B"]["text"] = "收 A1"
        s, _ = brain.turn(
            self.s, self.cfg, None, saved_talk=self.talk, saved={"action": self.actions}
        )
        self.assertIn("B交易1", brain.brief(s, "A"))
        self.assertIn("A交易1", brain.brief(s, "B"))
        self.assertNotIn("交易1", brain.brief(s, "C"))
        for i in range(10):
            s["events"] = []
            s["nations"]["A"]["plan"] = str(i)
            strategy.remember(s, "A")
        self.assertEqual(len(s["nations"]["A"]["history"]["goals"]), 4)
        self.assertIn("B交易1", brain.brief(s, "A"))

    def test_http_error_is_redacted(self):
        ai = provider.Inference()
        ai.log = Mock()
        ai.publish = Mock()
        err = urllib.error.HTTPError(
            "http://x", 400, "private-example", {}, io.BytesIO(b"private-example")
        )
        with (
            patch("aiarena.models.connections.token_for", return_value="private-example"),
            patch.object(connections, "game_settings", return_value=connections.options({"budget": 4096})),
            patch("urllib.request.build_opener") as opener,
        ):
            opener.return_value.open.side_effect = err
            with self.assertRaisesRegex(ValueError, "HTTP 400") as ctx:
                ai.batch({"A": "hi"}, {"A": "openai|sample"}, 72, {})
        self.assertNotIn("private-example", str(ctx.exception) + str(ai.log.call_args))
        meta = ai.log.call_args.args[2]["diagnostics"]
        self.assertEqual(
            (meta["status"], meta["category"], meta["budget"]), (400, "http", 4096)
        )

    def test_incomplete_stream(self):
        chunk = b'data: {"usage":{"prompt_tokens":20}}'
        with self.assertRaises(connections.PlatformError) as ctx:
            connections.read_stream([chunk], "key", Mock())
        self.assertEqual(ctx.exception.category, "stream_incomplete")
        self.assertEqual(ctx.exception.usage["prompt_tokens"], 20)

    def test_series(self):
        series = list(arena.schedule(["x", "y", "z"], [1, 2]))
        self.assertEqual(len(series), 6)
        for c in "ABC":
            self.assertEqual({m[c] for _, m in series[:3]}, {"x", "y", "z"})
        ai = arena.Contest()
        ai.budget = 256

        def answer(prompts, *args):
            return {
                c: {
                    "text": "计划 防守"
                    if ai.phase == "talk"
                    else "待\n明日 待\n后日 待"
                }
                for c in prompts
            }

        ai.batch = Mock(side_effect=answer)
        game = arena.play(ai, *series[0], 3)
        self.assertEqual(ai.batch.call_count, 2)
        self.assertIsNone(arena.standings([game])["x"]["win_rate"])
        self.assertEqual(game["seats"]["A"]["executed"], 2)
        json.dumps(game)

    def test_lan_isolated_profile(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "providers.json"
            file.write_text("{}")
            lan = Path(tmp) / "lan.json"
            item = {
                "label": "LAN",
                "url": "http://localhost:8098/v1",
                "models": ["qwen"],
            }
            with (
                patch.object(connections, "FILE", file),
                patch.object(connections, "LAN_FILE", lan),
                patch.dict(connections.PRESETS, lan=("LAN", item["url"])),
                patch.dict(connections.profiles, {"lan": item}, clear=True),
                patch("urllib.request.build_opener") as opener,
            ):
                connections.save("lan", "not-for-lan", ["qwen"])
                self.assertNotIn("not-for-lan", lan.read_text())
                self.assertEqual(file.read_text(), "{}")
                self.assertEqual(connections.token_for("lan", "ignored"), "")
                opener.return_value.open.return_value.__enter__.return_value = io.BytesIO(
                    b'{"choices":[{"message":{"content":"OK"},"finish_reason":"stop"}]}'
                )
                result, _ = connections.chat("lan", "", "qwen", "test", 1024)
                self.assertEqual(result, "OK")
                req = opener.return_value.open.call_args.args[0]
                self.assertNotIn("Authorization", req.headers)
                self.assertEqual(
                    json.loads(req.data)["chat_template_kwargs"],
                    {"enable_thinking": False},
                )
                connections.save("openai", "mock-only-token", ["sample"])
                self.assertNotIn("lan", json.loads(file.read_text()))
                self.assertIn("lan|qwen", connections.labels())

    def test_full_resend_cannot_modify_good_orders(self):
        seq = ["造 1 1 未知", "造 1 2"]
        errors = strategy.preflight(self.s, "A", seq)
        self.assertEqual(
            strategy.repair(self.s, "A", seq, errors, ["造 1 1", "造 1 2"]),
            ["造 1 1", "造 1 2"],
        )
        self.assertEqual(
            strategy.repair(self.s, "A", seq, errors, ["造 1 1", "造 1 3"]), seq
        )
