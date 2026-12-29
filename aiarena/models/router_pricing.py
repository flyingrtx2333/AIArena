"""OpenRouter text pricing. Keep provider credentials and raw responses out of billing."""
import json
import math
import os
import tempfile
import time
from decimal import Decimal
from threading import Lock

from aiarena.paths import PUBLIC

# Store USD per million tokens. Per-request charges and usage.cost stay in USD.
_FIELDS = {
    "prompt": "in", "completion": "out", "input_cache_read": "read",
    "input_cache_write": "write", "input_cache_write_1h": "hour",
    "internal_reasoning": "reason", "request": "request",
}


def _number(value, scale=1):
    if type(value) not in (str, int, float):
        return None
    try:
        n = float(Decimal(str(value)) * scale)
        if math.isfinite(n) and n >= 0:
            return n
    except (ArithmeticError, ValueError):
        pass
    return None


def _prices(raw):
    fields = {}
    for key, name in _FIELDS.items():
        n = _number(raw.get(key), 1 if name == "request" else 1_000_000)
        if n is not None:
            fields[name] = n
    return fields


def normalize(raw):
    if not isinstance(raw, dict):
        return None
    prices = _prices(raw)
    if not {"in", "out"} <= prices.keys():
        # A negative price signals a router without a fixed rate.
        return None
    for override in raw.get("overrides") or []:
        if not isinstance(override, dict):
            continue
        when = {k: override[k] for k in ("min_prompt_tokens", "utc_start", "utc_end")
                if type(override.get(k)) is int and override[k] >= 0}
        if "min_prompt_tokens" in when or {"utc_start", "utc_end"} <= when.keys():
            prices.setdefault("tiers", []).append({**when, **_prices(override)})
    return prices


def endpoint(row):
    """Live routing data is separate from historical billing rates."""
    def median(key):
        data = row.get(key + "_last_30m")
        return _number(data.get("p50") if isinstance(data, dict) else data)

    prices = normalize(row.get("pricing")) or {}
    return {
        "tag": row["tag"], "name": row.get("provider_name") or row["tag"],
        "quantization": row.get("quantization") or "",
        "input": prices.get("in"), "output": prices.get("out"),
        "uptime": _number(row.get("uptime_last_30m")),
        "latency": median("latency"), "throughput": median("throughput"),
    }


# The bundled rate sheet is immutable. Later catalog pulls keep a private,
# append-only timeline by model. Old requests never inherit a newer price.
BUNDLED = PUBLIC / "shared/openrouter-rates.json"
INITIAL = json.loads(BUNDLED.read_text()) if BUNDLED.exists() else {"at": 0, "models": {}}
_lock = Lock()
_history = {}
_path = None
_revision = 0


def revision():
    return _revision


def load(profile):
    global _path, _history, _revision
    _path = profile.with_name(profile.name + ".openrouter-rates.json")
    try:
        _history = json.loads(_path.read_text())
    except (OSError, ValueError):
        _history = {}
    _revision += 1


def quote(model, stamp=None):
    versions = _history.get(model, ())
    if stamp is None and versions:
        return versions[-1]
    for entry in reversed(versions):
        if entry["at"] <= (stamp or 0):
            return entry
    if model in INITIAL["models"]:
        return {"at": INITIAL["at"], "prices": INITIAL["models"][model]}
    return versions[0] if versions else None


def catalog_updates():
    """Only the model center needs changes for models that are not enabled."""
    with _lock:
        return {model: versions[-1] for model, versions in _history.items() if versions}


def sync(entries, ids):
    """Called only during an explicit catalog refresh; no network in the game loop."""
    global _revision
    with _lock:
        now = int(time.time())
        updates = dict(_history)
        for entry in entries:
            if (not isinstance(entry, dict) or not isinstance(entry.get("id"), str)
                    or entry["id"] not in ids or not isinstance(entry.get("pricing"), dict)):
                continue
            model = entry["id"]
            prices = normalize(entry["pricing"])
            previous = quote(model)
            if previous and previous["prices"] == prices:
                continue
            updates[model] = [*updates.get(model, []), {"at": now, "prices": prices}]
        if updates == _history:
            return
        _path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", dir=_path.parent, delete=False) as f:
            json.dump(updates, f, separators=(",", ":"), allow_nan=False)
        os.replace(f.name, _path)
        _history.update(updates)
        _revision += 1


def metering(usage):
    """Allow only cost and cache-write counts, including explicit zeroes."""
    if not isinstance(usage, dict):
        return {}
    fields = {}
    usd = _number(usage.get("cost"))
    if usd is not None:
        fields["usd"] = usd
    details = usage.get("prompt_tokens_details") or usage.get("input_tokens_details") or {}
    written = details.get("cache_write_tokens") if isinstance(details, dict) else None
    if type(written) is int and 0 <= written < 2**53:
        fields["write"] = written
    return {"billing": fields} if fields else {}


def initialize_router_billing(db):
    db.execute("""CREATE TABLE IF NOT EXISTS router_billing(
        extra INTEGER, seq INTEGER, data TEXT NOT NULL, PRIMARY KEY(extra,seq))""")


def save(db, seq, model, row, *, extra=False):
    """The side table shares the insert transaction. Retired calls keep their seq."""
    if not model or not model.startswith("openrouter|"):
        return
    data = row.get("billing") or {}
    if not data:
        return
    initialize_router_billing(db)
    db.execute("INSERT OR REPLACE INTO router_billing VALUES(?,?,?)",
               (int(extra), seq, json.dumps(data, separators=(",", ":"), allow_nan=False)))


def lookup(db, ids, *, extra=False):
    if not ids or not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='router_billing'").fetchone():
        return {}
    result = {}
    for start in range(0, len(ids), 800):
        batch = ids[start:start+800]
        slots = ",".join("?" for _ in batch)
        for seq, data in db.execute(f"SELECT seq,data FROM router_billing WHERE extra=? AND seq IN ({slots})",
                                    (int(extra), *batch)):
            result[seq] = json.loads(data)
    return result


def project(model, stamp, fields, *, owner=True):
    if not model or not model.startswith("openrouter|"):
        return None
    info = dict(fields or {})
    if not owner:
        # Public estimates must not expose account-specific discounts or BYOK costs.
        info.pop("usd", None)
        info.pop("parts", None)
    rate = quote(model.split("|", 1)[1], stamp)
    if rate:
        info["quote"] = rate
    return info


def attach(db, rows, *, owner):
    calls = [r for r in rows if (r.get("model") or "").startswith("openrouter|")]
    amounts = lookup(db, [r["seq"] for r in calls])
    for r in calls:
        r["billing"] = project(r["model"], r.get("created", r.get("stamp")), amounts.get(r["seq"]), owner=owner)
