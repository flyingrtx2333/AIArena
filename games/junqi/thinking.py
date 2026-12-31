"""A bounded, private update while another player has the turn."""

import logging
import threading
import time

from aiarena.models import connections
from games.junqi import ai, engine, general, memory, player, room_usage

_slots = threading.BoundedSemaphore(2)


class _Expired(ValueError):
    """The live room has already moved on."""


def candidate(state):
    """Only research an explicit question from the last settled play."""
    if state["result"] or len(state["log"]) < 2:
        return None
    seat = state["log"][1]["seat"]
    book = state.get("_books", {}).get(seat, {})
    records = book.get("decisions")
    if (
        seat != state["active"]
        and state["players"][seat]["alive"]
        and records
        and book.get("study")
        and records[-1]["步"] == state["turn"] - 1
        and records[-1]["步"] > memory.objective_cutoff(state, seat)
        and book.get("reviewed") != state["turn"]
    ):
        return seat
    return None


def apply(state, seat, model, turn, patch):
    book = state.get("_books", {}).get(seat, {})
    if state["turn"] != turn or candidate(state) != seat or book.get("owner") != model:
        return False
    updated = memory.update_intent(book.get("intent", {}), patch, turn)
    state["_books"] = {
        **state["_books"],
        seat: dict(book, intent=updated, reviewed=turn, study=""),
    }
    return True


def consider(state, seat, models, trace, current, meter=None):
    opts = ai.settings_for(models[seat])

    def send(**params):
        if not current():
            raise _Expired("等待已结束")
        start = time.monotonic()
        row = {"model": models[seat], "failed": ""}
        try:
            text, usage = ai.agent_chat(
                models[seat], opts, connections.capped(opts["budget"], 3072), **params
            )
        except Exception as exc:
            usage = getattr(exc, "usage", None) or {}
            row["failed"] = type(exc).__name__
            raise
        finally:
            if meter:
                row["seconds"] = round(time.monotonic() - start, 3)
                ai.record_usage(row, usage)
                meter("junqi", models[seat], row)
        return text, usage

    return player.reflect(state, seat, models, send, trace)


def enabled(room):
    return (
        not general.enabled()
        and player.reflection_enabled()
        and not room.get("charge")
        and bool(room.get("matchTag"))
    )


def background(service, room):
    from aiarena.rooms.state import _desk, _models, _same_assignment

    seat = candidate(room["state"])
    desk = _desk(room)
    model = desk.get(seat, "")
    if not enabled(room) or "|" not in model or not _slots.acquire(blocking=False):
        return
    turn = room["state"]["turn"]
    models = {s: desk.get(s, "玩家") for s in engine.SEATS}

    def current_room():
        live = service._load(room["id"])
        if (
            live
            and live["phase"] == "playing"
            and not live["paused"]
            and live["ticket"] == room["ticket"]
            and live.get("matchTag") == room["matchTag"]
            and _same_assignment(room, live, seat)
            and _desk(live) == desk
            and model in _models(live)
            and enabled(live)
            and candidate(live["state"]) == seat
            and live["state"]["_books"][seat]["owner"] == model
        ):
            return live

    def current():
        with service.lock:
            return bool(current_room())

    try:
        with room_usage.scope(service, room, seat, "等待研判", turn):
            patch = consider(room["state"], seat, models, [], current, service.meter)
        with service.lock:
            latest = current_room()
            if latest and apply(latest["state"], seat, model, turn, patch):
                service._save(latest)
    except _Expired:
        return
    except Exception as exc:  # noqa: BLE001 - isolate optional work from the room
        logging.getLogger(__name__).warning(
            "Junqi reflection skipped (%s)", type(exc).__name__
        )
    finally:
        _slots.release()
