"""Translate compact references only at the spectator boundary, including old replays."""
import json
import re
from pathlib import Path

CAST = json.loads((Path(__file__).resolve().parents[2] / "public/games/mafia/cast.json").read_text(encoding="utf-8"))
FAMILIES = [(name, re.compile(pattern, re.I)) for name, pattern in CAST["families"].items()]


def model_id(key):
    key = re.sub(r":(?:latest|\d+(?:\.\d+)?[bm]\b.*)$", "", key, flags=re.I)
    return re.split(r"[|/:]", key)[-1].strip()


def family(key):
    name = model_id(key)
    for nickname, pattern in FAMILIES:
        if pattern.search(name):
            return nickname
    word = re.match(r"[a-zA-Z\u4e00-\u9fff]{2,12}", name)
    return word[0].lower() if word else "玩家"


def roster(models):
    names = {}
    for seat, key in sorted(models.items()):
        if not key or key == "local":
            base = CAST["locals"][ord(seat) - ord("A")]
        else:
            base = family(key)
        options = CAST["variants"].get(base) or [p + base for p in CAST["prefixes"]]
        names[seat] = next(name for name in options if name not in names.values())
    return names


# Preserve Latin words like AI, PK and GPT. Also handle "A、B 号", "BC双狼" and "2号位".
_SEAT = re.compile(
    r"(?<![a-zA-Z0-9])(?:玩家\s*)?(?:([A-H]{1,8})(?![a-zA-Z0-9])(?:\s*(?:号(?:位|玩家)?(?!称)|席位))?"
    r"|([a-h1-8一二三四五六七八])\s*号(?:位|玩家)?)"
)
_BRAND = re.compile(
    r"(?<![a-zA-Z0-9])(?:deepseek|glm|zhipu|hunyuan|hy|kimi|qwen|gpt|gemini|grok|claude|doubao|nemotron)"
    r"(?:\d+)?(?:[-_.][a-zA-Z0-9]+)*(?![a-zA-Z0-9])", re.I
)


def speaker_text(models):
    names = roster(models)
    ids = {model_id(k).lower(): names[s] for s, k in models.items() if k and k != "local"}

    def expand(m):
        seats = m[1] or m[2].upper()
        if seats in "12345678一二三四五六七八":
            seats = "ABCDEFGH"["12345678一二三四五六七八".index(seats) % 8]
        if any(s not in names for s in seats):
            return m[0]
        return "、".join(names[s] for s in seats)

    def render(text):
        if not text:
            return text
        text = _BRAND.sub(lambda m: ids.get(m[0].lower()) or family(m[0]), text)
        text = _SEAT.sub(expand, text)
        return re.sub(r"(?<=[\u4e00-\u9fff]) +(?=[a-zA-Z\u4e00-\u9fff])|(?<=[a-zA-Z]) +(?=[\u4e00-\u9fff])", "", text)

    return render


def view_frame(frame, models):
    # Only touch freshly deserialized copies. Targets, votes and database rows stay stable.
    render = speaker_text(models)
    st = frame["state"]
    for row in st["log"] + st["last_speeches"] + st["wolf_history"] + frame["events"]:
        for key in ("text", "note"):
            if row.get(key):
                row[key] = render(row[key])
    return frame


def view_response(raw, render):
    try:
        decision = json.loads(raw)
    except (ValueError, TypeError):
        return raw
    if not isinstance(decision, dict):
        return raw
    for key in ("speech", "reason", "note", "farewell"):
        if isinstance(decision.get(key), str):
            decision[key] = render(decision[key])
    return json.dumps(decision, ensure_ascii=False)
