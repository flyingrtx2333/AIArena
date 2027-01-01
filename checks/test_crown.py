"""Crown spectator checks. No provider, production database or GPU access."""

import itertools
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.http.auth import authorize
from aiarena.paths import ROOT
from aiarena.registry import PLAYER_GAMES, REGISTRY
from games.crown import agents, service
from games.crown.engine import (
    GATE,
    GHOST,
    HP,
    HUMAN,
    LIMIT,
    SPELLS,
    STEP,
    Hunt,
    clear,
    local,
)
from games.crown.record import play
from tools.crown.director import direct, stage
from tools.crown.impacts import FRACTION, king_sweeps, sample_keys, sword_trails, tracks


class Match(unittest.TestCase):
    def test_reproducible_and_bounded(self):
        self.assertEqual(play(45), play(45))
        ghosts = set()
        for seed in range(12):
            game = Hunt(seed)
            data = game.run(local)
            ghosts.add(data["ghost"])
            self.assertLessEqual(game.beat, 9)
            self.assertLessEqual(len(game.frames) * STEP, 110)
            self.assertEqual(game.events[-1]["kind"], "end")
            self.assertIn(data["winner"], [HUMAN, GHOST, "王城"])
            for f in game.frames:
                self.assertTrue(all(u[3] >= 0 and clear(u, u) for u in f["units"]))
                if f["holder"] is not None:
                    self.assertIsNone(f["drop"])
                    self.assertTrue(f["units"][f["holder"]][3])
        self.assertGreaterEqual(len(ghosts), 4)

    def test_wall_and_whisper(self):
        h = Hunt(3)
        a, b = h.heroes[:2]
        a.pos, b.pos = (38, 15), (38, 24)
        a.face(b.pos)
        self.assertFalse(h.sees(a, b))
        h.emit("say", "私语", b, radius=5)
        self.assertEqual(a.memory, [])
        h.emit("say", "呼救", b, radius=12)
        self.assertEqual(a.memory, ["呼救"])
        self.assertFalse(any(x in h.observe(a)["可用命令"] for x in SPELLS))
        h.emit("curse", "内部记录", b, secret=True)
        self.assertNotIn("内部记录", h.observe(a)["最近见闻"])

    def test_poison_trace_and_cooldown(self):
        h = Hunt(10)
        ghost = h.heroes[h.ghost]
        other = next(a for a in h.heroes if a is not ghost)
        ghost.pos, other.pos = (38, 15), (39, 15)
        self.assertFalse(h.cast(other, ghost, "污染"))
        self.assertTrue(h.cast(ghost, other, "污染"))
        self.assertFalse(h.cast(ghost, other, "污染"))
        self.assertIn("地上残留着苦味药渣", h.observe(other)["近身痕迹"])
        self.assertFalse(any("施放" in e for e in other.memory))
        self.assertEqual(other.hp, HP[other.id])
        h.tick = 10
        h.act(other)
        self.assertEqual(other.hp, HP[other.id] - 49)
        self.assertEqual(other.poison, 0)
        self.assertTrue(h.cast(ghost, other, "伪装"))
        self.assertEqual(h.identity(ghost), other.id)
        h.tick += 24
        self.assertEqual(h.identity(ghost), ghost.id)
        self.assertTrue(h.cast(ghost, None, "显形"))
        self.assertFalse(set(h.options(ghost)).intersection(SPELLS))

    def test_guard_works_at_close_range(self):
        def hit(guard):
            h = Hunt(4)
            a, b, c = h.heroes[:3]
            if guard:
                c.order, c.target = "守护", 1
            h.attack(a, b)
            return HP[1] - b.hp

        self.assertLess(hit(True), hit(False))

    def test_drop_forensics_and_handoff(self):
        h = Hunt(11)
        a, b, c = h.heroes[:3]
        h.hurt(a, h.king, 1000)
        self.assertEqual(h.drop, h.king.pos)
        h.claim(a)
        h.orders(
            {0: {"action": "让冠", "target": 1}, 1: {"action": "让冠", "target": 0}}
        )
        self.assertEqual(h.holder, 1)
        h.hurt(a, b, 1000)
        self.assertEqual(h.drop, b.pos)
        self.assertIsNone(h.holder)
        h.orders({2: {"action": "搜查"}})
        self.assertTrue(any("骑士的武器" in text for text in c.memory))

    def test_gate_and_timeout(self):
        for faction in (HUMAN, GHOST):
            h = Hunt(2)
            a = h.heroes[h.ghost if faction == GHOST else (h.ghost + 1) % 6]
            h.king.hp = 0
            h.claim(a)
            a.pos = GATE
            h.tick = 5
            h.act(a)
            self.assertEqual(h.winner, faction)
        h = Hunt(9)
        h.tick = LIMIT - 1
        h.step()
        self.assertEqual(h.winner, "王城")

    def test_cameras_do_not_mutate_match(self):
        game = play(72)
        before = json.dumps(game)
        direct(game)
        for f in game["frames"]:
            self.assertEqual(len(f.pop("cam")), 8)
        self.assertEqual(json.dumps(game), before)

    def test_staging_preserves_gameplay_and_separates_colliding_actors(self):
        game = play(72)
        a, b = game["frames"][0]["units"][:2]
        b[:2] = a[:2]
        before = json.dumps(game)
        stage(game)
        self.assertNotIn("performance", game)
        self.assertNotEqual(*[p[:2] for p in game["frames"][0]["blocking"][:2]])
        self.assertTrue(game.pop("fires"))
        for f in game["frames"]:
            self.assertEqual(len(f.pop("blocking")), len(f["units"]))
            self.assertGreater(f.pop("focus"), 0)
            f.pop("cam")
        self.assertEqual(before, json.dumps(game))

    def test_blade_follows_tip_and_tapers_on_rewind(self):
        # Trail geometry must come from bone samples, even when there are
        # several victims or the observer jumps directly to a contact.
        edge = [[0, 0, 1, x, 0, 1] for x in (0, 0.1, 0.5, 0.9, 1.12, 1.15)]
        match = {"edges": [{"a": 4, "t": 3, "first": 3 * FRACTION - 2, "edge": edge}]}
        strokes = list(sword_trails(match))
        self.assertEqual(strokes, list(sword_trails(match)))
        color, outer = strokes[0]
        self.assertEqual(color, "ivory")
        self.assertEqual(outer[1][0], 3 * FRACTION)
        self.assertAlmostEqual(outer[1][1][0], 30 * 0.972)
        self.assertGreater(outer[1][1][-1], strokes[1][1][1][1][-1])
        self.assertEqual(outer[-1][1][-1], 0)
        self.assertEqual(len(sample_keys(outer, [3])), FRACTION)
        self.assertFalse(list(sword_trails({})))

    def test_king_area_impact_deduplicates_victims_and_uses_staged_position(self):
        base = [[0, 0, 0]] * 9
        stage = [*base[:8], [3, 5, 90]]
        game = {
            "frames": [{"units": base, "blocking": stage}] * 7,
            "events": [{"kind": "hit", "t": 2, "a": 8, "b": 5}] * 2,
        }
        self.assertFalse(list(king_sweeps(game)))
        game["events"].append({"kind": "hit", "t": 2, "a": 8, "b": 0})
        attack = list(king_sweeps(game))
        self.assertTrue(attack)
        game["events"].append({"kind": "hit", "t": 2, "a": 8, "b": 4})
        self.assertEqual(attack, list(king_sweeps(game)))
        arc = attack[0][1]
        self.assertLess(arc[0][0], 2 * FRACTION)
        self.assertGreater(arc[-1][0], 2 * FRACTION)
        self.assertAlmostEqual(arc[0][1][0], 300)
        distances = [row[1] - 500 for _, row in arc]
        self.assertEqual(distances, sorted(distances))
        self.assertGreater(distances[-1], 320)
        self.assertLessEqual(distances[-1], 360)

    def test_impacts_are_seekable_and_tied_to_damage(self):
        units = [[6, 3, 90], [5, 3, 90], [1, 3, 90]]
        replay = {
            "seed": 33,
            "frames": [{"units": units} for _ in range(7)],
            "events": [{"t": 3, "kind": "hit", "a": 1, "b": 2}],
        }
        shots = list(tracks(replay))
        self.assertEqual(shots, list(tracks(replay)))
        self.assertTrue(shots)
        seen = []
        for name, path in shots:
            self.assertEqual(name, "hex")
            self.assertEqual(path[0][1][-1], 0)
            self.assertEqual(path[-1][1][-1], 0)
            self.assertTrue(all(a[0] < b[0] for a, b in itertools.pairwise(path)))
            self.assertEqual(len(sample_keys(path, [2, 3, 4])), 3 * FRACTION)
            seen.extend((tick, row[0]) for tick, row in path if row[-1] > 0)
        self.assertTrue(any(t < 3 * FRACTION and x > 300 for t, x in seen))
        self.assertTrue(any(t == 3 * FRACTION and abs(x - 100) < 35 for t, x in seen))
        replay["events"][0]["kind"] = "say"
        self.assertEqual([], list(tracks(replay)))


