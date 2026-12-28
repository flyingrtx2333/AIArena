"""Shared model identifiers. Keep the same mapping across owner edits."""

import json
import os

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
        actor in model_names.CAST["characters"] and isinstance(key, str)
        and key.count("|") == 1 and "@" not in key.partition("|")[0]
        for actor, key in data.items()
    ):
        raise ValueError("代演模型配置无效")
    return data


def set_standin(actor, key, before):
    """Caller holds model_lock. Never edit the source provider or its priority."""
    if not isinstance(actor, str) or actor not in model_names.CAST["characters"]:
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
