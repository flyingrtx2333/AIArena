"""Spectator server. The simulation runs independently of browser tabs."""

import gzip
import hashlib
import json
import mimetypes
import os
import re
import threading
import time
from functools import cached_property, lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import archive
import cabinet
import connections
import counterplay
import games
import members
import network
import owner
import skirmish
import strategy
from brain import PHASES, open_round, turn
from founding import roster
from games import assets, delivery, film_admin, film_social, gallery, rooms, router_pricing, usage_audit, voice
from games import history_store, pages as arena_pages
from games import live as spectator_live
from games.lobby import GuestSummaries, PublicArchive
from games.model_value import ValueBoard
from games.replay_cache import ReplayCache
from games.match_listing import MatchListing
from games.bubble import runner as bubble_runner
from games.junqi import practice as junqi_practice
from games.junqi import runner as junqi_runner
from games.mafia import runner as mafia_runner
from games.mystery import practice as mystery_practice
from games.mystery import runner as mystery_runner
from games.sanguo import practice as sanguo_practice
from games.sanguo import runner as sanguo_runner
from games.strike import coach as strike_coach
from games.tank import runner as tank_runner
from games.tetris import runner as tetris_runner
from games.tiandao import runner as tiandao_runner
from games.tiandao.ai import exhibition as tiandao_exhibition
from games.tycoon import runner as tycoon_runner
from games.tycoon.ai import practice as tycoon_practice
from provider import MODELS, ROOT, Inference
from world import IDS, RULESET

PORT = int(os.environ.get("ORBIT_PORT", "8770"))
HOST = f"127.0.0.1:{PORT}"
PUBLIC = ROOT / "public"
bundles = None
ARENAS = {
    "tetris": tetris_runner,
    "tank": tank_runner,
    "mafia": mafia_runner,
    "mystery": mystery_runner,
    "bubble": bubble_runner,
    "tycoon": tycoon_runner,
    "junqi": junqi_runner,
    "tiandao": tiandao_runner,
    "sanguo": sanguo_runner,
}
CONTROLS = {f"/api/games/{name}/control": module.manager for name, module in ARENAS.items()}
lock = threading.Condition()
ai = Inference()
status = {"running": False, "busy": False, "phase": "", "error": "", "speed": 1}
default = {"models": {c: "local" for c in IDS}, "limit": 72}


def meter_room(game, model, record):
    usage = record.get("usage") or {}
    counts = {key + "_tokens": usage.get(key, record.get(key + "_tokens"))
              for key in ("input", "output", "cached", "reasoning")}
    usage_audit.record_extra(archive.db, lock, game, model, counts, record["seconds"], bool(record["failed"]),
                             billing=usage.get("billing", record.get("billing")))


private_rooms = rooms.Rooms(rooms.path(), meter_room)


def usage_rows(db, params, *, orbit=False, owner=False):
    """Batch history pricing without loading responses, thoughts or game frames."""
    ids = list(dict.fromkeys(int(i) for i in params["id"]))
    if not 1 <= len(ids) <= 40 or any(i < 1 or i >= 2**63 for i in ids):
        raise ValueError("无效对局")
    fields = "input,output,cached,stamp,reasoning_tokens" if orbit else "input_tokens,output_tokens,cached_tokens,created,reasoning_tokens"
    placeholders = ",".join("?" for _ in ids)
    groups = {mid: [] for mid in ids}
    router_rows = []
    for seq, mid, model, inp, out, cached, stamp, reasoning in db.execute(
        f"SELECT seq,match_id,model,{fields} FROM calls WHERE match_id IN ({placeholders})", ids
    ):
        row = {"model": model, "input": inp, "output": out, "cached": cached, "stamp": stamp}
        if orbit:
            row["reasoning"] = reasoning
        if (model or "").startswith("openrouter|"):
            row.update(seq=seq, reasoning=reasoning)
            router_rows.append(row)
        groups[mid].append(row)
    router_pricing.attach(db, router_rows, owner=owner)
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


BUDGETS = (100000,150000,200000)


def budget(value):
    if type(value) is not int or value not in BUDGETS:
        raise ValueError("整局预算仅支持 10、15 或 20 万 Token")
    return value


