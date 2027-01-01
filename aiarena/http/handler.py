"""HTTP dispatch. Validate access once before handing a request to a route."""

from urllib.parse import parse_qs, urlsplit

from aiarena.cast import voice
from aiarena.lobby import pages as arena_pages
from aiarena.lobby import notices
from aiarena.media import gallery
from aiarena.models import connections
from aiarena.registry import DISABLED, PLAYER_GAMES, REGISTRY

from . import auth, games, library, lobby, media, members, models, rooms, static
from .response import ResponseHandler
from . import startup


class HTTP(ResponseHandler):
    def do_HEAD(self):
        if urlsplit(self.path).path.startswith("/api/"):
            return self.send({}, 404)
        return self.do_GET()

    def do_GET(self):
        access = self.server.access
        role = access.role(self)
        if role == "deny":
            return self.send({}, 403)
        url = urlsplit(self.path)
        raw_path = url.path
        if getattr(self.app, "starting", False) and startup.serve(self, role, url):
            return
        if raw_path.startswith("/api/library/"):
            return library.handle(self, role)
        if raw_path == "/api/rooms/index":
            if self.headers.get("Sec-Fetch-Site") == "cross-site" or (
                "Origin" in self.headers and not access.same_origin(self)
            ):
                return self.send({}, 403)
            return rooms.action(self, role, {"action": "index"}, with_navigation=url.query == "navigation=1")
        if raw_path == "/api/voice":
            game = parse_qs(url.query).get("game", [""])[0]
            return self.send(voice.availability(self, game), cache="no-store")
        if raw_path.startswith("/_assets/"):
            return static.bundle(self, raw_path)
        if raw_path.startswith("/api/avatars/") and raw_path.endswith(".png"):
            return members.avatar(self, raw_path)
        if raw_path == "/api/live":
            game = parse_qs(url.query).get("game", [""])[0]
            if role != "owner" and game in self.app.sources and game not in PLAYER_GAMES:
                return self.send({"error": "敬请期待"}, 403)
            return games.live(self, role, url)
        if raw_path == "/api/films/discussion":
            return media.discussion(self, url)
        if raw_path.startswith("/api/films/covers/"):
            return media.cover(self, role, raw_path)
        if raw_path.startswith("/share/"):
            return media.share(self, raw_path)
        if target := gallery.asset_path(raw_path):
            if not gallery.from_lobby(self.headers, access.host):
                return self.send({}, 403)
            return gallery.stream_movie(self, raw_path, asset=target)
        if gallery.LOCAL and raw_path in gallery.MOVIES:
            return gallery.stream_movie(self, raw_path)
        if self.path == arena_pages.EN_URL:
            return static.immutable(self, self.path, arena_pages.EN_BYTES, "application/json; charset=utf-8")
        if self.path == arena_pages.HANT_URL:
            return static.immutable(self, self.path, arena_pages.HANT_BYTES, "application/json; charset=utf-8")
        if raw_path == "/robots.txt":
            return self.send(arena_pages.ROBOTS, mime="text/plain; charset=utf-8")
        if raw_path == "/sitemap.xml":
            return static.sitemap(self)
        if raw_path in ("/en", "/zh-hant"):
            self.send_response(308)
            self.send_header("Location", raw_path + "/" + ("?" + url.query if url.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        game_path = raw_path.removeprefix("/en").removeprefix("/zh-hant")
        if game_path.startswith("/games/") and game_path.split("/")[2] in DISABLED:
            return self.send({}, 404)
        page = arena_pages.page_for(raw_path)
        if page and (page[1] == "/watch" or page[1].startswith("/watch/")):
            return media.watch(self, role, page, url)
        name = arena_pages.PAGES[page[1]] if page else raw_path[1:]
        if name == "api/hub/usage":
            return models.usage(self, role, url)
        if name.startswith("api/hub/"):
            return lobby.get(self, role, name, url)
        parts = games.LEGACY.get(name, name).split("/")
        if len(parts) == 4 and parts[:3] == ["api", "games", "crown"] and "crown" in REGISTRY:
            return REGISTRY["crown"].module("service").get(self, role, parts[3], url.query)
        if len(parts) == 4 and parts[:2] == ["api", "games"] and parts[2] in self.app.sources:
            if role != "owner" and parts[2] not in PLAYER_GAMES:
                return self.send({"error": "敬请期待"}, 403)
            return games.get(self, role, parts[2], parts[3], url)
        return static.serve(self, role, page, url, name)

    def do_POST(self):
        if getattr(self.app, "starting", False):
            if self.server.access.role(self) == "deny":
                return self.send({}, 403)
            return startup.unavailable(self)
        if self.path.startswith("/api/library/"):
            return library.handle(self, self.server.access.role(self))
        if self.path == "/api/member/apple-return":
            return members.apple_return(self)
        control = "/" + games.LEGACY.get(self.path[1:], self.path[1:])
        if (
            self.path in ("/api/control", "/api/games/starorbit/control")
            and control not in self.app.controls
        ):
            return self.send({}, 404)
        member_api = self.path.startswith("/api/member/")
        session = member_api or self.path in ("/api/login", "/api/logout", "/api/account")
        if not auth.authorize(self, control, session):
            return
        try:
            body = auth.read_body(self)
            if body is None:
                return
            if self.path in ("/api/member/notices", "/api/notices/manage"):
                return notices.post(self, body)
            if session:
                return members.post(self, body)
            if self.path == "/api/rooms":
                return rooms.action(self, self.server.access.role(self), body)
            if self.path == "/api/voice":
                return voice.speech(self, body)
            if self.path.startswith("/api/films/"):
                return media.post(self, body)
            if self.path == "/api/providers":
                return models.providers(self, body)
            return games.post(self, control, body)
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as e:
            self.send(
                {
                    "error": str(e)
                    if type(e) in (ValueError, connections.EmptyReply, connections.PlatformError)
                    else "参数无效或无法保存配置"
                },
                400,
            )
