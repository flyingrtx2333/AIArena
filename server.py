"""Private spectator server. The simulation runs independently of browser tabs."""

import json
import mimetypes
import os
import threading
import skirmish
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import archive
import connections
import games
import network
import strategy
from brain import PHASES, open_round, turn
from founding import roster
from games.mafia import runner as mafia_runner
from games.tank import runner as tank_runner
from games.tetris import runner as tetris_runner
from provider import MODELS, ROOT, Inference
from world import IDS

PORT = int(os.environ.get("ORBIT_PORT", "8770"))
HOST = f"127.0.0.1:{PORT}"
PUBLIC = ROOT / "public"
lock = threading.Condition()
ai = Inference()
status = {"running": False, "busy": False, "phase": "", "error": "", "speed": 1}
default = {"models": {c: "local" for c in IDS}, "limit": 72}


def usage_rows(db, params, *, orbit=False):
    """Batch history pricing without loading responses, thoughts or game frames."""
    ids = list(dict.fromkeys(int(i) for i in params["id"]))
    if not 1 <= len(ids) <= 40 or any(i < 1 or i >= 2**63 for i in ids):
        raise ValueError("无效对局")
    fields = "input,output,cached,stamp" if orbit else "input_tokens,output_tokens,cached_tokens,created"
    placeholders = ",".join("?" for _ in ids)
    groups = {mid: [] for mid in ids}
    for mid, model, inp, out, cached, stamp in db.execute(
        f"SELECT match_id,model,{fields} FROM calls WHERE match_id IN ({placeholders})", ids
    ):
        groups[mid].append(dict(model=model, input=inp, output=out, cached=cached, stamp=stamp))
    return {"by_match": groups}


def info(mid):
    m = next((m for m in archive.listing() if m["id"] == mid), None)
    if not m:
        raise ValueError("找不到对局")
    return m


def style(value):
    if value not in ("quality", "custom", "eco", "fast", "balanced", "deep"):
        raise ValueError("无效推理模式")
    return value


