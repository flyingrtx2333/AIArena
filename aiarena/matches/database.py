"""SQLite schema shared by games with seat-based calls and replay frames."""

import sqlite3

from aiarena.matches.match_listing import index_usage
from aiarena.models.usage_audit import index_calls


_TOKEN_COLUMNS = ("input_tokens", "output_tokens", "reasoning_tokens", "cached_tokens")
_SCHEMA = """
    BEGIN;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seed INTEGER NOT NULL,
        config TEXT NOT NULL,
        latest INTEGER NOT NULL DEFAULT 0,
        winner TEXT NOT NULL DEFAULT '',
        result TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS frames (
        match_id INTEGER NOT NULL,
        turn INTEGER NOT NULL,
        state TEXT NOT NULL,
        events TEXT NOT NULL,
        PRIMARY KEY (match_id, turn)
    );
    CREATE TABLE IF NOT EXISTS calls (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id INTEGER NOT NULL,
        turn INTEGER NOT NULL,
        seat TEXT NOT NULL,
        model TEXT NOT NULL,
        thought TEXT NOT NULL DEFAULT '',
        response TEXT NOT NULL DEFAULT '',
        failed TEXT NOT NULL DEFAULT '',
        seconds REAL NOT NULL DEFAULT 0,
        created INTEGER NOT NULL
    );
"""


def open_match_database(path, *, call_columns, turn_clock=False, initialize=None):
    """Apply game-specific columns and indexes atomically, preserving legacy rows."""
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, check_same_thread=False)
    try:
        db.execute("PRAGMA journal_mode=WAL")
        # executescript commits any existing transaction first. BEGIN belongs
        # inside the script so every schema change shares one durable commit.
        with db:
            db.executescript(_SCHEMA)
            columns = {row[1] for row in db.execute("PRAGMA table_info(calls)")}
            # Early call ledgers did not record a seat. Keep their counters auditable.
            fields = {"seat": "TEXT NOT NULL DEFAULT ''"} | dict.fromkeys(_TOKEN_COLUMNS, "INTEGER") | call_columns
            for name, kind in fields.items():
                if name not in columns:
                    db.execute(f"ALTER TABLE calls ADD COLUMN {name} {kind}")
            turn = "match_id,turn,created" if turn_clock else "match_id,turn"
            db.execute(f"CREATE INDEX IF NOT EXISTS calls_match_turn ON calls({turn})")
            db.execute("CREATE INDEX IF NOT EXISTS calls_model_tokens ON calls(model,input_tokens,output_tokens)")
            index_usage(db)
            index_calls(db)
            if initialize:
                initialize(db)
    except BaseException:
        db.close()
        raise
    return db
