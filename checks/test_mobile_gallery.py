"""Exercise the media handler over a local socket pair without booting any games."""

import json
import socket
import tempfile
import threading
import unittest
from http.client import HTTPResponse
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.http.handler import HTTP
from aiarena.identity.owner import Access
from aiarena.media import gallery


class MobileGallery(unittest.TestCase):
    path = "/media/test-1.mobile.mp4"

    def request(self, *, method="GET", path=None, **headers):
        access = Access(SimpleNamespace(lock=threading.Lock()), 0, "arena.example")
        fields = {"Host": access.host, "Referer": "https://arena.example/watch/test-1", **headers}
        request = [f"{method} {path or self.path} HTTP/1.0", *(f"{k}: {v}" for k, v in fields.items())]
        client, server = socket.socketpair()
        with client, server:
            client.sendall(("\r\n".join(request) + "\r\n\r\n").encode())
            HTTP(server, ("127.0.0.1", 1), SimpleNamespace(access=access))
            server.shutdown(socket.SHUT_WR)
            with HTTPResponse(client, method=method) as response:
                response.begin()
                return response.status, response.headers, response.read()

    def test_mobile_follows_source_and_publication(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            catalog = root / "catalog.json"
            source = root / ("b" * 20 + ".mp4")
            mobile = source.with_suffix(".mobile.mp4")
            film = dict(id="test-1", src=source.name, cover="c" * 20 + ".webp", mobile=mobile.name)
            catalog.write_text(json.dumps([film]))
            with patch.multiple(gallery, CATALOG=catalog, ASSETS=root, LOCAL=False):
                source.write_bytes(b"original")
                self.assertNotIn("mobile", gallery.lobby_films()[0])
                self.assertEqual(self.request()[0], 404)
                mobile.write_bytes(b"abcdef")
                listing = gallery.lobby_films()[0]
                self.assertIs(listing["mobile"], True)
                self.assertEqual(listing["src"], "/media/test-1.mp4")
                self.assertNotIn(source.stem, json.dumps(listing))
                self.assertFalse(gallery.is_published("test-1.mobile"))
                self.assertEqual(self.request(path="/media/" + mobile.name)[0], 404)
                self.assertEqual(self.request(path=listing["src"])[2], b"original")
                self.assertEqual(self.request(Referer="https://other.example/")[0], 403)
                self.assertEqual(self.request(Host="other.example")[0], 403)
                self.assertEqual(self.request(**{"Sec-Fetch-Site": "cross-site"})[0], 403)
                for method in ("GET", "HEAD"):
                    status, headers, data = self.request(method=method, Range="bytes=0-1")
                    self.assertEqual((status, data), (206, b"ab" if method == "GET" else b""))
                    self.assertEqual(headers["Content-Range"], "bytes 0-1/6")
                    self.assertEqual(headers["Content-Length"], "2")
                    self.assertEqual(headers["Content-Type"], "video/mp4")
                    self.assertEqual(headers["Accept-Ranges"], "bytes")
                    self.assertNotIn("Location", headers)
                self.assertEqual(self.request(Range="bytes=6-")[0], 416)
                source.unlink()
                self.assertNotIn("mobile", gallery.lobby_films()[0])
                self.assertEqual(self.request(Range="bytes=0-1")[0], 404)
                source.write_bytes(b"original")
                self.assertEqual(self.request()[0], 200)
                replacement = root / "replacement.json"
                replacement.write_text(json.dumps([dict(film, hidden=True)]))
                replacement.replace(catalog)
                self.assertEqual(gallery.lobby_films(), [])
                self.assertEqual(self.request(Range="bytes=0-1")[0], 404)
