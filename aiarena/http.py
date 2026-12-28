"""Spectator and owner HTTP handlers. Listeners share one application."""

import gzip
import hashlib
import json
import mimetypes
import os
import re
import time
from functools import cached_property, lru_cache
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit

import games
import members
from aiarena.application import viewer_status
from aiarena.models import catalog, connections
from aiarena.models.catalog import MODELS
from aiarena.paths import ROOT
from games import (
    assets,
    film_admin,
    film_social,
    gallery,
    history_store,
    rooms,
    router_pricing,
    usage_audit,
    voice,
)
from games import live as spectator_live
from games import pages as arena_pages
from games.junqi import practice as junqi_practice
from games.mystery import practice as mystery_practice
from games.mystery import runner as mystery_runner
from games.sanguo import practice as sanguo_practice
from games.sanguo import runner as sanguo_runner
from games.strike import coach as strike_coach
from games.tiandao.ai import exhibition as tiandao_exhibition
from games.tycoon.ai import practice as tycoon_practice

PUBLIC = ROOT / "public"


def encode_json(item):
    return json.dumps(item, ensure_ascii=False, separators=(",", ":"))


@lru_cache(maxsize=24)
def _gzip_snapshot(data):
    # Key by the exact public bytes. Never reuse a stale status or retain account data.
    return gzip.compress(data, compresslevel=3, mtime=0)


class GuestLobby:
    """One public snapshot. No room history or account data is added here."""

    def __init__(self, archives, board, shared):
        self.board = board
        self.shared = shared
        self.recent = gallery.recent_matches(archives)

    @cached_property
    def home(self):
        return arena_pages.guest_home(self.shared, self.recent, self.board)

    @cached_property
    def api(self):
        data = dict(
            self.shared,
            catalog=games.CATALOG,
            leaderboard=self.board,
            recent=self.recent,
            joinedRooms={},
            canCreateRooms=False,
            account=None,
            models={},
            profiles={},
            spectator=True,
        )
        return encode_json(data).encode()


