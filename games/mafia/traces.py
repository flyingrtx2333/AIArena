"""Private provider exchanges, never part of game state, replay frames or usage records."""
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
    return {
        **metering(usage),
        "input": usage.get("prompt_tokens"), "output": usage.get("completion_tokens"),
        "reasoning": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
        "cached": (usage.get("prompt_tokens_details") or {}).get("cached_tokens", usage.get("prompt_cache_hit_tokens")),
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
    target = destination.get()
    if not target:
        yield
        return
    store, key = target
    sends = 0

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
                detail = _clean({"request": payload, "response": reply}, token)
                data = zlib.compress(json.dumps(detail, ensure_ascii=False, separators=(",", ":")).encode(), 3)
                with store.lock, store.db:
                    store.db.execute("INSERT INTO mafia_traces(game_key,started,meta,detail) VALUES(?,?,?,?)",
                                     (key, started, json.dumps(_clean(meta, token)), data))
            except Exception as exc:
                logging.getLogger(__name__).warning("Council trace unavailable (%s)", type(exc).__name__)

    binding = connections.request_observer.set(observe)
    try:
        yield
    finally:
        connections.request_observer.reset(binding)


def read(store, mid, seq=None, *, participant=None, room_id=None, match=None):
    with store.lock:
        if room_id is not None:
            room = store._load(room_id)
            if (not room or room["game"] != "mafia" or room["phase"] == "lobby"
                    or not match or room_key(room) != match or not participant or not participant(room)):
                raise KeyError(room_id)
            key = match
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
            row = store.db.execute("SELECT detail FROM mafia_traces WHERE game_key=? AND seq=?", (key, seq)).fetchone()
            if not row:
                raise KeyError(seq)
            detail = row[0]
        else:
            rows = store.db.execute("""
                SELECT seq, started, meta, CASE WHEN json_type(meta,'$.usage') IS NULL THEN detail END
                FROM mafia_traces WHERE game_key=? ORDER BY started,seq""", (key,)).fetchall()
    if seq is not None:
        return json.loads(zlib.decompress(detail))
    # Older games only kept token counts in the compressed reply. Decode off the room lock.
    calls = []
    for i, started, meta, legacy in rows:
        call = dict(json.loads(meta), seq=i, started=started)
        if legacy:
            response = json.loads(zlib.decompress(legacy)).get("response") or {}
            call["usage"] = tokens(response.get("usage") or {})
        calls.append(call)
    return {"calls": calls}
