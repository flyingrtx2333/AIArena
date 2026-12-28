"""Public seat identities. A player's name never comes from a retry route."""
import json
import re
import unicodedata
from collections import defaultdict
from functools import lru_cache

from aiarena.models import characters
from aiarena.models import model_names, prompt_guard

# Nicknames are assigned by the same roster as the table. Alternative forms
# belong to a model family only when that family has a single possible seat.
ALIASES = {
    "蓝色大肥鱼": ("DeepSeek", "Deep Seek", "Deep-Seek", "DS", "深度求索", "大肥鱼", "肥鱼", "蓝鱼"),
    "GPT": ("ChatGPT", "Chat GPT", "OpenAI", "小G"),
    "Gemini": ("双子座", "双子", "谷歌", "Google", "杰米尼"),
    "混元四": ("混元", "混元4", "HY", "HY4", "HY4.1", "Hunyuan", "腾讯混元"),
    "混元": ("Hunyuan", "HY", "腾讯混元"),
    "智谱": ("GLM", "ChatGLM", "Zhipu", "智谱清言"),
    "千问": ("Qwen", "通义千问", "通义"),
    "豆包": ("Doubao", "豆包助手"),
    "Kimi": ("Moonshot", "月之暗面"),
    "Claude": ("Anthropic", "克劳德"),
    "Grok": ("xAI", "格罗克"),
    "MiniMax": ("海螺",),
}


def fold(value):
    return unicodedata.normalize("NFKC", value).strip().casefold()


def cast(seats, models, humans=None):
    humans = humans or {}
    bots = {s: models.get(s, "") for s in seats if s not in humans}
    names = model_names.roster(bots, reserved=humans.values())
    names.update(humans)
    names = {s: names[s] for s in seats}
    candidates = defaultdict(list)
    for s, key in bots.items():
        if key and key != "local":
            base = model_names.family(key)
            for label in (base, *ALIASES.get(base, ())):
                candidates[label].append(s)
    exact = {fold(n) for n in names.values()}
    aliases = {k: v[0] for k, v in candidates.items() if len(v) == 1 and fold(k) not in exact}
    # Pin the portrait, never the transport used to cover one failed action.
    return {"names": names, "aliases": aliases,
            "actors": {s: model_names.character(key) for s, key in bots.items()}}


def profile(state, seat):
    actor = state.get("_cast", {}).get("actors", {}).get(seat)
    return characters.profile(actor)


def description(state, seat, *, aliases=True):
    table = state.get("_cast") or cast(state["seats"], {})
    safe = {s: prompt_guard.safe_name(n, s) for s, n in table["names"].items()}
    info = {"座位昵称": safe, "你": seat}
    role = profile(state, seat)
    if role["personality"]:
        info["你的性格（仅供表达参考）"] = role["personality"]
    if role["setting"]:
        info["你的角色设定（非本局身份或事实，勿照读）"] = role["setting"]
    if aliases:
        info["别称"] = {k: s for k, s in table["aliases"].items() if not prompt_guard.suspicious(k, nickname=True)}
    return info


def describe(state, seat, *, aliases=True):
    return json.dumps(description(state, seat, aliases=aliases), ensure_ascii=False, separators=(",", ":"))


@lru_cache(maxsize=128)
def _index(names, aliases):
    # Never let a short alias steal part of a longer nickname, or an ASCII
    # acronym match inside a word. Seat letters in action fields are canonical.
    lookup = {fold(name): s for name, s in aliases}
    for s, name in names:
        lookup[fold(name)] = s
    for i, (s, _) in enumerate(names):
        for label in (s.lower(), str(i+1), model_names.CAST["numbers"][i]):
            lookup[label + "号"] = s
            lookup[label + "号位"] = s
        lookup.setdefault(s.lower(), s)

    def term(key):
        if key[0] in "一二三四五六七八九十" and "号" in key:
            left = r"(?<![一二三四五六七八九十])"
        else:
            left = r"(?<![a-z0-9_])" if key[0].isascii() and key[0].isalnum() else ""
        right = r"(?![a-z0-9_])" if key[-1].isascii() and key[-1].isalnum() else ""
        return left + re.escape(key) + right

    pattern = "|".join(term(k) for k in sorted(lookup, key=len, reverse=True))
    return lookup, re.compile(pattern)


def index(table):
    return _index(tuple(table["names"].items()), tuple(table["aliases"].items()))


def mentioned_aliases(table, text):
    """Use the same longest-match rules as annotate, including numbered seats."""
    lookup, pattern = index(table)
    exact = {fold(name) for name in table["names"].values()}
    return {m[0]: lookup[m[0]] for m in pattern.finditer(fold(text))
            if m[0] not in exact and m[0].upper() not in table["names"]
            and not prompt_guard.suspicious(m[0], nickname=True)}


