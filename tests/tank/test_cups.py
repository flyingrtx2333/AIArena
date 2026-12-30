"""Offline integration: never contact model providers, use isolated SQLite files."""
import itertools
import json
import os
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.application import Application, public_calls
from aiarena.lobby.leaderboard import sqlite_token_totals
from aiarena.lobby.summaries import PublicArchive
from aiarena.models import usage_audit
from aiarena.models.catalog import MODELS
from aiarena.models.model_value import totals
from games.tank import ai, cup_rules, program, ricochet
from games.tank.runner import TankManager
from tests.tank.test_program import USAGE

ROUTES = {"demo|gpt-6-luna": "GPT", "demo|kimi-k3": "Kimi", "demo|minimax-m3": "MiniMax"}
CODE = "function decide(g){return {move:-1,aim:g.me.seat==='A'?180:0,fire:true}}"


class Rules(unittest.TestCase):
    def test_every_pair_both_sides_each_map_and_byes(self):
        for n in range(2, 33):
            games = list(cup_rules.schedule(n, [1, 2]))
            self.assertCountEqual([(s, a, b) for _, s, a, b in games],
                                  [(s, a, b) for s in [1, 2] for a, b in itertools.permutations(range(n), 2)])
            for _, group in itertools.groupby(games, key=lambda game: game[0]):
                ids = [i for _, _, a, b in group for i in (a, b)]
                self.assertEqual(len(ids), len(set(ids)))

    def test_head_to_head_beats_kills_and_ties_share_rank(self):
        def game(a, b, won="A"):
            return dict(A=a, B=b, winner=won, result="finished", turn=8, fault="", stats={"A": {"kill": a == 1}})
        rows = cup_rules.standings(4, [game(0, 1), game(1, 2), game(3, 0), game(3, 2)])
        self.assertEqual([(r["id"], r["points"]) for r in rows], [(3, 6), (0, 3), (1, 3), (2, 0)])
        rows = cup_rules.standings(2, [game(0, 1, "")])
        self.assertEqual([(r["rank"], r["points"]) for r in rows], [(1, 1), (1, 1)])


    def test_highlights_require_two_sided_pressure_and_a_real_kill(self):
        def duel(number, turns=24, *, still=False, one_way=False, idle=0, early=False):
            stats = {}
            for turn in range(1, turns+1):
                tanks = {}
                for side, other in (("A", "B"), ("B", "A")):
                    waiting = side == "B" and turn <= idle
                    tanks[side] = dict(x=1 if side == "A" else 5, y=2,
                                       vx=0 if waiting or still else .5, vy=0,
                                       fired=not waiting and not (early and side == "B" and turn > 6),
                                       near_miss=dict(owner="A" if one_way else other))
                state = dict(turn=turn, tanks=tanks, events=[])
                if turn == turns:
                    state["events"].append(dict(owner="A", seat="B", bounces=2))
                cup_rules.accumulate(stats, state, {"A": 1, "B": 1})
            return dict(A=0, B=1, number=number, turn=turns, winner="A", result="A 胜出", fault="", stats=stats)

        winner = duel(10)
        games = [duel(1, 80), duel(2, 5), winner, dict(duel(11), A=1, B=0)]
        rejected = [duel(3, still=True), duel(4, one_way=True), duel(5, idle=6), duel(6, early=True),
                    dict(duel(7), fault="B"), dict(duel(8), winner=""), dict(duel(9), result="")]
        suicide = duel(12)
        suicide["stats"]["B"]["self"] = True
        self.assertFalse(cup_rules.highlights(rejected + [suicide], self.fail))
        expected = [dict(number=10, passes=[24, 24])]
        self.assertEqual(cup_rules.highlights(games, self.fail), expected)
        # Old results can be scored from the same counters without editing the record.
        activity = winner["stats"].pop("activity")
        self.assertEqual(cup_rules.highlights([winner], lambda n: activity), expected)
        self.assertNotIn("activity", winner["stats"])


