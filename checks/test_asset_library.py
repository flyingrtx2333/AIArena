"""Asset vault tests use disposable storage, no login, network providers or game databases."""

import hashlib
import io
import json
import tempfile
import threading
import unittest
import zipfile
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.http import HTTP
from aiarena.media import library as lib, library_scan as scan


class LibraryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.enterContext(patch.object(lib, "HOME", self.root / "assets"))
        self.enterContext(patch.object(scan, "PUBLIC", self.root / "public"))
        self.enterContext(patch.object(scan.gallery, "LOCAL", True))
        (scan.PUBLIC / "games").mkdir(parents=True)

    def upload(self, value=b"abc", name="item.png", **kw):
        return lib.upload(io.BytesIO(value), len(value), name, **kw)

    def test_edit_and_revisions(self):
        ident = self.upload()["id"]
        self.assertEqual(self.upload(name="copy.png")["status"], "duplicate")
        lib.edit(ident, dict(name="人物", uses="四国军棋", source="https://example.org"))
        self.upload(b"next", asset_id=ident, version=1)
        self.assertEqual(lib.detail(ident)["version"], 2)
        self.assertEqual(lib.detail(ident)["name"], "人物")
        self.assertEqual(lib.safe_file(lib.detail(ident, 1)["path"]).read_bytes(), b"abc")
        with self.assertRaises(ValueError):
            self.upload(b"old", asset_id=ident, version=1)

    def test_scan_snapshots_and_symlinks(self):
        inbox = lib.HOME / "inbox"
        inbox.mkdir(parents=True)
        p = inbox / "model.glb"
        p.write_bytes(b"raw")
        (inbox / "skip.glb").symlink_to(p)
        game = scan.PUBLIC / "games/junqi"
        game.mkdir()
        (game / "audio.mp3").write_bytes(b"sound")
        self.assertEqual(scan.scan(), {"added": 2})
        self.assertEqual(scan.scan(), {"unchanged": 2})
        items = lib.catalog()["items"]
        self.assertEqual(items[0]["games"], ["四国军棋"])
        ident = items[1]["id"]
        lib.edit(ident, dict(author="作者"))
        p.write_bytes(b"new model")
        self.assertEqual(scan.scan()["updated"], 1)
        self.assertEqual(lib.detail(ident)["author"], "作者")
        self.assertEqual(lib.safe_file(lib.detail(ident, 1)["path"]).read_bytes(), b"raw")

    def test_local_search(self):
        ident = self.upload()["id"]
        lib.edit(ident, dict(name="骑士", license="CC0 1.0", tags="metal"))
        self.assertFalse(lib.search(["骑士"], license_name="CC BY 4.0"))
        hit, = lib.search(["骑士", "Metal"], license_name="CC0 1.0")
        self.assertEqual(hit["id"], ident)
        self.assertEqual(Path(hit["path"]).read_bytes(), b"abc")

    def test_validation(self):
        for name in ("../bad.png", "file.html", "test.js", "bad\\name.mp3"):
            with self.assertRaises(ValueError):
                self.upload(name=name)
        with self.assertRaises(ValueError):
            self.upload(source="javascript:alert(1)")
        with self.assertRaises(ValueError):
            lib.upload(io.BytesIO(b"abc"), 4, "item.jpg")
        self.assertEqual(lib.catalog()["items"], [])
        with self.assertRaises(ValueError):
            lib.safe_file("../private.png")

    def start(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), HTTP)
        self.addCleanup(server.server_close)
        server.access = SimpleNamespace(role=lambda r: r.headers.get("Role", "spectator"),
                                        same_origin=lambda r: r.headers.get("Origin") == "http://test")
        self.port = server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)

    def api(self, path, data=None, **extra):
        c = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            headers = {"Role": "owner", "Origin": "http://test", "Content-Type": "application/octet-stream"}
            c.request("GET" if data is None else "POST", "/api/library/" + path, data, headers | extra)
            r = c.getresponse()
            return r.status, r.read(), r.headers
        finally:
            c.close()

    def test_private_http_and_ranges(self):
        self.start()
        for route in ("", "file", "catalog", "detail", "modules.js", "bundle"):
            self.assertEqual(self.api(route, Role="spectator")[0], 403)
        self.assertEqual(self.api("upload?name=a.mp3", b"abc", Role="spectator")[0], 403)
        self.assertEqual(self.api("upload?name=a.mp3", b"abc", Origin="http://other")[0], 403)
        status, raw, _ = self.api("upload?name=a.mp3", b"abcdef")
        self.assertEqual(status, 200)
        url = "file?id=" + json.loads(raw)["id"]
        self.assertEqual(self.api(url, Role="spectator")[0], 403)
        status, data, headers = self.api(url, Range="bytes=1-3")
        self.assertEqual((status, data), (206, b"bcd"))
        self.assertIn("no-store", headers["Cache-Control"])
        self.assertEqual(self.api(url, Range="bytes=25-")[0], 416)
        self.assertEqual(self.api(url + "&part=-1")[0], 400)
        self.assertEqual(self.api("file?id=../../test")[0], 400)
        self.assertEqual(self.api("upload?name=test.js", b"hello")[0], 400)

    def test_download_pack(self):
        self.start()
        with lib.database() as db:
            root = lib.HOME / lib.PACK / "castle"
            (root / "textures").mkdir(parents=True)
            (root / "room.gltf").write_bytes(b"{}")
            (root / "textures/diff.jpg").write_bytes(b"map")
            lib.put(db, "test", hashlib.sha256(b"{}").hexdigest(), lib.PACK / "castle/room.gltf",
                    dict(files=[str(lib.PACK / "castle/textures/diff.jpg")], filename="room.gltf"))
        status, raw, _ = self.api("bundle?id=" + lib.key("test"))
        self.assertEqual(status, 200)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            self.assertEqual(z.read("castle/textures/diff.jpg"), b"map")
            self.assertEqual(z.read("castle/room.gltf"), b"{}")
