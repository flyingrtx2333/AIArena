"""Shared seat identity, action tickets and simultaneous decision boundaries."""

import hashlib
import secrets

from aiarena.billing import pricing
from aiarena.contracts import RoomGame
from aiarena.models import model_names
from aiarena.models.catalog import MODELS
from aiarena.registry import REGISTRY, ROOM_GAMES

GAMES: dict[str, RoomGame] = {key: REGISTRY[key].module("room") for key in ROOM_GAMES}


def hooks(room):
    spec = REGISTRY[room["game"]]
    return spec.module("multiplayer") if spec.room_hooks else None


class _RoomPause(ValueError):
    """A fixed message safe for the host. Never wrap a provider exception."""


def _host(room):
    return room.get("manager", "owner")


def _site_managed(room):
    return _host(room) == "owner" and room.get("creator", "owner") == "owner"


def _public_lineup(room):
    return room["game"] in pricing.GAMES and not _site_managed(room)


def _default_model(room):
    if _public_lineup(room):
        return ""
    return getattr(GAMES[room["game"]], "default_model", "local")


def _is_site_owner(room, seat):
    member = room["members"].get(seat)
    return bool(member and member["id"] == "owner" and room.get("creator", "owner") == "owner")


def _public_model(key):
    if not key:
        return ""
    if key == "local":
        return "ai"
    return model_names.character(key) or "ai"


def public_records(value):
    """Project stored reports without modifying the live engine or the owner's archive."""
    if isinstance(value, list):
        return [public_records(row) for row in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for key, item in value.items():
        if key in ("provider", "platform", "billing"):
            continue
        if key == "model":
            result[key] = _public_model(value.get("avatar") or item)
        elif key == "models" and isinstance(item, dict):
            result[key] = {s: m if m == "真人" else _public_model(m) for s, m in item.items()}
        else:
            result[key] = public_records(item)
    return result


def _public_options(options):
    return {k: v for k, v in options.items() if k == "local" or "|" not in k}


def _models(room):
    options = {"local": "本地策略"} if _default_model(room) == "local" else {}
    if not _site_managed(room):
        options.update(pricing.routes(room))
        # Keep already-started legacy games playable, without allowing new
        # assignments or silently switching an existing seat to a paid route.
        if room["phase"] == "playing" and room["game"] == "junqi" and "local" in room.get("models", {}).values():
            options["local"] = "本地策略"
        return options
    options.update({k: v for k, v in MODELS.copy().items() if "|" in k})
    if room["game"] in pricing.GAMES:
        actors = list(pricing.cast_routes(owner=True))
        if room["phase"] != "lobby":
            # Owner rooms also retain their selected character after rebinding.
            actors.extend(k for k in room.get("models", {}).values()
                          if model_names.stand_in(k) in model_names.PUBLIC_CAST)
        for key in actors:
            route = model_names.route_key(key)
            if route in options:
                options[key] = options[route]
    return options


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _desk(room):
    return {
        s: model
        for s, model in room["models"].items()
        if s not in room["members"] and s not in room.get("invites", {})
    }


def _seat(room, identity):
    return next((s for s, m in room["members"].items() if m["id"] == identity), None)


def _same_assignment(before, after, seat):
    return before.get("model_changes", {}).get(seat) == after.get("model_changes", {}).get(seat)


def _new_ticket():
    return secrets.token_urlsafe(12)


def _tasks(room):
    if room["phase"] != "playing":
        return {}
    game = GAMES[room["game"]]
    if hasattr(game, "reopen"):
        game.reopen(room["state"], room["answers"])
    return game.pending(room["state"], room["answers"])


def _settle(room, *, performance=None):
    """Commit a complete wave. Never synthesize missing human choices."""
    game = GAMES[room["game"]]
    adapter = hooks(room)
    while room["phase"] == "playing" and not _tasks(room):
        if hasattr(adapter, "resolve_wave"):
            state = adapter.resolve_wave(room, performance)
            if state is None:  # Wait for the game's post-move performance.
                return
        else:
            state = game.resolve(room["state"], room["answers"])
        room.update(state=state, answers={}, ticket=_new_ticket())
        for key in getattr(adapter, "wave_fields", ()):
            room.pop(key, None)
        if state["result"]:
            room["phase"] = "finished"
        elif hasattr(adapter, "after_wave"):
            adapter.after_wave(room, state)
