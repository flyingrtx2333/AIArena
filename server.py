"""Private spectator server. The simulation runs independently of browser tabs."""

import json
import mimetypes
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import archive
import connections
import network
from brain import open_round, turn
from founding import roster
from provider import MODELS, ROOT, Inference
from world import IDS

PORT = int(os.environ.get("ORBIT_PORT", "8770"))
HOST = f"127.0.0.1:{PORT}"
PUBLIC = ROOT / "public"
lock = threading.Condition()
ai = Inference()
status = {"running": False, "busy": False, "phase": "", "error": "", "speed": 1}
default = {"models": {c: "local" for c in IDS}, "limit": 72}


def info(mid):
    m = next((m for m in archive.listing() if m["id"] == mid), None)
    if not m:
        raise ValueError("找不到对局")
    return m


def control(body):
    action = body["action"]
    mid = archive.active_id()
    if body.get("id") != mid:
        raise ValueError("另一窗口已切换对局，请刷新")
    if action == "pause":
        status["running"] = False
    elif action == "speed":
        if body["speed"] not in [0.5, 1, 2, 4]:
            raise ValueError("无效速度")
        status["speed"] = body["speed"]
    elif action in ["new", "resume", "play", "step"]:
        if status["busy"] and action in ["play", "step"]:
            raise ValueError("请等待当日结算")
        if action == "new":
            data = body["config"]
            conf = {
                "models": data["models"],
                "width": data.get("width", 6),
                "parallel": data.get("parallel", 8),
                "limit": data["limit"],
            }
            if set(conf["models"]) != set(roster(len(conf["models"]))) or any(
                v not in MODELS for v in conf["models"].values()
            ):
                raise ValueError("模型配置不可用")
            if type(conf["parallel"]) is not int or not 1 <= conf["parallel"] <= 8:
                raise ValueError("云端并发上限须为 1 至 8")
            if conf["limit"] not in [48, 64, 72, 96, 128, 192, 256]:
                raise ValueError("不支持的预算")
            if not 0 < int(body["seed"]) < 2**31:
                raise ValueError("种子范围为 1 至 2147483647")
            conf["versions"] = {k: MODELS[v] for k, v in conf["models"].items()}
            mid = archive.create(int(body["seed"]), conf)
        if action == "resume":
            mid = int(body["target"])
            if mid == archive.active_id() and status["busy"]:
                raise ValueError("本局正在结算")
        match = info(mid)
        if match["result"]:
            raise ValueError("对局已结束")
        for c, key in match["config"]["models"].items():
            if (
                key not in MODELS
                or match["config"].get("versions", {}).get(c, MODELS[key])
                != MODELS[key]
            ):
                raise ValueError(
                    "模型不可用，请在模型设置中添加提供商并新建对局，或安装本地模型"
                )
        archive.select(mid)
        status.update(running=True, single=action == "step", error="")
    else:
        raise ValueError("未知操作")
    lock.notify_all()


def report(stage):
    with lock:
        status["phase"] = stage


def loop():
    while True:
        with lock:
            if not status["running"]:
                if not lock.wait(timeout=60) and not status["running"]:
                    ai.stop()
                continue
            mid = archive.active_id()
            match = info(mid)
            s = archive.frame(mid, match["latest"])["state"]
            saved_talk = archive.pending_talk(mid, s, match["config"])
            status.update(busy=True, phase="准备情报")
        try:
            begin = time.monotonic()

            def log_call(c, model, response, error, mid=mid, s=s):
                with lock, archive.db:
                    phase = {"战略决策": "action", "纠正格式": "retry"}.get(
                        status["phase"], "talk"
                    )
                    archive.record(
                        mid,
                        s["turn"] + 1,
                        c,
                        phase,
                        model,
                        response,
                        error,
                        int(time.time()),
                    )

            ai.parallel = match["config"].get("parallel", 8)
            ai.log = log_call
            state, trace = turn(s, match["config"], ai, report, saved_talk)
            elapsed = time.monotonic() - begin
            with lock:
                archive.save(mid, state, trace, elapsed)
                if mid == archive.active_id() and (
                    state["result"] or status.get("single")
                ):
                    status["running"] = False
                status.update(busy=False, phase="")
                print(
                    mid, state["turn"], round(elapsed, 1), state["result"], flush=True
                )
                if status["running"]:
                    lock.wait(timeout=max(0.1, 4 / status["speed"] - elapsed))
        except Exception as exc:  # noqa: BLE001 - keep the local supervisor available after a failed provider call
            with lock:
                if mid != archive.active_id():
                    status.update(busy=False, phase="")
                    ai.stop()
                    continue
                status.update(
                    running=False,
                    busy=False,
                    phase="",
                    error="推理暂停 · "
                    + (str(exc) if type(exc) is ValueError else type(exc).__name__),
                )
            print("Inference error", type(exc).__name__, flush=True)
            ai.stop()


