"""Durable work list for historical StarOrbit call records, never for inference."""

import logging
import sqlite3
from contextlib import closing

log = logging.getLogger(__name__)


def install(db):
    """Called inside the schema transaction. Seed once, using only the game/turn keys."""
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pending_traces'").fetchone():
        return
    db.execute("""CREATE TABLE pending_traces(
        id INTEGER, turn INTEGER, PRIMARY KEY(id, turn)) WITHOUT ROWID""")
    db.execute("""INSERT INTO pending_traces
        SELECT id, turn FROM frames f WHERE turn>0
        AND NOT EXISTS (SELECT 1 FROM calls WHERE match_id=f.id AND turn=f.turn)
        ORDER BY id, turn""")
    # Retain the ability to repair imports or calls removed by maintenance,
    # including old turns below the most recently checked one.
    for action, name in (("INSERT", "added"), ("UPDATE OF trace", "changed")):
        db.execute(f"""CREATE TRIGGER trace_{name} AFTER {action} ON frames
            WHEN NEW.turn>0 BEGIN
              INSERT OR IGNORE INTO pending_traces VALUES(NEW.id, NEW.turn);
            END""")
    db.execute("""CREATE TRIGGER trace_deleted AFTER DELETE ON frames BEGIN
        DELETE FROM pending_traces WHERE id=OLD.id AND turn=OLD.turn;
        END""")
    db.execute("""CREATE TRIGGER trace_calls_deleted AFTER DELETE ON calls
        WHEN OLD.turn>0 AND NOT EXISTS (
            SELECT 1 FROM calls WHERE match_id=OLD.match_id AND turn=OLD.turn)
        AND EXISTS (SELECT 1 FROM frames WHERE id=OLD.match_id AND turn=OLD.turn)
        BEGIN
          INSERT OR IGNORE INTO pending_traces VALUES(OLD.match_id, OLD.turn);
        END""")


def drain(db, restore, stop=None):
    """Read a small WAL snapshot before taking the writer lock. Commit progress
    with the restored records, including empty turns. If another writer changes
    the snapshot, SQLite rejects the upgrade and we recheck the new contents.
    """
    while stop is None or not stop.is_set():
        try:
            with db:
                db.execute("BEGIN")
                pending = db.execute("SELECT id,turn FROM pending_traces ORDER BY id,turn LIMIT 12").fetchall()
                if not pending:
                    return
                entries = []
                for mid, turn in pending:
                    if stop is not None and stop.is_set():
                        return
                    row = db.execute("""SELECT trace FROM frames WHERE id=? AND turn=?
                        AND NOT EXISTS (SELECT 1 FROM calls WHERE match_id=? AND turn=?)""",
                                     (mid, turn, mid, turn)).fetchone()
                    if row:
                        entries.append((mid, turn, row[0]))
                db.executemany("DELETE FROM pending_traces WHERE id=? AND turn=?", pending)
                for mid, turn, trace in entries:
                    restore(mid, turn, trace, db)
        except sqlite3.OperationalError as exc:
            if stop is None or (getattr(exc, "sqlite_errorcode", 0) & 255) != sqlite3.SQLITE_BUSY:
                raise
            stop.wait(.1)


def run(path, restore, stop):
    # Never hold the simulation's lock while pulling overflow pages from disk.
    try:
        with closing(sqlite3.connect(path, timeout=1)) as db:
            drain(db, restore, stop)
    except Exception as exc:
        # Leave uncommitted work queued for the next start. Never log trace data.
        log.error("StarOrbit history recovery deferred (%s)", type(exc).__name__)
