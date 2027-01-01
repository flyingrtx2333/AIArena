"""Sealed orders and messages for one player at the shared room table."""

import json
import secrets

from games.wallstreet import ai, engine

title = "AI华尔街"
sizes = (len(engine.SEATS),)
positions = {s: f"{s} 席" for s in engine.SEATS}
default_model = ""
paced = ()
view = engine.view


def begin(seats, names=None):
    return engine.create(secrets.randbits(128), seats, names=names)


def pending(state, answers):
    return {s: (s, state["phase"], {}) for s in engine.acting(state) if s not in answers}


def prompt(state, task):
    label = "发布消息" if task[1] == "news" else "确认委托"
    return {"title": label, "choices": {"submit": label}, "limit": 1024, "required": True}


def human(state, task, choice, text):
    if choice != "submit":
        raise ValueError("未知操作")
    try:
        order = json.loads(text)
    except (ValueError, RecursionError):
        raise ValueError("提交格式有误") from None
    seat = task[0]
    return engine.action(view(state, seat), seat, order)


def bot(state, task, models):
    seat = task[0]
    row = ai.decide(view(state, seat), seat, models[seat])
    return row["action"], row


def resolve(state, answers):
    return engine.step(state, answers)[0]
