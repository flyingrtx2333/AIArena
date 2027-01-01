"""Local preview on this Mac. No public listener, redirects or arbitrary files."""

import json
import mimetypes
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit

from aiarena.http.response import ResponseHandler
from aiarena.paths import PUBLIC

from . import service

HOST = "127.0.0.1:18776"
ROUTE = "/games/crown"


class Preview(ResponseHandler):
    def allowed(self):
        return self.headers.get("Host") == HOST and self.headers.get(
            "Sec-Fetch-Site", "none"
        ) in ("same-origin", "none")

    def do_GET(self):
        url = urlsplit(self.path)
        navigation = (
            self.headers.get("Host") == HOST
            and self.headers.get("Sec-Fetch-Mode") == "navigate"
            and url.path in ("/", ROUTE, ROUTE + "/")
        )
        if not self.allowed() and not navigation:
            return self.send({}, 403)
        if url.path.startswith("/api/games/crown/"):
            return service.get(
                self, "owner", url.path.removeprefix("/api/games/crown/"), url.query
            )
        name = (
            "games/crown/index.html"
            if url.path in ("/", ROUTE, ROUTE + "/")
            else url.path[1:]
        )
        path = (PUBLIC / name).resolve()
        if not (
            path.is_file()
            and (
                path.parent == PUBLIC / "games/crown"
                and path.suffix in (".html", ".js", ".css", ".png", ".webp")
                or name in ("three.core.min.js", "three.module.min.js", "mark.svg")
            )
        ):
            return self.send({}, 404)
        data = path.read_bytes()
        if path.suffix == ".html":
            data = data.replace(b'href="/"', b'href="http://127.0.0.1:8770/"')
        self.send(
            data,
            mime=mimetypes.guess_type(name)[0] or "application/octet-stream",
            cache="no-store",
        )

    def do_POST(self):
        if not (
            self.allowed()
            and self.path == "/api/games/crown/start"
            and self.headers.get("Origin") == "http://" + HOST
            and self.headers.get_content_type() == "application/json"
        ):
            return self.send({}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 1024:
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise TypeError
            self.send(service.table.start(body), compress=True)
        except (ValueError, TypeError, OSError):
            self.send({"error": "无法开局，请检查参数及主站用量库"}, 400)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 18776), Preview) as server:
        server.serve_forever()
