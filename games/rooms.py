"""Private multiplayer control plane. Game adapters never handle credentials or room policy."""

import contextlib
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import string
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.cookies import CookieError, SimpleCookie

from aiarena.models.catalog import MODELS
from aiarena.paths import database_path
from games import model_names, prompt_guard, room_social
from games.junqi import deployment, marks, replays
from games.junqi import room as junqi
from games.mafia import debrief, recovery
from games.mafia import replays as mafia_replays
from games.mafia import room as council
from games.mystery import room as mystery
from games.replay_cache import revision
from games.sanguo import room as sanguo
from games.tycoon import room as bay

GAMES = {"mafia": council, "mystery": mystery, "tycoon": bay, "junqi": junqi, "sanguo": sanguo}
TTL = 24 * 3600
MAX_ROOMS = 8
log = logging.getLogger(__name__)


class _RoomPause(ValueError):
    """A fixed message safe for the host. Never wrap a provider exception."""


def game_options():
    return {k: {"title": g.title, "sizes": g.sizes} for k, g in GAMES.items()}


def path():
    return database_path("rooms", "rooms.sqlite3")


def _name(body):
    name = body.get("name")
    if not isinstance(name, str) or not re.fullmatch(r"[\w.· -]{1,12}", name.strip()):
        raise ValueError("昵称限 1 至 12 个字，可用中文、字母或数字")
    prompt_guard.require_name(name.strip())
    return name.strip()


def _host(room):
    return room.get("manager", "owner")


def _models(room):
    if _host(room) != "owner" or room.get("creator", "owner") != "owner":
        return {"local": "本地策略"}
    return {"local": "本地策略", **{k: v for k, v in MODELS.copy().items() if "|" in k}}


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _guest(request, cookie):
    try:
        item = SimpleCookie(request.headers.get("Cookie", "")).get(cookie)
        if item and re.fullmatch(r"[a-zA-Z0-9_-]{43}", item.value):
            return _hash(item.value)
    except CookieError:
        pass
    return ""


def _desk(room):
    return {
        s: model
        for s, model in room["models"].items()
        if s not in room["members"] and s not in room.get("invites", {})
    }


def _floor_id(state):
    return _hash(json.dumps([state["day"], state.get("pk"), state.get("election")]))


def _seat(room, identity):
    return next((s for s, m in room["members"].items() if m["id"] == identity), None)


def _tasks(room):
    if room["phase"] != "playing":
        return {}
    if room["game"] == "mafia":
        council.reopen(room["state"], room["answers"])
    return GAMES[room["game"]].pending(room["state"], room["answers"])


def _repair_ticket(room):
    # A model change invalidates other pickers, never a human's open action.
    return _hash(room["ticket"] + json.dumps(room.get("model_changes", {}), sort_keys=True))


def _same_assignment(before, after, seat):
    return before.get("model_changes", {}).get(seat) == after.get("model_changes", {}).get(seat)


def _new_ticket():
    return secrets.token_urlsafe(12)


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


def _close_version(room):
    # Closing from a stale lobby must not end a different match. Ordinary
    # turns within a live match should not invalidate the host's confirmation.
    tag = room.get("matchTag", room["id"]) if room["phase"] == "playing" else room["ticket"]
    return _hash(room["phase"] + ":" + tag)


def _unready(room):
    for member in room["members"].values():
        member["ready"] = member["id"] == _host(room)


def _lobby(room):
    room.pop("junqi_reaction", None)
    room.pop("matchTag", None)
    room.pop("model_changes", None)
    room.pop("again", None)
    room.pop("deployments", None)
    room.pop("pause_reason", None)
    room.pop("listen_until", None)
    room.pop("capture", None)
    room.pop("replay_id", None)
    room.pop("council_turns", None)
    room.pop("council_activity", None)
    room.update(
        phase="lobby",
        invite="",
        invites={},
        code_seats={},
        state=None,
        answers={},
        paused=False,
    )
    _unready(room)


def _bind_council(room, state):
    if "_cast" not in state:
        humans = {s: p["name"] for s, p in room["members"].items()}
        state["_cast"] = council.identity.cast(state["seats"], _desk(room), humans)
        # Upgrade earlier speech once, including an unfinished listening window.
        for row in state["log"]:
            if row["type"] in ("speech", "whisper", "farewell"):
                council.identity.annotate(state, row)


def _enable_council(room, state):
    if not room.get("models"):
        return
    _bind_council(room, state)
    if state.get("_agency") or state.get("duel") or state["result"]:
        return
    council.forum.enable(state, _desk(room), room["members"])


def _settle(room, *, performance=None):
    """Resolve complete simultaneous decisions atomically. Never fill in a missing human."""
    game = GAMES[room["game"]]
    while room["phase"] == "playing" and not _tasks(room):
        if (game is junqi and room["state"]["phase"] == "play" and (
                performance is not None or
                (room.get("models") and any("|" in m for m in _desk(room).values())))):
            if performance is None:
                # Keep this move sealed until the worker returns. Replays then
                # contain one immutable frame, including the last move of a game.
                room["junqi_reaction"] = True
                return
            room.pop("junqi_reaction", None)
            state = game.resolve(room["state"], room["answers"], performance=performance)
        else:
            state = game.resolve(room["state"], room["answers"])
        # Upgrade existing tables only at a decision boundary, so partially
        # submitted legacy actions are always settled with their original rules.
        if game is council:
            _enable_council(room, state)
            mafia_replays.checkpoint(room, state)
        room.update(state=state, answers={}, ticket=_new_ticket())
        room.pop("deployments", None)
        room.pop("listen_until", None)
        if state["result"]:
            room["phase"] = "finished"
        elif game is council and any(t[1] == "listen" and t[0] in room["members"] for t in _tasks(room).values()):
            # Listening is optional. A human's actual speech, vote or role action never expires.
            called = state["log"][-1]
            personal = called["type"] == "speech" and any(
                s != called["seat"] and council.identity.addressed(called, s) for s in room["members"]
            )
            room["listen_until"] = time.time() + (9 if personal else 6)


