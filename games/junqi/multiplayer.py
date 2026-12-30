"""Sealed deployments, annotations and reactions for four-player army chess."""

import logging
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from aiarena.billing import metering
from aiarena.rooms.state import (
    _desk,
    _hash,
    _models,
    _new_ticket,
    _RoomPause,
    _settle,
    _tasks,
)
from games.junqi import (
    chat,
    deployment,
    engine,
    marks,
    memory,
    player,
    recall,
    room_usage,
    social,
    table,
    thinking,
)
from games.junqi import room as junqi

wave_fields = ("deployments",)
match_fields = (*wave_fields, "junqi_reaction", "junqi_listen")
public_event_field = "outcome"



def bot(service, room, task, models, **options):
    seat, kind, _ = task
    deploying = kind == "deploy"
    with room_usage.scope(service, room, seat, "布阵" if deploying else "行军",
                          0 if deploying else room["state"]["turn"] + 1):
        if (room.get("charge") or player.enabled(room["state"])) and not deploying:
            options["allow_assist"] = False
        return junqi.bot(room["state"], task, models, **options)


def pending_work(room):
    return bool(room.get("junqi_reaction"))


def disabled(room, task):
    raise _RoomPause(junqi.pause_reason(room["state"], task[0], "disabled"))


def decide_turn(service, room, task, models):
    # The single room worker finishes the last conversation before taking
    # the next decision snapshot. The board was committed before any I/O.
    if room.get("junqi_listen"):
        _react(service, room)
        with service.lock:
            latest = service._load(room["id"])
            if (not latest or latest["ticket"] != room["ticket"]
                    or latest["paused"] or _desk(latest) != models):
                return None
            if latest.pop("junqi_listen", None):
                service._save(latest)
            room = latest
    # Publish one start per turn, including any retries. Never expose the ticket.
    rid = room["id"]
    marker = (room["ticket"], task[0], time.time())
    with service.lock:
        service.speakers[rid] = marker
    try:
        return _decide_turn(service, room, task, models)
    finally:
        with service.lock:
            if service.speakers.get(rid) == marker:
                service.speakers.pop(rid)


def _decide_turn(service, room, task, models):
    answer, row = service._bot(room, task, models)
    if row and not row.get("agent") and row.get("failure_kind") in junqi.retryable:
        # A reset during the first request must not incur a retry.
        with service.lock:
            latest = service._load(room["id"])
            if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                return None
        answer, row = service._bot(room, task, models, correction=True)
    if not row or models[task[0]] == "local":
        return answer, None
    if not row.get("failed"):
        # Only a decision accepted under the original ticket reaches this hook.
        # The final move can still be waiting for the post-game conversation.
        turn = room["state"]["turn"] + 1

        # Keep provider diagnostics in the call inspector, out of the replay.
        reason = row.get("reason")

        def archive_reason(latest):
            latest["_replay_thought"] = (turn, reason)

        return answer, archive_reason if reason else None
    if not row.get("failure_kind"):
        raise ValueError("模型未返回合法行动")
    reason = junqi.pause_reason(room["state"], task[0], row["failure_kind"])
    if reason:
        raise _RoomPause(reason)
    if room.get("charge") or row.get("agent"):
        raise _RoomPause(junqi.positions[task[0]] + "未能完成决策，已暂停。恢复后由原模型重试")

    def mark_assisted(latest):
        # This seat already selected a legal move using its own masked board.
        latest.pop("_after_commit", None)
        latest.pop("junqi_listen", None)
        if pending_work(latest):
            _settle(latest, performance=(models, {"lines": [], "updates": {}}))
        latest["state"]["log"][0]["assisted"] = True

    return answer, mark_assisted


def mark(room, seat, body):
    # An annotation never consumes a move or invalidates an AI call in flight.
    if (
        room["phase"] != "playing"
        or room["state"]["phase"] != "play"
        or not room.get("capture")
        or body.get("markGame") != _hash(room["capture"])
    ):
        raise ValueError("棋局已变化，请重新标注")
    marks.edit(room["state"], seat, body)


def surrender_mode(room, seat):
    st = room["state"]
    if (
        room["phase"] != "playing"
        or st["phase"] != "play"
        or st["result"]
        or pending_work(room)
        or seat not in room["members"]
    ):
        return None
    if len(room["members"]) == 1:
        return "team"
    if not room["paused"] and st["active"] == seat and st["players"][seat]["alive"]:
        return "army"
    return None


