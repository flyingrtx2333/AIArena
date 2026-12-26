"""Sequential seat adapter using the same routes, rent and AI as a public game."""

import secrets

from games.tycoon import ai, engine

title = "海湾大富翁"
sizes = (4, 3, 2)
paced = {"move"}


def preview(seats):
    return view(engine.create(0, seats, max_turns=len(seats) * 20, human=True), None)


def begin(seats):
    return engine.create(
        secrets.randbits(128), seats, max_turns=len(seats) * 20, human=True
    )


def pending(state, answers):
    seat = state["active"]
    return {} if seat in answers else {seat: (seat, "move", {})}


def prompt(state, task):
    choices = {}
    routes = engine.choices(state)
    for key, opt in routes.items():
        tile = state["board"][opt["pos"]]
        path = ("用券 " if opt["boost"] else "") + ("过桥 " if opt["cross"] else "")
        detail = opt["action"]
        if opt["cost"]:
            detail += f" −{opt['cost']} · 租 {opt['rent']}"
        elif not tile["price"]:
            detail = tile["detail"]
        if opt["fee"]:
            detail += f" · 付租 {opt['fee']}"
        if opt["shield"]:
            detail += " · 免租"
        if opt["reward"]:
            detail += f" · +{opt['reward']}"
        choices[key] = f"{path}{tile['name']} · {detail}"
    return {
        "title": f"掷出 {engine.roll(state)} 点，选择路线",
        "choices": choices,
        "routes": routes,
    }


def human(state, task, choice, text):
    return choice


def bot(state, task, models):
    row = ai.decide_turn(state, {"models": models})[task[0]]
    return row["action"], None if row["forced"] else row


def resolve(state, answers):
    return engine.step(state, answers)[0]


def view(state, seat):
    return {
        k: state[k]
        for k in (
            "seats",
            "bridges",
            "order",
            "players",
            "round",
            "rounds",
            "active",
            "board",
            "turn",
            "result",
            "winner",
            "log",
        )
    }
