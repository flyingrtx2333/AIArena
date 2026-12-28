"""Seat-bound adapter for the shared invitation and room controller."""

import secrets

from games.mystery import ai, engine, scripts

title = "剧本杀"
sizes = (6,)
positions = {s: f"{i} 号" for i, s in enumerate(engine.SEATS, 1)}
paced = engine.SPEECH
view = engine.view


def begin(seats, script=scripts.DEFAULT):
    return engine.create(secrets.randbits(128), seats, script=script)


def pending(state, answers):
    return {s: (s, state["phase"], {}) for s in engine.acting(state) if s not in answers}


def prompt(state, task):
    return engine.human_prompt(view(state, task[0]), task[0])


def human(state, task, choice, text):
    return engine.action(view(state, task[0]), task[0], choice, text)


def bot(state, task, models):
    seat = task[0]
    row = ai.decide(view(state, seat), seat, models[seat])
    return row["action"], row


def resolve(state, answers):
    return engine.step(state, answers)[0]
