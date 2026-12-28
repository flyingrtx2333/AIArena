"""Private provider exchanges, never part of game state, replay frames or usage records."""
import hashlib
import json
import logging
import time
import zlib
from contextlib import contextmanager
from contextvars import ContextVar

from aiarena.models import connections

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


def _clean(obj, token):
    if isinstance(obj, dict):
        return {connections.redact(k, token): _clean(v, token) for k, v in obj.items()
                if k.lower().replace("-", "").replace("_", "") not in {
                    "authorization", "apikey", "xapikey", "accesstoken", "cookie", "setcookie",
                    "headers", "thoughtsignature", "encryptedcontent"}}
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
                            send=sends, seconds=seconds, error=error)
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


def read(store, mid, seq=None, *, participant=None):
    with store.lock:
        if mid < 0:
            row = store.db.execute("SELECT trace_key,audience FROM mafia_replays WHERE id=?", (-mid,)).fetchone()
            if not row or not participant or not participant(json.loads(row[1])):
                raise KeyError(mid)
            key = row[0]
        else:
            if not store.db.execute("SELECT 1 FROM matches WHERE id=? AND result!=''", (mid,)).fetchone():
                raise KeyError(mid)
            key = str(mid)
        if seq is None:
            rows = store.db.execute("SELECT seq,started,meta FROM mafia_traces WHERE game_key=? ORDER BY started,seq",
                                    (key,))
            return {"calls": [dict(json.loads(meta), seq=i, started=t) for i, t, meta in rows]}
        row = store.db.execute("SELECT detail FROM mafia_traces WHERE game_key=? AND seq=?", (key, seq)).fetchone()
    if not row:
        raise KeyError(seq)
    return json.loads(zlib.decompress(row[0]))