def control(body):
    action = body["action"]
    mid = archive.active_id()
    if body.get("id") != mid:
        raise ValueError("另一窗口已切换对局，请刷新")
    if action == "pause":
        status["running"] = False
    elif action == "style":
        with archive.db:
            archive.update_config(mid, style=style(body["style"]))
    elif action == "seat_model":
        if status["busy"] or status["running"]:
            raise ValueError("请先暂停并等待在途请求完成")
        match = info(mid)
        if match["result"]:
            raise ValueError("对局已结束")
        if match["config"].get("demo"):
            raise ValueError("快速观战使用固定电脑对手")
        seat = body.get("seat")
        key = body.get("model")
        models = dict(match["config"]["models"])
        if seat not in models:
            raise ValueError("未知帝国")
        if key not in MODELS:
            raise ValueError("所选模型不可用，请先在模型设置中启用")
        models[seat] = key
        versions = dict(match["config"].get("versions") or {})
        versions[seat] = MODELS[key]
        with archive.db:
            archive.update_config(mid, models=models, versions=versions)
        status["error"] = ""
    elif action == "speed":
        if body["speed"] not in [0.5, 1, 2, 4]:
            raise ValueError("无效速度")
        status["speed"] = body["speed"]
    elif action in ["new", "resume", "play", "step"]:
        if status["busy"]:
            raise ValueError("请等待当日结算")
        if action == "new" and body["config"].get("demo") is True:
            mid = skirmish.create(int(body["seed"]))
        elif action == "new":
            data = body["config"]
            conf = {
                "models": data["models"],
                "mode": "core" if data.get("mode") == "core" else "classic",
                "style": style(data.get("style", "quality")),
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
        match = info(mid)
        if match["result"]:
            raise ValueError("对局已结束")
        for c, key in match["config"]["models"].items():
            if match["config"].get("demo"):
                break
            if (
                key not in MODELS
                or match["config"].get("versions", {}).get(c, MODELS[key])
                != MODELS[key]
            ):
                raise ValueError(
                    "模型不可用，请在模型设置中添加提供商并新建对局，或安装本地模型"
                )
        status["streams"] = {}
        archive.select(mid)
        status.update(running=True, single=action == "step", error="")
    else:
        raise ValueError("未知操作")
    lock.notify_all()


def report(stage):
    with lock:
        status["phase"] = stage
        ai.phase = PHASES.get(stage, "talk")


def configure_inference(mid, match, s):
    active = {}

    def publish(c, thought):
        now = int(time.time() * 1000)
        with lock:
            row = active.setdefault(
                c,
                {
                    "seat": c,
                    "phase": ai.phase,
                    "turn": s["turn"] + 1,
                    "timing": [],
                },
            )
            row["thought"] = thought
            ticks = row["timing"]
            if not ticks or now - ticks[-1][0] >= 200:
                ticks.append([now, len(thought)])
            if mid == archive.active_id():
                status.setdefault("streams", {})[c] = {
                    k: v for k, v in row.items() if k != "timing"
                }

    def ensure_active():
        if not status["running"] or archive.active_id() != mid:
            raise ValueError("已停止派发新请求，继续时复用已完成的云端决策")

    def preflight(costs):
        with lock:
            ensure_active()

    def reserve(c, cost):
        with lock:
            ensure_active()

    ai.preflight = preflight
    ai.reserve = reserve
    ai.publish = publish
    ai.style = match["config"].get("style", "custom")

    def log_call(c, model, response, error):
        with lock, archive.db:
            phase = ai.phase
            row = active.pop(c, None)
            if row:
                status.get("streams", {}).pop(c, None)
                response = dict(
                    response,
                    thought=response.get("thought") or row["thought"],
                    timing=row["timing"],
                )
                response["timing"].append(
                    [int(time.time() * 1000), len(response["thought"])]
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
            saved_talk = archive.pending_phase(mid, s, match["config"], "talk")
            saved = {
                p: archive.pending_phase(mid, s, match["config"], p)
                for p in ("joint", "confirm")
            }
            if all(
                n["dead"]
                or c in saved_talk
                or (
                    match["config"].get("style") == "quality"
                    and match["config"]["models"][c] != "local"
                    and n.get("standing")
                    and not strategy.wake(s, c)
                )
                for c, n in s["nations"].items()
            ):
                saved = {
                    p: archive.pending_phase(mid, s, match["config"], p)
                    for p in ("action", "retry")
                }
            status.update(busy=True, phase="准备情报")
        try:
            begin = time.monotonic()

            if match["config"].get("demo"):
                state, trace = skirmish.step(s)
            else:
                configure_inference(mid, match, s)
                state, trace = turn(s, match["config"], ai, report, saved_talk, saved)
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
                    lock.wait(timeout=max(0.1, (1.5 if match["config"].get("demo") else 4) / status["speed"] - elapsed))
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
        raw_path = url.path
        if raw_path == "/":
            name = "hub.html"
        elif raw_path in ("/games/starorbit", "/games/starorbit/"):
            name = "index.html"
        elif raw_path in ("/games/tetris", "/games/tetris/"):
            name = "games/tetris/index.html"
        elif raw_path in ("/games/tank", "/games/tank/"):
            name = "games/tank/index.html"
        elif raw_path in ("/games/mafia", "/games/mafia/"):
            name = "games/mafia/index.html"
        else:
            name = raw_path[1:] or "hub.html"
        if name == "api/hub/summary":
            with lock:
                so_matches = archive.listing()
                so_tokens = archive.token_totals()
                so_live = {
                    "running": status["running"],
                    "busy": status["busy"],
                    "matches": len(so_matches),
                    "latest": next((m["latest"] for m in so_matches if m["id"] == archive.active_id()), 0),
                }
            te_status = tetris_runner.manager.status_payload(include_models=False)
            tk_status = tank_runner.manager.status_payload(include_models=False)
            mf_status = mafia_runner.manager.status_payload(include_models=False)
            board = games.global_leaderboard(
                so_matches,
                te_status["matches"],
                tk_status["matches"],
                MODELS,
                mafia_matches=mf_status["matches"],
                tokens_by_game={
                    "starorbit": so_tokens,
                    "tetris": games.sqlite_token_totals(tetris_runner._db_path()),
                    "tank": games.sqlite_token_totals(tank_runner._db_path()),
                    "mafia": games.sqlite_token_totals(mafia_runner._db_path()),
                },
            )
            return self.send(
                {
                    "catalog": games.CATALOG,
                    "models": MODELS.copy(),
                    "profiles": connections.public() if role == "owner" else {},
                    "spectator": role != "owner",
                    "live": {
                        "starorbit": so_live,
                        "tetris": {
                            "running": te_status["running"],
                            "busy": te_status["busy"],
                            "matches": len(te_status["matches"]),
                            "latest": next(
                                (m["latest"] for m in te_status["matches"] if m["id"] == te_status["id"]),
                                0,
                            ),
                        },
                        "tank": {
                            "running": tk_status["running"],
                            "busy": tk_status["busy"],
                            "matches": len(tk_status["matches"]),
                            "latest": next(
                                (m["latest"] for m in tk_status["matches"] if m["id"] == tk_status["id"]),
                                0,
                            ),
                        },
                        "mafia": {
                            "running": mf_status["running"],
                            "busy": mf_status["busy"],
                            "matches": len(mf_status["matches"]),
                            "latest": next(
                                (m["latest"] for m in mf_status["matches"] if m["id"] == mf_status["id"]),
                                0,
                            ),
                        },
                    },
                    "leaderboard": board,
                }
            )
        if name in (
            "api/games/tetris/status",
            "api/games/tank/status",
            "api/games/mafia/status",
        ):
            mgr = (
                tetris_runner.manager
                if "tetris" in name
                else tank_runner.manager
                if "tank" in name
                else mafia_runner.manager
            )
            data = mgr.status_payload(include_models=True)
            data["profiles"] = connections.public() if role == "owner" else {}
            data["spectator"] = role != "owner"
            return self.send(data)
        if name in (
            "api/games/tetris/frame",
            "api/games/tank/frame",
            "api/games/mafia/frame",
        ):
            mgr = (
                tetris_runner.manager
                if "tetris" in name
                else tank_runner.manager
                if "tank" in name
                else mafia_runner.manager
            )
            try:
                params = parse_qs(url.query)
                return self.send(mgr.frame(int(params["id"][0]), int(params["turn"][0])))
            except (ValueError, KeyError):
                return self.send({}, 404)
        if name in (
            "api/games/tetris/calls",
            "api/games/tank/calls",
            "api/games/mafia/calls",
        ):
            mgr = (
                tetris_runner.manager
                if "tetris" in name
                else tank_runner.manager
                if "tank" in name
                else mafia_runner.manager
            )
            try:
                params = parse_qs(url.query)
                if params.get("usage") == ["1"]:
                    with mgr.lock:
                        usage = usage_rows(mgr.db, params)
                    return self.send(usage)
                rows = mgr.calls(int(params["id"][0]), int(params.get("after", ["0"])[0]))
                return self.send({"rows": rows})
            except (ValueError, KeyError):
                return self.send({}, 400)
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
                    params = parse_qs(url.query)
                    if params.get("usage") == ["1"]:
                        data = usage_rows(archive.db, params, orbit=True)
                    else:
                        data = {"rows": archive.calls(
                            int(params["id"][0]), int(params.get("after", ["0"])[0])
                        )}
                return self.send(data)
            except (KeyError, ValueError):
                return self.send({}, 400)
        root = PUBLIC.resolve()
        path = (root / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            return self.send({}, 404)
        self.send(
            path.read_bytes(),
            mime=mimetypes.guess_type(name)[0] or "application/octet-stream",
        )

    def do_POST(self):
        if (
            self.path
            not in [
                "/api/control",
                "/api/providers",
                "/api/games/tetris/control",
                "/api/games/tank/control",
                "/api/games/mafia/control",
            ]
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
            if self.path == "/api/games/tetris/control":
                tetris_runner.manager.control(body)
                return self.send({"ok": True})
            if self.path == "/api/games/tank/control":
                tank_runner.manager.control(body)
                return self.send({"ok": True})
            if self.path == "/api/games/mafia/control":
                mafia_runner.manager.control(body)
                return self.send({"ok": True})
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
                    if type(e)
                    in (ValueError, connections.EmptyReply, connections.PlatformError)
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
        "SELECT seat,failed,seconds FROM calls WHERE match_id=? AND turn=? AND failed!='' ORDER BY seq DESC LIMIT 1",
        (current["id"], current["latest"] + 1),
    ).fetchone()
    if last:
        reason = last[1]
        if reason == "ValueError":
            reason = "旧记录未保存具体错误"
        status["error"] = f"上次推理中断 · {last[0]} · {reason}"
    threading.Thread(target=loop, daemon=True).start()
    tetris_runner.manager.start()
    tank_runner.manager.start()
    mafia_runner.manager.start()
    print("http://" + HOST, flush=True)
    try:
        server.serve_forever()
    finally:
        ai.stop()
