"""Werewolf-only actions, sealed decisions, recovery and post-match discussion."""

import contextlib
import json
import logging
import re
import time

from aiarena.models import model_names
from aiarena.rooms.state import (
    _desk,
    _hash,
    _host,
    _models,
    _new_ticket,
    _same_assignment,
    _settle,
    _tasks,
)
from games.mafia import debrief, recovery, traces
from games.mafia import replays as mafia_replays
from games.mafia import room as council

log = logging.getLogger(__name__)


wave_fields = ("listen_until",)
match_fields = (*wave_fields, "council_turns", "council_activity")
live_models = True
continue_on_meter_error = True


def live_view(room, seat, tasks, names):
    state = council.live_view(room["state"], seat, tasks, room["answers"])
    state["log"] = council.identity.display_log(state["log"], names, room["members"])
    return state


def public_events(room, names, label):
    state = room["state"]
    if not state.get("result"):
        label = f'第 {state["day"]} 天 · ' + council.e.PHASE_LABELS[state["phase"]]
    rows = [r for r in state["log"] if not r.get("secret", True)]
    public = council.identity.display_log(rows[-100:], names, room["members"])
    return label, [{"who": names.get(r.get("seat"), ""), "text": r["text"]} for r in public]


def countdown(room, data):
    if room.get("listen_until") and data.get("prompt"):
        data["prompt"]["listenMs"] = max(0, int(1000 * (room["listen_until"] - time.time())))


def pending_work(room):
    return bool(room.get("listen_until"))


def run_pending(service, room):
    if time.time() < room["listen_until"]:
        time.sleep(.1)
        return
    with service.lock:
        latest = service._load(room["id"])
        if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
            return
        if not pending_work(latest) or time.time() < latest["listen_until"]:
            return
        latest.pop("listen_until")
        for key, (actor, kind, _) in _tasks(latest).items():
            if kind == "listen" and actor in latest["members"]:
                latest["answers"][key] = council.missed(kind)
        _settle(latest)
        service._save(latest)


def disabled(room, task):
    return {}, {"failed": "模型已停用", "failure_kind": "disabled"}


def bot(service, room, task, models):
    def still_current():
        with service.lock:
            current = service._load(room["id"])
            return bool(current and not current["paused"] and current["ticket"] == room["ticket"]
                        and _same_assignment(room, current, task[0]))

    options = {"can_retry": still_current} if models[task[0]] != "local" else {}
    with traces.scope(service, traces.room_key(room)):
        return council.bot(room["state"], task, models, **options)


def _floor_id(state):
    return _hash(json.dumps([state["day"], state.get("pk"), state.get("election")]))


def _repair_ticket(room):
    # A model change invalidates other pickers, never a human's open action.
    return _hash(room["ticket"] + json.dumps(room.get("model_changes", {}), sort_keys=True))


def on_load(room, state):
    if "_cast" in state and "actors" not in state["_cast"]:
        state["_cast"]["actors"] = {s: model_names.character(key) for s, key in _desk(room).items()}
    if "_cast" not in state:
        humans = {s: p["name"] for s, p in room["members"].items()}
        state["_cast"] = council.identity.cast(state["seats"], _desk(room), humans)
        # Upgrade earlier speech once, including an unfinished listening window.
        for row in state["log"]:
            if row["type"] in ("speech", "whisper", "farewell"):
                council.identity.annotate(state, row)


def _enable_council(room, state):
    if not room.get("models"):
        return
    on_load(room, state)
    if state.get("_agency") or state.get("duel") or state["result"]:
        return
    council.forum.enable(state, _desk(room), room["members"])


def resolve_wave(room, performance):
    state = council.resolve(room["state"], room["answers"])
    _enable_council(room, state)
    mafia_replays.checkpoint(room, state)
    return state


def after_wave(room, state):
    if any(t[1] == "listen" and t[0] in room["members"] for t in _tasks(room).values()):
        # Listening is optional. A human's actual speech, vote or role action never expires.
        called = state["log"][-1]
        personal = called["type"] == "speech" and any(
            s != called["seat"] and council.identity.addressed(called, s) for s in room["members"]
        )
        room["listen_until"] = time.time() + (9 if personal else 6)


