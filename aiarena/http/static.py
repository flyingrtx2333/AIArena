"""Versioned bundles, public pages and filesystem fallback."""

import hashlib
import mimetypes
import os

from aiarena.lobby import assets
from aiarena.lobby import pages as arena_pages
from aiarena.matches import history_store
from aiarena.media import gallery
from aiarena.paths import PUBLIC
from aiarena.registry import PLAYER_GAMES, PLAYER_PAGES, REGISTRY

from . import lobby
from . import rooms as rooms_api

GUEST_SHELL_TTL = 60


def bundle(request, raw_path):
    data = request.server.bundles.lookup(raw_path) if request.server.bundles else None
    if data is None:
        return request.send({}, 404)
    mime = "text/css" if raw_path.endswith(".css") else "text/javascript"
    return immutable(request, raw_path, data, mime)


def immutable(request, url, data, mime):
    """Only content-versioned public assets may use the long-lived cache."""
    tag = f'"{url.rsplit("/", 1)[-1]}"'
    fresh = any(
        v.strip().removeprefix("W/") in ("*", tag)
        for v in request.headers.get("If-None-Match", "").split(",")
    )
    return request.send(
        b"" if fresh else data,
        304 if fresh else 200,
        mime,
        cache="public, max-age=31536000, immutable",
        etag=tag,
        compress=True,
    )


def sitemap(request):
    matches = (row for g in PLAYER_GAMES for row in request.app.page_matches(g, limit=2000))
    body = arena_pages.sitemap(matches)
    tag = f'W/"{hashlib.sha256(body).hexdigest()}"'
    fresh = request.headers.get("If-None-Match") == tag
    return request.send(
        b"" if fresh else body,
        304 if fresh else 200,
        etag=tag,
        mime="application/xml; charset=utf-8",
        compress=True,
        snapshot=True,
    )


def history(request, role, page, url):
    anonymous = request.anonymous(role)
    fragment = request.headers.get("X-Arena-Fragment")
    if fragment == "restore":
        account, member = lobby.viewer(request, anonymous)
        actor = "owner" if role == "owner" else member["id"] if member else None
    else:
        actor = None if anonymous else rooms_api.room_actor(request, role)

    def history_matches(game, *, limit=None):
        flags = request.app.sources[game].status
        public = request.app.public_archives[game].history_index(flags)
        if anonymous or not REGISTRY[game].room_history:
            return public
        records = request.app.private_rooms.room_history(game, request, actor)
        return public.with_private(history_store.private_matches(game, records)) if records else public

    if fragment in ("results", "restore"):
        content = arena_pages.history_content(page[0], url.query, history_matches,
                                              fragment=True, spectator=role != "owner")
        if fragment == "restore":
            return request.send(
                dict(results=content, navigation=lobby.navigation(request, role, account), private=not anonymous),
                cache="private, no-store", compress=True,
            )
        return request.send(
            content.encode(),
            mime="text/html; charset=utf-8",
            cache="private, no-store",
            compress=True,
        )
    return request.send(
        arena_pages.render(
            *page,
            url.query,
            history_matches,
            delivery=request.server.bundles,
            guest=lobby.guest_navigation(request, role, page[1]),
            save_data=request.headers.get("Save-Data") == "on",
            public_history=anonymous,
            spectator=role != "owner",
        ),
        mime="text/html; charset=utf-8",
        cache="private, no-store",
        compress=True,
        snapshot=anonymous and not url.query,
        edge_ttl=5 if anonymous else 0,
    )


