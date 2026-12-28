"""Twelve-seat rules and model visibility. No provider calls or shared databases."""
import json
import unittest
from unittest.mock import patch
from checks.mafia_fixtures import reply
from collections import Counter

from games.mafia import ai, engine
from games.mafia.names import roster, speaker_text


def table(seed=1):
    return engine.new_state(seed, engine.default_seats(12), max_days=12)


def first_morning(state, victim):
    actions = {w: {"target": victim} for w in engine.alive_seats(state, role="wolf")}
    return engine.step_night(state, actions)[0]


@patch.object(ai, "_call_model", reply)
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
        self.assertEqual(ai._seat_label("l号"), "L")
        self.assertIn("4狼", ai._build_system_prompt(st, "L", {}))

    def test_wolves_have_one_rotating_decider(self):
        st = table()
        final = set()
        for day in range(1, 5):
            st["day"] = day
            actions, _ = ai.decide_night(st, {})
            deciders = [s for s,a in actions.items() if a.get("final")]
            self.assertEqual(len(deciders), 1)
            final.update(deciders)
            self.assertEqual(engine.choose_wolf_target(st, actions), actions[deciders[0]]["target"])
        self.assertEqual(final, set(engine.alive_seats(st, role="wolf")))

    def test_hunter_elected_before_first_deaths(self):
        st = table()
        hunter = engine.alive_seats(st, role="hunter")[0]
        first, second = engine.alive_seats(st, role="villager")[:2]
        st = first_morning(st, hunter)
        self.assertEqual(len(engine.alive_seats(st)), 12)
        self.assertFalse(st["last_night"]["killed"])
        self.assertNotIn("出局 " + hunter, ai._build_user_prompt(st, first, "signup", {}))
        st, _ = engine.step_signup(st, {hunter: {"run":True}, first: {"run":True}})
        speakers, records = ai.decide_day_speech(st,{})
        self.assertEqual({x["seat"] for x in speakers}, {hunter, first})
        self.assertFalse(any("sealed_vote" in r for r in records))
        st, _ = engine.step_day_speech(st, speakers)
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
        self.assertEqual(ai.decide_day_speech(st,{})[0][-1]["seat"],second)

    def test_election_tie_only_officers_on_floor_and_no_badge_after_second_tie(self):
        st = first_morning(table(), "A")
        st, _ = engine.step_signup(st,{s:{"run":True} for s in "ABC"})
        for attempt in range(2):
            st, _ = engine.step_day_speech(st,[])
            self.assertEqual(engine.voters(st),list("DEFGHIJKL"))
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
        self.assertIsNone(ai._validate(st,sheriff,"day_vote",{"target":fool}))
        self.assertIsNone(ai._validate(st,fool,"day_vote",{"target":sheriff}))
        self.assertNotIn(fool,ai.decide_day_vote(st,{})[0])
        self.assertIn(fool,[s["seat"] for s in ai.decide_day_speech(st,{})[0]])
        self.assertEqual(next(r["weight"] for r in st["log"] if r.get("weight")),1.5)
        st = first_morning(st, fool)
        self.assertFalse(st["players"][fool]["alive"])

    def test_complete_scripted_match_survives_serialization(self):
        for seed in (1, 3, 9):
            state = table(seed)
            for _ in range(80):
                phase = state["phase"]
                if phase == "done":
                    break
                decisions = getattr(ai, "decide_" + phase)(state,{})
                state, events = getattr(engine, "step_" + phase)(state,*decisions[:-1])
                former = next((a["seat"] for a in events if a["type"]=="badge_lost"),None)
                if former and not state["result"]:
                    choice, _ = ai.decide_badge(state,former,{})
                    engine.transfer_badge(state,events,former,choice["target"])
                state = json.loads(json.dumps(state))
                if state.get("sheriff"):
                    self.assertIn(state["sheriff"],engine.eligible_seats(state))
            self.assertEqual(state["phase"], "done")
            self.assertTrue(state["result"])