def resolve(table, value):
    if not isinstance(value, str):
        return ""
    key = fold(value).removeprefix("@").strip()
    if key.upper() in table["names"]:
        return key.upper()
    if key.isascii() and key.isdigit():
        key += "号"
    return index(table)[0].get(key, "")


def annotate(state, row):
    """Keep verbatim text and the ordered references. No inference of intent."""
    table = state.get("_cast")
    if not table or not row.get("text"):
        return
    lookup, pattern = index(table)
    refs = {m[0]: lookup[m[0]] for m in pattern.finditer(fold(row["text"]))}
    if refs:
        row["refs"] = refs
        row["mentions"] = list(dict.fromkeys(refs.values()))


def addressed(row, seat):
    return seat in row.get("mentions", ()) or seat in (row.get("reply_to"), row.get("target"))


@lru_cache(maxsize=128)
def _double_labels(names, aliases):
    # Models sometimes echo both identifiers, e.g. A小舟 or F号（双子座）.
    # Only collapse pairs naming the same player, never ordinary repetitions.
    labels = defaultdict(list)
    for name, seat in aliases:
        labels[seat].append(name)
    pairs = []
    for seat, name in names:
        words = sorted([name, *labels[seat]], key=len, reverse=True)
        nickname = "(?:" + "|".join(re.escape(w) for w in words) + ")"
        prefix = rf"{seat}\s*(?:号位?)?\s*(?:[（(]{nickname}[）)]|{nickname}(?![a-z0-9_]))"
        suffix = rf"{nickname}\s*(?:[（(]{seat}(?:号位?)?[）)]|{seat}(?:号位?)?(?![a-z0-9_]))"
        pairs.append(rf"(?P<{seat}>{prefix}|{suffix})")
    return re.compile(r"(?<![a-z0-9_])(?:" + "|".join(pairs) + ")", re.IGNORECASE)


def shorten(table, text):
    """Collapse a redundant ID only for the nickname it actually denotes."""
    pattern = _double_labels(tuple(table["names"].items()), tuple(table["aliases"].items()))
    return pattern.sub(lambda m: table["names"][m.lastgroup], text)


def normalize(table, data):
    """Resolve model-authored fields before the normal role/legality checks."""
    if not isinstance(data, dict):
        return data
    result = dict(data)

    for field in ("speech", "reason", "note", "farewell"):
        if isinstance(data.get(field), str):
            result[field] = shorten(table, data[field])
    for field in ("target", "reply_to", "suspect", "look_at", "vote"):
        value = data.get(field)
        if isinstance(value, str) and fold(value) not in ("pass", "abstain", "弃票"):
            result[field] = resolve(table, value) or value
    if isinstance(data.get("vote"), dict) and "target" in data["vote"]:
        vote = data["vote"]
        result["vote"] = {**vote, "target": resolve(table, vote["target"]) or vote["target"]}
    if isinstance(data.get("beats"), list):
        beats = result["beats"] = []
        shortened = result.get("speech") != data.get("speech")
        for beat in data["beats"][:3]:
            if isinstance(beat, dict):
                if "look_at" in beat:
                    beat = {**beat, "look_at": resolve(table, beat["look_at"])}
                # Keep a speaker's anchor in sync with their shortened nickname.
                quote = beat.get("on")
                if shortened and isinstance(quote, str) and 2 <= len(quote) <= 16 and quote in data["speech"]:
                    beat = {**beat, "on": shorten(table, quote)}
            beats.append(beat)
    if isinstance(data.get("mind"), dict):
        mind = result["mind"] = dict(data["mind"])
        if isinstance(mind.get("watch"), str):
            mind["watch"] = resolve(table, mind["watch"])
        for field in ("beliefs", "relations"):
            if isinstance(mind.get(field), dict):
                mind[field] = {s: v for k, v in mind[field].items() if (s := resolve(table, k))}
    return result


def attributed(row, humans):
    """Discard inferred tags from older text-only human microphones, never edit the journal."""
    if (row.get("type") == "speech" and row.get("seat") in humans and not row.get("assisted")
            and (row.get("reply_to") or row.get("look_at"))):
        return {k: v for k, v in row.items() if k not in ("reply_to", "look_at")}
    return row


def display_log(rows, names, humans):
    """A human's own words stay verbatim on the table and in the replay."""
    expand = model_names.seat_text(names)
    def render(row):
        text = row["text"]
        if row.get("seat") in humans:
            if row["type"] in ("speech", "whisper", "farewell"):
                return text
            if row["type"] == "wolf_chat":
                decision, sep, note = text.partition("：")
                return expand(decision) + sep + note
        return expand(text)
    return [dict(attributed(r, humans), text=render(r)) for r in rows]
