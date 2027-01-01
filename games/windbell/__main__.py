"""Loopback controls preview. Preview matches may only run local moves."""

import json
import mimetypes
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from aiarena.paths import PUBLIC, ROOT
from games.windbell.runner import WindbellManager

HOST = "127.0.0.1:8796"
GAME = "/games/windbell"
API = "/api" + GAME


class Preview(BaseHTTPRequestHandler):
    def send(self, data, code=200, mime="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        return self.headers.get("Host") == HOST and self.headers.get("Sec-Fetch-Site", "none") in (
            "none",
            "same-origin",
        )

    def do_GET(self):
        if not self.allowed():
            return self.send({}, 403)
        url = urlsplit(self.path)
        if url.path in ("/", GAME, GAME + "/"):
            page = (PUBLIC / GAME[1:] / "index.html").read_text()
            return self.send(
                page.replace("<body>", '<body data-preview="true">').encode(), mime="text/html; charset=utf-8"
            )
        if url.path == API + "/status":
            return self.send(self.server.game.status_payload())
        if url.path == API + "/calls":
            return self.send({"rows": [], "by_match": {}})
        if url.path == API + "/frame":
            params = parse_qs(url.query)
            try:
                return self.send(self.server.game.frame(int(params["id"][0]), int(params["turn"][0])))
            except (ValueError, KeyError, OverflowError):
                return self.send({}, 404)
        file = (PUBLIC / url.path.lstrip("/")).resolve()
        if (
            file.is_relative_to(PUBLIC)
            and file.is_file()
            and file.suffix in {".js", ".css", ".svg", ".webp", ".json"}
            and (
                file.parent in (PUBLIC, PUBLIC / "logos")
                or file.is_relative_to(PUBLIC / "shared")
                or file.parent == PUBLIC / GAME[1:]
            )
        ):
            return self.send(file.read_bytes(), mime=mimetypes.guess_type(file.name)[0])
        self.send({}, 404)

    def do_POST(self):
        if (
            not self.allowed()
            or self.headers.get("Origin") != "http://" + HOST
            or self.headers.get_content_type() != "application/json"
            or self.path != API + "/control"
        ):
            return self.send({}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 8192:
                return self.send({}, 413)
            self.server.game.control(json.loads(self.rfile.read(size)))
        except (ValueError, TypeError, AttributeError, KeyError, OverflowError):
            return self.send({"error": "预览仅能运行本地散步，请在站长大厅启动 AI 实验"}, 400)
        self.send({"ok": True})


if __name__ == "__main__":
    with (
        ThreadingHTTPServer(("127.0.0.1", 8796), Preview) as server,
        closing(WindbellManager(ROOT / ".worktrees/windbell/preview.sqlite", preview=True)) as game,
    ):
        server.game = game
        game.start()
        print("http://" + HOST + GAME, flush=True)
        server.serve_forever()
