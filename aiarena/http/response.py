"""Common response encoding, HTTP validators and anonymous edge caching."""

import gzip
import json
from functools import lru_cache
from http.server import BaseHTTPRequestHandler

from aiarena.lobby import assets


def encode_json(item):
    return json.dumps(item, ensure_ascii=False, separators=(",", ":"))


@lru_cache(maxsize=24)
def _gzip_snapshot(data):
    # Key by the exact public bytes. Never reuse a stale status or retain account data.
    return gzip.compress(data, compresslevel=3, mtime=0)


class ResponseHandler(BaseHTTPRequestHandler):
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

    def accepts_gzip(self):
        encodings = self.headers.get("Accept-Encoding", "").lower().split(",")
        return any(enc.strip() == "gzip" for enc in encodings)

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
        gzipped=False,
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
        if compress or gzipped:
            self.send_header("Vary", "Accept-Encoding")
            if not gzipped and len(data) >= 1024 and self.accepts_gzip():
                # Compress before the uplink to the public reverse proxy.
                if snapshot and len(data) <= 512 * 1024:
                    data = _gzip_snapshot(data)
                elif cache and cache.startswith("public"):
                    data = assets.gzip_code(data)
                    if etag and not etag.startswith("W/"):
                        etag = "W/" + etag
                else:
                    data = gzip.compress(data, compresslevel=3, mtime=0)
                gzipped = True
            if gzipped:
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
        if code == 503:
            self.send_header("Retry-After", "2")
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

    def anonymous(self, role):
        access = self.server.access
        return (
            role != "owner"
            and not access.session_id(self)[1]
            and access.cookie + "_room_" not in self.headers.get("Cookie", "")
        )
