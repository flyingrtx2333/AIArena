"""Private room history and authenticated player actions."""

import logging
import time

from aiarena.cast import voice
from aiarena.rooms.service import GameUnavailable, RoomAccessError
from aiarena.rooms.state import _hash, _seat, hooks

from . import lobby

_DENIALS = {
    "room_unavailable": "房间已解散或过期",
    "session_required": "未识别到登录或访客凭证，请用原账号或原浏览器重连",
    "seat_required": "当前身份没有本房间的席位，请检查账号或联系房主",
    "invite_invalid": "邀请已失效，请向房主索取新邀请",
    "forbidden": "房间访问验证失败，请重试",
}


def deny(request, reason, action=None):
    # Only log fixed labels. A request can contain chat, seat tokens or credentials.
    operation = action if action in ("read", "join", "social", "act", "enter") else "other"
    logging.getLogger(__name__).warning("Room 403 time=%s action=%s reason=%s", int(time.time()), operation, reason)
    code = reason if reason in _DENIALS else "forbidden"
    return request.send({"code": code, "error": _DENIALS[code]}, 403)


def room_actor(request, role):
    if role == "owner":
        return "owner"
    member = request.server.players.profile(request.server.access, request)
    return member["id"] if member else None


def room_records(request, game, role, mid=None, turn=None, *, review=False):
    actor = room_actor(request, role)
    return request.app.private_rooms.room_history(game, request, actor, mid, turn, review=review)


def _room_voice(request, role, body):
    if role != "owner" or not isinstance(body.get("id"), str):
        return request.send({}, 403)
    service = request.app.private_rooms
    line = None
    with service.lock:
        room = service._load(body["id"])
        if (room and room.get("matchTag") and room.get("state")
                and _seat(room, "owner") and _hash(room["matchTag"]) == body.get("match")):
            lookup = getattr(hooks(room), "voice_line", None)
            if lookup:
                line = lookup(room, body.get("message"))
    # Never wait for the voice node or the browser while holding a game lock.
    if not line:
        return request.send({}, 403)
    return voice.room_speech(request, *line)


def action(request, role, body, *, with_navigation=False):
    if body.get("action") == "room_voice":
        return _room_voice(request, role, body)
    started = time.monotonic()
    if with_navigation:
        account, player = lobby.viewer(request, request.anonymous(role))
    elif role == "owner":
        player = request.server.players.owner_profile()
    else:
        player = request.server.players.profile(request.server.access, request)
    try:
        result, cookie = request.app.private_rooms.request(
            request, role, body, player, avatars_for=request.server.players.room_avatars
        )
    except GameUnavailable:
        return request.send({"error": "敬请期待"}, 403)
    except RoomAccessError as exc:
        return deny(request, exc.code, body.get("action"))
    except PermissionError:
        return deny(request, "forbidden", body.get("action"))
    if with_navigation:
        result["navigation"] = lobby.navigation(request, role, account)
    # Compress the private list and complete seat views in transit only.
    # Lobby invitations and small unchanged polls keep their existing path.
    operation = body.get("action")
    if role != "owner" and not player and (
        result.get("invited") or operation == "lookup" or result.get("me") and result.get("game")
    ):
        result["guest"] = True
    if operation == "index" or (operation in ("act", "read") and result.get("state")):
        return request.send(
            result, cookie=cookie, compress=True, timing={"room": time.monotonic() - started}
        )
    return request.send(result, cookie=cookie)
