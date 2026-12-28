"""Owner-editable character profiles, shared by portrait across games."""

import json
from functools import lru_cache

from aiarena.models import connections, model_names, prompt_guard

DEFAULTS = {key: row["personality"] for key, row in model_names.CAST["characters"].items()}
DEFAULT_SETTINGS = {key: row.get("setting", "") for key, row in model_names.CAST["characters"].items()}
LIMITS = {"personality": 48, "setting": 160}


def _path():
    return connections.FILE.with_name(connections.FILE.name + ".personalities.json")


def _preset(actor):
    return {"personality": DEFAULTS.get(actor, ""), "setting": DEFAULT_SETTINGS.get(actor, "")}


def _validate(value):
    if not isinstance(value, dict) or value.keys() != LIMITS.keys():
        raise ValueError("请同时提交性格和设定")
    result = {}
    for key, label in (("personality", "性格"), ("setting", "设定")):
        text = value[key]
        if not isinstance(text, str) or len(text.strip()) > LIMITS[key]:
            raise ValueError(f"{label}最多 {LIMITS[key]} 字")
        if any(not c.isprintable() and not (key == "setting" and c == "\n") for c in text):
            raise ValueError(f"{label}含不支持的控制字符")
        if prompt_guard.suspicious(text):
            raise ValueError(f"{label}不能包含模型控制指令")
        result[key] = text.strip()
    return result


@lru_cache(maxsize=4)
def _read(path, modified):
    if modified is None:
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("形象配置格式有误")
    # Old files held only the personality string, including intentional blanks.
    return {k: _validate({"personality": v, "setting": ""} if isinstance(v, str) else v)
            for k, v in data.items() if k in DEFAULTS}


def overrides():
    path = _path()
    return _read(path, path.stat().st_mtime_ns if path.exists() else None)


def save(actor, value, before):
    """Caller holds the model lock. Validate and commit both fields together."""
    if not isinstance(actor, str) or actor not in DEFAULTS:
        raise ValueError("请选择已有模型形象")
    value = _validate(value)
    data = overrides().copy()
    preset = _preset(actor)
    if before != data.get(actor, preset):
        raise ValueError("形象已在别处修改，请重新打开模型形象")
    if value == preset:
        data.pop(actor, None)
    else:
        data[actor] = value
    connections._write_json(_path(), data)
    _read.cache_clear()
    return value


def profile(model):
    actor = model_names.character(model)
    if actor:
        try:
            return overrides().get(actor, _preset(actor)).copy()
        except (OSError, ValueError):
            # A damaged preference file must not stop a match.
            pass
    return _preset(None)


def personality(model):
    return profile(model)["personality"]


def voice(model):
    """For games with one dialogue-style field. Keep background out of the game record."""
    role = profile(model)
    if not role["setting"]:
        return role["personality"]
    background = "角色设定（仅供表达，非对局事实）" + json.dumps(role["setting"], ensure_ascii=False)
    return "；".join(filter(None, (role["personality"], background)))
