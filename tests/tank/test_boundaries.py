import ast
import subprocess
import sys
import unittest
from dataclasses import FrozenInstanceError
from pathlib import Path
from unittest.mock import patch

from checks.test_architecture import imports
from games.tank import ai, prompts, ricochet
from games.tank.bots import solver
from games.tank.bots.weights import WEIGHTS


class Boundaries(unittest.TestCase):
    def test_prompt_dependencies(self):
        allowed = ("games.tank.physics",
                   "aiarena.cast.expressions", "aiarena.models.model_names")
        for line, name in imports(Path(prompts.__file__)):
            if name.split(".")[0] not in sys.stdlib_module_names:
                self.assertTrue(any(name == root or name.startswith(root + ".") for root in allowed),
                                (line, name))
        for file in ("ai", "turn_tool", "ricochet"):
            for line, name in imports(Path(ai.__file__).with_name(file + ".py")):
                self.assertFalse(name.startswith("games.tank.bots."), (file, line, name))
        tree = ast.parse(Path(ai.__file__).read_text())
        for fn in ast.walk(tree):
            if isinstance(fn, ast.FunctionDef):
                self.assertLessEqual(fn.end_lineno - fn.lineno + 1, 60, fn.name)

    def test_no_solver_or_simulation_for_remote_seats(self):
        subprocess.run([sys.executable, "-c", """
import sys
from unittest.mock import patch
from games.tank import ai, ricochet, physics
from tests.tank.test_frames import rebound
from tests.tank.test_protocol import reply
state = rebound()
with (patch.object(ai.connections, "chat", return_value=reply(45)) as chat,
      patch.object(ricochet, "step", side_effect=AssertionError),
      patch.object(physics, "_arena", side_effect=AssertionError),
      patch.object(ai.connections, "token_for", return_value="")):
    assert ai.decide_turn(state, {"models": {"A": "demo|test", "B": "demo|test"}})["A"]["action"]["move"] == 45
    assert chat.call_count == 2
assert not [m for m in sys.modules if m.startswith("games.tank.bots")]
"""], check=True)

    def test_local_search_shared_between_seats_and_weights_frozen(self):
        with self.assertRaises(FrozenInstanceError):
            WEIGHTS.race = 0
        with patch.object(solver, "turn_options", wraps=solver.turn_options) as prepare:
            ai.decide_turn(ricochet.create(1, list("AB"), 80), {"models": {"A": "local", "B": "local"}})
        prepare.assert_called_once()
