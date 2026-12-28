"""Published films, share images and film administration."""

import os
import re
from urllib.parse import parse_qs

from aiarena.lobby import pages as arena_pages
from aiarena.media import film_admin, film_social, gallery

from . import lobby


def discussion(request, url):
    params = parse_qs(url.query, keep_blank_values=True)
    return film_social.discussion(
        request, params.get("id", [""])[0], before=params.get("before", [None])[0]
    )


def cover(request, role, raw_path):
    if role != "owner":
        return request.send({}, 403)
    picture = film_admin.preview_cover(raw_path.removeprefix("/api/films/covers/"))
    if not picture:
        return request.send({}, 404)
    return request.send(picture, mime="image/webp", cache="private, no-store")


def share(request, raw_path):
    # Sharing exposes only the public gallery's list images and a
    # fixed set of site screenshots, never the source media directory.
    picture = arena_pages.SHARE_IMAGES.get(raw_path)
    if film := re.fullmatch(r"/share/films/([a-z0-9-]+)\.webp", raw_path):
        picture = gallery.asset_path(f"/highlights/{film[1]}.thumb.webp")
    if not picture or not picture.is_file():
        return request.send({}, 404)
    with picture.open("rb") as file:
        stat = os.fstat(file.fileno())
        tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        fresh = request.headers.get("If-None-Match") == tag
        return request.send(
            b"" if fresh else file.read(),
            304 if fresh else 200,
            mime="image/webp" if raw_path.endswith(".webp") else "image/png",
            cache="no-cache",
            etag=tag,
        )


def watch(request, role, page, url):
    films = gallery.lobby_films()
    slug = next((f["id"] for f in films if page[1] == "/watch/" + f["id"]), None)
    guest = lobby.guest_navigation(request, role, page[1])
    discussion = cookie = None
    if slug and guest is not None and request.command == "GET":
        discussion, cookie = film_social.guest_preview(request, slug)
    return request.send(
        arena_pages.render(
            *page,
            url.query,
            request.app.page_matches,
            delivery=request.server.bundles,
            films=films,
            guest=guest,
            discussion=discussion,
        ),
        200 if slug else 404,
        mime="text/html; charset=utf-8",
        cache="no-store",
        cookie=cookie,
        compress=guest is not None,
    )


def post(request, body):
    if request.path == "/api/films/manage":
        return request.send(film_admin.manage(body))
    if request.path == "/api/films/discussion":
        return film_social.discussion(request, body.get("id"), body=body)
    if request.path == "/api/films/play":
        return request.send(film_admin.record(body))
    return request.send({}, 404)
