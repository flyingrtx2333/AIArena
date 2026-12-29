"""Optional local Qwen3-TTS. Kept separate from the pool of game players."""
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPException

from aiarena.models import connections
from aiarena.paths import PUBLIC
from aiarena.registry import VOICE_GAMES as GAMES

MODEL = "Qwen3-TTS-12Hz-1.7B-CustomVoice"
_PRESETS = json.loads((PUBLIC / "shared/voice-presets.json").read_text(encoding="utf-8"))
_SETTINGS = connections.FILE.with_name(connections.FILE.name + ".tts.json")
_MIME = "application/octet-stream"
_MAX_BYTES = 48_000 * 55
_cache = OrderedDict()
_gpu = threading.Lock()
_transport = threading.Lock()
_mux = None
_retry_at = 0


def settings():
    try:
        data = json.loads(_SETTINGS.read_text())
        return _validate(data)
    except FileNotFoundError:
        # Honor an explicitly provisioned loopback port on a fresh installation.
        return dict(enabled=bool(os.getenv("ORBIT_VOICE_PORT")), games=list(GAMES))
    except (OSError, ValueError, TypeError, AttributeError):
        return dict(enabled=False, games=list(GAMES))


def _validate(data):
    games = data.get("games")
    if (type(data.get("enabled")) is not bool or not isinstance(games, list)
            or any(g not in GAMES for g in games) or (data["enabled"] and not games)):
        raise ValueError("请至少选择一款游戏，或关闭角色配音")
    return dict(enabled=data["enabled"], games=[g for g in GAMES if g in games])


def enabled(request, game):
    config = settings()
    return (config["enabled"] and game in config["games"]
            and request.client_address[0] == "127.0.0.1"
            and not request.server.access.host
            and request.server.access.role(request) != "deny")


@contextmanager
def _worker():
    """Use an existing forward or a short-lived SSH stdio channel. No LAN listener."""
    global _mux
    port = os.getenv("ORBIT_VOICE_PORT")
    connection = HTTPConnection("127.0.0.1", int(port or 8099), timeout=1.6)
    child = None
    try:
        if not port:
            with _transport:
                if _mux is None:
                    _mux = tempfile.TemporaryDirectory(prefix="arena-tts-", dir="/tmp")
            # The fixed destination can never be supplied by a web request.
            connection.sock, peer = socket.socketpair()
            connection.sock.settimeout(connection.timeout)
            with peer:
                child = subprocess.Popen([
                    "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=2",
                    "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
                    "-o", "ControlMaster=auto", "-o", "ControlPersist=45s",
                    "-o", f"ControlPath={_mux.name}/worker",
                    "-W", "127.0.0.1:8099", "3070ti",
                ], stdin=peer, stdout=peer, stderr=subprocess.DEVNULL)
        yield connection
    finally:
        connection.close()
        if child is not None:
            try:
                child.wait(timeout=.15)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def _health(force=False):
    global _retry_at
    if not force and time.monotonic() < _retry_at:
        return {"online": False}
    started = time.monotonic()
    try:
        with _worker() as upstream:
            upstream.request("GET", "/health")
            with upstream.getresponse() as response:
                if response.status != 200:
                    raise ValueError
                info = json.loads(response.read(8192))
                if not isinstance(info, dict) or info.get("model") != MODEL:
                    raise ValueError
        _retry_at = 0
        return dict(online=True, busy=bool(info.get("busy")), gpu=str(info.get("gpu", ""))[:80],
                    latency=round((time.monotonic()-started)*1000))
    except (OSError, HTTPException, ValueError, subprocess.SubprocessError):
        _retry_at = time.monotonic() + 15
        return {"online": False}


def availability(request, game):
    if not enabled(request, game):
        return {"enabled": False}
    return dict(enabled=True, online=_health()["online"])


