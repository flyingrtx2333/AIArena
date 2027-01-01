"""Profile pictures, sign-in and member sessions."""

import time
from urllib.parse import parse_qs

from aiarena.billing import budget, report, wallet
from aiarena.identity import members, player_identity


def avatar(request, raw_path):
    picture = request.server.players.owner_picture(raw_path[len("/api/avatars/") : -4])
    if not picture:
        return request.send({}, 404)
    return request.send(picture, mime="image/png", cache="private, no-cache")


def apple_return(request):
    access = request.server.access
    # Apple's form POST has no same-site cookie and must never issue one.
    if (
        access.audience(request) != "login"
        or request.headers.get("Origin") != player_identity.ISSUER
        or request.headers.get_content_type() != "application/x-www-form-urlencoded"
    ):
        return request.send({}, 403)
    try:
        size = int(request.headers.get("Content-Length", "0"))
        if not 0 < size <= 16384:
            raise ValueError
        params = parse_qs(request.rfile.read(size).decode(), max_num_fields=12)
        if not player_identity.browser_return(request.server.players, {k: v[0] for k, v in params.items()}):
            raise ValueError
    except ValueError:
        return request.send({}, 400)
    request.send_response(303)
    request.send_header("Cache-Control", "no-store")
    request.send_header("Location", "/#apple-complete")
    request.send_header("Content-Length", "0")
    request.end_headers()


def post(request, body):
    access = request.server.access
    if request.path == "/api/member/credits":
        return credits(request, body)
    if request.path.startswith("/api/member/"):
        players = request.server.players
        # Apple sign-in, linking and deletion share the same endpoint. Only
        # remove account permissions after a confirmed deletion.
        previous = players.profile(access, request) if request.path in ("/api/member/delete", "/api/member/apple") else None
        try:
            code, result, cookie = players.request(
                access, request, request.path.removeprefix("/api/member/"), body
            )
        except members.Limit as exc:
            return request.send({"error": str(exc), "retry": exc.retry}, 429)
        if previous and code == 200:
            with players.lock:
                deleted = not players.db.execute("SELECT 1 FROM players WHERE id=?", (previous["id"],)).fetchone()
            if deleted:
                rooms = request.app.private_rooms
                with rooms.lock, rooms.db:
                    rooms.db.execute("DELETE FROM room_ai_permissions WHERE account=?", (previous["id"],))
        if request.path == "/api/member/users" and code == 200 and result.get("users"):
            rooms = request.app.private_rooms
            with rooms.lock:
                for row in result["users"]:
                    row["credit"] = wallet.balance(rooms.db, row["id"])
        return request.send(result, code, cookie=cookie)
    if request.path in ("/api/login", "/api/account"):
        code, result, cookie = access.authenticate(request, body, change=request.path == "/api/account")
        return request.send(result, code, cookie=cookie)
    if request.path == "/api/logout":
        request.server.players.logout(access, request)
        return request.send({"ok": True}, cookie=access.logout(request))
    return request.send({}, 404)


def credits(request, body):
    """Resolve the payer from the authenticated session on every request."""
    players = request.server.players
    access = request.server.access
    rooms = request.app.private_rooms
    operation = body.get("operation", "read")
    identity = network = None
    if access.role(request) == "owner":
        if operation not in ("summary", "samples", "setBudget", "setRules", "read", "grant", "revoke"):
            return request.send({}, 403)
        player = body.get("id")
        if operation not in ("summary", "samples", "setBudget", "setRules"):
            with players.lock:
                if not isinstance(player, str) or not players.db.execute(
                    "SELECT 1 FROM players WHERE id=?", (player,)
                ).fetchone():
                    raise ValueError("用户不存在")
    else:
        me = players.profile(access, request)
        if not me or operation not in ("read", "claim") or "id" in body:
            return request.send({}, 403)
        player = me["id"]
        ip = request.client_address[0]
        if access.edge_key:
            ip = request.headers.get("X-Real-IP", ip)
        identity = players.tag("welcome", me["email"])
        network = players.tag("credit-limit", ip)
    with rooms.lock, rooms.db:
        rooms.expire(time.time())
        if operation == "summary":
            result = wallet.summary(rooms.db, days=body.get("days", 7), game=body.get("game", ""),
                                    code=body.get("code", ""), page=body.get("page", 1))
        elif operation == "setRules":
            result = wallet.set_rules(rooms.db, body, int(time.time()))
        elif operation == "setBudget":
            now = int(time.time())
            budget.update(rooms.db, body.get("limitFen"), body.get("version"), now)
            result = budget.overview(rooms.db, now)
        elif operation == "samples":
            result = report.samples(rooms.db)
        else:
            result = wallet.read(rooms.db, player, operation, identity=identity, network=network,
                                 before=body.get("before", 0))
    if operation == "summary":
        with players.lock:
            for item in result["matches"]:
                row = players.db.execute("SELECT name FROM players WHERE id=?", (item.pop("player"),)).fetchone()
                item["name"] = row[0] if row else ""
    return request.send(result)