class CupFixture(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, ORBIT_TANK_DB=str(Path(tmp) / "test.db")))
        self.enterContext(patch.dict(MODELS, ROUTES, clear=True))
        self.enterContext(patch.object(ai.connections, "token_for", return_value=""))
        self.enterContext(patch.object(ai.connections, "game_options", return_value={}))
        self.real_chat = ai.connections.chat
        self.chat = self.enterContext(patch.object(ai.connections, "chat", return_value=(CODE, USAGE)))
        self.manager = TankManager()
        self.addCleanup(lambda: self.manager.close())
        self.cups = self.manager.cups
        self.pool = self.enterContext(ThreadPoolExecutor(max_workers=4))
        # Keep patched strategy and physics calls in-process for these tests.
        self.enterContext(patch("games.tank.cups._duel_pool", side_effect=lambda: ThreadPoolExecutor(max_workers=4)))
        self.body = dict(models=list(ROUTES)[:2], seeds=[15], name="友谊赛")
        self.enterContext(patch.object(program, "check_sandbox", return_value=lambda st, s: dict(turn=st["turn"], seat=s)))
        self.enterContext(patch.object(program, "execute", side_effect=lambda code, view, **kwargs: dict(
            move=None, aim=180 if view["seat"] == "A" else 0, fire=True)))

    def restart(self):
        self.manager.close()
        self.manager = TankManager()
        self.cups = self.manager.cups

