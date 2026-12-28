"""Exercise separate seats, completion ordering, limits and failure accounting."""

import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.ai import inference as provider
from aiarena.models import connections


class Parallel(unittest.TestCase):
    def setUp(self):
        self.ai = provider.Inference()
        self.ai.log = Mock()
        self.ai.parallel = 2

    def test_mixed(self):
        started = threading.Barrier(3, timeout=4)
        first = threading.Event()

        def respond(key, prompt, limit):
            if prompt in "AC":
                started.wait()
            if prompt == "A":
                self.assertTrue(first.wait(4))
            if prompt == "D":
                first.set()
            return {"text": key + prompt}

        def local(*args):
            started.wait()
            return [{"text": "localB"}]

        self.ai.worker = Mock()
        self.ai.worker.poll.return_value = None
        models = {"A": "flyingrtx|x", "B": "local", "C": "openai|y", "D": "flyingrtx|x"}
        with (
            patch.object(provider, "remote", side_effect=respond),
            patch.object(self.ai, "local_batch", side_effect=local),
        ):
            results = self.ai.batch({c: c for c in models}, models, 72, {})
        self.assertEqual(list(results), list(models))
        for c, model in models.items():
            self.assertEqual(results[c]["text"], model + c)
        self.assertEqual(self.ai.log.call_count, 4)

    def test_failure_drains_and_stops(self):
        started = threading.Barrier(2, timeout=4)
        released = threading.Event()
        self.ai.log.side_effect = lambda c, *args: released.set() if c == "A" else None

        def respond(key, prompt, limit):
            self.assertIn(prompt, "AB")
            started.wait()
            if prompt == "A":
                raise ValueError("test")
            self.assertTrue(released.wait(4))
            return {"input": 2, "output": 3}

        with (
            patch.object(provider, "remote", side_effect=respond),
            self.assertRaises(ValueError),
        ):
            self.ai.batch({c: c for c in "ABC"}, {c: "API" for c in "ABC"}, 64, {})
        self.assertEqual({c.args[0] for c in self.ai.log.call_args_list}, {"A", "B"})

    def test_sequential_limit(self):
        self.ai.parallel = 1
        with patch.object(provider, "remote", return_value={"text": "ok"}) as mock:
            self.ai.batch({c: c for c in "ABC"}, {c: "API" for c in "ABC"}, 64, {})
        self.assertEqual([c.args[1] for c in mock.call_args_list], list("ABC"))

    @patch.object(connections, "DECISION_DELAYS", (0, 0))
    def test_retry_charges_and_reserves_only_outstanding_seats(self):
        self.ai.parallel = 1
        self.ai.phase = "command"
        self.ai.preflight = Mock()
        reply = {"text": "待", "input": 10, "output": 3}
        turns = [reply, TimeoutError(), dict(reply, text="无法决定"), reply, reply]
        with (
            patch.object(provider, "remote", side_effect=turns) as remote,
            patch.object(self.ai, "run_local") as local,
        ):
            result = self.ai.batch({c: c for c in "ABC"}, dict.fromkeys("ABC", "API"), 72, {})
        local.assert_not_called()
        self.assertEqual(list(result), list("ABC"))
        prompts = [r.args[1] for r in remote.call_args_list]
        self.assertEqual([p.splitlines()[0] for p in prompts], list("ABBBC"))
        self.assertEqual(prompts[1], prompts[2])  # Network retry.
        self.assertIn("格式无效", prompts[3])
        self.assertEqual([list(r.args[0]) for r in self.ai.preflight.call_args_list],
                         [list("ABC"), list("BC"), list("BC")])
        log = self.ai.log.call_args_list
        self.assertEqual([bool(r.args[3]) for r in log], [False, True, True, False, False])
        self.assertEqual(log[2].args[2]["input"], 10)
        self.assertEqual(log[3].args[2]["diagnostics"]["attempt"], 3)

    @patch.object(connections, "DECISION_DELAYS", (0, 0))
    def test_pause_or_budget_exhaustion_cancels_retry(self):
        self.ai.preflight = Mock(side_effect=[None, ValueError("预算保护")])
        with (
            patch.object(provider, "remote", side_effect=TimeoutError()) as remote,
            self.assertRaisesRegex(ValueError, "预算保护"),
        ):
            self.ai.batch({"A": "A"}, {"A": "API"}, 72, {})
        self.assertEqual(remote.call_count, 1)

    def test_auth_failure_is_terminal(self):
        err = connections.PlatformError("http", "HTTP 401", 401)
        with (
            patch.object(provider, "remote", side_effect=err) as remote,
            self.assertRaisesRegex(ValueError, "HTTP 401"),
        ):
            self.ai.batch({"A": "A"}, {"A": "API"}, 72, {})
        self.assertEqual(remote.call_count, 1)

    def test_supervisor_rejects_invalid_tools_without_advancing_and_resumes(self):
        script = """
import json, threading, time
from collections import Counter
from unittest.mock import patch
from aiarena.models import connections
from aiarena.models.catalog import MODELS
from games.starorbit.runner import create_manager
server = create_manager()
archive = server.archive

connections.DECISION_DELAYS = (0, 0)
key = "openai|mock"
MODELS[key] = "mock"
cfg = {"models": dict.fromkeys("ABC", key), "limit": 72, "style": "eco", "parallel": 3}
mid = archive.create(123, cfg)
archive.select(mid)
counts = Counter()
gate = threading.Barrier(3, timeout=3)
def respond(*args, messages, **kwargs):
    seat = json.loads(messages[1]["content"])["seat"]
    counts[seat] += 1
    if counts[seat] == 1:
        gate.wait()
    tool = "unknown_tool" if seat == "B" and counts[seat] <= 3 else "hold"
    return "", {"_tool_calls": [{"name": tool, "arguments": {}}],
                "prompt_tokens": 50, "completion_tokens": 10}
def step():
    with server.lock:
        server.control({"action":"step", "id":mid})
    for _ in range(500):
        with server.lock:
            if not server.status["running"] and not server.status["busy"]:
                return
        time.sleep(.01)
    raise AssertionError("supervisor stalled")
with patch("aiarena.models.connections.token_for", return_value="fake"), patch("aiarena.models.connections.chat", side_effect=respond), \\
     patch.object(server.ai, "run_local") as local, patch("games.starorbit.tools.skirmish.step") as demo:
    server.start()
    step()
    assert counts == {"A":1,"B":3,"C":1}, counts
    assert "3 次" in server.status["error"], server.status
    assert server.info(mid)["latest"] == 0
    assert server.info(mid)["usage"]["tokens"] == 300
    assert len([r for r in archive.calls(mid) if r["failed"]]) == 3
    step()
    assert counts == {"A":1,"B":4,"C":1}, counts
    assert server.info(mid)["latest"] == 1 and not server.status["error"]
    local.assert_not_called()
    demo.assert_not_called()
"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(
                [sys.executable, "-B", "-c", script], check=True, timeout=12,
                cwd=Path(__file__).resolve().parents[1],
                env={**os.environ, "ORBIT_DB": d+"/test.db", "ORBIT_PROFILES": d+"/empty",
                     "ORBIT_OWNER_FILE": d+"/owner", "ORBIT_EDGE_FILE": d+"/edge"},
            )
