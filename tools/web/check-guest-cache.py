"""Run on the HTTPS entry host. Only reads public pages over loopback."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
from http.client import HTTPSConnection
import socket
import ssl
from statistics import median
from threading import Barrier
import time


HOST = "arena.flyingrtx.com"
TLS = ssl.create_default_context()


class Edge(HTTPSConnection):
    def connect(self):
        sock = socket.create_connection(("127.0.0.1", 443), timeout=8)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.sock = TLS.wrap_socket(sock, server_hostname=HOST)


def read(path, encoding="gzip", extra=None, barrier=None):
    client = Edge(HOST, context=TLS)
    try:
        client.connect()
        if barrier:
            barrier.wait(timeout=10)
        start = time.perf_counter()
        client.request("GET", path, headers={"Accept-Encoding": encoding, **(extra or {})})
        response = client.getresponse()
        wait = 1000 * (time.perf_counter() - start)
        data = response.read()
        status = response.getheader("X-Arena-Cache")
        assert response.status == 200 and not response.getheader("Set-Cookie"), path
        if extra is not None:
            assert status == "BYPASS", (path, extra.keys(), status)
        else:
            assert response.getheader("Cache-Control") == "no-cache"
            allowed = {"MISS", "EXPIRED", "UPDATING", "HIT"}
            if path.endswith("/rooms") or "/games/" in path:
                allowed.add("STALE")
            assert status in allowed, (path, status)
            expected = "gzip" if "gzip" in encoding.split(", ") else "identity"
            assert response.getheader("Content-Encoding", "identity") == expected, encoding
            if expected == "gzip":
                data = gzip.decompress(data)
            assert b"<html" in data.lower()
        return status, wait
    finally:
        client.close()


def check(path):
    for group in [("gzip", "gzip, deflate, br", "gzip, deflate, br, zstd"),
                  ("identity", "br", "gzip;q=0, br")]:
        states = [read(path, encoding)[0] for encoding in group]
        # One group can straddle a cache generation boundary.
        assert "HIT" in states, (path, states)
    for headers in ({"Cookie": "__Host-arena=expired"}, {"Cache-Control": "no-cache"},
                    {"Sec-Fetch-Site": "cross-site"}, {"Authorization": "0"}):
        read(path, extra=headers)

    time.sleep(6.2)
    barrier = Barrier(8)
    with ThreadPoolExecutor(max_workers=8) as pool:
        samples = list(pool.map(lambda _: read(path, barrier=barrier), range(8)))
    counts = Counter(status for status, _ in samples)
    print(path, dict(counts), f"median {median(t for _, t in samples):.1f} ms")
    assert counts["MISS"] + counts["EXPIRED"] <= 1, "Check cache lock timeouts and origin latency"


def check_shell(path):
    samples = [read(path)]
    for _ in range(12):
        if samples[-1][0] in ("STALE", "UPDATING"):
            time.sleep(0.25)
        samples.append(read(path))
        if samples[-1][0] == "HIT":
            break
    assert any(status == "HIT" for status, _ in samples), (path, samples)
    for headers in ({"Cookie": "__Host-arena_room_test=1"}, {"Authorization": "0"},
                    {"Sec-Fetch-Site": "cross-site"}, {"Save-Data": "on"},
                    {"Cache-Control": "no-cache"}, {"X-Arena-Fragment": "results"}):
        read(path, extra=headers)
    read(path + "?test=1", extra={})
    print(path, [status for status, _ in samples], "bypass checks passed")


if __name__ == "__main__":
    for route in ("/", "/history"):
        check(route)
    for route in ("/rooms", "/en/rooms", "/zh-hant/rooms", "/games/mafia"):
        check_shell(route)