def control(body):
    action = body["action"]
    mid = archive.active_id()
    if body.get("id") != mid:
        raise ValueError("另一窗口已切换对局，请刷新")
    if action == "pause":
        status["running"] = False
    elif action == "budget":
        if status["busy"] or status["running"]:
            raise ValueError("调整预算请先暂停")
        if not info(mid)["config"].get("targetTokens"):
            raise ValueError("此局未启用整局预算")
        with archive.db:
            archive.update_config(mid, targetTokens=budget(body.get("targetTokens")))
        status["error"] = ""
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
            if data.get("targetTokens") is not None and any(
                "|" in key and not connections.is_lan(key.partition("|")[0])
                for key in conf["models"].values()
            ):
                conf["targetTokens"] = budget(data["targetTokens"])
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
            target = match["config"].get("targetTokens")
            if not target:
                return
            # Account completed phases and resumed partial days before parallel dispatch.
            used = info(mid)["usage"]
            reserve = sum(costs.values())
            if used["tokens"] + reserve > target:
                raise ValueError(
                    f"整局预算保护 · 已用 {used['tokens']:,} / {target:,} Token，"
                    f"下一批预留 {reserve:,}。可在用量中调整预算后继续"
                )

    def reserve(c, cost):
        with lock:
            ensure_active()

    def retry_wait(attempt, delay):
        with lock:
            ensure_active()
            status["phase"] = f"重试 {attempt}/{len(connections.DECISION_DELAYS)}"
            lock.wait_for(lambda: not status["running"] or archive.active_id() != mid, timeout=delay)
            ensure_active()

    ai.pace = 2000
    if match["config"].get("targetTokens") and s.get("deadline"):
        seats = sum(not n["dead"] for n in s["nations"].values())
        remaining = match["config"]["targetTokens"] - match["usage"]["tokens"]
        ai.pace = remaining // max(1, (s["deadline"] - s["turn"]) * seats)
    ai.preflight = preflight
    ai.reserve = reserve
    ai.retry_wait = retry_wait
    ai.publish = publish
    ai.style = match["config"].get("style", "custom")
    with lock:
        ai.resume_truncated = archive.truncated_seats(mid, s, match["config"])
    ai.compact_campaign = s.get("ruleset", 1) >= 9 and cabinet.eligible(
        s, match["config"]
    )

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
                for p in ("joint", "command", "replan", "confirm", "retry")
            }
            if not saved["command"] and not saved["joint"] and all(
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


@lru_cache(maxsize=24)
def _gzip_snapshot(data):
    # Key by the exact public bytes. Never reuse a stale status or retain account data.
    return gzip.compress(data, compresslevel=3, mtime=0)


def viewer_status(data, role):
    data["spectator"] = role != "owner"
    data["profiles"] = {} if data["spectator"] else connections.public()
    if data["spectator"]:
        used = {k for m in data["matches"] for k in m["config"]["models"].values()}
        data["models"] = {k: label for k, label in data["models"].items() if k in used}
        data["streams"] = {}
        if data.get("recovery") and "ticket" in data["recovery"]:
            data["recovery"] = {k: v for k, v in data["recovery"].items() if k != "ticket"}
        if data.get("error"):
            data["error"] = "对局已中断，等待站主处理"
    return data


def orbit_status(reader=None):
    db = reader.db if reader else archive.db
    cache = reader.listing if reader else _orbit_listing
    with reader.snapshot() if reader else lock:
        active, matches = cache.read(db, lambda: (archive.active_id(reader=db), archive.listing(reader=db)))
        data = dict(
            status,
            ruleset=RULESET,
            decisionRetries=len(connections.DECISION_DELAYS),
            id=active,
            matches=matches,
            models=MODELS.copy(),
        )
        current = next(m for m in data["matches"] if m["id"] == data["id"])
        if not current["latest"] and current["usage"]["count"]:
            initial = archive.frame(current["id"], 0, reader=db)["state"]
            saved = archive.pending_talk(
                current["id"], initial, current["config"], reader=db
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
    return data


def guest_status(game, can_login):
    """The stream and initial GET use the same projection without a user or room."""
    reader = _public_archives[game]
    raw = orbit_status(reader) if game == "starorbit" else reader.status(ARENAS[game].manager)
    data = viewer_status(raw, "spectator")
    data["cloudReplay"] = False
    if game in ("junqi", "mafia"):
        data["matches"] = sorted(data["matches"], key=lambda m: m["created"], reverse=True)
    if game in rooms.GAMES:
        data.update(canCreateRooms=False, joinedRoom=None)
        if game == "junqi":
            data["can_login"] = can_login
    if data["running"] or data["busy"]:
        data["liveFeed"] = game
    return data


@lru_cache(maxsize=24)
def spectator_feed(game, can_login):
    interval = {"bubble": .15, "tiandao": .18, "tetris": .45, "tank": .3}.get(game, .2)
    return spectator_live.Feed(lambda: guest_status(game, can_login), interval)


def anonymous_status(game, can_login):
    # Keep the public projection separate from owner, member and room status.
    current = status if game == "starorbit" else ARENAS[game].manager.status
    active = bool(current["running"] or current["busy"])
    return spectator_feed(game, can_login).current(active=active)[0]


def public_calls(db, game, mid, after):
    """Read metering only. Never load or render private dialogue for spectators."""
    if game == "starorbit":
        fields = "seq,match_id,turn,seat,phase,model,input,output,seconds,stamp,cached,reasoning_tokens"
        order = "DESC"
    else:
        fields = "seq,turn,seat,model,seconds,created,input_tokens,output_tokens,reasoning_tokens,cached_tokens"
        order = "ASC"
    bound = ""
    if game == "mafia":
        # Same visibility boundary and retry marker as MafiaManager.calls.
        bound = " AND turn <= (SELECT latest FROM matches WHERE id=?1)"
        fields += ",failed LIKE '%，已重试' OR failed LIKE '%，自动重试' AS retried"
    cursor = db.execute(
        f"SELECT {fields}, coalesce(failed, '') != '' AS failed FROM calls "
        f"WHERE match_id=?1 AND seq>?2{bound} ORDER BY seq {order}", (mid, after)
    )
    keys = [column[0] for column in cursor.description]
    rows = [dict(zip(keys, row)) for row in cursor]
    if game == "mafia":
        for row in rows:
            row["retried"] = bool(row["retried"])
    return rows


def viewer_calls(rows, role):
    if role != "owner":
        public_fields = {
            "seq", "match_id", "turn", "seat", "phase", "model", "seconds",
            "stamp", "input", "output", "cached", "created", "input_tokens",
            "output_tokens", "reasoning_tokens", "cached_tokens", "billing", "retried",
        }
        rows = [
            {k: v for k, v in row.items() if k in public_fields}
            | {"failed": "推理失败" if row.get("failed") else ""}
            for row in rows
        ]
    return {"rows": rows}


_sources = {"starorbit": archive, **{game: module.manager for game, module in ARENAS.items()}}
for _game, _source in _sources.items():
    history_store.track_finishes(_game, _source.db)
_public_archives = {
    game: PublicArchive(game, source.db, lock if source is archive else source.lock)
    for game, source in _sources.items()
}
_guest_summaries = GuestSummaries(_public_archives)
_value_board = ValueBoard(_public_archives)
_orbit_listing = MatchListing()
_leaders = None


def call_data(game, params, role):
    orbit = game == "starorbit"
    reader = _public_archives[game]
    if params.get("usage") == ["1"]:
        with reader.snapshot():
            return usage_rows(reader.db, params, orbit=orbit, owner=role == "owner")
    mid = int(params["id"][0])
    after = int(params.get("after", ["0"])[0])
    if role == "owner":
        source = _sources[game]
        with lock if orbit else source.lock:
            rows = source.calls(mid, after)
            router_pricing.attach(source.db, rows, owner=True)
    else:
        with reader.snapshot():
            rows = public_calls(reader.db, game, mid, after)
            router_pricing.attach(reader.db, rows, owner=False)
    return viewer_calls(rows, role)


def lobby_summary(*, overview=False, guest=False):
    """Public data only. Never put room history, identity or provider settings in this cache."""
    global _leaders
    archives, tokens, live = {}, {}, {}
    waiting = 0
    start = time.monotonic()
    snapshots = _guest_summaries.read() if guest else None
    for game, source in _sources.items():
        if snapshots is None:
            (archives[game], tokens[game], latest), waited = _public_archives[game].summary()
            waiting += waited
        else:
            archives[game], tokens[game], latest = snapshots[game]
        # These flags change even when SQLite has no new commits. Never reuse
        # an idle flag from a previous request while a game is in progress.
        data = status if source is archive else source.status
        live[game] = {
            "running": data["running"],
            "busy": data["busy"],
            "matches": len(archives[game]),
            "latest": latest,
        }
    if overview:
        return live
    loaded = time.monotonic()
    # LobbyStats replaces the entire per-game snapshot after a DB change.
    # Retain references rather than numeric ids, which Python could reuse.
    snapshots = tuple(archives.values())
    cached = _leaders
    if cached and cached[1] == MODELS and all(a is b for a, b in zip(cached[0], snapshots, strict=True)):
        board = cached[2]
    else:
        board = games.global_leaderboard(
            archives["starorbit"], archives["tetris"], archives["tank"], MODELS,
            mafia_matches=archives["mafia"], bubble_matches=archives["bubble"],
            tycoon_matches=archives["tycoon"], junqi_matches=archives["junqi"],
            tiandao_matches=archives["tiandao"],
            sanguo_matches=archives["sanguo"],
            mystery_matches=archives["mystery"],
            tokens_by_game=tokens,
        )
        _leaders = (snapshots, MODELS.copy(), board)
    timings = {"locks": waiting, "db": loaded - start - waiting, "board": time.monotonic() - loaded}
    return archives, live, board, timings


def active_cast(game):
    """Best-effort hint for a public game. Never wait for the engine or query rooms."""
    manager = ARENAS[game].manager
    if not manager.lock.acquire(blocking=False):
        return ()
    try:
        mid = manager.active_id()
        if mid:
            return tuple(manager.match_info(mid)["config"]["models"].values())
    except (KeyError, ValueError):
        pass
    finally:
        manager.lock.release()
    return ()


def page_matches(game, **filters):
    return _public_archives[game].matches(**filters)


def warm_lobby():
    # The first visitor need not wait for cold SQLite pages on external disks.
    try:
        lobby_summary()
        for game in arena_pages.PUBLIC_GAMES:
            page_matches(game, limit=5)
            _public_archives[game].history(status if game == "starorbit" else _sources[game].status)
    except Exception as exc:
        print(f"Lobby warmup skipped ({type(exc).__name__})", flush=True)


class GuestLobby:
    """One public snapshot. No room history or account data is added here."""

    def __init__(self, archives, board, shared):
        self.board = board
        self.shared = shared
        self.recent = gallery.recent_matches(archives)

    @cached_property
    def home(self):
        return arena_pages.guest_home(self.shared, self.recent, self.board)

    @cached_property
    def api(self):
        data = dict(self.shared, catalog=games.CATALOG, leaderboard=self.board,
                    recent=self.recent, joinedRooms={}, canCreateRooms=False,
                    account=None, models={}, profiles={}, spectator=True)
        return archive.store(data).encode()


class HTTP(BaseHTTPRequestHandler):
    timeout = 45

    def log_message(self, *args):
        pass

    def cacheable_edge_request(self):
        # Only the authenticated edge listener may opt a plain anonymous GET
        # into short-lived caching. Other clients retain normal cache policy.
        return (self.server.access.edge_key is not None and self.command == "GET"
                and "?" not in self.path
                and self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin", "same-site")
                and not any(self.headers.get(name) for name in (
                    "Cookie", "Authorization", "Range", "Save-Data", "X-Arena-Fragment",
                    "Cache-Control", "Pragma",
                )))

    def send(self, item, code=200, mime="application/json; charset=utf-8", cookie=None, *,
             cache=None, etag=None, compress=False, timing=None, snapshot=False, edge_ttl=0):
        data = item if isinstance(item, bytes) else archive.store(item).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        if timing:
            self.send_header("Server-Timing", ", ".join(f"{k};dur={v * 1000:.2f}" for k, v in timing.items()))
        if mime.startswith("application/json"):
            self.send_header("X-Robots-Tag", "noindex")
        if compress:
            self.send_header("Vary", "Accept-Encoding")
            encodings = self.headers.get("Accept-Encoding", "").lower().split(",")
            if len(data) >= 1024 and any(enc.strip() == "gzip" for enc in encodings):
                # Compress before the uplink to the public reverse proxy.
                if snapshot and len(data) <= 512 * 1024:
                    data = _gzip_snapshot(data)
                elif cache and cache.startswith("public"):
                    data = assets.gzip_code(data)
                    if etag and not etag.startswith("W/"):
                        etag = "W/" + etag
                else:
                    data = gzip.compress(data, compresslevel=3, mtime=0)
                self.send_header("Content-Encoding", "gzip")
        if code != 304:
            self.send_header("Content-Length", str(len(data)))
        if etag:
            self.send_header("ETag", etag)
            if cache and cache.startswith("public"):
                self.send_header("X-Arena-Asset", "1")
        if edge_ttl and code == 200 and not cookie and self.cacheable_edge_request():
            self.send_header("X-Accel-Expires", str(edge_ttl))
            cache = "no-cache"
        self.send_header("Cache-Control", cache or ("no-store" if mime.startswith("application/json") else "no-cache"))
        if code == 429:
            self.send_header("Retry-After", "60")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; "
            "media-src 'self'; style-src 'self' 'unsafe-inline'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
        )
        self.end_headers()
        if self.command == "HEAD" or code == 304:
            return
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_HEAD(self):
        if urlsplit(self.path).path.startswith("/api/"):
            return self.send({}, 404)
        return self.do_GET()

    def anonymous(self, role):
        access = self.server.access
        return (role != "owner" and not access.session_id(self)[1]
                and access.cookie + "_room_" not in self.headers.get("Cookie", ""))

    def lobby_shared(self, role, live):
        live["strike"] = {"coach": role == "owner"}
        return dict(films=gallery.lobby_films(), can_login=self.server.access.audience(self) == "login",
                    roomGames=list(rooms.GAMES), mailReady=bool(self.server.players.mail.config), live=live)

    def guest_lobby(self, archives, board, shared):
        # Recheck the live state and film catalog even when the board hasn't changed.
        cached = self.server.guest_summary
        if not cached or cached.board is not board or cached.shared != shared:
            cached = GuestLobby(archives, board, shared)
            self.server.guest_summary = cached
        return cached

    def guest_navigation(self, role, route):
        # No account fields in HTML, including during setup. A session always
        # uses the authenticated API, which validates expiry and suspension.
        access = self.server.access
        if role == "owner" or access.session_id(self)[1]:
            return None
        guest = dict(can_login=access.audience(self) == "login",
                     mailReady=bool(self.server.players.mail.config))
        if route == "/rooms" and access.cookie + "_room_" not in self.headers.get("Cookie", ""):
            guest["games"] = rooms.game_options()
        return guest

    def room_records(self, game, role, mid=None, turn=None, *, review=False):
        member = None if role == "owner" else self.server.players.profile(self.server.access, self)
        actor = "owner" if role == "owner" else member["id"] if member else None
        return private_rooms.room_history(game, self, actor, mid, turn, review=review)

    def replay_part(self, source, mid, turn, *, timeline=False, rail=False, count=None):
        guard = lock if source is archive else source.lock
        def build(turn=turn):
            if timeline:
                data = archive.timeline(mid) if source is archive else source.timeline(mid, turn)
            else:
                data = source.frame(mid, turn)
            if rail:
                # Public portraits need the actual speakers, timing and failure flags.
                # No prompts, raw responses, thoughts or account-specific prices.
                rows = source.db.execute(
                    "SELECT turn,seat,model,seconds,reasoning_tokens,failed != '' FROM calls "
                    "WHERE match_id=? AND turn=? ORDER BY seq", (mid, turn))
                data["activity"] = [dict(turn=t, seat=s, model=m, seconds=seconds,
                                         reasoning_tokens=reasoning, failed="推理失败" if failed else "")
                                    for t, s, m, seconds, reasoning, failed in rows]
            return archive.store(data).encode()

        with guard:
            if count is None:
                body, tag = self.server.replays.read(source.db, mid, (turn, timeline, rail), build)
            else:
                body, tag = self.server.replays.frames(source.db, mid, turn, count, rail, build)
        # Revalidate even public replays. A deletion or replacement must win.
        fresh = tag and self.headers.get("If-None-Match") == tag
        return self.send(b"" if fresh else body, 304 if fresh else 200, etag=tag,
                         cache="private, no-cache" if tag else None,
                         compress=True, snapshot=bool(tag))

    def do_GET(self):
        access = self.server.access
        role = access.role(self)
        if role == "deny":
            return self.send({}, 403)
        url = urlsplit(self.path)
        raw_path = url.path
        if raw_path == "/api/voice":
            game = parse_qs(url.query).get("game", [""])[0]
            return self.send(voice.availability(self, game), cache="no-store")
        if raw_path.startswith("/_assets/"):
            data = bundles.lookup(raw_path) if bundles else None
            if data is None:
                return self.send({}, 404)
            tag = f'"{raw_path.rsplit("/", 1)[-1]}"'
            fresh = any(v.strip().removeprefix("W/") in ("*", tag)
                        for v in self.headers.get("If-None-Match", "").split(","))
            return self.send(
                b"" if fresh else data, 304 if fresh else 200,
                "text/css" if raw_path.endswith(".css") else "text/javascript",
                cache="public, max-age=31536000, immutable", etag=tag, compress=True,
            )
        if raw_path.startswith("/api/avatars/") and raw_path.endswith(".png"):
            picture = self.server.players.owner_picture(raw_path[len("/api/avatars/"):-4])
            if not picture:
                return self.send({}, 404)
            return self.send(picture, mime="image/png", cache="private, no-cache")
        if raw_path == "/api/live":
            game = parse_qs(url.query).get("game", [""])[0]
            if game != "starorbit" and game not in ARENAS:
                return self.send({}, 404)
            if not self.anonymous(role) or (self.headers.get("Origin") and not access.same_origin(self)):
                return self.send({}, 403)
            if "text/event-stream" not in self.headers.get("Accept", ""):
                return self.send({}, 406)
            feed = spectator_feed(game, game == "junqi" and access.audience(self) == "login")
            return spectator_live.stream(self, feed)
        if raw_path == "/api/films/discussion":
            params = parse_qs(url.query, keep_blank_values=True)
            return film_social.discussion(self, params.get("id", [""])[0], before=params.get("before", [None])[0])
        if raw_path.startswith("/api/films/covers/"):
            if role != "owner":
                return self.send({}, 403)
            picture = film_admin.preview_cover(raw_path.removeprefix("/api/films/covers/"))
            if not picture:
                return self.send({}, 404)
            return self.send(picture, mime="image/webp", cache="private, no-store")
        if raw_path.startswith("/share/"):
            # Sharing exposes only the public gallery's list images and a
            # fixed set of site screenshots, never the source media directory.
            picture = arena_pages.SHARE_IMAGES.get(raw_path)
            if film := re.fullmatch(r"/share/films/([a-z0-9-]+)\.webp", raw_path):
                picture = gallery.asset_path(f"/highlights/{film[1]}.thumb.webp")
            if not picture or not picture.is_file():
                return self.send({}, 404)
            with picture.open("rb") as file:
                stat = os.fstat(file.fileno())
                tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                fresh = self.headers.get("If-None-Match") == tag
                return self.send(b"" if fresh else file.read(), 304 if fresh else 200,
                                 mime="image/webp" if raw_path.endswith(".webp") else "image/png",
                                 cache="no-cache", etag=tag)
        if target := gallery.asset_path(raw_path):
            if not gallery.from_lobby(self.headers, access.host):
                return self.send({}, 403)
            return gallery.stream_movie(self, raw_path, asset=target)
        if gallery.LOCAL and raw_path in gallery.MOVIES:
            return gallery.stream_movie(self, raw_path)
        if self.path == arena_pages.EN_URL:
            return self.send(arena_pages.EN_BYTES, cache="public, max-age=31536000, immutable")
        if raw_path == "/robots.txt":
            return self.send(arena_pages.ROBOTS, mime="text/plain; charset=utf-8")
        if raw_path == "/sitemap.xml":
            matches = (row for g in arena_pages.PUBLIC_GAMES for row in page_matches(g, limit=2000))
            body = arena_pages.sitemap(matches)
            tag = f'W/"{hashlib.sha256(body).hexdigest()}"'
            fresh = self.headers.get("If-None-Match") == tag
            return self.send(b"" if fresh else body, 304 if fresh else 200, etag=tag,
                             mime="application/xml; charset=utf-8", compress=True, snapshot=True)
        if raw_path == "/en":
            self.send_response(308)
            self.send_header("Location", "/en/" + ("?" + url.query if url.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        page = arena_pages.page_for(raw_path)
        if page and (page[1] == "/watch" or page[1].startswith("/watch/")):
            films = gallery.lobby_films()
            slug = next((f["id"] for f in films if page[1] == "/watch/" + f["id"]), None)
            guest = self.guest_navigation(role, page[1])
            discussion = cookie = None
            if slug and guest is not None and self.command == "GET":
                discussion, cookie = film_social.guest_preview(self, slug)
            return self.send(
                arena_pages.render(*page, url.query, page_matches, delivery=bundles, films=films,
                                   guest=guest, discussion=discussion),
                200 if slug else 404, mime="text/html; charset=utf-8", cache="no-store", cookie=cookie,
                compress=guest is not None,
            )
        name = arena_pages.PAGES[page[1]] if page else raw_path[1:]
        if name == "api/hub/usage":
            if role != "owner":
                return self.send({"error": "仅限站主"}, 403)
            sources = {"starorbit": (archive.db, lock)}
            sources.update({game: (module.manager.db, module.manager.lock) for game, module in ARENAS.items()})
            params = parse_qs(url.query)
            cursor = params.get("cursor", [""])[0]
            snapshot = params.get("snapshot") == ["1"]
            try:
                read = usage_audit.snapshot if snapshot else usage_audit.batch
                data = read(sources, cursor)
            except ValueError:
                return self.send({"error": "无效分页参数"}, 400)
            if snapshot and not cursor and not data["next"]:
                # Validate the entire projection, including repricing and retired matches.
                body = archive.store(data).encode()
                tag = f'W/"{hashlib.sha256(body).hexdigest()}"'
                fresh = self.headers.get("If-None-Match") == tag
                return self.send(b"" if fresh else body, 304 if fresh else 200, etag=tag, compress=True)
            return self.send(data, compress=snapshot)
        if name == "api/hub/history":
            # The same public match headers and finish timestamps as the website.
            rows = []
            for game in arena_pages.PUBLIC_GAMES:
                flags = status if game == "starorbit" else _sources[game].status
                rows.extend(dict(row, finished=bool(row.get("finished")))
                            for row in _public_archives[game].history(flags))
            return self.send({"matches": rows}, compress=True, cache="no-store")
        if name == "api/hub/model-value":
            return self.send(_value_board.read(), compress=True, edge_ttl=30)
        if name == "api/hub/leaderboard":
            _, _, board, timings = lobby_summary()
            return self.send({"leaderboard": board}, timing=timings, compress=True)
        if name == "api/hub/overview":
            if role != "owner":
                return self.send({}, 403)
            return self.send(dict(live=lobby_summary(overview=True), spectator=False,
                                  modelCount=sum("|" in key for key in MODELS.copy()),
                                  mailReady=bool(self.server.players.mail.config)), compress=True)
        if name in ("api/hub/summary", "api/hub/navigation"):
            anonymous = self.anonymous(role)
            account = None if anonymous else access.profile(self)
            member = None if anonymous or account else self.server.players.profile(access, self)
            if member:
                account = {k: v for k, v in member.items() if k != "id"} | {"member": True}
            elif account and not account["setup"]:
                account.update(self.server.players.owner_profile() or {})
            can_host = role == "owner" or bool(member)
            if name == "api/hub/navigation":
                # No game locks, archives, leaderboards, film catalog or room history.
                catalog = [{k: g[k] for k in ("id", "title", "route") if k in g}
                           for g in games.CATALOG if g["id"] == "starorbit" or g["id"] in ARENAS]
                return self.send(dict(account=account, spectator=role != "owner",
                                      can_login=access.audience(self) == "login",
                                      canCreateRooms=can_host, roomGames=list(rooms.GAMES),
                                      mailReady=bool(self.server.players.mail.config),
                                      catalog=catalog, models=MODELS.copy() if role == "owner" else {},
                                      profiles=connections.public() if role == "owner" else {}), compress=True)
            archives, live, board, timings = lobby_summary(guest=anonymous)
            started = time.monotonic()
            shared = self.lobby_shared(role, live)
            if anonymous:
                cached = self.guest_lobby(archives, board, shared)
                return self.send(cached.api, compress=True, snapshot=True,
                                 timing=timings | {"viewer": time.monotonic() - started})
            # Personal games are visible here, never in the public leaderboard.
            actor = "owner" if role == "owner" else member["id"] if member else None
            for game in ("junqi", "mafia"):
                archives[game] = archives[game] + private_rooms.room_history(game, self, actor)
            return self.send(
                {
                    "catalog": games.CATALOG,
                    "recent": gallery.recent_matches(archives),
                    **shared,
                    "joinedRooms": {} if can_host else private_rooms.joined_rooms(self),
                    "canCreateRooms": can_host,
                    "account": account,
                    "models": MODELS.copy() if role == "owner" else {},
                    "profiles": connections.public() if role == "owner" else {},
                    "spectator": role != "owner",
                    "leaderboard": board,
                },
                timing=timings | {"viewer": time.monotonic() - started}, compress=True,
            )
        if name == "api/games/tiandao/demo":
            try:
                seed = int(parse_qs(url.query)["seed"][0])
                return self.send(tiandao_exhibition(seed), compress=True)
            except (ValueError, KeyError):
                return self.send({"error": "无效的演示种子"}, 400)
        if name == "api/games/mystery/rules":
            return self.send(mystery_runner.scripts.catalog(), compress=True, snapshot=True, edge_ttl=60)
        if name == "api/games/sanguo/rules":
            rules = sanguo_runner.engine
            return self.send({"skills": rules.SKILLS, "cards": rules.CARDS,
                              "goals": rules.GOALS, "rounds": rules.ROUNDS}, compress=True, snapshot=True, edge_ttl=60)
        if name == "api/games/junqi/map":
            return self.send(junqi_practice.engine.MAP, compress=True, snapshot=True, edge_ttl=60)
        if name == "api/games/tycoon/practice":
            try:
                params = parse_qs(url.query)
                return self.send(tycoon_practice(
                    int(params["seed"][0]), params.get("moves", [""])[0],
                    classic=params.get("map") == ["classic"],
                ), compress=True)
            except (ValueError, KeyError):
                return self.send({"error": "无效的试玩种子或记录"}, 400)
        parts = name.split("/")
        if len(parts) == 4 and parts[:2] == ["api", "games"] and parts[2] in ARENAS:
            mgr = ARENAS[parts[2]].manager
            if parts[3] == "status":
                if self.anonymous(role):
                    data = anonymous_status(parts[2], parts[2] == "junqi" and access.audience(self) == "login")
                    return self.send(data, compress=True, snapshot=True)
                raw = mgr.status_payload() if role == "owner" else _public_archives[parts[2]].status(mgr)
                data = viewer_status(raw, role)
                if parts[2] in ("junqi", "mafia"):
                    data["matches"] = sorted(
                        data["matches"] + self.room_records(parts[2], role),
                        key=lambda m: m["created"], reverse=True,
                    )
                if data["spectator"] and parts[2] in rooms.GAMES:
                    member = self.server.players.profile(access, self)
                    if parts[2] == "junqi":
                        data["can_login"] = not member and access.audience(self) == "login"
                    data["canCreateRooms"] = bool(member)
                    data["joinedRoom"] = None if member else private_rooms.joined(self, parts[2])
                return self.send(data)
            if parts[3] in ("frame", "frames") or (parts[2] == "mafia" and parts[3] == "timeline"):
                try:
                    params = parse_qs(url.query)
                    mid, turn = int(params["id"][0]), int(params["turn"][0])
                    if parts[3] == "timeline":
                        if mid <= 0:
                            return self.send({}, 404)
                        return self.replay_part(mgr, mid, turn, timeline=True)
                    rail = parts[2] in ("tank", "tetris") and params.get("rail") == ["1"]
                    if parts[3] == "frames":
                        return self.replay_part(mgr, mid, turn, rail=rail, count=int(params["count"][0]))
                    if parts[2] in ("junqi", "mafia") and mid < 0:
                        return self.send(self.room_records(parts[2], role, mid, turn,
                                                           review=params.get("review") == ["1"]), compress=True)
                    return self.replay_part(mgr, mid, turn, rail=rail)
                except (ValueError, KeyError, OverflowError):
                    return self.send({}, 404)
            if parts[3] != "calls":
                return self.send({}, 404)
            try:
                params = parse_qs(url.query)
                data = call_data(parts[2], params, role)
                return self.send(data, compress=True)
            except (ValueError, KeyError):
                return self.send({}, 400)
        if name == "api/status":
            if self.anonymous(role):
                return self.send(anonymous_status("starorbit", False), compress=True, snapshot=True)
            reader = None if role == "owner" else _public_archives["starorbit"]
            return self.send(viewer_status(orbit_status(reader), role))
        if name == "api/counterplay":
            try:
                params = parse_qs(url.query)
                mid, day, index, dest = (int(params[k][0]) for k in ("id","turn","order","dest"))
                with lock:
                    if not info(mid)["result"]:
                        raise ValueError("请在对局结束后推演")
                    before = archive.frame(mid,day-1)["state"]
                    frame = archive.frame(mid,day)
                tactic = params.get("tactic", [""])[0]
                return self.send(
                    counterplay.variants(before, frame, params["seat"][0], index, dest, tactic)
                )
            except (ValueError,KeyError) as e:
                return self.send({"error":str(e)},400)
        if name in ("api/frame", "api/timeline"):
            try:
                params = parse_qs(url.query)
                timeline = name == "api/timeline"
                turn = None if timeline else int(params["turn"][0])
                return self.replay_part(archive, int(params["id"][0]), turn, timeline=timeline)
            except (ValueError, KeyError, OverflowError):
                return self.send({}, 404)
        if name == "api/calls":
            try:
                data = call_data("starorbit", parse_qs(url.query), role)
                return self.send(data, compress=True)
            except (KeyError, ValueError):
                return self.send({}, 400)
        # Packed routes render from a validated in-memory build. Only resolve
        # files for the source fallback, local-only game and static requests.
        if not (page and bundles and bundles.current and page[1] in bundles.current.templates):
            root = PUBLIC.resolve()
            path = (root / name).resolve()
            if not path.is_relative_to(root) or not path.is_file() or path == gallery.CATALOG or (path.parent == gallery.CATALOG.parent and not gallery.LOCAL):
                return self.send({}, 404)
            if role != "owner" and path in (root / "games/strike/index.html", root / "games/strike/game.js"):
                self.send_response(303)
                self.send_header("Location", "/en/" if page and page[0] == "en" else "/")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
        if page:
            if page[1] == "/history":
                anonymous = self.anonymous(role)

                def history_matches(game, *, limit=None):
                    flags = status if game == "starorbit" else _sources[game].status
                    rows = _public_archives[game].history(flags)
                    if anonymous or game not in ("junqi", "mafia"):
                        return rows
                    return rows + history_store.private_matches(game, self.room_records(game, role))

                if self.headers.get("X-Arena-Fragment") == "results":
                    content = arena_pages.history_content(page[0], url.query, history_matches, fragment=True)
                    return self.send(content.encode(), mime="text/html; charset=utf-8", cache="private, no-store",
                                     compress=True)
                return self.send(
                    arena_pages.render(*page, url.query, history_matches, delivery=bundles,
                                       guest=self.guest_navigation(role, page[1]), public_history=anonymous),
                    mime="text/html; charset=utf-8", cache="private, no-store", compress=True,
                    edge_ttl=5 if anonymous else 0,
                )
            if page[1] == "/rooms":
                anonymous = self.anonymous(role)
                return self.send(
                    arena_pages.render(*page, url.query, page_matches, delivery=bundles,
                                       guest=self.guest_navigation(role, page[1])),
                    mime="text/html; charset=utf-8", cache="private, no-store", compress=anonymous,
                    edge_ttl=20 if anonymous else 0,
                )
            # An external link can omit a Strict session cookie that the subsequent
            # same-origin API call will carry. Keep that two-step path for those arrivals.
            home = None
            edge_ttl = 0
            if page[1] == "/" and self.anonymous(role) and self.headers.get("Sec-Fetch-Site") != "cross-site":
                archives, live, board, _ = lobby_summary(guest=True)
                home = self.guest_lobby(archives, board, self.lobby_shared(role, live)).home
                edge_ttl = 1 if any(s.get("running") or s.get("busy") for s in live.values()) else 5
            elif page[1].startswith("/games/") and page[1][7:] in arena_pages.PUBLIC_GAMES and self.anonymous(role):
                # Only the public shell. Status, replays and room requests stay live.
                edge_ttl = 15
            return self.send(
                arena_pages.render(*page, url.query, page_matches, delivery=bundles, home=home,
                                   active=active_cast, save_data=self.headers.get("Save-Data") == "on",
                                   spectator=role != "owner"),
                mime="text/html; charset=utf-8", compress=True, snapshot=page[1] == "/", edge_ttl=edge_ttl,
            )
        if path.suffix == ".mp4":
            return gallery.stream_movie(self, raw_path, asset=path)
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        if ttl := assets.lifetime(path):
            # Validators and bytes refer to the same file even during atomic replacement.
            with path.open("rb") as file:
                stat = os.fstat(file.fileno())
                tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                candidates = self.headers.get("If-None-Match", "").split(",")
                fresh = any(item.strip() in ("*", tag, tag[2:]) for item in candidates)
                return self.send(
                    b"" if fresh else file.read(), 304 if fresh else 200, mime,
                    cache=f"public, max-age={ttl}, must-revalidate", etag=tag,
                    compress=path.suffix in assets.CODE or path in assets.MANIFESTS,
                )
        self.send(
            path.read_bytes(),
            mime=mime,
        )

    def do_POST(self):
        access = self.server.access
        if self.path == "/api/member/apple-return":
            # Apple's form POST has no same-site cookie and must never issue one.
            if (access.audience(self) != "login" or
                    self.headers.get("Origin") != members.player_identity.ISSUER or
                    self.headers.get_content_type() != "application/x-www-form-urlencoded"):
                return self.send({}, 403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 16384:
                    raise ValueError
                params = parse_qs(self.rfile.read(size).decode(), max_num_fields=12)
                if not members.player_identity.browser_return(
                        self.server.players, {k: v[0] for k, v in params.items()}):
                    raise ValueError
            except ValueError:
                return self.send({}, 400)
            self.send_response(303)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Location", "/#apple-complete")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        member_api = self.path.startswith("/api/member/")
        session = member_api or self.path in ("/api/login", "/api/logout", "/api/account")
        if not access.same_origin(self) or self.headers.get_content_type() != "application/json":
            return self.send({}, 403)
        if self.path == "/api/voice":
            if access.host or self.client_address[0] != "127.0.0.1" or access.role(self) == "deny":
                return self.send({}, 403)
        elif session:
            if access.audience(self) != "login":
                return self.send({}, 403)
        elif self.path in ("/api/games/junqi/practice", "/api/games/sanguo/practice",
                           "/api/games/mystery/practice",
                           "/api/rooms", "/api/films/play", "/api/films/discussion"):
            if access.role(self) == "deny":
                return self.send({}, 403)
        elif self.path not in (
            "/api/control",
            "/api/films/manage",
            "/api/providers",
            "/api/games/strike/plan",
            *CONTROLS,
        ) or access.role(self) != "owner":
            return self.send({"error": "请返回大厅登录站主账号"}, 403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            limit = 65536 if self.path in ("/api/member/sync", "/api/providers") else 8192
            if self.path == "/api/member/owner-profile":
                limit = members.AVATAR_ENCODED + 1024
                if access.role(self) != "owner":
                    # FRP can lose the 403 if we close while it is still sending
                    # a buffered upload. Discard only bounded, verified edge traffic.
                    if access.edge_key and 0 < size < limit:
                        self.rfile.read(size)
                    return self.send({}, 403)
            if not 0 < size < limit:
                raise ValueError("无效参数")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise TypeError("无效参数")
            if self.path == "/api/voice":
                return voice.speech(self, body)
            if self.path == "/api/films/manage":
                return self.send(film_admin.manage(body))
            if self.path == "/api/films/discussion":
                return film_social.discussion(self, body.get("id"), body=body)
            if self.path == "/api/films/play":
                return self.send(film_admin.record(body))
            if member_api:
                try:
                    code, result, cookie = self.server.players.request(
                        access, self, self.path.removeprefix("/api/member/"), body
                    )
                except members.Limit as exc:
                    return self.send({"error": str(exc), "retry": exc.retry}, 429)
                return self.send(result, code, cookie=cookie)
            if self.path == "/api/rooms":
                role = access.role(self)
                player = (
                    self.server.players.owner_profile()
                    if role == "owner"
                    else self.server.players.profile(access, self)
                )
                try:
                    result, cookie = private_rooms.request(
                        self, role, body, player, avatars_for=self.server.players.room_avatars
                    )
                except PermissionError:
                    return self.send({"error": "无法进入房间，请检查邀请或重新登录"}, 403)
                return self.send(result, cookie=cookie)
            if self.path in ("/api/login", "/api/account"):
                code, result, cookie = access.authenticate(
                    self, body, change=self.path == "/api/account"
                )
                return self.send(result, code, cookie=cookie)
            if self.path == "/api/logout":
                self.server.players.logout(access, self)
                return self.send({"ok": True}, cookie=access.logout(self))
            if self.path == "/api/games/junqi/practice":
                return self.send(junqi_practice.play(body))
            if self.path == "/api/games/sanguo/practice":
                return self.send(sanguo_practice.play(body))
            if self.path == "/api/games/mystery/practice":
                return self.send(mystery_practice.play(body), compress=True)
            if self.path == "/api/games/strike/plan":
                chat = usage_audit.metered(connections.chat, archive.db, lock, "strike")
                return self.send(strike_coach.advise(body, chat=chat))
            if self.path in CONTROLS:
                CONTROLS[self.path].control(body)
                return self.send({"ok": True})
            if self.path == "/api/providers":
                action = body["action"]
                p = body["platform"] if action != "set-priority" else None
                if p == "qwen-tts":
                    return voice.manage(self, body)
                key = body.get("key", "")
                if p == "openrouter" and action == "prices":
                    return self.send({"prices": router_pricing.catalog_updates()})
                if action == "catalog":
                    items = connections.catalog(p, key)
                    result = {"items": items}
                    if p == "openrouter":
                        result["prices"] = {m: router_pricing.quote(m) for m in items}
                    return self.send(result)
                if action == "test":
                    preference = body.get("options", {}).get(body["model"])
                    preview = {}
                    if p == "openrouter":
                        if "routing" in body:
                            preview["routing"] = body["routing"]
                        if preference and "max_price" in preference:
                            preview["max_price"] = preference["max_price"]
                    chat = usage_audit.metered(connections.chat, archive.db, lock, "test")
                    chat(
                        p,
                        connections.token_for(p, key),
                        body["model"],
                        "仅回答 OK",
                        None,
                        preference,
                        **({"router_preview": preview} if preview else {}),
                    )
                    return self.send({"ok": True})
                if action not in ("save", "remove", "set-enabled", "set-priority"):
                    raise ValueError("无效操作")
                with lock:
                    if status["busy"] or status["running"]:
                        raise ValueError("请先暂停并等待当日结算")
                    old = connections.labels()
                    if action == "set-priority":
                        connections.set_priority(body["before"], body["ordered"])
                    elif action == "set-enabled":
                        connections.set_enabled(p, body["model"], body["enabled"])
                    else:
                        connections.save(
                            p,
                            key,
                            body.get("models"),
                            action == "remove",
                            body.get("options"),
                            routing=body.get("routing"),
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


class ArenaServer(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, addr, access):
        self.guest_summary = None
        self.replays = ReplayCache()
        self.access = access
        if not hasattr(access.account, "players"):
            access.account.players = members.Members(access.account.path.with_suffix(""))
        self.players = access.account.players
        super().__init__(addr, HTTP)

    def background(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()


if __name__ == "__main__":
    account = owner.Account()
    host = os.getenv("ORBIT_PUBLIC_HOST", "")
    edge_port = os.getenv("ORBIT_EDGE_PORT")
    if os.getenv("ORBIT_PACK", "1" if edge_port else "0") == "1":
        bundles = delivery.Bundles()
    access = owner.Access(account, PORT, "" if edge_port else host)
    server = ArenaServer(("127.0.0.1", PORT), access)
    # Scope sessions to their listener, revoke both on credential changes.
    if edge_port:
        edge_key = owner.private_key(os.environ["ORBIT_EDGE_FILE"])
        edge = owner.Access(account, int(edge_port), host, edge_key=edge_key)
        gateway = ArenaServer(("127.0.0.1", int(edge_port)), edge)
    if not access.host and PORT == 8770 and os.getenv("ORBIT_SHARE") == "1":
        for ip in network.addresses():
            try:
                ArenaServer((ip, PORT), access).background()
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
    for module in ARENAS.values():
        module.manager.start()
    threading.Thread(target=warm_lobby, daemon=True).start()
    if edge_port:
        gateway.background()
    print("http://" + HOST, flush=True)
    try:
        server.serve_forever()
    finally:
        ai.stop()
