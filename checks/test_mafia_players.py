"""Full offline tables, real provider envelopes and SQLite checkpoints."""

import copy
import json
import os
import random
import tempfile
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.mafia_fixtures import POOL, request, validate
from checks.test_mafia_protocol import reply
from games.mafia import engine, forum, room


def game(size=6, phase="day_speech"):
    st = engine.standard(4041, engine.default_seats(size))
    st["phase"] = phase
    if phase == "day_speech":
        st["remaining_speakers"] = st["seats"][:]
    forum.enable(st, {"A": "openai|test"})
    return st


def accept(st, task, payload):
    seat, phase, extra = task
    result = validate(extra.get("view", st), seat, phase, payload, extra)
    assert result is not None, (task, payload)
    return result


class PlayersTest(unittest.TestCase):
    def test_one_http_request_per_speaker_no_side_calls_on_mentions_or_ballots(self):
        st = game(12)
        models = dict.fromkeys(st["seats"], POOL[1])
        names = st["_cast"]["names"]
        line = "、".join(names.values()) + "，都说说这票怎么投？"
        with (
            patch.object(connections, "token_for", return_value=""),
            patch.object(connections, "call", return_value=reply("speak", {"speech": line})) as send,
        ):
            for index, current in enumerate(st["seats"]):
                jobs = room.pending(st, {})
                self.assertEqual(jobs, {current: (current, "day_speech", {})})
                move, rec = room.bot(st, jobs[current], models)
                self.assertFalse(rec["failed"])
                self.assertEqual(send.call_count, index + 1)
                body = send.call_args.args[2]
                self.assertEqual(body["messages"][1]["content"].count(line), index)
                self.assertFalse(room.pending(st, {current: move}))
                room.resolve(st, {current: move})
            self.assertEqual(st["phase"], "day_vote")
            self.assertEqual(len(st["last_speeches"]), 1)
            self.assertEqual(len([r for r in st["log"] if r["type"] == "speech"]), 12)
            self.assertEqual(send.call_count, 12)
            st = room.resolve(st, {s: {"target": "abstain"} for s in st["seats"]})
            self.assertEqual({t[1] for t in room.pending(st, {}).values()}, {"whisper", "night"})

    def test_live_manager_commits_exactly_one_frame_per_speaker(self):
        from games.mafia.runner import MafiaManager

        models = dict.fromkeys("ABCDEFGHIJKL", POOL[1])
        with (
            tempfile.TemporaryDirectory() as td,
            patch.dict(os.environ, {"ORBIT_MAFIA_DB": td + "/table.db"}),
            patch.dict("games.mafia.runner.MODELS", {POOL[1]: "fixture"}),
            patch.object(connections, "token_for", return_value=""),
            patch.object(
                connections,
                "call",
                return_value=reply(
                    "speak", {"speech": "你这票我不跟。", "memo": "PRIVATE_MEMO", "thought": "PRIVATE_THOUGHT"}
                ),
            ) as send,
        ):
            m = MafiaManager()
            self.addCleanup(m.db.close)
            mid = m.create(7, models)
            st = game(12)
            forum.enable(st, models)
            m.status["running"] = True
            for turn in range(1, 13):
                st, _ = m._advance(mid, st, models, lambda *args: None)
                self.assertEqual(st["turn"], turn)
            self.assertEqual(send.call_count, 12)
            self.assertEqual(st["phase"], "day_vote")
            records = m.db.execute("SELECT thought,response FROM calls WHERE match_id=?", (mid,)).fetchall()
            self.assertEqual(len(records), 12)
            self.assertNotIn("PRIVATE", str(records))
            st.update(result="已结束")
            m.db.execute("INSERT INTO frames VALUES(?,?,?,?)", (mid, 12, json.dumps(st), "[]"))
            self.assertNotIn("PRIVATE", str(m.frame(mid, 12)))

    def test_multi_round_private_pack_can_disagree(self):
        st = game(phase="night")
        pack = engine.alive_seats(st, role="wolf")
        for n in range(1, 4):
            jobs = room.pending(st, {})
            seer, = engine.alive_seats(st, role="seer")
            moves = {}
            if n == 1:
                moves[seer] = accept(st, jobs.pop(seer), {"target": pack[0]})
            self.assertCountEqual(jobs, pack)
            for s, job in jobs.items():
                self.assertEqual(job[2]["round"], n)
                data = {"speech": f"先商量{n}"}
                if n < 3:
                    data["more"] = s == pack[0]
                moves[s] = accept(st, job, data)
            room.resolve(st, moves)
        self.assertEqual({job[1] for job in room.pending(st, {}).values()}, {"night"})
        self.assertNotIn(seer, room.pending(st, {}))
        self.assertEqual(request(st, pack[0], "night").count("先商量"), 6)
        self.assertNotIn("先商量", request(st, engine.alive_seats(st, role="seer")[0], "night"))

    def assert_private_views(self, st):
        for seat, me in st["players"].items():
            agent = engine.agent_view(st, seat)
            human = room.view(st, seat)
            self.assertEqual(human["log"], agent["log"])
            for row in human["log"]:
                if row["secret"] and row["seat"] != seat:
                    self.assertEqual(me["role"], "wolf")
                    self.assertIn(row["type"], ("wolf_chat", "whisper"))
                    if not me["alive"]:
                        self.assertLessEqual(row["turn"], me["death_turn"])
            for other, p in st["players"].items():
                known = other == seat or p.get("revealed") or me["role"] == p["role"] == "wolf"
                self.assertEqual(agent["players"][other]["role"], p["role"] if known else "unknown")
                self.assertEqual(human["players"][other].get("role"), p["role"] if known else None)
            self.assertEqual(agent["seer_checks"], st["seer_checks"] if me["role"] == "seer" else [])
            self.assertEqual(agent["witch_potions"], st["witch_potions"] if me["role"] == "witch" else {})
            self.assertEqual(human["potions"], st["witch_potions"] if me["role"] == "witch" else None)
            self.assertNotIn("_agency", agent)
            self.assertNotIn("_agency", human)
            self.assertNotIn("当时的判断", str(human))
            self.assertNotIn("本人的记录", str(human))

    def test_complete_tables_include_elections_shots_and_secret_ballots(self):
        rng = random.Random(55)
        phases = set()
        for size in (6, 8, 12):
            for seed in range(4):
                st = engine.standard(seed + 1, engine.default_seats(size))
                forum.enable(st, dict.fromkeys(st["seats"], "openai|test"))
                answers = {}
                for _ in range(600):
                    if st["result"]:
                        break
                    self.assert_private_views(st)
                    tasks = room.pending(st, answers)
                    if not tasks:
                        st = room.resolve(st, answers)
                        answers = {}
                        continue
                    for key, task in tasks.items():
                        s, kind, extra = task
                        phases.add(kind)
                        msg = request(extra.get("view", st), s, kind, **extra)
                        self.assertIn("【轮到你行动】", msg)
                        self.assertNotIn("_agency", msg)
                        opts = list(room.prompt(st, task)["choices"])
                        if kind == "day_speech":
                            data = {"speech": "轮到我了"}
                        elif kind == "whisper":
                            data = {"speech": "先商量"}
                            if "more" in opts:
                                data["more"] = rng.random() < 0.3
                        elif kind == "farewell":
                            data = {"pass": True, "speech": ""}
                        elif kind == "direction":
                            data = {"direction": "cw"}
                        elif kind == "signup":
                            data = {"run": s in "ABCD"}
                        elif kind == "night" and st["players"][s]["role"] == "witch":
                            data = {"action": "pass"}
                        else:
                            data = {"target": rng.choice(opts)}
                        data.update(memo="本人的记录" + s, thought="当时的判断" + s)
                        answers[key] = accept(st, task, data)
                self.assertTrue(st["result"], (size, seed, st["phase"]))
                self.assertTrue(st["_agency"]["history"])
                for seat in st["seats"]:
                    self.assertNotIn("当时的判断", str(room.view(st, seat)))
        self.assertEqual(
            phases,
            {
                "signup",
                "whisper",
                "night",
                "day_speech",
                "day_vote",
                "hunter_shot",
                "badge",
                "direction",
                "farewell",
            },
        )

    @patch.dict("games.mafia.runner.MODELS", {"openai|test": "test"})
    def test_partial_ballot_checkpoint_across_restart(self):
        with tempfile.TemporaryDirectory() as td, patch.dict(os.environ, {"ORBIT_MAFIA_DB": td + "/table.db"}):
            from games.mafia.runner import MafiaManager

            models = {s: "openai|test" for s in "ABCDEF"}
            st = game(phase="day_vote")
            m = MafiaManager()
            mid = m.create(4041, models)

            def ask(st, task, models, **options):
                s, kind, _ = task
                if s == "A":
                    # Only the user's explicit pause may leave a decision outstanding.
                    m.control({"action": "pause"})
                    return {}, {"failed": "error", "seat": s, "model": models[s]}
                return {"target": "A", "memo": "PRIVATE"}, None

            m.status.update(running=True)
            with patch.object(room, "bot", side_effect=ask):
                self.assertIsNone(m._advance(mid, copy.deepcopy(st), models, lambda *a: None))
            self.assertFalse(m.status["running"])
            self.assertNotIn("PRIVATE", str(m.frame(mid, 0)))
            self.assertNotIn("_agency", str(m.frame(mid, 0)))
            m.db.close()
            new = MafiaManager()
            new.status.update(running=True)

            def finish(st, task, models, **options):
                self.assertEqual(task[0], "A")
                return {"target": "B"}, None

            with patch.object(room, "bot", side_effect=finish):
                final, _ = new._advance(mid, st, models, lambda *a: None)
            self.assertFalse(final["players"]["A"]["alive"])
            self.assertEqual(final["_agency"]["memos"]["F"], "PRIVATE")
            new.db.close()
