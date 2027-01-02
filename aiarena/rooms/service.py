"""Private multiplayer control plane. Game adapters never handle credentials or room policy."""

import json
import logging
import os
import re
import secrets
import sqlite3
import string
import threading
import time
from http.cookies import CookieError, SimpleCookie

from aiarena import moderation
from aiarena.billing import budget, metering, pricing, usage, wallet
from aiarena.matches.replay_cache import revision
from aiarena.models import model_names, prompt_guard, usage_audit
from aiarena.models.catalog import MODELS as MODELS
from aiarena.paths import database_path
from aiarena.registry import PLAYER_GAMES, REGISTRY
from aiarena.rooms import consent, safety, social as room_social, value as room_value
from aiarena.rooms.directory import RoomDirectory, accounts as _accounts, close_version as _close_version
from aiarena.rooms.state import (
    GAMES,
    _default_model,
    _desk,
    _hash,
    _host,
    _is_site_owner,
    _models,
    _new_ticket,
    _public_lineup,
    _public_model,
    _public_options,
    _RoomPause,
    _seat,
    _settle,
    _tasks,
    hooks,
    public_records,
)

ARCHIVES = {key: REGISTRY[key].module("replays") for key in GAMES if REGISTRY[key].room_history}

USAGE_ACTIONS = {archive.USAGE_ACTION: key for key, archive in ARCHIVES.items() if hasattr(archive, "USAGE_ACTION")}


def prune(db):
    for archive in ARCHIVES.values():
        if hasattr(archive, "prune"):
            archive.prune(db)


TTL = 24 * 3600
MAX_ROOMS = 8
log = logging.getLogger(__name__)


class GameUnavailable(PermissionError):
    pass


def game_options(available=GAMES):
    return {k: {"title": g.title, "sizes": g.sizes} for k, g in GAMES.items() if k in available}


def path():
    return database_path("rooms", "rooms.sqlite3")


def _name(body):
    name = body.get("name")
    if not isinstance(name, str) or not re.fullmatch(r"[\w.· -]{1,12}", name.strip()):
        raise ValueError("昵称限 1 至 12 个字，可用中文、字母或数字")
    prompt_guard.require_name(name.strip())
    return name.strip()


