"""Per-game settings never change credentials, global preferences or other games."""
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.http.models import providers
from aiarena.models import connections as c
from checks.test_junqi_facts import GLM, LUNA, MODELS, defense
from checks.test_mafia_dark import seats, table
from checks.test_mafia_protocol import plain, reply
from games.junqi import ai as junqi_ai
from games.junqi import room as junqi_room
from games.mafia import ai


class GameOptions(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(c, "FILE", Path(root) / "providers.json"))
        self.model = "deepseek/deepseek-v4.1-flash-1214"
        self.route = "openrouter|" + self.model
        self.enterContext(patch.object(c, "profiles", {
            "openrouter": {"models": [self.model, "other"], "token": "not-for-the-ui"},
            "lan-test": {"models": ["tiny"]},
        }))
        self.enterContext(patch.dict(c.PRESETS, {"lan-test": ("LAN", "")}))
        self.request = SimpleNamespace(app=SimpleNamespace(model_lock=threading.Lock()), send=lambda data: data)

    def save(self, game, route, values, before=None):
        return providers(self.request, dict(action="set-game-options", game=game, route=route,
                                            values=values, before=before or {}))

    def test_provider_default_and_explicit_limits_on_wire(self):
        for provider, model in (("openai", "gpt-6-luna"), ("gemini", "models/gemini-4-neon"),
                                ("openrouter", self.model), ("flyingrtx", "dashscope:qwen")):
            with self.subTest(provider=provider), patch.object(c, "call", return_value=plain("OK")) as send:
                self.assertEqual(c.settings(provider, model)["budget"], 0)
                c.chat(provider, "test", model, "hi", None)
                self.assertFalse({"max_tokens", "max_completion_tokens"} & send.call_args.args[2].keys())
                c.chat(provider, "test", model, "hi", None, {"budget": 4096})
                self.assertEqual(send.call_args.args[2]["max_completion_tokens" if provider == "openai" else "max_tokens"], 4096)
        self.assertEqual(c.settings("lan-test", "tiny")["budget"], 1024)
        self.assertEqual(c.capped(0, 256), 256)
        self.assertEqual(c.capped(128, 256), 128)

    def test_model_center_probes_meter_each_result_once(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        self.request.app.usage = SimpleNamespace(db=db, lock=threading.Lock())
        ok = ("PRIVATE", {"prompt_tokens": 9, "completion_tokens": 2})
        with patch.object(c, "chat", side_effect=[ok, TimeoutError("PRIVATE"), ok]) as chat:
            for i, model in enumerate((self.model, "other", "other")):
                body = dict(action="test", platform="openrouter", model=model,
                            options={model: {"budget": 0}}, routing="price")
                if i == 1:
                    with self.assertRaises(TimeoutError):
                        providers(self.request, body)
                else:
                    self.assertEqual(providers(self.request, body), {"ok": True})
                self.assertEqual(chat.call_args.args[4:], (None, {"budget": 0}))
        rows = db.execute("SELECT kind, model, failed, input, output FROM usage_extra ORDER BY seq").fetchall()
        self.assertEqual(rows, [("test", self.route, 0, 9, 2), ("test", "openrouter|other", 1, None, None),
                                ("test", "openrouter|other", 0, 9, 2)])
        self.assertNotIn("PRIVATE", "".join(db.iterdump()))

    def test_short_turn_policy_and_explicit_game_limits(self):
        from games.strike import coach
        fighter = {"style": "nova", "hp": 300, "power": 60}
        body = {"model": self.route, "self": fighter, "enemy": fighter, "last": "first"}
        with patch.object(c, "chat", return_value=("zone", {})) as chat:
            coach.advise(body)
            self.assertEqual(chat.call_args.args[4], 256)
            for limit in (0, 8192):
                with patch.object(c, "game_options", return_value={"strike": {"*": {"budget": limit}}}):
                    coach.advise(body)
                    self.assertEqual(chat.call_args.args[4], limit)

    def test_independent_fields_reset_and_persistence(self):
        defaults = {"budget": 8192, "mode": "on", "effort": "medium"}
        self.save("mafia", "*", defaults)
        data = self.save("mafia", self.route, {"budget": 16384})
        self.assertNotIn("not-for-the-ui", str(data))
        self.assertFalse(c.FILE.exists())
        c._read_game_options.cache_clear()
        self.assertEqual(providers(self.request, {"action": "game-options"}), data)
        opts = c.game_settings("openrouter", self.model, None, game="mafia")
        self.assertEqual((opts["budget"], opts["effort"]), (16384, "medium"))
        self.assertEqual(c.game_settings("openrouter", "other", None, game="mafia")["budget"], 8192)
        self.assertEqual(c.game_settings("openrouter", self.model, None, game="junqi")["budget"], 0)
        self.assertEqual(c.game_settings("lan-test", "tiny", None, game="mafia")["budget"], 4096)
        self.save("mafia", self.route, {}, {"budget": 16384})
        self.assertEqual(c.game_settings("openrouter", self.model, None, game="mafia")["budget"], 8192)
        self.assertEqual(self.save("mafia", "*", {}, defaults)["overrides"], {})
        self.assertEqual(c.game_settings("openrouter", self.model, None, game="mafia"), c.options())

    def test_program_limits_inheritance_and_explicit_uncapped_roundtrip(self):
        self.save("tank", "*", {"budget": 16384, "effort": "medium"})
        def resolved(game="tank-program"):
            return c.game_settings("openrouter", self.model, None, game=game)
        self.assertEqual(resolved(), {"mode": "on", "effort": "low", "budget": 0})
        data = self.save("tank-program", "*", {"budget": 65536})
        self.assertIn("tank-program", data["games"])
        self.assertEqual(data["programDefaults"]["budget"], 0)
        self.assertTrue({0, 32768, 65536} <= set(data["budgets"]))
        self.assertEqual(resolved()["budget"], 65536)
        self.save("tank-program", self.route, {"budget": 32768})
        self.assertEqual(resolved()["budget"], 32768)
        self.save("tank-program", self.route, {"budget": 0}, {"budget": 32768})
        c._read_game_options.cache_clear()
        self.assertEqual(resolved()["budget"], 0)
        self.save("tank-program", self.route, {}, {"budget": 0})
        self.assertEqual(resolved()["budget"], 65536)
        self.assertEqual((resolved("tank")["budget"], resolved("tank")["effort"]), (16384, "medium"))
        self.assertEqual(c.settings("openrouter", self.model)["budget"], 0)

    def test_explicit_uncapped_on_cloud_preserves_lan_limit(self):
        self.save("mafia", "*", {"budget": 0})
        for p, model in (("openrouter", self.model), ("lan-test", "tiny")):
            opts = c.game_settings(p, model, None, game="mafia")
            with patch.object(c, "call", return_value=plain("ok")) as send:
                c.chat(p, "", model, "hi", None, opts)
                body = send.call_args.args[2]
                if p == "openrouter":
                    self.assertNotIn("max_tokens", body)
                else:
                    self.assertEqual(body["max_tokens"], 4096)
        for value in (False, 0.0, -1, 65537, None, "0"):
            with self.assertRaises(ValueError):
                self.save("tank-program", "*", {"budget": value})
        with self.assertRaises(ValueError):
            self.save("mafia", "lan-test|tiny", {"budget": 0})

    def test_uncapped_still_reserves_usage_and_obeys_wallet(self):
        from aiarena.billing import usage
        from games.starorbit.ai.inference import Inference

        self.assertEqual(Inference.reservation("test", 0), Inference.reservation("test", 65536))
        with patch.object(usage.pricing, "cost", side_effect=lambda k,r: ("estimate", r["output"])):
            for key, field in (("openai|demo", "max_completion_tokens"), (self.route, "max_tokens")):
                payload = {}
                self.assertEqual(usage._estimate_hold(key, payload, 100000, 1), 65536)
                self.assertEqual(payload, {})
                self.assertEqual(usage._estimate_hold(key, payload, 8192, 1), 8192)
                self.assertEqual(payload, {field: 8192})

    def test_legacy_auto_is_read_as_on_without_changing_other_settings(self):
        saved = {"mode": "auto", "effort": "low", "budget": 4096, "max_price": {"prompt": 1}}
        c.profiles["openrouter"]["options"] = {self.model: saved}
        path = c.FILE.with_name(c.FILE.name + ".games.json")
        old = {"tank": {"*": {"mode": "auto", "budget": 4096}, self.route: {"effort": "medium"}}}
        path.write_text(json.dumps(old))
        data = providers(self.request, {"action": "game-options"})
        self.assertEqual(c.public()["openrouter"]["options"][self.model], {**saved, "mode": "on"})
        self.assertEqual(data["routes"][self.route], dict(mode="on", effort="low", budget=4096))
        self.assertEqual(data["overrides"]["tank"]["*"], {"mode": "on", "budget": 4096})
        self.assertEqual(json.loads(path.read_text()), old)
        self.assertEqual(saved["mode"], "auto")
        for game, expected in (("tank", "medium"), ("mafia", "low")):
            opts = c.game_settings("openrouter", self.model, None, game=game)
            with patch.object(c, "call", return_value=plain("ok")) as send:
                c.chat("openrouter", "", self.model, "hi", None, opts)
                body = send.call_args.args[2]
                self.assertEqual((body["reasoning"], body["max_tokens"]), ({"effort": expected}, 4096))
        new = self.save("tank", "*", {"mode": "off"}, data["overrides"]["tank"]["*"])
        self.assertEqual(new["overrides"]["tank"]["*"], {"mode": "off"})
        self.assertEqual(c.settings("lan-test", "tiny")["mode"], "off")
        c.set_enabled("openrouter", self.model, False)
        c.set_enabled("openrouter", self.model, True)
        self.assertEqual(c.profiles["openrouter"]["options"][self.model], {**saved, "mode": "on"})
        with self.assertRaises(ValueError):
            c.options({"mode": "auto"})

    def test_short_turn_and_invalid_writes(self):
        self.assertEqual(c.game_settings("openrouter", self.model, game="bubble")["budget"], 0)
        snapshot = self.save("bubble", "*", {"budget": 2048})
        self.assertEqual(c.game_settings("openrouter", self.model, game="bubble")["budget"], 2048)
        for game, route, values in (
            ("tank", "*", {"mode": "auto"}), ("bubble", "*", {}), ("missing", "*", {}), ("mafia", "unknown", {}),
            ("mafia", "*", {"budget": 4000}), ("mafia", "*", {"token": "bad"}),
            ("junqi", "*", {"mode": "on"}), ("mafia", "lan-test|tiny", {"budget": 8192}),
            ("junqi", "*", {"effort": "invalid"}), ("junqi", self.route, {"mode": "off"}),
            ("junqi", self.route, {"effort": "unknown"}), ("junqi", "lan-test|tiny", {"effort": "low"}),
        ):
            with self.subTest(game=game, route=route, values=values), self.assertRaises(ValueError):
                self.save(game, route, values)
        self.assertEqual(providers(self.request, {"action": "game-options"}), snapshot)

    def test_junqi_default_effort_cloud_only_and_route_override(self):
        c.profiles["openai"] = {"models": ["gpt-6-luna"], "token": "test-provider"}
        c.profiles["flyingrtx"] = {"models": [GLM.split("|")[1], "workbuddy_4080:kimi-k3.2-flash"], "token": "test-provider"}
        defaults = {"budget": 8192, "effort": "medium"}
        self.save("junqi", "*", defaults)
        self.assertEqual(junqi_ai.idle_effort(self.route), "medium")
        self.assertEqual(junqi_ai.idle_effort("lan-test|tiny"), "auto")
        self.assertEqual(junqi_ai.idle_effort("local"), "local")
        with patch.object(c, "call", return_value=plain('{"tool":"play","move":1,"reason":"我先走"}')) as send:
            for route in (self.route, LUNA, GLM, "flyingrtx|workbuddy_4080:kimi-k3.2-flash"):
                _, row = junqi_room.bot(defense(), ("C", "move", {}), {**MODELS, "C": route})
                self.assertFalse(row["failed"], row["failed"])
                body = send.call_args.args[2]
                level = body["reasoning"]["effort"] if route == self.route else body["reasoning_effort"]
                self.assertEqual(level, "medium")
                self.assertEqual(body.get("max_completion_tokens", body.get("max_tokens")), 8192)
        own = {"effort": "high", "budget": 4096}
        self.save("junqi", self.route, own)
        self.assertEqual(junqi_ai.idle_effort(self.route), "high")
        self.save("junqi", self.route, {"budget": 4096}, own)
        self.assertEqual(junqi_ai.settings_for(self.route), {"mode": "on", "effort": "medium", "budget": 4096})
        self.save("junqi", "*", {}, defaults)
        self.assertEqual(junqi_ai.idle_effort(self.route), "auto")

    def test_junqi_effort_is_opt_in_per_route_for_deployment_moves_and_retries(self):
        name = GLM.split("|")[1]
        other = "zhipu:glm-5.3-flash"
        c.profiles["flyingrtx"] = {
            "token": "test-provider", "models": [name, other],
            "options": {name: {"mode": "off", "effort": "high"}},
        }
        c.profiles["openai"] = {"models": ["gpt-6-luna"], "token": "test-provider"}
        self.save("junqi", "*", {"budget": 8192})
        before = {"budget": 4096}
        self.save("junqi", GLM, before)
        self.assertEqual(junqi_ai.idle_effort(GLM), "auto")
        values = {**before, "effort": "low"}
        data = self.save("junqi", GLM, values, before)
        self.assertIn("low", data["junqiEfforts"])
        c._read_game_options.cache_clear()
        self.assertEqual(junqi_ai.idle_effort(GLM), "low")
        self.assertEqual(c.game_settings("flyingrtx", name, None, game="mafia")["mode"], "off")
        with patch.object(c, "call") as send:
            for correction in (False, True):
                for phase, text in (("deploy", '{"tool":"deploy","formation":"左翼接力"}'), ("move", '{"tool":"play","move":1,"reason":"我先稳一手"}')):
                    send.return_value = plain(text)
                    _, row = junqi_room.bot(defense(), ("C", phase, {}), MODELS, correction=correction)
                    self.assertFalse(row["failed"])
                    body = send.call_args.args[2]
                    self.assertEqual((body["max_tokens"], body["reasoning_effort"]), (4096, "low"))
            for route in (LUNA, "flyingrtx|" + other):
                junqi_room.bot(defense(), ("C", "move", {}), {**MODELS, "C": route})
                body = send.call_args.args[2]
                self.assertNotIn("reasoning_effort", body)
                self.assertEqual(body.get("max_completion_tokens", body.get("max_tokens")), 8192)
            self.save("junqi", GLM, before, values)
            junqi_room.bot(defense(), ("C", "move", {}), MODELS)
            body = send.call_args.args[2]
            self.assertEqual(body.get("response_format"), {"type": "json_object"})
            self.assertEqual(body["max_tokens"], 4096)

    def test_mafia_uses_same_budget_for_initial_action_and_retry(self):
        self.save("mafia", self.route, {"budget": 16384})
        st = table()
        me = seats(st, "villager")[0]
        wolf, ally = seats(st, "wolf")
        st.update(phase="day_vote", pk=[wolf, ally])
        with patch.object(c, "call", side_effect=[plain("", "length"), reply("vote", {"target": wolf, "thought": "核对票型"})]) as send:
            move, record = ai._call_model(st, me, self.route, "day_vote", {me: self.route})
        self.assertEqual(move["target"], wolf)
        self.assertEqual(record["limit"], 16384)
        bodies = [call.args[2] for call in send.call_args_list]
        self.assertEqual([body["max_tokens"] for body in bodies], [16384, 16384])
        self.assertEqual([body["reasoning"]["effort"] for body in bodies], ["low", "low"])
        self.assertEqual(c.settings("openrouter", self.model)["budget"], 0)
