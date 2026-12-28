import copy
import json
import os
import tempfile
import unittest
from unittest.mock import patch

from checks.mafia_fixtures import POOL
from checks.test_mafia_players import game
from games.mafia import engine, forum, room

PRIMARY, BACKUP, THIRD, *_ = POOL
FAILED = {"failed": "service", "failure_kind": "timeout"}


def reject(st, slot, answers=None):
    answers = {} if answers is None else answers
    task = room.pending(st, answers)[slot]
    room.accept(st, answers, slot, task, PRIMARY, None, FAILED)
    return answers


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
        from games.mafia import runner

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
                return '{"target":"A","memo":"SEALED"}', {}

            with patch.object(connections, "chat", side_effect=ask):
                self.assertIsNone(m._advance(mid, st, models, lambda *a: None))
            self.assertFalse(m.status["running"])
            self.assertEqual(len(called), 7)
            work = json.loads(m.db.execute("SELECT value FROM meta WHERE key=?", (f"work:{mid}",)).fetchone()[0])
            self.assertEqual(set(work["answers"]), set("BCDEF"))
            m.status.update(running=True)
            with patch.object(connections, "chat", return_value=('{"target":"B"}', {})) as send:
                result, _ = m._advance(mid, st, models, lambda *a: None)
            send.assert_called_once()
            self.assertNotIn("SEALED", str(send.call_args))
            self.assertFalse(result["players"]["A"]["alive"])
            self.assertNotIn("retry", result["_agency"])