def manage(request, body):
    # /api/providers has already checked same-origin and owner session.
    action = body.get("action")
    config = settings()
    if action == "save":
        config = _validate(body)
        _SETTINGS.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=_SETTINGS.parent, delete=False) as f:
            json.dump(config, f)
        os.replace(f.name, _SETTINGS)
    elif action == "preview":
        voice, direction = body.get("voice"), "轻松俏皮，带着笑意挑战对手。"
        if "actor" in body:
            actor = body["actor"]
            if not isinstance(actor, str) or actor not in _PRESETS:
                raise ValueError("未知角色")
            voice, style = _PRESETS[actor]
            speaker = "年轻男生" if voice in ("ryan", "aiden") else "年轻女生"
            direction = f"{speaker}，{style}。像和朋友打游戏时自然接话。带着笑意挑衅"
        return speech(request, dict(text="等一下，这一步我可不让你。轮到你啦！",
                                    voice=voice, instructions=direction), preview=True)
    elif action not in ("status", "test"):
        raise ValueError("无效操作")
    result = dict(**config, model=MODEL, node="本机转发" if os.getenv("ORBIT_VOICE_PORT") else "3070ti · SSH")
    if action == "test" or (action == "status" and config["enabled"]):
        result.update(_health(force=True))
    return request.send(result, cache="no-store")


def payload(body):
    text = body.get("text")
    voice = body.get("voice")
    direction = body.get("instructions")
    if not (isinstance(text, str) and 1 <= len(text.strip()) <= 120
            and isinstance(direction, str) and len(direction) <= 100
            and voice in ("vivian", "serena", "sohee", "ono_anna", "ryan", "aiden")):
        raise ValueError("无效台词")
    return json.dumps(dict(input=text, voice=voice, instructions=direction,
                           response_format="pcm", chunk_size=4), ensure_ascii=False).encode()


def speech(request, body, *, preview=False):
    global _retry_at
    if not preview and not enabled(request, body.get("game")):
        return request.send({}, 403)
    data = payload(body)
    if not preview and time.monotonic() < _retry_at:
        return request.send({}, 503)
    # Speech is optional. A second game must never queue behind the first.
    if not _gpu.acquire(blocking=False):
        return request.send({}, 429)
    started = False
    try:
        if not preview and data in _cache:
            _cache.move_to_end(data)
            return request.send(_cache[data], mime=_MIME, cache="no-store")
        with _worker() as upstream:
            upstream.request("POST", "/v1/audio/speech", data, {"Content-Type": "application/json"})
            with upstream.getresponse() as source:
                if source.status == 429:
                    return request.send({}, 429)
                if (source.status != 200 or source.getheader("X-Sample-Rate") != "24000"
                        or source.getheader("Content-Type") != _MIME):
                    raise ValueError
                pcm = bytearray()
                while chunk := source.read1(16384):
                    if not started:
                        request.protocol_version = "HTTP/1.1"
                        request.close_connection = True
                        request.send_response(200)
                        request.send_header("Cache-Control", "no-store")
                        request.send_header("Content-Type", _MIME)
                        request.send_header("Transfer-Encoding", "chunked")
                        request.send_header("Connection", "close")
                        request.end_headers()
                        started = True
                        _retry_at = 0
                    pcm.extend(chunk)
                    if len(pcm) > _MAX_BYTES:
                        return
                    request.wfile.write(b"%x\r\n" % len(chunk) + chunk + b"\r\n")
        if not pcm:
            return request.send({}, 502)
        if len(pcm) % 2:
            return
        request.wfile.write(b"0\r\n\r\n")
        if not preview:
            _cache[data] = bytes(pcm)
            while sum(map(len, _cache.values())) > 32 * 1024 * 1024:
                _cache.popitem(last=False)
    except (OSError, HTTPException, ValueError, subprocess.SubprocessError):
        if not started:
            _retry_at = time.monotonic() + 15
            return request.send({}, 503)
    finally:
        _gpu.release()