def render(request, role, page, url):
    if page[1] == "/rooms":
        anonymous = request.anonymous(role)
        # The plain signed-in shell contains no account or room records. A browser
        # may restore its layout, but must revalidate HTTP loads. The index and
        # all private history stay no-store, as do invites and direct actions.
        shell = not anonymous and not url.query
        return request.send(
            arena_pages.render(
                *page,
                url.query,
                request.app.page_matches,
                delivery=request.server.bundles,
                guest=lobby.guest_navigation(request, role, page[1]),
                spectator=role != "owner",
                save_data=request.headers.get("Save-Data") == "on",
            ),
            mime="text/html; charset=utf-8",
            cache="private, no-cache, must-revalidate" if shell else "private, no-store",
            compress=True,
            snapshot=anonymous and not url.query,
            edge_ttl=GUEST_SHELL_TTL if anonymous else 0,
        )
    # An external link can omit a Strict session cookie that the subsequent
    # same-origin API call will carry. Keep that two-step path for those arrivals.
    home = None
    edge_ttl = 0
    if page[1] == "/" and request.anonymous(role) and request.headers.get("Sec-Fetch-Site") != "cross-site":
        archives, live, board, _ = request.app.lobby_summary(guest=True)
        home = lobby.guest_lobby(request, archives, board, lobby.lobby_shared(request, role, live)).home
        edge_ttl = 1 if any(s.get("running") or s.get("busy") for s in live.values()) else 5
    elif (
        page[1].startswith("/games/")
        and page[1][7:] in arena_pages.PUBLIC_GAMES
        and request.anonymous(role)
    ):
        # Only the public shell. Status, replays and room requests stay live.
        edge_ttl = GUEST_SHELL_TTL
    return request.send(
        arena_pages.render(
            *page,
            url.query,
            request.app.page_matches,
            delivery=request.server.bundles,
            home=home,
            cups=lobby.recent_cups(request, 5) if page[1] == "/" and home is None else (),
            active=request.app.active_cast,
            save_data=request.headers.get("Save-Data") == "on",
            spectator=role != "owner",
        ),
        mime="text/html; charset=utf-8",
        compress=True,
        snapshot=page[1] == "/",
        edge_ttl=edge_ttl,
    )


def _coming_soon(request, page):
    request.send_response(303)
    prefix = arena_pages.LANGUAGES[page[0]] if page else ""
    request.send_header("Location", prefix + "/#all-games")
    request.send_header("Cache-Control", "no-store")
    request.send_header("Content-Length", "0")
    request.end_headers()


def serve(request, role, page, url, name):
    if role != "owner" and page and page[1].startswith("/games/") and page[1][7:] not in PLAYER_PAGES:
        return _coming_soon(request, page)
    # Packed routes render from a validated in-memory build. Only resolve
    # files for the source fallback, local-only game and static requests.
    if not (
        page
        and request.server.bundles
        and request.server.bundles.current
        and page[1] in request.server.bundles.current.templates
    ):
        root = PUBLIC.resolve()
        path = (root / assets.static_name(name)).resolve()
        if (
            not path.is_relative_to(root)
            or not path.is_file()
            or path == gallery.CATALOG
            or (path.parent == gallery.CATALOG.parent and not gallery.LOCAL)
        ):
            return request.send({}, 404)
        if role != "owner" and path.is_relative_to(root / "games"):
            game = path.relative_to(root / "games").parts[0]
            if game not in PLAYER_PAGES and (
                path.suffix == ".html" or (game in REGISTRY and REGISTRY[game].local and path.suffix in {".js", ".rig"})
            ):
                return _coming_soon(request, page)
    if page:
        if page[1] == "/history":
            return history(request, role, page, url)
        return render(request, role, page, url)
    if path.suffix == ".rig":
        return request.send(path.read_bytes(), mime="application/octet-stream", cache="private, max-age=3600")
    if path.suffix == ".mp4":
        return gallery.stream_movie(request, url.path, asset=path)
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    if ttl := assets.lifetime(path):
        # Validators and bytes refer to the same file even during atomic replacement.
        with path.open("rb") as file:
            stat = os.fstat(file.fileno())
            tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
            candidates = request.headers.get("If-None-Match", "").split(",")
            fresh = any(item.strip() in ("*", tag, tag[2:]) for item in candidates)
            return request.send(
                b"" if fresh else file.read(),
                304 if fresh else 200,
                mime,
                cache=f"public, max-age={ttl}, must-revalidate",
                etag=tag,
                compress=path.suffix in assets.CODE or path in assets.MANIFESTS,
            )
    request.send(
        path.read_bytes(),
        mime=mime,
    )
