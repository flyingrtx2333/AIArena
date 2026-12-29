"""Display-only reasoning capabilities. Never override a model's requested effort.

Import a provider's /models JSON on stdin when a relay omits this metadata:
python -m aiarena.models.efforts flyingrtx workbuddy_4080:
"""

import json
import sys
from functools import lru_cache

from aiarena.models import connections

LEVELS = ("minimal", "low", "medium", "high", "xhigh", "max")


def _path():
    return connections.FILE.with_name(connections.FILE.name + ".efforts.json")


@lru_cache(maxsize=2)
def _read(path, stamp):
    data = json.loads(path.read_text())
    return data if isinstance(data, dict) else {}


def supported(key):
    path = _path()
    try:
        values = _read(path, path.stat().st_mtime_ns).get(key)
    except (OSError, ValueError):
        return []
    return [level for level in LEVELS if level in values] if isinstance(values, list) else []


def sync(platform, prefix, entries):
    """Only use explicit declarations. Omit routes with ambiguous regional support."""
    if platform not in connections.PRESETS or (prefix and not connections.VALID.fullmatch(prefix)):
        raise ValueError("无效平台或模型前缀")
    scope = platform + "|" + prefix
    found = {}
    for row in entries:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str):
            continue
        model = row["id"]
        if prefix and model.startswith(("cn:", "global:")):
            model = model.partition(":")[2]
        if not connections.VALID.fullmatch(model):
            continue
        info = row.get("reasoning")
        raw = row.get("reasoning_supported_efforts")
        if raw is None and isinstance(info, dict):
            raw = info.get("supported_efforts")
        levels = tuple(k for k in LEVELS if k in raw) if isinstance(raw, list) else ()
        found.setdefault(scope + model, set()).add(levels)
    update = {k: list(next(iter(v))) for k, v in found.items() if len(v) == 1 and () not in v}
    if not update:
        raise ValueError("目录未声明可用推理档位")
    path = _path()
    old = _read(path, path.stat().st_mtime_ns) if path.exists() else {}
    connections._write_json(path, {**{k: v for k, v in old.items() if not k.startswith(scope)}, **update})
    return len(update)


if __name__ == "__main__":
    data = json.load(sys.stdin)
    rows = data if isinstance(data, list) else data["data"]
    print(sync(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "", rows))
