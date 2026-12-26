"""Play a fresh real six-country turn through HTTP and test persistence separately."""

import http.cookiejar
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
(root / "runs").mkdir(exist_ok=True)
port = 8772
url = "http://127.0.0.1:" + str(port)


client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def req(path="status", params=None):
    return json.load(
        client.open(
            urllib.request.Request(
                url + "/api/" + path,
                None if params is None else json.dumps(params).encode(),
                {"Content-Type": "application/json", "Origin": url},
            ),
            timeout=8,
        )
    )


def control(a, **k):
    return req("control", dict(id=req()["id"], action=a, **k))


def wait(n):
    for _ in range(220):
        data = req()
        assert not data["error"], data
        current = next(m for m in data["matches"] if m["id"] == data["id"])
        if current["latest"] == n and not data["busy"]:
            return
        time.sleep(0.8)
    raise TimeoutError(n)


with tempfile.TemporaryDirectory(dir=root / "runs") as d:

    password = secrets.token_urlsafe(24)

    def launch():
        proc = subprocess.Popen(
            [sys.executable, "server.py"],
            cwd=root,
            env={**os.environ, "ORBIT_PORT": str(port), "ORBIT_DB": d + "/test.sqlite", "ORBIT_OWNER_FILE": d + "/owner.key"},
        )
        for _ in range(50):
            try:
                req()
                initial = Path(d, "owner.key.initial")
                auth = {"username": "arena", "password": initial.read_text().strip() if initial.exists() else password}
                if req("login", auth)["setup"]:
                    req("account", {**auth, "new_password": password})
                return proc
            except OSError:
                time.sleep(0.15)
        raise TimeoutError()

    p = launch()
    try:
        assert req()["id"] == 1
        try:
            req("control", {"action": "issue", "id": 1, "orders": ["战 B"]})
            assert False
        except urllib.error.HTTPError as e:
            assert e.code == 400
        control(
            "new",
            config={"models": {c: "local" for c in "ABCDEF"}, "limit": 72, "width": 8},
            seed=65532,
        )
        time.sleep(1)
        control("pause")
        wait(1)
        a = req("frame?id=2&turn=1")
        assert len(a["trace"]) == 6
        assert len(a["state"]["stars"]) == 49
        assert all(not n["defaults"] for n in a["state"]["nations"].values())
        control("speed", speed=4)
        control("step")
        wait(2)
        b = req("frame?id=2&turn=2")
        print(
            json.dumps([a, b], ensure_ascii=False),
            file=(root / "runs" / "smoke.json").open("w"),
        )
        assert b["state"]["turn"] == 2
        rows = req("calls?id=2")["rows"]
        assert len(rows) >= 24
        assert (
            sum(r["input"] + r["output"] for r in rows)
            == req()["matches"][0]["usage"]["tokens"]
        )
        assert a == req("frame?id=2&turn=1")
        p.terminate()
        p.wait()
        p = launch()
        assert req()["id"] == 2 and not req()["running"]
        assert b == req("frame?id=2&turn=2")
        print("PASS HTTP real-model create, background, pause, step, replay, restart")
    finally:
        p.terminate()
        p.wait()
