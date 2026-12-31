"""Manual tournament practice, metering and restart boundaries."""
import json
import time
import unittest
import zlib
from unittest.mock import patch

from aiarena.models import usage_audit
from games.tank import cup_drills, cup_pool, cup_practice, cups, program, ricochet
from tests.tank.test_cups import CODE, CupFixture, USAGE
from tests.tank.test_program import HAS_JS


class Practice(CupFixture):
    def act(self, action, **fields):
        args = dict(cup=self.cid, action=action, version=self.data()["preparation"]["version"])
        self.cups.control({**args, **fields})

    def data(self, owner=True):
        return self.cups.detail(self.cid, owner, after=0)

    def run_phase(self, expected):
        self.cups._run(self.cid, self.pool)
        data = self.data()
        self.assertEqual((data["status"], data["preparation"]["stage"], data["done"], data["playing"]),
                         ("waiting", expected, 0, []))
        self.assertFalse(self.manager.db.execute("SELECT 1 FROM cup_frames").fetchone())

    def drafts(self):
        self.cid = self.cups.create(dict(self.body, seeds=[932142], shell_speed=2.4, max_bounces=8))
        with self.assertRaises(ValueError):
            self.act("cup_start")
        self.run_phase("draft")

    def trial(self):
        self.drafts()
        self.act("cup_trial")
        self.run_phase("review")

    def receipts(self):
        return list(self.manager.db.execute("SELECT receipt FROM cup_players ORDER BY player"))

    def test_rewrite_rules_keeps_map_schedule_and_usage_and_requires_fresh_drafts(self):
        self.trial()
        before = self.data()
        old = self.receipts()
        rules = dict(shell_speed=8, speed_cap=8, max_bounces=99)
        request = dict(cup=self.cid, action="cup_rewrite", version=before["preparation"]["version"], **rules)
        for invalid in [dict(speed_cap=7), dict(max_bounces=100), dict(version=-1)]:
            with self.assertRaises(ValueError):
                self.cups.control({**request, **invalid})
        self.assertEqual(self.receipts(), old)
        self.cups.control(request)
        self.assertEqual(self.cups.detail(self.cid, False, after=0)["rules"], rules)
        self.assertTrue(all(p["phase"] == "pending" and "trial" not in p for p in self.data()["players"]))
        self.assertEqual(before["games"], self.data()["games"])
        blob, = self.manager.db.execute("SELECT openings FROM cup_preparation").fetchone()
        for validation in (False, True):
            for board, _, _ in cup_practice.schedule(blob, validation=validation):
                self.assertEqual({k:board[k] for k in rules}, rules)
        self.run_phase("draft")
        self.assertEqual(self.chat.call_count, 4)
        self.assertTrue(all(a != b for a,b in zip(old, self.receipts())))
        self.assertEqual(self.manager.db.execute("SELECT count(*) FROM calls").fetchone()[0], 4)
        with self.assertRaises(ValueError):
            self.cups.control(request)
        self.act("cup_start")
        with self.assertRaises(ValueError):
            self.act("cup_rewrite", **rules)

    def test_validation_pairs_both_versions_and_freezes_only_selected_receipts(self):
        self.trial()
        originals = self.receipts()
        self.chat.return_value = (CODE + " // changed", USAGE)
        self.act("cup_revise", players=[0,1])
        self.run_phase("review")
        revised = self.receipts()
        self.assertNotIn("验证图", self.chat.call_args.kwargs["messages"][-1]["content"])
        self.act("cup_trial", mode="validation")
        self.restart()
        with patch.object(cup_practice, "_play", wraps=cup_practice._play) as games:
            self.run_phase("review")
        self.assertEqual(games.call_count, 12)
        self.assertEqual(self.receipts(), revised)
        for p in self.data()["players"]:
            reports = p["trial"]["validation"]
            self.assertEqual(len(reports), 6)
            for j in range(0,6,2):
                self.assertEqual(reports[j], reports[j+1])
            self.assertEqual(len({r["seed"] for r in reports}), 3)
            self.assertFalse({r["seed"] for r in reports} & {r["seed"] for r in p["trial"]["reports"]})
            self.assertNotIn("selected", p["trial"])
        self.assertNotIn("selected", json.dumps(self.data(False)))
        self.assertNotIn('"report"', json.dumps(self.data(False)))
        with self.assertRaises(ValueError):
            self.act("cup_trial", mode="validation")
        for bad in ([0,0], [0,9], [False], "0", [0,2**80]):
            with self.assertRaises(ValueError):
                self.act("cup_start", drafts=bad)
            self.assertEqual(self.receipts(), revised)
        self.act("cup_start", drafts=[0])
        self.restart()
        self.assertEqual(self.receipts(), [originals[0], revised[1]])
        self.assertEqual([p["trial"]["selected"] for p in self.data()["players"]], ["draft","revision"])
        self.cups._run(self.cid,self.pool)
        self.assertEqual(self.data()["done"], 2)
        self.assertEqual(self.chat.call_count, 4)

    @unittest.skipUnless(HAS_JS, "Needs tank sandbox")
    def test_live_trial_turns_and_queued_players_with_one_real_worker(self):
        self.drafts()
        self.act("cup_trial")
        self.cups.active = self.cid
        with self.manager.db:
            maps = [ricochet.create(seed, "AB", 3) for seed in (25, 32)]
            self.manager.db.execute("UPDATE cup_preparation SET openings=?",
                                    (zlib.compress(json.dumps(maps).encode()),))
        with cup_pool.open_pool(1) as pool:
            task = self.pool.submit(self.cups._run, self.cid, pool)
            seen = False
            deadline = time.monotonic() + 20
            while not task.done() and time.monotonic() < deadline:
                a, b = [player["trial"] for player in self.data(False)["players"]]
                if a.get("turn", 0) > 0:
                    self.assertNotIn("turn", b)
                    seen = True
                    break
                time.sleep(.01)
            task.result(timeout=20)
            self.assertTrue(seen)
            self.assertFalse(self.cups.trial_live)
            self.assertTrue(all("turn" not in p["trial"] for p in self.data()["players"]))
            self.act("cup_start")
            self.cups._run(self.cid, pool)
            self.assertEqual(self.data()["done"], 2)
            self.assertFalse(any(g["fault"] for g in self.data()["games"]))
            self.assertEqual(self.chat.call_count, 2)

    def test_manual_stops_reports_and_freeze(self):
        self.drafts()
        self.restart()
        before = self.receipts()
        self.assertEqual(self.chat.call_count, 2)
        for action in ("cup_resume", "cup_revise"):
            with self.assertRaises(ValueError):
                self.act(action, players=[0])
        self.act("cup_trial")
        for action in ("cup_trial", "cup_start", "cup_revise"):
            with self.assertRaises(ValueError):
                self.act(action, players=[0])
        self.run_phase("review")
        opening = self.manager.db.execute("SELECT openings FROM cup_preparation").fetchone()[0]
        games = cup_practice.schedule(opening)
        maps = [s for s, _, _ in games]
        self.assertEqual([style for _, _, style in games], ["Astra V3"] * 6)
        self.assertEqual(len({json.dumps(m["walls"]) for m in maps}), 6)
        self.assertEqual([m["drill"] for m in maps], ["开阔地", "窄道", "多掩体", "迷宫", "长廊", "密墙"])
        self.assertEqual(len({932142, *[s["seed"] for s in maps]}), 7)
        self.assertTrue(all((s["max_bounces"], s["shell_speed"], s["speed_cap"]) == (8, 2.4, 4.4) for s in maps))
        data = self.data()
        for p in data["players"]:
            self.assertEqual([r["seat"] for r in p["trial"]["reports"]], ["A", "B"] * 3)
        self.assertEqual(data["preparation"]["trialCount"], 6)
        self.assertEqual(data["players"][0]["trial"]["reports"], data["players"][1]["trial"]["reports"])
        public = json.dumps(self.data(False))
        for label in ('"report"', '"approach"', '"evaded"', "demo|", "function decide", "memory"):
            self.assertNotIn(label, public)
        for players in ([], [False], [0, 0], [1, 4], 1):
            with self.assertRaises(ValueError):
                self.act("cup_revise", players=players)
        self.assertEqual(self.chat.call_count, 2)
        self.chat.return_value = (CODE + " // revised", USAGE)
        self.act("cup_revise", players=[1])
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[1])
        self.run_phase("review")
        self.assertEqual(self.chat.call_count, 3)
        calls = self.chat.call_args_list
        messages = calls[-1].kwargs["messages"]
        self.assertEqual(messages[-2]["content"], CODE)
        for text in ("6局", "开火率", "有效移动率", "主动接近率", "避旧弹", "反弹", "仅此一次"):
            self.assertIn(text, messages[-1]["content"])
        self.assertIn("Astra V3", messages[-1]["content"])
        self.assertNotIn("三种本地陪练", messages[-1]["content"])
        for r in data["players"][1]["trial"]["reports"]:
            self.assertIn(r["report"], messages[-1]["content"])
        after = self.receipts()
        self.assertEqual(before[0], after[0])
        self.assertNotEqual(before[1], after[1])
        trial = self.data()["players"][1]["trial"]
        self.assertEqual(trial["revision"], "changed")
        self.assertEqual(trial["reports"], data["players"][1]["trial"]["reports"])
        self.assertEqual(trial["retest"], trial["reports"])
        self.assertNotIn("retest", self.data()["players"][0]["trial"])
        self.assertNotIn('"report"', json.dumps(self.data(False)))
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[0, 1])
        self.assertEqual(self.data()["players"][0]["trial"]["revision"], "")
        with self.assertRaises(ValueError):
            self.act("cup_start", version=1)
        self.restart()
        self.act("cup_start")
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[0])
        program.execute.reset_mock()
        self.cups._run(self.cid, self.pool)
        self.assertEqual({c.args[0] for c in program.execute.call_args_list}, {CODE, CODE+" // revised"})
        self.assertEqual(self.data()["done"], 2)
        self.assertEqual(self.receipts(), after)
        self.assertEqual(self.chat.call_count, 3)
        audit = usage_audit.batch({"tank": (self.manager.db, self.manager.lock)})
        self.assertEqual((len(audit["rows"]), sum(r[7]+r[8] for r in audit["rows"])), (3, 390))
        for action in ("cup_revise", "cup_start", "cup_trial"):
            with self.assertRaises(ValueError):
                self.act(action, players=[0])

    def test_bad_revisions_cost_one_attempt_and_keep_drafts(self):
        self.trial()
        before = self.receipts()
        def invalid(*args, **kw):
            raise program.ScriptError("策略执行失败")
        program.execute.side_effect = invalid
        self.act("cup_revise", players=[0])
        self.run_phase("review")
        self.chat.side_effect = TimeoutError()
        self.act("cup_revise", players=[1])
        self.run_phase("review")
        self.assertEqual(self.receipts(), before)
        self.assertEqual(self.chat.call_count, 4)
        for p in self.data()["players"]:
            self.assertEqual((p["trial"]["revision"], p["attempts"]), ("fallback", 2))
            self.assertTrue(p["trial"]["error"])
        self.assertNotIn("error", self.data(False)["players"][0]["trial"])
        self.assertEqual(len(usage_audit.batch({"tank": (self.manager.db, self.manager.lock)})["rows"]), 4)

    def test_interrupted_revision_is_not_sent_again(self):
        self.trial()
        before = self.receipts()
        self.act("cup_revise", players=[0, 1])
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_trials SET revision='sending' WHERE player=0")
        self.restart()
        self.manager.start()
        self.assertEqual(self.data()["status"], "waiting")
        self.assertEqual(self.receipts(), before)
        self.assertEqual([p["trial"]["revision"] for p in self.data()["players"]], ["fallback"]*2)
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[0])
        self.assertEqual(self.chat.call_count, 2)

    def test_local_resume_and_direct_start(self):
        self.drafts()
        self.act("cup_trial")
        original = cup_practice._play
        def pause(*args):
            with self.manager.lock:
                if self.cups._running(self.cid):
                    self.act("cup_pause")
            return original(*args)
        with patch.object(cup_practice, "_play", side_effect=pause):
            self.cups._run(self.cid, self.pool)
        self.assertEqual(self.data()["status"], "paused")
        self.restart()
        self.act("cup_resume")
        self.run_phase("review")
        for p in self.data()["players"]:
            self.assertEqual([r["seat"] for r in p["trial"]["reports"]], ["A", "B"] * 3)
        self.assertEqual(self.chat.call_count, 2)
        self.drafts()
        self.act("cup_start")
        self.cups._run(self.cid, self.pool)
        self.assertEqual(self.data()["done"], 2)
        self.assertEqual(self.chat.call_count, 4)

    def test_preexisting_draft_keeps_its_original_format_and_rules(self):
        self.drafts()
        saved = self.receipts()
        openings = [ricochet.create(n, "AB", 80) for n in (932143, 636631)]
        for state in openings:
            state.update(shell_speed=2.4, speed_cap=4.4, max_bounces=8)
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_preparation SET openings=?",
                                    (zlib.compress(json.dumps(openings).encode()),))
            cup_practice.recover(self.manager.db)
            cup_practice.recover(self.manager.db)
        self.assertEqual(self.data()["preparation"], dict(stage="draft", version=0, trialCount=2))
        self.assertEqual(self.receipts(), saved)
        self.assertEqual(self.chat.call_count, 2)
        self.assertFalse(self.manager.db.execute("SELECT 1 FROM cup_trials").fetchone())
        games = cup_practice.schedule(self.manager.db.execute("SELECT openings FROM cup_preparation").fetchone()[0])
        self.assertTrue(all(s["seed"] != 932142 and s["max_bounces"] == 8 and s["shell_speed"] == 2.4
                            for s, _, _ in games))

    def test_old_supervisor_can_spawn_a_new_worker(self):
        game = cup_practice._play(ricochet.create(25, "AB", 80), "A", CODE, cups._turn)
        self.assertEqual(game["seat"], "A")
        self.assertNotIn("style", game)
        self.chat.assert_not_called()

    def test_two_trial_legacy_cup_survives_upgrade(self):
        self.drafts()
        openings = [ricochet.create(n, "AB", 80) for n in (25, 32)]
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_preparation SET openings=?",
                                    (zlib.compress(json.dumps(openings).encode()),))
        self.act("cup_trial")
        self.restart()
        with self.manager.db:
            cup_practice.recover(self.manager.db)
        self.assertEqual(self.data()["preparation"]["trialCount"], 2)
        self.run_phase("review")
        for p in self.data()["players"]:
            self.assertEqual([r["seat"] for r in p["trial"]["reports"]], ["A", "B"])
            self.assertNotIn("style", p["trial"]["reports"][0])
        self.act("cup_revise", players=[1])
        self.run_phase("review")
        self.assertEqual(self.chat.call_count, 3)
        self.assertIn("同一个本地陪练", self.chat.call_args.kwargs["messages"][-1]["content"])

    def test_partial_reports_cannot_spend_or_repeat_completed_games(self):
        self.trial()
        saved = self.data()["players"][0]["trial"]["reports"]
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_trials SET reports=? WHERE player=0", (json.dumps(saved[:2]),))
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[1, 0])
        self.assertEqual(self.data()["players"][1]["trial"]["revision"], "")
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_preparation SET stage='testing'")
            self.manager.db.execute("UPDATE tank_cups SET status='paused'")
        self.restart()
        self.act("cup_resume")
        with patch.object(cup_practice, "_play", wraps=cup_practice._play) as play:
            self.run_phase("review")
        self.assertEqual(play.call_count, 4)
        self.assertEqual(self.data()["players"][0]["trial"]["reports"], saved)
        self.assertEqual(self.chat.call_count, 2)

    def test_practice_fails_locally_without_request_or_leaking_partner(self):
        self.drafts()
        def decide(code, view, **kwargs):
            if code == CODE:
                raise program.ScriptError("invalid")
            return dict(move=None, aim=0, fire=False)
        program.execute.side_effect = decide
        self.act("cup_trial")
        self.run_phase("review")
        self.assertEqual(self.chat.call_count, 2)
        reports = self.data()["players"][0]["trial"]["reports"]
        self.assertEqual(len(reports), 6)
        summary = cup_drills.feedback(reports)
        self.assertIn("执行失败6", summary)
        self.assertNotIn("function decide", summary)
        self.assertNotIn("inf", summary)
        self.assertIn("无有效回合", summary)

    def test_three_mirrored_legacy_maps_stay_on_their_original_workflow(self):
        self.drafts()
        maps = [dict(style=k, opening=ricochet.create(i, "AB", 80))
                for i,k in enumerate(cup_drills.PARTNERS)]
        with self.manager.db:
            self.manager.db.execute("UPDATE cup_preparation SET openings=?",
                                    (zlib.compress(json.dumps(maps).encode()),))
            cup_practice.recover(self.manager.db)
        self.act("cup_trial")
        self.run_phase("review")
        self.chat.return_value = (CODE + " // changed", USAGE)
        self.act("cup_revise", players=[0])
        self.run_phase("review")
        data = self.data()
        self.assertNotIn("retest", data["preparation"])
        trial = data["players"][0]["trial"]
        self.assertEqual([r["seed"] for r in trial["reports"]], [0, 0, 1, 1, 2, 2])
        self.assertNotIn("retest", trial)

    def test_retest_resumes_without_reauthoring_or_replaying_the_first_batch(self):
        self.trial()
        self.chat.return_value = (CODE + " // changed", USAGE)
        self.act("cup_revise", players=[0])
        original = cup_practice._play
        def pause(*args):
            self.act("cup_pause")
            return original(*args)
        with patch.object(cup_practice, "_play", side_effect=pause):
            self.cups._run(self.cid, self.pool)
        data = self.data()
        self.assertEqual(data["preparation"]["stage"], "retesting")
        self.assertEqual(data["status"], "paused")
        self.assertEqual(len(data["players"][0]["trial"]["retest"]), 1)
        for action in ("cup_start", "cup_revise", "cup_trial"):
            with self.assertRaises(ValueError):
                self.act(action, players=[1])
        self.restart()
        with self.manager.db:
            cup_practice.recover(self.manager.db)
        self.act("cup_resume")
        with patch.object(cup_practice, "_play", wraps=original) as play:
            self.run_phase("review")
            self.assertEqual(play.call_count, 5)
        self.assertEqual(self.chat.call_count, 3)
        saved = self.data()["players"][0]["trial"]
        self.act("cup_revise", players=[1])
        with patch.object(cup_practice, "_play", wraps=original) as play:
            self.run_phase("review")
            self.assertEqual(play.call_count, 6)
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(self.data()["players"][0]["trial"], saved)
        self.assertEqual(len(self.data()["players"][1]["trial"]["retest"]), 6)

    def test_restart_after_receipt_recovers_only_local_work(self):
        self.trial()
        self.chat.return_value = (CODE + " // accepted", USAGE)
        self.act("cup_revise", players=[0])
        self.cups._write(self.cid, revising=True)
        self.restart()
        with self.manager.db:
            cup_practice.recover(self.manager.db)
        self.assertEqual(self.data()["preparation"]["stage"], "retesting")
        self.run_phase("review")
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(len(self.data()["players"][0]["trial"]["retest"]), 6)

    def test_bad_trial_actions_are_private_and_retest_does_not_pick_a_winner(self):
        self.drafts()
        def decide(code, view, **kwargs):
            if code.startswith(CODE) and not kwargs.get("checking"):
                raise program.ScriptError("策略返回了无效指令", "返回值 aim 必须是 0..359 的整数，实际为 20.25")
            return dict(move=None, aim=0, fire=False)
        program.execute.side_effect = decide
        self.act("cup_trial")
        self.run_phase("review")
        before = self.receipts()
        self.chat.return_value = (CODE + " // unchanged behaviour", USAGE)
        self.act("cup_revise", players=[0])
        self.run_phase("review")
        feedback = self.chat.call_args.kwargs["messages"][-1]["content"]
        for word in ("第1回合", "20.25", "开阔地", "密墙", "连续受阻", "最长停滞"):
            self.assertIn(word, feedback)
        self.assertNotIn("20.25", json.dumps(self.data(False)))
        self.assertTrue(all(r["outcome"] == "执行失败" for r in self.data()["players"][0]["trial"]["retest"]))
        self.assertNotEqual(self.receipts()[0], before[0])
        self.assertEqual(self.chat.call_count, 3)
        self.chat.return_value = (CODE, USAGE)
        self.act("cup_revise", players=[1])
        self.run_phase("review")
        trial = self.data()["players"][1]["trial"]
        self.assertEqual(trial["revision"], "kept")
        self.assertNotIn("retest", trial)
        self.assertEqual(self.chat.call_count, 4)
