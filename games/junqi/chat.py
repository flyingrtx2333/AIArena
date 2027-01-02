"""Public, between-move messages. Only human text can invite a reply."""

import logging
import time
from functools import partial

from aiarena import moderation
from aiarena.cast import expressions
from aiarena.models import prompt_guard
from aiarena.rooms.state import _desk, _hash, _models
from games.junqi import engine as g
from games.junqi import marks, player, social, table
from games.junqi.dialogue import dialogue, room_names
from games.junqi.recall import action_request, key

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
    row = dict(
        line,
        turn=state["turn"],
        id=f"t{len(rows) + 1}",
        after=heard,
        sentAt=int(time.time() * 1000),
    )
    rows.append(table.publish_line(state, row))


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
        or len(text) > 18
        or not prompt_guard.printable_speech(text)
        or not isinstance(face, str)
    ):
        raise ValueError("每条最多18字")
    line = {"seat": seat, "quip": ""}
    if face:
        if face not in expressions.NAMES or face == "neutral":
            raise ValueError("请选择表情")
        line.update(expression=face, intensity=1)
    desk = _desk(room)
    names = room_names(room, desk)
    words = prompt_guard.without_joined_emoji(text)
    if text:
        moderation.check(text)
        # Check the normalized wording too, so a joined emoji cannot hide a coordinate or instruction.
        checked = social.public_quip(
            words, str, (), guesses=("39", "40"), names=names
        ) if words else ""
        if (words and not checked) or prompt_guard.suspicious(text):
            raise ValueError("请换一句公开聊天，别带坐标或特殊符号")
        line["quip"] = text if words != text else checked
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
    if not words or limits.get("calls", 0) >= MAX_CALLS:
        return
    allowed = _models(room)
    models = {s: desk.get(s, "玩家") for s in g.SEATS}
    eligible = [
        s for s, model in desk.items()
        if model in allowed and now - limits.get("ai" + s, 0) >= COOLDOWN
    ]
    seats = social.listeners(st, models, line, eligible, names=names)
    jobs = [(s, models[s]) for s in seats[: MAX_CALLS - limits.get("calls", 0)]]
    if jobs:
        for s, _ in jobs:
            limits["ai" + s] = now
        limits["calls"] = limits.get("calls", 0) + len(jobs)
        message_id = st["_talk"][-1]["id"]
        if action_request(line, st["active"]):
            # The actor sees the request in its timeline. Spend the existing
            # reply slot only when the corresponding move has actually landed.
            limits["on_move"] = [st["turn"], message_id, models[target]]
        else:
            room["_after_commit"] = partial(_replies, jobs, message_id, now)


def _answer(st, models, target, question, *, names=None):
    speak = dialogue(models, names=names)
    names = names or {s: speak(s) for s in g.SEATS}
    sender = question["seat"]
    recent = table.timeline(st)
    data = social.direct_context(st, target, models, names, question, recent)
    agent = player.snapshot(st, target, models, history=recent, names=names)
    cmd, cost = social.request(models[target], data, {}, direct=True, agent=agent)
    line = social.public_face(cmd, st, target)
    if line:
        line.setdefault("intensity", 1)
    text = social.public_speech(
        cmd,
        speak,
        st,
        target,
        ("39", "40"),
        [r["quip"] for r in recent if r.get("quip")][-12:],
        names=names,
    )
    if text or line:
        line.update(seat=target, to=sender, quote=key(question), quip=text)
        if text:
            table.direct_voice(line, cmd)
    return line, cost


def _replies(jobs, message_id, when, service, room):
    time.sleep(MERGE_SECONDS)
    # The second speaker sees the first reply. Neither can start another wave.
    for target, model in jobs:
        _reply(target, model, message_id, when, service, room)


def _reply(target, model, message_id, when, service, room):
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
        with service.lock:
            live = current()
            if not live:
                return
            st = live["state"]
            question = next(r for r in st["_talk"] if r["id"] == message_id)
            desk = _desk(live)
            if question.get("to"):
                # Merge quick follow-ups from the same human, never another
                # player's message or a generated reply.
                sender = question["seat"]
                question = next(
                    r for r in reversed(st["_talk"])
                    if r["seat"] == sender and r.get("to") == target and r["quip"]
                )
            models = {s: desk.get(s, "玩家") for s in g.SEATS}
        from games.junqi import room_usage

        with room_usage.scope(service, live, target, "回复", st["turn"]):
            line, cost = _answer(st, models, target, question, names=room_names(live, desk))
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