def surrender(room, seat, body):
    mode = surrender_mode(room, seat)
    if not mode or (mode == "army" and body.get("ticket") != room["ticket"] + seat):
        raise ValueError("棋局已变化，当前不能投降")
    # Invalidate outstanding moves and retries before releasing the room lock.
    # This event is final as-is, with no AI reaction wave.
    state = engine.surrender(room["state"], seat, solo=mode == "team")
    room.update(state=state, answers={}, ticket=_new_ticket())
    room.pop("junqi_listen", None)
    if state["result"]:
        room.update(phase="finished", paused=False)
        room.pop("pause_reason", None)


seat_actions = ("junqi_chat", "junqi_surrender")
match_actions = ("junqi_surrender",)
play_actions = {"mark": mark, "junqi_chat": chat.send, "junqi_surrender": surrender}


def begin(room):
    # Local formations are already on the initial board. No worker or
    # extra poll is needed for them.
    models = _desk(room)
    if any("|" in model for model in models.values()):
        room["state"]["_agent"] = True
    for slot, task in _tasks(room).items():
        if models.get(slot) == "local":
            room["answers"][slot], _ = junqi.bot(room["state"], task, models)


def voice_line(room, message):
    """Only a published AI line can be synthesised. No drafts or human speech."""
    desk = _desk(room)
    for row in reversed(table.timeline(room["state"])):
        if recall.key(row) == message:
            model = desk.get(row["seat"])
            if model and "|" in model and row.get("quip"):
                direction = room["state"].get("_delivery", {}).get(message, {})
                return model, {**row, **direction}
            break
    return None


def seat_controls(room, data, seat, tasks, models, thinking):
    state = data["state"]
    if room["members"].get(seat, {}).get("id") == "owner" and any("|" in m for m in models.values()):
        data["canVoice"] = True
    if thinking and not room["paused"] and thinking[:2] == (room["ticket"], state["active"]):
        data["thinkingStarted"] = thinking[2]
    if mode := surrender_mode(room, seat):
        data["surrender"] = mode
    if room.get("junqi_reaction") == "finish":
        # Show the adjudicated last move immediately, even while the worker
        # collects final reactions before sealing the immutable replay.
        end = junqi.resolve(room["state"], room["answers"], performance=_silent(models))
        data["state"] = junqi.view(end, seat)
        return
    if room["phase"] == "playing" and room.get("capture"):
        data["canChat"] = bool(chat.enabled(room) and state["players"][seat]["alive"])
        data["markGame"] = _hash(room["capture"])
    if state["phase"] == "deploy":
        # Only publish AI progress and the viewer's own lock. Other humans'
        # sealed actions must not even change this viewer's poll stamp.
        progress = room.get("deployments", {})
        data["deployment"] = deployment.progress(
            [s for s in room["answers"] if s in models or s == seat],
            [s for s, p in progress.items() if p.get("failed")],
            progress,
        )


def _silent(models):
    return models, {"lines": [], "updates": {}}


def resolve_wave(room, performance):
    before, answers = room["state"], room["answers"]
    models = _desk(room) if room.get("models") else {}
    if performance is not None or before["phase"] != "play" or not any("|" in m for m in models.values()):
        room.pop("junqi_reaction", None)
        return junqi.resolve(before, answers, performance=performance)

    # Adjudication, notes and the actor's line are committed together.
    state = junqi.resolve(before, answers, performance=_silent(models))
    event = state["log"][0]
    if state["result"]:
        room["junqi_reaction"] = "finish"
        return None
    if (event["enemy"] or event.get("report", {}).get("quip")
            or social.action_question(state, models) or social.candidates(state, models)[0]):
        if social.deciding(state, models):
            room["junqi_listen"] = True
        else:
            room["_after_commit"] = _react
    if thinking.enabled(room) and thinking.candidate(state) in models:
        room["_after_commit"] = _react_and_think if room.get("_after_commit") else thinking.background
    return state


def _react_and_think(service, room):
    with service.lock:
        service._spawn(thinking.background, service, room)
    _react(service, room)


