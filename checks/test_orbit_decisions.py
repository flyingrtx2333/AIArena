"""StarOrbit decision boundaries, retries and chargeable usage. No live providers."""

import json
import threading
import unittest
from unittest.mock import Mock, patch

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from aiarena.models import connections
from games.starorbit.ai import inference as provider
from games.starorbit.simulation.world import record_contacts, start


def submit(order):
    return {
        "type": "function",
        "function": {"name": "submit_turn", "arguments": json.dumps({"orders": [order]})},
    }


class OrbitDecisions(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(models=dict.fromkeys("AB", "openai|gpt-6-luna"),
                        style="quality", targetTokens=150000, limit=72)
        self.s = start(12252, self.cfg)
        self.ai = provider.Inference()
        self.ai.phase = "command"
        self.ai.style = "quality"
        self.ai.publish = Mock()
        self.ai.log = Mock()
        self.ai.retry_wait = Mock()
        self.ai.preflight = Mock()
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(patch.dict(connections.profiles, {}, clear=True))
        self.chat = self.enterContext(patch.object(connections, "chat"))
        self.menu = {"dispatch": ["造 1 1", "待"], "plans": True,
                     "messages": [{"role": "user", "content": "A国 单选1~2"}]}

    def decide(self, prompt):
        return self.ai.batch({"A": prompt}, self.cfg["models"], 72, {})["A"]

    def test_workbuddy_outage_drains_then_retries_only_missing_seats_in_order(self):
        keys = dict.fromkeys("ABCD", "flyingrtx|workbuddy_4080:kimi-k3.2-flash")
        self.ai.parallel = 3
        seen = []
        barrier = threading.Barrier(3, timeout=3)
        # B must finish after an outage is recorded. Otherwise the pool can
        # legitimately fill its freed slot before learning about A or C.
        outage = threading.Event()
        self.ai.log.side_effect = lambda seat, key, reply, error: outage.set() if error else None

        def respond(key, prompt, *args, **kwargs):
            seen.append(prompt)
            if seen.count(prompt) == 1 and prompt in "ABC":
                barrier.wait()
                if prompt != "B":
                    raise connections.PlatformError("stream_error", "流式响应异常 · Model provider unavailable")
                self.assertTrue(outage.wait(timeout=3))
            return {"text": "待", "input": 10, "output": 1}

        with patch.object(provider, "remote", side_effect=respond):
            result = self.ai.batch({c: c for c in keys}, keys, 72, {})
        self.assertEqual(list(result), list(keys))
        self.assertEqual(seen[3:], list("ACD"))
        self.assertEqual(list(self.ai.preflight.call_args.args[0]), list("ACD"))
        self.ai.retry_wait.assert_called_once_with(1, 4)
        self.assertEqual(self.ai.log.call_count, 6)

    def test_workbuddy_outage_keeps_attempt_limit_and_normal_budget_checks(self):
        self.cfg["models"]["A"] = "flyingrtx|workbuddy_4080:glm-5.3-flash"
        self.chat.side_effect = connections.PlatformError("stream_error", "Model provider unavailable")
        with self.assertRaisesRegex(ValueError, "已尝试 3 次"):
            self.decide(self.menu)
        self.assertEqual([c.args for c in self.ai.retry_wait.call_args_list], [(1, 4), (2, 12)])
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.ai.preflight.call_count, 3)
        self.assertTrue(all(c.args[2]["input"] is None for c in self.ai.log.call_args_list))

    def test_ship_count_is_explicit_and_one_type_is_optional(self):
        guide = cabinet.campaign_guide(self.s, "A", {}, 150000)
        self.assertIn("造 1 2", guide)
        self.assertIn("一个已有舰名", guide)
        self.assertNotIn("[已有舰名]", guide)

    def test_ship_costs_use_available_stock_before_tomorrows_income(self):
        n = self.s["nations"]["A"]
        for ore, energy, expected in ((50, 101, "只造5艘后剩0矿91能"),
                                      (45, 120, "只造4艘后剩5矿112能"),
                                      (45, 3, "只造1艘后剩35矿1能")):
            n["bank"] = [ore, energy, 10]
            text = cabinet.packet(self.s, "A")
            self.assertIn(expected, text)
            self.assertEqual(n["bank"], [ore, energy, 10])
        n["bank"] = [9, 20, 10]
        self.assertIn("标准单笔可造≤0", cabinet.packet(self.s, "A"))
        n["bank"] = [156, 259, 272]
        with patch.object(cabinet.campaign, "navy", wraps=cabinet.campaign.navy) as navy:
            navy.return_value = dict(navy(self.s, "A"), room=35)
            self.assertEqual(cabinet.ship_limit(self.s, "A"), 12)
            self.assertIn("单笔≤12，各星合计≤15。只造15艘后剩6矿229能", cabinet.packet(self.s, "A"))

    def test_no_truncated_packet_ever_advances_the_day(self):
        self.chat.return_value = ("", {"_finish": "length", "_tool_calls": [submit("造 1 1")],
                                       "completion_tokens": 1024,
                                       "completion_tokens_details": {"reasoning_tokens": 980}})
        with self.assertRaisesRegex(ValueError, "本日未结算"):
            brain.turn(self.s, self.cfg, self.ai, saved={"command": {"B": {"text": "待"}}})
        self.assertEqual(self.s["turn"], 0)
        self.assertEqual(self.chat.call_count, 3)
        for row in self.ai.log.call_args_list:
            self.assertTrue(row.args[3])
            self.assertEqual(row.args[2]["reasoning_tokens"], 980)
            self.assertEqual(row.args[2]["diagnostics"]["finish"], "length")
            self.assertNotIn("text", row.args[2])

    def test_campaign_retry_uses_only_the_models_own_explicit_menu_choice(self):
        self.cfg["models"]["A"] = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        self.chat.side_effect = [("", {"_finish": "length"}), ("99", {"_finish": "stop"}),
                                 ("2", {"_finish": "stop"})]
        expected = cabinet.plan_menu(self.s, "A")["dispatch"][1]
        day, trace = brain.turn(self.s, self.cfg, self.ai, saved={"command": {"B": {"text": "待"}}})
        self.assertEqual(day["turn"], 1)
        self.assertEqual(trace["A"]["command"]["text"], expected)
        first, retry, fixed = self.chat.call_args_list
        self.assertEqual([x.args[4] for x in (first, retry, fixed)], [4096, 1024, 1024])
        self.assertIsNone(retry.kwargs["tools"])
        self.assertEqual(retry.kwargs["messages"][:-1], fixed.kwargs["messages"][:-1])
        self.assertIn("格式无效", fixed.kwargs["messages"][-1]["content"])
        self.assertLess(self.ai.preflight.call_args_list[1].args[0]["A"],
                        self.ai.preflight.call_args_list[0].args[0]["A"])

    def test_only_one_turn_packet_even_after_json_downgrade(self):
        calls = [submit("造 1 1"), submit("造 1 2")]
        fallback = json.dumps({"tool_calls": [call["function"] for call in calls]})
        self.chat.side_effect = [
            ("", {"_finish": "tool_calls", "_tool_calls": calls}),
            (fallback, {"_finish": "stop"}),
            ("", {"_finish": "tool_calls", "_tool_calls": calls[:1]}),
        ]
        prompt = cabinet.request(self.s, "A", target=150000)
        row = self.decide(prompt)
        self.assertEqual(row["text"], "造 1 1")
        self.assertEqual([bool(c.args[3]) for c in self.ai.log.call_args_list], [True, True, False])
        self.assertIn("只调用一次 submit_turn", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(len(prompt["messages"]), 2)
        self.assertFalse(agent.tool_calls_to_dsl([calls[0], {"name": "hold"}], phase="command"))

    def test_resumed_menu_can_reopen_without_replaying_other_countries(self):
        self.ai.resume_truncated = {("command", "A")}
        self.chat.side_effect = [("重议", {"_finish": "stop"}),
                                 ("", {"_finish": "tool_calls", "_tool_calls": [submit("待")]})]
        def phase(stage):
            self.ai.phase = {"战役决策": "command", "自主重议": "replan"}.get(stage, "talk")

        day, trace = brain.turn(self.s, self.cfg, self.ai, phase,
                                saved={"command": {"B": {"text": "信 A 暂未开封"}}})
        self.assertEqual(day["turn"], 1)
        self.assertEqual(trace["A"]["command"]["text"], "重议")
        self.assertEqual(trace["A"]["replan"]["text"], "待")
        self.assertEqual([c.args[0] for c in self.ai.log.call_args_list], ["A", "A"])
        self.assertNotIn("暂未开封", str(self.chat.call_args_list))

    def test_budget_stop_before_longer_retry_and_no_menu_during_science_race(self):
        self.s["science"] = {"bloc": "B", "days": 1, "levels": {"A": 4, "B": 6}}
        self.assertIsNone(cabinet.plan_menu(self.s, "A"))
        self.chat.return_value = ("1", {"_finish": "length"})
        self.ai.preflight.side_effect = [None, ValueError("整局预算保护")]
        self.cfg["models"]["A"] = "flyingrtx|workbuddy_4080:minimax-m3.1-flash"
        with self.assertRaisesRegex(ValueError, "整局预算保护"):
            self.decide(self.menu)
        self.chat.assert_called_once()
        first, second = self.ai.preflight.call_args_list
        self.assertGreater(second.args[0]["A"], first.args[0]["A"])
        self.assertEqual(self.cfg["targetTokens"], 150000)

    def test_menu_truncation_reserves_feedback_and_reuses_it_on_network_error(self):
        self.chat.side_effect = [
            ("1\n说明 只发一半", {"_finish": "max_tokens"}),
            TimeoutError(),
            ("2", {"_finish": "stop", "completion_tokens_details": {"reasoning_tokens": 0}}),
        ]
        row = self.decide(self.menu)
        self.assertEqual(row["text"], "待")
        self.assertEqual(row["reasoning_tokens"], 0)
        first, second, third = self.chat.call_args_list
        self.assertEqual([x.args[4] for x in (first, second, third)], [1024] * 3)
        self.assertEqual(second.kwargs["messages"][:-1], first.kwargs["messages"])
        self.assertIn("截断", second.kwargs["messages"][-1]["content"])
        self.assertEqual(second.kwargs["messages"], third.kwargs["messages"])
        costs = [x.args[0]["A"] for x in self.ai.preflight.call_args_list]
        self.assertGreater(costs[1], costs[0])
        self.assertEqual(costs[1], costs[2])
        self.assertEqual(self.cfg["targetTokens"], 150000)
        self.assertEqual(len(self.menu["messages"]), 1)

    def test_bad_menu_number_is_not_truncation_and_respects_smaller_limit(self):
        self.chat.side_effect = [("99", {"_finish": "stop"}), ("1", {"_finish": "stop"})]
        with patch.object(connections, "settings", return_value=connections.options({"budget": 256})):
            row = self.decide(self.menu)
        self.assertEqual(row["text"], "造 1 1")
        self.assertIsNone(row["reasoning_tokens"])
        self.assertEqual([r.args[4] for r in self.chat.call_args_list], [256, 256])
        self.assertIn("格式无效", self.chat.call_args.kwargs["messages"][-1]["content"])

    def test_truncated_order_keeps_configured_budget_even_after_resume(self):
        self.cfg["models"]["A"] = "flyingrtx|workbuddy_4080:hy4.1-flash"
        prompt = cabinet.request(self.s, "A", target=150000)
        answer = ("", {"_finish": "tool_calls", "_tool_calls": [submit("待")]})
        self.chat.side_effect = [("", {"_finish": "length"}), answer, answer]
        self.assertEqual(self.decide(prompt)["text"], "待")
        self.ai.resume_truncated = {("command", "A")}
        self.assertEqual(self.decide(prompt)["text"], "待")
        first, retry, resumed = self.chat.call_args_list
        self.assertEqual([item.args[4] for item in (first, retry, resumed)], [4096, 4096, 4096])
        self.assertEqual(retry.kwargs["messages"], resumed.kwargs["messages"])
        costs = [call.args[0]["A"] for call in self.ai.preflight.call_args_list]
        self.assertGreater(costs[1], costs[0])
        self.assertEqual(costs[1], costs[2])

    def test_filtered_text_never_executes_or_retries(self):
        self.chat.return_value = ("待", {"_finish": "content_filter"})
        with self.assertRaisesRegex(ValueError, "content_filter"):
            self.decide("修复军令")
        self.chat.assert_called_once()

    def test_resume_pending_confirmation_only_and_reject_unaddressed_offer(self):
        self.cfg["models"]["B"] = "flyingrtx|workbuddy_4080:glm-5.3-flash"
        b = self.s["nations"]["B"]
        home = str(b["home"])
        self.s["nations"]["A"]["known"][home] = b["known"][home].copy()
        record_contacts(self.s, "A", self.s["nations"]["A"])
        self.ai.resume_truncated = {("confirm", "B")}
        self.chat.side_effect = [("收 B1", {"_finish": "stop"}), ("收 A1", {"_finish": "stop"})]
        saved = {"command": {"A": {"text": "商 B 矿8 晶3"}, "B": {"text": "待"}}}

        def phase(stage):
            self.ai.phase = brain.PHASES.get(stage, "talk")

        day, trace = brain.turn(self.s, self.cfg, self.ai, phase, saved=saved)
        self.assertEqual(day["turn"], 1)
        self.assertEqual(trace["B"]["confirm"]["text"], "收 A1")
        self.assertEqual([r.args[0] for r in self.ai.log.call_args_list], ["B", "B"])
        retry, fixed = self.chat.call_args_list
        self.assertEqual([retry.args[4], fixed.args[4]], [4096, 4096])
        self.assertIn("三日商约", retry.kwargs["messages"][1]["content"])
        self.assertIn("上次回复被截断", retry.kwargs["messages"][-1]["content"])
        self.assertNotIn("工具", fixed.kwargs["messages"][-1]["content"])
        self.assertFalse(brain.confirmed_offers("待\n收 A1", ["A1"]))
        self.assertFalse(brain.confirmed_offers("收 A1\n收 B1", ["A1"]))
        self.assertEqual(brain.confirmed_offers("收 A1\n收 A1", ["A1"]), "收 A1")

    def test_only_unambiguous_owned_blueprint_and_identical_daily_research(self):
        tech = self.s["nations"]["A"]["tech"]
        tech["长弓舰"] = [3, 1, 2, 4, 2]
        self.assertEqual(brain.normalize("造 1 2长弓舰", self.s, "A"), "造 1 2 长弓舰")
        self.assertEqual(brain.normalize("造 1 2未知舰", self.s, "A"), "造 1 2未知舰")
        tech["2长弓舰"] = tech["长弓舰"]
        self.assertEqual(brain.normalize("造 1 12长弓舰", self.s, "A"), "造 1 12长弓舰")
        trace = {}
        rows = ["科 导弹", "研 导弹", "科 护盾", "明日 科 导弹", "探 3"]
        packet = {"text": "\n".join(cabinet.canonical(row, "A") for row in rows)}
        clean = brain.unique_commands(self.s, "A", packet, trace)
        self.assertEqual(clean["text"].splitlines(), [rows[0], *rows[2:]])
        self.assertEqual(trace["duplicates"], ["科 导弹"])

    def test_new_commercial_pact_warns_of_own_known_invasion_only(self):
        b = self.s["nations"]["B"]
        dest = str(b["home"])
        known = self.s["nations"]["A"]["known"]
        known[dest] = b["known"][dest].copy()
        offers = {"B1": ("B", "A", "商矿8", "商晶3")}
        def review():
            return cabinet.review(self.s, "A", [f"进 1 {dest} 2 集火"], offers, [])

        self.assertIn(f"互不侵犯条约将阻止已下令进军{dest}星", review())
        offers["A1"] = ("A", "B", "商矿8", "商晶3")
        self.assertIn("同一对国家只能签一份", review())
        self.s["pacts"]["AB"] = "通"
        self.assertNotIn("将阻止", review())
        self.s["pacts"].clear()
        known[dest]["turn"] -= 1
        self.assertNotIn("将阻止", review())

    def test_resource_exchange_requires_both_explicit_directions(self):
        self.assertEqual(cabinet.canonical("换 C 我付晶24 索取能36", "D"), "换 C 晶24 能36")
        for line in ("换 C 索取晶24 我付能36", "换 C 我付晶 索取能36", "信 C 我付晶24 索取能36"):
            self.assertEqual(cabinet.canonical(line, "D"), line)

    def test_query_rounds_include_usage_when_the_last_call_fails(self):
        self.ai.phase = "action"
        self.ai.compact_campaign = False
        query = {"id": "q", "function": {"name": "inspect_star", "arguments": '{"star_id":1}'}}
        first = {"_tool_calls": [query], "_finish": "tool_calls",
                 "prompt_tokens": 100, "completion_tokens": 20, "reasoning_tokens": 10}
        end = {"_finish": "length", "prompt_tokens": 200, "completion_tokens": 80,
               "completion_tokens_details": {"reasoning_tokens": 78}}
        self.chat.side_effect = [
            ("", first), connections.EmptyReply({"finish_reason": "length"}, end, 80),
            ("", first), ("待", dict(end, _finish="stop")),
        ]
        self.decide(agent.build_request(self.s, "A", "action"))
        for call in self.ai.log.call_args_list:
            data = call.args[2]
            self.assertEqual((data["input"], data["output"], data["reasoning_tokens"]), (300, 100, 88))
        self.assertEqual(self.ai.log.call_count, 2)

    def test_cut_local_order_is_not_a_valid_prefix(self):
        self.ai.worker = Mock()
        self.ai.worker.poll.return_value = None
        with patch.object(self.ai, "local_batch", return_value=[{"cut": True, "complete": "造 1 1"}]):
            with self.assertRaisesRegex(ValueError, "本日未结算"):
                self.ai.batch({"A": "本日"}, {"A": "local"}, 72, {})
        self.assertTrue(self.ai.log.call_args.args[3])
