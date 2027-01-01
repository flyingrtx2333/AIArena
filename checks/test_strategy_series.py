"""Real SQLite and isolated JS workers. Provider transport is strictly offline."""

import importlib.util
import json
import sys
import tempfile
import time
import unittest
from collections import Counter
from contextlib import closing
from itertools import permutations
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena import application
from aiarena.http import games as api
from aiarena.matches import strategy_series
from aiarena.models import connections, usage_audit
from aiarena.models.catalog import MODELS
from games.hideseek.runner import HideSeek
from games.island.runner import Island


HAS_JS = sys.platform == "darwin" and all(
    importlib.util.find_spec(m) for m in ("numpy", "quickjs")
)
MODELS_AB = {"A": "openai|offline-one", "B": "openai|offline-two"}
WAIT = """
function decide(g){
    if ((g.memory.n || 0) !== g.turn) throw Error("checkpoint mismatch");
    g.memory.n = g.turn + 1;
    g.memory.secret = "private-memory-" + g.seat;
    return {moves:["wait","wait"]};
}
"""


def reply(code):
    return {
        "choices": [{"finish_reason": "stop", "message": {"content": code}}],
        "usage": {"prompt_tokens": 15, "completion_tokens": 8, "cached_tokens": 4},
    }


class Series(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(strategy_series, "database_path", side_effect=lambda name: directory / name))
        self.enterContext(patch.dict(MODELS, {k: "Offline" for k in MODELS_AB.values()}))
        self.enterContext(patch.object(connections, "game_options", return_value={}))
        self.enterContext(patch.object(connections, "token_for", return_value="never-send-this-token"))
        self.transport = self.enterContext(patch.object(connections, "call", return_value=reply(WAIT)))
        self.chat = self.enterContext(patch.object(connections, "chat", wraps=connections.chat))

    def game(self, cls=HideSeek):
        game = self.enterContext(closing(cls()))
        game.start()
        return game

    def step(self, game, *, failed=False):
        game.control({"action": "step"})
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            with game.lock:
                if not game.status["running"] and not game.status["busy"]:
                    self.assertEqual(bool(game.status["error"]), failed, game.status["error"])
                    return
            time.sleep(.005)
        self.fail("step did not finish")

    def audit(self, game):
        page = usage_audit.batch({game.game: (game.db, game.lock)})
        return [dict(zip(page["fields"], row, strict=True)) for row in page["rows"]]

    def test_same_map_roles_for_every_pair(self):
        game = self.game()
        for seats in HideSeek.lineups:
            self.assertEqual(list(game.default_models(len(seats))), seats)
        self.assertEqual([g["map"] for g in HideSeek.schedule(list("AB"), 5)], [0, 0, 1, 1, 2])
        for seats in HideSeek.lineups[1:]:
            schedule = HideSeek.schedule(seats, 1)
            pairs = [tuple(g["seats"]) for g in schedule]
            self.assertCountEqual(pairs, permutations(seats, 2))
            for first, second in zip(schedule[::2], schedule[1::2]):
                self.assertEqual(first["seats"], second["seats"][::-1])
                self.assertEqual(first["map"], second["map"])
            for i in range(len(seats) - 1):
                appearances = [s for game in schedule if game["map"] == i for s in game["seats"]]
                self.assertCountEqual(appearances, seats * 2)

    def test_all_island_beaches_and_shared_placement(self):
        seats = list("ABCDEFGH")
        plan = Island.schedule(seats, 9)
        self.assertEqual([g["map"] for g in plan], [0] * 8 + [1])
        for seed in range(32):
            held = Island.holdouts(dict(seed=seed, rounds=16, round=2))
            terrains = [Island.engine.terrain(i) for i in (seed, seed+1, *held)]
            self.assertEqual(len(set(terrains[2:])), 2)
            self.assertTrue(set(terrains[:2]).isdisjoint(terrains[2:]))
        for seat in seats:
            self.assertCountEqual([g["seats"].index(seat) for g in plan[:8]], range(8))
        players = {s: dict(alive=i < 2, out=0 if i < 2 else 9 - i, score=9 - i)
                   for i, s in enumerate(seats)}
        players["A"]["score"] = players["B"]["score"]
        points = Island.points(dict(ranking=seats, players=players))
        self.assertEqual(list(points.values()), [8, 8, 6, 5, 4, 3, 2, 1])

    def test_demo_replay_and_lineup_validation(self):
        for cls in (HideSeek, Island):
            game = self.game(cls)
            match = game.match_info(game.active_id())
            self.assertTrue(match["result"] and match["config"]["demo"])
            last = game.frame(match["id"], match["latest"])["state"]
            self.assertEqual(last["standings"], cls.points(last["board"]))
            self.assertEqual(last["result"], match["result"])
            self.assertFalse(self.audit(game))
            for body in [{"rounds": 0}, {"evolve": 1}, {"rounds": 17}, {"models": {"A": "local"}}]:
                with self.assertRaises(ValueError):
                    game.control({"action": "new", **body})
            with self.assertRaises(ValueError):
                game.control({"action": "seat_model", "seat": "A", "model": "local"})
        self.chat.assert_not_called()

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_failure_resume_reuse_audit_and_private_trace(self):
        game = self.game()
        mid = game.create(5, MODELS_AB, 20, rounds=2, evolve=False)
        self.transport.side_effect = lambda _p, _token, body, *_: (
            reply("not a strategy") if body["model"] == "offline-two" else reply(WAIT)
        )
        self.step(game, failed=True)
        self.assertEqual(game.match_info(mid)["latest"], 0)
        self.assertEqual(self.chat.call_count, 2)
        game.close()
        game = self.game()
        self.transport.side_effect = None
        self.step(game)
        self.assertEqual(game.match_info(mid)["latest"], 1)
        game.close()
        game = self.game()
        # Finish one round and start the reverse fixture. No paid regeneration on reuse.
        for _ in range(21):
            self.step(game)
        self.assertEqual(self.chat.call_count, 3)
        self.assertTrue(all(c.kwargs["single_attempt"] for c in self.chat.call_args_list))
        self.assertCountEqual([c.args[2] for c in self.chat.call_args_list], ["offline-one", "offline-two", "offline-two"])
        states = [game.frame(mid, turn)["state"] for turn in (2, 20, 22)]
        self.assertFalse(any(s["faults"] for s in states))
        self.assertEqual(states[2]["board"]["seats"], ["B", "A"])
        self.assertEqual(states[1]["standings"], {"A": 3, "B": 0})
        for turn, count in ((2, 2), (20, 20), (22, 1)):
            rows = game.db.execute("SELECT seat,data FROM policy_memory WHERE match_id=? AND turn=?", (mid, turn))
            memory = {seat: json.loads(data) for seat, data in rows}
            self.assertEqual(memory, {s: dict(n=count, secret=f"private-memory-{s}") for s in "AB"})

        status = application.viewer_status(game.status_payload(), "spectator")
        calls = application.public_calls(game.db, game.game, mid, 0)
        application.public_program_calls(game.db, {mid: calls})
        self.assertEqual(len(calls), 3)
        public = json.dumps([states, calls, status])
        for text in ("offline-one", "offline-two", "private-memory", "function decide", "never-send-this-token"):
            self.assertNotIn(text, public)
        seq = next(c["seq"] for c in game.calls(mid) if c["seat"] == "A")
        req = SimpleNamespace(app=SimpleNamespace(sources={game.game: game}),
                              send=lambda data, status=200, **kw: (status, data))
        url = urlsplit(f"/?id={mid}&seq={seq}")
        for role in ("player", "spectator"):
            self.assertEqual(api.get(req, role, game.game, "traces", url), (403, {}))
        code, trace = api.get(req, "owner", game.game, "traces", url)
        self.assertEqual(code, 200)
        self.assertIn("function decide", str(trace["response"]))
        self.assertNotIn("never-send-this-token", str(trace))
        for deleted in (False, True):
            if deleted:
                game.control({"action": "delete", "target": mid})
                count = game.db.execute("SELECT count(*) FROM policy_memory WHERE match_id=?", (mid,)).fetchone()[0]
                self.assertEqual(count, 0)
            records = self.audit(game)
            self.assertEqual(Counter(r["seat"] for r in records), {"A": 1, "B": 2})
            self.assertEqual(sum(r["failed"] for r in records), 1)
            self.assertEqual(sum(r["input"] + r["output"] for r in records), 69)
            self.assertTrue(all(r["match"] == mid and r["deleted"] == deleted for r in records))
            self.assertNotIn("function decide", str(records))

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_round_revision_only_receives_own_prior(self):
        game = self.game()
        mid = game.create(5, MODELS_AB, 20, rounds=2, evolve=True)

        def generate(_p, _token, body, *_):
            revision = len(body["messages"]) > 1
            if revision and body["model"] == "offline-two":
                # A valid opening that breaks on step 2 of its first holdout trial.
                return reply('function decide(g){if(g.turn) throw Error();return {moves:["wait","wait"]}}')
            return reply(WAIT + "// author-" + body["model"] + ("-v2" if revision else "-v1"))

        self.transport.side_effect = generate
        for _ in range(21):
            self.step(game)
        self.assertEqual(self.chat.call_count, 2)
        self.step(game)
        self.assertEqual(self.chat.call_count, 4)
        for row in self.transport.call_args_list[2:]:
            body = row.args[2]
            messages = body["messages"]
            self.assertEqual([m["role"] for m in messages], ["user", "assistant", "user"])
            self.assertEqual(messages[1]["content"].strip(), (WAIT + "// author-" + body["model"] + "-v1").strip())
            self.assertIn("赛后", messages[2]["content"])
            self.assertNotIn("private-memory-A", str(messages))
        state = game.frame(mid, 22)["state"]
        self.assertEqual(set(state["reviews"]), {"A", "B"})
        self.assertEqual(state["reviews"]["A"]["trials"], 2)
        self.assertTrue(state["reviews"]["A"]["adopted"])
        self.assertFalse(state["reviews"]["B"]["adopted"])
        selected = dict(game.db.execute("SELECT seat,program FROM calls WHERE match_id=? AND round_no=2", (mid,)))
        self.assertIn("offline-one-v2", selected["A"])
        self.assertIn("offline-two-v1", selected["B"])
        self.step(game)
        self.assertFalse(game.frame(mid, 23)["state"]["faults"])
        self.assertCountEqual([r["turn"] for r in self.audit(game)], [1, 1, 22, 22])

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_faulty_action_does_not_regenerate_midround(self):
        game = self.game()
        self.transport.return_value = reply(
            'function decide(g){if(g.turn===1) throw Error("private-crash");return {moves:["wait","wait"]}}'
        )
        mid = game.create(5, dict(A=MODELS_AB["A"], B="local"), 20)
        for _ in range(3):
            self.step(game)
        self.assertEqual(self.chat.call_count, 1)
        self.assertEqual(game.frame(mid, 3)["state"]["faults"], {"A": 1})
        self.assertNotIn("private-crash", str(game.frame(mid, 2)))
        self.assertEqual(len(self.audit(game)), 1)

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_island_eight_independent_seats(self):
        game = self.game(Island)
        self.transport.return_value = reply("function decide(g){return {kind:'gather'}}")
        mid = game.create(12, dict.fromkeys("ABCDEFGH", MODELS_AB["A"]), 20)
        self.step(game)
        self.step(game)
        self.assertEqual(self.chat.call_count, 8)
        self.assertEqual({r["seat"] for r in self.audit(game)}, set("ABCDEFGH"))
        self.assertFalse(game.frame(mid, 2)["state"]["faults"])
        for call in self.transport.call_args_list:
            prompt = call.args[2]["messages"][0]["content"]
            view = json.loads(prompt.splitlines()[-1])
            self.assertEqual([s for s, p in view["players"].items() if "food" in p], [view["seat"]])

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_round_robin_uses_one_shared_ceiling_and_never_calls_during_play(self):
        game = self.game()
        models = {**MODELS_AB, "C": "local", "D": "local"}
        limits = {"hideseek": {MODELS_AB["A"]: {"budget": 8192}, MODELS_AB["B"]: {"budget": 4096}}}
        with patch.object(connections, "game_options", return_value=limits):
            mid = game.create(5, models, 20, evolve=False)
            for _ in range(12 * 21):
                self.step(game)
                if game.match_info(mid)["result"]:
                    break
        self.assertEqual(self.chat.call_count, 2)
        for call in self.transport.call_args_list:
            self.assertEqual(call.args[2]["max_completion_tokens"], 4096)
        info = game.match_info(mid)
        self.assertTrue(info["result"])
        state = game.frame(mid, info["latest"])["state"]
        self.assertEqual(len(state["results"]), 12)
        self.assertEqual(sum(state["standings"].values()), 36)
        self.assertEqual(len(self.audit(game)), 2)

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_3d_program_moves_a_real_crate_after_role_swap(self):
        game = self.game()
        code = """
        function decide(g) {
          if (g.samples || g.units || g.known || g.seed) throw Error("global state");
          if (g.role === "seek") return {moves:["wait","wait"]};
          const box = g.objects.find(o => o.id === "C1");
          const move = g.turn === 0 ? {x:8.5, z:box.z, action:"grab", target:box.id} :
                       g.turn === 2 ? {action:"lock"} : {x:8.5,z:box.z};
          return {moves:[move,"wait"]};
        }
        """
        self.transport.return_value = reply(code)
        mid = game.create(5, MODELS_AB, 20, rounds=2)
        for _ in range(41):
            self.step(game)
        for turn, seat in ((3, "A"), (24, "B")):
            board = game.frame(mid, turn)["state"]["board"]
            crate = next(o for o in board["objects"] if o["id"] == "C1")
            self.assertEqual(crate["lock"], seat)
            self.assertAlmostEqual(crate["x"], 10, delta=.1)
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(game.frame(mid, 41)["state"]["standings"], {"A": 3, "B": 3})

    @unittest.skipUnless(HAS_JS, "Requires the macOS strategy sandbox")
    def test_island_all_eight_revise_on_non_competition_seeds_and_finish(self):
        game = self.game(Island)
        self.transport.return_value = reply("function decide(g){return {kind:'gather'}}")
        models = {s: "openai|offline-" + s for s in "ABCDEFGH"}
        with patch.dict(MODELS, {k: k for k in models.values()}):
            mid = game.create(12, models, 20, rounds=2, evolve=True)
            with patch.object(game.engine, "create", wraps=game.engine.create) as create:
                for _ in range(41):
                    self.step(game)
                    if game.match_info(mid)["result"]:
                        break
        seeds = Counter(call.args[0] for call in create.call_args_list)
        self.assertEqual(seeds.pop(12), 1)  # Only the second official round
        self.assertEqual(sorted(seeds.values()), [16, 16])
        self.assertEqual(self.chat.call_count, 16)
        self.assertEqual(len(self.audit(game)), 16)
        info = game.match_info(mid)
        self.assertTrue(info["result"])
        state = game.frame(mid, info["latest"])["state"]
        self.assertEqual(len(state["results"]), 2)
        self.assertEqual(set(state["results"][1]["reviews"]), set(models))
        self.assertFalse(state["faults"])
