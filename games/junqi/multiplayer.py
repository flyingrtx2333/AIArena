"""Sealed deployments, annotations and reactions for four-player army chess."""

import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from aiarena.rooms.state import _desk, _hash, _models, _RoomPause, _settle, _tasks
from games.junqi import deployment, marks
from games.junqi import room as junqi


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


play_actions = {"mark": mark}


def begin(room):
    # Local formations are already on the initial board. No worker or
    # extra poll is needed for them.
    models = _desk(room)
    for slot, task in _tasks(room).items():
        if models.get(slot) == "local":
            room["answers"][slot], _ = junqi.bot(room["state"], task, models)


def seat_controls(room, data, seat, tasks, models, thinking):
    state = data["state"]
    if room["phase"] == "playing" and room.get("capture"):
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


def resolve_wave(room, performance):
    if room["state"]["phase"] == "play" and (
        performance is not None or (room.get("models") and any("|" in m for m in _desk(room).values()))
    ):
        if performance is None:
            # Keep this move sealed until the worker returns. Replays then
            # contain one immutable frame, including the last move of a game.
            room["junqi_reaction"] = True
            return
        room.pop("junqi_reaction", None)
        state = junqi.resolve(room["state"], room["answers"], performance=performance)
    else:
        state = junqi.resolve(room["state"], room["answers"])
    return state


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


def reaction(service, room):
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

    allowed = _models(room)
    active = {s: m for s, m in models.items() if m in allowed}
    performance, calls = junqi.reactions(room["state"], room["answers"], active, current)
    if service.meter:
        for s, entry in calls:
            service.meter("junqi", models[s], entry)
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