class RoomAccessError(PermissionError):
    """A reason code only. Never expose room data on a denied read."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _guest(request, cookie):
    try:
        item = SimpleCookie(request.headers.get("Cookie", "")).get(cookie)
        if item and re.fullmatch(r"[a-zA-Z0-9_-]{43}", item.value):
            return _hash(item.value)
    except CookieError:
        pass
    return ""


def _new_code(taken):
    while True:
        code = f"{secrets.randbelow(1_000_000):06d}"
        if code not in taken:
            return code


def _legacy_code(rid):
    # Preserve the six digits displayed by room-links.js before code entry.
    number = 0
    for char in rid:
        number = (number * 31 + ord(char)) % 1_000_000
    return f"{number:06d}"


def _unready(room):
    for member in room["members"].values():
        member["ready"] = member["id"] == _host(room)


def _pending_work(room):
    adapter = hooks(room)
    return hasattr(adapter, "pending_work") and adapter.pending_work(room)


def _clear_legacy_seats(room):
    # Old drafts and saved preferences may include local stand-ins, even
    # underneath a human seat or invitation. Never auto-select a paid actor.
    if _default_model(room) != "local":
        for seat, key in room["models"].items():
            if key == "local":
                room["models"][seat] = ""


def _lobby(room):
    if "finished_at" in room:
        room["last_ended_at"] = room.pop("finished_at")
    for key in ("charge", "unpriced", "creditFailure", "creditRetries", "matchTag", "model_changes",
                "again", "pause_reason", "capture", "replay_id",
                *getattr(hooks(room), "match_fields", ())):
        room.pop(key, None)
    room.update(
        phase="lobby",
        invite="",
        invites={},
        code_seats={},
        state=None,
        answers={},
        paused=False,
    )
    _clear_legacy_seats(room)
    _unready(room)


def _view(room, seat, seen=None, *, avatars_for=None, thinking=None, avatars=None, db=None):
    game = GAMES[room["game"]]
    models = _desk(room)
    # A saved lineup may refer to a retired character or an earlier binding.
    # Keep the private assignment for revalidation, hide it in the lobby.
    offered = pricing.routes(room) if room["phase"] == "lobby" and _public_lineup(room) else None
    site_owner = _is_site_owner(room, seat)
    cast = (room.get("state") or {}).get("_cast")
    if cast:
        names = cast["names"]
    else:
        names = {s: m["name"] for s, m in room["members"].items()}
        names.update(model_names.roster(models, reserved=names.values()))
    # A room host is not necessarily the site owner. Keep guest capabilities
    # out of account lookup and resolve the badges before comparing poll stamps.
    accounts = _accounts(room)
    if avatars is None:
        avatars = avatars_for(accounts.values()) if avatars_for else {}
    seats = {}
    for s in room["models"]:
        m = room["members"].get(s)
        if m:
            seats[s] = {"name": names[s], "human": True, "ready": m["ready"]}
            avatar = avatars.get(accounts.get(s), m.get("avatar"))
            if avatar:
                seats[s]["avatar"] = avatar
        elif s in room.get("invites", {}):
            seats[s] = {
                "name": "待加入",
                "human": True,
                "reserved": True,
                "byCode": s in room.get("code_seats", {}),
                "ready": False,
            }
        elif offered is not None and models[s] not in offered:
            seats[s] = {"name": "待选形象", "human": False, "model": "", "avatar": "unassigned"}
        else:
            seats[s] = {
                "name": names[s],
                "human": False,
                "model": model_names.model_id(models[s]) if site_owner else _public_model(models[s]),
            }
            actor = cast.get("actors", {}).get(s) if cast else None
            if actor is None:
                actor = model_names.stand_in(models[s])
            if actor:
                seats[s]["avatar"] = actor
                if not site_owner:
                    seats[s]["model"] = actor
        seats[s]["position"] = getattr(game, "positions", {}).get(s, f"{len(seats)} 号")
        if m and m["id"] == _host(room):
            seats[s]["host"] = True
            if m.get("alias") and s == seat:
                seats[s]["alias"] = True
    data = {
        "id": room["id"],
        "code": room.get("code"),
        "game": room["game"],
        "title": game.title,
        "phase": room["phase"],
        "seats": seats,
        "me": seat,
        "owner": seat == _seat(room, _host(room)),
        "paused": room["paused"],
    }
    if room["phase"] != "lobby":
        data["match"] = _hash(room.get("matchTag", room["id"]))
    if room["phase"] == "finished":
        data["again"] = room.get("again", [])
    adapter = hooks(room)
    if hasattr(adapter, "options"):
        adapter.options(room, data)
    if data["owner"]:
        data["closeVersion"] = _close_version(room)
    if data["owner"] and room["paused"] and room.get("pause_reason"):
        data["pause_reason"] = room["pause_reason"]
    if room.get("replay_id"):
        data["replay_id"] = room["replay_id"]
    if room["phase"] == "lobby":
        data["ticket"] = room["ticket"]
        if data["owner"]:
            can_manage = site_owner and _host(room) == "owner"
            available = offered if offered is not None else _models(room)
            data.update(
                options=available if can_manage else _public_options(available),
                models=models if can_manage else {s: _public_model(k) for s, k in models.items()},
            )
            if room.get("code_seats"):
                data["canFill"] = all(room["models"][s] in available for s in room["code_seats"])
            data["invites"] = room.get("invites", {}).copy()
            data["sizes"] = game.sizes
            data["canManageModels"] = can_manage
            if offered and len(models) > 1:
                data["canMixModels"] = sum(not pricing.premium(k) for k in offered) >= 2
            host = os.environ.get("ORBIT_PUBLIC_HOST")
            if host:
                data["origin"] = "https://" + host
    else:
        # Render only the visible copy. The engine, AI and action keys keep
        # their compact identifiers, including when two models are identical.
        display = model_names.seat_text(names)
        tasks = _tasks(room) if not room["paused"] or hasattr(adapter, "live_view") else {}
        if hasattr(adapter, "live_view"):
            state = adapter.live_view(room, seat, tasks, names)
        else:
            state = game.view(room["state"], seat)
            state["log"] = [dict(row, text=display(row["text"])) for row in state["log"]]
        if not site_owner:
            # Older tables can have transport identifiers in embedded reports.
            for field in ("players", "log"):
                if field in state:
                    state[field] = public_records(state[field])
        data["state"] = state
        state["result"] = display(state["result"])
        if not room["paused"]:
            for slot, task in tasks.items():
                if task[0] == seat:
                    prompt = data["prompt"] = dict(
                        game.prompt(room["state"], task), ticket=room["ticket"] + slot
                    )
                    for key in ("title", "hint"):
                        if prompt.get(key):
                            prompt[key] = display(prompt[key])
                    prompt["choices"] = {
                        key: display(label) for key, label in prompt["choices"].items()
                    }
        if hasattr(adapter, "seat_controls"):
            adapter.seat_controls(room, data, seat, tasks, models, thinking)
    if data["owner"] and db is not None and (payer := pricing.payer(room)):
        if room["phase"] == "lobby":
            info = wallet.balance(db, payer)
            enabled = offered
            offers = pricing.menu(room, enabled, wallet.rules(db))
            keys = [*models.values(), *(room["models"][s] for s in room.get("code_seats", {}))]
            quote = wallet.quote(db, room, keys, info, int(time.time()))
            data.update(
                offers=offers, credit=dict(info, **quote),
                models={s: enabled.get(k, "需重选") if k else "" for s, k in models.items()},
                options={**data["options"], **{k: model_names.family(k) for k in offers}},
            )
        elif room.get("charge") == "metered":
            data.update(wallet.usage_view(db, payer, room["matchTag"]))
            for field in ("options", "models", "canManageModels"):
                data.pop(field, None)
        elif room.get("charge") and room["phase"] == "playing":
            data.update(wallet.hold_view(db, payer, room["id"], room["charge"], room.get("creditFailure")))
            # The signed-off roster is fixed, even during provider recovery.
            for field in ("options", "models", "canManageModels"):
                data.pop(field, None)
    if db is not None:
        safety.project(db, room, seat, data, live=True)
        consent.project(room, seat, data, db)
    # Public phase transitions can wake a poll. Individual sealed choices
    # within a phase must not change another seat's identifier.
    stamp = _hash(json.dumps(data, ensure_ascii=False))
    if stamp == seen:
        return {"unchanged": True}
    if room["phase"] == "lobby" and hasattr(game, "preview"):
        data["preview"] = game.preview(list(seats))
    if hasattr(adapter, "countdown"):
        adapter.countdown(room, data)
    data["stamp"] = stamp
    return data


def _record(db, room, timestamp):
    archive = ARCHIVES.get(room["game"])
    if archive and archive.should_save(room):
        seats = _view(room, _seat(room, _host(room)))["seats"] if room["state"]["result"] else None
        archive.save(db, room, timestamp, seats)


def import_finished(db):
    """Archive pre-upgrade results before a room expires or gets reused."""
    for archive in ARCHIVES.values():
        archive.initialize(db)
    for timestamp, raw in db.execute(
        """SELECT updated,data FROM rooms WHERE json_extract(data,'$.phase')='finished'
        AND json_extract(data,'$.replay_id') IS NULL"""
    ).fetchall():
        room = json.loads(raw)
        if room["game"] not in ARCHIVES:
            continue
        _record(db, room, timestamp)
        db.execute(
            "UPDATE rooms SET data=? WHERE id=? AND data=?",
            (json.dumps(room, ensure_ascii=False), room["id"], raw),
        )


class Rooms:
    def __init__(self, filename, meter=None, pace=1.1):
        self.lock = threading.Lock()
        self.credit_gate = usage.Gate(self)
        self.meter = meter
        self.pace = pace
        self.workers = set()
        self._threads = set()
        self._closing = False
        self.directory = RoomDirectory()
        self._polls = {}
        self._poll_revision = None
        self.discussing = {}
        self.visitors = room_social.Visitors()
        self.speakers = {}
        self.code_failures = {}
        self._feedback_salt = secrets.token_hex(16)
        self.code_window = time.monotonic()
        self.db = sqlite3.connect(filename, check_same_thread=False)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, updated INTEGER, data TEXT)"
        )
        wallet.initialize(self.db)
        safety.initialize(self.db)
        self._next_cleanup = 0
        with self.db:
            consent.initialize(self.db)
            self.db.execute("""CREATE TABLE IF NOT EXISTS room_preferences (
                account TEXT, game TEXT, setup TEXT, PRIMARY KEY(account, game))""")
            import_finished(self.db)
            self.expire(time.time())
            prune(self.db)
            room_value.initialize(self.db, ARCHIVES)
            existing = self._all()
            # Legacy rooms did not record creation or completion. Only archived
            # results have a reliable end time; updated also changes on votes.
            for game, archive in ARCHIVES.items():
                legacy = {r["id"]: r for r in existing if r["game"] == game and "created_at" not in r}
                if not legacy:
                    continue
                for rid, ended in self.db.execute(
                    f"""SELECT json_extract(audience,'$.id'), max(json_extract(header,'$.created'))
                        FROM {archive.REPLAY_TABLE} GROUP BY json_extract(audience,'$.id')"""
                ):
                    if rid in legacy:
                        r = legacy[rid]
                        r.setdefault("finished_at" if r["phase"] == "finished" else "last_ended_at", ended)
            taken = {r["code"] for r in existing if r.get("code")}
            for room in existing:
                changed = "created_at" not in room
                if changed:
                    room["created_at"] = None
                    if room["phase"] == "finished":
                        room.setdefault("finished_at", None)
                if not room.get("code"):
                    code = _legacy_code(room["id"])
                    room["code"] = code if code not in taken else _new_code(taken)
                    taken.add(room["code"])
                    changed = True
                # Council workers resume only when a seated player returns, never on startup.
                if room["phase"] == "playing" and not hasattr(hooks(room), "on_return"):
                    room["paused"] = True
                    if room.get("charge") and room["charge"] != "metered":
                        room["creditFailure"] = True
                    changed = True
                if changed:
                    self.db.execute(
                        "UPDATE rooms SET data=? WHERE id=?",
                        (json.dumps(room), room["id"]),
                    )
            self.db.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS room_codes ON rooms(json_extract(data, '$.code'))"
            )

    def expire(self, now):
        if now >= self._next_cleanup:
            safety.clean(self.db, int(now))
            self._next_cleanup = now + 3600
        for (raw,) in self.db.execute(
            "SELECT data FROM rooms WHERE updated < ? AND json_extract(data,'$.charge') IS NOT NULL",
            (now - TTL,),
        ).fetchall():
            wallet.settle(self.db, json.loads(raw), int(now))
        return self.db.execute("DELETE FROM rooms WHERE updated < ?", (now - TTL,)).rowcount

    def _all(self):
        return [
            room
            for row in self.db.execute(
                "SELECT data FROM rooms WHERE updated >= ? ORDER BY updated DESC",
                (time.time() - TTL,),
            )
            if (room := json.loads(row[0]))["game"] in GAMES
        ]

    def _headers(self):
        return self.directory.read(self.db, time.time() - TTL)

    def _poll_key(self, room, seat, member, avatars):
        # These inputs can change without a room database write.
        options = None
        if room["members"][seat]["id"] == "owner" and (
            room["phase"] == "lobby" or room["paused"] or getattr(hooks(room), "live_models", False)
        ):
            options = _models(room), os.environ.get("ORBIT_PUBLIC_HOST")
        if room["phase"] == "lobby" and room["members"][seat]["id"] == _host(room) and pricing.payer(room):
            options = (_models(room), wallet.balance(self.db, pricing.payer(room)),
                       budget.blocked(self.db, int(time.time())), wallet.rules(self.db),
                       wallet.spent_today(self.db, int(time.time())))
        if room.get("charge") and (room["paused"] or room["charge"] == "metered") and room["members"][seat]["id"] == _host(room):
            options = wallet.hold_view(self.db, pricing.payer(room), room["id"], room["charge"], True)
        return (member and (member["name"], member["avatar"]), avatars, options,
                self.speakers.get(room["id"]), room["id"] in self.workers)

    def _unchanged(self, rid, request, actor, member, avatars_for, seen, available):
        # Under the room lock. Keep only membership and per-seat stamps, never a
        # player's projection, prompts, capabilities, or the full board.
        current = revision(self.db)
        if current != self._poll_revision:
            self._polls.clear()
            self._poll_revision = current
        cached = self._polls.get(rid)
        if not cached or not seen:
            return False
        room, expires, stamps = cached
        if room["game"] not in available:
            raise GameUnavailable
        if time.time() > expires:
            return False
        seat = _seat(room, self._identity(request, room, actor))
        if not seat or seat not in stamps or stamps[seat][0] != seen:
            return False
        avatars = avatars_for(_accounts(room).values()) if avatars_for else {}
        return self._poll_key(room, seat, member, avatars) == stamps[seat][1]

    def _load(self, rid, *, polling=False):
        row = self.db.execute(
            "SELECT data,updated FROM rooms WHERE id=? AND updated >= ?",
            (rid, time.time() - TTL),
        ).fetchone()
        if not row:
            return None
        room = json.loads(row[0])
        if room["game"] not in GAMES:
            return None
        if room["phase"] == "lobby":
            _clear_legacy_seats(room)
        if polling and rid not in self._polls and len(self._polls) < MAX_ROOMS:
            meta = {k: room[k] for k in ("id", "phase", "paused", "creator", "manager", "game", "charge") if k in room}
            meta["members"] = {s: {"id": m["id"]} for s, m in room["members"].items()}
            self._polls[rid] = meta, row[1] + TTL, {}
        if room["phase"] == "playing" and hasattr(hooks(room), "on_load"):
            hooks(room).on_load(room, room["state"])
        return room

    def _save(self, room, *, discard=False):
        # Optional game effects must never delay accepting a move or end up in
        # SQLite. Start only after a successful commit, on a managed thread.
        consent.invalidate(room)
        effect = room.pop("_after_commit", None)
        with self.db:
            now = time.time()
            expired = self.expire(now)
            if ending := room.pop("_ending", None):
                wallet.settle(self.db, ending, int(now))
            if "_reserve" in room:
                wallet.reserve(self.db, room, _desk(room).values(), room.pop("_reserve"), int(now))
            if room.get("charge") == "metered" and room["phase"] == "playing":
                if error := usage.reason(self.db, room, int(now)):
                    room.update(paused=True, pause_reason=error)
            elif room.get("charge") and room["phase"] == "playing" and room["paused"]:
                room["creditFailure"] = True
            if room["phase"] == "finished":
                wallet.settle(self.db, room, int(now))
                room.setdefault("finished_at", int(now))
                room_value.finish(self.db, room, now)
            _record(self.db, room, now)
            self.db.execute(
                "INSERT INTO rooms VALUES (?,?,?) ON CONFLICT(id) DO UPDATE "
                "SET updated=excluded.updated, data=excluded.data",
                (room["id"], time.time(), json.dumps(room, ensure_ascii=False)),
            )
            if expired or discard:
                prune(self.db)
        if effect:
            self._spawn(effect, self, room)
        self._wake(room)

    def _spawn(self, target, *args):
        """Called under the room lock. Keep SQLite open until the last reply."""
        if self._closing:
            return

        def run():
            try:
                target(*args)
            finally:
                with self.lock:
                    self._threads.discard(threading.current_thread())

        thread = threading.Thread(target=run, daemon=True)
        self._threads.add(thread)
        thread.start()

    def close(self):
        with self.lock:
            self._closing = True
            pending = list(self._threads)
        for thread in pending:
            thread.join()
        self.db.close()

    def _wake(self, room):
        rid = room["id"]
        if rid in self.workers or room["paused"] or consent.pending(room, self.db):
            return
        if _pending_work(room) or any(t[0] not in room["members"] for t in _tasks(room).values()):
            self.workers.add(rid)
            self._spawn(self._run, rid)

    def audit_replays(self):
        """Only private replay numbers and hashed match keys leave the room store."""
        with self.lock:
            refs = {}
            if "junqi" in ARCHIVES:
                refs.update({("junqi", _hash(tag)): -mid for mid, tag in self.db.execute(
                    "SELECT id,json_extract(audience,'$.matchTag') FROM junqi_replays"
                ) if tag})
            if "mafia" in ARCHIVES:
                refs.update({("mafia", key): -mid for mid, key in self.db.execute(
                    "SELECT id,trace_key FROM mafia_replays WHERE trace_key IS NOT NULL"
                )})
            return refs

    def meter_credit(self, room, model, row):
        if room.get("charge") and model != "local":
            with self.lock, self.db:
                for entry in (*row.get("attempts", ()), row):
                    if not entry.get("forced") and entry.get("failed") != "展示结束，保留未读":
                        wallet.meter(self.db, room, model, entry)

    def _bot(self, room, task, models, **options):
        model = models[task[0]]
        adapter = hooks(room)
        if room.get("charge") and model != room["models"][task[0]]:
            raise _RoomPause("本局已锁定阵容，请恢复原模型后继续")
        if model not in _models(room):
            if hasattr(adapter, "disabled"):
                return adapter.disabled(room, task)
            raise ValueError("模型已停用")
        with consent.guard(self, room), metering.capture(self, room) as record:
            if hasattr(adapter, "bot"):
                answer, row = adapter.bot(self, room, task, models, **options)
            else:
                answer, row = GAMES[room["game"]].bot(room["state"], task, models, **options)
            if row and record:
                record(model, row)
        if row and task[1] != "debrief":
            room_value.record(self, room, model, row)
        if row and model != "local" and self.meter:
            for entry in (*row.get("attempts", ()), row):
                try:
                    with usage_audit.room_scope(room.get("matchTag")):
                        self.meter(room["game"], model, entry)
                except sqlite3.Error:
                    if not getattr(adapter, "continue_on_meter_error", False):
                        raise
                    log.warning("Room usage write failed (%s)", room["game"])
        return answer, row

    def _turn(self, room, jobs, slot, task):
        adapter = hooks(room)
        models = _desk(room)
        if hasattr(adapter, "run_batch") and adapter.run_batch(self, room, jobs, models, task):
            return
        then = time.monotonic()
        after_settle = None
        if hasattr(adapter, "decide_turn"):
            decision = adapter.decide_turn(self, room, task, models)
            if decision is None:  # The adapter observed a stale assignment.
                return
            answer, after_settle = decision
        else:
            answer, row = self._bot(room, task, models)
            if row and models[task[0]] != "local" and row.get("failed"):
                raise ValueError("模型未返回合法行动")
        if task[1] in GAMES[room["game"]].paced:
            time.sleep(max(0, self.pace - (time.monotonic() - then)))
        with self.lock:
            latest = self._load(room["id"])
            if not latest or latest["ticket"] != room["ticket"]:
                return
            latest["answers"][slot] = answer
            _settle(latest)
            if after_settle:
                after_settle(latest)
            self._save(latest)

    def _run(self, rid):
        """One writer per table. Polls and player submissions never wait for model I/O."""
        room = None
        try:
            while True:
                with self.lock:
                    room = None if self._closing else self._load(rid)
                    if not room or room["paused"] or consent.pending(room, self.db):
                        self.workers.discard(rid)
                        return
                    jobs = _tasks(room)
                    job = next(((k, t) for k, t in jobs.items() if t[0] not in room["members"]), None)
                    if not job and not _pending_work(room):
                        self.workers.discard(rid)
                        return
                if job:
                    self._turn(room, jobs, *job)
                else:
                    hooks(room).run_pending(self, room)
        except Exception as exc:  # noqa: BLE001 - pause on any adapter failure
            log.warning("Room paused (%s)", type(exc).__name__)
            with self.lock:
                self.workers.discard(rid)
                latest = self._load(rid)
                if latest:
                    if not room or latest["ticket"] == room["ticket"]:
                        latest["paused"] = True
                        if isinstance(exc, _RoomPause):
                            latest["pause_reason"] = str(exc)
                    self._save(latest)

    def _create(self, body, actor, member, existing=None):
        key, size = body.get("game"), body.get("size")
        if (
            not isinstance(key, str)
            or key not in GAMES
            or type(size) is not int
            or size not in GAMES[key].sizes
        ):
            raise ValueError("请选择有效的游戏和人数")
        if existing is None:
            existing = self._headers()
        mine = [r for r in existing if r.get("creator", "owner") == actor]
        if len(mine) >= MAX_ROOMS or (actor != "owner" and len(existing) >= MAX_ROOMS * 4):
            raise ValueError("房间数量已达上限，请稍后重试或解散闲置房间")
        host = {"id": "owner", "name": member["name"] if member else _name(body)}
        prompt_guard.require_name(host["name"])
        if member:
            host["avatar"] = member["avatar"]
        room = {
            "id": secrets.token_urlsafe(12),
            "created_at": int(time.time()),
            "code": _new_code({r["code"] for r in existing if r.get("code")}),
            "game": key,
            "ticket": _new_ticket(),
            "creator": actor,
            "members": {"A": host},
        }
        room["models"] = dict.fromkeys(string.ascii_uppercase[:size], _default_model(room))
        _lobby(room)
        return room

    @staticmethod
    def _identity(request, room, actor):
        if actor and room.get("creator", "owner") == actor:
            return "owner"
        if actor and _seat(room, "player:" + actor):
            return "player:" + actor
        return _guest(request, request.server.access.cookie + "_room_" + room["id"])

    def room_history(self, game, request, actor, mid=None, turn=None, *, review=False):
        # A visitor without a user or seat cannot match any private replay.
        if mid is None and not actor and request.server.access.cookie + "_room_" not in request.headers.get("Cookie", ""):
            return []
        archive = ARCHIVES[game]

        participants = viewer = None

        def participant(audience):
            nonlocal participants, viewer
            participants = audience
            viewer = _seat(audience, self._identity(request, audience, actor))
            return viewer

        with self.lock:
            if mid is None:
                items = archive.listing(self.db, participant)
                if actor != "owner":
                    # Headers may have been written from the site owner's seat,
                    # including before public actor IDs were introduced.
                    items = public_records(items)
                    for item in items:
                        item["config"]["models"] = {s: "真人" if p["human"] else p["model"]
                                                   for s, p in item["roomSeats"].items()}
                return items
            frame = archive.frame(self.db, participant, mid, turn, review=review, owner=actor == "owner")
            if participants and viewer:
                safety.project(self.db, participants, viewer, frame)
            return frame if actor == "owner" else public_records(frame)

    def _usage(self, game, request, actor, body):
        # Live and archived receipts require the same participant check.
        # Only the game adapter knows the receipt format.
        archive = ARCHIVES[game]
        mid = body.get("replay")
        replay = type(mid) is int and -(2**63) < mid < 0
        if replay:
            row = self.db.execute(f"SELECT audience FROM {archive.REPLAY_TABLE} WHERE id=?", (-mid,)).fetchone()
            audience = json.loads(row[0]) if row else None
        else:
            rid = body.get("id")
            audience = self._load(rid) if isinstance(rid, str) else None
            if (not audience or audience["game"] != game or not audience.get("matchTag")
                    or body.get("match") != _hash(audience["matchTag"])):
                raise PermissionError
        if not audience or not _seat(audience, self._identity(request, audience, actor)):
            raise PermissionError
        return archive.read_usage(self.db, audience, body.get("seq"), actor == "owner", replay=replay)

    def joined(self, request, game=None, actor=None):
        return next(iter(self.joined_rooms(request, game, actor).values()), None)

    def _memberships(self, request, actor, game=None):
        if not actor and request.server.access.cookie + "_room_" not in request.headers.get("Cookie", ""):
            return
        for room in self._headers():
            if game and room["game"] != game:
                continue
            identity = self._identity(request, room, actor)
            if _seat(room, identity):
                yield room, identity

    def joined_rooms(self, request, game=None, actor=None):
        result = {}
        with self.lock:
            for room, _ in self._memberships(request, actor, game):
                result.setdefault(room["game"], room["id"])
        return result

    def _index(self, request, actor, avatars_for=None, *, available=GAMES):
        hosts = []
        records = []
        for r, identity in self._memberships(request, actor):
            if r["game"] not in available:
                continue
            hosts.append(r["account"])
            record = dict(r["row"], host=identity == _host(r))
            if record["host"]:
                record["closeVersion"] = r["version"]
                if r.get("heldPoints") and actor == pricing.payer(r):
                    record.update(wallet.hold_view(self.db, actor, r["id"], r["heldPoints"], r["refundable"]))
            records.append(record)
        if avatars_for and hosts:
            avatars = avatars_for({account for account in hosts if account})
            for record, account in zip(records, hosts):
                record["hostAvatar"] = avatars.get(account, record["hostAvatar"])
        return {
            "owner": bool(actor),
            "games": game_options(available),
            "rooms": records,
            "previous": {game: len(json.loads(setup)["models"]) for game, setup in self.db.execute(
                "SELECT game,setup FROM room_preferences WHERE account=?", (actor,)
            ) if game in available} if actor else {},
        }

    def _lookup_code(self, request, actor, code, *, watch=False):
        # Only count misses. A group of players sharing a connection may all
        # look up the same valid room, then confirm their seats together.
        if time.monotonic() - self.code_window >= 60:
            self.code_window = time.monotonic()
            self.code_failures.clear()
        ip = getattr(request, "client_address", ("local",))[0]
        if getattr(request.server.access, "edge_key", None):
            ip = request.headers.get("X-Real-IP", ip)
        if self.code_failures.get(ip, 0) >= 10:
            raise ValueError("尝试次数过多，请稍后再试")
        if not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code):
            raise ValueError("请输入六位房间号")
        row = self.db.execute(
            "SELECT id FROM rooms WHERE json_extract(data, '$.code')=? AND updated>=?",
            (code, time.time() - TTL),
        ).fetchone()
        room = self._load(row[0]) if row else None
        if room:
            if _seat(room, self._identity(request, room, actor)):
                return room, None
            safety.check_join(self.db, actor, room)
            if watch and room["phase"] != "finished":
                return room, {}
            if room["phase"] == "lobby":
                seats = {s: _hash(token) for s, token in room.get("invites", {}).items()
                         if s in room.get("code_seats", {}) and s not in room["members"]}
                if seats:
                    return room, seats
        self.code_failures[ip] = self.code_failures.get(ip, 0) + 1
        raise ValueError("房间号无效或暂无开放座位")

    def request(self, request, role, body, member=None, *, avatars_for=None):
        """The site role, player account and room capability are distinct."""
        action = body.get("action")
        if role == "deny":
            raise PermissionError
        actor = "owner" if role == "owner" else member["id"] if member else None
        available = GAMES if role == "owner" else PLAYER_GAMES

        def require_game(game):
            if isinstance(game, str) and game in GAMES and game not in available:
                raise GameUnavailable

        if action in ("index", "enter", "create", "quick"):
            require_game(body.get("game"))
        if action == "index" and not actor and body.get("game"):
            return {"owner": False, "joined": self.joined(request, body["game"])}, None
        with self.lock:
            if action == "submit_feedback":
                if actor:
                    sender = safety.account(actor)
                else:
                    # Group guest retries for throttling without storing the IP address.
                    ip = request.headers.get("X-Real-IP") if request.server.access.edge_key else None
                    sender = "g:" + _hash(self._feedback_salt + (ip or request.client_address[0]))
                name = member["name"] if member else "站长" if actor else ""
                return safety.submit_feedback(self.db, sender, name, body), None
            if action in ("reports", "review_report", "feedback_list", "resolve_feedback"):
                return safety.review(self.db, role, body), None
            if action in ("blocks", "unblock"):
                return safety.manage_blocks(self.db, actor, body), None
            if isinstance(action, str) and action in USAGE_ACTIONS:
                require_game(USAGE_ACTIONS[action])
                return self._usage(USAGE_ACTIONS[action], request, actor, body), None
            if action == "index":
                return self._index(request, actor, avatars_for, available=available), None
            if action == "watch_apply":
                room, offers = self._lookup_code(request, actor, body.get("code"), watch=True)
                require_game(room["game"])
                if offers is None:
                    raise ValueError("已入座，请直接返回房间")
                name = _name(body)
                if any(name.casefold() == m["name"].casefold() for m in room["members"].values()):
                    raise ValueError("昵称已经有人用了")
                return self.visitors.apply(room, name), None
            if action == "watch":
                rid = self.visitors.watch(body.get("pass"), body.get("leave") is True)
                if not rid:
                    return {"waiting": True}, None
                room = self._load(rid)
                if not room:
                    raise PermissionError
                require_game(room["game"])
                return room_social.public_table(room, GAMES[room["game"]], _desk(room)), None
            if action == "lookup" or (action == "join" and "code" in body):
                room, offers = self._lookup_code(request, actor, body.get("code"))
                require_game(room["game"])
                if offers is None:
                    return {"id": room["id"], "game": room["game"]}, None
                if action == "lookup":
                    game = GAMES[room["game"]]
                    positions = getattr(game, "positions", {})
                    return {
                        "title": game.title,
                        "host": room["members"][_seat(room, _host(room))]["name"],
                        "nickname": member["name"] if member else "",
                        "choices": [
                            {"seat": s, "position": positions.get(s, f"{i} 号"), "offer": offers[s]}
                            for i, s in enumerate(room["models"], 1) if s in offers
                        ],
                    }, None
                # Recheck the specific reservation under the same lock as join.
                # Never hand out a seat link or trust a client-supplied room id.
                seat = body.get("seat")
                if not isinstance(seat, str) or seat not in offers or body.get("offer") != offers[seat]:
                    raise ValueError("座位已变化，请重新选择")
                body = dict(body, id=room["id"], invite=room["invites"][seat])
            if action == "enter":
                # Resolve and create under the same lock, including double clicks
                # from two tabs. An invite still goes through read / join by id.
                game = body.get("game")
                if not isinstance(game, str) or game not in GAMES:
                    raise ValueError("请选择有效的游戏")
                if not actor and request.server.access.cookie + "_room_" not in request.headers.get("Cookie", ""):
                    return {"joined": None}, None
                existing = self._headers()
                matches = [r["id"] for r in existing if r["game"] == game
                           and _seat(r, self._identity(request, r, actor))]
                if len(matches) > 1:
                    return {"choose": True}, None
                rid = matches[0] if matches else None
                if not rid and not actor:
                    return {"joined": None}, None
                if not rid:
                    defaults = {"game": game, "size": GAMES[game].sizes[0], "name": "房主"}
                    room = self._create(defaults, actor, member, existing)
                    self._save(room)
                    return _view(room, "A", db=self.db), None
                action, body = "read", {"id": rid}
            if action in ("create", "quick"):
                if not actor:
                    raise PermissionError
                room = self._create(body, actor, member)
                if action == "quick":
                    saved = self.db.execute(
                        "SELECT setup FROM room_preferences WHERE account=? AND game=?", (actor, room["game"])
                    ).fetchone()
                    if not saved:
                        raise ValueError("暂无上局设置")
                    setup = json.loads(saved[0])
                    host = setup.pop("host", "A")
                    room.update(setup)
                    room["members"][host] = room["members"].pop("A")
                    _clear_legacy_seats(room)
                    if (not _public_lineup(room) or not _desk(room)) and not consent.pending(room, self.db):
                        self._edit(room, host, "start", {})
                self._save(room)
                return _view(room, _seat(room, "owner"), db=self.db), None
            rid = body.get("id")
            if not isinstance(rid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16}", rid):
                raise PermissionError
            if action == "read" and self._unchanged(rid, request, actor, member, avatars_for, body.get("seen"), available):
                return {"unchanged": True}, None
            room = self._load(rid, polling=action == "read")
            if not room:
                raise RoomAccessError("room_unavailable")
            require_game(room["game"])
            access = request.server.access
            key = access.cookie + "_room_" + rid
            identity = self._identity(request, room, actor)
            if identity != _host(room) and action not in (
                "report",
                "ai_consent",
                "block",
                "social",
                "again",
                "raise",
                "explode",
                "withdraw",
                "discuss",
                "discussion",
                "read",
                "join",
                "ready",
                "leave",
                "act",
                "mark",
                *getattr(hooks(room), "seat_actions", ()),
            ):
                raise PermissionError
            seat = _seat(room, identity)
            if action in ("reset", "close", "rematch") and body.get("closeVersion") != _close_version(room):
                raise ValueError("房间状态已变化，请重新确认")
            if seat and action == "social":
                status = self.visitors.status(room, identity, identity == _host(room), body)
                if hasattr(hooks(room), "message_count") and room["phase"] == "finished" and room.get("replay_id"):
                    status["messages"] = hooks(room).message_count(self.db, room["replay_id"])
                return status, None
            if not seat and action not in ("read", "join"):
                raise RoomAccessError("seat_required" if actor or identity else "session_required")
            if action == "ai_consent":
                with self.db:
                    consent.decide(room, seat, body, self.db)
                    self._save(room)
                return _view(room, seat, avatars_for=avatars_for, db=self.db), None
            if action in ("discuss", "resume", "junqi_chat", "act") and consent.pending(room, self.db):
                raise ValueError(consent.WAIT)
            if action in ("report", "block"):
                return safety.act(self.db, room, seat, body), None
            if action in ("discuss", "junqi_chat", "rename"):
                safety.check_speech(self.db, room, seat)
            match_actions = ("again", "raise", "explode", "withdraw", "discuss", "discussion",
                             *getattr(hooks(room), "match_actions", ()))
            if action in match_actions and (
                    room["phase"] == "lobby"
                    or body.get("match") != _hash(room.get("matchTag", rid))):
                raise ValueError("对局已变化，请刷新")
            if action in ("discussion", "discuss"):
                if not hasattr(hooks(room), "discussion") or room["phase"] != "finished" or not room.get("replay_id"):
                    raise ValueError("本局尚未结束")
                result = hooks(room).discussion(self, room, seat, body)
                return safety.project(self.db, room, seat, result), None
            cookie = None
            # Older tables were created before the host had a game profile.
            # Upgrade the placeholder once, without changing a chosen room name,
            # a seat, a pending action ticket or any archived game.
            if (identity == "owner" and seat and member and room["phase"] != "finished"
                    and "_cast" not in (room.get("state") or {})):
                host = room["members"][seat]
                if (host["name"] == "房主" and not host.get("alias") and member["name"] != "房主"
                        and not prompt_guard.suspicious(member["name"], nickname=True)
                        and not moderation.inappropriate(member["name"])
                        and not any(m["name"].casefold() == member["name"].casefold()
                                    for m in room["members"].values())):
                    host.update(name=member["name"], avatar=member["avatar"])
                    if action in ("read", "join"):
                        self._save(room)
            if action in ("read", "join") and not seat:
                invite = body.get("invite")
                if not isinstance(invite, str):
                    raise RoomAccessError("seat_required" if actor or identity else "session_required")
                if room["phase"] != "lobby":
                    raise RoomAccessError("invite_invalid")
                game = GAMES[room["game"]]
                # Each invitation grants one chair. Only saved pre-migration
                # lobbies can have a previously issued, unbound invitation.
                seat = next(
                    (
                        s
                        for s, token in room.get("invites", {}).items()
                        if secrets.compare_digest(token.encode(), invite.encode())
                    ),
                    None,
                )
                if (
                    not seat
                    and not hasattr(game, "positions")
                    and room.get("invite")
                    and secrets.compare_digest(room["invite"].encode(), invite.encode())
                ):
                    seat = next(iter(_desk(room)), None)
                if (
                    not seat
                    or seat in room["members"]
                    or body.get("seat", seat) != seat
                ):
                    raise RoomAccessError("invite_invalid")
                safety.check_join(self.db, actor, room)
                if action == "read":
                    view = _view(room, seat, avatars_for=avatars_for)
                    return {
                        "invited": True,
                        **({k: view[k] for k in ("lineup", "free_interruption", "script") if k in view}),
                        "nickname": member["name"] if member else "",
                        "game": room["game"],
                        "title": game.title,
                        "size": len(room["models"]),
                        "host": room["members"][_seat(room, _host(room))]["name"],
                        "seat": seat,
                        "position": view["seats"][seat]["position"],
                        "seats": view["seats"],
                        **({"preview": view["preview"]} if "preview" in view else {}),
                    }, None
                name = (
                    member["name"] if member and not body.get("name") else _name(body)
                )
                prompt_guard.require_name(name)
                if any(
                    m["name"].casefold() == name.casefold()
                    for m in room["members"].values()
                ):
                    raise ValueError("昵称已经有人用了")
                room.get("invites", {}).pop(seat, None)
                room.get("code_seats", {}).pop(seat, None)
                if actor:
                    identity = "owner" if actor == room.get("creator", "owner") else "player:" + actor
                else:
                    token = secrets.token_urlsafe(32)
                    cookie = f"{key}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={2 * TTL}"
                    if access.host:
                        cookie += "; Secure"
                    identity = _hash(token)
                room["members"][seat] = {"id": identity, "name": name, "ready": False}
                if member:
                    room["members"][seat]["avatar"] = member["avatar"]
                room["ticket"] = _new_ticket()
            elif not seat:
                raise PermissionError
            elif action in ("read", "join"):
                adapter = hooks(room)
                if action == "read" and room["phase"] == "playing":
                    if hasattr(adapter, "on_return"):
                        if not consent.pending(room, self.db):
                            adapter.on_return(self, room, identity)
                    elif rid not in self.workers and not room["paused"]:
                        # Consent may have been restored in a different room.
                        self._wake(room)
                avatars = avatars_for(_accounts(room).values()) if avatars_for else {}
                seen = body.get("seen") if action == "read" else None
                view = _view(room, seat, seen, db=self.db, avatars=avatars, thinking=self.speakers.get(rid))
                if action == "read" and rid in self._polls:
                    stamp = view.get("stamp", seen)
                    self._polls[rid][2][seat] = stamp, self._poll_key(room, seat, member, avatars)
                return view, None
            elif (action in ("close", "reset", "resume") and room.get("charge") == "metered"
                  and self.credit_gate.busy(room["matchTag"])):
                raise ValueError("模型调用正在结算，请稍后再试")
            elif action == "close":
                self.visitors.clear(rid)
                with self.db:
                    wallet.settle(self.db, room, int(time.time()))
                    self.db.execute("DELETE FROM rooms WHERE id=?", (rid,))
                    if room.get("capture") and room["phase"] != "finished":
                        prune(self.db)
                return {"left": True}, None
            elif action == "again" and room["phase"] == "finished" and seat != _seat(room, _host(room)):
                votes = room.setdefault("again", [])
                if body.get("ready") is True and seat not in votes:
                    votes.append(seat)
                elif body.get("ready") is False and seat in votes:
                    votes.remove(seat)
            elif action in ("reset", "rematch"):
                again = room.get("again", [])
                if action == "rematch" and (room["phase"] != "finished"
                        or set(room["members"]) - {seat} - set(again)):
                    raise ValueError("请等好友确认再来一局")
                if room.get("charge"):
                    room["_ending"] = {k: room.get(k) for k in ("charge", "matchTag", "game", "phase", "creditFailure")}
                _lobby(room)
                room["ticket"] = _new_ticket()
                if action == "rematch":
                    for s in again:
                        room["members"][s]["ready"] = True
                    if not _public_lineup(room) or not _desk(room):
                        self._edit(room, seat, "start", {})
                self.visitors.clear(rid)
            elif action == "resume" and room["paused"]:
                if room.get("charge") == "metered":
                    if reason := usage.reason(self.db, room, int(time.time())):
                        raise ValueError(reason)
                elif room.get("charge"):
                    if room.get("creditRetries", 0) >= 3:
                        raise ValueError("本局已恢复三次，请返回选人退回积分")
                    room["creditRetries"] = room.get("creditRetries", 0) + 1
                if hasattr(hooks(room), "validate_resume"):
                    hooks(room).validate_resume(room)
                room["paused"] = False
                room.pop("creditFailure", None)
                room.pop("pause_reason", None)
            elif room["phase"] == "lobby":
                if body.get("ticket") != room["ticket"]:
                    raise ValueError("座位已变化，请确认最新房间")
                if action == "model" and (payer := pricing.payer(room)):
                    body = dict(body, model=pricing.selected(room, body.get("model"), wallet.balance(self.db, payer)["pro"]))
                self._edit(room, seat, action, body)
                seat = _seat(room, identity)
                room["ticket"] = _new_ticket()
                if action == "leave":
                    self._save(room)
                    return {"left": True}, None
            elif room["phase"] == "playing" and action in getattr(hooks(room), "play_actions", {}):
                if action == "model" and room.get("charge"):
                    raise ValueError("本局已锁定阵容")
                hooks(room).play_actions[action](room, seat, body)
            elif action == "act" and not room["paused"]:
                self._act(room, seat, body)
            else:
                raise ValueError("当前阶段不能执行该操作")
            if action in ("start", "rematch") and identity == "owner":
                # Store only the last lineup, never invitations, names or credentials.
                setup = {k: room[k] for k in ("models", "lineup", "script") if k in room}
                models = _desk(room)
                setup.update(host=seat, models={s: models.get(s, _default_model(room)) for s in room["models"]})
                self.db.execute("INSERT OR REPLACE INTO room_preferences VALUES (?,?,?)",
                                (actor, room["game"], json.dumps(setup)))
            self._save(room, discard=action == "reset" and room["game"] in ARCHIVES)
            return _view(room, seat, avatars_for=avatars_for, db=self.db), cookie

    def _edit(self, room, seat, action, body):
        members = room["members"]
        target = body.get("seat")
        host = _seat(room, _host(room))
        adapter = hooks(room)
        if action == "ready" and seat != host and type(body.get("ready")) is bool:
            members[seat]["ready"] = body["ready"]
        elif action == "leave" and seat != host:
            del members[seat]
        elif action == "rename" and (seat == host or action in getattr(adapter, "seat_actions", ())):
            name = _name(body)
            if any(
                m["name"].casefold() == name.casefold()
                for s, m in members.items()
                if s != seat
            ):
                raise ValueError("昵称已经有人用了")
            members[seat].update(name=name, alias=True)
        elif action == "size":
            size = body.get("size")
            if type(size) is not int or size not in GAMES[room["game"]].sizes:
                raise ValueError("请选择有效人数")
            seats = string.ascii_uppercase[:size]
            if (members.keys() | room.get("invites", {}).keys()) - set(seats):
                raise ValueError("请先换座、移出玩家或取消对应座位的邀请")
            if size != len(room["models"]):
                room.pop("lineup", None)
                room["models"] = {s: room["models"].get(s, _default_model(room)) for s in seats}
                _unready(room)
        elif action in getattr(adapter, "member_lobby_actions", {}):
            if adapter.member_lobby_actions[action](room, seat, body):
                _unready(room)
        elif seat == host and action in getattr(adapter, "lobby_actions", {}):
            if adapter.lobby_actions[action](room, body):
                _unready(room)
        elif action == "swap" and seat == host:
            if not isinstance(target, str) or target not in _desk(room):
                raise ValueError("只能与 AI 换座")
            members[target] = members.pop(seat)
            models = room["models"]
            models[seat], models[target] = models[target], models[seat]
            _unready(room)
        elif action == "transfer" and seat == host:
            if not isinstance(target, str) or target not in members or target == host:
                raise ValueError("请选择已入座的好友")
            # Management follows the new host. Account access, billing and
            # archived replay membership always follow the original identities.
            room["manager"] = members[target]["id"]
            members[target]["ready"] = True
            default = _default_model(room)
            if any(key != default for key in room["models"].values()):
                room["models"] = dict.fromkeys(room["models"], default)
                _unready(room)
        elif action == "openSeats":
            count = body.get("count")
            current = list(room.get("code_seats", {}))
            available = list(_desk(room))
            if type(count) is not int or not 0 <= count <= len(available) + len(current):
                raise ValueError("请确认可邀请人数")
            for s in current[count:]:
                self._edit(room, seat, "cancel_invite", {"seat": s})
            for s in available[:max(0, count - len(current))]:
                self._edit(room, seat, "reserve", {"seat": s, "byCode": True})
        elif action == "reserve":
            if (
                not isinstance(target, str)
                or target not in room["models"]
                or target in members
            ):
                raise ValueError("请选择空闲席位")
            room["invite"] = ""
            room.setdefault("invites", {})[target] = secrets.token_urlsafe(32)
            if body.get("byCode") is True:
                room.setdefault("code_seats", {})[target] = True
            else:
                room.get("code_seats", {}).pop(target, None)
        elif (
            action == "cancel_invite"
            and isinstance(target, str)
            and target in room.get("invites", {})
        ):
            del room["invites"][target]
            room.get("code_seats", {}).pop(target, None)
        elif action == "remove" and target in members and target != host:
            del members[target]
            room["invite"] = ""
        elif action == "mix_models" and pricing.payer(room) and target in _desk(room):
            # Only the current public basic roster can be mixed. Invitations
            # and human seats are never replaced, even when the room is full.
            pool = [k for k in pricing.routes(room) if not pricing.premium(k)]
            if len(pool) < 2:
                raise ValueError("请选择可用的模型")
            secrets.SystemRandom().shuffle(pool)
            for index, key in enumerate(_desk(room)):
                room["models"][key] = pool[index % len(pool)]
            _unready(room)
        elif (
            action == "model"
            and target in _desk(room)
            and body.get("model") in _models(room)
        ):
            targets = _desk(room) if body.get("all") is True else [target]
            if any(room["models"][s] != body["model"] for s in targets):
                for s in targets:
                    room["models"][s] = body["model"]
                _unready(room)
        elif action == "start":
            if body.get("fill") is True:
                for s in list(room.get("code_seats", {})):
                    self._edit(room, seat, "cancel_invite", {"seat": s})
            if room.get("invites") or not all(m["ready"] for m in members.values()):
                raise ValueError("请等好友准备好")
            if not all(_desk(room).values()):
                if _public_lineup(room):
                    raise ValueError("请选择 AI 形象或邀请真人")
                raise ValueError("请为每个 AI 席位选择大模型，或邀请真人入座")
            if not set(_desk(room).values()) <= _models(room).keys():
                raise ValueError("有模型已停用或首选已变化，请重新选择")
            if pricing.payer(room) and any("|" in k for k in _desk(room).values()):
                points = body.get("points")
                if type(points) is not int or points != 1 or type(body.get("rateVersion")) is not int:
                    raise ValueError("请刷新网页或更新客户端，确认按量计费后开局")
                room.update(charge="metered", _reserve=body["rateVersion"])
            if consent.pending(room, self.db):
                raise ValueError(consent.WAIT)
            game = GAMES[room["game"]]
            settings = adapter.settings(room) if hasattr(adapter, "settings") else {}
            room.update(
                phase="playing",
                started_at=int(time.time()),
                matchTag=_new_ticket(),
                invite="",
                state=game.begin(list(room["models"]), **settings),
            )
            if hasattr(adapter, "begin"):
                adapter.begin(room)
            _settle(room)
        else:
            raise ValueError("无效的房间操作")
        if room["phase"] == "lobby" and hasattr(adapter, "after_lobby_edit"):
            adapter.after_lobby_edit(room)

    def _act(self, room, seat, body):
        game = GAMES[room["game"]]
        for slot, task in _tasks(room).items():
            if task[0] == seat and body.get("ticket") == room["ticket"] + slot:
                prompt = game.prompt(room["state"], task)
                choice, text = body.get("choice", ""), body.get("text", "")
                if choice not in (prompt["choices"] or {"": ""}):
                    raise ValueError("请从可用行动中选择")
                if (
                    not isinstance(text, str)
                    or len(text) > prompt.get("limit", 0)
                    or not prompt_guard.printable_speech(text)
                    or (prompt.get("required") and not text.strip())
                ):
                    raise ValueError("发言为空、过长或含特殊字符")
                if text and not (room["game"] == "junqi" and task[1] == "deploy"):
                    safety.check_speech(self.db, room, seat)
                prompt_guard.require_text(text)
                room["answers"][slot] = game.human(
                    room["state"], task, choice, text.strip()
                )
                adapter = hooks(room)
                if hasattr(adapter, "annotate"):
                    adapter.annotate(room, slot, task, seat, text)
                _settle(room)
                return
        raise ValueError("这一步已经结束或还没轮到你")
