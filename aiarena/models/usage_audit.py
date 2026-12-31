"""Owner-only usage projection. Never load prompts, replies, credentials or error text."""

import gzip
import hashlib
import io
import json
import logging
import secrets
import sqlite3
import threading
import time

from contextlib import contextmanager
from contextvars import ContextVar

from aiarena.matches.replay_cache import revision
from aiarena.models import router_pricing
from aiarena.models.model_names import route_key

logger = logging.getLogger(__name__)

FIELDS = (
    "game",
    "seq",
    "match",
    "turn",
    "seat",
    "phase",
    "model",
    "input",
    "output",
    "cached",
    "reasoning",
    "seconds",
    "created",
    "failed",
    "reported_total",
    "deleted",
    "billing",
    "debug",
    "category",
)
PAGE_SIZE = 2000
SNAPSHOT_PAGES = 12

# These expressions are fixed for the two database schemas; no SQL comes from the client.
_BASE = "seq,match_id,turn,seat"
_TAIL = "coalesce(failed, '') != '', NULL, 0"
_ORBIT = f"{_BASE},phase,model,input,output,cached,{{reasoning}},seconds,stamp,{_TAIL}"
_METER = (
    "model,input_tokens,output_tokens,cached_tokens,reasoning_tokens,seconds,created"
)
_GAME = f"{_BASE},'',{_METER},{_TAIL}"
_EXTRA = "kind,seq,NULL,{context},model,input,output,cached,reasoning,seconds,created,failed,total,0"
# Bare "local" in the arcade games is a rule-based move. StarOrbit can run a real local model.
_MODEL_CALL = (
    "(model IS NOT 'local' OR input_tokens IS NOT NULL OR output_tokens IS NOT NULL)"
)


def index_calls(db, *, orbit=False):
    """Keep the keyset scan on compact counters, away from transcript overflow pages."""
    columns = "phase,model,input,output,cached,reasoning_tokens,seconds,stamp" if orbit else _METER
    condition = "" if orbit else f" WHERE {_MODEL_CALL}"
    db.execute(f"""CREATE INDEX IF NOT EXISTS calls_audit
        ON calls({_BASE},{columns},coalesce(failed, '') != ''){condition}""")


def delete_match_calls(db, match_id):
    """Retain only usage as part of the game's existing deletion transaction."""
    # All three game managers use AUTOINCREMENT for calls and matches.
    db.execute("""CREATE TABLE IF NOT EXISTS usage_retired (
        seq INTEGER PRIMARY KEY, match_id INTEGER, turn INTEGER, seat TEXT, model TEXT,
        input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER,
        reasoning_tokens INTEGER, seconds REAL, created INTEGER, failed INTEGER)""")
    db.execute(
        f"""INSERT INTO usage_retired
        SELECT {_BASE},{_METER},coalesce(failed, '') != '' FROM calls WHERE match_id=? AND {_MODEL_CALL}""",
        (match_id,),
    )
    db.execute("DELETE FROM calls WHERE match_id=?", (match_id,))


def _has_table(db, table):
    return db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()


def open_retired(game, path):
    """Skip unavailable archives without running migrations or blocking active games."""
    if not path.is_file():
        return None
    db = None
    try:
        db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, check_same_thread=False)
        db.execute(f"SELECT {_GAME} FROM calls LIMIT 0")
        return db
    except sqlite3.Error:
        if db is not None:
            db.close()
        logger.warning("Cannot read historical usage for %s", game)
        return None


