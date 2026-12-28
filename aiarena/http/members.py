"""Profile pictures, sign-in and member sessions."""

from urllib.parse import parse_qs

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
    if request.path.startswith("/api/member/"):
        try:
            code, result, cookie = request.server.players.request(
                access, request, request.path.removeprefix("/api/member/"), body
            )
        except members.Limit as exc:
            return request.send({"error": str(exc), "retry": exc.retry}, 429)
        return request.send(result, code, cookie=cookie)
    if request.path in ("/api/login", "/api/account"):
        code, result, cookie = access.authenticate(request, body, change=request.path == "/api/account")
        return request.send(result, code, cookie=cookie)
    if request.path == "/api/logout":
        request.server.players.logout(access, request)
        return request.send({"ok": True}, cookie=access.logout(request))
    return request.send({}, 404)