class HTTP(BaseHTTPRequestHandler):
    @property
    def app(self):
        return self.server.app

    timeout = 45

    def log_message(self, *args):
        pass

    def cacheable_edge_request(self):
        # Only the authenticated edge listener may opt a plain anonymous GET
        # into short-lived caching. Other clients retain normal cache policy.
        return (
            self.server.access.edge_key is not None
            and self.command == "GET"
            and "?" not in self.path
            and self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin", "same-site")
            and not any(
                self.headers.get(name)
                for name in (
                    "Cookie",
                    "Authorization",
                    "Range",
                    "Save-Data",
                    "X-Arena-Fragment",
                    "Cache-Control",
                    "Pragma",
                )
            )
        )

    def send(
        self,
        item,
        code=200,
        mime="application/json; charset=utf-8",
        cookie=None,
        *,
        cache=None,
        etag=None,
        compress=False,
        timing=None,
        snapshot=False,
        edge_ttl=0,
    ):
        data = item if isinstance(item, bytes) else encode_json(item).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        if timing:
            self.send_header(
                "Server-Timing", ", ".join(f"{k};dur={v * 1000:.2f}" for k, v in timing.items())
            )
        if mime.startswith("application/json"):
            self.send_header("X-Robots-Tag", "noindex")
        if compress:
            self.send_header("Vary", "Accept-Encoding")
            encodings = self.headers.get("Accept-Encoding", "").lower().split(",")
            if len(data) >= 1024 and any(enc.strip() == "gzip" for enc in encodings):
                # Compress before the uplink to the public reverse proxy.
                if snapshot and len(data) <= 512 * 1024:
                    data = _gzip_snapshot(data)
                elif cache and cache.startswith("public"):
                    data = assets.gzip_code(data)
                    if etag and not etag.startswith("W/"):
                        etag = "W/" + etag
                else:
                    data = gzip.compress(data, compresslevel=3, mtime=0)
                self.send_header("Content-Encoding", "gzip")
        if code != 304:
            self.send_header("Content-Length", str(len(data)))
        if etag:
            self.send_header("ETag", etag)
            if cache and cache.startswith("public"):
                self.send_header("X-Arena-Asset", "1")
        if edge_ttl and code == 200 and not cookie and self.cacheable_edge_request():
            self.send_header("X-Accel-Expires", str(edge_ttl))
            cache = "no-cache"
        self.send_header(
            "Cache-Control", cache or ("no-store" if mime.startswith("application/json") else "no-cache")
        )
        if code == 429:
            self.send_header("Retry-After", "60")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; "
            "media-src 'self'; style-src 'self' 'unsafe-inline'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
        )
        self.end_headers()
        if self.command == "HEAD" or code == 304:
            return
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_HEAD(self):
        if urlsplit(self.path).path.startswith("/api/"):
            return self.send({}, 404)
        return self.do_GET()

    def anonymous(self, role):
        access = self.server.access
        return (
            role != "owner"
            and not access.session_id(self)[1]
            and access.cookie + "_room_" not in self.headers.get("Cookie", "")
        )

    def lobby_shared(self, role, live):
        live["strike"] = {"coach": role == "owner"}
        return dict(
            films=gallery.lobby_films(),
            can_login=self.server.access.audience(self) == "login",
            roomGames=list(rooms.GAMES),
            mailReady=bool(self.server.players.mail.config),
            live=live,
        )

    def guest_lobby(self, archives, board, shared):
        # Recheck the live state and film catalog even when the board hasn't changed.
        cached = self.server.guest_summary
        if not cached or cached.board is not board or cached.shared != shared:
            cached = GuestLobby(archives, board, shared)
            self.server.guest_summary = cached
        return cached

    def guest_navigation(self, role, route):
        # No account fields in HTML, including during setup. A session always
        # uses the authenticated API, which validates expiry and suspension.
        access = self.server.access
        if role == "owner" or access.session_id(self)[1]:
            return None
        guest = dict(
            can_login=access.audience(self) == "login", mailReady=bool(self.server.players.mail.config)
        )
        if route == "/rooms" and access.cookie + "_room_" not in self.headers.get("Cookie", ""):
            guest["games"] = rooms.game_options()
        return guest

    def room_records(self, game, role, mid=None, turn=None, *, review=False):
        member = None if role == "owner" else self.server.players.profile(self.server.access, self)
        actor = "owner" if role == "owner" else member["id"] if member else None
        return self.app.private_rooms.room_history(game, self, actor, mid, turn, review=review)

    def replay_part(self, source, mid, turn, *, timeline=False, rail=False, count=None):
        def build(turn=turn):
            if timeline:
                data = source.timeline(mid, turn)
            else:
                data = source.frame(mid, turn)
            if rail:
                # Public portraits need the actual speakers, timing and failure flags.
                # No prompts, raw responses, thoughts or account-specific prices.
                rows = source.db.execute(
                    "SELECT turn,seat,model,seconds,reasoning_tokens,failed != '' FROM calls "
                    "WHERE match_id=? AND turn=? ORDER BY seq",
                    (mid, turn),
                )
                data["activity"] = [
                    dict(
                        turn=t,
                        seat=s,
                        model=m,
                        seconds=seconds,
                        reasoning_tokens=reasoning,
                        failed="推理失败" if failed else "",
                    )
                    for t, s, m, seconds, reasoning, failed in rows
                ]
            return encode_json(data).encode()

        with source.lock:
            if count is None:
                body, tag = self.server.replays.read(source.db, mid, (turn, timeline, rail), build)
            else:
                body, tag = self.server.replays.frames(source.db, mid, turn, count, rail, build)
        # Revalidate even public replays. A deletion or replacement must win.
        fresh = tag and self.headers.get("If-None-Match") == tag
        return self.send(
            b"" if fresh else body,
            304 if fresh else 200,
            etag=tag,
            cache="private, no-cache" if tag else None,
            compress=True,
            snapshot=bool(tag),
        )

    def do_GET(self):
        access = self.server.access
        role = access.role(self)
        if role == "deny":
            return self.send({}, 403)
        url = urlsplit(self.path)
        raw_path = url.path
        if raw_path == "/api/voice":
            game = parse_qs(url.query).get("game", [""])[0]
            return self.send(voice.availability(self, game), cache="no-store")
        if raw_path.startswith("/_assets/"):
            data = self.server.bundles.lookup(raw_path) if self.server.bundles else None
            if data is None:
                return self.send({}, 404)
            tag = f'"{raw_path.rsplit("/", 1)[-1]}"'
            fresh = any(
                v.strip().removeprefix("W/") in ("*", tag)
                for v in self.headers.get("If-None-Match", "").split(",")
            )
            return self.send(
                b"" if fresh else data,
                304 if fresh else 200,
                "text/css" if raw_path.endswith(".css") else "text/javascript",
                cache="public, max-age=31536000, immutable",
                etag=tag,
                compress=True,
            )
        if raw_path.startswith("/api/avatars/") and raw_path.endswith(".png"):
            picture = self.server.players.owner_picture(raw_path[len("/api/avatars/") : -4])
            if not picture:
                return self.send({}, 404)
            return self.send(picture, mime="image/png", cache="private, no-cache")
        if raw_path == "/api/live":
            game = parse_qs(url.query).get("game", [""])[0]
            if game not in self.app.sources:
                return self.send({}, 404)
            if not self.anonymous(role) or (self.headers.get("Origin") and not access.same_origin(self)):
                return self.send({}, 403)
            if "text/event-stream" not in self.headers.get("Accept", ""):
                return self.send({}, 406)
            feed = self.app.spectator_feed(game, game == "junqi" and access.audience(self) == "login")
            return spectator_live.stream(self, feed)
        if raw_path == "/api/films/discussion":
            params = parse_qs(url.query, keep_blank_values=True)
            return film_social.discussion(
                self, params.get("id", [""])[0], before=params.get("before", [None])[0]
            )
        if raw_path.startswith("/api/films/covers/"):
            if role != "owner":
                return self.send({}, 403)
            picture = film_admin.preview_cover(raw_path.removeprefix("/api/films/covers/"))
            if not picture:
                return self.send({}, 404)
            return self.send(picture, mime="image/webp", cache="private, no-store")
        if raw_path.startswith("/share/"):
            # Sharing exposes only the public gallery's list images and a
            # fixed set of site screenshots, never the source media directory.
            picture = arena_pages.SHARE_IMAGES.get(raw_path)
            if film := re.fullmatch(r"/share/films/([a-z0-9-]+)\.webp", raw_path):
                picture = gallery.asset_path(f"/highlights/{film[1]}.thumb.webp")
            if not picture or not picture.is_file():
                return self.send({}, 404)
            with picture.open("rb") as file:
                stat = os.fstat(file.fileno())
                tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                fresh = self.headers.get("If-None-Match") == tag
                return self.send(
                    b"" if fresh else file.read(),
                    304 if fresh else 200,
                    mime="image/webp" if raw_path.endswith(".webp") else "image/png",
                    cache="no-cache",
                    etag=tag,
                )
        if target := gallery.asset_path(raw_path):
            if not gallery.from_lobby(self.headers, access.host):
                return self.send({}, 403)
            return gallery.stream_movie(self, raw_path, asset=target)
        if gallery.LOCAL and raw_path in gallery.MOVIES:
            return gallery.stream_movie(self, raw_path)
        if self.path == arena_pages.EN_URL:
            return self.send(arena_pages.EN_BYTES, cache="public, max-age=31536000, immutable")
        if raw_path == "/robots.txt":
            return self.send(arena_pages.ROBOTS, mime="text/plain; charset=utf-8")
        if raw_path == "/sitemap.xml":
            matches = (
                row for g in arena_pages.PUBLIC_GAMES for row in self.app.page_matches(g, limit=2000)
            )
            body = arena_pages.sitemap(matches)
            tag = f'W/"{hashlib.sha256(body).hexdigest()}"'
            fresh = self.headers.get("If-None-Match") == tag
            return self.send(
                b"" if fresh else body,
                304 if fresh else 200,
                etag=tag,
                mime="application/xml; charset=utf-8",
                compress=True,
                snapshot=True,
            )
        if raw_path == "/en":
            self.send_response(308)
            self.send_header("Location", "/en/" + ("?" + url.query if url.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        page = arena_pages.page_for(raw_path)
        if page and (page[1] == "/watch" or page[1].startswith("/watch/")):
            films = gallery.lobby_films()
            slug = next((f["id"] for f in films if page[1] == "/watch/" + f["id"]), None)
            guest = self.guest_navigation(role, page[1])
            discussion = cookie = None
            if slug and guest is not None and self.command == "GET":
                discussion, cookie = film_social.guest_preview(self, slug)
            return self.send(
                arena_pages.render(
                    *page,
                    url.query,
                    self.app.page_matches,
                    delivery=self.server.bundles,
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
        name = arena_pages.PAGES[page[1]] if page else raw_path[1:]
        if name == "api/hub/usage":
            if role != "owner":
                return self.send({"error": "仅限站主"}, 403)
            sources = {game: (source.db, source.lock) for game, source in self.app.sources.items()}
            params = parse_qs(url.query)
            cursor = params.get("cursor", [""])[0]
            snapshot = params.get("snapshot") == ["1"]
            try:
                read = usage_audit.snapshot if snapshot else usage_audit.batch
                data = read(sources, cursor)
            except ValueError:
                return self.send({"error": "无效分页参数"}, 400)
            if snapshot and not cursor and not data["next"]:
                # Validate the entire projection, including repricing and retired matches.
                body = encode_json(data).encode()
                tag = f'W/"{hashlib.sha256(body).hexdigest()}"'
                fresh = self.headers.get("If-None-Match") == tag
                return self.send(b"" if fresh else body, 304 if fresh else 200, etag=tag, compress=True)
            return self.send(data, compress=snapshot)
        if name == "api/hub/history":
            # The same public match headers and finish timestamps as the website.
            rows = []
            for game in arena_pages.PUBLIC_GAMES:
                flags = self.app.sources[game].status
                rows.extend(
                    dict(row, finished=bool(row.get("finished")))
                    for row in self.app.public_archives[game].history(flags)
                )
            return self.send({"matches": rows}, compress=True, cache="no-store")
        if name == "api/hub/model-value":
            return self.send(self.app.value_board.read(), compress=True, edge_ttl=30)
        if name == "api/hub/leaderboard":
            _, _, board, timings = self.app.lobby_summary()
            return self.send({"leaderboard": board}, timing=timings, compress=True)
        if name == "api/hub/overview":
            if role != "owner":
                return self.send({}, 403)
            return self.send(
                dict(
                    live=self.app.lobby_summary(overview=True),
                    spectator=False,
                    modelCount=sum("|" in key for key in MODELS.copy()),
                    mailReady=bool(self.server.players.mail.config),
                ),
                compress=True,
            )
        if name in ("api/hub/summary", "api/hub/navigation"):
            anonymous = self.anonymous(role)
            account = None if anonymous else access.profile(self)
            member = None if anonymous or account else self.server.players.profile(access, self)
            if member:
                account = {k: v for k, v in member.items() if k != "id"} | {"member": True}
            elif account and not account["setup"]:
                account.update(self.server.players.owner_profile() or {})
            can_host = role == "owner" or bool(member)
            if name == "api/hub/navigation":
                # No game locks, archives, leaderboards, film catalog or room history.
                catalog = [
                    {k: g[k] for k in ("id", "title", "route") if k in g}
                    for g in games.CATALOG
                    if g["id"] in self.app.sources
                ]
                return self.send(
                    dict(
                        account=account,
                        spectator=role != "owner",
                        can_login=access.audience(self) == "login",
                        canCreateRooms=can_host,
                        roomGames=list(rooms.GAMES),
                        mailReady=bool(self.server.players.mail.config),
                        catalog=catalog,
                        models=MODELS.copy() if role == "owner" else {},
                        profiles=connections.public() if role == "owner" else {},
                    ),
                    compress=True,
                )
            archives, live, board, timings = self.app.lobby_summary(guest=anonymous)
            started = time.monotonic()
            shared = self.lobby_shared(role, live)
            if anonymous:
                cached = self.guest_lobby(archives, board, shared)
                return self.send(
                    cached.api,
                    compress=True,
                    snapshot=True,
                    timing=timings | {"viewer": time.monotonic() - started},
                )
            # Personal games are visible here, never in the public leaderboard.
            actor = "owner" if role == "owner" else member["id"] if member else None
            for game in ("junqi", "mafia"):
                archives[game] = archives[game] + self.app.private_rooms.room_history(game, self, actor)
            return self.send(
                {
                    "catalog": games.CATALOG,
                    "recent": gallery.recent_matches(archives),
                    **shared,
                    "joinedRooms": {} if can_host else self.app.private_rooms.joined_rooms(self),
                    "canCreateRooms": can_host,
                    "account": account,
                    "models": MODELS.copy() if role == "owner" else {},
                    "profiles": connections.public() if role == "owner" else {},
                    "spectator": role != "owner",
                    "leaderboard": board,
                },
                timing=timings | {"viewer": time.monotonic() - started},
                compress=True,
            )
        if name == "api/games/tiandao/demo":
            try:
                seed = int(parse_qs(url.query)["seed"][0])
                return self.send(tiandao_exhibition(seed), compress=True)
            except (ValueError, KeyError):
                return self.send({"error": "无效的演示种子"}, 400)
        if name == "api/games/mystery/rules":
            return self.send(mystery_runner.scripts.catalog(), compress=True, snapshot=True, edge_ttl=60)
        if name == "api/games/sanguo/rules":
            rules = sanguo_runner.engine
            return self.send(
                {
                    "skills": rules.SKILLS,
                    "cards": rules.CARDS,
                    "goals": rules.GOALS,
                    "rounds": rules.ROUNDS,
                },
                compress=True,
                snapshot=True,
                edge_ttl=60,
            )
        if name == "api/games/junqi/map":
            return self.send(junqi_practice.engine.MAP, compress=True, snapshot=True, edge_ttl=60)
        if name == "api/games/tycoon/practice":
            try:
                params = parse_qs(url.query)
                return self.send(
                    tycoon_practice(
                        int(params["seed"][0]),
                        params.get("moves", [""])[0],
                        classic=params.get("map") == ["classic"],
                    ),
                    compress=True,
                )
            except (ValueError, KeyError):
                return self.send({"error": "无效的试玩种子或记录"}, 400)
        parts = name.split("/")
        if len(parts) == 4 and parts[:2] == ["api", "games"] and parts[2] in self.app.arenas:
            mgr = self.app.arenas[parts[2]]
            if parts[3] == "status":
                if self.anonymous(role):
                    data = self.app.anonymous_status(
                        parts[2], parts[2] == "junqi" and access.audience(self) == "login"
                    )
                    return self.send(data, compress=True, snapshot=True)
                raw = (
                    mgr.status_payload()
                    if role == "owner"
                    else self.app.public_archives[parts[2]].status(mgr)
                )
                data = viewer_status(raw, role)
                if parts[2] in ("junqi", "mafia"):
                    data["matches"] = sorted(
                        data["matches"] + self.room_records(parts[2], role),
                        key=lambda m: m["created"],
                        reverse=True,
                    )
                if data["spectator"] and parts[2] in rooms.GAMES:
                    member = self.server.players.profile(access, self)
                    if parts[2] == "junqi":
                        data["can_login"] = not member and access.audience(self) == "login"
                    data["canCreateRooms"] = bool(member)
                    data["joinedRoom"] = None if member else self.app.private_rooms.joined(self, parts[2])
                return self.send(data)
            if parts[3] in ("frame", "frames") or (parts[2] == "mafia" and parts[3] == "timeline"):
                try:
                    params = parse_qs(url.query)
                    mid, turn = int(params["id"][0]), int(params["turn"][0])
                    if parts[3] == "timeline":
                        if mid <= 0:
                            return self.send({}, 404)
                        return self.replay_part(mgr, mid, turn, timeline=True)
                    rail = parts[2] in ("tank", "tetris") and params.get("rail") == ["1"]
                    if parts[3] == "frames":
                        return self.replay_part(mgr, mid, turn, rail=rail, count=int(params["count"][0]))
                    if parts[2] in ("junqi", "mafia") and mid < 0:
                        return self.send(
                            self.room_records(
                                parts[2], role, mid, turn, review=params.get("review") == ["1"]
                            ),
                            compress=True,
                        )
                    return self.replay_part(mgr, mid, turn, rail=rail)
                except (ValueError, KeyError, OverflowError):
                    return self.send({}, 404)
            if parts[3] != "calls":
                return self.send({}, 404)
            try:
                params = parse_qs(url.query)
                data = self.app.call_data(parts[2], params, role)
                return self.send(data, compress=True)
            except (ValueError, KeyError):
                return self.send({}, 400)
        if name == "api/status":
            if self.anonymous(role):
                return self.send(
                    self.app.anonymous_status("starorbit", False), compress=True, snapshot=True
                )
            reader = None if role == "owner" else self.app.public_archives["starorbit"]
            return self.send(viewer_status(self.app.orbit.status_payload(reader), role))
        if name == "api/counterplay":
            try:
                params = parse_qs(url.query)
                mid, day, index, dest = (int(params[k][0]) for k in ("id", "turn", "order", "dest"))
                return self.send(
                    self.app.orbit.variants(
                        mid, day, params["seat"][0], index, dest, params.get("tactic", [""])[0]
                    )
                )
            except (ValueError, KeyError) as e:
                return self.send({"error": str(e)}, 400)
        if name in ("api/frame", "api/timeline"):
            try:
                params = parse_qs(url.query)
                timeline = name == "api/timeline"
                turn = None if timeline else int(params["turn"][0])
                return self.replay_part(self.app.orbit, int(params["id"][0]), turn, timeline=timeline)
            except (ValueError, KeyError, OverflowError):
                return self.send({}, 404)
        if name == "api/calls":
            try:
                data = self.app.call_data("starorbit", parse_qs(url.query), role)
                return self.send(data, compress=True)
            except (KeyError, ValueError):
                return self.send({}, 400)
        # Packed routes render from a validated in-memory build. Only resolve
        # files for the source fallback, local-only game and static requests.
        if not (
            page
            and self.server.bundles
            and self.server.bundles.current
            and page[1] in self.server.bundles.current.templates
        ):
            root = PUBLIC.resolve()
            path = (root / name).resolve()
            if (
                not path.is_relative_to(root)
                or not path.is_file()
                or path == gallery.CATALOG
                or (path.parent == gallery.CATALOG.parent and not gallery.LOCAL)
            ):
                return self.send({}, 404)
            if role != "owner" and path in (
                root / "games/strike/index.html",
                root / "games/strike/game.js",
            ):
                self.send_response(303)
                self.send_header("Location", "/en/" if page and page[0] == "en" else "/")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
        if page:
            if page[1] == "/history":
                anonymous = self.anonymous(role)

                def history_matches(game, *, limit=None):
                    flags = self.app.sources[game].status
                    rows = self.app.public_archives[game].history(flags)
                    if anonymous or game not in ("junqi", "mafia"):
                        return rows
                    return rows + history_store.private_matches(game, self.room_records(game, role))

                if self.headers.get("X-Arena-Fragment") == "results":
                    content = arena_pages.history_content(
                        page[0], url.query, history_matches, fragment=True
                    )
                    return self.send(
                        content.encode(),
                        mime="text/html; charset=utf-8",
                        cache="private, no-store",
                        compress=True,
                    )
                return self.send(
                    arena_pages.render(
                        *page,
                        url.query,
                        history_matches,
                        delivery=self.server.bundles,
                        guest=self.guest_navigation(role, page[1]),
                        public_history=anonymous,
                    ),
                    mime="text/html; charset=utf-8",
                    cache="private, no-store",
                    compress=True,
                    edge_ttl=5 if anonymous else 0,
                )
            if page[1] == "/rooms":
                anonymous = self.anonymous(role)
                return self.send(
                    arena_pages.render(
                        *page,
                        url.query,
                        self.app.page_matches,
                        delivery=self.server.bundles,
                        guest=self.guest_navigation(role, page[1]),
                    ),
                    mime="text/html; charset=utf-8",
                    cache="private, no-store",
                    compress=anonymous,
                    edge_ttl=20 if anonymous else 0,
                )
            # An external link can omit a Strict session cookie that the subsequent
            # same-origin API call will carry. Keep that two-step path for those arrivals.
            home = None
            edge_ttl = 0
            if (
                page[1] == "/"
                and self.anonymous(role)
                and self.headers.get("Sec-Fetch-Site") != "cross-site"
            ):
                archives, live, board, _ = self.app.lobby_summary(guest=True)
                home = self.guest_lobby(archives, board, self.lobby_shared(role, live)).home
                edge_ttl = 1 if any(s.get("running") or s.get("busy") for s in live.values()) else 5
            elif (
                page[1].startswith("/games/")
                and page[1][7:] in arena_pages.PUBLIC_GAMES
                and self.anonymous(role)
            ):
                # Only the public shell. Status, replays and room requests stay live.
                edge_ttl = 15
            return self.send(
                arena_pages.render(
                    *page,
                    url.query,
                    self.app.page_matches,
                    delivery=self.server.bundles,
                    home=home,
                    active=self.app.active_cast,
                    save_data=self.headers.get("Save-Data") == "on",
                    spectator=role != "owner",
                ),
                mime="text/html; charset=utf-8",
                compress=True,
                snapshot=page[1] == "/",
                edge_ttl=edge_ttl,
            )
        if path.suffix == ".mp4":
            return gallery.stream_movie(self, raw_path, asset=path)
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        if ttl := assets.lifetime(path):
            # Validators and bytes refer to the same file even during atomic replacement.
            with path.open("rb") as file:
                stat = os.fstat(file.fileno())
                tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                candidates = self.headers.get("If-None-Match", "").split(",")
                fresh = any(item.strip() in ("*", tag, tag[2:]) for item in candidates)
                return self.send(
                    b"" if fresh else file.read(),
                    304 if fresh else 200,
                    mime,
                    cache=f"public, max-age={ttl}, must-revalidate",
                    etag=tag,
                    compress=path.suffix in assets.CODE or path in assets.MANIFESTS,
                )
        self.send(
            path.read_bytes(),
            mime=mime,
        )

    def do_POST(self):
        access = self.server.access
        if self.path == "/api/member/apple-return":
            # Apple's form POST has no same-site cookie and must never issue one.
            if (
                access.audience(self) != "login"
                or self.headers.get("Origin") != members.player_identity.ISSUER
                or self.headers.get_content_type() != "application/x-www-form-urlencoded"
            ):
                return self.send({}, 403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 16384:
                    raise ValueError
                params = parse_qs(self.rfile.read(size).decode(), max_num_fields=12)
                if not members.player_identity.browser_return(
                    self.server.players, {k: v[0] for k, v in params.items()}
                ):
                    raise ValueError
            except ValueError:
                return self.send({}, 400)
            self.send_response(303)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Location", "/#apple-complete")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        member_api = self.path.startswith("/api/member/")
        session = member_api or self.path in ("/api/login", "/api/logout", "/api/account")
        if not access.same_origin(self) or self.headers.get_content_type() != "application/json":
            return self.send({}, 403)
        if self.path == "/api/voice":
            if access.host or self.client_address[0] != "127.0.0.1" or access.role(self) == "deny":
                return self.send({}, 403)
        elif session:
            if access.audience(self) != "login":
                return self.send({}, 403)
        elif self.path in (
            "/api/games/junqi/practice",
            "/api/games/sanguo/practice",
            "/api/games/mystery/practice",
            "/api/rooms",
            "/api/films/play",
            "/api/films/discussion",
        ):
            if access.role(self) == "deny":
                return self.send({}, 403)
        elif (
            self.path
            not in (
                "/api/control",
                "/api/films/manage",
                "/api/providers",
                "/api/games/strike/plan",
                *self.app.controls,
            )
            or access.role(self) != "owner"
        ):
            return self.send({"error": "请返回大厅登录站主账号"}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            limit = 65536 if self.path in ("/api/member/sync", "/api/providers") else 8192
            if self.path == "/api/member/owner-profile":
                limit = members.AVATAR_ENCODED + 1024
                if access.role(self) != "owner":
                    # FRP can lose the 403 if we close while it is still sending
                    # a buffered upload. Discard only bounded, verified edge traffic.
                    if access.edge_key and 0 < size < limit:
                        self.rfile.read(size)
                    return self.send({}, 403)
            if not 0 < size < limit:
                raise ValueError("无效参数")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise TypeError("无效参数")
            if self.path == "/api/voice":
                return voice.speech(self, body)
            if self.path == "/api/films/manage":
                return self.send(film_admin.manage(body))
            if self.path == "/api/films/discussion":
                return film_social.discussion(self, body.get("id"), body=body)
            if self.path == "/api/films/play":
                return self.send(film_admin.record(body))
            if member_api:
                try:
                    code, result, cookie = self.server.players.request(
                        access, self, self.path.removeprefix("/api/member/"), body
                    )
                except members.Limit as exc:
                    return self.send({"error": str(exc), "retry": exc.retry}, 429)
                return self.send(result, code, cookie=cookie)
            if self.path == "/api/rooms":
                role = access.role(self)
                player = (
                    self.server.players.owner_profile()
                    if role == "owner"
                    else self.server.players.profile(access, self)
                )
                try:
                    result, cookie = self.app.private_rooms.request(
                        self, role, body, player, avatars_for=self.server.players.room_avatars
                    )
                except PermissionError:
                    return self.send({"error": "无法进入房间，请检查邀请或重新登录"}, 403)
                return self.send(result, cookie=cookie)
            if self.path in ("/api/login", "/api/account"):
                code, result, cookie = access.authenticate(self, body, change=self.path == "/api/account")
                return self.send(result, code, cookie=cookie)
            if self.path == "/api/logout":
                self.server.players.logout(access, self)
                return self.send({"ok": True}, cookie=access.logout(self))
            if self.path == "/api/games/junqi/practice":
                return self.send(junqi_practice.play(body))
            if self.path == "/api/games/sanguo/practice":
                return self.send(sanguo_practice.play(body))
            if self.path == "/api/games/mystery/practice":
                return self.send(mystery_practice.play(body), compress=True)
            if self.path == "/api/games/strike/plan":
                chat = usage_audit.metered(
                    connections.chat, self.app.orbit.db, self.app.orbit.lock, "strike"
                )
                return self.send(strike_coach.advise(body, chat=chat))
            if self.path in self.app.controls:
                self.app.controls[self.path].control(body)
                return self.send({"ok": True})
            if self.path == "/api/providers":
                action = body["action"]
                p = body["platform"] if action != "set-priority" else None
                if p == "qwen-tts":
                    return voice.manage(self, body)
                key = body.get("key", "")
                if p == "openrouter" and action == "prices":
                    return self.send({"prices": router_pricing.catalog_updates()})
                if action == "catalog":
                    items = connections.catalog(p, key)
                    result = {"items": items}
                    if p == "openrouter":
                        result["prices"] = {m: router_pricing.quote(m) for m in items}
                    return self.send(result)
                if action == "test":
                    preference = body.get("options", {}).get(body["model"])
                    preview = {}
                    if p == "openrouter":
                        if "routing" in body:
                            preview["routing"] = body["routing"]
                        if preference and "max_price" in preference:
                            preview["max_price"] = preference["max_price"]
                    chat = usage_audit.metered(
                        connections.chat, self.app.orbit.db, self.app.orbit.lock, "test"
                    )
                    chat(
                        p,
                        connections.token_for(p, key),
                        body["model"],
                        "仅回答 OK",
                        None,
                        preference,
                        **({"router_preview": preview} if preview else {}),
                    )
                    return self.send({"ok": True})
                if action not in ("save", "remove", "set-enabled", "set-priority"):
                    raise ValueError("无效操作")
                with self.app.orbit.lock:
                    if self.app.orbit.status["busy"] or self.app.orbit.status["running"]:
                        raise ValueError("请先暂停并等待当日结算")
                    old = connections.labels()
                    if action == "set-priority":
                        connections.set_priority(body["before"], body["ordered"])
                    elif action == "set-enabled":
                        connections.set_enabled(p, body["model"], body["enabled"])
                    else:
                        connections.save(
                            p,
                            key,
                            body.get("models"),
                            action == "remove",
                            body.get("options"),
                            routing=body.get("routing"),
                        )
                    catalog.refresh(old)
                    result = {"models": MODELS.copy(), "profiles": connections.public()}
                return self.send(result)
            self.app.orbit.control(body)
            self.send({"ok": True})
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as e:
            self.send(
                {
                    "error": str(e)
                    if type(e) in (ValueError, connections.EmptyReply, connections.PlatformError)
                    else "参数无效或无法保存配置"
                },
                400,
            )
