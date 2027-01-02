"""Shared model names for dialogue, commentary and spectator text. Keep IDs in game protocols."""
from aiarena.paths import PUBLIC
import json
import re

CAST = json.loads((PUBLIC / "shared/model-names.json").read_text(encoding="utf-8"))
FAMILIES = [(name, re.compile(pattern, re.IGNORECASE)) for name, pattern in CAST["families"].items()]
CHARACTERS = {name: actor for actor, row in CAST["characters"].items() for name in row["families"]}
PUBLIC_CAST = {actor: row["publicName"] for actor, row in CAST["characters"].items() if "publicName" in row}


def stand_in(key):
    """An optional actor@ prefix belongs to the seat, never to an API ID."""
    if isinstance(key, str):
        actor, sep, provider = key.partition("|")[0].partition("@")
        if sep and provider and "|" in key and actor in CAST["characters"]:
            return actor
    return ""


def route_key(key):
    return key.partition("@")[2] if stand_in(key) else key


def model_id(key):
    key = re.sub(r":(?:free|floor|nitro|exacto|online|tee|batch)$", "", key, flags=re.IGNORECASE)
    key = re.sub(r":(?:latest|\d+(?:\.\d+)?[bm]\b.*)$", "", key, flags=re.IGNORECASE)
    return re.split(r"[|/:]", key)[-1].strip()


def family(key):
    if actor := stand_in(key):
        return family(actor)
    if key in PUBLIC_CAST:
        return PUBLIC_CAST[key]
    name = model_id(key)
    for nickname, pattern in FAMILIES:
        if pattern.search(name):
            return nickname
    word = re.match(r"[a-zA-Z\u4e00-\u9fff]{2,12}", name)
    return word[0].lower() if word else "玩家"


def character(key):
    """A provider route and an explicit portrait ID resolve to the same actor."""
    if actor := stand_in(key):
        return actor
    slug = (key or "").split("|")[-1].strip().lower()
    return slug if slug in CAST["characters"] else CHARACTERS.get(family(slug), "")


def portrait_models(seats, models):
    """Fill offline seats with the same characters as the animated spectator cards."""
    return {
        seat: key if (key := (models or {}).get(seat)) and key != "local" else CAST["portraits"][index]
        for index, seat in enumerate(seats)
    }


def program_cast(models):
    """Public portrait IDs. Keep shared scripts grouped without exposing a route."""
    groups, seats = {}, {}
    for seat, key in models.items():
        if key == "local":
            seats[seat] = key
            continue
        actor = character(key) or "玩家"
        alias = groups.setdefault(route_key(key), f"cast-{seat}|{actor}")
        seats[seat] = f"{actor}@{alias}" if stand_in(key) else alias
    return seats, groups


def public_model(key):
    """A visible model or portrait, never its configured endpoint."""
    if not isinstance(key, str) or key.startswith("human|"):
        return key
    if re.fullmatch(r"cast-[A-H]\|[^|/:]+", route_key(key)):
        return key
    return stand_in(key) or model_id(key)


def public_record(value):
    """Project reports and cast changes without rewriting commentary or shared archives."""
    if isinstance(value, list):
        return [public_record(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {}
    for field, item in value.items():
        if field in ("provider", "platform", "billing"):
            continue
        if field in ("model", "cast_model"):
            result[field] = public_model(item)
        elif field in ("models", "cast_models", "skipped") and isinstance(item, dict):
            result[field] = {seat: public_model(key) for seat, key in item.items()}
        else:
            result[field] = public_record(item)
    return result


def public_models(config):
    models = config["models"]
    if config.get("decision_mode") == "program":
        return program_cast(models)[0]
    return {seat: public_model(key) for seat, key in models.items()}


def roster(models, *, reserved=()):
    names = {}
    taken = {name.casefold() for name in reserved}
    for seat, key in sorted(models.items()):
        if not key or key == "local":
            base = CAST["locals"][ord(seat) - ord("A")]
        else:
            base = family(key)
        if base in PUBLIC_CAST.values():
            options = [base, *(f"{base}{n}" for n in range(2, 14))]
        else:
            options = CAST["variants"].get(base) or [p + base for p in CAST["prefixes"]]
        names[seat] = next(name for name in options if name.casefold() not in taken)
        taken.add(names[seat].casefold())
    return names


_SEAT = re.compile(CAST["seat"])
_BRAND = re.compile(CAST["brand"], re.IGNORECASE)


def seat_text(names, *, numbered=True):
    """Expand engine references once, without interpreting nicknames as model IDs."""
    def expand(m):
        seats = m[1] or m[2].upper()
        numbers = CAST["numbers"]
        if seats.isdigit() or seats in numbers:
            if not numbered:
                return m[0]
            seats = chr(64 + int(seats)) if seats.isdigit() else chr(65 + numbers.index(seats))
        if any(s not in names for s in seats):
            return m[0]
        return "、".join(names[s] for s in seats)

    return lambda text: _SEAT.sub(expand, text)


def speaker_text(models, *, numbered=True):
    names = roster(models)
    expand = seat_text(names, numbered=numbered)
    ids = {}
    for seat in names:
        key = models[seat]
        if key and key != "local" and not stand_in(key):
            # An ambiguous bare ID should never silently pick the last seat.
            ids.setdefault(model_id(key).lower(), names[seat])
    for old, current in CAST["legacy"].items():
        if current in names.values() and old not in names.values():
            ids[old] = current

    def brand(m):
        key = model_id(m[0]) if "|" in m[0] else m[0]
        return ids.get(key.lower()) or family(key)

    def render(text):
        if not text:
            return text
        text = _BRAND.sub(brand, text)
        text = expand(text)
        return re.sub(r"(?<=[\u4e00-\u9fff]) +(?=[a-zA-Z\u4e00-\u9fff])|(?<=[a-zA-Z]) +(?=[\u4e00-\u9fff])", "", text)

    return render
