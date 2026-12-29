"""No keys, real matches or network requests are needed."""
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.models import connections
from aiarena.models import router_pricing as rates, usage_audit


class RouterPricing(unittest.TestCase):
    def test_route_priority_is_persistent_and_scoped_to_enabled_slots(self):
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("flyingrtx", "mock-only-token", ["ark:a", "ark:b", "work:a"])
            connections.save("openrouter", "mock-only-token", ["org/b", "org/a"],
                             preferences={"org/a": {"max_price": {"prompt": 0.05}}}, routing="latency")
            config = connections.FILE.read_bytes()
            a, b, work, other, router = connections.labels()
            connections.set_priority([a, work, router], [router, a, work])
            connections.set_priority([b, other], [other, b])
            self.assertEqual(list(connections.labels()), [router, other, a, b, work])
            self.assertEqual(connections.FILE.read_bytes(), config)
            self.assertNotIn("mock-only-token", Path(folder, "profiles.json.priority.json").read_text())
            connections.set_enabled("openrouter", "org/a", False)
            self.assertEqual(list(connections.labels()), [a, other, work, b])
            connections.set_enabled("openrouter", "org/a", True)
            connections.save("flyingrtx", "", ["ark:a", "ark:b", "work:a"])
            self.assertEqual(list(connections.labels()), [router, other, a, b, work])
            self.assertEqual(json.loads(connections.FILE.read_bytes()), json.loads(config))

    def test_route_priority_rejects_invalid_and_stale_changes(self):
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("openai", "mock-only-token", ["x", "y"], preferences={"disabled": {}})
            x, y = connections.labels()
            connections.set_priority([x, y], [y, x])
            for before, ordered in [
                ([x, y], [x, y]), ([y, x], [x, x]), ([y, y], [y, y]), ([y, x], [x]),
                ([y, x], [x, "openai|disabled"]), ([y, "openai|disabled"], ["openai|disabled", y]),
                ([], []), (None, [x, y]), ([y, x], [x, {}]),
            ]:
                with self.assertRaises(ValueError):
                    connections.set_priority(before, ordered)
            self.assertEqual(list(connections.labels()), [y, x])

    def test_set_enabled_changes_only_the_saved_route(self):
        model = "deepseek/deepseek-v4.1-flash:free"
        opts = {"mode": "on", "effort": "high", "budget": 2048, "max_price": {"prompt": 0.05}}
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("openrouter", "mock-only-token", ["other", model],
                             preferences={model: opts, "inactive": opts}, routing="latency")
            before = json.loads(connections.FILE.read_text())
            connections.set_enabled("openrouter", model, False)
            connections.set_enabled("openrouter", model, False)
            self.assertEqual(connections.profiles["openrouter"], {**before["openrouter"], "models":["other"]})
            for key, enabled in [("unknown", True), (model, 1), (None, False)]:
                with self.assertRaises(ValueError):
                    connections.set_enabled("openrouter", key, enabled)
            connections.set_enabled("openrouter", model, True)
            self.assertEqual(json.loads(connections.FILE.read_text()), before)
            connections.profiles["openrouter"].pop("options")
            connections.set_enabled("openrouter", "other", False)
            self.assertIn("other", connections.public()["openrouter"]["options"])

    def test_save_key_and_disabled_preferences_independently(self):
        model = "xiaomi/mimo-v2.6-pro"
        opts = {"mode": "on", "effort": "high", "budget": 2048, "max_price": {"prompt": 0.05}}
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("openrouter", "mock-only-token", [])
            connections.save("openrouter", "", [model], preferences={model: opts})
            connections.save("openrouter", "", [], preferences={model: opts})
            saved = json.loads(connections.FILE.read_text())["openrouter"]
            self.assertEqual(saved["token"], "mock-only-token")
            self.assertEqual(saved["models"], [])
            self.assertFalse(connections.labels())
            self.assertEqual(connections.public()["openrouter"]["options"][model], opts)
            connections.save("openrouter", "", [model])
            self.assertEqual(connections.public()["openrouter"]["options"][model], opts)
            with self.assertRaises(ValueError):
                connections.save("openrouter", "", [str(i) for i in range(33)])
            for invalid in ({"invalid id": {}}, {model: []}, {model: {"budget": 1}}):
                with self.assertRaises(ValueError):
                    connections.save("openrouter", "", [], preferences=invalid)
            self.assertIn("openrouter|" + model, connections.labels())
            connections.save("openrouter", "", [], preferences={})
            self.assertEqual(connections.public()["openrouter"]["options"], {})

    def test_router_defaults_are_isolated(self):
        reply = {"choices": [{"message": {"content": "ok"}}]}
        with patch.dict(connections.profiles, clear=True), patch.object(connections, "call", return_value=reply) as send:
            self.assertEqual(connections.public()["openrouter"]["routing"], "price")
            for platform in connections.PRESETS:
                connections.chat(platform, "", "org/example", "test", 50)
                payload = send.call_args.args[2]
                if platform == "openrouter":
                    self.assertEqual(payload["provider"], {"sort": "price", "allow_fallbacks": True})
                else:
                    self.assertNotIn("provider", payload)
                    self.assertNotIn("routing", connections.public()[platform])

    def test_router_saved_limits_preview_and_retry(self):
        model, other = "org/example", "org/example:free"
        caps = {"prompt": 0.05, "completion": 0.25}
        reply = {"choices": [{"message": {"content": "ok"}}]}
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True),
              patch.object(connections, "call", return_value=reply) as send):
            connections.save("openrouter", "mock-only-token", [model, other],
                             preferences={model: {"max_price": caps}}, routing="throughput")
            # Saving reasoning settings from an older client shouldn't remove a cap.
            connections.save("openrouter", "", [model, other], preferences={model: {"mode": "off"}})
            saved = json.loads(connections.FILE.read_text())["openrouter"]
            self.assertEqual(saved["routing"], "throughput")
            self.assertEqual(saved["options"][model]["max_price"], caps)
            self.assertNotIn("max_price", saved["options"][other])
            connections.chat("openrouter", "", model, "test", 50,
                             router_preview={"routing": "auto", "max_price": {"prompt": 0}})
            self.assertEqual(send.call_args.args[2]["provider"],
                             {"allow_fallbacks": True, "max_price": {"prompt": 0}})
            connections.chat("openrouter", "", other, "test", 50)
            self.assertEqual(send.call_args.args[2]["provider"],
                             {"allow_fallbacks": True, "sort": "throughput"})
            send.reset_mock()
            send.side_effect = [connections.PlatformError("provider", "unavailable", 503), reply]
            with patch.object(connections.time, "sleep"):
                connections.chat("openrouter", "", model, "test", 50, {"mode": "off"}, publish=lambda _: None)
            self.assertEqual(send.call_count, 2)
            for call in send.call_args_list:
                self.assertEqual(call.args[2]["provider"],
                                 {"allow_fallbacks": True, "sort": "throughput", "max_price": caps})
            connections.save("openrouter", "", [model], preferences={model: {"max_price": {}}}, routing="latency")
            self.assertEqual(connections._router_policy(model), {"allow_fallbacks": True, "sort": "latency"})

    def test_per_model_endpoints_persist_preview_and_inherit(self):
        model, other = "org/item", "org/item:free"
        pin = {"order": ["cloudflare/fp8"], "allow_fallbacks": False}
        caps = {"completion": 0.2}
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True),
              patch.object(connections, "call", return_value={"choices": [{"message": {"content": "ok"}}]}) as send):
            connections.save("openrouter", "mock-only-token", [model, other],
                             preferences={model: {"provider": pin, "max_price": caps}})
            connections.save("openrouter", "", [model, other], preferences={model: {"effort": "low"}})
            self.assertEqual(connections.public()["openrouter"]["options"][model]["provider"], pin)
            self.assertEqual(connections._router_policy(other), {"sort": "price", "allow_fallbacks": True})
            connections.chat("openrouter", "", model, "test", 50)
            self.assertEqual(send.call_args.args[2]["provider"], {**pin, "max_price": caps})
            preview = {"provider": {"order": ["a", "b/fp8"], "ignore": ["c"]}}
            connections.chat("openrouter", "", model, "test", 50, router_preview=preview)
            self.assertEqual(send.call_args.args[2]["provider"],
                             {**preview["provider"], "max_price": caps, "allow_fallbacks": True})
            self.assertEqual(connections._router_policy(model), {**pin, "max_price": caps})
            connections.save("openrouter", "", [model, other],
                             preferences={model: {"provider": {"ignore": ["a"]}}}, routing="latency")
            self.assertEqual(connections._router_policy(model),
                             {"sort": "latency", "ignore": ["a"], "allow_fallbacks": True, "max_price": caps})
            connections.save("openrouter", "", [model, other], preferences={model: {"provider": {}}})
            self.assertNotIn("provider", connections.public()["openrouter"]["options"][model])
            self.assertEqual(connections._router_policy(model),
                             {"allow_fallbacks": True, "sort": "latency", "max_price": caps})

    def test_invalid_endpoints_leave_settings_intact(self):
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("openrouter", "mock-only-token", ["org/item"])
            original = connections.FILE.read_bytes()
            for value in [None, "bad", {"order": "a"}, {"ignore": ["a", "a"]}, {"sort": "price"},
                          {"order": ["a/b"], "ignore": ["a"]}, {"allow_fallbacks": 0}, {"order": ["a?"]}]:
                with self.subTest(value=value), self.assertRaises(ValueError):
                    connections.save("openrouter", "", ["org/item"], preferences={"org/item": {"provider": value}})
                self.assertEqual(connections.FILE.read_bytes(), original)

    def test_endpoint_catalog_filters_and_normalizes(self):
        row = {"tag": "x/fp8", "provider_name": "X", "pricing": {"prompt": "0.00000015", "completion": "0"},
               "uptime_last_30m": 99.5, "throughput_last_30m": {"p50": 117}, "private": "hidden"}
        with (patch.dict(connections.profiles, clear=True),
              patch("urllib.request.build_opener") as build):
            for bad in ["org/..", "../test", "org/model?x=1", "org//bad", None]:
                with self.assertRaises(ValueError):
                    connections.router_endpoints(bad)
            build.assert_not_called()
            opened = build.return_value.open
            opened.return_value.__enter__.return_value.read.return_value = json.dumps(
                {"data": {"endpoints": [row, row, {"tag": "<bad>"}]}}).encode()
            self.assertEqual(connections.router_endpoints("org/item:free"), [{
                "name": "X", "tag": "x/fp8", "input": 0.15, "output": 0, "uptime": 99.5,
                "quantization": "", "throughput": 117, "latency": None,
            }])
            self.assertEqual(opened.call_args.args[0].full_url, "https://openrouter.ai/api/v1/models/org/item/endpoints")
            opened.side_effect = OSError("secret")
            with self.assertRaisesRegex(ValueError, "无法获取 OpenRouter"):
                connections.router_endpoints("org/item")

    def test_invalid_router_limits_do_not_overwrite_settings(self):
        with (tempfile.TemporaryDirectory() as folder,
              patch.object(connections, "FILE", Path(folder) / "profiles.json"),
              patch.dict(connections.profiles, clear=True)):
            connections.save("openrouter", "mock-only-token", ["example"])
            original = connections.FILE.read_bytes()
            with self.assertRaises(ValueError):
                connections.save("openrouter", "", ["example"], routing="slow")
            for limits in (False, [], {"unrelated": 1}, {"prompt": -1}, {"completion": "0.2"},
                           {"prompt": True}, {"completion": float("inf")}, {"prompt": float("nan")}):
                with self.subTest(limits=limits), self.assertRaises(ValueError):
                    connections.save("openrouter", "", ["example"], preferences={"example": {"max_price": limits}})
            self.assertEqual(connections.FILE.read_bytes(), original)

    def test_refresh_changes_future_only(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(rates, "_path", None), patch.object(rates, "_history", {}):
            path = Path(folder) / "providers"
            rates.load(path)
            model = "example/new-20261227"
            item = {"id": model, "pricing": {"prompt": "0.000002", "completion": "0.000005",
                    "input_cache_read": "0", "input_cache_write": "0.000003", "private": "OMIT"}}
            with patch.object(connections, "call", return_value={"data": [item]}), patch.object(rates.time, "time", return_value=11):
                self.assertEqual(connections.catalog("openrouter", "test-credential"), [model])
                self.assertEqual(rates.quote(model)["prices"], {"in": 2, "out": 5, "read": 0, "write": 3})
            with patch.object(rates.time, "time", return_value=20):
                item["pricing"]["prompt"] = "0.000004"
                rates.sync([item], {model})
                rates.sync([item], {model})
            rates.load(path)
            self.assertEqual(len(rates._history[model]), 2)
            self.assertEqual(rates.catalog_updates(), {model: rates.quote(model, 20)})
            self.assertEqual(rates.quote(model, 1)["at"], 11)
            self.assertEqual(rates.quote(model, 19)["prices"]["in"], 2)
            self.assertEqual(rates.quote(model, 20)["prices"]["in"], 4)
            self.assertNotIn("OMIT", rates._path.read_text())
            self.assertNotIn("test-credential", rates._path.read_text())
            self.assertIsNone(rates.normalize({"prompt":"-1", "completion":"-1"}))
            self.assertEqual(rates.metering({"cost": "nan"}), {})

    def test_private_receipts_and_retired_calls(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        lock = threading.Lock()
        key = "openrouter|z-ai/glm-5.3-flash"
        db.execute("""CREATE TABLE calls(seq INTEGER PRIMARY KEY, match_id,turn,seat,phase,model,input,
                  output,cached,seconds,stamp,failed,input_tokens,output_tokens,cached_tokens,reasoning_tokens,created)""")
        db.execute("INSERT INTO calls(seq,match_id,model,input_tokens) VALUES(1,4,?,100)", (key,))
        usage = {"prompt_tokens_details": {"cache_write_tokens": 12}, "cost": 0.0, "_thought": "OMIT"}
        rates.save(db, 1, key, rates.metering(usage))
        usage_audit.record_extra(db, lock, "test", key, {"cost": "0.02"}, 1, True)
        rows = [{"seq":1, "model":key}]
        rates.attach(db, rows, owner=False)
        self.assertNotIn("usd", rows[0]["billing"])
        rates.attach(db, rows, owner=True)
        self.assertEqual(rows[0]["billing"]["usd"], 0)
        self.assertEqual(rows[0]["billing"]["write"], 12)
        usage_audit.delete_match_calls(db, 4)
        result = usage_audit.batch({"starorbit": (db,lock), "junqi": (db,lock)})
        calls = [dict(zip(result["fields"], r, strict=True)) for r in result["rows"]]
        self.assertEqual([r["billing"]["usd"] for r in calls], [0, .02])
        self.assertEqual(calls[0]["deleted"],1)
        self.assertNotIn("OMIT", str(calls))

    def test_chat_billing_isolated_from_prompts(self):
        from games.starorbit.ai import inference as provider
        with patch.object(connections, "token_for", return_value="test-credential"), patch.object(
            connections,"chat",return_value=("ok",{"cost":.001,"_thought":"PRIVATE",
              "prompt_tokens":4,"completion_tokens":1,"prompt_tokens_details":{"cache_write_tokens":2}})):
            row=provider.remote("openrouter|z-ai/glm-5.3-flash","test",64)
            self.assertEqual(row["billing"], {"usd":.001,"write":2})
