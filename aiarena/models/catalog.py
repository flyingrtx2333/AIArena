"""Shared model identifiers. Keep the same mapping across owner edits."""

import json
import os
from functools import lru_cache

from aiarena.models import connections, model_names
from aiarena.paths import MODEL_PATH

MODELS = {"local": "Qwen3 1.7B · MLX"} if (MODEL_PATH / "config.json").is_file() else {}
REMOTE = {}
for key, env, url in [
    ("GPT", "OPENAI", "https://api.openai.com/v1/chat/completions"),
    ("Claude", "ANTHROPIC", "https://api.anthropic.com/v1/messages"),
    ("API", "ORBIT", ""),
]:
    url = os.getenv(env + "_URL", url)
    if os.getenv(env + "_API_KEY") and os.getenv(env + "_MODEL") and url:
        MODELS[key] = os.environ[env + "_MODEL"]
        REMOTE[key] = (url, env)


def _path():
    return connections.FILE.with_name(connections.FILE.name + ".standins.json")


def standins():
    path = _path()
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not all(
        actor in model_names.CAST["characters"] and actor not in model_names.PUBLIC_CAST and isinstance(key, str)
        and key.count("|") == 1 and "@" not in key.partition("|")[0]
        for actor, key in data.items()
    ):
        raise ValueError("代演模型配置无效")
    return data


def set_standin(actor, key, before):
    """Caller holds model_lock. Never edit the source provider or its priority."""
    if (not isinstance(actor, str) or actor not in model_names.CAST["characters"]
            or actor in model_names.PUBLIC_CAST):
        raise ValueError("请选择已有模型形象")
    data = standins()
    if before != data.get(actor, ""):
        raise ValueError("代演模型已变更，请刷新后重试")
    if key == "":
        data.pop(actor, None)
    elif not isinstance(key, str) or key not in connections.labels() or model_names.character(key) == actor:
        raise ValueError("请选择其他形象的已启用模型")
    else:
        data[actor] = key
    connections._write_json(_path(), data)


def _public_path():
    return connections.FILE.with_name(connections.FILE.name + ".public-cast.json")


@lru_cache(maxsize=4)
def _read_public(path, modified):
    entries = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(entries, dict) or not all(
        actor in model_names.PUBLIC_CAST and isinstance(item, dict)
        and item.keys() == {"route", "open"} and type(item["open"]) is bool
        and isinstance(item["route"], str) and item["route"].count("|") == 1
        and "@" not in item["route"].partition("|")[0]
        for actor, item in entries.items()
    ):
        raise ValueError("对外形象配置无效")
    return entries


def public_cast():
    path = _public_path()
    try:
        return _read_public(path, path.stat().st_mtime_ns)
    except FileNotFoundError:
        return {}


def set_public_actor(actor, route, opened, before):
    """Save publication and binding together under the provider write lock."""
    if not isinstance(actor, str) or actor not in model_names.PUBLIC_CAST or type(opened) is not bool:
        raise ValueError("请选择对外形象和开放状态")
    data = public_cast().copy()
    if before != data.get(actor):
        raise ValueError("形象已在别处修改，请重新打开形象管理")
    if route == "" and not opened:
        data.pop(actor, None)
    else:
        if not isinstance(route, str) or route not in connections.labels():
            if opened or not before or before["route"] != route:
                raise ValueError("请选择已启用的模型")
        data[actor] = {"route": route, "open": opened}
    connections._write_json(_public_path(), data)
    _read_public.cache_clear()
    return data.get(actor)


def refresh(previous):
    routes = connections.labels()
    # Pin both IDs in each lineup. Edits affect new choices, never old replays.
    # A disabled route must not remain selectable through another character.
    try:
        bindings = standins()
    except (ValueError, OSError):
        bindings = {}
    for key in list(MODELS):
        if key in previous or model_names.stand_in(key):
            MODELS.pop(key)
    MODELS.update(routes)
    for actor, key in bindings.items():
        if key in routes:
            MODELS[f"{actor}@{key}"] = routes[key]


refresh(())
