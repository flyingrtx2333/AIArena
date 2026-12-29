"""Minimal room call counters. Only finished games contribute to model value."""

import logging
import sqlite3
import time

from aiarena.models.model_names import route_key
from aiarena.models.model_value import WEEK
from aiarena.rooms.state import _hash


_INSERT = """INSERT INTO room_attempts
    (game, match_id, model, recorded, seconds, ok, inp, outp, hits, reasoning, finished)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"""


def initialize(db, archives):
    """Backfill once, before workers start. Never copy prompts, usernames or raw errors."""
    cutoff = time.time() - WEEK
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='room_attempts'").fetchone():
        db.execute("DELETE FROM room_attempts WHERE recorded <= ?", (cutoff,))
        return
    db.execute("""CREATE TABLE room_attempts (
        game TEXT NOT NULL, match_id TEXT NOT NULL, model TEXT NOT NULL,
        recorded REAL NOT NULL, seconds REAL, ok INTEGER NOT NULL,
        inp INTEGER, outp INTEGER, hits INTEGER, reasoning INTEGER, finished INTEGER NOT NULL)""")
    db.execute("CREATE INDEX room_attempts_match ON room_attempts(match_id)")
    db.execute("CREATE INDEX room_attempts_date ON room_attempts(recorded)")
    # Existing receipts are keyed by match, including paused games. Keep those
    # pending until the same match finishes. Never infer a match from a timestamp.
    for game, archive in archives.items():
        if hasattr(archive, "legacy_attempts"):
            rows = archive.legacy_attempts(db, cutoff)
            db.executemany(_INSERT, ((game, *row) for row in rows))


def record(service, room, model, row):
    tag = room.get("matchTag")
    if not tag or room["phase"] != "playing" or "|" not in model:
        return
    now = time.time()
    key = _hash(tag)
    records = []
    for entry in (*row.get("attempts", ()), row):
        if entry.get("failed") == "展示结束，保留未读" or entry.get("forced"):
            continue
        usage = entry.get("usage") or {}
        counts = [usage.get(k, entry.get(k + "_tokens")) for k in ("input", "output", "cached", "reasoning")]
        records.append((room["game"], key, route_key(model), now, entry.get("seconds"),
                        int(not entry.get("failed")), *counts, 0))
    try:
        with service.lock, service.db:
            service.db.executemany(_INSERT, records)
    except sqlite3.Error:
        logging.getLogger(__name__).warning("Failed to save room statistics (%s)", room["game"])


def finish(db, room, now):
    if room.get("matchTag"):
        db.execute("UPDATE room_attempts SET finished=1 WHERE match_id=? AND finished=0",
                   (_hash(room["matchTag"]),))
        db.execute("DELETE FROM room_attempts WHERE recorded <= ?", (now - WEEK,))
