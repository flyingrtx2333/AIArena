"""Owner-only asset browser and downloads. Also runs on loopback alongside a live Arena."""

import hashlib
import json
import mimetypes
import os
import sqlite3
import tempfile
import threading
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from aiarena.media import gallery, library as lib, library_scan
from aiarena.paths import ROOT

PRIVATE = "private, no-store"
UI = ROOT / "templates/library"
SCRIPTS = {
    "modules.js": "15fe9c6a5b4863984a6111d9a74ce30143f89d8fdabbcbfee003b1cd52bd32b7",
    "skeleton.js": "89fc45828bc734aa82d6ae49cf1b688e907243b538214af4c9da67329d7b6c94",
    "accad_male2_fighting.js": "512a0e489c4a08c149025f88b866b9dd40621232e78d45a4a54c59395f8430a0",
    "kaykit_weapons.js": "51f45512de7e572bbd9a1c3ab25463bb8ca5c1b4c28d6ea2b356969fbd8cabd6",
}
_scanning = threading.Lock()


def page(request, data, code=200, *, model=False):
    request.send_response(code)
    request.send_header("Content-Type", "text/html; charset=utf-8")
    request.send_header("Cache-Control", PRIVATE)
    request.send_header("Content-Length", str(len(data)))
    request.send_header("Referrer-Policy", "no-referrer")
    request.send_header("X-Content-Type-Options", "nosniff")
    policy = ("default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; "
              "base-uri 'none'; frame-ancestors 'self'; object-src 'none'; form-action 'self'; ")
    policy += ("script-src 'self' blob:; connect-src 'self' blob: data:" if model
               else "script-src 'self'; connect-src 'self' https:")
    request.send_header("Content-Security-Policy", policy)
    request.end_headers()
    request.wfile.write(data)


def bundle(request, item):
    if not item.get("files"):
        raise ValueError("没有配套文件")
    with tempfile.TemporaryFile(dir=lib.HOME) as tmp:
        with zipfile.ZipFile(tmp, "w") as package:
            for relative in (item["path"], *item["files"]):
                name = Path(relative).relative_to(lib.PACK)
                package.write(lib.safe_file(relative), name.as_posix())
        tmp.flush()
        send_bytes(request, tmp, item["filename"] + ".zip", None)


def stream(request, item, params):
    path = item["path"]
    filename = item["filename"]
    if "part" in params:
        index = int(params["part"])
        if not 0 <= index < len(item.get("files", [])):
            raise ValueError("附件不存在")
        path = item["files"][index]
        filename = path.rsplit("/", 1)[-1]
    elif "preview" in params and item.get("preview"):
        path = item["preview"]
        filename = path.rsplit("/", 1)[-1]
    source = lib.safe_file(path)
    ext = source.suffix[1:].lower()
    inline = ext in lib.IMAGES | lib.AUDIO | lib.VIDEO and "download" not in params
    mime = mimetypes.guess_type(source.name)[0] if inline else None
    with source.open("rb") as stream:
        send_bytes(request, stream, filename, mime)


def send_bytes(request, stream, filename, mime):
    length = os.fstat(stream.fileno()).st_size
    header = request.headers.get("Range")
    try:
        start, end = gallery.byte_range(header, length)
    except ValueError:
        request.send_response(416)
        request.send_header("Content-Range", f"bytes */{length}")
        request.send_header("Content-Length", "0")
        request.end_headers()
        return
    remaining = end - start + 1
    request.send_response(206 if header else 200)
    request.send_header("Content-Type", mime or "application/octet-stream")
    request.send_header("Content-Length", str(remaining))
    request.send_header("Cache-Control", PRIVATE)
    request.send_header("X-Content-Type-Options", "nosniff")
    request.send_header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
    request.send_header("Cross-Origin-Resource-Policy", "same-origin")
    request.send_header("Accept-Ranges", "bytes")
    if not mime:
        request.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(filename))
    if header:
        request.send_header("Content-Range", f"bytes {start}-{end}/{length}")
    request.end_headers()
    stream.seek(start)
    while remaining:
        block = stream.read(min(remaining, 256 * 1024))
        if not block:
            return
        request.wfile.write(block)
        remaining -= len(block)


def post(request, route, params):
    if request.headers.get("Transfer-Encoding"):
        return request.send({}, 400)
    length = int(request.headers.get("Content-Length", "0"))
    mime = request.headers.get_content_type()
    if route == "upload" and mime == "application/octet-stream":
        version = int(params["version"]) if "version" in params else None
        return request.send(lib.upload(request.rfile, length, params["name"], params.get("id"),
                                       version, params.get("source", "")))
    if mime != "application/json" or not 0 < length <= 8192:
        return request.send({}, 400)
    body = json.loads(request.rfile.read(length))
    if not isinstance(body, dict):
        raise ValueError("无效请求")
    if route == "edit":
        lib.edit(body["id"], body)
        return request.send({"ok": True})
    if route == "scan":
        if not _scanning.acquire(blocking=False):
            return request.send({"error": "正在扫描，请稍后刷新"}, 409)
        try:
            return request.send(library_scan.scan())
        finally:
            _scanning.release()
    return request.send({}, 404)


def handle(request, role):
    url = urlsplit(request.path)
    route = url.path.removeprefix("/api/library/")
    writing = request.command == "POST"
    if role != "owner" or request.headers.get("Sec-Fetch-Site") == "cross-site" or (
            (writing or "Origin" in request.headers) and not request.server.access.same_origin(request)):
        if not writing and not route:
            return page(request, (UI / "login.html").read_bytes(), 403)
        return request.send({"error": "需要站长权限"}, 403)
    try:
        params = {k: v[0] for k, v in parse_qs(url.query, max_num_fields=10).items()}
        if writing:
            return post(request, route, params)
        if route in ("", "viewer.html"):
            return page(request, (UI / (route or "index.html")).read_bytes(), model=bool(route))
        if route in ("assets.js", "style.css", "player.js"):
            return request.send((UI / route).read_bytes(), cache=PRIVATE, compress=True,
                                mime="text/css" if route.endswith("css") else "text/javascript")
        if route in SCRIPTS or route == "THREE-LICENSE.txt":
            data = lib.safe_file(lib.PACK / "viewer" / route).read_bytes()
            if route in SCRIPTS and hashlib.sha256(data).hexdigest() != SCRIPTS[route]:
                raise ValueError("预览模块校验失败")
            return request.send(data, cache=PRIVATE, compress=True,
                                mime="text/javascript" if route.endswith(".js") else "text/plain")
        if route == "catalog":
            return request.send(lib.catalog(), cache=PRIVATE, compress=True)
        if route in ("detail", "file", "bundle"):
            item = lib.detail(params["id"], int(params["version"]) if "version" in params else None)
            if route == "bundle":
                return bundle(request, item)
            if route == "file":
                return stream(request, item, params)
            return request.send(item, cache=PRIVATE)
        return request.send({}, 404)
    except (BrokenPipeError, ConnectionResetError):
        return
    except (KeyError, ValueError, TypeError, OSError, sqlite3.Error) as ex:
        message = str(ex) if type(ex) is ValueError else "素材目录不可用或参数有误"
        return request.send({"error": message}, 400)