def batch(sources, cursor="", replays=None):
    """Read one bounded keyset page. Each source is locked only during its own query."""
    names = list(sources)
    if "extra" not in sources and "starorbit" in sources:
        names.append("extra")
    index, before = 0, None
    if cursor:
        name, sep, value = cursor.partition(":")
        if not sep or name not in names or not value.isdecimal() or len(value) > 19:
            raise ValueError("Invalid cursor")
        index, before = names.index(name), int(value)
        if not 0 < before < 2**63:
            raise ValueError("Invalid cursor")

    rows = []
    for name in names[index:]:
        extra = name == "extra"
        db, lock = sources[name if name in sources else "starorbit"]
        bound = " WHERE seq <= ?1"
        args = [before if before is not None else 2**63 - 1]
        before = None
        args.append(PAGE_SIZE + 1 - len(rows))
        with lock:
            if extra:
                if not _has_table(db, "usage_extra"):
                    continue
                context, table = "NULL,'',''", "usage_extra"
                debug = "kind = 'test'"
                if _has_table(db, "usage_debug"):
                    context = "turn,'',coalesce(phase,'')"
                    table += " LEFT JOIN usage_debug USING(seq)"
                    debug += " OR usage_debug.seq IS NOT NULL"
                match_key = "NULL"
                if _has_table(db, "usage_room"):
                    table += " LEFT JOIN usage_room USING(seq)"
                    match_key = "match_key"
                fields = _EXTRA.format(context=context)
                stmt = f"SELECT {fields},{debug},{match_key} FROM {table}{bound}"
            elif name == "starorbit":
                columns = {r[1] for r in db.execute("PRAGMA table_info(calls)")}
                fields = _ORBIT.format(reasoning="reasoning_tokens" if "reasoning_tokens" in columns else "NULL")
                stmt = f"SELECT {fields} FROM calls{bound}"
            else:
                stmt = f"SELECT {_GAME} FROM calls{bound} AND {_MODEL_CALL}"
                if _has_table(db, "usage_retired"):
                    stmt += f" UNION ALL SELECT {_BASE},'',{_METER},failed,NULL,1 FROM usage_retired{bound}"
            records = db.execute(stmt + " ORDER BY seq DESC LIMIT ?", args).fetchall()
            if not extra:
                records = [(name, *r) for r in records]
            # Optional per-call experiment markers survive a match deletion.
            # Keep the existing indexed cursor scan independent of this projection.
            experiments = {}
            if records and not extra and _has_table(db, "call_experiments"):
                experiments = {seq: (phase, total) for seq, phase, total in db.execute(
                    "SELECT seq,phase,total FROM call_experiments WHERE seq IN (SELECT value FROM json_each(?))",
                    (json.dumps([r[1] for r in records]),),
                )}
            amounts = router_pricing.lookup(
                db, [r[1] for r in records if (r[6] or "").startswith("openrouter|")], extra=extra
            )
        if len(records) == args[-1]:
            last = records.pop()
            before = last[1]
        for row in records:
            # Attach debug metadata without reading game or transport contents.
            debug, category = 0, "arena"
            if row[1] in experiments:
                phase, total = experiments[row[1]]
                debug, category = 1, "debug"
                row = (*row[:5], phase, *row[6:14], total, row[15])
            if extra:
                row, debug, key = row[:-2], row[-2], row[-1]
                # Before match keys were stored, these games only used the extra ledger for rooms.
                if debug:
                    category = "debug"
                elif key or row[0] in ("junqi", "mafia", "tycoon", "sanguo", "mystery"):
                    category = "room"
                    if key:
                        match = (replays or {}).get((row[0], key), "R" + key[:10].upper())
                        row = (*row[:2], match, *row[3:])
                else:
                    category = "other"
            billing = router_pricing.project(row[6], row[12], amounts.get(row[1]))
            rows.append((*row, billing, debug, category))
        if before is not None:
            return {"fields": FIELDS, "rows": rows, "next": f"{name}:{before}"}
    return {"fields": FIELDS, "rows": rows, "next": None}


def snapshot(sources, cursor="", replays=None):
    """Compress one bounded response without holding all rows or raw JSON in memory."""
    def encode(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()

    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=3, mtime=0) as stream:
        stream.write(b'{"fields":' + encode(FIELDS) + b',"rows":[')
        has_rows = False
        for _ in range(SNAPSHOT_PAGES):
            page = batch(sources, cursor, replays)
            if page["rows"]:
                if has_rows:
                    stream.write(b",")
                # Omit each batch's outer brackets to form a single JSON array.
                stream.write(memoryview(encode(page["rows"]))[1:-1])
                has_rows = True
            cursor = page["next"]
            del page
            if not cursor:
                break
        stream.write(b'],"next":' + encode(cursor) + b'}')
    return out.getvalue()


class SnapshotCache:
    """One bounded, owner-only set of gzip pages per application."""

    BUDGET = 1024 * 1024

    def __init__(self, sources):
        self.sources = sources
        self.lock = threading.Lock()
        self.version = None
        self.tag = None
        self.pages = {}
        self.size = 0

    def _version(self):
        versions = []
        for db, lock in self.sources.values():
            with lock:
                if db.in_transaction:
                    return None
                versions.append(revision(db))
        return tuple(versions), router_pricing.revision()

    def read(self, cursor, validator=None, replays=None):
        # The first page validates the whole report, including subsequent cursors.
        # Never publish a cache entry if a commit or repricing crossed the read.
        with self.lock:
            version = self._version()
            if version is not None:
                version = (version, replays)
            if version is None or version != self.version:
                self.pages.clear()
                self.size = 0
                self.version = version
                self.tag = None
            if not cursor and self.tag and self.tag == validator:
                return None, self.tag
            if cursor in self.pages:
                return self.pages[cursor], None if cursor else self.tag

            body = snapshot(self.sources, cursor, replays)
            if version is None or version[0] != self._version():
                return body, None
            if not cursor and not self.tag:
                self.tag = f'W/"{secrets.token_hex(16)}"'
            if self.size + len(body) <= self.BUDGET:
                self.pages[cursor] = body
                self.size += len(body)
            return body, None if cursor else self.tag


