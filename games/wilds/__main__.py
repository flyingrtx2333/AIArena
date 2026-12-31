"""Loopback-only development preview. Optional model tests use the main debug ledger."""

import argparse
import json
from functools import partial
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from aiarena.lobby import pages
from aiarena.models import connections, debug_usage
from aiarena.paths import PUBLIC
from games.wilds import guide

FILES = {
    "/" + p.relative_to(PUBLIC).as_posix(): p
    for p in (PUBLIC / "games/wilds").iterdir()
    if p.suffix in (".js", ".css")
}
FILES.update(
    {
        "/" + name: PUBLIC / name
        for name in (
            "three.module.min.js",
            "three.core.min.js",
            "logos.js",
            "shared/locale.js",
            "shared/locale.css",
            "mark.svg",
        )
    }
)
MIME = {
    ".vert": "text/plain",
    ".frag": "text/plain",
    ".css": "text/css",
    ".js": "text/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
}


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def send(self, data, code=200, mime="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        return self.headers.get("Host") == self.server.address and self.headers.get(
            "Sec-Fetch-Site", "none"
        ) in ("none", "same-origin")

    def do_GET(self):
        navigation = (
            self.headers.get("Host") == self.server.address
            and self.headers.get("Sec-Fetch-Mode") == "navigate"
            and self.headers.get("Sec-Fetch-Dest") == "document"
            and urlsplit(self.path).path in ("/", "/games/wilds")
        )
        if not navigation and not self.allowed():
            return self.send({}, 403)
        path = urlsplit(self.path).path
        if path == "/api/hub/summary":
            return self.send({"models": connections.labels() if self.server.ledger else {}})
        if path == "/api/games/wilds/continuity":
            from games.wilds import stream

            try:
                after = int(parse_qs(urlsplit(self.path).query).get("after", ["0"])[0])
                return self.send(
                    stream.read(after)
                    if self.server.broadcast
                    else {"status": "waiting", "turns": [], "total": 0}
                )
            except (ValueError, OverflowError):
                return self.send({}, 400)
        if path == "/api/games/wilds/status":
            return self.send(
                {
                    "spectator": True,
                    "models": {},
                    "matches": [],
                    "id": 0,
                    "running": False,
                    "busy": False,
                    "error": "",
                    "streams": {},
                }
            )
        if self.path == pages.EN_URL:
            return self.send(pages.EN_BYTES)
        if self.path == pages.HANT_URL:
            return self.send(pages.HANT_BYTES)
        if path in FILES:
            f = FILES[path]
            return self.send(f.read_bytes(), mime=MIME[f.suffix])
        if path.startswith(("/shared/", "/logos/")):
            candidate = (PUBLIC / path.lstrip("/")).resolve()
            if (
                (candidate.is_relative_to(PUBLIC / "shared") or candidate.is_relative_to(PUBLIC / "logos"))
                and candidate.is_file()
                and candidate.suffix in MIME
            ):
                return self.send(candidate.read_bytes(), mime=MIME[candidate.suffix])
        page = pages.page_for(path)
        if page and page[1] in ("/", "/games/wilds"):
            html = pages.render(page[0], "/games/wilds", "", lambda *a, **kw: [], spectator=False)
            # A standalone preview has no authenticated lobby.
            prefix = pages.LANGUAGES[page[0]]
            link = f'<a href="{prefix}/" aria-label='.encode()
            html = html.replace(link, f'<a href="http://127.0.0.1:8770{prefix}/" aria-label='.encode())
            return self.send(html, mime="text/html")
        return self.send({}, 404)

    def do_POST(self):
        if (
            not self.allowed()
            or self.headers.get("Origin") != "http://" + self.server.address
            or self.headers.get_content_type() != "application/json"
            or not self.server.ledger
            or self.path != "/api/games/wilds/plan"
        ):
            return self.send({}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 32768:
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise TypeError
            chat = partial(
                debug_usage.chat,
                path=self.server.ledger,
                source="wilds",
                phase="town-"
                + (body["scenario"] if body.get("scenario") in guide.EXPERIMENTS else "unknown")
                + ("-v4" if body.get("scenario") == "lives" else "-v1"),
                turn=body.get("turn"),
            )
            return self.send(guide.choose(body, chat=chat))
        except HTTPException:
            return self.send({}, 502)
        except (ValueError, TypeError, OSError, RuntimeError):
            return self.send({}, 400)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8798)
    parser.add_argument(
        "--usage-db", help="Enable model tests against the main site's existing usage database"
    )
    parser.add_argument(
        "--broadcast", action="store_true", help="Follow settled main-site turns on loopback"
    )
    args = parser.parse_args()
    if args.usage_db:
        with debug_usage.ledger(args.usage_db):
            pass
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.address = "127.0.0.1:" + str(server.server_port)
        server.ledger = args.usage_db
        server.broadcast = args.broadcast
        print("http://" + server.address + "/games/wilds", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
