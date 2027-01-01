"""Authorize JSON routes before reading a bounded request body."""

import json

from aiarena.identity import members
from aiarena.registry import PLAYER_GAMES, PRACTICE_POST

from . import rooms


def authorize(request, control, session):
    access = request.server.access
    same_origin = access.same_origin(request)
    if not same_origin or request.headers.get_content_type() != "application/json":
        if request.path == "/api/rooms":
            rooms.deny(request, "origin" if not same_origin else "content_type")
        else:
            request.send({}, 403)
        return False
    if request.path == "/api/voice":
        if access.host or request.client_address[0] != "127.0.0.1" or access.role(request) == "deny":
            request.send({}, 403)
            return False
    elif session:
        if access.audience(request) != "login":
            request.send({}, 403)
            return False
    elif request.path in (
        *PRACTICE_POST,
        "/api/games/junqi/formations",
        "/api/games/moto/duel",
        "/api/rooms",
        "/api/films/play",
        "/api/films/discussion",
    ):
        role = access.role(request)
        if role == "deny":
            if request.path == "/api/rooms":
                rooms.deny(request, "audience")
            else:
                request.send({}, 403)
            return False
        if role != "owner" and control in PRACTICE_POST and PRACTICE_POST[control].key not in PLAYER_GAMES:
            request.send({"error": "敬请期待"}, 403)
            return False
        if role != "owner" and request.path == "/api/games/moto/duel" and "moto" not in PLAYER_GAMES:
            request.send({"error": "敬请期待"}, 403)
            return False
    elif (
        control
        not in (
            "/api/films/manage",
            "/api/notices/manage",
            "/api/providers",
            "/api/games/strike/plan",
            "/api/games/life/plan",
            "/api/games/windbell/plan",
            "/api/games/newworld/plan",
            "/api/games/crown/start",
            "/api/games/wilds/plan",
            *request.app.controls,
        )
        or access.role(request) != "owner"
    ):
        request.send({"error": "请返回大厅登录站主账号"}, 403)
        return False
    return True


def read_body(request):
    access = request.server.access
    size = int(request.headers.get("Content-Length", "0"))
    limit = 65536 if request.path in ("/api/member/sync", "/api/providers", "/api/notices/manage") else 8192
    if request.path == "/api/games/moto/duel":
        limit = 131072
    if request.path == "/api/games/newworld/plan" and access.role(request) == "owner":
        limit = 196608  # One bounded first-person JPEG and local sensations.
    if request.path == "/api/member/owner-profile":
        limit = members.AVATAR_ENCODED + 1024
        if access.role(request) != "owner":
            # FRP can lose the 403 if we close while it is still sending
            # a buffered upload. Discard only bounded, verified edge traffic.
            if access.edge_key and 0 < size < limit:
                request.rfile.read(size)
            request.send({}, 403)
            return None
    if not 0 < size < limit:
        raise ValueError("无效参数")
    body = json.loads(request.rfile.read(size))
    if not isinstance(body, dict):
        raise TypeError("无效参数")
    return body
