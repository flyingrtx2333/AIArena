"""Enforce platform boundaries and verify each registered game in isolation."""

import ast
import os
import subprocess
import sys
import tempfile
import unittest
from importlib.util import resolve_name

from aiarena.contracts import RoomGame
from aiarena.paths import PUBLIC, ROOT
from aiarena.registry import DISABLED, REGISTRY


def imports(path):
    """Include relative imports, function-local imports and literal module loads."""
    package = ".".join(path.relative_to(ROOT).parent.parts)
    for node in ast.walk(ast.parse(path.read_text(), filename=str(path))):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name
        elif isinstance(node, ast.ImportFrom):
            module = resolve_name("." * node.level + (node.module or ""), package)
            for alias in node.names:
                yield node.lineno, f"{module}.{alias.name}"
        elif isinstance(node, ast.Call) and node.args:
            name = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
            arg = node.args[0]
            if (
                name in ("import_module", "__import__")
                and isinstance(arg, ast.Constant)
                and isinstance(arg.value, str)
            ):
                yield node.lineno, arg.value


class Boundaries(unittest.TestCase):
    def test_entry_points(self):
        self.assertEqual({p.name for p in ROOT.glob("*.py")}, {"server.py"})
        self.assertEqual({p.name for p in (ROOT / "games").glob("*.py")}, {"__init__.py"})

    def test_game_dependencies(self):
        violations = []
        for source in ("games", "aiarena"):
            for path in (ROOT / source).rglob("*.py"):
                rel = path.relative_to(ROOT)
                for line, module in imports(path):
                    if module.split(".")[0] != "games":
                        continue
                    if source != "games" or module.split(".")[:2] != list(rel.parts[:2]):
                        violations.append(f"{rel}:{line} imports {module}")
        self.assertEqual(violations, [])

    def test_room_service_does_not_branch_on_game_ids(self):
        for path in (ROOT / "aiarena/rooms").glob("*.py"):
            for node in ast.walk(ast.parse(path.read_text())):
                if isinstance(node, ast.Constant) and isinstance(node.value, str):
                    self.assertNotIn(node.value, REGISTRY, f"{path.name}:{node.lineno}")

    def test_shared_cast_does_not_depend_on_a_game(self):
        shared = PUBLIC / "shared"
        paths = [
            shared / name
            for name in (
                "animated-seats.js",
                "avatars.js",
                "owner-cast.js",
                "portraits.js",
                "seat-cues.js",
                "voice.js",
            )
        ]
        paths.extend(
            p for p in (shared / "actors").rglob("*") if p.suffix in {".js", ".css", ".json", ".html"}
        )
        for path in paths:
            with self.subTest(asset=path.relative_to(PUBLIC)):
                self.assertNotRegex(path.read_text(), r"(?:^|[/'\"`(])games/")


class Capabilities(unittest.TestCase):
    def test_browser_and_backend_agree(self):
        live = {key for key, spec in REGISTRY.items() if spec.card["status"] == "live"}

        self.assertEqual({p.parent.name for p in (PUBLIC / "games").glob("*/index.html")} - DISABLED, live)
        for key in live:
            with self.subTest(game=key):
                spec = REGISTRY[key]
                self.assertEqual(spec.card["route"], f"/games/{key}")
                scripts = "\n".join(p.read_text() for p in (PUBLIC / "games" / key).rglob("*.js"))
                self.assertIn(f"/api/games/{key}/", scripts)
                self.assertEqual("shared/voice.js" in scripts, bool(spec.voice))
                self.assertEqual("shared/room-table.js" in scripts, spec.rooms)
                if spec.rooms:
                    self.assertIsInstance(spec.module("room"), RoomGame)
                if spec.practice:
                    target = ("practice", "play") if spec.practice == "POST" else ("ai", "practice")
                    self.assertTrue(callable(getattr(spec.module(target[0]), target[1])))
                if spec.info == "demo":
                    self.assertTrue(callable(spec.module("ai").exhibition))
                elif spec.info:
                    self.assertTrue(callable(spec.module("runner").public_rules))

    def test_disable_each_live_game(self):
        # A new interpreter is essential. A previous test may have imported every runner.
        code = """
import sys
from contextlib import closing
from aiarena.application import Application
from aiarena.lobby import pages
from aiarena.registry import REGISTRY, PUBLIC_GAMES, ROOM_GAMES, VOICE_GAMES
from aiarena.rooms.state import GAMES

disabled = sys.argv[1]
assert disabled not in REGISTRY and disabled not in pages.GAMES
assert disabled not in VOICE_GAMES and disabled not in GAMES
assert set(GAMES) == set(ROOM_GAMES)
with closing(Application()) as app:
    app.start()
    assert set(app.sources) == set(sys.argv[2:]) == set(PUBLIC_GAMES)
    assert set(app.lobby_summary()[0]) == set(PUBLIC_GAMES)
    assert 'games.starorbit.ai.brain' not in sys.modules
    assert 'games.starorbit.tools.counterplay' not in sys.modules
    assert not pages.page_for("/games/" + disabled)
prefix = "games." + disabled
assert not any(m == prefix or m.startswith(prefix + ".") for m in sys.modules), prefix
"""
        for key, spec in REGISTRY.items():
            if spec.card["status"] != "live":
                continue
            others = [k for k, g in REGISTRY.items() if g.public and k != key]
            with self.subTest(game=key), tempfile.TemporaryDirectory() as folder:
                env = dict(
                    PATH=os.environ["PATH"],
                    PYTHONPATH=str(ROOT),
                    HOME=folder,
                    ORBIT_DB=":memory:",
                    ORBIT_DISABLED_GAMES=",".join(DISABLED | {key}),
                )
                subprocess.run(
                    [sys.executable, "-B", "-c", code, key, *others],
                    cwd=folder,
                    env=env,
                    timeout=20,
                    check=True,
                )