class CupTests(CupFixture):
    def setUp(self):
        super().setUp()
        # Existing tournaments have no preparation record and keep their old flow.
        self.enterContext(patch("games.tank.cup_practice.register"))

    def test_input_rejected_before_work(self):
        for invalid in [dict(models=["local", "local"]), dict(models=[next(iter(ROUTES))] * 2),
                        dict(seeds=[]), dict(seeds=[1, True]), dict(seeds=[1, 1]),
                        dict(seeds=[2**53]), dict(models=["demo|bad", "demo|kimi-k3"])]:
            with self.assertRaises(ValueError):
                self.cups.create({**self.body, **invalid})
        self.assertFalse(self.cups.listing(True)["cups"])
        self.chat.assert_not_called()

    def test_cup_ballistics_are_frozen_in_maps_and_passed_to_authors(self):
        for setting, value in (("shell_speed", 8.1), ("shell_speed", 2.15), ("shell_speed", "2.6"),
                               ("speed_cap", 2.5), ("speed_cap", 8.1), ("speed_cap", 4.65),
                               ("max_bounces", True), ("max_bounces", -1), ("max_bounces", 100)):
            with self.subTest(setting=setting, value=value), self.assertRaises(ValueError):
                self.cups.create({**self.body, setting: value})
        self.chat.assert_not_called()
        cid = self.cups.create(dict(self.body, seeds=[15, 28], shell_speed=2.2, max_bounces=6))
        self.restart()
        data = self.cups.detail(cid, False)
        self.assertEqual(data["rules"], dict(shell_speed=2.2, max_bounces=6, speed_cap=4.2))
        for game in data["games"]:
            st = self.cups.frame(cid, game["number"], 0)["state"]
            self.assertEqual({k: st[k] for k in data["rules"]}, data["rules"])
        self.cups._run(cid, self.pool)
        for call in self.chat.call_args_list:
            task = call.args[3]
            for word in ("最多反弹6次", "速度2.2", "最高4.2", "m.mobility"):
                self.assertIn(word, task)
        self.assertEqual(sum(bool(x.kwargs.get("checking")) for x in program.execute.call_args_list), 4)
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(self.cups.detail(cid, True)["done"], 4)

    def test_high_speed_and_bounce_limit(self):
        rules = dict(shell_speed=5.5, speed_cap=8, max_bounces=99)
        cid = self.cups.create(dict(self.body, **rules))
        self.restart()
        self.assertEqual(self.cups.detail(cid, False)["rules"], rules)
        state = self.cups.frame(cid, 1, 0)["state"]
        self.assertEqual(ricochet.shell_speed(state), 5.5)
        self.assertEqual(ricochet.shell_speed(state, ahead=10), 5.7)
        self.assertEqual(ricochet.shell_speed(state, ahead=30), 8)
        self.assertEqual(state["max_bounces"], 99)

    def test_standins_keep_their_portrait_but_compete_and_bill_by_route(self):
        luna, kimi = self.body["models"]
        grok, claude = "grok@" + luna, "claude@" + luna
        with patch.dict(MODELS, {grok: ROUTES[luna], claude: ROUTES[luna]}):
            for invalid in ([luna, grok], [grok, claude], ["claude@" + kimi, luna]):
                with self.assertRaises(ValueError):
                    self.cups.create({**self.body, "models": invalid})
            cid = self.cups.create({**self.body, "models": [grok, kimi]})
        # A change to the live bindings cannot redirect an existing entry.
        self.restart()
        self.cups._run(cid, self.pool)
        data = self.cups.detail(cid, True)
        self.assertEqual(data["status"], "finished")
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(data["players"][0]["model"], grok)
        self.assertIn(grok, self.cups.duel(cid, 1, True)["matches"][0]["config"]["models"].values())
        guest = self.cups.detail(cid, False)
        self.assertEqual(guest["players"][0]["label"], "Grok")
        self.assertNotIn("gpt-6-luna", json.dumps([guest, self.cups.duel(cid, 1, False)]))
        db = self.manager.db
        self.assertEqual(db.execute("SELECT model,cast_model FROM calls WHERE match_id=? AND seat='1'",
                                    (-cid,)).fetchone(), (luna, grok))
        self.assertEqual(sqlite_token_totals(db, game="tank"), {luna: 130, kimi: 130})
        self.assertEqual({r["model"]: r["matches"] for r in totals("tank", db, int(time.time()))},
                         {luna: 2, kimi: 2})

    def test_all_models_can_write_before_any_returns(self):
        # Block every response until the whole field has entered the transport.
        # Even a single queued writer would prevent this barrier from opening.
        models = [f"demo|bot-{i}" for i in range(32)]
        barrier = threading.Barrier(len(models) + 1, timeout=8)
        release = threading.Event()

        def write(*args, **kwargs):
            barrier.wait()
            release.wait(8)
            return CODE, USAGE

        self.chat.side_effect = write
        with patch.dict(MODELS, {key: key for key in models}):
            cid = self.cups.create({**self.body, "models": models})
            self.manager.start()
            try:
                barrier.wait()
                players = self.cups.detail(cid, True, after=0)["players"]
                self.assertEqual([p["phase"] for p in players], ["writing"] * len(models))
                self.cups.control(dict(action="cup_pause", cup=cid))
            finally:
                release.set()
                self.cups.close()
            data = self.cups.detail(cid, True, after=0)
            self.assertEqual(self.chat.call_count, len(models))
            self.assertEqual((data["status"], data["done"]), ("paused", 0))
            self.assertTrue(all(p["phase"] == "ready" and p["attempts"] == 1 for p in data["players"]))

    def test_frozen_scripts_no_active_change_and_usage_privacy(self):
        before = self.manager.status_payload()
        cid = self.cups.create({**self.body, "models": list(ROUTES), "seeds": [5, 7]})
        self.cups._run(cid, self.pool)
        self.assertEqual(self.chat.call_count, 3)
        self.assertTrue(all(c.args[4] == 0 for c in self.chat.call_args_list))
        self.assertEqual(self.manager.status_payload(), before)
        data = self.cups.detail(cid, True)
        self.assertEqual(data["status"], "finished")
        self.assertEqual(data["done"], 12)
        patch_data = self.cups.detail(cid, True, after=10)
        last = {n for n, in self.manager.db.execute(
            "SELECT number FROM cup_games WHERE cup=? AND settled>10", (cid,))}
        self.assertEqual(len(last), 2)
        self.assertEqual(patch_data["games"], [g for g in data["games"] if g["number"] in last])
        self.assertEqual(patch_data["standings"], data["standings"])
        self.assertNotIn("standings", self.cups.detail(cid, True, after=12))
        self.assertEqual(self.cups.listing(True)["cups"][0]["done"], 12)
        self.assertEqual([p["played"] for p in data["standings"]], [8, 8, 8])
        self.assertEqual(self.cups.frame(cid, 1, 0)["state"], ricochet.create(5, "AB", 80))
        for game in data["games"]:
            frame = self.cups.frame(cid, game["number"], game["turn"])
            self.assertEqual(frame["state"]["result"], game["result"])
            self.assertEqual(frame["events"], frame["state"]["events"])
        self.assertFalse(public_calls(self.manager.db, "tank", -cid, 0))
        policy = self.cups.duel(cid, 1, False)["program_policy"]
        self.assertEqual(policy["seats"]["A"]["limit"], 0)
        for obj in [self.cups.detail(cid, False), self.cups.duel(cid, 1, False)]:
            self.assertNotIn("demo|", json.dumps(obj))
            self.assertNotIn("function decide", json.dumps(obj))
        audit = usage_audit.batch({"tank": (self.manager.db, self.manager.lock)})
        self.assertEqual(len(audit["rows"]), 3)
        self.assertEqual(sum(r[7] + r[8] for r in audit["rows"]), 390)

    def test_patch_before_first_result_and_map_snapshot(self):
        cid = self.cups.create(self.body)
        partial = self.cups.detail(cid, False, after=0)
        self.assertEqual(partial["games"], [])
        self.assertNotIn("standings", partial)
        self.assertNotIn("highlights", partial)
        with self.assertRaises(ValueError):
            self.cups.detail(cid, False, after=1)
        with patch.object(ricochet, "create", side_effect=AssertionError):
            self.cups._run(cid, self.pool)
            self.assertEqual(self.cups.frame(cid, 2, 0)["state"]["seed"], 15)

    def test_lobby_counts_settled_duels_without_creating_regular_replays(self):
        db = self.manager.db
        a, b, c = ROUTES
        reader = PublicArchive("tank", db, self.manager.lock)
        self.addCleanup(reader.db.close)
        reader.CHECK_INTERVAL = 0
        app = Mock(sources={"tank": self.manager}, public_archives={"tank": reader}, _leaders=None)

        def records(guest=False):
            if guest:
                app.guest_summaries.read.return_value = {"tank": reader.summary()[0]}
            archives, live, rows, _ = Application.lobby_summary(app, guest=guest)
            self.assertEqual((len(archives["tank"]), live["tank"]["matches"]), (1, 1))
            self.assertEqual([m["id"] for m in reader.matches()], [1])
            self.assertEqual({r["model_key"]: r["tokens"] for r in rows}, sqlite_token_totals(db, game="tank"))
            for row in rows:
                self.assertEqual(row["games_breakdown"]["tank"], row["wins"])
                self.assertEqual(row["matches_breakdown"]["tank"], row["matches"])
                self.assertEqual(row["tokens_breakdown"]["tank"], row["tokens"])
            return {r["model_key"]: (r["wins"], r["matches"], r["tokens"]) for r in rows}

        with db:
            db.execute("""UPDATE matches SET latest=8, result='win', winner='A', config=? WHERE id=1""",
                       (json.dumps(dict(decision_mode="program", models=dict(A=a, B=b))),))
            db.executemany("""INSERT INTO calls(match_id,turn,seat,model,created,input_tokens)
                VALUES(1,0,?,?,1,10)""", [("A", a), ("B", b)])
        first = self.cups.create(self.body)
        self.cups._run(first, self.pool)
        report = self.cups.detail(first, True)
        wins = {row["id"]: row["wins"] for row in report["standings"]}
        expected = {a: (1 + wins[0], 3, 140), b: (wins[1], 3, 140)}
        self.assertEqual(records(), expected)

        # Strategies for another cup are paid up front. Only entrants with results count.
        second = self.cups.create({**self.body, "models": list(ROUTES)})
        with db:
            db.executemany("""INSERT INTO calls(match_id,turn,seat,model,created,input_tokens)
                VALUES(?,0,?,?,1,20)""", [(-second, str(i+1), k) for i, k in enumerate(ROUTES)])
            db.execute("UPDATE cup_games SET turn=3 WHERE cup=? AND number=1", (second,))
        self.assertEqual(records(), expected)
        with db:
            db.execute("UPDATE cup_games SET result='平局' WHERE cup=? AND number=1", (second,))
        # In the first round of a three-player cup, player 0 has a bye.
        expected.update({b: (wins[1], 4, 160), c: (0, 1, 20)})
        self.assertEqual(records(guest=True), expected)
        with db:
            db.execute("""UPDATE cup_games SET result='B 策略执行失败', fault='B', winner='A'
                WHERE cup=? AND number=2""", (second,))
            db.execute("UPDATE tank_cups SET status='paused' WHERE id=?", (second,))
        expected.update({a: (1 + wins[0], 4, 160), c: (1, 2, 20)})
        self.assertEqual(records(), expected)
        self.assertEqual(records(guest=True), expected)

    def test_interrupted_paid_request_requires_explicit_retry(self):
        cid = self.cups.create(self.body)
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_players SET phase='writing' WHERE cup=? AND player=0", (cid,))
        self.restart()
        self.manager.start()
        data = self.cups.detail(cid, True)
        self.assertEqual(data["status"], "failed")
        self.assertEqual(data["players"][0]["phase"], "failed")
        self.chat.assert_not_called()

    def test_manual_retry_only_failed_and_one_repair(self):
        def invalid(code, view, **kwargs):
            if code.endswith("bad"):
                raise program.ScriptError("策略执行失败")
            return dict(move=None, aim=180, fire=True)
        program.execute.side_effect = invalid
        self.chat.side_effect = lambda p, t, m, *a, **kw: (CODE + " //bad" if "kimi" in m else CODE, USAGE)
        cid = self.cups.create(self.body)
        self.cups._run(cid, self.pool)
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.cups.detail(cid, True)["status"], "failed")
        self.restart()
        self.cups.control(dict(action="cup_resume", cup=cid))
        self.cups._run(cid, self.pool)
        self.assertEqual(self.chat.call_count, 4)
        self.assertTrue(self.cups.detail(cid, True)["players"][1]["repaired"])
        self.chat.side_effect = None
        self.cups.control(dict(action="cup_resume", cup=cid))
        self.cups._run(cid, self.pool)
        self.assertEqual(self.chat.call_count, 5)
        self.assertEqual(self.cups.detail(cid, True)["status"], "finished")
        values = {r["model"]: r for r in totals("tank", self.manager.db, int(time.time()))}
        kimi = values["demo|kimi-k3"]
        self.assertEqual((kimi["matches"], kimi["calls"], kimi["ok"]), (2, 4, 1))
        self.assertEqual(kimi["input"] + kimi["output"], 4 * 130)

    def test_two_interrupted_sends_are_metered_once_each_and_wait_for_owner(self):
        from games.tank import traces

        def send(p, token, body, publish):
            if "kimi" in body["model"]:
                return ai.connections.read_stream([b'data: {"usage":{"prompt_tokens":30,"completion_tokens":4}}'],
                                                  token, publish)
            return {"choices":[{"finish_reason":"stop","message":{"content":CODE}}], "usage":dict(USAGE)}

        cid = self.cups.create(self.body)
        with patch.object(ai.connections, "chat", self.real_chat), patch.object(ai.connections, "call", side_effect=send):
            self.cups._run(cid, self.pool)
        data = self.cups.detail(cid, True)
        self.assertEqual(data["status"], "failed")
        failed = data["players"][1]
        self.assertEqual((failed["attempts"], failed["tokens"], failed["repaired"]), (2, 68, False))
        audit = usage_audit.batch({"tank": (self.manager.db, self.manager.lock)})
        self.assertEqual(len(audit["rows"]), 3)
        self.assertEqual(sum(r[7]+r[8] for r in audit["rows"]), 198)
        seqs = self.manager.db.execute(
            "SELECT seq FROM calls WHERE match_id=? AND seat='2' ORDER BY seq", (-cid,)
        ).fetchall()
        for n, (seq,) in enumerate(seqs):
            trace = traces.read(self.manager, -cid, seq)
            self.assertIsNone(trace["response"])
            self.assertEqual(trace["transport"]["retry"], bool(n))
            self.assertGreater(trace["transport"]["received_bytes"], 0)
            self.assertIn("seconds", trace["transport"])
        self.assertNotIn("transport", json.dumps(self.cups.detail(cid, False)))
        self.restart()
        self.cups.control(dict(action="cup_retry", cup=cid, player=1))
        self.cups._run(cid, self.pool)
        self.chat.assert_called_once()
        self.assertEqual(self.cups.detail(cid, True)["status"], "finished")

    def test_single_retry_can_run_alongside_another_author(self):
        cid = self.cups.create({**self.body, "models": list(ROUTES)})
        release, retried = threading.Event(), threading.Event()
        sent = []
        def respond(p, token, model, *a, **kw):
            if "minimax" in model:
                self.assertTrue(release.wait(6))
            if "kimi" in model:
                sent.append(model)
                if len(sent) == 1:
                    return "broken", USAGE
                retried.set()
            return CODE, USAGE
        self.chat.side_effect = respond
        job = self.pool.submit(self.cups._run, cid, self.pool)
        try:
            end = time.monotonic()+4
            while time.monotonic() < end and self.cups.detail(cid, True)["players"][1]["phase"] != "failed":
                time.sleep(.01)
            with self.assertRaises(ValueError):
                self.cups.control(dict(action="cup_skip", cup=cid, failed=[1]))
            self.cups.control(dict(action="cup_retry", cup=cid, player=1))
            self.assertTrue(retried.wait(2))
            with self.assertRaises(ValueError):
                self.cups.control(dict(action="cup_retry", cup=cid, player=1))
        finally:
            release.set()
        job.result(timeout=8)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(self.cups.detail(cid, True)["status"], "finished")

    def test_skip_keeps_receipts_original_seats_and_rebuilds_both_sides(self):
        models = [*ROUTES, "demo|other", "demo|fifth"]
        MODELS.update({key:key for key in models[3:]})
        self.chat.side_effect = lambda p, t, m, *a, **kw: (("broken" if m in ("kimi-k3","other") else CODE), USAGE)
        cid = self.cups.create(dict(self.body, models=models, seeds=[15, 17]))
        self.cups._run(cid, self.pool)
        for player in (True, 0, 5, -1, "1"):
            with self.assertRaises(ValueError):
                self.cups.control(dict(action="cup_retry", cup=cid, player=player))
        self.cups.control(dict(action="cup_retry", cup=cid, player=1))
        self.cups._run(cid, self.pool)
        data = self.cups.detail(cid, True)
        self.assertEqual([p["attempts"] for p in data["players"]], [1,2,1,1,1])
        self.assertEqual(data["total"], 40)
        for failed in (None, [], [1], [True, 3]):
            with self.assertRaises(ValueError):
                self.cups.control(dict(action="cup_skip", cup=cid, failed=failed))
        self.assertEqual(len(self.cups.detail(cid, True)["games"]), 40)
        self.cups.control(dict(action="cup_skip", cup=cid, failed=[1,3]))
        self.assertEqual(self.cups.detail(cid, False, after=0)["total"], 12)
        self.restart()
        self.cups._run(cid, self.pool)
        self.assertEqual(self.chat.call_count, 6)
        data = self.cups.detail(cid, True)
        self.assertEqual((data["status"], data["done"]), ("finished", 12))
        self.assertEqual([p["phase"] for p in data["players"]], ["ready","skipped","ready","skipped","ready"])
        self.assertEqual({p["id"] for p in data["standings"]}, {0,2,4})
        self.assertEqual(self.cups.listing(True)["cups"][0]["size"], 3)
        self.assertEqual({(g["A"],g["B"],g["seed"]) for g in data["games"]},
                         {(a,b,s) for a,b in itertools.permutations([0,2,4],2) for s in [15,17]})
        self.assertEqual(set(sqlite_token_totals(self.manager.db,game="tank")), {models[i] for i in (0,2,4)})
        self.assertEqual(len(usage_audit.batch({"tank": (self.manager.db,self.manager.lock)})["rows"]), 6)
        for g in data["games"]:
            self.assertEqual(self.cups.duel(cid, g["number"], True)["matches"][0]["config"]["models"],
                             {s:models[g[s]] for s in "AB"})

    def test_skip_requires_two_ready_and_an_untouched_schedule(self):
        cid = self.cups.create({**self.body, "models": list(ROUTES)})
        self.chat.side_effect = lambda p,t,m,*a,**kw: (CODE if "kimi" in m else "broken", USAGE)
        self.cups._run(cid, self.pool)
        with self.assertRaises(ValueError):
            self.cups.control(dict(action="cup_skip", cup=cid, failed=[0,2]))
        self.chat.side_effect = None
        self.cups.control(dict(action="cup_retry", cup=cid, player=0))
        self.cups._run(cid, self.pool)
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_games SET turn=1 WHERE cup=? AND number=1", (cid,))
        with self.assertRaises(ValueError):
            self.cups.control(dict(action="cup_skip", cup=cid, failed=[2]))
        self.assertEqual(self.cups.detail(cid, True)["games"][0]["turn"], 1)

    def test_memory_is_private_and_restarts_for_each_duel(self):
        def play(code, view, **kwargs):
            memory = view.setdefault("memory", {})
            self.assertEqual(memory.get("privateCounter", 0), view["turn"])
            memory["privateCounter"] = view["turn"] + 1
            return dict(move=None, aim=180 if view["seat"]=="A" else 0, fire=True)

        program.execute.side_effect = play
        cid = self.cups.create(self.body)
        self.cups._run(cid, self.pool)
        data = self.cups.detail(cid, True)
        self.assertEqual(data["status"], "finished")
        for game in data["games"]:
            self.assertNotIn("privateCounter", json.dumps(self.cups.frame(cid, game["number"], 1)))

    def test_out_of_order_results_pause_restart_and_delta(self):
        cid = self.cups.create({**self.body, "seeds": [5, 7, 9, 11]})
        release = threading.Event()
        original = ricochet.step

        def slow_first_map(state, actions):
            if state["seed"] != 7:
                if not release.wait(8):
                    raise TimeoutError
                actions = {s: {**order, "fire": False} for s, order in actions.items()}
            return original(state, actions)

        # Let games 3 and 4 finish before 1 and 2. Both free slots should refill.
        with patch.object(ricochet, "step", side_effect=slow_first_map):
            self.manager.start()
            try:
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    data = self.cups.detail(cid, False, after=0)
                    if data["playing"] == [1, 2, 5, 6]:
                        break
                    time.sleep(.01)
                self.assertEqual(data["playing"], [1, 2, 5, 6])
                self.assertEqual(data["done"], 2)
                self.assertEqual([g["number"] for g in data["games"]], [3, 4])
                self.assertEqual(data["standings"], cup_rules.standings(2, data["games"]))
                self.assertEqual(self.cups.listing(False)["cups"][0]["done"], 2)
                self.assertTrue(self.cups.duel(cid, 6, False)["running"])
                self.assertFalse(self.cups.duel(cid, 7, False)["running"])
                self.cups.control(dict(action="cup_pause", cup=cid))
            finally:
                release.set()
                self.restart()
        patch_data = self.cups.detail(cid, False, after=2)
        self.assertFalse(patch_data["playing"])
        self.assertNotIn("standings", patch_data)
        self.assertEqual([(g["number"], g["turn"]) for g in patch_data["games"]], [(i, 1) for i in (1, 2, 5, 6)])
        self.cups.control(dict(action="cup_resume", cup=cid))
        self.cups._run(cid, self.pool)
        final = self.cups.detail(cid, False, after=2)
        self.assertEqual(final["done"], 8)
        self.assertEqual([g["number"] for g in final["games"]], [1, 2, 5, 6, 7, 8])
        self.assertEqual(final["standings"], self.cups.detail(cid, False)["standings"])
        self.assertEqual(self.chat.call_count, 2)

    def test_worker_pause_resume_restart_and_no_rebilling(self):
        cid = self.cups.create(self.body)
        original = ricochet.step
        paused = threading.Event()

        def pause_after_first(st, orders):
            with self.manager.lock:
                if not paused.is_set():
                    self.cups.control(dict(action="cup_pause", cup=cid))
                    paused.set()
            return original(st, orders)

        with patch.object(ricochet, "step", side_effect=pause_after_first):
            self.manager.start()
            self.assertTrue(paused.wait(5))
            self.restart()
        data = self.cups.detail(cid, True)
        self.assertEqual((data["status"], data["games"][0]["turn"]), ("paused", 1))
        self.cups.control(dict(action="cup_resume", cup=cid))
        self.restart()
        self.manager.start()
        deadline = time.monotonic() + 5
        while self.cups.detail(cid, True)["status"] == "running" and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertEqual(self.cups.detail(cid, True)["status"], "finished")
        self.assertEqual(self.chat.call_count, 2)

    def test_execution_failure_does_not_rewrite_or_fake_a_kill(self):
        def fail_late(code, view, **kwargs):
            if view["turn"] and view["seat"] == "B":
                raise program.ScriptError("策略执行失败")
            return dict(move=None, aim=0, fire=False)
        program.execute.side_effect = fail_late
        cid = self.cups.create(self.body)
        self.cups._run(cid, self.pool)
        report = self.cups.detail(cid, True)
        self.assertEqual([g["fault"] for g in report["games"]], ["B", "B"])
        self.assertEqual([r["kills"] for r in report["standings"]], [0, 0])
        self.assertEqual(self.chat.call_count, 2)
