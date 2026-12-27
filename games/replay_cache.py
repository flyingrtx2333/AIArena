"""Per-process cache of serialized, role-independent, finished replay data."""

import hashlib
import threading
from collections import OrderedDict

PUBLIC_MATCH = """latest > 0 AND result NOT IN ('', 'null')
                   AND NOT coalesce(json_extract(config, '$.demo'), 0)"""
MAX_BATCH_BYTES = 512 * 1024


def _etag(body):
    return 'W/"' + hashlib.sha256(body).hexdigest()[:32] + '"'


def revision(db):
    # total_changes covers this connection, data_version covers other writers.
    return db.total_changes, db.execute("PRAGMA data_version").fetchone()[0]


class ReplayCache:
    def __init__(self, budget=16 * 1024 * 1024, capacity=384):
        self.budget, self.capacity = budget, capacity
        self.entries = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def _lookup(self, key):
        with self.lock:
            if key in self.entries:
                self.entries.move_to_end(key)
                return self.entries[key]

    def _store(self, key, body):
        tag = _etag(body)
        if len(body) <= self.budget:
            with self.lock:
                self.entries[key] = body, tag
                self.size += len(body)
                while len(self.entries) > self.capacity or self.size > self.budget:
                    self.size -= len(self.entries.popitem(last=False)[1][0])
        return body, tag

    def read(self, db, mid, part, build):
        """Caller holds this game's reentrant DB lock. Never pass seat views here."""
        if mid <= 0 or db.in_transaction:
            return build(), None
        key = db, revision(db), mid, part
        if cached := self._lookup(key):
            return cached
        row = db.execute("SELECT result FROM matches WHERE id=?", (mid,)).fetchone()
        if not row or row[0] in (None, "", "null"):
            return build(), None
        # Build under the game lock only, so unrelated games can serve concurrently.
        return self._store(key, build())

    def frames(self, db, mid, start, count, rail, build):
        """Share single-frame entries across overlapping ranges, never cache ranges."""
        if mid <= 0 or start < 0 or not 2 <= count <= 8 or db.in_transaction:
            raise ValueError("Invalid replay range")
        version = revision(db)
        if not db.execute(f"SELECT 1 FROM matches WHERE id=? AND latest>=? AND {PUBLIC_MATCH}",
                          (mid, start + count - 1)).fetchone():
            raise ValueError("Unavailable replay range")
        items = []
        size = count + 1  # array delimiters and commas
        for turn in range(start, start + count):
            key = db, version, mid, (turn, False, rail)
            cached = self._lookup(key)
            body = cached[0] if cached else build(turn)
            size += len(body)
            if size > MAX_BATCH_BYTES:
                raise ValueError("Replay range too large")
            if not cached:
                self._store(key, body)
            items.append(body)
        if version != revision(db):
            raise ValueError("Replay changed during read")
        body = b"[" + b",".join(items) + b"]"
        return body, _etag(body)
