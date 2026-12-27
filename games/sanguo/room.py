"""Private five-seat tables, including human defense windows."""

import secrets

from games.sanguo import ai, engine

title = "三国烽火"
sizes = (5,)
paced = {"order", "defend", "rescue"}
positions = {s: f"{i} 号" for i, s in enumerate(engine.SEATS, 1)}
view = engine.view


def begin(seats):
    return engine.create(secrets.randbits(128), seats)


def pending(state, answers):
    seat = state["active"]
    kind = state["phase"]
    return {} if not seat or seat in answers else {seat: (seat, kind, {})}


def prompt(state, task):
    menu = engine.choices(view(state, task[0]))
    return {
        "title": {"order": "出牌", "defend": "是否出闪", "rescue": "是否出桃"}[state["phase"]],
        "choices": {key: item["label"] for key, item in menu.items()},
        "moves": menu,
    }


def human(state, task, choice, text):
    return choice


def bot(state, task, models):
    row = ai.decide_turn(state, {"models": models})[task[0]]
    return row["action"], None if row["forced"] else row


def resolve(state, answers):
    return engine.step(state, answers)[0]
