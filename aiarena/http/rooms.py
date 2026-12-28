"""Private room history and authenticated player actions."""

import time


def room_records(request, game, role, mid=None, turn=None, *, review=False):
    member = None if role == "owner" else request.server.players.profile(request.server.access, request)
    actor = "owner" if role == "owner" else member["id"] if member else None
    return request.app.private_rooms.room_history(game, request, actor, mid, turn, review=review)


def post(request, body):
    started = time.monotonic()
    access = request.server.access
    role = access.role(request)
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
    if body.get("action") in ("act", "read") and result.get("game") == "junqi" and result.get("state"):
        # A private board includes the entire public conversation. Compress
        # this response in transit only, never cache it across seats.
        return request.send(
            result, cookie=cookie, compress=True, timing={"room": time.monotonic() - started}
        )
    return request.send(result, cookie=cookie)
