"""Per-process cache of serialized, role-independent, finished replay data."""

import hashlib
import threading
from collections import OrderedDict


def revision(db):
    # total_changes covers this connection, data_version covers other writers.
    return db.total_changes, db.execute("PRAGMA data_version").fetchone()[0]


class ReplayCache:
    def __init__(self, budget=16 * 1024 * 1024, capacity=384):
        self.budget, self.capacity = budget, capacity
        self.entries = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def read(self, db, mid, part, build):
        """Caller holds this game's reentrant DB lock. Never pass seat views here."""
        if mid <= 0 or db.in_transaction:
            return build(), None
        key = db, revision(db), mid, part
        with self.lock:
            if key in self.entries:
                self.entries.move_to_end(key)
                return self.entries[key]
        row = db.execute("SELECT result FROM matches WHERE id=?", (mid,)).fetchone()
        if not row or row[0] in (None, "", "null"):
            return build(), None
        # Build under the game lock only, so unrelated games can serve concurrently.
        body = build()
        tag = 'W/"' + hashlib.sha256(body).hexdigest()[:32] + '"'
        if len(body) <= self.budget:
            with self.lock:
                self.entries[key] = body, tag
                self.size += len(body)
                while len(self.entries) > self.capacity or self.size > self.budget:
                    self.size -= len(self.entries.popitem(last=False)[1][0])
        return body, tag
