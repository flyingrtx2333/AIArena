import copy
import json
import os
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from checks.mafia_fixtures import POOL
from checks.test_mafia_players import game
from games.mafia import engine, forum, room, runner

PRIMARY, BACKUP, THIRD, *_ = POOL
FAILED = {"failed": "service", "failure_kind": "timeout"}


def reject(st, slot, answers=None):
    answers = {} if answers is None else answers
    task = room.pending(st, answers)[slot]
    room.accept(st, answers, slot, task, PRIMARY, None, FAILED)
    return answers


class PinnedTableTest(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, ORBIT_MAFIA_DB=folder + "/fixed.db"))
        self.enterContext(patch.dict(runner.MODELS, {key: key for key in POOL}, clear=True))
        self.models = dict(zip("ABCDEF", POOL))
        self.m = runner.MafiaManager()
        self.addCleanup(self.m.close)
        # A and B are wolves, C is the witch, E is the seer.
        self.mid = self.m.create(5, self.models)
        self.initial = self.m.frame(self.mid, 0)
        self.seen = []
        self.m.start()

    def wait_idle(self):
        end = time.monotonic() + 4
        while time.monotonic() < end:
            with self.m.lock:
                if not self.m.status["running"] and not self.m.status["busy"]:
                    return
            time.sleep(.01)
        self.fail("supervisor did not stop")

    def step(self):
        self.m.control({"action": "step"})
        self.wait_idle()
        return self.m.match_info(self.mid)["latest"]

    def sealed(self):
        with self.m.lock:
            row = self.m.db.execute("SELECT value FROM meta WHERE key=?", (f"work:{self.mid}",)).fetchone()
            return json.loads(row[0])["answers"] if row else {}

    def bot(self, st, task, routes, **kwargs):
        seat, phase, _ = task
        self.seen.append((seat, phase, routes[seat], st["_cast"]))
        if phase == "whisper":
            return {"speech": "A 号，你怎么看？"}, None
        if phase == "night":
            return ({"action": "save"} if seat == "C" else {"target": "A"}), None
        return {"speech": "我相信 GPT。", "thought": "PRIVATE"}, None

    def replace_seat(self, key):
        self.m.control({"action": "seat_model", "seat": "A", "model": key})
        cfg = self.m.match_info(self.mid)["config"]
        self.assertEqual(cfg["models"]["A"], key)
        self.assertEqual(cfg["cast_models"], self.models)
        self.assertEqual(self.m.frame(self.mid, 0), self.initial)
        self.assertEqual(self.m.status_payload()["matches"][0]["names"], self.initial["names"])

    def test_switch_before_start_and_after_failures_restart_and_replay(self):
        self.replace_seat(BACKUP)
        with patch.object(room, "bot", side_effect=lambda st, t, *a, **kw:
                          (None, FAILED) if t[0] == "A" else self.bot(st, t, *a, **kw)):
            self.assertEqual(self.step(), 0)
            self.assertEqual(set(self.sealed()), {"B", "E"})
        self.replace_seat(THIRD)
        self.m.close()
        self.m = runner.MafiaManager()
        self.addCleanup(self.m.close)
        self.m.start()
        with patch.object(room, "bot", side_effect=self.bot):
            self.assertEqual(self.step(), 1, self.m.status)
        self.assertEqual(sum(seat == "E" for seat, *_ in self.seen), 1)
        self.assertIn(("A", "whisper", THIRD), [item[:3] for item in self.seen])
        first = self.m.frame(self.mid, 1)
        self.assertEqual(len(first["state"]["seer_checks"]), 1)
        index = self.m.timeline(self.mid, 1)
        with patch.object(room, "bot", return_value=(None, FAILED)):
            self.assertEqual(self.step(), 1)
            self.assertTrue(self.m.status["error"])
        self.replace_seat(BACKUP)
        with patch.object(room, "bot", side_effect=self.bot):
            self.assertEqual(self.step(), 2)
            self.assertEqual(self.seen[-1][:3], ("A", "day_speech", BACKUP))
            second = self.m.frame(self.mid, 2)
            self.assertEqual(self.step(), 3)
        for *_, cast in self.seen:
            self.assertEqual(cast["names"], self.initial["names"])
            self.assertEqual(cast["actors"], self.initial["actors"])
        self.assertEqual(self.m.frame(self.mid, 1), first)
        self.assertEqual(self.m.frame(self.mid, 2), second)
        self.assertEqual(self.m.timeline(self.mid, 1), index)
        self.assertNotIn("PRIVATE", str(self.m.frame(self.mid, 3)))
        stored = self.m.db.execute("SELECT state FROM frames WHERE match_id=? AND turn=2", (self.mid,)).fetchone()
        self.assertNotIn("log", json.loads(stored[0]))
        self.assertNotIn("PRIVATE", stored[0])

    def test_pause_seals_inflight_whisper_without_resending(self):
        sent, release = threading.Event(), threading.Event()

        def slow(st, task, routes, **kwargs):
            if task[:2] == ("A", "whisper"):
                sent.set()
                if not release.wait(3):
                    raise TimeoutError
            return self.bot(st, task, routes, **kwargs)

        with patch.object(room, "bot", side_effect=slow):
            self.m.control({"action": "step"})
            self.assertTrue(sent.wait(2))
            self.m.control({"action": "pause"})
            time.sleep(.4)  # Cross a full collector polling interval.
            release.set()
            self.wait_idle()
            self.assertEqual(self.m.match_info(self.mid)["latest"], 0)
            self.assertIn("A", self.sealed())
            self.assertEqual(self.step(), 1, self.m.status)
            self.assertEqual(sum(t[:2] == ("A", "whisper") for t in self.seen), 1)


