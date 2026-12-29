"""Read-only lobby data and explicitly published movies."""

import json
import os
import re
from functools import lru_cache
from pathlib import Path

from aiarena.lobby.leaderboard import sqlite_token_totals
from aiarena.models.model_names import model_id, public_models
from aiarena.paths import ROOT
from aiarena.registry import schema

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


@lru_cache(maxsize=2)
def _read_catalog(path, version):
    return json.loads(path.read_text(encoding="utf-8"))


def published_films():
    # Recheck on every request, including video ranges. A publish or unlist
    # atomically replaces the catalog and must invalidate all derived URLs.
    stat = CATALOG.stat()
    entries = _read_catalog(CATALOG, (stat.st_ino, stat.st_mtime_ns, stat.st_size))
    films = []
    for entry in entries:
        film = entry.copy()
        film.pop("thumbnail", None)
        if film.get("hidden"):
            continue
        slug = film["id"]
        if not re.fullmatch(r"[a-z0-9-]+", slug):
            continue
        if LOCAL:
            src = f"/media/{slug}.mp4"
            if src not in MOVIES or not MOVIES[src].is_file():
                continue
            film.update(src=src, cover=f"/highlights/{slug}.webp")
        elif not (
            re.fullmatch(r"[a-f0-9]{20}\.mp4", film["src"])
            and re.fullmatch(r"[a-f0-9]{20}\.webp", film["cover"])
        ):
            continue
        films.append(film)
    return films


@lru_cache(maxsize=2)
def _thumbnails(folder, version, covers):
    # Only the presence of a thumbnail matters here. Its bytes and publication
    # are checked separately for each media request.
    return frozenset(name for name in covers if (folder / name).with_suffix(".thumb.webp").is_file())


def lobby_films():
    films = published_films()
    thumbnails = ()
    if films and not LOCAL:
        try:
            stat = ASSETS.stat()
        except FileNotFoundError:
            pass
        else:
            thumbnails = _thumbnails(ASSETS, (stat.st_ino, stat.st_mtime_ns), tuple(f["cover"] for f in films))
    for film in films:
        slug = film["id"]
        # A poster can be replaced independently of the video at the same slug.
        version = "" if LOCAL else "?v=" + film["cover"].removesuffix(".webp")
        if film["cover"] in thumbnails:
            film["thumbnail"] = f"/highlights/{slug}.thumb.webp{version}"
        film.update(src=f"/media/{slug}.mp4", cover=f"/highlights/{slug}.webp{version}")
    return films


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
    for film in published_films():
        if path == f"/media/{film['id']}.mp4":
            return ASSETS / film["src"]
        if path == f"/highlights/{film['id']}.webp":
            return ASSETS / film["cover"]
        if path == f"/highlights/{film['id']}.thumb.webp":
            cover = ASSETS / film["cover"]
            thumb = cover.with_suffix(".thumb.webp")
            return thumb if thumb.is_file() else cover
    return None


class LobbyStats:
    """One snapshot per game. Call under its lock, before adding any viewer data."""

    def __init__(self):
        self.snapshots = {}

    def read(self, game, db):
        version = (id(db), db.total_changes, db.execute("PRAGMA data_version").fetchone()[0])
        cached = self.snapshots.get(game)
        if cached and cached[0] == version and not db.in_transaction:
            return cached[1]

        # No frames, transcripts, per-seat usage reports or account data on this path.
        orbit = schema(game).json_result
        winner = "NULL" if orbit else "winner"
        rows = db.execute(
            f"SELECT id, created, latest, result, {winner}, json_extract(config, '$.models'), "
            "json_extract(config, '$.demo'), json_extract(config, '$.decision_mode') FROM matches ORDER BY id DESC"
        )
        matches = [
            dict(id=mid, created=created, latest=latest, result=json.loads(result) if orbit else result,
                 winner=won, config=dict(models=json.loads(models) if models else {}, demo=demo, decision_mode=mode))
            for mid, created, latest, result, won, models, demo, mode in rows
        ]
        totals = sqlite_token_totals(db, schema(game).prompt, schema(game).completion)
        if not db.in_transaction:
            self.snapshots[game] = (version, (matches, totals))
        return matches, totals


def recent_matches(archives, limit=12):
    """Keep a few finished matches per game, even when another game dominates."""
    rows = []
    for game, matches in archives.items():
        played = [
            m
            for m in matches
            if m["latest"] and m["result"] and not m["config"].get("demo")
        ]
        for m in sorted(
            played, key=lambda row: (row["created"], row["id"]), reverse=True
        )[:limit]:
            models = public_models(m["config"])
            rows.append(
                {
                    "game": game,
                    "id": m["id"],
                    "created": m["created"],
                    "turns": m["latest"],
                    "players": [model_id(model) for model in models.values()],
                }
            )
    return sorted(rows, key=lambda row: row["created"], reverse=True)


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