def _react(service, room):
    """Only merge public speech and social memory into the original live game."""
    models = _desk(room)
    turn = room["state"]["turn"]

    def current():
        with service.lock:
            latest = service._load(room["id"])
            return bool(latest and not latest["paused"] and latest["ticket"] == room["ticket"]
                        and _desk(latest) == models)

    try:
        if not current():
            return
        lineup, scene = _perform(service, room, room["state"], None, current)
        if not scene["lines"] and not scene["updates"]:
            return
        with service.lock:
            latest = service._load(room["id"])
            if (not latest or latest.get("capture") != room["capture"]
                    or latest["phase"] != "playing" or _desk(latest) != models):
                return
            if room.get("junqi_listen"):
                if latest["ticket"] != room["ticket"] or latest["paused"]:
                    return
                latest.pop("junqi_listen", None)
            state = latest["state"]
            event = next((e for e in state["log"] if e["turn"] == turn), None)
            if not event:
                return
            memory.attach_scene(state, event, lineup, scene)
            if turn < state["turn"] and scene["lines"]:
                latest["_late_dialogue"] = event
            service._save(latest)
    except Exception as exc:  # noqa: BLE001 - isolate optional chat from gameplay
        logging.getLogger(__name__).warning("Room reaction failed (%s)", type(exc).__name__)


def _deploy_batch(service, room, jobs, models):
    """Run independent armies together. Only the current ticket may save or retry."""
    bots = {s: task for s, task in jobs.items() if s in models}

    def current():
        latest = service._load(room["id"])
        if latest and latest["ticket"] == room["ticket"] and not latest["paused"]:
            return latest

    def deploy(slot):
        task = bots[slot]
        answer, row = service._bot(room, task, models)
        if row and row.get("failure_kind") in junqi.retryable:
            with service.lock:
                latest = current()
                if not latest:
                    return None
                latest["deployments"][slot]["retrying"] = True
                service._save(latest)
            answer, row = service._bot(room, task, models, correction=True)
        if row and row.get("failed"):
            raise _RoomPause(junqi.pause_reason(room["state"], slot, row.get("failure_kind")))
        return answer

    with service.lock:
        latest = current()
        if not latest:
            return
        progress = latest.setdefault("deployments", {})
        for slot in bots:
            progress[slot] = {"started": time.time()}
        service._save(latest)

    errors = []
    with ThreadPoolExecutor(max_workers=len(bots)) as pool:
        pending = {pool.submit(deploy, slot): slot for slot in bots}
        for future in as_completed(pending):
            slot = pending[future]
            with service.lock:
                latest = current()
                if not latest:
                    return
                status = latest["deployments"][slot]
                status["seconds"] = round(max(0, time.time() - status["started"]), 2)
                try:
                    latest["answers"][slot] = future.result()
                except Exception as exc:  # noqa: BLE001 - isolate failures and retain valid armies
                    status["failed"] = True
                    errors.append(
                        str(exc)
                        if isinstance(exc, _RoomPause)
                        else junqi.positions[slot] + "布阵失败，请重试布阵"
                    )
                _settle(latest)
                service._save(latest)
    # Don't enable resume until every in-flight response has been accounted for.
    if errors:
        with service.lock:
            latest = current()
            if latest:
                latest.update(paused=True, pause_reason="；".join(errors))
                service._save(latest)


def _perform(service, room, state, answers, current):
    models = _desk(room)
    allowed = _models(room)
    active = {s: m for s, m in models.items() if m in allowed}
    turn = state["turn"] if answers is None else state["turn"] + 1
    with room_usage.scope(service, room, None, "互动", turn), metering.capture(service, room) as record:
        performance, calls = junqi.reactions(state, answers, active, current)
        if record:
            for s, entry in calls:
                record(models[s], entry)
    for s, entry in calls:
        if service.meter:
            service.meter("junqi", models[s], entry)
    return performance


def run_pending(service, room):
    """Final move or a sealed move saved by an earlier server."""
    rid = room["id"]
    models = _desk(room)

    def current():
        with service.lock:
            latest = service._load(rid)
            return bool(
                latest
                and latest["ticket"] == room["ticket"]
                and not latest["paused"]
                and _desk(latest) == models
            )

    try:
        performance = _perform(service, room, room["state"], room["answers"], current)
    except Exception as exc:  # noqa: BLE001 - a failed reaction cannot undo the last move
        logging.getLogger(__name__).warning("Final reaction failed (%s)", type(exc).__name__)
        performance = _silent(models)
    with service.lock:
        latest = service._load(rid)
        if latest and latest["ticket"] == room["ticket"] and latest.get("junqi_reaction"):
            if _desk(latest) != models:
                performance = (models, {"lines": [], "updates": {}})
            _settle(latest, performance=performance)
            service._save(latest)


def run_batch(service, room, jobs, models, task):
    if task[1] != "deploy":
        return False
    _deploy_batch(service, room, jobs, models)
    return True