def begin(room):
    _enable_council(room, room["state"])


def settings(room):
    return {"lineup": room.get("lineup")}


def lineup(room, body):
    if not isinstance(body.get("lineup"), dict):
        raise ValueError("阵容配置无效")
    size = len(room["models"])
    config = council.lineup(size, body["lineup"])
    if config != room.get("lineup", council.lineup(size)):
        room["lineup"] = config
        return True


def model(room, seat, body):
    target, model = body.get("seat"), body.get("model")
    ticket = room["ticket"] if room["paused"] else _repair_ticket(room)
    if body.get("ticket") != ticket:
        raise ValueError("对局已变化，请重新选择")
    if (
        not isinstance(target, str)
        or target not in _desk(room)
        or not isinstance(model, str)
        or model not in _models(room)
        or body.get("all")
    ):
        raise ValueError("请选择一个 AI 座位和可用模型")
    if room["paused"]:
        room["ticket"] = _new_ticket()
        room["pause_reason"] = "已更换模型，恢复后从暂停处继续。"
    else:
        state = room["state"]
        speaker = council.view(state, seat)["speaker"]
        info = recovery.status(state, _tasks(room), _desk(room), _models(room), speaker)
        # Secret rounds give the same controls for every AI. Do
        # not reveal the pending seat through validation errors.
        if not info or info.get("seat", target) != target:
            raise ValueError("该行动已变化，请刷新对局")
        if room["models"][target] == model:
            raise ValueError("请选择其他模型")
        room.setdefault("model_changes", {})[target] = _new_ticket()
    recovery.reset_seat(room["state"], target)
    room["models"][target] = model


def withdraw(room, seat, body):
    if (
        room["paused"]
        or body.get("ticket") != _hash("withdraw:" + room["ticket"])
        or not council.e.can_withdraw(room["state"], seat)
    ):
        raise ValueError("当前不能退水")
    state = room["state"]
    # A submitted skill and any other withdrawals share a single window.
    if state["_agency"].get("hear"):
        room["answers"][seat] = {"withdraw": True}
    else:
        council.e.withdraw(state, [seat], [])
        mafia_replays.checkpoint(room, state)
        room.update(answers={}, ticket=_new_ticket())
    _settle(room)


def explode(room, seat, body):
    if (
        room["paused"]
        or body.get("ticket") != _hash("explode:" + room["ticket"])
        or not council.e.can_explode(room["state"], seat)
    ):
        raise ValueError("当前不能自爆")
    state = council.resolve(room["state"], {seat: {"explode": True}})
    mafia_replays.checkpoint(room, state)
    # Invalidate both sealed replies and requests still in flight.
    room.update(state=state, answers={}, ticket=_new_ticket())
    room.pop("listen_until", None)
    if state["result"]:
        room["phase"] = "finished"
    _settle(room)


def raise_hand(room, seat, body):
    if body.get("floor") != _floor_id(room["state"]):
        raise ValueError("发言环节已变化")
    council.forum.raise_hand(room["state"], seat)
    _settle(room)


lobby_actions = {"lineup": lineup}
play_actions = {"withdraw": withdraw, "explode": explode, "raise": raise_hand, "model": model}


def annotate(room, slot, task, seat, text):
    if task[1] == "day_speech" and text.strip():
        event = {"text": text}
        council.identity.annotate(room["state"], event)
        direct = next((s for s in event.get("mentions", ()) if s != seat), None)
        if direct:
            room["answers"][slot]["look_at"] = direct
            if text.lstrip().startswith(("@", "＠")):
                room["answers"][slot]["reply_to"] = direct


def options(room, data):
    data["lineup"] = room.get("lineup") or council.lineup(len(room["models"]))
    data["free_interruption"] = (
        council.e.free_interruption(state) if (state := room.get("state")) else False
    )


