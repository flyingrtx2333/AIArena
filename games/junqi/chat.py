"""Public, between-move messages. Only direct questions can start a paid turn."""

import logging
import time
from functools import partial

from aiarena.cast import expressions
from aiarena.models import prompt_guard
from aiarena.rooms.state import _desk, _hash, _models
from games.junqi import engine as g
from games.junqi import marks, orders, social, table
from games.junqi.dialogue import dialogue, spoken
from games.junqi.recall import key

MERGE_SECONDS = 1.5
COOLDOWN = 6
MAX_CALLS = 24


def append(state, line):
    rows = state.setdefault("_talk", [])
    last = state.get("_journal", [])[-1:]
    heard = "".join(
        r["seat"]
        for row in last
        if row[0] == state["turn"]
        for r in table.journal_chat(row)
    )
    rows.append(
        dict(
            line,
            turn=state["turn"],
            id=f"t{len(rows) + 1}",
            after=heard,
            sentAt=int(time.time() * 1000),
        )
    )


def enabled(room):
    st = room.get("state")
    return (
        room["phase"] == "playing"
        and st
        and st["phase"] == "play"
        and not st["result"]
        and not room["paused"]
        and room.get("capture")
        and not room.get("junqi_reaction")
    )


def send(room, seat, body):
    if not enabled(room) or body.get("markGame") != _hash(room["capture"]):
        raise ValueError("棋局已变化，暂时无法发言")
    st = room["state"]
    if not st["players"][seat]["alive"]:
        raise ValueError("出局后仅可旁观")
    now = time.time()
    limits = st.setdefault("_talk_limits", {})
    if now - limits.get(seat, 0) < 1 or len(st.get("_talk", ())) >= 240:
        raise ValueError("发言太多了，稍后再试")
    text, face = body.get("text", ""), body.get("expression", "")
    if (
        not isinstance(text, str)
        or not text.isprintable()
        or len(text) > 18
        or not isinstance(face, str)
    ):
        raise ValueError("每条最多18字")
    line = {"seat": seat, "quip": ""}
    if face:
        if face not in expressions.NAMES or face == "neutral":
            raise ValueError("请选择表情")
        line.update(expression=face, intensity=1)
    if text:
        line["quip"] = social.public_quip(text, str, (), guesses=("39", "40"))
        if not line["quip"] or prompt_guard.suspicious(text):
            raise ValueError("请换一句公开聊天，别带暗子军衔、坐标或特殊符号")
    elif not face:
        raise ValueError("请输入消息或选择表情")
    target = body.get("to") or None
    if quote := body.get("quote"):
        parent = next(
            (r for r in reversed(table.timeline(st)) if key(r) == quote), None
        )
        if not parent:
            raise ValueError("引用的消息已失效")
        target = parent["seat"]
        line["quote"] = quote
    if piece := body.get("piece"):
        # Link the public square at send time, never the sender's notes or ranks.
        view = g.command_view(st, seat)
        cell = next((i for i, token in marks._targets(view) if token == piece), None)
        if cell is None:
            raise ValueError("这枚棋子已离场或亮明身份")
        line.update(square=cell, side=view["board"][cell][0])
    if target:
        if (
            not isinstance(target, str)
            or target not in st["players"]
            or seat == target
            or not st["players"][target]["alive"]
        ):
            raise ValueError("请选择还在棋局中的其他玩家")
        line["to"] = target
    append(st, line)
    limits[seat] = now
    model = _desk(room).get(target) if target else None
    if not text or not model or "|" not in model or model not in _models(room):
        return
    if (
        now - limits.get("ai" + target, 0) < COOLDOWN
        or limits.get("calls", 0) >= MAX_CALLS
    ):
        return
    limits["ai" + target] = now
    limits["calls"] = limits.get("calls", 0) + 1
    room["_after_commit"] = partial(_reply, target, model, now)


def _answer(st, models, target, question):
    speak = dialogue(models)
    names = {s: speak(s) for s in g.SEATS}
    sender = question["seat"]
    recent = table.timeline(st)
    data = social.direct_context(st, target, models, names, question, recent)
    cmd, cost = social.request(models[target], data, {}, direct=True)
    line = expressions.public(cmd)
    if line:
        line["intensity"] = 1
    if line.get("expression") == "neutral":
        line.clear()
    text = spoken(orders.clean(cmd.get("speech"), 48), speak)
    text = social.public_quip(
        text,
        str,
        st["log"],
        guesses=("39", "40"),
        earlier=[r["quip"] for r in recent[-8:] if r.get("quip")],
    )
    if text or line:
        line.update(seat=target, to=sender, quote=key(question), quip=text)
    return line, cost


def _reply(target, model, when, service, room):
    def current():
        live = service._load(room["id"])
        if (
            live
            and not service._closing
            and enabled(live)
            and live["capture"] == room["capture"]
            and _desk(live).get(target) == model
            and model in _models(live)
            and live["state"]["_talk_limits"]["ai" + target] == when
            and live["state"]["players"][target]["alive"]
        ):
            return live

    try:
        time.sleep(MERGE_SECONDS)
        with service.lock:
            live = current()
            if not live:
                return
            st = live["state"]
            question = next(
                r for r in reversed(st["_talk"]) if r.get("to") == target and r["quip"]
            )
            models = {s: _desk(live).get(s, "玩家") for s in g.SEATS}
        from games.junqi import room_usage
        with room_usage.scope(service, live, target, "回复", st["turn"]):
            line, cost = _answer(st, models, target, question)
        if service.meter:
            service.meter("junqi", model, cost)
        if line:
            with service.lock:
                live = current()
                if live:
                    append(live["state"], line)
                    service._save(live)
    except Exception as exc:  # noqa: BLE001 - optional speech cannot pause a game
        logging.getLogger(__name__).warning(
            "Junqi chat failed (%s)", type(exc).__name__
        )
