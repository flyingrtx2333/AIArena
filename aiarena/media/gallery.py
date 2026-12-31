"""Catalog and delivery of explicitly published movies."""

import json
import os
import re
from functools import lru_cache
from pathlib import Path

from aiarena.paths import ROOT

HIGHLIGHTS = ROOT / "runs/highlights"
CATALOG = ROOT / "public/highlights/catalog.json"
ASSETS = Path(os.getenv("ORBIT_HIGHLIGHTS_DIR", HIGHLIGHTS / "preview"))
# Local release overrides are used for offline previews and isolated tests.
LOCAL = bool(os.getenv("ORBIT_HIGHLIGHT") or os.getenv("ORBIT_HIGHLIGHT_2"))
MOVIE_ROUTE = "/media/tetris-01-05.mp4"
# Only named releases are public. Never resolve a request against the media directory.
MOVIES = {
    "/media/tetris-17-21.mp4": Path(os.getenv("ORBIT_HIGHLIGHT_2", HIGHLIGHTS / "tetris-17-21.mp4")),
    MOVIE_ROUTE: Path(os.getenv("ORBIT_HIGHLIGHT", HIGHLIGHTS / "tetris-01-05.mp4")),
}


def _version(path):
    # Recheck even on range requests. An atomic unlist must take effect immediately.
    stat = path.stat()
    return stat.st_ino, stat.st_mtime_ns, stat.st_size


@lru_cache(maxsize=2)
def _read_catalog(path, version, local):
    films, routes = [], {}
    for film in json.loads(path.read_text(encoding="utf-8")):
        if film.get("hidden"):
            continue
        slug = film["id"]
        if not re.fullmatch(r"[a-z0-9-]+", slug):
            continue
        film.pop("thumbnail", None)
        film.pop("mobile", None)
        movie = f"/media/{slug}.mp4"
        cover = f"/highlights/{slug}.webp"
        if local:
            film.update(src=movie, cover=cover)
        else:
            if not (re.fullmatch(r"[a-f0-9]{20}\.mp4", film["src"])
                    and re.fullmatch(r"[a-f0-9]{20}\.webp", film["cover"])):
                continue
            # Only index validated releases. Keep the first match for duplicate slugs.
            routes.setdefault(movie, film["src"])
            routes.setdefault(cover, film["cover"])
            routes.setdefault(f"/highlights/{slug}.thumb.webp", film["cover"])
        films.append(film)
    return films, routes


def published_films():
    films, _ = _read_catalog(CATALOG, _version(CATALOG), LOCAL)
    # Offline preview files can appear or disappear independently of the catalog.
    return [film.copy() for film in films if not LOCAL or
            (film["src"] in MOVIES and MOVIES[film["src"]].is_file())]


def is_published(slug):
    if not isinstance(slug, str):
        return False
    if LOCAL:
        return any(f["id"] == slug for f in published_films())
    _, routes = _read_catalog(CATALOG, _version(CATALOG), False)
    return f"/media/{slug}.mp4" in routes


def _mobile_asset(movie):
    # A derivative is valid only while its exact published source still exists.
    mobile = movie.with_suffix(".mobile.mp4")
    return mobile if mobile.is_file() and movie.is_file() else None


@lru_cache(maxsize=2)
def _lobby_films(path, version, folder, folder_version):
    films, routes = _read_catalog(path, version, False)
    listings = []
    for film in films:
        slug = film["id"]
        revision = film["cover"].removesuffix(".webp")
        item = dict(film, src=f"/media/{slug}.mp4", cover=f"/highlights/{slug}.webp?v={revision}")
        if folder_version and (folder / film["cover"]).with_suffix(".thumb.webp").is_file():
            item["thumbnail"] = f"/highlights/{slug}.thumb.webp?v={revision}"
        if folder_version and _mobile_asset(folder / routes[item["src"]]):
            item["mobile"] = True
        listings.append(item)
    return listings


def lobby_films():
    if LOCAL:
        return published_films()
    try:
        folder_version = _version(ASSETS)
    except FileNotFoundError:
        folder_version = None
    return [f.copy() for f in _lobby_films(CATALOG, _version(CATALOG), ASSETS, folder_version)]


def from_lobby(headers, public):
    """Only serve published media to the arena. The host was validated by owner.Access."""
    origin = ("https://" if public else "http://") + headers["Host"].lower()
    return (
        headers.get("Referer", "").startswith(origin + "/")
        and headers.get("Sec-Fetch-Site", "same-origin") == "same-origin"
        and headers.get("Origin", origin) == origin
    )


def asset_path(path):
    """Resolve only allowlisted routes to validated local file names."""
    if LOCAL or not path.startswith(("/media/", "/highlights/")):
        return None
    _, routes = _read_catalog(CATALOG, _version(CATALOG), False)
    mobile = path.endswith(".mobile.mp4")
    name = routes.get(path.removesuffix(".mobile.mp4") + ".mp4" if mobile else path)
    if name is None:
        return None
    asset = ASSETS / name
    if mobile:
        return _mobile_asset(asset)
    if path.endswith(".thumb.webp"):
        thumb = asset.with_suffix(".thumb.webp")
        if thumb.is_file():
            return thumb
    return asset


def byte_range(header, length):
    if header is None:
        return 0, length - 1
    match = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})", header)
    if not match or not any(match.groups()):
        raise ValueError
    left, right = match.groups()
    start = int(left) if left else max(0, length - int(right))
    end = min(length - 1, int(right)) if left and right else length - 1
    if start > end:
        raise ValueError
    return start, end


def stream_movie(request, route, *, asset=None):
    try:
        file = (asset if asset is not None else MOVIES[route]).open("rb")
    except OSError:
        return request.send({}, 404)
    with file:
        length = os.fstat(file.fileno()).st_size
        header = request.headers.get("Range")
        try:
            start, end = byte_range(header, length)
        except ValueError:
            request.send_response(416)
            request.send_header("Content-Range", f"bytes */{length}")
            request.send_header("Content-Length", "0")
            request.end_headers()
            return
        remaining = end - start + 1
        request.send_response(206 if header else 200)
        request.send_header("Content-Type", "image/webp" if route.endswith(".webp") else "video/mp4")
        request.send_header("Accept-Ranges", "bytes")
        request.send_header("Content-Length", str(remaining))
        request.send_header("Cache-Control", "public, max-age=3600")
        if header:
            request.send_header("Content-Range", f"bytes {start}-{end}/{length}")
        request.end_headers()
        if request.command == "HEAD":
            return
        file.seek(start)
        try:
            while remaining:
                chunk = file.read(min(remaining, 256 * 1024))
                if not chunk:
                    break
                request.wfile.write(chunk)
                remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