class HTTP(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, item, code=200, mime="application/json; charset=utf-8"):
        data = item if isinstance(item, bytes) else archive.store(item).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        )
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def role(self):
        host = self.headers.get("Host", "").lower()
        if host not in (HOST, f"macmini:{PORT}", f"macmini.local:{PORT}"):
            return "deny"
        return network.access(self.server.server_address[0], self.client_address[0])

    def do_GET(self):
        role = self.role()
        if role == "deny":
            return self.send({}, 403)
        url = urlsplit(self.path)
        name = url.path[1:] or "index.html"
        if name == "api/status":
            with lock:
                data = dict(
                    status,
                    id=archive.active_id(),
                    matches=archive.listing(),
                    models=MODELS.copy(),
                    profiles=connections.public() if role == "owner" else {},
                    spectator=role != "owner",
                )
                current = next(m for m in data["matches"] if m["id"] == data["id"])
                if not current["latest"] and current["usage"]["count"]:
                    initial = archive.frame(current["id"], 0)["state"]
                    saved = archive.pending_talk(
                        current["id"], initial, current["config"]
                    )
                    if saved:
                        preview = open_round(initial, saved)[0]
                        data["opening"] = {
                            c: {
                                k: n[k]
                                for k in (
                                    "name",
                                    "nick",
                                    "logo",
                                    "paint",
                                    "color",
                                    "plan",
                                    "defaults",
                                )
                                if k in n
                            }
                            for c, n in preview["nations"].items()
                        }
            return self.send(data)
        if name == "api/frame":
            try:
                params = parse_qs(url.query)
                with lock:
                    data = archive.frame(int(params["id"][0]), int(params["turn"][0]))
                return self.send(data)
            except (ValueError, KeyError):
                return self.send({}, 404)
        if name == "api/calls":
            try:
                with lock:
                    rows = archive.calls(int(parse_qs(url.query)["id"][0]))
                return self.send({"rows": rows})
            except (KeyError, ValueError):
                return self.send({}, 400)
        root = PUBLIC
        path = (root / name).resolve()
        if path.parent != root or not path.is_file():
            return self.send({}, 404)
        self.send(
            path.read_bytes(),
            mime=mimetypes.guess_type(name)[0] or "application/octet-stream",
        )

    def do_POST(self):
        if (
            self.path not in ["/api/control", "/api/providers"]
            or self.role() != "owner"
            or self.headers.get("Origin")
            != "http://" + self.headers.get("Host", "").lower()
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send({}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 8192:
                raise ValueError("无效参数")
            body = json.loads(self.rfile.read(size))
            if self.path == "/api/providers":
                p = body["platform"]
                action = body["action"]
                key = body.get("key", "")
                if action == "catalog":
                    return self.send({"items": connections.catalog(p, key)})
                if action == "test":
                    _, _usage = connections.chat(
                        p,
                        connections.token_for(p, key),
                        body["model"],
                        "仅回答 OK",
                        None,
                        body.get("options", {}).get(body["model"]),
                    )
                    return self.send({"ok": True})
                if action not in ("save", "remove"):
                    raise ValueError("无效操作")
                with lock:
                    if status["busy"] or status["running"]:
                        raise ValueError("请先暂停并等待当日结算")
                    old = connections.labels()
                    connections.save(
                        p,
                        key,
                        body.get("models"),
                        action == "remove",
                        body.get("options"),
                    )
                    for k in old:
                        MODELS.pop(k, None)
                    MODELS.update(connections.labels())
                    result = {"models": MODELS.copy(), "profiles": connections.public()}
                return self.send(result)
            with lock:
                control(body)
            self.send({"ok": True})
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as e:
            self.send(
                {
                    "error": str(e)
                    if type(e) in (ValueError, connections.EmptyReply)
                    else "参数无效或无法保存配置"
                },
                400,
            )


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), HTTP)
    if PORT == 8770 and os.getenv("ORBIT_SHARE") == "1":
        for ip in network.addresses():
            try:
                extra = ThreadingHTTPServer((ip, PORT), HTTP)
                threading.Thread(target=extra.serve_forever, daemon=True).start()
                print("Listening on", ip, flush=True)
            except OSError as exc:
                print("Interface unavailable", ip, exc, flush=True)
    if not archive.active_id():
        archive.select(archive.create(7291, default))
    current = info(archive.active_id())
    last = archive.db.execute(
        "SELECT seat,failed FROM calls WHERE match_id=? AND turn=? AND failed!='' ORDER BY seq DESC LIMIT 1",
        (current["id"], current["latest"] + 1),
    ).fetchone()
    if last:
        status["error"] = f"上次推理中断 · {last[0]} · {last[1]}"
    threading.Thread(target=loop, daemon=True).start()
    print("http://" + HOST, flush=True)
    try:
        server.serve_forever()
    finally:
        ai.stop()
