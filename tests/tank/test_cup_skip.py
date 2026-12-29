"""Removing an entrant must neither block the remaining authors nor rebill them."""

import threading
import time

from aiarena.models import usage_audit
from tests.tank.test_cups import CODE, ROUTES, USAGE, CupFixture


class SkipPlayer(CupFixture):
    def setUp(self):
        super().setUp()
        self.cid = self.cups.create(dict(self.body, models=list(ROUTES), seeds=[11, 13]))

    def state(self):
        return self.cups.detail(self.cid, True)

    def act(self, action, **kwargs):
        body = dict(action=action, cup=self.cid, version=self.state()["preparation"]["version"])
        self.cups.control({**body, **kwargs})

    def until(self, condition):
        end = time.monotonic() + 5
        while time.monotonic() < end:
            if condition(self.state()):
                return
            time.sleep(.01)
        self.fail("tournament did not reach expected state")

    def receipts(self):
        return dict(self.manager.db.execute("SELECT player,receipt FROM cup_players WHERE cup=?", (self.cid,)))

    def test_failure_to_trial_no_regeneration(self):
        self.chat.side_effect = lambda p,t,m,*a,**kw: ("invalid" if "kimi" in m else CODE, USAGE)
        self.cups._run(self.cid, self.pool)
        before = self.receipts()
        self.assertEqual(self.state()["status"], "failed")
        for bad in (True, -1, 3, "1", None):
            with self.assertRaises(ValueError):
                self.act("cup_skip", player=bad)
        self.act("cup_skip", player=1)
        self.assertEqual(self.cups.detail(self.cid, False, after=0)["total"], 4)
        self.restart()
        data = self.state()
        self.assertEqual((data["status"], data["done"]), ("waiting", 0))
        self.assertEqual([p["phase"] for p in data["players"]], ["ready", "skipped", "ready"])
        self.assertEqual({r["id"] for r in data["standings"]}, {0, 2})
        self.assertEqual([(g["number"], g["seed"]) for g in data["games"]],
                         [(1, 11), (2, 11), (3, 13), (4, 13)])
        self.assertTrue(all({g["A"], g["B"]} == {0, 2} for g in data["games"]))
        for action, fields in [("cup_skip", {"player": 1}), ("cup_skip", {"player": 0}),
                               ("cup_trial", {"version": 0}), ("cup_retry", {"player": 1})]:
            with self.assertRaises(ValueError):
                self.act(action, **fields)
        self.act("cup_trial")
        self.cups._run(self.cid, self.pool)
        self.assertEqual(self.receipts(), before)
        self.assertEqual(self.chat.call_count, 3)
        self.assertNotIn("trial", self.state()["players"][1])

    def test_inflight_skip_no_wait_no_late_reentry(self):
        release = threading.Event()
        def author(p,t,m,*a,**kw):
            if "kimi" in m:
                self.assertTrue(release.wait(12))
            return CODE, USAGE
        self.chat.side_effect = author
        self.manager.start()
        try:
            self.until(lambda c: [p["phase"] for p in c["players"]] == ["ready","writing","ready"])
            self.act("cup_skip", player=1)
            self.act("cup_trial")
            self.until(lambda c: c["preparation"]["stage"] == "review")
            self.assertFalse(release.is_set())
            self.assertEqual(self.state()["done"], 0)
            self.act("cup_start")
            self.until(lambda c: c["status"] == "finished")
        finally:
            release.set()
        self.cups.close()
        self.assertEqual(self.state()["done"], 4)
        self.assertEqual(self.state()["players"][1]["phase"], "skipped")
        self.assertIsNone(self.receipts()[1])
        self.assertEqual(self.chat.call_count, 3)
        self.assertEqual(self.manager.db.execute(
            "SELECT count(*),count(program) FROM calls WHERE match_id=? AND seat='2'", (-self.cid,)
        ).fetchone(), (1, 0))
        self.assertEqual(len(usage_audit.batch({"tank": (self.manager.db,self.manager.lock)})["rows"]), 3)

    def test_late_error_cannot_repair_after_skip(self):
        release = threading.Event()
        def author(p,t,m,*a,**kw):
            if "kimi" in m:
                self.assertTrue(release.wait(12))
                raise TimeoutError
            return CODE, USAGE
        self.chat.side_effect = author
        self.manager.start()
        try:
            self.until(lambda c: c["players"][1]["phase"] == "writing")
            self.act("cup_skip", player=1)
            self.until(lambda c: c["status"] == "waiting")
        finally:
            release.set()
        self.cups.close()
        self.assertEqual(self.state()["players"][1]["phase"], "skipped")
        self.assertEqual(self.chat.call_count, 3)

    def test_skip_ready_after_trial_keeps_draft_but_rejects_revisions(self):
        self.cups._run(self.cid, self.pool)
        self.act("cup_trial")
        self.cups._run(self.cid, self.pool)
        before = self.receipts()
        self.act("cup_skip", player=0)
        with self.assertRaises(ValueError):
            self.act("cup_revise", players=[1, 0])
        self.assertEqual(self.state()["players"][1]["trial"]["revision"], "")
        self.assertNotIn("trial", self.state()["players"][0])
        self.assertEqual(self.receipts(), before)
        self.assertEqual(self.chat.call_count, 3)
        self.act("cup_start")
        self.cups._run(self.cid, self.pool)
        self.assertEqual(self.state()["done"], 4)

    def test_skipping_pending_does_not_resume_or_send(self):
        self.act("cup_pause")
        self.act("cup_skip", player=2)
        self.assertEqual(self.state()["status"], "paused")
        self.chat.assert_not_called()
        self.act("cup_resume")
        self.cups._run(self.cid, self.pool)
        self.assertEqual(self.chat.call_count, 2)
        self.assertEqual(self.state()["status"], "waiting")

    def test_frozen_even_before_first_turn(self):
        self.cups._run(self.cid, self.pool)
        self.act("cup_start")
        with self.assertRaises(ValueError):
            self.act("cup_skip", player=1)
        self.assertEqual(self.state()["total"], 12)

    def test_skip_during_revision_does_not_replace_the_draft(self):
        self.cups._run(self.cid, self.pool)
        self.act("cup_trial")
        self.cups._run(self.cid, self.pool)
        before = self.receipts()
        release = threading.Event()
        def revise(*a, **kw):
            self.assertTrue(release.wait(12))
            return CODE + " // late revision", USAGE
        self.chat.side_effect = revise
        self.manager.start()
        self.act("cup_revise", players=[1])
        try:
            self.until(lambda c: c["players"][1]["trial"]["revision"] == "sending")
            self.act("cup_skip", player=1)
            self.until(lambda c: c["status"] == "waiting")
            self.assertEqual(self.state()["preparation"]["stage"], "review")
            self.assertNotIn("trial", self.state()["players"][1])
        finally:
            release.set()
        self.cups.close()
        self.assertEqual(self.chat.call_count, 4)
        self.assertEqual(self.receipts(), before)
        self.assertEqual(self.state()["players"][1]["phase"], "skipped")
