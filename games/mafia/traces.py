"""Provider receipts without message text, model replies or private reasoning."""
import hashlib
import json
import logging
import time
import zlib
from contextlib import contextmanager
from contextvars import ContextVar

from aiarena.models import connections
from aiarena.models.router_pricing import metering

destination = ContextVar("mafia_trace_destination", default=None)
PUBLIC_PHASES = frozenset(("signup", "direction", "day_speech", "day_vote", "badge", "farewell"))


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mafia_traces(
        seq INTEGER PRIMARY KEY, game_key TEXT NOT NULL, started REAL NOT NULL,
        meta TEXT NOT NULL, detail BLOB NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS mafia_trace_game ON mafia_traces(game_key,started)")


def room_key(room):
    # Room IDs are reused across games, and action tickets rotate during a game.
    tag = room.get("matchTag")
    return hashlib.sha256(tag.encode()).hexdigest() if tag else None


@contextmanager
def scope(store, key):
    binding = destination.set((store, key) if key else None)
    try:
        yield
    finally:
        destination.reset(binding)


def tokens(usage):
    def count(data, key, default=None):
        value = data.get(key, default) if isinstance(data, dict) else default
        return value if type(value) is int and value >= 0 else None

    return {
        **metering(usage),
        "input": count(usage, "prompt_tokens"), "output": count(usage, "completion_tokens"),
        "reasoning": count(usage.get("completion_tokens_details"), "reasoning_tokens"),
        "cached": count(usage.get("prompt_tokens_details"), "cached_tokens", usage.get("prompt_cache_hit_tokens")),
    }


def _receipt(reply, counts):
    if not reply:
        return None
    reasons = {"stop", "length", "max_tokens", "content_filter", "tool_calls"}
    choices = []
    for choice in reply.get("choices", []):
        reason = choice.get("finish_reason")
        choices.append({"finish_reason": reason if reason in reasons else "unknown"})
    return {
        "usage": {
            "prompt_tokens": counts["input"], "completion_tokens": counts["output"],
            "completion_tokens_details": {"reasoning_tokens": counts["reasoning"]},
            "prompt_tokens_details": {"cached_tokens": counts["cached"]},
        },
        "choices": choices,
    }


def _clean(obj, token):
    if isinstance(obj, dict):
        return {connections.redact(k, token): _clean(v, token) for k, v in obj.items()
                if k.lower().replace("-", "").replace("_", "") not in {
                    "authorization", "apikey", "xapikey", "accesstoken", "cookie", "setcookie",
                    "headers", "token", "signature", "thoughtsignature", "encryptedcontent"}}
    if isinstance(obj, list):
        return [_clean(v, token) for v in obj]
    return connections.redact(obj, token) if isinstance(obj, str) else obj


@contextmanager
def attempt(state, seat, phase, provider, token, number):
    outcome = {}
    target = destination.get()
    if not target:
        yield outcome
        return
    store, key = target
    sends = 0
    receipts = []

    def observe(perform, payload):
        nonlocal sends
        sends += 1
        started, clock = time.time(), time.monotonic()
        reply = error = None
        try:
            reply = perform(payload)
            return reply
        except Exception as exc:
            # Exception strings and HTTP error bodies can contain credentials.
            status = getattr(exc, "status", None)
            error = f"HTTP {status}" if isinstance(status, int) else type(exc).__name__
            raise
        finally:
            try:
                seconds = round(time.monotonic() - clock, 3)
                if isinstance(reply, dict) and reply.get("error"):
                    error, reply = "平台返回错误", None
                meta = dict(day=state.get("day"), turn=state.get("turn"), seat=seat, phase=phase,
                            provider=provider, model=payload.get("model"), attempt=number,
                            send=sends, seconds=seconds, error=error,
                            usage=tokens((reply or {}).get("usage") or {}))
                # A room owner can also be a competing player. Neither the
                # projected prompt nor a raw reply is a shareable receipt.
                request = dict(payload, messages=[{"role": m["role"]} for m in payload.get("messages", [])])
                response = _receipt(reply, meta["usage"])
                detail = _clean({"request": request, "response": response}, token)
                data = zlib.compress(json.dumps(detail, ensure_ascii=False, separators=(",", ":")).encode(), 3)
                receipts.append((key, started, _clean(meta, token), data))
            except Exception as exc:
                logging.getLogger(__name__).warning("Council trace unavailable (%s)", type(exc).__name__)

    binding = connections.request_observer.set(observe)
    try:
        yield outcome
    finally:
        connections.request_observer.reset(binding)
        if receipts:
            # HTTP success alone doesn't establish that the action was accepted.
            # Persist only a bounded category, never the rejected content.
            meta = receipts[-1][2]
            if "issue" in outcome:
                issue = outcome["issue"]
                meta["accepted"] = not issue
                if issue and not meta["error"]:
                    meta["error"] = {"limit": "输出未完成", "empty": "空回复", "guard": "安全校验拦截",
                                     "speech_length": "发言超长", "target": "目标无效",
                                     "rule_echo": "发言照抄规则", "json": "回复格式异常"}.get(issue, "回复无效")
            try:
                with store.lock, store.db:
                    store.db.executemany("INSERT INTO mafia_traces(game_key,started,meta,detail) VALUES(?,?,?,?)",
                                         [(k, t, json.dumps(m), d) for k, t, m, d in receipts])
            except Exception as exc:
                logging.getLogger(__name__).warning("Council trace unavailable (%s)", type(exc).__name__)


def read(store, mid, seq=None, *, participant=None, room_id=None, match=None):
    playing = False
    with store.lock:
        if room_id is not None:
            room = store._load(room_id)
            if (not room or room["game"] != "mafia" or room["phase"] == "lobby"
                    or not match or room_key(room) != match or not participant or not participant(room)):
                raise KeyError(room_id)
            key = match
            playing = room["phase"] == "playing"
        elif mid < 0:
            row = store.db.execute("SELECT trace_key,audience FROM mafia_replays WHERE id=?", (-mid,)).fetchone()
            if not row or not participant or not participant(json.loads(row[1])):
                raise KeyError(mid)
            key = row[0]
        else:
            if not store.db.execute("SELECT 1 FROM matches WHERE id=? AND result!=''", (mid,)).fetchone():
                raise KeyError(mid)
            key = str(mid)
        if seq is not None:
            row = store.db.execute("SELECT detail,meta FROM mafia_traces WHERE game_key=? AND seq=?", (key, seq)).fetchone()
            if not row or (playing and json.loads(row[1]).get("phase") not in PUBLIC_PHASES):
                raise KeyError(seq)
            detail = row[0]
        else:
            rows = store.db.execute("""
                SELECT seq, started, meta, CASE WHEN json_type(meta,'$.usage') IS NULL
                    OR (json_type(meta,'$.accepted') IS NULL AND json_extract(meta,'$.usage.output') > 0
                        AND json_extract(meta,'$.usage.output') = json_extract(meta,'$.usage.reasoning'))
                    THEN detail END
                FROM mafia_traces WHERE game_key=? ORDER BY started,seq""", (key,)).fetchall()
    if seq is not None:
        receipt = json.loads(zlib.decompress(detail))
        if playing:
            # Even a public speaker's tool schema can reveal a wolf's skill.
            request = receipt["request"]
            return {"request": {"model": request.get("model"),
                                "messages": [{"role": m.get("role")} for m in request.get("messages", [])]},
                    "response": None}
        return receipt
    # Older games only kept token counts in the compressed reply. Decode off the room lock.
    calls = []
    previous = {}
    for i, started, meta, legacy in rows:
        call = dict(json.loads(meta), seq=i, started=started)
        if playing and call.get("phase") not in PUBLIC_PHASES:
            continue
        if legacy:
            response = json.loads(zlib.decompress(legacy)).get("response") or {}
            usage = call.setdefault("usage", tokens(response.get("usage") or {}))
            if (not call.get("error") and "accepted" not in call and usage.get("output")
                    and usage["output"] == usage.get("reasoning")
                    and any(c.get("finish_reason") in ("length", "max_tokens") for c in response.get("choices", []))):
                call["error"] = "输出未完成"
        # Old receipts only recorded transport failures. Match the immediately
        # preceding attempt for this seat, not simultaneous calls or new rounds.
        group = tuple(call.get(k) for k in ("day", "turn", "seat", "phase", "provider", "model"))
        prior = previous.get(group)
        if (prior and "accepted" not in prior and not prior.get("error")
                and call.get("attempt", 1) == prior.get("attempt", 1) + 1):
            prior["error"] = "回复无效"
        previous[group] = call
        calls.append(call)
    return {"calls": calls}
