"""Exercise the campaign supervisor with an isolated archive and fake responses."""

import json
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.models import connections
from games.starorbit.ai import agent, brain, cabinet, inference, strategy
from games.starorbit.runner import StarOrbitManager
from games.starorbit.simulation import engine, world
from checks.test_first_contact import introduce


class CampaignBudget(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("games.starorbit.archive.database_path", return_value=Path(":memory:")))
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.object(connections, "game_options", return_value={}))
        self.settings = self.enterContext(patch.object(connections, "settings", return_value=connections.options()))
        self.server = StarOrbitManager()
        self.addCleanup(self.server.close)
        self.archive = self.server.archive
        self.ai = self.server.ai
        self.key = "openai|test-model"
        self.cfg = dict(models=dict.fromkeys("ABCD", self.key), style="quality",
                        targetTokens=100000, limit=72)
        self.mid = self.archive.create(12252, self.cfg)
        self.archive.select(self.mid)
        self.server.status.update(running=True)
        self.s = self.archive.frame(self.mid, 0)["state"]

    def configure(self, state, **changes):
        match = self.server.info(self.mid)
        match["config"].update(changes)
        self.server.configure_inference(self.mid, match, state)

    def test_budgeted_eco_uses_one_small_packet_and_replays_authorized_orders(self):
        self.cfg["style"] = "eco"
        self.configure(self.s, style="eco")
        old = dict(self.s, ruleset=20)
        self.assertFalse(cabinet.eligible(old, self.cfg))
        self.assertFalse(cabinet.eligible(self.s, dict(self.cfg, targetTokens=None)))
        self.assertTrue(cabinet.eligible(self.s, self.cfg))
        legacy = agent.build_request(old, "A", "joint")
        current = cabinet.request(self.s, "A", target=100000)
        self.assertLess(2 * self.ai.reservation(current, 256), self.ai.reservation(legacy, 256))
        tool = {"function": {"name": "submit_turn", "arguments": json.dumps(
            {"research": "激光", "orders": [], "tomorrow": "待"}
        )}}
        response = ("", {"_tool_calls": [tool], "_finish": "tool_calls",
                         "prompt_tokens": 123, "completion_tokens": 20})
        with patch.object(connections, "chat", return_value=response) as chat:
            state, trace = brain.turn(self.s, self.cfg, self.ai, self.server.report)
            self.assertEqual(chat.call_count, 4)
            for call in chat.call_args_list:
                self.assertEqual(call.args[4], 256)
                self.assertEqual([t["function"]["name"] for t in call.kwargs["tools"]], ["submit_turn"])
            self.archive.save(self.mid, state, trace, 0)
            self.configure(state, style="eco")
            tomorrow, follow = brain.turn(state, self.cfg, self.ai, self.server.report)
            self.archive.save(self.mid, tomorrow, follow, 0)
            self.assertEqual(chat.call_count, 4)
            self.assertTrue(all(t.get("executed") == 1 for t in follow.values()))
        self.assertEqual(self.server.info(self.mid)["usage"]["tokens"], 4 * 143)
        self.assertEqual([r["phase"] for r in self.archive.calls(self.mid)], ["command"] * 4)
        self.assertEqual(self.archive.timeline(self.mid)[2]["state"]["science"], tomorrow["science"])

    def test_default_allowance_fits_all_seats_and_respects_explicit_limits(self):
        self.configure(self.s)
        self.ai.phase = "command"
        packet = cabinet.request(self.s, "A", target=100000)
        self.assertEqual(self.ai.request_budget(self.key, packet), 2048)
        wires = []
        def reply(*args, **kw):
            wires.append(args[4])
            return "待", {"prompt_tokens": 74, "completion_tokens": 2}
        with patch.object(connections, "chat", side_effect=reply):
            brain.turn(self.s, self.cfg, self.ai, self.server.report)
        self.assertEqual(wires, [2048] * 4)
        self.assertEqual(self.server.info(self.mid)["usage"]["tokens"], 304)
        self.ai.phase = "confirm"
        self.assertEqual(self.ai.request_budget(self.key, packet), 1024)
        self.ai.phase = "command"
        self.settings.return_value = connections.options({"budget": 4096})
        self.assertEqual(self.ai.request_budget(self.key, packet), 4096)
        for limit in (0, 256, 8192):
            with patch.object(connections, "game_options", return_value={"starorbit": {"*": {"budget": limit}}}):
                self.assertEqual(self.ai.request_budget(self.key, packet), limit)
        self.settings.return_value = connections.options()
        for state, target in ((dict(self.s, ruleset=20), 100000), (self.s, None)):
            self.configure(state, targetTokens=target)
            self.assertEqual(self.ai.request_budget(self.key, packet), 0)

    def test_internal_resend_is_metered_once_and_keeps_missing_usage_unknown(self):
        self.configure(self.s)
        self.ai.phase = "command"
        result = {"choices": [{"message": {"content": "待"}, "finish_reason": "stop"}],
                  "usage": {"prompt_tokens": 80, "completion_tokens": 1}}
        for code, usage in ((400, {}), (503, {"prompt_tokens": 7, "completion_tokens": 0})):
            error = connections.PlatformError("parameters", "rejected", code, usage=usage)
            with patch.object(connections, "call", side_effect=[error, result]) as send, patch("time.sleep"):
                self.ai.batch({"A": cabinet.request(self.s, "A", target=100000)},
                              self.cfg["models"], 72, {})
            self.assertEqual(send.call_count, 2)
        calls = self.archive.calls(self.mid)
        self.assertEqual([(bool(r["failed"]), r["input"]) for r in calls],
                         [(False, 80), (True, 7), (False, 80), (True, None)])
        self.assertEqual(self.server.info(self.mid)["usage"]["tokens"], 169)

    def test_new_frontier_does_not_change_legacy_requests_or_reveal_hidden_positions(self):
        old = dict(self.s, ruleset=20)
        for prompt in (agent.build_request(old, "A", "action"), cabinet.request(old, "A", target=100000)):
            self.assertNotIn("阵列", str(prompt["messages"]))
            self.assertIn(world.victory_rule(old), prompt["messages"][0]["content"])
        prompt = cabinet.request(self.s, "A", target=100000)
        self.assertNotIn("换 国", prompt["messages"][0]["content"])
        self.assertLess(inference.Inference.reservation(prompt, 256),
                        inference.Inference.reservation(cabinet.request(old, "A", target=100000), 256))
        self.s["nations"]["D"].update(plan="密令", bank=[900, 900, 900])
        self.s["stars"][0].update(owner="D", guard=80)
        self.assertEqual(prompt, cabinet.request(self.s, "A", target=100000))
        introduce(self.s, "AB")
        self.assertIn("换 国", cabinet.request(self.s, "A", target=100000)["messages"][0]["content"])

    def test_letter_and_choice_are_settled_together_without_extra_call_or_injected_order(self):
        s = engine.resolve(introduce(self.s, "AB"), {})
        p = cabinet.dispatch(s, "A", 100000)
        choice = agent.select_plan(p, "1\n说明 先占航道\n信 B 与我会合\n战 C\n收 B1")
        saved = {"command": {c: {"text": choice if c == "A" else "待"} for c in "ABCD"}}
        after, trace = brain.turn(s, self.cfg, None, saved=saved)
        self.assertEqual(trace["A"]["orders"], p["dispatch"][0].splitlines())
        letters = [e for e in after["events"] if e["kind"] == "mail"]
        self.assertEqual([(e["to"], e["body"]) for e in letters], [("B", "与我会合")])
        self.assertFalse(engine.visible(after, "C", letters[0]))
        self.assertNotIn("与我会合", str(cabinet.plan_menu(after, "D")))
        self.assertEqual(after["nations"]["A"]["rationale"]["text"], "先占航道")

    def test_opening_or_breaking_the_array_interrupts_only_new_orders(self):
        s = engine.resolve(self.s, {})
        s["nations"]["A"]["standing"] = {"days": [["待"]], "issued": 1, "conditions": []}
        self.assertFalse(strategy.wake(s, "A"))
        for action in ("解锁", "中断"):
            s["events"].clear()
            world.emit(s, "race", "银心阵列" + action, mode="array")
            self.assertEqual(strategy.wake(s, "A"), "银心阵列" + action)
