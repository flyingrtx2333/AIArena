"""Regression checks for isolated imports, game factories and shared listeners."""

import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.application import Application
from aiarena.contracts import Counterplay, GameRuntime, Timeline
from aiarena.registry import REGISTRY
from aiarena.models import catalog
from aiarena.paths import ROOT, database_path
from aiarena.lobby import pages
from games.starorbit.ai.grammar import Grammar, spec
from games.starorbit.simulation.world import start
from games.starorbit.tools import skirmish


class Runtime(unittest.TestCase):
    def test_imports_do_not_start_games(self):
        with tempfile.TemporaryDirectory() as folder:
            env = dict(PATH=os.environ["PATH"], PYTHONPATH=str(ROOT), HOME=folder, ORBIT_DB=":memory:")
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-c",
                    """
import sqlite3, sys, threading
from pathlib import Path
from unittest.mock import patch

with patch.object(sqlite3, "connect", side_effect=AssertionError("opened a database")), \
     patch.object(threading.Thread, "start", side_effect=AssertionError("started a thread")):
    import aiarena.matches.arcade, games.mafia.runner, aiarena.rooms.service
    assert not any(name.startswith("games.starorbit") for name in sys.modules)
    import server, games.starorbit.ai.worker
    assert not list(Path.cwd().glob("*.db*"))
""",
                ],
                cwd=folder,
                env=env,
                timeout=15,
                check=True,
            )

    def test_database_overrides(self):
        with patch.dict(os.environ, {"ORBIT_DB": ":memory:", "ORBIT_TANK_DB": "other.db"}, clear=True):
            self.assertEqual(database_path("tank"), Path("other.db"))
            self.assertEqual(database_path("mafia"), Path(":memory:"))
        with patch.dict(os.environ, {"ORBIT_DB": "test/old.sqlite3"}, clear=True):
            self.assertEqual(database_path("starorbit"), Path("test/old.sqlite3"))
            self.assertEqual(database_path("tetris"), Path("test/tetris.db"))
            self.assertEqual(database_path("usage", "usage.sqlite3"), Path("test/usage.sqlite3"))

    def wait_for_step(self, source):
        deadline = time.monotonic() + 15
        while source.status["running"] and time.monotonic() < deadline:
            time.sleep(0.02)
        self.assertFalse(source.status["running"] or source.status["busy"], source.status)
        self.assertFalse(source.status["error"], source.status)

    def test_all_public_games_step_and_close(self):
        # No external providers or MLX needed. Use the offline StarOrbit exhibition.
        with (
            patch.dict(os.environ, {"ORBIT_DB": ":memory:", "PATH": os.environ["PATH"]}, clear=True),
            patch.dict(catalog.MODELS, {}, clear=True),
            # The Wilds runner chooses from loaded provider profiles even with an empty catalog.
            # Keep this cross-game smoke test offline, including when real credentials are present.
            patch("aiarena.models.connections.labels", return_value={}),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.chat", return_value=('{"act":"wait"}', {})),
            patch("aiarena.models.connections.call", side_effect=AssertionError("unexpected model request")),
        ):
            app = Application()
            self.addCleanup(app.close)
            self.assertEqual(set(app.sources), set(pages.PUBLIC_GAMES))
            for source in [app.private_rooms, *app.sources.values()]:
                self.assertEqual(source.db.execute("PRAGMA database_list").fetchone()[2], "")
            for key, manager in app.sources.items():
                with self.subTest(game=key):
                    self.assertIsInstance(manager, GameRuntime)
                    self.assertTrue(app.active_cast(key))
                    if REGISTRY[key].timeline:
                        self.assertIsInstance(manager, Timeline)
                    if REGISTRY[key].counterplay:
                        self.assertIsInstance(manager, Counterplay)
                    if key in ("moto", "hideseek", "island"):
                        # Their opening exhibition is a finished replay. Step a fresh local match.
                        demo = manager.match_info(manager.active_id())
                        self.assertTrue(demo["config"]["demo"] and demo["result"])
                        manager.create(4041, demo["config"]["models"])
            # Council has no offline player. Assign the same isolated model
            # fixture used by the room and browser tests before stepping it.
            from checks.mafia_fixtures import reply
            self.enterContext(patch("games.mafia.ai._call_model", reply))
            self.enterContext(patch("games.mafia.runner.MODELS", {"openai|fixture": "fixture"}))
            app.sources["mafia"].create(4041, dict.fromkeys("ABCDEF", "openai|fixture"))
            orbit = app.sources["starorbit"]
            orbit.archive.select(skirmish.create(orbit.archive, 120))
            app.start()
            threads = [source._thread for source in app.sources.values()]
            app.start()
            self.assertEqual(threads, [source._thread for source in app.sources.values()])
            for source in app.sources.values():
                source.control({"action": "step", "id": source.status_payload()["id"]})
            # Deployment replaces Junqi frame 0. Only a move advances the turn.
            junqi = app.sources["junqi"]
            self.wait_for_step(junqi)
            mid = junqi.active_id()
            self.assertEqual(junqi.frame(mid, 0)["state"]["phase"], "play")
            junqi.control({"action": "step", "id": mid})
            for game, source in app.sources.items():
                with self.subTest(game=game):
                    self.wait_for_step(source)
                    data = app.guest_status(game, False)
                    self.assertFalse(data["running"] or data["busy"], source.status)
                    self.assertFalse(data["error"], source.status)
                    self.assertIn("state", source.frame(data["id"], 1))
            self.doCleanups()
            self.assertFalse(any(t.is_alive() for t in threads))

    def test_local_budget_ends_between_commands(self):
        class Tokens:
            eos_token_id = -1
            encode = staticmethod(lambda s, **kwargs: list(map(ord, str(s))))
            decode = staticmethod(lambda ids: "".join(map(chr, ids)))

        g = Grammar(Tokens(), spec(start(42), "A", "orders"), max_tokens=48)
        g.tokens = Tokens.encode("造 1 1\n" * 5)
        self.assertEqual(g.allowed(), {g.eos})
        g.tokens.extend(Tokens.encode("造 1 "))
        self.assertNotIn(g.eos, g.allowed())
        g.tokens.extend(Tokens.encode("1\n探 1"))
        self.assertIn(ord("0"), g.allowed())  # 1 and 10 are both legal targets

    def test_platform_runs_without_starorbit(self):
        code = """
import sys
from aiarena.application import Application
from aiarena.lobby import pages
from aiarena.models import usage_audit
app = Application()
try:
    app.start()
    assert set(app.sources) == set(pages.PUBLIC_GAMES) and "starorbit" not in pages.GAMES
    assert set(app.lobby_summary()[0]) == set(pages.PUBLIC_GAMES)
    assert not any(name.startswith("games.starorbit") for name in sys.modules)
    usage_audit.record_extra(app.usage.db, app.usage.lock, "test", "x", {}, .1, False)
    assert usage_audit.batch(app.usage.sources)["rows"][0][0] == "test"
finally:
    app.close()
"""
        with tempfile.TemporaryDirectory() as folder:
            env = dict(PATH=os.environ["PATH"], PYTHONPATH=str(ROOT), HOME=folder,
                       ORBIT_DB=":memory:", ORBIT_DISABLED_GAMES="starorbit")
            subprocess.run([sys.executable, "-B", "-c", code], cwd=folder, env=env, timeout=15, check=True)