def seat_controls(room, data, seat, tasks, models, thinking):
    state = data["state"]
    if not room["paused"]:
        if state["phase"] == "day_speech":
            if council.e.can_withdraw(room["state"], seat):
                data["withdrawTicket"] = _hash("withdraw:" + room["ticket"])
            if council.e.can_explode(room["state"], seat):
                data["explodeTicket"] = _hash("explode:" + room["ticket"])
            hand = council.forum.hand(room["state"], seat)
            if hand == "open":
                data["floor"] = _floor_id(room["state"])
            elif hand == "queued":
                data["requested"] = True
        if room["answers"].get(seat, {}).get("request"):
            data["requested"] = True
        if room["state"].get("_agency", room["state"]).get("retry"):
            info = recovery.status(room["state"], tasks, models, _models(room), state["speaker"])
            if info:
                data.update(recovering=True, recovery=info)
        if thinking and thinking == (room["ticket"], state["speaker"]):
            data["thinking"] = state["speaker"]
        if room["phase"] == "playing" and state["phase"] == "night" and "prompt" not in data:
            data["nightStage"] = council.night_stage(room["state"], tasks, seat)
    if data["owner"] and room["phase"] == "playing" and (room["paused"] or data.get("recovering")):
        data.update(
            ticket=room["ticket"] if room["paused"] else _repair_ticket(room),
            options=_models(room),
            models=models,
            canManageModels=_host(room) == "owner" and room.get("creator", "owner") == "owner",
        )


def _reply(service, room, targets, thread):
    # One conversational wave, at most two calls, no recursive AI replies.
    # Replies are anchored to the immutable replay and original question.
    mid = room["replay_id"]
    models = _desk(room)
    question = thread[-1]
    for target in targets:
        answer = {"seat": target, "to": question["seat"]}
        try:
            task = (target, "debrief", {"thread": thread})
            if models[target] == "local":
                answer.update(
                    local=True, text=debrief.local_record(room["state"], target, question["text"])
                )
            else:
                result = council.collect(
                    {target: task}, models, lambda job: service._bot(room, job, models)
                )
                with contextlib.closing(result):
                    _, move, record = next(result)
                if move and move.get("speech"):
                    answer["text"] = model_names.seat_text(room["state"]["_cast"]["names"])(move["speech"])
                else:
                    cause = (record or {}).get("failure_kind", "invalid")
                    log.warning("Council discussion reply failed (%s)", cause)
                    if cause in ("timeout", "rate", "limit", "empty", "invalid", "disabled"):
                        answer["cause"] = cause
        except Exception as exc:
            log.warning("Discussion reply failed (%s)", type(exc).__name__)
        finally:
            if not answer.get("text"):
                answer.update(error=True, text="暂时无法回答，请稍后重试")
            with service.lock:
                debrief.append(service.db, mid, answer)
                remaining = service.discussing.get(mid, [])
                remaining = [s for s in remaining if s != target]
                if remaining:
                    service.discussing[mid] = remaining
                else:
                    service.discussing.pop(mid, None)
            # The second respondent can react to the first while still
            # answering the original human message.
            thread = [*thread[:-1], answer, question]


