import copy
import json
import os
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from checks.test_mafia_players import game, hear, settle
from games.mafia import forum, player, recovery, room

PRIMARY, BACKUP, THIRD, *_ = recovery.POOL
FAILED = {"failed": "service", "failure_kind": "timeout"}


def reject(st, slot, answers=None):
    answers = {} if answers is None else answers
    task = room.pending(st, answers)[slot]
    room.accept(st, answers, slot, task, PRIMARY, None, FAILED)
    return answers


class RecoveryTest(unittest.TestCase):
    def test_fresh_request_for_same_seat_and_authorized_routes_only(self):
        st = game(phase="day_vote")
        st["_agency"]["minds"] = {"A":{"plan":"MINE"}, "B":{"plan":"OTHER"}}
        models = {"A":PRIMARY, "B":BACKUP}
        available = [PRIMARY, BACKUP, "openai|unapproved"]
        jobs = {"A":room.pending(st,{})["A"]}
        reject(st,"A")
        self.assertEqual(recovery.plan(st,jobs,models,available)[0],models)
        reject(st,"A")
        restored = json.loads(json.dumps(st))
        answers = {"B":{"target":"D","reason":"SEALED"}}
        with patch("aiarena.models.connections.token_for",return_value=""), patch("aiarena.models.connections.call") as send:
            send.return_value = {"choices":[{"finish_reason":"stop","message":{
                "content":'{"target":"B","mind":{"plan":"NEXT"}}'}}]}
            [(k, move, row)] = room.batch(restored,jobs,models,available,room.bot,current=lambda:True)
            self.assertEqual(row["model"], BACKUP)
            self.assertEqual(row["seat"], "A")
            prompt = str(send.call_args.args[2]["messages"])
            self.assertIn("MINE", prompt)
            self.assertNotIn("OTHER", prompt)
            self.assertNotIn("SEALED",prompt)
            self.assertNotIn("NEXT",str(row))
        room.accept(restored,answers,k,jobs[k],PRIMARY,move,row)
        self.assertEqual(answers["A"]["target"], "B")
        self.assertEqual(answers["B"]["reason"], "SEALED")
        self.assertEqual(answers["A"]["_mind"], {"plan":"NEXT"})
        self.assertEqual(recovery.plan(restored,jobs,models,available)[0],models)
        for n in range(12):
            self.assertEqual(recovery.route("local", {"failures":n},available), "local")
            self.assertIn(recovery.route(PRIMARY,{"failures":n},available),(PRIMARY,BACKUP))
        self.assertEqual(recovery.route(PRIMARY,{},[BACKUP]),BACKUP)
        self.assertEqual(recovery.route(PRIMARY,{},[]),PRIMARY)

    def test_migrate_stuck_cloud_speech_and_return_to_original_after_one_action(self):
        st = game()
        st["_agency"]["floor"] = forum.floor(st)
        lite = "flyingrtx|volcengine_ark:doubao-seed-2-1-lite-260915"
        available = [lite, PRIMARY, "custom|unapproved"]
        models = {"A": lite}
        tasks = room.pending(st, {})
        slot, task = next(iter(tasks.items()))
        st["_agency"]["retry"] = {"day_speech/A/A/base": {
            "original": lite, "after":time.time()+30, "failures":21}}
        self.assertEqual(recovery.plan(st, tasks, models, available), ({"A":PRIMARY},{"A":0}))
        self.assertEqual(recovery.status(st,tasks,models,available,"A")["seat"], "A")
        self.assertIsNone(recovery.status(st,{},models,available,"A"))
        room.accept(st, {}, slot, task, lite, None, FAILED)
        for n in range(12):
            got = recovery.route(lite, {"failures":n}, available)
            self.assertEqual(got, lite if n < 2 or n % 2 else PRIMARY)
        answers = {}
        room.accept(st, answers, slot, task, lite, {"speech":"我来说。"}, {"model":PRIMARY})
        self.assertEqual(recovery.plan(st,tasks,models,available)[0], models)
        nxt = room.resolve(st,answers)
        self.assertTrue(nxt["log"][-1]["assisted"])
        self.assertEqual(nxt["log"][-1]["seat"], "A")
        self.assertEqual(nxt["log"][-1]["text"], "我来说。")

    def test_rotates_after_failed_repairs_and_preserves_every_required_action(self):
        for kind in ("signup","day_vote","whisper","night","hunter_shot","badge"):
            st = game(phase="night")
            task = ("A", kind, {})
            slot = "shot" if kind=="hunter_shot" else "A"
            answers = {"D":{"target":"B"}}
            for i in range(3):
                room.accept(st,answers,slot,task,PRIMARY,None,dict(FAILED,attempts=[FAILED]))
                self.assertEqual(answers,{"D":{"target":"B"}})
                routes, delays = recovery.plan(st,{slot:task},{"A":PRIMARY},[PRIMARY,BACKUP,THIRD])
                self.assertEqual(routes["A"],[BACKUP, THIRD, PRIMARY][i])
                self.assertGreater(delays[slot],0)
            room.accept(st,answers,slot,task,PRIMARY,{"target":"C"},None)
            self.assertEqual(answers[slot],{"target":"C"})
            self.assertNotIn("retry",st["_agency"])

    def test_floor_postponed_once_and_granted_interrupt_protected(self):
        st = game()
        before = copy.deepcopy(st["log"])
        reject(st,"A")
        self.assertEqual(st["log"],before)
        self.assertEqual(forum.next_speaker(st),("B","base"))
        self.assertEqual(forum.floor(st)["base"][-1],"A")
        st = hear(settle(st,{"B":{"speech":"等等"}}),D={"request":True})
        self.assertEqual(tuple(forum.next_speaker(st)),("D","interrupt"))
        remaining = forum.floor(st)["remaining"]
        reject(st,"D")
        self.assertEqual(forum.next_speaker(st),("C","base"))
        st = hear(settle(st,{"C":{"speech":"我想听D说"}}),E={"request":True})
        self.assertEqual(forum.floor(st)["remaining"], remaining)
        self.assertEqual(tuple(forum.next_speaker(st)),("D","interrupt"))
        task = room.pending(st,{})["D"]
        answers = {}
        room.accept(st,answers,"D",task,PRIMARY,{"speech":"确实如此"},None)
        room.resolve(st,answers)
        self.assertEqual(forum.floor(st)["remaining"],remaining-1)
        self.assertEqual(st["log"][-1]["text"],"确实如此")
        self.assertTrue(st["log"][-1]["interrupt"])

    def test_new_speech_and_catchup_run_together_and_preserve_bid_and_memory(self):
        st = settle(game(),{"A":{"speech":"你怎么看"}})
        answers = {s:{"request":False} for s in "BCEF"}
        reject(st,"D",answers)
        room.resolve(st,answers)
        self.assertNotIn("D", st["_agency"]["minds"])
        jobs = room.pending(st,{})
        self.assertEqual(set(jobs),{"D","B"})
        self.assertTrue(jobs["D"][2]["catchup"])
        answers = {}
        reaction = {"request":True, "_mind":{"remember":"PRIVATE"}, "_seen":len(player.visible(st,"D")),
                    "expression":"doubt"}
        room.accept(st,answers,"D",jobs["D"],PRIMARY,reaction,None)
        self.assertEqual(forum.next_speaker(st),("B","base"))
        room.accept(st,answers,"B",jobs["B"],PRIMARY,{"speech":"我先说"},None)
        room.resolve(st,answers)
        self.assertEqual(st["log"][-2]["reactions"]["D"]["expression"],"doubt")
        self.assertEqual(st["log"][-1]["seat"],"B")
        self.assertEqual(st["_agency"]["minds"]["D"]["events"][0]["note"],"PRIVATE")
        self.assertNotIn("PRIVATE",str(room.view(st,"A")))
        self.assertEqual(tuple(forum.next_speaker(st)),("D","interrupt"))
        self.assertNotIn("retry",st["_agency"])

    def test_speaker_never_waits_for_hung_background_and_unread_events_merge(self):
        st = settle(game(),{"A":{"speech":"上一句"}})
        room.resolve(st,reject(st,"D",{s:{"request":False} for s in "BCEF"}))
        jobs = room.pending(st,{})
        started, gate, done = threading.Event(), threading.Event(), threading.Event()
        def decide(task):
            if task[1]=="listen":
                started.set()
                gate.wait(2)
                done.set()
                return {"request":True},None
            started.wait(1)
            return {"speech":"下一句"},None
        try:
            [(k,move,_)] = room.collect(jobs,dict.fromkeys("BD",PRIMARY),decide)
            self.assertFalse(done.is_set())
            self.assertEqual(k,"B")
            room.resolve(st,{k:move})
        finally:
            gate.set()
        self.assertTrue(done.wait(1))
        self.assertNotIn("D",st["_agency"]["minds"])
        prompt = player.prompt(st,"D","listen",room.pending(st,{})["D"][2])
        self.assertIn("上一句",prompt)
        self.assertIn("下一句",prompt)
        self.assertFalse(forum.floor(st)["queue"])

    def test_site_owner_replaces_live_speaker_and_late_reply_is_discarded(self):
        from games.mafia import runner
        with tempfile.TemporaryDirectory() as td, patch.dict(os.environ,{"ORBIT_MAFIA_DB":td+"/live.db"}), \
                patch.dict(runner.MODELS,{PRIMARY:"one",BACKUP:"two"},clear=True):
            m = runner.MafiaManager()
            self.addCleanup(m.db.close)
            models = dict.fromkeys("ABCDEF",PRIMARY)
            mid = m.create(4041,models)
            st = game()
            forum.enable(st,models)
            st["_agency"]["floor"] = dict(forum.floor(st),base=["A"])
            reject(st,"A")
            m.status.update(running=True,busy=True)
            seen = []
            def ask(snapshot,task,routes,**kwargs):
                seat,kind,_ = task
                if kind == "listen":
                    return {"request":False},None
                seen.append((seat,routes[seat]))
                if routes[seat] == PRIMARY:
                    info = m.status_payload()["recovery"]
                    request = dict(action="seat_model",id=mid,model=BACKUP,seat="A",repair=info["ticket"])
                    for change in [dict(seat="B"),dict(repair="expired"),dict(model=PRIMARY)]:
                        with self.assertRaises(ValueError):
                            m.control(dict(request,**change))
                    m.control(request)
                    self.assertFalse(kwargs["can_retry"]())
                    with self.assertRaises(ValueError):
                        m.control(request)
                    return {"speech":"LATE"},None
                return {"speech":"NEW"},None
            with patch.object(room,"bot",side_effect=ask):
                nxt,_ = m._advance(mid,st,models,lambda *a:None,available=runner.MODELS)
            self.assertTrue(m.status["running"])
            self.assertFalse(m.status.get("recovery"))
            self.assertEqual(seen,[("A",PRIMARY),("A",BACKUP)])
            self.assertEqual(nxt["_cast"],st["_cast"])
            self.assertEqual([r["text"] for r in nxt["log"] if r["type"]=="speech"],["NEW"])
            cfg = m.match_info(mid)["config"]
            self.assertEqual(cfg["models"],dict(models,A=BACKUP))
            self.assertEqual(cfg["cast_models"],models)

    def test_blackout_resumes_without_touching_other_sealed_votes(self):
        from games.mafia.runner import MafiaManager
        with tempfile.TemporaryDirectory() as td, patch.dict(os.environ,{"ORBIT_MAFIA_DB":td+"/vote.db"}):
            m = MafiaManager()
            try:
                models = dict.fromkeys("ABCDEF",PRIMARY)
                mid = m.create(4041,models)
                st = game(phase="day_vote")
                m.status["running"]=True
                available = {}
                def recover():
                    time.sleep(.12)
                    available[BACKUP] = "enabled"
                seen = []
                def answer(snapshot,task,routes,**kwargs):
                    seat,kind,_ = task
                    self.assertEqual(routes[seat],BACKUP)
                    if kind=="listen":
                        return {"request":False},None
                    seen.append(seat)
                    return {"target":"A" if seat!="A" else "B"},None
                worker=threading.Thread(target=recover)
                worker.start()
                with patch.object(room,"bot",side_effect=answer),patch.object(room.ai,"choose_heuristic",side_effect=AssertionError):
                    result,_=m._advance(mid,st,models,lambda *a:None,available=available)
                worker.join()
                self.assertEqual(sorted(seen),list("ABCDEF"))
                self.assertTrue(m.status["running"])
                self.assertFalse(result["players"]["A"]["alive"])
                self.assertFalse(any("未收到" in r["text"] for r in result["log"]))
            finally:
                m.db.close()

    def test_private_room_reopens_an_old_missing_ballot_then_saves_only_the_live_reply(self):
        from games.mafia import multiplayer as council_table
        from aiarena.rooms import service as rooms
        app = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(app.db.close)
        st = game(phase="day_vote")
        st["_agency"]["humans"] = ["A"]
        ballots = {s:{"target":"A","reason":"SEALED"} for s in "CDEF"}
        table = dict(id="table",ticket="one",phase="playing",game="mafia",
                     models=dict.fromkeys("ABCDEF",PRIMARY),
                     members={"A":{"id":"owner","name":"玩家","ready":True}},
                     state=st,answers={**ballots,"B":{"target":"abstain","_missed":True}},paused=False)
        app.workers.add("table")
        app._save(table)
        received = []
        def ask(snapshot, task, routes, **kwargs):
            received.append(routes["B"])
            self.assertEqual(task[0],"B")
            if routes["B"] == PRIMARY:
                return {},dict(FAILED)
            return {"target":"D","reason":"PRIVATE"},None
        with patch.dict(rooms.MODELS,{PRIMARY:"a",BACKUP:"b"},clear=True), patch.object(room,"bot",side_effect=ask):
            for _ in range(3):
                table = app._load("table")
                council_table._council_batch(app, table,rooms._tasks(table),rooms._desk(table))
                saved = app._load("table")
                self.assertFalse(saved["paused"])
                self.assertEqual(saved["ticket"], "one")
                self.assertEqual(saved["models"]["B"], PRIMARY)
                self.assertEqual({s:saved["answers"][s] for s in ballots},ballots)
                view = rooms._view(saved,"A")
                self.assertNotIn("SEALED",str(view))
                self.assertNotIn("PRIVATE",str(view))
                self.assertNotIn("thinking",view)
                self.assertEqual(view["prompt"]["ticket"],"oneA")
            self.assertEqual(received,[PRIMARY,PRIMARY,BACKUP])
            self.assertNotIn("recovering",view)
            self.assertEqual(saved["answers"]["B"]["target"],"D")
            self.assertEqual(list(rooms._tasks(saved)),["A"])

    def test_reset_during_recovery_cannot_write_a_stale_move(self):
        from games.mafia import multiplayer as council_table
        from aiarena.rooms import service as rooms
        app = rooms.Rooms(":memory:",pace=0)
        self.addCleanup(app.db.close)
        table = dict(id="old",ticket="old",phase="playing",game="mafia",
                     models=dict.fromkeys("ABCDEF",PRIMARY),members={},state=game(),answers={},paused=False)
        app.workers.add("old")
        app._save(table)
        def reset(*args,**kwargs):
            with app.lock:
                new = app._load("old")
                new["ticket"]="new"
                rooms._lobby(new)
                app._save(new)
            return {"speech":"LATE"},None
        with patch.dict(rooms.MODELS,{PRIMARY:"test"}), patch.object(room,"bot",side_effect=reset):
            council_table._council_batch(app, table,rooms._tasks(table),rooms._desk(table))
        latest = app._load("old")
        self.assertEqual(latest["ticket"],"new")
        self.assertEqual(latest["answers"],{})
        self.assertFalse(latest["paused"])
