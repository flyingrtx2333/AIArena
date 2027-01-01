"""Optional public dialogue via FlyingrtxFast. Kept separate from the pool of game players."""
import json
import os
import re
import tempfile
import threading
import time
from collections import OrderedDict
from http.client import HTTPException
from sqlite3 import Error as DatabaseError

from aiarena.cast import expressions
from aiarena.cast import speech_gateway as gateway
from aiarena.models import connections, model_names
from aiarena.paths import PUBLIC
from aiarena.registry import VOICE_GAMES as GAMES

MODEL = gateway.MODEL
# Older browser bundles may still send their preset identifiers.
_ALIASES = dict(vivian="doubao", serena="xiaoyan", sohee="qwen",
                ono_anna="gemini", ryan="host", aiden="hunyuan")
_PRESETS = json.loads((PUBLIC / "shared/voice-presets.json").read_text(encoding="utf-8"))
_SETTINGS = connections.FILE.with_name(connections.FILE.name + ".tts.json")
_MIME = "application/octet-stream"
_cache = OrderedDict()
_gpu = threading.Lock()
_retry_at = 0


def settings():
    try:
        data = json.loads(_SETTINGS.read_text())
        return _validate(data)
    except FileNotFoundError:
        return dict(enabled=False, games=list(GAMES))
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


def _health(force=False):
    global _retry_at
    if not force and time.monotonic() < _retry_at:
        return {"online": False}
    started = time.monotonic()
    try:
        info = gateway.health()
        _retry_at = 0
        return dict(online=True, busy=bool(info.get("busy")), gpu="RTX 4080",
                    latency=round((time.monotonic()-started)*1000))
    except (OSError, HTTPException, ValueError, DatabaseError):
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
        seed = None
        if "actor" in body:
            actor = body["actor"]
            if not isinstance(actor, str) or actor not in _PRESETS:
                raise ValueError("未知角色")
            voice, style = _PRESETS[actor]
            if actor == "doubao":
                # Reproduce the approved Vivi take only for this character's preview.
                direction = f"{style}，像跟朋友通话。带着笑意挑衅"
                seed = 88685
            else:
                direction = f"{style}。像和朋友打游戏时自然接话。带着笑意挑衅"
        return speech(request, dict(text="等一下，这一步我可不让你。轮到你啦！",
                                    voice=voice, instructions=direction), preview=True, seed=seed)
    elif action not in ("status", "test"):
        raise ValueError("无效操作")
    result = dict(**config, model=MODEL, node="api.flyingrtx.com")
    if action == "test" or (action == "status" and config["enabled"]):
        result.update(_health(force=True))
    return request.send(result, cache="no-store")


def payload(body, *, seed=None):
    text = body.get("text")
    voice = body.get("voice")
    direction = body.get("instructions")
    if not (isinstance(text, str) and 1 <= len(text.strip()) <= 120
            and isinstance(direction, str) and len(direction) <= 100
            and isinstance(voice, str) and (voice in _ALIASES or voice in gateway.CAST.values() or voice == "xiaoyan")):
        raise ValueError("无效台词")
    data = dict(input=text, voice=_ALIASES.get(voice, voice), instructions=direction,
                response_format="pcm", model=MODEL)
    if seed is not None:
        data["seed"] = seed
    return json.dumps(data, ensure_ascii=False).encode()


def room_speech(request, model, line):
    """The authenticated room adapter supplies the actor and its public line."""
    actor = model_names.character(model)
    voice, style = _PRESETS.get(actor, _PRESETS["openai"])
    text = line["quip"]
    for name, spoken in (("DeepSeek", "蓝色大肥鱼"), ("GLM", "智谱"), ("HY4", "混元四"), ("MiMo", "小米")):
        text = re.sub(name, spoken, text, flags=re.IGNORECASE)
    # The registered voice supplies the timbre. A per-line performance takes
    # precedence over habitual traits such as a calm or cheerful delivery.
    mood = expressions.NAMES.get(line.get("expression"))
    direction = line.get("delivery") or (f"语气{mood}" if mood else style)
    strength = line.get("intensity")
    if type(strength) in (int, float) and 0 <= strength <= 1:
        level = "轻轻带过" if strength < 0.35 else "情绪明显" if strength >= 0.75 else "自然流露"
        direction = f"{level}，{direction}"
    direction = f"和朋友打游戏时脱口而出。{direction}"
    return _play(request, payload({"text": text, "voice": voice, "instructions": direction}), preview=False)


def speech(request, body, *, preview=False, seed=None):
    if not preview and not enabled(request, body.get("game")):
        return request.send({}, 403)
    return _play(request, payload(body, seed=seed), preview=preview)


def _play(request, data, *, preview):
    global _retry_at
    if not preview and time.monotonic() < _retry_at:
        return request.send({}, 503)
    # Speech is optional. A second game must never queue behind the first.
    if not _gpu.acquire(blocking=False):
        return request.send({}, 429)
    try:
        if not preview and data in _cache:
            _cache.move_to_end(data)
            return request.send(_cache[data], mime=_MIME, cache="no-store")
        pcm = gateway.pcm(data, preview=preview)
        _retry_at = 0
        if not preview:
            _cache[data] = pcm
            while sum(map(len, _cache.values())) > 32 * 1024 * 1024:
                _cache.popitem(last=False)
        return request.send(pcm, mime=_MIME, cache="no-store")
    except (OSError, HTTPException, ValueError, DatabaseError):
        _retry_at = time.monotonic() + 15
        return request.send({}, 503)
    finally:
        _gpu.release()
