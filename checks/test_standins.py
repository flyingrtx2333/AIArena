"""A casting choice changes the performer, never the provider or billing identity."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.lobby.leaderboard import leaderboard
from aiarena.models import catalog, characters, connections, model_names, usage_audit
from aiarena.rooms import service as rooms
from checks.test_mafia_dark import seats
from checks.test_mafia_protocol import LUNA, reply
from games.mafia import ai, engine, forum, runner
from games.tank import runner as tank

CLAUDE = "claude@" + LUNA


class Standins(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for ctx in (patch.object(connections, "FILE", self.root / "profiles"),
                    patch.dict(connections.profiles, clear=True), patch.dict(catalog.MODELS, clear=True)):
            ctx.start()
            self.addCleanup(ctx.stop)
        connections.save("openai", "test-token", ["gpt-6-luna"])
        catalog.set_standin("claude", LUNA, "")
        catalog.refresh(())

    def test_routes_are_independent_and_only_enabled_choices_are_listed(self):
        catalog.set_standin("gemini", LUNA, "")
        catalog.refresh(connections.labels())
        self.assertEqual(list(catalog.MODELS), [LUNA, CLAUDE, "gemini@" + LUNA])
        self.assertEqual(list(connections.labels()), [LUNA])
        self.assertNotIn("test-token", catalog._path().read_text())
        for actor, key, before in [
            ("claude", "", ""), ("unknown", LUNA, ""), ("openai", LUNA, ""),
            ("gemini", CLAUDE, LUNA), ("gemini", "local", LUNA), ("gemini", [], LUNA),
        ]:
            with self.assertRaises(ValueError):
                catalog.set_standin(actor, key, before)
        connections.set_enabled("openai", "gpt-6-luna", False)
        catalog.refresh([LUNA])
        self.assertFalse(catalog.MODELS)
        with self.assertRaises(ValueError):
            catalog.set_standin("kimi", LUNA, "")
        catalog.set_standin("claude", "", LUNA)
        connections.set_enabled("openai", "gpt-6-luna", True)
        catalog.refresh(())
        self.assertEqual(list(catalog.MODELS), [LUNA, "gemini@" + LUNA])
        self.assertEqual(model_names.character(CLAUDE), "claude")
        self.assertEqual(model_names.route_key("openrouter|org/a@v2"), "openrouter|org/a@v2")

    def test_public_and_internal_bindings_are_independent(self):
        from aiarena.billing import pricing

        owner = {"game": "mafia", "phase": "lobby"}
        first = catalog.set_public_actor("xiaoyu", LUNA, False, None)
        key = "xiaoyu@" + LUNA
        self.assertEqual(pricing.cast_routes(), {})
        self.assertIn(key, rooms._models(owner))
        self.assertIn(CLAUDE, rooms._models(owner))
        with self.assertRaisesRegex(ValueError, "别处"):
            catalog.set_public_actor("xiaoyu", LUNA, True, None)
        for bad in [("claude", LUNA, True), ("xiaoyu", CLAUDE, True), ("xiaoyu", LUNA, "yes")]:
            with self.assertRaises(ValueError):
                catalog.set_public_actor(*bad, first)
        with self.assertRaises(ValueError):
            catalog.set_standin("xiaoyu", LUNA, "")
        current = catalog.set_public_actor("xiaoyu", LUNA, True, first)
        catalog._read_public.cache_clear()
        self.assertEqual(pricing.cast_routes(), {key: "xiaoyu"})
        self.assertEqual(catalog.standins(), {"claude": LUNA})
        self.assertNotIn("test-token", catalog._public_path().read_text())
        connections.set_enabled("openai", "gpt-6-luna", False)
        catalog.refresh([LUNA])
        self.assertFalse(pricing.cast_routes())
        self.assertNotIn(key, rooms._models(owner))
        catalog.set_public_actor("xiaoyu", "", False, current)
        self.assertFalse(catalog.public_cast())

    def test_mafia_prompt_transport_and_billing(self):
        # table() has already pinned a local cast before the test assigns models.
        state = engine.standard(17, engine.default_seats(8))
        me, other = seats(state, "villager")[:2]
        wolf, ally = seats(state, "wolf")[:2]
        state.update(phase="day_vote", pk=[wolf, ally])
        models = {me: CLAUDE, other: LUNA}
        forum.enable(state, models)
        self.assertEqual(state["_cast"]["names"][me], "Claude")
        self.assertEqual(state["_cast"]["names"][other], "GPT")
        self.assertEqual(characters.profile(state["_cast"]["actors"][me])["personality"], characters.DEFAULTS["claude"])
        answer = reply("vote", {"target": wolf, "thought": "他改过票"}, prompt_tokens=120, completion_tokens=15)
        with patch.object(connections, "call", return_value=answer) as send:
            move, row = ai._call_model(state, me, CLAUDE, "day_vote", models)
        self.assertEqual(move["target"], wolf)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0], "openai")
        self.assertEqual(send.call_args.args[2]["model"], "gpt-6-luna")
        self.assertNotIn(CLAUDE, str(send.call_args.args[2]))
        with patch.object(runner, "database_path", return_value=self.root / "mafia.db"):
            game = runner.MafiaManager()
        self.addCleanup(game.db.close)
        mid = game.create(42, {s: models.get(s, LUNA) for s in state["seats"]})
        game._record_calls(mid, 1, [row])
        self.assertEqual(game.match_info(mid)["config"]["models"][me], CLAUDE)
        self.assertEqual(game.db.execute("SELECT model FROM calls WHERE match_id=?", (mid,)).fetchall(), [(LUNA,)])

    def test_guest_receives_actor_without_private_route(self):
        api = rooms.Rooms(":memory:")
        self.addCleanup(api.db.close)
        room = api._create({"game": "mafia", "size": 6, "name": "北风"}, "owner", None)
        room["models"].update(B=CLAUDE, C=LUNA)
        with patch.dict(rooms.MODELS, {LUNA: "GPT-6 Luna", CLAUDE: "GPT-6 Luna"}, clear=True):
            owner_view = rooms._view(room, "A")
            self.assertEqual(owner_view["seats"]["C"]["model"], "gpt-6-luna")
            self.assertIn(LUNA, owner_view["options"])
            self.assertEqual(owner_view["models"]["B"], CLAUDE)
            guest = rooms._view(room, "D")
        self.assertNotIn(LUNA, str(guest))
        self.assertNotIn("gpt-6-luna", str(guest))
        self.assertNotIn("openai|", str(guest))
        self.assertEqual(guest["seats"]["B"]["model"], "claude")
        self.assertEqual(guest["seats"]["C"]["model"], "openai")
        self.assertEqual(guest["seats"]["B"]["avatar"], "claude")
        self.assertEqual(guest["seats"]["B"]["name"], "Claude")
        self.assertEqual(guest["seats"]["C"]["name"], "GPT")
        usage_audit.record_extra(api.db, api.lock, "mafia", CLAUDE, {}, 1, False)
        self.assertEqual(api.db.execute("SELECT model FROM usage_extra").fetchone(), (LUNA,))

    def test_paused_turn_and_rankings(self):
        with patch.object(tank, "database_path", return_value=self.root / "tank.db"):
            game = tank.TankManager()
        self.addCleanup(game.db.close)
        lineup = {"A": LUNA, "B": CLAUDE}
        mid = game.create(28, lineup)
        game._record_call(mid, 1, "B", dict(model=CLAUDE, thought="", response='{"move":"stay"}', failed="", seconds=1))
        call = game.calls(mid)[0]
        self.assertEqual((call["model"], call["cast_model"]), (LUNA, CLAUDE))
        self.assertEqual(game._resume_calls(mid, 1, lineup)[0]["B"]["model"], CLAUDE)
        self.assertFalse(game._resume_calls(mid, 1, {"B": LUNA})[0])
        match = dict(config={"models": lineup, "decision_mode": "program"}, winner="B")
        rows = leaderboard({"tank": [match]}, catalog.MODELS, {"tank": {LUNA: 135}})
        self.assertEqual([(r["model_key"], r["matches"], r["wins"], r["tokens"]) for r in rows],
                         [(LUNA, 2, 1, 135)])
