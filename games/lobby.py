"""Public match headers and standings, independent of the simulation writers."""

import sqlite3
import threading
import time
from pathlib import Path

from games import gallery, pages


class PublicArchive:
    """One read-only WAL connection per game, shared by both HTTP listeners."""

    # Combine a burst of requests. A slow refresh must not queue all readers.
    CHECK_INTERVAL = 0.15
    MAX_BUSY_AGE = 15

    def __init__(self, game, writer, guard):
        # Capture the path during startup, before any simulation threads start.
        path = writer.execute("PRAGMA database_list").fetchone()[2]
        if path:
            self.db = sqlite3.connect(Path(path).as_uri() + "?mode=ro", uri=True,
                                      timeout=0.1, check_same_thread=False)
            self.db.execute("PRAGMA cache_size=-256")
            self.lock = threading.Lock()
        else:
            # An isolated :memory: test database cannot be reopened by path.
            self.db, self.lock = writer, guard
        self.game = game
        self.stats = gallery.LobbyStats()
        self.entries = {}

    def _read(self, key, load):
        now = time.monotonic()
        last = self.entries.get(key)
        if last and now - last[0] < self.CHECK_INTERVAL:
            return last[2], 0.0
        if not self.lock.acquire(blocking=False):
            if last and now - last[0] < self.MAX_BUSY_AGE:
                return last[2], 0.0
            self.lock.acquire()
        try:
            wait = time.monotonic() - now
            last = self.entries.get(key)
            if last and time.monotonic() - last[0] < self.CHECK_INTERVAL:
                return last[2], wait
            if self.db.in_transaction:
                return load(), wait
            version = self.db.total_changes, self.db.execute("PRAGMA data_version").fetchone()[0]
            value = last[2] if last and last[1] == version else load()
            self.entries[key] = time.monotonic(), version, value
            return value, wait
        except sqlite3.OperationalError as exc:
            if (exc.sqlite_errorcode in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)
                    and last and time.monotonic() - last[0] < self.MAX_BUSY_AGE):
                return last[2], wait
            raise
        finally:
            self.lock.release()

    def _summary(self):
        matches, totals = self.stats.read(self.game, self.db)
        active = ("SELECT id FROM current" if self.game == "starorbit" else
                  "SELECT value FROM meta WHERE key='active'")
        row = self.db.execute(active).fetchone()
        mid = int(row[0]) if row else None
        latest = next((m["latest"] for m in matches if m["id"] == mid), 0)
        return matches, totals, latest

    def summary(self):
        return self._read("summary", self._summary)

    def matches(self, *, mid=None, limit=12):
        if mid is not None:
            # A direct replay link must see deletions and unpublishing immediately.
            with self.lock:
                return pages.public_matches(self.game, self.db, mid=mid)
        rows, _ = self._read(limit, lambda: pages.public_matches(self.game, self.db, limit=limit))
        return rows