class RecoveryTest(unittest.TestCase):
    def test_failed_wolf_vote_preserves_other_choices_and_delays_witch(self):
        st = engine.standard(4041, engine.default_seats(12))
        models = dict.fromkeys(st["seats"], "openai|test")
        forum.enable(st, models)
        st["_agency"]["agreed"] = True
        wolves = engine.alive_seats(st, role="wolf")
        self.assertEqual(len(wolves), 4)
        (seer,) = engine.alive_seats(st, role="seer")
        answers = {seat: {"target": "pass"} for seat in wolves[1:]}
        answers[seer] = {"target": wolves[0]}
        sealed = copy.deepcopy(answers)
        jobs = room.pending(st, answers)
        self.assertEqual(set(jobs), {wolves[0]})
        with (
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.chat", return_value=("invalid", {"_finish": "stop"})) as chat,
        ):
            [(slot, move, row)] = room.batch(
                st, jobs, models, set(models.values()), room.bot, current=lambda: True
            )
            self.assertTrue(chat.called)
        self.assertIsNone(move)
        room.accept(st, answers, slot, jobs[slot], models[slot], move, row)
        self.assertEqual(answers, sealed)
        self.assertEqual(room.pending(st, answers), jobs)
        room.accept(st, answers, slot, jobs[slot], models[slot], {"target": "pass"}, {})
        self.assertEqual(set(room.pending(st, answers)), set(engine.alive_seats(st, role="witch")))

    def test_site_owner_replaces_live_speaker_and_late_reply_is_discarded(self):
        with (
            tempfile.TemporaryDirectory() as td,
            patch.dict(os.environ, {"ORBIT_MAFIA_DB": td + "/live.db"}),
            patch.dict(runner.MODELS, {PRIMARY: "one", BACKUP: "two"}, clear=True),
        ):
            m = runner.MafiaManager()
            self.addCleanup(m.db.close)
            models = dict.fromkeys("ABCDEF", PRIMARY)
            mid = m.create(4041, models)
            st = game()
            forum.enable(st, models)
            st["_agency"]["floor"] = dict(forum.floor(st), base=["A"])
            reject(st, "A")
            m.status.update(running=True, busy=True)
            seen = []

            def ask(snapshot, task, routes, **kwargs):
                seat, kind, _ = task
                seen.append((seat, routes[seat]))
                if routes[seat] == PRIMARY:
                    info = m.status_payload()["recovery"]
                    request = dict(action="seat_model", id=mid, model=BACKUP, seat="A", repair=info["ticket"])
                    for change in [dict(seat="B"), dict(repair="expired"), dict(model=PRIMARY)]:
                        with self.assertRaises(ValueError):
                            m.control(dict(request, **change))
                    m.control(request)
                    self.assertFalse(kwargs["can_retry"]())
                    with self.assertRaises(ValueError):
                        m.control(request)
                    return {"speech": "LATE"}, None
                return {"speech": "NEW"}, None

            with patch.object(room, "bot", side_effect=ask):
                nxt, _ = m._advance(mid, st, models, lambda *a: None, available=runner.MODELS)
            self.assertTrue(m.status["running"])
            self.assertFalse(m.status.get("recovery"))
            self.assertEqual(seen, [("A", PRIMARY), ("A", BACKUP)])
            self.assertEqual(nxt["_cast"], st["_cast"])
            self.assertEqual([r["text"] for r in nxt["log"] if r["type"] == "speech"], ["NEW"])
            cfg = m.match_info(mid)["config"]
            self.assertEqual(cfg["models"], dict(models, A=BACKUP))
            self.assertEqual(cfg["cast_models"], models)

    def test_reset_during_recovery_cannot_write_a_stale_move(self):
        from aiarena.rooms import service as rooms
        from games.mafia import multiplayer as council_table

        app = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(app.db.close)
        table = dict(
            id="old",
            ticket="old",
            phase="playing",
            game="mafia",
            models=dict.fromkeys("ABCDEF", PRIMARY),
            members={},
            state=game(),
            answers={},
            paused=False,
        )
        app.workers.add("old")
        app._save(table)

        def reset(*args, **kwargs):
            with app.lock:
                new = app._load("old")
                new["ticket"] = "new"
                rooms._lobby(new)
                app._save(new)
            return {"speech": "LATE"}, None

        with patch.dict(rooms.MODELS, {PRIMARY: "test"}), patch.object(room, "bot", side_effect=reset):
            council_table._council_batch(app, table, rooms._tasks(table), rooms._desk(table))
        latest = app._load("old")
        self.assertEqual(latest["ticket"], "new")
        self.assertEqual(latest["answers"], {})
        self.assertFalse(latest["paused"])

    def test_failed_vote_pauses_once_and_resume_only_asks_missing_seat(self):
        from aiarena.models import connections
        from games.mafia.runner import MafiaManager

        with (
            tempfile.TemporaryDirectory() as td,
            patch.dict(os.environ, {"ORBIT_MAFIA_DB": td + "/vote.db"}),
            patch.dict("games.mafia.runner.MODELS", {PRIMARY: "test"}),
            patch.object(connections, "token_for", return_value=""),
        ):
            m = MafiaManager()
            self.addCleanup(m.db.close)
            models = dict.fromkeys("ABCDEF", PRIMARY)
            mid = m.create(4041, models)
            st = game(phase="day_vote")
            m.status.update(running=True)
            called = []

            def ask(*args, **kwargs):
                name = kwargs["messages"][1]["content"].split("你是")[1].split("（")[0]
                called.append(name)
                if name == st["_cast"]["names"]["A"]:
                    return "bad", {}
                return '{"target":"A","thought":"他改了票","memo":"SEALED"}', {}

            with patch.object(connections, "chat", side_effect=ask):
                self.assertIsNone(m._advance(mid, st, models, lambda *a: None))
            self.assertFalse(m.status["running"])
            self.assertEqual(len(called), 7)
            work = json.loads(m.db.execute("SELECT value FROM meta WHERE key=?", (f"work:{mid}",)).fetchone()[0])
            self.assertEqual(set(work["answers"]), set("BCDEF"))
            m.status.update(running=True)
            with patch.object(connections, "chat", return_value=('{"target":"B","thought":"他先提的"}', {})) as send:
                result, _ = m._advance(mid, st, models, lambda *a: None)
            send.assert_called_once()
            self.assertNotIn("SEALED", str(send.call_args))
            self.assertFalse(result["players"]["A"]["alive"])
            self.assertNotIn("retry", result["_agency"])
