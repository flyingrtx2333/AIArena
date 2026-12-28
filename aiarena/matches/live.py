"""Bounded, anonymous live updates for the public spectator screens."""

import json
import threading
import time
import zlib


class Feed:
    """Readers share the newest snapshot. No idle workers or per-viewer queues."""

    def __init__(self, read, interval):
        self.read = read
        self.interval = interval
        self.lock = threading.Lock()
        self.until = 0

    def current(self, *, active=None):
        # Requests queued behind the same status read may share its result.
        # An idle result expires as soon as that read finishes.
        arrived = time.monotonic()
        with self.lock:
            if arrived >= self.until or (active is not None and active != self.latest[1]):
                data = self.read()
                body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
                self.latest = body, bool(data["running"] or data["busy"])
                self.until = time.monotonic() + (self.interval if self.latest[1] else 0)
            return *self.latest, self.until


# Each open connection occupies one HTTP handler. Overflow uses the normal
# status endpoint, as do proxies which cannot stream the first event promptly.
_slots = threading.BoundedSemaphore(48)


def stream(req, feed):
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
            body, active, due = feed.current()
            now = time.monotonic()
            if not active:
                packet = b"event: done\ndata: " + body + b"\n\n"
            elif body != previous:
                packet = b"data: " + body + b"\n\n"
            elif now >= heartbeat:
                packet = b"event: ping\ndata: 1\n\n"
            else:
                packet = None
            if packet:
                if encoder:
                    packet = encoder.compress(packet) + encoder.flush(zlib.Z_SYNC_FLUSH if active else zlib.Z_FINISH)
                req.wfile.write(packet)
                heartbeat = now + 2
                previous = body
            if not active:
                return
            time.sleep(max(0, due - time.monotonic()))
    except (ConnectionError, TimeoutError):
        pass
    finally:
        _slots.release()
