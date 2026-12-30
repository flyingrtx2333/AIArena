"""A bounded, private update while another player has the turn."""

import logging
import threading
import time

from aiarena.agents import intent
from aiarena.models import connections
from aiarena.models.model_names import route_key
from games.junqi import ai, engine, player, room_usage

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
        and book.get("reviewed") != state["turn"]
    ):
        return seat
    return None


def apply(state, seat, model, turn, patch):
    book = state.get("_books", {}).get(seat, {})
    if state["turn"] != turn or candidate(state) != seat or book.get("owner") != model:
        return False
    updated = intent.update(book.get("intent", {}), patch, turn)
    state["_books"] = {
        **state["_books"],
        seat: dict(book, intent=updated, reviewed=turn, study=""),
    }
    return True


def consider(state, seat, models, trace, current, meter=None):
    platform, name = route_key(models[seat]).split("|", 1)
    opts = ai.settings_for(models[seat])

    def send(**params):
        if not current():
            raise _Expired("等待已结束")
        start = time.monotonic()
        row = {"model": models[seat], "failed": ""}
        try:
            text, usage = room_usage.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                connections.capped(opts["budget"], 3072),
                ai.transport_options(models[seat], opts),
                None,
                single_attempt=True,
                **params,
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
        player.reflection_enabled(room["state"])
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