def _accounts(room):
    return {
        s: room.get("creator", "owner") if m["id"] == "owner" else m["id"].removeprefix("player:")
        for s, m in room["members"].items()
        if m["id"] == "owner" or m["id"].startswith("player:")
    }


def _view(room, seat, seen=None, *, avatars_for=None, thinking=None, avatars=None):
    game = GAMES[room["game"]]
    models = _desk(room)
    names = {s: m["name"] for s, m in room["members"].items()}
    if game is council and room.get("state") and "_cast" in room["state"]:
        names = room["state"]["_cast"]["names"]
    else:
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
            seats[s] = {"name": m["name"], "human": True, "ready": m["ready"]}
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
        else:
            seats[s] = {
                "name": names[s],
                "human": False,
                "model": model_names.model_id(models[s]),
            }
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
    if game is mystery:
        data["script"] = room.get("script", mystery.scripts.DEFAULT)
    if data["owner"]:
        data["closeVersion"] = _close_version(room)
    if game is council:
        data["lineup"] = room.get("lineup") or council.lineup(len(seats))
        data["free_interruption"] = (council.e.free_interruption(state) if (state := room.get("state"))
                                     else False)
    if data["owner"] and room["paused"] and room.get("pause_reason"):
        data["pause_reason"] = room["pause_reason"]
    if room.get("replay_id"):
        data["replay_id"] = room["replay_id"]
    if room["phase"] == "lobby":
        data["ticket"] = room["ticket"]
        if data["owner"]:
            data.update(options=_models(room), models=models)
            data["invites"] = room.get("invites", {}).copy()
            data["sizes"] = game.sizes
            data["canManageModels"] = _host(room) == "owner" and room.get("creator", "owner") == "owner"
            host = os.environ.get("ORBIT_PUBLIC_HOST")
            if host:
                data["origin"] = "https://" + host
    else:
        # Render only the visible copy. The engine, AI and action keys keep
        # their compact identifiers, including when two models are identical.
        display = model_names.seat_text(names)
        tasks = _tasks(room) if not room["paused"] or game is council else {}
        if game is council:
            state = council.live_view(room["state"], seat, tasks, room["answers"])
            state["log"] = council.identity.display_log(state["log"], names, room["members"])
        else:
            state = game.view(room["state"], seat)
            state["log"] = [dict(row, text=display(row["text"])) for row in state["log"]]
        data["state"] = state
        state["result"] = display(state["result"])
        if game is junqi and room["phase"] == "playing" and room.get("capture"):
            data["markGame"] = _hash(room["capture"])
        if game is junqi and state["phase"] == "deploy":
            # Only publish AI progress and the viewer's own lock. Other humans'
            # sealed actions must not even change this viewer's poll stamp.
            progress = room.get("deployments", {})
            data["deployment"] = deployment.progress(
                [s for s in room["answers"] if s in models or s == seat],
                [s for s, p in progress.items() if p.get("failed")],
                progress,
            )
        if not room["paused"]:
            if game is council and state["phase"] == "day_speech":
                if council.e.can_withdraw(room["state"], seat):
                    data["withdrawTicket"] = _hash("withdraw:" + room["ticket"])
                if council.e.can_explode(room["state"], seat):
                    data["explodeTicket"] = _hash("explode:" + room["ticket"])
                hand = council.forum.hand(room["state"], seat)
                if hand == "open":
                    data["floor"] = _floor_id(room["state"])
                elif hand == "queued":
                    data["requested"] = True
            if game is council and room["answers"].get(seat, {}).get("request"):
                data["requested"] = True
            if game is council and room["state"].get("_agency", room["state"]).get("retry"):
                info = recovery.status(room["state"], tasks, models, _models(room), state["speaker"])
                if info:
                    data.update(recovering=True, recovery=info)
            if game is council and thinking and thinking == (room["ticket"], state["speaker"]):
                data["thinking"] = state["speaker"]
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
            if (game is council and room["phase"] == "playing"
                    and state["phase"] == "night" and "prompt" not in data):
                data["nightStage"] = council.night_stage(room["state"], tasks, seat)
        if (game is council and data["owner"] and room["phase"] == "playing"
                and (room["paused"] or data.get("recovering"))):
            data.update(ticket=room["ticket"] if room["paused"] else _repair_ticket(room),
                        options=_models(room), models=models,
                        canManageModels=_host(room) == "owner" and room.get("creator", "owner") == "owner")
    # Public phase transitions can wake a poll. Individual sealed choices
    # within a phase must not change another seat's identifier.
    stamp = _hash(json.dumps(data, ensure_ascii=False))
    if stamp == seen:
        return {"unchanged": True}
    if room["phase"] == "lobby" and hasattr(game, "preview"):
        data["preview"] = game.preview(list(seats))
    if room.get("listen_until") and data.get("prompt"):
        data["prompt"]["listenMs"] = max(0, int(1000 * (room["listen_until"] - time.time())))
    data["stamp"] = stamp
    return data


