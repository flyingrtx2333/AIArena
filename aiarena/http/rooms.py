"""Private room history and authenticated player actions."""

import time


def room_actor(request, role):
    if role == "owner":
        return "owner"
    member = request.server.players.profile(request.server.access, request)
    return member["id"] if member else None


def room_records(request, game, role, mid=None, turn=None, *, review=False):
    actor = room_actor(request, role)
    return request.app.private_rooms.room_history(game, request, actor, mid, turn, review=review)


def action(request, role, body):
    started = time.monotonic()
    access = request.server.access
    player = (
        request.server.players.owner_profile()
        if role == "owner"
        else request.server.players.profile(access, request)
    )
    try:
        result, cookie = request.app.private_rooms.request(
            request, role, body, player, avatars_for=request.server.players.room_avatars
        )
    except PermissionError:
        return request.send({"error": "无法进入房间，请检查邀请或重新登录"}, 403)
    # Compress the private list and complete seat views in transit only.
    # Lobby invitations and small unchanged polls keep their existing path.
    operation = body.get("action")
    if operation == "index" or (operation in ("act", "read") and result.get("state")):
        return request.send(
            result, cookie=cookie, compress=True, timing={"room": time.monotonic() - started}
        )
    return request.send(result, cookie=cookie)
