"""Bounded, anonymous live updates for the public spectator screens."""

import json
import threading
import time
import zlib
from functools import cached_property


def _encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


class _Snapshot:
    """A complete status, split after the newest match for live updates."""

    def __init__(self, data, tail):
        self.active = bool(data["running"] or data["busy"])
        self.tail = tail
        if tail:
            # Keep matches last so the frozen prefix is also a standalone update.
            data = data.copy()
            matches = data.pop("matches")
            data["matches"] = matches[:1]
        self.update = _encode(data)

    @cached_property
    def body(self):
        if not self.tail:
            return self.update
        # Replace the final ]} with the rest of the array and close the object.
        return b"".join((self.update[:-2], b",", memoryview(self.tail)[1:], b"}"))


class Feed:
    """Readers share the newest snapshot. No idle workers or per-viewer queues."""

    def __init__(self, read, interval, *, immutable_matches=False):
        self.read = read
        self.interval = interval
        self.immutable_matches = immutable_matches
        self.lock = threading.Lock()
        self.until = 0
        self.latest = None
        self.rows = None
        self.idle_fields = None

    def _same_rows(self, rows):
        # Public MatchListing borrows immutable rows until the next DB revision.
        # Check order even when guest_status built a new sorted list.
        return self.rows is not None and len(rows) == len(self.rows) and all(
            a is b for a, b in zip(rows, self.rows)
        )

    def _snapshot(self, data):
        previous = self.latest
        rows = data.get("matches", ())
        if not (data["running"] or data["busy"]):
            # Idle reads still check the DB and live fields every time. Reuse
            # only the encoding, and keep no second copy of the archive bytes.
            if not self.immutable_matches:
                return _Snapshot(data, None)
            fields = _encode({k: v for k, v in data.items() if k != "matches"})
            if fields == self.idle_fields and self._same_rows(rows):
                return previous
            current = _Snapshot(data, None)
            self.rows, self.idle_fields = rows, fields
            return current

        rows = rows[1:]
        if self.idle_fields is None and self._same_rows(rows):
            tail = previous.tail
        else:
            tail = _encode(rows) if rows else None
            if previous and tail == previous.tail:
                tail = previous.tail
        current = _Snapshot(data, tail)
        self.idle_fields = None
        self.rows = rows if self.immutable_matches else None
        if previous and tail is previous.tail and current.update == previous.update:
            return previous
        return current

    def sample(self, *, active=None):
        # Requests queued behind the same status read may share its result.
        # An idle result expires as soon as that read finishes.
        arrived = time.monotonic()
        with self.lock:
            if arrived >= self.until or (active is not None and active != self.latest.active):
                self.latest = self._snapshot(self.read())
                self.until = time.monotonic() + (self.interval if self.latest.active else 0)
            return self.latest, self.until

    def current(self, *, active=None):
        snapshot, due = self.sample(active=active)
        return snapshot.body, snapshot.active, due


# Each open connection occupies one HTTP handler. Overflow uses the normal
# status endpoint, as do proxies which cannot stream the first event promptly.
_slots = threading.BoundedSemaphore(48)


def stream(req, feed, *, delta=False):
    if not _slots.acquire(blocking=False):
        return req.send({}, 503)
    try:
        req.connection.settimeout(5)
        req.send_response(200)
        req.send_header("Content-Type", "text/event-stream; charset=utf-8")
        req.send_header("Cache-Control", "private, no-store, no-transform")
        req.send_header("X-Accel-Buffering", "no")
        req.send_header("X-Content-Type-Options", "nosniff")
        req.send_header("Vary", "Accept-Encoding")
        req.send_header("Connection", "close")
        req.close_connection = True
        encoder = None
        if "gzip" in (v.strip() for v in req.headers.get("Accept-Encoding", "").lower().split(",")):
            req.send_header("Content-Encoding", "gzip")
            encoder = zlib.compressobj(1, wbits=31)
        req.end_headers()
        previous = None
        heartbeat = 0
        while True:
            snapshot, due = feed.sample()
            active = snapshot.active
            now = time.monotonic()
            if not active:
                packet = b"event: done\ndata: " + snapshot.body + b"\n\n"
            elif snapshot is previous:
                packet = b"event: ping\ndata: 1\n\n" if now >= heartbeat else None
            elif delta and previous and snapshot.tail and snapshot.tail is previous.tail:
                # Each update replaces the whole prefix, even if a slow client
                # skipped intermediate samples. A changed tail requires a full sync.
                packet = b"event: update\ndata: " + snapshot.update + b"\n\n"
            else:
                packet = b"data: " + snapshot.body + b"\n\n"
            if packet:
                if encoder:
                    packet = encoder.compress(packet) + encoder.flush(zlib.Z_SYNC_FLUSH if active else zlib.Z_FINISH)
                req.wfile.write(packet)
                heartbeat = now + 2
                previous = snapshot
            if not active:
                return
            time.sleep(max(0, due - time.monotonic()))
    except (ConnectionError, TimeoutError):
        pass
    finally:
        _slots.release()
