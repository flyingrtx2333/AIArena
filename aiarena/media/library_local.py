"""Loopback entry for an Arena that is already running."""

import json
from http.client import HTTPConnection, HTTPException
from http.cookies import CookieError, SimpleCookie
from http.server import ThreadingHTTPServer

from aiarena.http.library import handle
from aiarena.http.response import ResponseHandler


class LocalLibrary(ResponseHandler):
    """Validate the shared, port-scoped Arena cookie against the running lobby on each request."""

    def owner_role(self):
        session = SimpleCookie(self.headers.get("Cookie", "")).get("arena_8770")
        if not session:
            return "deny"
        conn = HTTPConnection("127.0.0.1", 8770, timeout=5)
        try:
            conn.request("GET", "/api/hub/navigation", headers={"Cookie": session.OutputString()})
            res = conn.getresponse()
            if res.status == 200 and json.loads(res.read()).get("spectator") is False:
                return "owner"
        finally:
            conn.close()
        return "deny"

    def do_GET(self):
        if self.headers.get("Host") != "127.0.0.1:" + str(self.server.server_port):
            return self.send({}, 403)
        if self.path == "/" and self.command == "GET":
            self.send_response(302)
            self.send_header("Location", "/api/library/")
            self.end_headers()
            return
        if not self.path.startswith("/api/library/"):
            return self.send({}, 404)
        try:
            role = self.owner_role()
        except (CookieError, ValueError, HTTPException, OSError):
            return self.send({"error": "本机 Arena 登录服务暂不可用"}, 503)
        return handle(self, role)

    do_POST = do_GET


if __name__ == "__main__":
    from types import SimpleNamespace

    with ThreadingHTTPServer(("127.0.0.1", 18771), LocalLibrary) as server:
        server.access = SimpleNamespace(same_origin=lambda r: r.headers.get("Origin") == "http://127.0.0.1:18771")
        server.serve_forever()
