"""The same four settled turns survive retries, model changes and restarts."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.models import connections
from games.tank import prompts, ricochet, runner
from tests.tank.test_protocol import reply


class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, ORBIT_TANK_DB=str(Path(tmp) / "tank.db")))
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.models = {"A": "demo|blue", "B": "openai|gpt-6-luna"}

    def manager(self):
        manager = runner.create_manager()
        self.addCleanup(manager.db.close)
        return manager

    def test_history_is_match_scoped_and_identical_after_reopening(self):
        mgr = self.manager()
        mid = mgr.create(5, self.models)
        st = mgr.frame(mid, 0)["state"]
        self.assertNotIn("已结算战报", prompts.build_prompts(st, "A")[1])
        for i in range(1, 7):
            st, _ = ricochet.step(st, {
                "A": dict(move=0, fire=False, radio="秘密台词"),
                "B": dict(fire=False, plan="内部计划"),
            })
            mgr.db.execute("INSERT INTO frames VALUES (?,?,?,?)", (mid, i, json.dumps(st), "[]"))
        other = mgr.create(32, self.models)
        mgr.db.execute("INSERT INTO frames VALUES (?,?,?,?)", (other, 5, "{}", "[]"))
        mgr.db.commit()
        snapshot = json.dumps(st)
        expected = mgr._recent_report(mid, st)
        self.assertEqual([s.split()[0] for s in expected.splitlines()],
                         ["第3回合", "第4回合", "第5回合", "第6回合"])
        self.assertNotIn("秘密", expected)
        self.assertNotIn("内部", expected)
        self.assertIn("B 10.500,6.500原地 停火", expected)
        # Leave a future frame in the DB to exercise historical reads.
        self.assertEqual(len(mgr._recent_report(mid, mgr.frame(mid, 2)["state"]).splitlines()), 2)
        reopened = self.manager()
        with patch.object(connections, "chat", return_value=reply(-1, False)) as chat:
            reopened._collect_turn(mid, st, {"models": self.models})
            self.assertEqual(chat.call_count, 2)
            for req in chat.call_args_list:
                self.assertIn(expected, req.kwargs["messages"][1]["content"])
            reopened._collect_turn(mid, st, {"models": self.models})
            self.assertEqual(chat.call_count, 2)
        self.assertEqual(json.dumps(st), snapshot)
        self.assertNotIn("recent_report", reopened.frame(mid, 6)["state"])

    def test_motion_start_and_endpoint_share_the_same_precision(self):
        st = ricochet.create(5, list("AB"), 80)
        st["tanks"]["A"].update(x=1.204798, y=1.241)
        nxt, _ = ricochet.step(st, {s: dict(fire=False) for s in "AB"})
        self.assertIn("A 1.205,1.241原地 停火", prompts.turn_report(nxt))

    def test_cross_turn_hits_and_eliminated_seats(self):
        st = ricochet.create(5, list("ABCD"), 80)
        st.update(serial=2, shells=[dict(owner="A", id=2, x=9.8, y=6.5, vx=2.6, vy=0, bounces=0)])
        st["walls"] = st["walls"][:4]
        st["tanks"]["D"].update(alive=False, fired=True)
        nxt, _ = ricochet.step(st, {"A": dict(fire=True, move=0, aim=45),
                                    "B": dict(fire=False), "C": dict(fire=False)})
        nxt["tanks"]["C"]["near_miss"] = dict(owner="B", shell_id=1, bounces=1)
        report = prompts.turn_report(nxt)
        self.assertIn("A 1.500,1.500→2.350,1.500 发#3@45°", report)
        self.assertIn("A#2击毁B", report)
        self.assertIn("B#1擦过C", report)
        self.assertNotIn("D ", report)
        self.assertNotIn("B ", prompts.turn_report(ricochet.step(
            nxt, {"A": dict(fire=False), "C": dict(fire=False)})[0]))