def _record(db, room, timestamp):
    state = room.get("state")
    if room["game"] == "junqi" and state and state.get("phase") == "play":
        seats = _view(room, _seat(room, _host(room)))["seats"] if state["result"] else None
        replays.save(db, room, timestamp, seats)
    elif (room["game"] == "mafia" and room["phase"] == "finished"
          and state and state["result"] and not room.get("replay_id")):
        seats = _view(room, _seat(room, _host(room)))["seats"]
        mafia_replays.save(db, room, timestamp, seats)


def import_finished(db):
    """Archive pre-upgrade results before a room expires or gets reused."""
    replays.initialize(db)
    mafia_replays.initialize(db)
    for timestamp, raw in db.execute(
        """SELECT updated,data FROM rooms WHERE json_extract(data,'$.game') IN ('junqi','mafia')
        AND json_extract(data,'$.phase')='finished'
        AND json_extract(data,'$.replay_id') IS NULL"""
    ).fetchall():
        room = json.loads(raw)
        _record(db, room, timestamp)
        db.execute(
            "UPDATE rooms SET data=? WHERE id=? AND data=?",
            (json.dumps(room, ensure_ascii=False), room["id"], raw),
        )


class Rooms:
    def __init__(self, filename, meter=None, pace=1.1):
        self.lock = threading.Lock()
        self.meter = meter
        self.pace = pace
        self.workers = set()
        self._threads = set()
        self._closing = False
        self._polls = {}
        self._poll_revision = None
        self.discussing = {}
        self.visitors = room_social.Visitors()
        self.speakers = {}
        self.code_failures = {}
        self.code_window = time.monotonic()
        self.db = sqlite3.connect(filename, check_same_thread=False)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, updated INTEGER, data TEXT)"
        )
        with self.db:
            self.db.execute("""CREATE TABLE IF NOT EXISTS room_preferences (
                account TEXT, game TEXT, setup TEXT, PRIMARY KEY(account, game))""")
            import_finished(self.db)
            self.db.execute("DELETE FROM rooms WHERE updated < ?", (time.time() - TTL,))
            replays.prune(self.db)
            existing = self._all()
            taken = {r["code"] for r in existing if r.get("code")}
            for room in existing:
                changed = False
                if not room.get("code"):
                    code = _legacy_code(room["id"])
                    room["code"] = code if code not in taken else _new_code(taken)
                    taken.add(room["code"])
                    changed = True
                # Council workers resume only when a seated player returns, never on startup.
                if room["phase"] == "playing" and room["game"] != "mafia":
                    room["paused"] = True
                    changed = True
                if changed:
                    self.db.execute(
                        "UPDATE rooms SET data=? WHERE id=?",
                        (json.dumps(room), room["id"]),
                    )
            self.db.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS room_codes ON rooms(json_extract(data, '$.code'))"
            )

    def _all(self):
        return [
            json.loads(row[0])
            for row in self.db.execute(
                "SELECT data FROM rooms WHERE updated >= ? ORDER BY updated DESC",
                (time.time() - TTL,),
            )
        ]

    def _poll_key(self, room, seat, member, avatars):
        # These inputs can change without a room database write.
        options = None
        if room["members"][seat]["id"] == "owner" and (room["phase"] == "lobby" or room["paused"] or room.get("game") == "mafia"):
            options = _models(room), os.environ.get("ORBIT_PUBLIC_HOST")
        return (member and (member["name"], member["avatar"]), avatars, options,
                self.speakers.get(room["id"]), room["id"] in self.workers)

    def _unchanged(self, rid, request, actor, member, avatars_for, seen):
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
        if polling and rid not in self._polls and len(self._polls) < MAX_ROOMS:
            meta = {k: room[k] for k in ("id", "phase", "paused", "creator", "game") if k in room}
            meta["members"] = {s: {"id": m["id"]} for s, m in room["members"].items()}
            self._polls[rid] = meta, row[1] + TTL, {}
        if room["game"] == "mafia" and room["phase"] == "playing":
            _bind_council(room, room["state"])
        return room

    def _save(self, room, *, discard=False):
        with self.db:
            _record(self.db, room, time.time())
            expired = self.db.execute(
                "DELETE FROM rooms WHERE updated < ?", (time.time() - TTL,)
            ).rowcount
            self.db.execute(
                "INSERT INTO rooms VALUES (?,?,?) ON CONFLICT(id) DO UPDATE "
                "SET updated=excluded.updated, data=excluded.data",
                (room["id"], time.time(), json.dumps(room, ensure_ascii=False)),
            )
            if expired or discard:
                replays.prune(self.db)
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
        if (
            rid not in self.workers
            and not room["paused"]
            and (room.get("junqi_reaction") or room.get("listen_until") or any(t[0] not in room["members"] for t in _tasks(room).values()))
        ):
            self.workers.add(rid)
            self._spawn(self._run, rid)

    def _bot(self, room, task, models, **options):
        model = models[task[0]]
        game = GAMES[room["game"]]
        if model not in _models(room):
            if game is council:
                return {}, {"failed": "模型已停用", "failure_kind": "disabled"}
            if game is junqi:
                raise _RoomPause(junqi.pause_reason(room["state"], task[0], "disabled"))
            raise ValueError("模型已停用")
        if game is council and model != "local":
            def still_current():
                with self.lock:
                    current = self._load(room["id"])
                    return bool(current and not current["paused"] and current["ticket"] == room["ticket"]
                                and _same_assignment(room, current, task[0]))
            options["can_retry"] = still_current
        answer, row = game.bot(room["state"], task, models, **options)
        if row and model != "local" and self.meter:
            for entry in (*row.get("attempts", ()), row):
                try:
                    self.meter(room["game"], model, entry)
                except sqlite3.Error:
                    if game is not council:
                        raise
                    log.warning("Council usage write failed")
        return answer, row

    def _reply(self, room, targets, thread):
        # One conversational wave, at most two calls, no recursive AI replies.
        # Replies are anchored to the immutable replay and original question.
        mid = room["replay_id"]
        models = _desk(room)
        question = thread[-1]
        for target in targets:
            answer = {"seat": target, "to": question["seat"]}
            try:
                task = (target, "debrief", {"thread": thread})
                if models[target] == "local":
                    answer.update(local=True, text=debrief.local_record(room["state"], target, question["text"]))
                else:
                    result = council.collect({target: task}, models, lambda job: self._bot(room, job, models))
                    with contextlib.closing(result):
                        _, move, record = next(result)
                    if move and move.get("speech"):
                        answer["text"] = model_names.seat_text(room["state"]["_cast"]["names"])(move["speech"])
                    else:
                        cause = (record or {}).get("failure_kind", "invalid")
                        log.warning("Council discussion reply failed (%s)", cause)
                        if cause in ("timeout", "rate", "limit", "empty", "invalid", "disabled"):
                            answer["cause"] = cause
            except Exception as exc:
                log.warning("Discussion reply failed (%s)", type(exc).__name__)
            finally:
                if not answer.get("text"):
                    answer.update(error=True, text="暂时无法回答，请稍后重试")
                with self.lock:
                    debrief.append(self.db, mid, answer)
                    remaining = self.discussing.get(mid, [])
                    remaining = [s for s in remaining if s != target]
                    if remaining:
                        self.discussing[mid] = remaining
                    else:
                        self.discussing.pop(mid, None)
                # The second respondent can react to the first while still
                # answering the original human message.
                thread = [*thread[:-1], answer, question]

    def _discussion(self, room, seat, body):
        mid = room["replay_id"]
        messages = debrief.read(self.db, mid)
        models = _desk(room)
        used = debrief.reply_count(messages, seat, models, self.discussing.get(mid, []))
        if body["action"] == "discuss":
            request_id = body.get("request_id")
            if request_id is not None and (not isinstance(request_id, str)
                    or not re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", request_id)):
                raise ValueError("无效讨论请求")
            if request_id and any(m.get("seat") == seat and m.get("request_id") == request_id for m in messages):
                pending = self.discussing.get(mid, [])
                return {"messages": messages, "pending": pending[0] if pending else None,
                        "pending_seats": pending, "remaining": max(0, debrief.MAX_REPLIES - used)}
            state = room["state"]
            _bind_council(room, state)
            row = debrief.question(state, seat, body, messages)
            if request_id:
                row["request_id"] = request_id
            if mid in self.discussing:
                raise ValueError("请等当前玩家答完再提问")
            targets = debrief.respondents(state, row, models, messages)
            available = max(0, debrief.MAX_REPLIES - used)
            selected = []
            for target in targets:
                if models[target] == "local":
                    selected.append(target)
                elif available:
                    selected.append(target)
                    available -= 1
                    used += 1
            if targets and not selected:
                raise ValueError("本局 AI 提问次数已用完")
            if len(messages) + 1 + len(selected) > 120:
                raise ValueError("本局讨论已满")
            row["responders"] = selected
            debrief.append(self.db, mid, row)
            messages.append(row)
            if selected and all(models[s] == "local" for s in selected):
                for target in selected:
                    record = dict(seat=target, to=seat, local=True,
                                  text=debrief.local_record(state, target, row["text"]))
                    debrief.append(self.db, mid, record)
                    messages.append(record)
            elif selected:
                self.discussing[mid] = selected
                self._spawn(self._reply, room, selected, messages)
        pending = self.discussing.get(mid, [])
        return {"messages": messages, "pending": pending[0] if pending else None,
                "pending_seats": pending, "remaining": max(0, debrief.MAX_REPLIES - used)}

    def _deploy_batch(self, room, jobs, models):
        """Run independent armies together. Only the current ticket may save or retry."""
        bots = {s: task for s, task in jobs.items() if s in models}

        def current():
            latest = self._load(room["id"])
            if latest and latest["ticket"] == room["ticket"] and not latest["paused"]:
                return latest

        def deploy(slot):
            task = bots[slot]
            answer, row = self._bot(room, task, models)
            if row and row.get("failure_kind") in junqi.retryable:
                with self.lock:
                    latest = current()
                    if not latest:
                        return None
                    latest["deployments"][slot]["retrying"] = True
                    self._save(latest)
                answer, row = self._bot(room, task, models, correction=True)
            if row and row.get("failed"):
                raise _RoomPause(junqi.pause_reason(room["state"], slot, row.get("failure_kind")))
            return answer

        with self.lock:
            latest = current()
            if not latest:
                return
            progress = latest.setdefault("deployments", {})
            for slot in bots:
                progress[slot] = {"started": time.time()}
            self._save(latest)

        errors = []
        with ThreadPoolExecutor(max_workers=len(bots)) as pool:
            pending = {pool.submit(deploy, slot): slot for slot in bots}
            for future in as_completed(pending):
                slot = pending[future]
                with self.lock:
                    latest = current()
                    if not latest:
                        return
                    status = latest["deployments"][slot]
                    status["seconds"] = round(max(0, time.time() - status["started"]), 2)
                    try:
                        latest["answers"][slot] = future.result()
                    except Exception as exc:  # noqa: BLE001 - isolate failures and retain valid armies
                        status["failed"] = True
                        errors.append(str(exc) if isinstance(exc, _RoomPause)
                                      else junqi.positions[slot] + "布阵失败，请重试布阵")
                    _settle(latest)
                    self._save(latest)
        # Don't enable resume until every in-flight response has been accounted for.
        if errors:
            with self.lock:
                latest = current()
                if latest:
                    latest.update(paused=True, pause_reason="；".join(errors))
                    self._save(latest)

    def _council_batch(self, room, jobs, models):
        """A single sealed round. Only the writer holding the room ticket commits."""
        bots = {k:t for k,t in jobs.items() if t[0] in models}
        started = time.monotonic()
        rid = room["id"]
        for speaker, kind, _ in bots.values():
            if kind == "day_speech" and models[speaker] != "local":
                with self.lock:
                    self.speakers[rid] = (room["ticket"], speaker)

        cancelled = set()

        def current():
            with self.lock:
                latest = self._load(rid)
                if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                    return False
                cancelled.update(s for s in models if not _same_assignment(room, latest, s))
                return True

        def decide(snapshot, task, routes):
            if not current() or task[0] in cancelled:
                return None, None
            return self._bot(dict(room, state=snapshot), task, routes)

        try:
            for slot, answer, row in council.batch(room["state"], bots, models, _models(room), decide,
                                                   current=current, cancelled=cancelled):
                # Save each sealed answer even when the other requests are still in flight.
                with self.lock:
                    latest = self._load(rid)
                    if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                        return
                    task = bots[slot]
                    if not _same_assignment(room, latest, task[0]):
                        continue
                    council.accept(latest["state"], latest["answers"], slot, task, models[task[0]], answer, row)
                    if answer is not None and row and not row.get("failed"):
                        # Capture only accepted model-call metadata, not a raw
                        # response, reasoning trace, credential, or prompt.
                        acting, phase, _ = task
                        st = latest["state"]
                        counts = row.get("usage") or {}
                        activity = dict(seat=acting, phase=phase, day=st["day"],
                                        turn=st["turn"] + (phase not in ("listen", "badge")),
                                        model=str(row.get("model", models[acting])).split("|")[-1],
                                        seconds=row.get("seconds"))
                        for key in ("input", "output", "reasoning", "cached"):
                            if type(counts.get(key)) is int:
                                activity[key] = counts[key]
                        latest.setdefault("council_activity", []).append(activity)
                    self._save(latest)
        finally:
            with self.lock:
                self.speakers.pop(rid, None)
        if any(t[1] in council.paced for t in bots.values()):
            time.sleep(max(0, self.pace - (time.monotonic() - started)))
        with self.lock:
            latest = self._load(rid)
            if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                return
            _settle(latest)
            self._save(latest)

    def _junqi_reaction(self, room):
        rid = room["id"]
        models = _desk(room)

        def current():
            with self.lock:
                latest = self._load(rid)
                return bool(latest and latest["ticket"] == room["ticket"]
                            and not latest["paused"] and _desk(latest) == models)

        allowed = _models(room)
        active = {s: m for s, m in models.items() if m in allowed}
        performance, calls = junqi.reactions(room["state"], room["answers"], active, current)
        if self.meter:
            for s, entry in calls:
                self.meter("junqi", models[s], entry)
        with self.lock:
            latest = self._load(rid)
            if (latest and latest["ticket"] == room["ticket"]
                    and latest.get("junqi_reaction")):
                if _desk(latest) != models:
                    performance = (models, {"lines": [], "updates": {}})
                _settle(latest, performance=performance)
                self._save(latest)

    def _run(self, rid):
        """One writer per table. Polls and player submissions never wait for model I/O."""
        room = None
        try:
            while True:
                with self.lock:
                    if self._closing:
                        self.workers.discard(rid)
                        return
                    room = self._load(rid)
                    jobs = _tasks(room) if room and not room["paused"] else {}
                    job = next(
                        (
                            (k, t)
                            for k, t in jobs.items()
                            if t[0] not in room["members"]
                        ),
                        None,
                    )
                    reacting = room and room.get("junqi_reaction") and not room["paused"]
                    if not job and room and room.get("listen_until") and not room["paused"]:
                        if time.time() >= room["listen_until"]:
                            room.pop("listen_until")
                            for key, (actor, kind, _) in jobs.items():
                                if kind == "listen" and actor in room["members"]:
                                    room["answers"][key] = council.missed(kind)
                            _settle(room)
                            self._save(room)
                            continue
                    elif not job and not reacting:
                        self.workers.discard(rid)
                        return
                    if job:
                        slot, task = job
                        models = _desk(room)
                        game = GAMES[room["game"]]
                        model = models[task[0]]
                if reacting:
                    self._junqi_reaction(room)
                    continue
                if not job:
                    time.sleep(.1)
                    continue
                if game is council:
                    self._council_batch(room, jobs, models)
                    continue
                if game is junqi and task[1] == "deploy":
                    self._deploy_batch(room, jobs, models)
                    continue
                then = time.monotonic()
                answer, row = self._bot(room, task, models)
                if game is junqi and row and row.get("failure_kind") in junqi.retryable:
                    # A reset during the first request must not incur a retry.
                    with self.lock:
                        latest = self._load(rid)
                        if (
                            not latest
                            or latest["ticket"] != room["ticket"]
                            or latest["paused"]
                        ):
                            continue
                    answer, row = self._bot(room, task, models, correction=True)
                assisted = False
                if row and model != "local" and row.get("failed"):
                    if game is not junqi or not row.get("failure_kind"):
                        raise ValueError("模型未返回合法行动")
                    reason = junqi.pause_reason(
                        room["state"], task[0], row["failure_kind"]
                    )
                    if reason:
                        raise _RoomPause(reason)
                    # decide_turn already selected the leading legal move using
                    # this seat's masked board. Keep the model for its next turn.
                    assisted = True
                if task[1] in game.paced:
                    time.sleep(max(0, self.pace - (time.monotonic() - then)))
                with self.lock:
                    latest = self._load(rid)
                    if not latest or latest["ticket"] != room["ticket"]:
                        continue
                    latest["answers"][slot] = answer
                    _settle(latest)
                    if assisted:
                        if latest.get("junqi_reaction"):
                            _settle(latest, performance=(models, {"lines": [], "updates": {}}))
                        latest["state"]["log"][0]["assisted"] = True
                    self._save(latest)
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
            existing = self._all()
        mine = [r for r in existing if r.get("creator", "owner") == actor]
        if len(mine) >= MAX_ROOMS or (actor != "owner" and len(existing) >= MAX_ROOMS * 4):
            raise ValueError("房间数量已达上限，请稍后重试或解散闲置房间")
        host = {"id": "owner", "name": member["name"] if member else _name(body)}
        prompt_guard.require_name(host["name"])
        if member:
            host["avatar"] = member["avatar"]
        room = {
            "id": secrets.token_urlsafe(12),
            "code": _new_code({r["code"] for r in existing if r.get("code")}),
            "game": key,
            "ticket": _new_ticket(),
            "models": dict.fromkeys(string.ascii_uppercase[:size], "local"),
            "creator": actor,
            "members": {"A": host},
        }
        _lobby(room)
        return room

    @staticmethod
    def _identity(request, room, actor):
        if actor and room.get("creator", "owner") == actor:
            return "owner"
        if actor and _seat(room, "player:" + actor):
            return "player:" + actor
        return _guest(request, request.server.access.cookie + "_room_" + room["id"])

    def junqi_history(self, request, actor, mid=None, turn=None):
        return self.room_history("junqi", request, actor, mid, turn)

    def room_history(self, game, request, actor, mid=None, turn=None, *, review=False):
        # A visitor without a user or seat cannot match any private replay.
        if mid is None and not actor and request.server.access.cookie + "_room_" not in request.headers.get("Cookie", ""):
            return []
        archive = {"junqi": replays, "mafia": mafia_replays}[game]

        def participant(audience):
            return _seat(audience, self._identity(request, audience, actor))

        with self.lock:
            if mid is None:
                return archive.listing(self.db, participant)
            if game == "mafia":
                return archive.frame(self.db, participant, mid, turn, review=review)
            return archive.frame(self.db, participant, mid, turn)

    def joined(self, request, game=None, actor=None):
        return next(iter(self.joined_rooms(request, game, actor).values()), None)

    def joined_rooms(self, request, game=None, actor=None):
        if (
            not actor
            and request.server.access.cookie + "_room_"
            not in request.headers.get("Cookie", "")
        ):
            return {}
        result = {}
        with self.lock:
            for r in self._all():
                if game and r["game"] != game:
                    continue
                if _seat(r, self._identity(request, r, actor)):
                    result.setdefault(r["game"], r["id"])
        return result

    def _index(self, request, actor):
        records = []
        has_cookie = request.server.access.cookie + "_room_" in request.headers.get("Cookie", "")
        for r in self._all() if actor or has_cookie else ():
            identity = self._identity(request, r, actor)
            if not _seat(r, identity):
                continue
            records.append(
                {
                    "id": r["id"],
                    "code": r["code"],
                    "game": r["game"],
                    "title": GAMES[r["game"]].title,
                    "phase": r["phase"],
                    "paused": r["paused"],
                    "host": identity == _host(r),
                    **({"closeVersion": _close_version(r)} if identity == _host(r) else {}),
                    "hostName": r["members"][_seat(r, _host(r))]["name"],
                    "count": len(r["members"]),
                    "size": len(r["models"]),
                }
            )
        return {
            "owner": bool(actor),
            "games": game_options(),
            "rooms": records,
            "previous": {game: len(json.loads(setup)["models"]) for game, setup in self.db.execute(
                "SELECT game,setup FROM room_preferences WHERE account=?", (actor,)
            )} if actor else {},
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
        if action == "index" and not actor and body.get("game"):
            return {"owner": False, "joined": self.joined(request, body["game"])}, None
        with self.lock:
            if action == "index":
                return self._index(request, actor), None
            if action == "watch_apply":
                room, offers = self._lookup_code(request, actor, body.get("code"), watch=True)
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
                return room_social.public_table(room, GAMES[room["game"]], _desk(room)), None
            if action == "lookup" or (action == "join" and "code" in body):
                room, offers = self._lookup_code(request, actor, body.get("code"))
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
                existing = self._all()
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
                    return _view(room, "A"), None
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
                    self._edit(room, host, "start", {})
                self._save(room)
                return _view(room, _seat(room, "owner")), None
            rid = body.get("id")
            if not isinstance(rid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16}", rid):
                raise PermissionError
            if action == "read" and self._unchanged(rid, request, actor, member, avatars_for, body.get("seen")):
                return {"unchanged": True}, None
            room = self._load(rid, polling=action == "read")
            if not room:
                raise PermissionError
            access = request.server.access
            key = access.cookie + "_room_" + rid
            identity = self._identity(request, room, actor)
            if identity != _host(room) and action not in (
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
            ):
                raise PermissionError
            seat = _seat(room, identity)
            if action in ("reset", "close", "rematch") and body.get("closeVersion") != _close_version(room):
                raise ValueError("房间状态已变化，请重新确认")
            if seat and action == "social":
                status = self.visitors.status(room, identity, identity == _host(room), body)
                if room["game"] == "mafia" and room["phase"] == "finished" and room.get("replay_id"):
                    status["messages"] = self.db.execute(
                        "SELECT count(*) FROM mafia_discussion WHERE replay=?", (room["replay_id"],)
                    ).fetchone()[0]
                return status, None
            if not seat and action not in ("read", "join"):
                raise PermissionError
            if action in ("again", "raise", "explode", "withdraw", "discuss", "discussion") and (
                    room["phase"] == "lobby"
                    or body.get("match") != _hash(room.get("matchTag", rid))):
                raise ValueError("对局已变化，请刷新")
            if action in ("discussion", "discuss"):
                if room["game"] != "mafia" or room["phase"] != "finished" or not room.get("replay_id"):
                    raise ValueError("本局尚未结束")
                return self._discussion(room, seat, body), None
            cookie = None
            # Older tables were created before the host had a game profile.
            # Upgrade the placeholder once, without changing a chosen room name,
            # a seat, a pending action ticket or any archived game.
            if identity == "owner" and seat and member and room["phase"] != "finished":
                host = room["members"][seat]
                if (host["name"] == "房主" and not host.get("alias") and member["name"] != "房主"
                        and not prompt_guard.suspicious(member["name"], nickname=True)
                        and not any(m["name"].casefold() == member["name"].casefold()
                                    for m in room["members"].values())):
                    host.update(name=member["name"], avatar=member["avatar"])
                    if action in ("read", "join"):
                        self._save(room)
            if action in ("read", "join") and not seat:
                invite = body.get("invite")
                if room["phase"] != "lobby" or not isinstance(invite, str):
                    raise PermissionError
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
                    raise PermissionError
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
                if room["game"] == "mafia" and room["phase"] == "playing" and action == "read":
                    if (room["paused"] and identity == _host(room) and room.get("pause_reason")
                            and not room["pause_reason"].startswith("已更换模型")):
                        # Old versions stored adapter failures as a room-wide pause.
                        room["paused"] = False
                        room.pop("pause_reason")
                        if not room["answers"]:
                            _enable_council(room, room["state"])
                        self._save(room)
                    elif not room["paused"] and rid not in self.workers:
                        if not _tasks(room):
                            # The process may have stopped just after saving the last sealed reply.
                            _settle(room)
                            self._save(room)
                        else:
                            self._wake(room)
                avatars = avatars_for(_accounts(room).values()) if avatars_for else {}
                seen = body.get("seen") if action == "read" else None
                view = _view(room, seat, seen, avatars=avatars, thinking=self.speakers.get(rid))
                if action == "read" and rid in self._polls:
                    stamp = view.get("stamp", seen)
                    self._polls[rid][2][seat] = stamp, self._poll_key(room, seat, member, avatars)
                return view, None
            elif action == "close":
                self.visitors.clear(rid)
                with self.db:
                    self.db.execute("DELETE FROM rooms WHERE id=?", (rid,))
                    if room.get("capture") and room["phase"] != "finished":
                        replays.prune(self.db)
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
                _lobby(room)
                room["ticket"] = _new_ticket()
                if action == "rematch":
                    for s in again:
                        room["members"][s]["ready"] = True
                    self._edit(room, seat, "start", {})
                self.visitors.clear(rid)
            elif action == "resume" and room["paused"]:
                room["paused"] = False
                room.pop("pause_reason", None)
            elif action == "model" and room["game"] == "mafia" and room["phase"] == "playing":
                target, model = body.get("seat"), body.get("model")
                ticket = room["ticket"] if room["paused"] else _repair_ticket(room)
                if body.get("ticket") != ticket:
                    raise ValueError("对局已变化，请重新选择")
                if (not isinstance(target, str) or target not in _desk(room)
                        or not isinstance(model, str) or model not in _models(room) or body.get("all")):
                    raise ValueError("请选择一个 AI 座位和可用模型")
                if room["paused"]:
                    room["ticket"] = _new_ticket()
                    room["pause_reason"] = "已更换模型，恢复后从暂停处继续。"
                else:
                    state = room["state"]
                    speaker = council.view(state, seat)["speaker"]
                    info = recovery.status(state, _tasks(room), _desk(room), _models(room), speaker)
                    # Secret rounds give the same controls for every AI. Do
                    # not reveal the pending seat through validation errors.
                    if not info or info.get("seat", target) != target:
                        raise ValueError("该行动已变化，请刷新对局")
                    if room["models"][target] == model:
                        raise ValueError("请选择其他模型")
                    room.setdefault("model_changes", {})[target] = _new_ticket()
                recovery.reset_seat(room["state"], target)
                room["models"][target] = model
            elif room["phase"] == "lobby":
                if body.get("ticket") != room["ticket"]:
                    raise ValueError("座位已变化，请确认最新房间")
                self._edit(room, seat, action, body)
                seat = _seat(room, identity)
                room["ticket"] = _new_ticket()
                if action == "leave":
                    self._save(room)
                    return {"left": True}, None
            elif action == "withdraw" and room["game"] == "mafia" and room["phase"] == "playing":
                if (room["paused"] or body.get("ticket") != _hash("withdraw:" + room["ticket"])
                        or not council.e.can_withdraw(room["state"], seat)):
                    raise ValueError("当前不能退水")
                state = room["state"]
                # A submitted skill and any other withdrawals share a single window.
                if state["_agency"].get("hear"):
                    room["answers"][seat] = {"withdraw": True}
                else:
                    council.e.withdraw(state, [seat], [])
                    mafia_replays.checkpoint(room, state)
                    room.update(answers={}, ticket=_new_ticket())
                _settle(room)
            elif action == "explode" and room["game"] == "mafia" and room["phase"] == "playing":
                if (room["paused"] or body.get("ticket") != _hash("explode:" + room["ticket"])
                        or not council.e.can_explode(room["state"], seat)):
                    raise ValueError("当前不能自爆")
                state = council.resolve(room["state"], {seat: {"explode": True}})
                mafia_replays.checkpoint(room, state)
                # Invalidate both sealed replies and requests still in flight.
                room.update(state=state, answers={}, ticket=_new_ticket())
                room.pop("listen_until", None)
                if state["result"]:
                    room["phase"] = "finished"
                _settle(room)
            elif action == "raise" and room["game"] == "mafia" and room["phase"] == "playing":
                if body.get("floor") != _floor_id(room["state"]):
                    raise ValueError("发言环节已变化")
                council.forum.raise_hand(room["state"], seat)
                _settle(room)
            elif action == "mark" and room["game"] == "junqi":
                # An annotation never consumes a move or invalidates an AI call in flight.
                if (room["phase"] != "playing" or room["state"]["phase"] != "play"
                        or not room.get("capture") or body.get("markGame") != _hash(room["capture"])):
                    raise ValueError("棋局已变化，请重新标注")
                marks.edit(room["state"], seat, body)
            elif action == "act" and not room["paused"]:
                self._act(room, seat, body)
            else:
                raise ValueError("当前阶段不能执行该操作")
            if action in ("start", "rematch") and identity == "owner":
                # Store only the last lineup, never invitations, names or credentials.
                setup = {k: room[k] for k in ("models", "lineup", "script") if k in room}
                models = _desk(room)
                setup.update(host=seat, models={s: models.get(s, "local") for s in room["models"]})
                self.db.execute("INSERT OR REPLACE INTO room_preferences VALUES (?,?,?)",
                                (actor, room["game"], json.dumps(setup)))
            self._save(room, discard=action == "reset" and room["game"] == "junqi")
            return _view(room, seat, avatars_for=avatars_for), cookie

    def _edit(self, room, seat, action, body):
        members = room["members"]
        target = body.get("seat")
        host = _seat(room, _host(room))
        if action == "ready" and seat != host and type(body.get("ready")) is bool:
            members[seat]["ready"] = body["ready"]
        elif action == "leave" and seat != host:
            del members[seat]
        elif action == "rename" and seat == host:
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
                room["models"] = {s: room["models"].get(s, "local") for s in seats}
                _unready(room)
        elif action == "script" and room["game"] == "mystery" and seat == host:
            key = body.get("script")
            mystery.scripts.book(key)
            if key != room.get("script", mystery.scripts.DEFAULT):
                room["script"] = key
                _unready(room)
        elif action == "lineup" and room["game"] == "mafia" and seat == host:
            if not isinstance(body.get("lineup"), dict):
                raise ValueError("阵容配置无效")
            size = len(room["models"])
            config = council.lineup(size, body["lineup"])
            if config != room.get("lineup", council.lineup(size)):
                room["lineup"] = config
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
            if any(key != "local" for key in room["models"].values()):
                room["models"] = dict.fromkeys(room["models"], "local")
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
            if not set(_desk(room).values()) <= _models(room).keys():
                raise ValueError("有模型已停用，请重新选择")
            game = GAMES[room["game"]]
            settings = ({"lineup": room.get("lineup")}
                        if game is council else {})
            if game is mystery:
                settings["script"] = room.get("script", mystery.scripts.DEFAULT)
            room.update(
                phase="playing",
                started_at=int(time.time()),
                matchTag=_new_ticket(),
                invite="",
                state=game.begin(list(room["models"]), **settings),
            )
            if game is council:
                _enable_council(room, room["state"])
            if game is junqi:
                # Local formations are already on the initial board. No worker or
                # extra poll is needed for them.
                models = _desk(room)
                for slot, task in _tasks(room).items():
                    if models.get(slot) == "local":
                        room["answers"][slot], _ = junqi.bot(room["state"], task, models)
            _settle(room)
        else:
            raise ValueError("无效的房间操作")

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
                    or not text.isprintable()
                    or (prompt.get("required") and not text.strip())
                ):
                    raise ValueError("发言为空、过长或含特殊字符")
                prompt_guard.require_text(text)
                room["answers"][slot] = game.human(
                    room["state"], task, choice, text.strip()
                )
                if game is council and task[1] == "day_speech" and text.strip():
                    event = {"text": text}
                    council.identity.annotate(room["state"], event)
                    direct = next((s for s in event.get("mentions", ()) if s != seat), None)
                    if direct:
                        room["answers"][slot]["look_at"] = direct
                        if text.lstrip().startswith(("@", "＠")):
                            room["answers"][slot]["reply_to"] = direct
                _settle(room)
                return
        raise ValueError("这一步已经结束或还没轮到你")
