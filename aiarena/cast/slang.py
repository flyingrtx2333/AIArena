"""Shared, reloadable table-talk vocabulary. Only public lines inform sampling."""

import hashlib
import json
import re
from copy import deepcopy
from functools import lru_cache
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory
from typing import NamedTuple

from aiarena.models.prompt_guard import normalized, suspicious

FILE = Path(__file__).with_suffix(".json")
_REQUIRED = {"win", "lose", "banter"}
_MOODS = _REQUIRED | {"team"}
_DEFAULT = {
    "version": "fallback",
    "pools": {
        "win": ["还来不", "收下了", "细不细"],
        "lose": ["我的我的", "大意了", "放过我"],
        "banter": ["别叫", "幽默", "不是哥们"],
        "team": ["谁在演", "锅给谁"],
    },
    "banned": [
        "yyds",
        "绝绝子",
        "栓Q",
        "先记你一笔",
        "扳回来了",
        "算我打脸",
        "吃得我都服了",
        "该我得意",
        "不错嘛",
    ],
    "cooldown_groups": [
        ["压力"],
        ["撞傻"],
        ["扯平", "不亏", "两清"],
        ["门框", "门槛", "拆门", "关门", "门开"],
        ["运气", "侥幸"],
        ["卡了", "卡手", "卡顿"],
        ["手…快", "手滑", "点错"],
        ["这下…算", "这回…算", "这次…算", "这换得"],
    ],
}


class _Lexicon(NamedTuple):
    data: dict
    banned: tuple[str, ...]
    groups: tuple[re.Pattern, ...]


def _words(items):
    if not isinstance(items, list) or any(
        not isinstance(w, str)
        or not 1 <= len(w) <= 32
        or not w.isprintable()
        or not normalized(w)
        or suspicious(w)
        for w in items
    ):
        raise ValueError("词条须为 1 到 32 字的短语")
    return items


def _pattern(word):
    # A single ellipsis spans up to four characters. All other input is literal.
    parts = [normalized(part) for part in word.split("…")]
    if len(parts) > 2 or not all(parts):
        raise ValueError("冷却词最多可在词中使用一个省略号")
    return r".{0,4}".join(map(re.escape, parts))


def _validate(data):
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("version"), str)
        or not data["version"].strip()
        or len(data["version"]) > 32
        or not data["version"].isprintable()
    ):
        raise ValueError("词库版本须为 1 到 32 个字符")
    if data.keys() - {"version", "pools", "games", "banned", "cooldown_groups"}:
        raise ValueError("词库含未知字段")
    pools, games = data.get("pools"), data.get("games", {})
    if (
        not isinstance(pools, dict)
        or not _REQUIRED <= pools.keys() <= _MOODS
        or not isinstance(games, dict)
        or any(
            not re.fullmatch(r"[a-z][a-z0-9_-]*", game)
            or not isinstance(pool, dict)
            or pool.keys() - _MOODS
            for game, pool in games.items()
        )
    ):
        raise ValueError("缺少情绪词池")
    for pool in (pools, *games.values()):
        for words in pool.values():
            _words(words)
    banned = tuple(map(normalized, _words(data.get("banned"))))
    groups = data.get("cooldown_groups")
    if not isinstance(groups, list) or not all(groups):
        raise ValueError("冷却组须为非空词组组成的列表")
    patterns = tuple(
        re.compile("|".join(map(_pattern, _words(group)))) for group in groups
    )
    return _Lexicon(data, banned, patterns)


_FALLBACK = _validate(_DEFAULT)


@lru_cache(maxsize=2)
def _read(path, stamp):
    try:
        return _validate(json.loads(path.read_text(encoding="utf-8")))
    except (ValueError, RecursionError):
        return _FALLBACK


def _current():
    try:
        stat = FILE.stat()
        return _read(FILE, (stat.st_mtime_ns, stat.st_ino, stat.st_size))
    except OSError:
        return _FALLBACK


def load():
    """An editable copy, never the cached dictionary."""
    return deepcopy(_current().data)


def editor():
    """The display version is editable, so use the full content for conflict checks."""
    current = _current()
    data = deepcopy(current.data)
    revision = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    return {"data": data, "revision": revision, "fallback": current is _FALLBACK}


def save(data):
    """Validate before atomically replacing the local vocabulary."""
    _validate(data)
    payload = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with TemporaryDirectory(dir=FILE.parent) as folder:
        draft = Path(folder) / FILE.name
        draft.write_text(payload, encoding="utf-8")
        draft.replace(FILE)
    _read.cache_clear()


def _lines(recent):
    if isinstance(recent, str):
        recent = (recent,)
    return [normalized(line) for line in recent if line]


def _cooling(patterns, lines):
    return [p for p in patterns if any(p.search(line) for line in lines)]


def sample(mood, *, game="", exclude=(), seed=0, k=3, game_only=False):
    """Draw distinct cues without changing game RNG or relying on Python hash order."""
    data, banned, patterns = _current()
    # Team banter includes general jokes, never the reverse.
    moods = ("banter", "team") if mood == "team" else (mood,)
    pools = (data["pools"], data.get("games", {}).get(game, {}))
    if game_only:
        moods, pools = (mood,), (pools[1],)
    recent = _lines(exclude)
    cooling = _cooling(patterns, recent)
    choices = {}
    words = (word for pool in pools for key in moods for word in pool.get(key, ()))
    for word in words:
        key = normalized(word)
        if any(w in key for w in banned) or any(key in line for line in recent):
            continue
        if not any(p.search(key) for p in cooling):
            choices.setdefault(key, word)
    return Random(seed).sample(list(choices.values()), max(0, min(k, len(choices))))


def is_banned(text):
    key = normalized(text)
    return any(word in key for word in _current().banned)


def on_cooldown(text, recent):
    key = normalized(text)
    return any(p.search(key) for p in _cooling(_current().groups, _lines(recent)))
