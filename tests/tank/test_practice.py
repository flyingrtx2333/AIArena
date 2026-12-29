"""Manual tournament practice, metering and restart boundaries."""
import json
import zlib
from unittest.mock import patch

from aiarena.models import usage_audit
from games.tank import cup_practice, program
from tests.tank.test_cups import CODE, CupFixture, USAGE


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
        maps = json.loads(zlib.decompress(opening))
        self.assertEqual(len({932142, *[s["seed"] for s in maps]}), 3)
        self.assertTrue(all((s["max_bounces"], s["shell_speed"], s["speed_cap"]) == (8, 2.4, 4.4) for s in maps))
        data = self.data()
        for p in data["players"]:
            self.assertEqual([r["seat"] for r in p["trial"]["reports"]], ["A", "B"])
        public = json.dumps(self.data(False))
        for label in ('"report"', "demo|", "function decide", "memory"):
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
        for r in data["players"][1]["trial"]["reports"]:
            self.assertIn(r["report"], messages[-1]["content"])
        after = self.receipts()
        self.assertEqual(before[0], after[0])
        self.assertNotEqual(before[1], after[1])
        self.assertEqual(self.data()["players"][1]["trial"]["revision"], "changed")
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
            self.assertEqual([r["seat"] for r in p["trial"]["reports"]], ["A", "B"])
        self.assertEqual(self.chat.call_count, 2)
        self.drafts()
        self.act("cup_start")
        self.cups._run(self.cid, self.pool)
        self.assertEqual(self.data()["done"], 2)
        self.assertEqual(self.chat.call_count, 4)
