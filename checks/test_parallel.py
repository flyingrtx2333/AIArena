"""Exercise separate seats, completion ordering, limits and failure accounting."""

import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import provider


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
