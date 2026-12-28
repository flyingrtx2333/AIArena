"""Private room history and authenticated player actions."""


def room_records(request, game, role, mid=None, turn=None, *, review=False):
    member = None if role == "owner" else request.server.players.profile(request.server.access, request)
    actor = "owner" if role == "owner" else member["id"] if member else None
    return request.app.private_rooms.room_history(game, request, actor, mid, turn, review=review)


def post(request, body):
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
    return request.send(result, cookie=cookie)
