import ast
import subprocess
import sys
import unittest
from dataclasses import FrozenInstanceError
from pathlib import Path
from unittest.mock import patch

from checks.test_architecture import imports
from games.tank import ai, engine, prompts, ricochet
from games.tank.bots import choose_local_action, solver
from games.tank.bots.weights import WEIGHTS


class Boundaries(unittest.TestCase):
    def test_prompt_dependencies(self):
        allowed = ("games.tank.physics", "games.tank.radar", "games.tank.engine",
                   "aiarena.cast.expressions", "aiarena.models.model_names")
        for line, name in imports(Path(prompts.__file__)):
            if name.split(".")[0] not in sys.stdlib_module_names:
                self.assertTrue(any(name == root or name.startswith(root + ".") for root in allowed),
                                (line, name))
        for file in ("ai", "radar", "turn_tool", "ricochet"):
            for line, name in imports(Path(ai.__file__).with_name(file + ".py")):
                self.assertFalse(name.startswith(tuple(
                    "games.tank." + mod for mod in ("tactics", "exchange", "escape",
                                                   "bots.solver", "bots.exchange", "bots.escape")
                )), (file, line, name))
        tree = ast.parse(Path(ai.__file__).read_text())
        for fn in ast.walk(tree):
            if isinstance(fn, ast.FunctionDef):
                self.assertLessEqual(fn.end_lineno - fn.lineno + 1, 60, fn.name)

    def test_no_solver_loaded_in_remote_process_even_during_review(self):
        subprocess.run([sys.executable, "-c", """
import sys
from unittest.mock import patch
from games.tank import ai, engine
from tests.tank.test_frames import rebound
from tests.tank.test_protocol import reply
with (patch.object(ai.connections, "chat", side_effect=[
        reply(45), reply(60, False), ('{"action":"hold"}', {})]) as chat,
      patch.object(ai.connections, "token_for", return_value="")):
    assert ai._decide_seat(rebound(), "A", "demo|test")["action"]["move"] == 60
    assert ai._decide_seat(engine.new_state(1), "A", "demo|test")["action"]["action"] == "hold"
    assert chat.call_count == 3
assert not [m for m in sys.modules if m.startswith(("games.tank.bots", "games.tank.tactics",
                "games.tank.escape", "games.tank.exchange"))]
"""], check=True)

    def test_local_search_shared_between_seats_and_weights_frozen(self):
        with self.assertRaises(FrozenInstanceError):
            WEIGHTS.race = 0
        with patch.object(solver, "turn_options", wraps=solver.turn_options) as prepare:
            ai.decide_turn(ricochet.create(1, list("AB"), 80), {"models": {"A": "local", "B": "local"}})
        prepare.assert_called_once()


class ClassicRoutes(unittest.TestCase):
    def setUp(self):
        self.state = engine.new_state(1, list("AB"))
        self.grid = self.state["grid"] = [[engine.EMPTY] * engine.SIZE for _ in range(engine.SIZE)]
        self.state["tanks"]["A"].update(x=5, y=5)
        self.state["tanks"]["B"].update(x=10, y=10)
        self.state["powerups"] = [{"kind": "shield", "x": 7, "y": 5}]

    def order(self):
        return choose_local_action(self.state, "A")[0]["action"]

    def test_escape_concave_steel_and_water_via_bush(self):
        for x in range(4, 7):
            self.grid[4][x] = engine.STEEL
            self.grid[6][x] = engine.WATER
        self.grid[5][6] = engine.BRICK
        self.grid[5][4] = engine.BUSH
        self.assertEqual(self.order(), "move_w")
        visited = set()
        for _ in range(15):
            tank = self.state["tanks"]["A"]
            point = tank["x"], tank["y"]
            self.assertNotIn(point, visited)
            visited.add(point)
            if point == (7, 5):
                break
            self.state, _ = engine.step_turn(self.state, {"A": self.order(), "B": "hold"})
        self.assertIn((7, 5), visited)

    def test_detour_around_incoming_fire_or_occupied_tile(self):
        self.state["shells"] = [{"x": 6, "y": 1, "dir": "S"}]
        self.assertEqual(self.order(), "move_s")
        self.state["shells"] = []
        self.state["tanks"]["B"].update(x=6, y=5)
        self.state["tanks"]["A"]["cd"] = 1
        self.assertEqual(self.order(), "move_n")

    def test_break_brick_only_when_route_blocked_and_loaded(self):
        for dx, dy in engine.DIRS.values():
            self.grid[5 + dy][5 + dx] = engine.STEEL
        self.grid[5][6] = engine.BRICK
        self.assertEqual(self.order(), "fire_e")
        self.state["tanks"]["A"]["cd"] = 1
        self.assertEqual(self.order(), "hold")
