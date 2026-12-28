"""Twelve-seat rules and model visibility. No provider calls or shared databases."""
import json
import unittest
from checks.mafia_fixtures import reply, validate
from collections import Counter

from games.mafia import engine, forum, room
from checks.mafia_fixtures import pass_floor
from games.mafia.names import roster, speaker_text


def table(seed=1):
    return engine.standard(seed, engine.default_seats(12))


def first_morning(state, victim):
    actions = {w: {"target": victim} for w in engine.alive_seats(state, role="wolf")}
    return engine.step_night(state, actions)[0]


class TwelveSeatTests(unittest.TestCase):
    def test_lineup_and_spoken_names(self):
        st = table()
        self.assertEqual(Counter(p["role"] for p in st["players"].values()),
                         dict(wolf=4, villager=4, seer=1, witch=1, hunter=1, fool=1))
        self.assertFalse(st["double_save"])
        for key in ("local", "test|deepseek", "test|gpt-5"):
            models = dict.fromkeys(st["seats"], key)
            names = roster(models)
            self.assertEqual(len(set(names.values())), 12)
            self.assertEqual(speaker_text(models)("I号、10号、十一号、L"),
                             "、".join(names[s] for s in "IJKL"))

    def test_four_independent_wolf_ballots_never_include_seer_data(self):
        st = table()
        st["_agency"]["agreed"] = True
        wolves = engine.wolf_order(st)
        seer = engine.alive_seats(st, role="seer")[0]
        answers = {seer: {"target": wolves[0], "note": "private"}}
        for wolf in wolves:
            pending = room.pending(st, answers)
            self.assertEqual(pending[wolf], (wolf, "night", {}))
            answers[wolf] = {"target": "pass"}
        self.assertIsNone(engine.choose_wolf_target(st, answers))

    def test_hunter_elected_before_first_deaths(self):
        st = table()
        hunter = engine.alive_seats(st, role="hunter")[0]
        first, second = engine.alive_seats(st, role="villager")[:2]
        st = first_morning(st, hunter)
        self.assertEqual(len(engine.alive_seats(st)), 12)
        self.assertFalse(st["last_night"]["killed"])
        self.assertNotIn("death", [r["type"] for r in st["log"]])
        st, _ = engine.step_signup(st, {hunter: {"run":True}, first: {"run":True}})
        self.assertCountEqual(engine.speech_order(st), [hunter, first])
        pass_floor(st)
        self.assertEqual(len(engine.voters(st)),10)
        st, _ = engine.step_day_vote(st, {second: {"target":hunter},hunter: {"target":first}})
        self.assertEqual(st["sheriff"],hunter)
        self.assertTrue(st["players"][hunter]["alive"])
        self.assertNotIn(hunter,st["last_votes"])
        st, events = engine.step_dawn(st,{hunter: {"hunter_target":first}})
        self.assertFalse(st["players"][first]["alive"])
        self.assertFalse(st["players"][hunter]["alive"])
        self.assertFalse(st["sheriff"])
        self.assertNotIn("pending_dawn", st)
        engine.transfer_badge(st,events,hunter,second)
        self.assertEqual(st["sheriff"],second)
        self.assertEqual(engine.speech_order(st)[-1], second)

    def test_election_tie_only_officers_on_floor_and_no_badge_after_second_tie(self):
        st = first_morning(table(), "A")
        st, _ = engine.step_signup(st,{s:{"run":True} for s in "ABC"})
        for attempt in range(2):
            pass_floor(st)
            self.assertEqual(engine.voters(st),list("CDEFGHIJKL" if attempt else "DEFGHIJKL"))
            st, _ = engine.step_day_vote(st,{"D":{"target":"A"},"E":{"target":"B"}})
            if not attempt:
                self.assertEqual(st["pk"],list("AB"))
                self.assertEqual(engine.vote_targets(st,"E"),list("AB"))
        self.assertEqual(st["phase"],"dawn")
        self.assertFalse(st["sheriff"])
        self.assertEqual(len(engine.alive_seats(st)),12)

    def test_automatic_election_outcomes(self):
        for running, expected in (("", ""), ("C","C"), ("ABCDEFGHIJKL","")):
            st = first_morning(table(), "A")
            st, _ = engine.step_signup(st, {s:{"run":True} for s in running})
            self.assertEqual((st["phase"],st["sheriff"]),("dawn",expected))

    def test_sheriff_half_vote_and_fool_cannot_vote_or_be_exiled_again(self):
        st = table()
        fool = engine.alive_seats(st,role="fool")[0]
        sheriff, rival, other = engine.alive_seats(st,role="villager")[:3]
        st.update(phase="day_vote", sheriff=sheriff)
        votes = {sheriff:{"target":fool},other:{"target":rival}}
        self.assertEqual(engine.tally_votes(st,votes)[1][fool],1.5)
        st, events = engine.step_day_vote(st,votes)
        self.assertTrue(any(e["type"] == "fool" for e in events))
        self.assertTrue(st["players"][fool]["alive"])
        self.assertNotIn(fool, engine.voters(st))
        self.assertNotIn(fool, engine.vote_targets(st,sheriff))
        self.assertIsNone(validate(dict(st, phase="day_vote"),sheriff,"day_vote",{"target":fool}))
        self.assertIsNone(validate(dict(st, phase="day_vote"),fool,"day_vote",{"target":sheriff}))
        self.assertNotIn(fool, room.pending(dict(st, phase="day_vote"), {}))
        self.assertIn(fool, engine.speech_order(st))
        self.assertEqual(next(r["weight"] for r in st["log"] if r.get("weight")),1.5)
        st = first_morning(st, fool)
        self.assertFalse(st["players"][fool]["alive"])

    def test_complete_scripted_match_survives_serialization(self):
        for seed in (1, 3, 9):
            state = table(seed)
            forum.enable(state, dict.fromkeys(state["seats"], "openai|fixture"))
            for _ in range(500):
                if state["result"]:
                    break
                answers = {}
                while tasks := room.pending(state, answers):
                    for key, (seat, kind, extra) in tasks.items():
                        answers[key], _ = reply(state, seat, "openai|fixture", kind, {}, extra=extra)
                state = json.loads(json.dumps(room.resolve(state, answers)))
                if state.get("sheriff"):
                    self.assertIn(state["sheriff"], engine.eligible_seats(state))
            self.assertEqual(state["phase"], "done")
            self.assertTrue(state["result"])