def _tokens(data, *keys):
    for key in keys:
        n = data.get(key) if isinstance(data, dict) else None
        if type(n) is int and 0 <= n < 2**53:
            return n
    return None


def initialize_usage_extra(db):
    db.execute("""CREATE TABLE IF NOT EXISTS usage_extra (
            seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, model TEXT NOT NULL, created INTEGER NOT NULL,
            seconds REAL NOT NULL, failed INTEGER NOT NULL, input INTEGER, output INTEGER, cached INTEGER,
            reasoning INTEGER, total INTEGER)""")


def token_counts(usage):
    """Read independent counters without trusting optional provider detail objects."""
    usage = usage if isinstance(usage, dict) else {}
    cached = _tokens(usage.get("prompt_tokens_details"), "cached_tokens")
    if cached is None:
        cached = _tokens(usage, "prompt_cache_hit_tokens", "cached_tokens")
    reasoning = _tokens(usage.get("completion_tokens_details"), "reasoning_tokens")
    if reasoning is None:
        reasoning = _tokens(usage, "reasoning_tokens")
    return {
        "input": _tokens(usage, "prompt_tokens", "input_tokens"),
        "output": _tokens(usage, "completion_tokens", "output_tokens"),
        "cached": cached,
        "reasoning": reasoning,
    }


room_match = ContextVar("audit_room_match", default=None)


@contextmanager
def room_scope(tag):
    """Bind a single game, never the reusable room code or a player's identity."""
    token = room_match.set(hashlib.sha256(tag.encode()).hexdigest() if tag else None)
    try:
        yield
    finally:
        room_match.reset(token)


def initialize_room(db):
    db.execute("""CREATE TABLE IF NOT EXISTS usage_room (
        seq INTEGER PRIMARY KEY, match_key TEXT NOT NULL)""")


def record_extra(db, lock, kind, model, usage, seconds, failed, *, billing=None, match_key=None):
    """Store metering only for operations without a match ledger."""
    with lock, db:
        initialize_usage_extra(db)
        seq = insert_extra(db, kind, model, usage, seconds, failed, int(time.time()), billing=billing)
        if match_key:
            initialize_room(db)
            db.execute("INSERT INTO usage_room VALUES (?,?)", (seq, match_key))


def insert_extra(db, kind, model, usage, seconds, failed, created, *, billing=None):
    """Insert counters and cost in the caller's transaction."""
    model = route_key(model)
    counts = token_counts(usage)
    cursor = db.execute(
        """INSERT INTO usage_extra(kind,model,created,seconds,failed,input,output,cached,reasoning,total)
                  VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (
            kind,
            model,
            created,
            seconds,
            int(failed),
            counts["input"],
            counts["output"],
            counts["cached"],
            counts["reasoning"],
            _tokens(usage, "total_tokens"),
        ),
    )
    fields = {"billing": billing} if billing else router_pricing.metering(usage)
    router_pricing.save(db, cursor.lastrowid, model, fields, extra=True)
    return cursor.lastrowid


def initialize_debug(db):
    db.execute("""CREATE TABLE IF NOT EXISTS usage_debug (
        seq INTEGER PRIMARY KEY, event TEXT UNIQUE NOT NULL, phase TEXT NOT NULL, turn INTEGER)""")


def metered(chat, db, lock, kind):
    def call(platform, token, model, *args, **kwargs):
        start = time.monotonic()
        failed, usage = True, None
        try:
            response, usage = chat(platform, token, model, *args, **kwargs)
            failed = False
            return response, usage
        except Exception as exc:
            usage = getattr(exc, "usage", None)
            raise
        finally:
            try:
                record_extra(
                    db,
                    lock,
                    kind,
                    f"{platform}|{model}",
                    usage,
                    time.monotonic() - start,
                    failed,
                )
            except sqlite3.Error:
                # Don't turn a successful paid call into a retry on storage failure.
                logger.error("AI Arena could not save an auxiliary usage record")

    return call