def discussion(service, room, seat, body):
    mid = room["replay_id"]
    messages = debrief.read(service.db, mid)
    models = _desk(room)
    used = debrief.reply_count(messages, seat, models, service.discussing.get(mid, []))
    if body["action"] == "discuss":
        request_id = body.get("request_id")
        if request_id is not None and (
            not isinstance(request_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", request_id)
        ):
            raise ValueError("无效讨论请求")
        if request_id and any(
            m.get("seat") == seat and m.get("request_id") == request_id for m in messages
        ):
            pending = service.discussing.get(mid, [])
            return {
                "messages": messages,
                "pending": pending[0] if pending else None,
                "pending_seats": pending,
                "remaining": max(0, debrief.MAX_REPLIES - used),
            }
        state = room["state"]
        on_load(room, state)
        row = debrief.question(state, seat, body, messages)
        if request_id:
            row["request_id"] = request_id
        if mid in service.discussing:
            raise ValueError("请等当前玩家答完再提问")
        targets = debrief.respondents(state, row, models, messages)
        available = max(0, debrief.MAX_REPLIES - used)
        selected = []
        for target in targets:
            if models[target] == "local":
                selected.append(target)
            elif available:
                selected.append(target)
                available -= 1
                used += 1
        if targets and not selected:
            raise ValueError("本局 AI 提问次数已用完")
        if len(messages) + 1 + len(selected) > 120:
            raise ValueError("本局讨论已满")
        row["responders"] = selected
        debrief.append(service.db, mid, row)
        messages.append(row)
        if selected and all(models[s] == "local" for s in selected):
            for target in selected:
                record = dict(
                    seat=target, to=seat, local=True, text=debrief.local_record(state, target, row["text"])
                )
                debrief.append(service.db, mid, record)
                messages.append(record)
        elif selected:
            service.discussing[mid] = selected
            service._spawn(_reply, service, room, selected, messages)
    pending = service.discussing.get(mid, [])
    return {
        "messages": messages,
        "pending": pending[0] if pending else None,
        "pending_seats": pending,
        "remaining": max(0, debrief.MAX_REPLIES - used),
    }


def run_batch(service, room, jobs, models, task=None):
    _council_batch(service, room, jobs, models)
    return True


def _council_batch(service, room, jobs, models):
    """A single sealed round. Only the writer holding the room ticket commits."""
    bots = {k: t for k, t in jobs.items() if t[0] in models}
    started = time.monotonic()
    rid = room["id"]
    for speaker, kind, _ in bots.values():
        if kind == "day_speech" and models[speaker] != "local":
            with service.lock:
                service.speakers[rid] = (room["ticket"], speaker)

    cancelled = set()

    def current():
        with service.lock:
            latest = service._load(rid)
            if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                return False
            cancelled.update(s for s in models if not _same_assignment(room, latest, s))
            return True

    def decide(snapshot, task, routes):
        if not current() or task[0] in cancelled:
            return None, None
        return service._bot(dict(room, state=snapshot), task, routes)

    try:
        for slot, answer, row in council.batch(
            room["state"], bots, models, _models(room), decide, current=current, cancelled=cancelled
        ):
            # Save each sealed answer even when the other requests are still in flight.
            with service.lock:
                latest = service._load(rid)
                if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                    return
                task = bots[slot]
                if not _same_assignment(room, latest, task[0]):
                    continue
                council.accept(latest["state"], latest["answers"], slot, task, models[task[0]], answer, row)
                if answer is not None and row and not row.get("failed"):
                    # Capture only accepted model-call metadata, not a raw
                    # response, reasoning trace, credential, or prompt.
                    acting, phase, _ = task
                    st = latest["state"]
                    counts = row.get("usage") or {}
                    activity = dict(
                        seat=acting,
                        phase=phase,
                        day=st["day"],
                        turn=st["turn"] + (phase not in ("listen", "badge")),
                        model=str(row.get("model", models[acting])).split("|")[-1],
                        seconds=row.get("seconds"),
                    )
                    for key in ("input", "output", "reasoning", "cached"):
                        if type(counts.get(key)) is int:
                            activity[key] = counts[key]
                    latest.setdefault("council_activity", []).append(activity)
                service._save(latest)
    finally:
        with service.lock:
            service.speakers.pop(rid, None)
    if any(t[1] in council.paced for t in bots.values()):
        time.sleep(max(0, service.pace - (time.monotonic() - started)))
    with service.lock:
        latest = service._load(rid)
        if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
            return
        _settle(latest)
        service._save(latest)


def message_count(db, mid):
    return db.execute("SELECT count(*) FROM mafia_discussion WHERE replay=?", (mid,)).fetchone()[0]


def on_return(service, room, identity):
    rid = room["id"]
    if (
        room["paused"]
        and identity == _host(room)
        and room.get("pause_reason")
        and not room["pause_reason"].startswith("已更换模型")
    ):
        # Old versions stored adapter failures as a room-wide pause.
        room["paused"] = False
        room.pop("pause_reason")
        if not room["answers"]:
            _enable_council(room, room["state"])
        service._save(room)
    elif not room["paused"] and rid not in service.workers:
        if not _tasks(room):
            # The process may have stopped just after saving the last sealed reply.
            _settle(room)
            service._save(room)
        else:
            service._wake(room)
