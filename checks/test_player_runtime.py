"""Transport, capabilities, accounting and bounded recovery independent of any game."""

import json
import time
import unittest
from unittest.mock import Mock

from aiarena.agents import Agent, Limits, Rejected, Tool, request_budget
from aiarena.models.connections import EmptyReply


def reply(obj, **usage):
    return (json.dumps(obj, ensure_ascii=False), usage)


class Runtime(unittest.TestCase):
    def setUp(self):
        self.agent = Agent({"seat": "p1"}, {"last": "ready"})
        fields = {
            "type": "object",
            "properties": {"id": {"type": "integer", "minimum": 1, "maximum": 5}},
            "required": ["id"],
        }
        self.inspect = Mock(side_effect=lambda v: {"height": v["id"]})
        self.submit = Mock(side_effect=lambda v: v["id"])
        self.tools = [
            Tool("preview", "preview", fields, self.inspect),
            Tool("drop", "drop", fields, self.submit, terminal=True),
        ]
        self.finish = {"tool": "drop", "id": 2}

    def test_different_game_single_request_and_no_stale_capabilities(self):
        send = Mock(return_value=reply(self.finish))
        self.assertEqual(
            self.agent.act({"piece": "T"}, self.tools, send, limits=Limits(1)), 2
        )
        self.assertEqual(send.call_count, 1)
        self.inspect.assert_not_called()
        self.submit.assert_called_once_with({"id": 2})
        send.return_value = reply({"tool": "drop", "id": 3})
        vote = Tool(
            "vote", "vote", self.tools[0].parameters, self.submit, terminal=True
        )
        with self.assertRaises(Rejected):
            self.agent.act({"phase": "vote"}, [vote], send, limits=Limits(1))
        self.assertNotIn("piece", str(send.call_args))
        self.assertNotIn("drop", str(send.call_args))
        self.assertEqual(self.submit.call_count, 1)

    def test_batch_then_submit_metered_no_raw_replay(self):
        queries = [{"tool": "preview", "id": i} for i in (1, 3)]
        trace = []
        send = Mock(
            side_effect=[
                reply(
                    {"calls": queries},
                    prompt_tokens=20,
                    completion_tokens=5,
                    _thought="secret",
                ),
                reply(self.finish, prompt_tokens=50, completion_tokens=9),
            ]
        )
        value = self.agent.act(
            {},
            self.tools,
            send,
            limits=Limits(2),
            trace=trace,
            refresh=lambda: ["update"],
        )
        self.assertEqual(value, 2)
        self.assertEqual(self.inspect.call_count, 2)
        rules = send.call_args.kwargs["messages"][0]["content"]
        self.assertIn("calls", rules)
        self.assertNotIn("参数名", rules)
        self.assertNotIn('"工具名"', rules)
        self.assertEqual([r["input"] for r in trace], [20, 50])
        self.assertNotIn("secret", str(send.call_args) + str(trace))
        self.assertNotIn("height", str(trace))
        last = json.loads(send.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(last["新消息"], ["update"])
        self.assertEqual(last["本轮仅可提交"], ["drop"])
        self.assertEqual([r["结果"]["height"] for r in last["工具结果"]], [1, 3])

    def test_native_calls_and_last_round_capabilities(self):
        def native(name):
            return (
                "",
                {
                    "_tool_calls": [
                        {"function": {"name": name, "arguments": '{"id":3}'}}
                    ]
                },
            )

        send = Mock(side_effect=[native("preview"), native("drop")])
        self.assertEqual(
            self.agent.act(
                {}, self.tools, send, native=True, limits=Limits(query_batches=1)
            ),
            3,
        )
        last = send.call_args.kwargs
        self.assertEqual([t["function"]["name"] for t in last["tools"]], ["drop"])
        self.assertEqual(last["tool_choice"], "required")

    def test_one_delivered_batch_preserves_correction_budget(self):
        query = {"tool": "preview", "id": 2}
        send = Mock(
            side_effect=[
                reply(dict(query, id=0)),
                reply({"calls": [query, dict(query, id=1), query]}),
                reply(query),
                reply(self.finish),
            ]
        )
        trace = []
        self.assertEqual(
            self.agent.act(
                {}, self.tools, send, trace=trace, limits=Limits(query_batches=1)
            ),
            2,
        )
        self.assertEqual(self.inspect.call_count, 2)
        self.assertEqual(trace[1]["deduplicated"], 1)
        self.assertEqual(trace[2]["issue"], "contract")
        third = send.call_args_list[2].kwargs["messages"]
        self.assertEqual(
            json.loads(third[-2]["content"])["calls"], [query, dict(query, id=1)]
        )
        delivered = json.loads(third[-1]["content"])
        self.assertEqual([v["结果"]["height"] for v in delivered["工具结果"]], [2, 1])
        self.assertEqual(delivered["本轮仅可提交"], ["drop"])
        self.assertEqual(delivered["剩余请求含本轮"], 2)
        for invalid in [0, -1, True, 1.5]:
            with self.assertRaises(ValueError):
                Limits(query_batches=invalid)

    def test_partial_batch_can_be_narrowed_within_round_cap(self):
        query = {"tool": "preview", "id": 2}
        self.inspect.side_effect = [{"large": "X" * 500}, {"height": 2}]
        send = Mock(side_effect=[reply(query), reply(query), reply(self.finish)])
        trace = []
        self.assertEqual(
            self.agent.act(
                {},
                self.tools,
                send,
                trace=trace,
                limits=Limits(query_batches=1, result_chars=100),
            ),
            2,
        )
        self.assertEqual(trace[0]["omitted"], 1)
        self.assertEqual(self.inspect.call_count, 2)
        self.assertNotIn("XXX", str(send.call_args))

    def test_malformed_or_mixed_requests_never_partially_execute(self):
        query = {"tool": "preview", "id": 2}
        bad = [
            reply({"calls": [query, self.finish]}),
            reply({"calls": [query, {"tool": "missing", "id": 2}]}),
            reply({"calls": [query] * 5}),
            reply({"calls": [self.finish, self.finish]}),
            reply(dict(self.finish, id=True)),
            reply(dict(self.finish, id=0)),
            reply(dict(self.finish, id="2")),
            reply(dict(self.finish, token="secret")),
            ('{"tool":"drop","id":2,"id":3}', {}),
            ('{"tool":"drop","id":2} {}', {}),
            (
                "",
                {
                    "_tool_calls": [
                        {"function": {"name": "drop", "arguments": '{"id":3}'}}
                    ]
                },
            ),
        ]
        for item in bad:
            with self.subTest(item=item):
                trace = []
                send = Mock(return_value=item)
                with self.assertRaises(Rejected):
                    self.agent.act({}, self.tools, send, trace=trace, limits=Limits(2))
                self.assertEqual(send.call_count, 2)
                self.assertNotIn("secret", str(send.call_args) + str(trace))
        self.inspect.assert_not_called()
        self.submit.assert_not_called()

    def test_invalid_query_can_recover_and_limits_are_local(self):
        send = Mock(side_effect=[reply({"tool": "unknown"}), reply(self.finish)])
        self.assertEqual(self.agent.act({}, self.tools, send), 2)
        self.assertNotIn("unknown", str(send.call_args))
        send.reset_mock()
        with self.assertRaises(TimeoutError):
            self.agent.act({}, self.tools, send, deadline=time.monotonic() - 1)
        send.assert_not_called()
        with self.assertRaises(ValueError):
            Limits(rounds=0)

    def test_repair_trace_keeps_only_the_protocol_failure_category(self):
        bad = [
            ('{"tool":"drop","id":1,"id":2}', "duplicate_key"),
            ('{"secret":42}', "missing_tool"),
            ('{"tool":"secret"}', "unavailable_tool"),
            ('{"tool":"drop","id":1,"secret":42}', "extra_field"),
            ('{"tool":"drop","id":"secret"}', "invalid_value"),
        ]
        for payload, code in bad:
            with self.subTest(code=code):
                send = Mock(side_effect=[(payload, {}), reply(self.finish)])
                trace = []
                self.assertEqual(self.agent.act({}, self.tools, send, trace=trace), 2)
                self.assertEqual(trace[0]["code"], code)
                self.assertEqual(trace[1]["trigger"], "retry")
                self.assertNotIn("secret", str(trace) + str(send.call_args))
                self.assertNotIn(payload, str(trace))

    def test_truncation_resume_is_submit_only_and_keeps_observations(self):
        for finish in ("length", "max_tokens"):
            usage = {"_finish": finish, "completion_tokens": 33}
            for truncated in (EmptyReply({"finish_reason": finish}, usage, 33),
                              reply({"tool": "drop", "id": 1}, **usage)):
                send = Mock(side_effect=[reply({"tool": "preview", "id": 3}), truncated, reply(self.finish)])
                trace = []
                self.assertEqual(self.agent.act({}, self.tools, send, recover_length=True, trace=trace), 2)
                self.assertEqual(trace[1]["output"], 33)
                messages = send.call_args.kwargs["messages"]
                self.assertIn("工具结果", messages[-2]["content"])
                self.assertEqual(json.loads(messages[-1]["content"])["本轮仅可提交"], ["drop"])
                send = Mock(side_effect=[truncated, reply({"tool": "preview", "id": 1})])
                with self.assertRaises(Rejected):
                    self.agent.act({}, self.tools, send, recover_length=True)
                self.assertEqual(send.call_count, 2)

    def test_reject_late_submit(self):
        deadline = time.monotonic() + 1
        with (
            unittest.mock.patch("aiarena.agents.runtime.time.monotonic", side_effect=[0, 0, deadline, deadline]),
            self.assertRaises(TimeoutError),
        ):
            self.agent.act({}, self.tools, Mock(return_value=reply(self.finish)), deadline=deadline)
        self.submit.assert_not_called()

    def test_transport_failure_and_truncation_never_retry(self):
        e = OSError("private error")
        e.usage = {"prompt_tokens": 23}
        trace = []
        send = Mock(side_effect=e)
        with self.assertRaises(OSError):
            self.agent.act({}, self.tools, send, trace=trace)
        self.assertEqual(trace[0]["input"], 23)
        self.assertNotIn("private error", str(trace))
        send.assert_called_once()
        with self.assertRaises(Rejected):
            self.agent.act(
                {}, self.tools, Mock(return_value=reply(self.finish, _finish="length"))
            )
        self.submit.assert_not_called()

    def test_budget_counts_chat_and_empty_replies_before_last_turn(self):
        trace = []
        send = Mock(
            side_effect=[
                reply(self.finish),
                EmptyReply({"finish_reason": "stop"}, {"prompt_tokens": 6}, 1024),
                reply({"tool": "preview", "id": 3}),
                reply(self.finish),
            ]
        )
        with request_budget(4):
            self.agent.act({}, self.tools, send, limits=Limits(1))
            result = self.agent.act({}, self.tools, send, trace=trace)
            with self.assertRaises(ValueError):
                self.agent.act({}, self.tools, send)
        self.assertEqual(result, 2)
        self.assertEqual(trace[0]["error"], "empty")
        self.assertEqual(trace[0]["input"], 6)
        events = [
            json.loads(c.kwargs["messages"][-1]["content"]) for c in send.call_args_list
        ]
        self.assertEqual([e["剩余请求含本轮"] for e in events], [1, 3, 2, 1])
        self.assertEqual(events[-1]["本轮仅可提交"], ["drop"])

    def test_oversized_query_never_discards_neighbor(self):
        send = Mock(
            side_effect=[
                reply({"calls": [{"tool": "preview", "id": n} for n in (1, 2)]}),
                reply(self.finish),
            ]
        )
        self.inspect.side_effect = [{"board": "x" * 4000}, {"height": 4}]
        observed = Mock()
        self.agent.act(
            {},
            self.tools,
            send,
            limits=Limits(2, result_chars=200),
            on_observation=observed,
        )
        observed.assert_called_once_with("preview", {"id": 2})
        results = json.loads(send.call_args.kwargs["messages"][-1]["content"])[
            "工具结果"
        ]
        self.assertIn("省略", results[0])
        self.assertEqual(results[1]["结果"], {"height": 4})

    def test_compact_contract_and_optional_single_enum_are_unambiguous(self):
        schema = {
            "type": "object",
            "required": ["message"],
            "properties": {
                "message": {"type": "string"},
                "face": {"type": "string", "enum": ["wink", "grit"]},
            },
        }
        speak = Tool("speak", "talk", schema, dict, terminal=True)
        for wrapper in ("args", "parameters", "arguments"):
            send = Mock(
                return_value=reply(
                    {"tool": "speak", wrapper: {"message": "在", "face": ["wink"]}}
                )
            )
            value = self.agent.act({}, [speak], send, limits=Limits(1))
            self.assertEqual(value, {"message": "在", "face": "wink"})
            text = send.call_args.kwargs["messages"][0]["content"]
            self.assertIn("单个字符串", text)
            self.assertNotIn('["wink","grit"]', text)
        for bad in (["other"], ["grit", "wink"], False):
            with self.assertRaises(Rejected):
                self.agent.act(
                    {},
                    [speak],
                    Mock(
                        return_value=reply(
                            {"tool": "speak", "message": "在", "face": bad}
                        )
                    ),
                    limits=Limits(1),
                )
        with self.assertRaises(Rejected):
            self.agent.act(
                {},
                self.tools,
                Mock(return_value=reply(dict(self.finish, id=[2]))),
                limits=Limits(1),
            )

    def test_duplicate_observations_are_local_and_omitted_ones_can_be_retrieved(self):
        query = {"tool": "preview", "id": 2}
        trace = []
        send = Mock(side_effect=[reply(query), reply(query), reply(self.finish)])
        self.agent.act({}, self.tools, send, trace=trace)
        self.assertEqual(self.inspect.call_count, 1)
        self.assertEqual(trace[1]["reused"], 1)
        last = json.loads(send.call_args.kwargs["messages"][-1]["content"])
        self.assertIn("同前", last["工具结果"][0])
        self.inspect.side_effect = [
            {"text": "z" * 90},
            {"text": "y" * 90},
            {"text": "z" * 90},
        ]
        send = Mock(
            side_effect=[
                reply({"calls": [query, dict(query, id=3)]}),
                reply(query),
                reply(self.finish),
            ]
        )
        self.agent.act({}, self.tools, send, limits=Limits(3, result_chars=215))
        final = json.loads(send.call_args.kwargs["messages"][-1]["content"])
        self.assertEqual(final["工具结果"][0]["结果"]["text"], "z" * 90)

    def test_repair_identifies_field_but_never_repeats_supplied_value(self):
        send = Mock(
            side_effect=[
                reply({"tool": "preview", "id": "hidden words"}),
                reply(self.finish),
            ]
        )
        trace = []
        self.agent.act({}, self.tools, send, trace=trace)
        self.assertEqual(trace[0]["issue"], "contract")
        self.assertIn("id", send.call_args.kwargs["messages"][-1]["content"])
        self.assertNotIn("hidden words", str(send.call_args) + str(trace))

    def test_archived_events_are_not_part_of_every_request(self):
        agent = Agent({}, {}, ((1, "older"), (2, "past"), (3, "new")))
        self.assertEqual(agent.recall(1, 2, 1), [(2, "past")])
        send = Mock(return_value=reply(self.finish))
        agent.act({}, self.tools, send)
        self.assertNotIn("older", str(send.call_args))