class Controller(unittest.TestCase):
    def test_background_match_and_archiving(self):
        workspace = ROOT / ".worktrees"
        workspace.mkdir(exist_ok=True)
        with (
            tempfile.TemporaryDirectory(dir=workspace) as base,
            patch.object(service, "STORE", Path(base)),
            patch.object(
                agents.connections,
                "labels",
                return_value={agents.PROVIDER + "|" + m for m in agents.MODELS},
            ),
            patch.object(agents.connections, "token_for", return_value=""),
            patch.object(
                service.debug_usage,
                "chat",
                return_value=('{"action":"推进","route":"教堂"}', {}),
            ) as chat,
        ):
            table = service.Table()
            table.update(status="playing", seed=682)
            table.worker(682, Path(base) / "test.db")
            result = table.status()
            self.assertEqual(result["status"], "finished")
            self.assertTrue(result["replay"]["winner"])
            self.assertEqual(chat.call_count, len(result["replay"]["decisions"]))
            self.assertLessEqual(chat.call_count, 54)
            self.assertTrue(
                all(
                    call.kwargs["path"] == Path(base) / "test.db"
                    for call in chat.call_args_list
                )
            )
            self.assertEqual(
                service.Table().status()["replay"]["winner"], result["replay"]["winner"]
            )
            self.assertFalse(list(Path(base).glob("*.part")))

    def test_roles_and_failed_response(self):
        calls = {}

        def fake(platform, token, model, *args, messages, **kw):
            calls[model] = json.loads(messages[1]["content"])
            if model == agents.MODELS[1]:
                raise TimeoutError
            return '{"action":"推进","route":"教堂","say":"出发"}', {}

        h = Hunt(14)
        with (
            patch.object(
                agents.connections,
                "labels",
                return_value={agents.PROVIDER + "|" + m for m in agents.MODELS},
            ),
            patch.object(agents.connections, "token_for", return_value=""),
        ):
            orders = agents.decide(h, fake)
        self.assertEqual(len(calls), 6)
        self.assertEqual(sum(r["ok"] for r in h.records), 5)
        self.assertNotIn("say", orders[1])
        for i, model in enumerate(agents.MODELS):
            self.assertEqual(calls[model]["身份"], GHOST if i == h.ghost else HUMAN)
            self.assertNotIn("ghost", calls[model])
            self.assertEqual(calls[model]["最近见闻"], [])
        self.assertNotIn("出发", json.dumps(h.records, ensure_ascii=False))

    def test_owner_boundary(self):
        self.assertTrue(REGISTRY["crown"].local)
        self.assertNotIn("crown", PLAYER_GAMES)
        req = Mock()
        req.path = "/api/games/crown/start"
        req.headers.get_content_type.return_value = "application/json"
        req.server.access.role.return_value = "player"
        req.app.controls = []
        self.assertFalse(authorize(req, req.path, False))
        req.server.access.role.return_value = "owner"
        self.assertTrue(authorize(req, req.path, False))
        for action in ("status", "premiere", "movie", "asset"):
            service.get(req, "guest", action, "")
            req.send.assert_called_with({}, 403)
        service.get(req, "owner", "asset", "name=../secrets")
        req.send.assert_called_with({}, 404)

    def test_local_never_calls_a_provider(self):
        table = service.Table()
        with patch.object(agents, "decide", side_effect=AssertionError):
            self.assertEqual(table.start({"mode": "local"})["models"], [])
            for params in ({"mode": "models"}, {"mode": "models", "confirm": 1}):
                with self.assertRaises(ValueError):
                    table.start(params)

    def test_latest_after_restart(self):
        workspace = ROOT / ".worktrees"
        workspace.mkdir(exist_ok=True)
        with (
            tempfile.TemporaryDirectory(dir=workspace) as base,
            patch.object(service, "STORE", Path(base)),
        ):
            (Path(base) / "premiere.json").write_text("{}")
            self.assertEqual(service.Table().status()["status"], "idle")
            (Path(base) / "42.json").write_text('{"seed":42}')
            self.assertEqual(service.Table().status()["seed"], 42)
