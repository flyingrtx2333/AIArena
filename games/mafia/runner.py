"""SQLite-backed supervisor and live stream manager for Shadow Council (Werewolf)."""

import json
import logging
import secrets
import sqlite3
import threading
import time

from aiarena.models.model_names import route_key
from aiarena.models.catalog import MODELS
from aiarena.paths import database_path
from aiarena.supervisor import Supervisor
from aiarena.models import router_pricing, usage_audit
from games.mafia import dialogue, forum, player, recovery, room, traces
from games.mafia.ai import (
    decide_badge,
    decide_dawn,
    decide_day_speech,
    decide_day_vote,
    decide_night,
    decide_signup,
)
from games.mafia.engine import (
    DEFAULT_RULE,
    ROLE_ROSTERS,
    WIN_RULES,
    default_seats,
    standard,
    step_dawn,
    step_day_speech,
    step_day_vote,
    step_night,
    step_signup,
    summary,
    transfer_badge,
)
from games.mafia.engine import free_interruption as interruption_enabled
from games.mafia.names import speaker_text, view_frame, view_response
from aiarena.matches.match_listing import MatchListing, index_usage


def check_models(models, seats=None):
    if seats is not None and set(models) != set(seats):
        raise ValueError("请为每个 AI 席位选择大模型")
    missing = [s for s, k in models.items() if not isinstance(k, str) or "|" not in k or k not in MODELS]
    if missing:
        raise ValueError("、".join(missing) + " 席的模型不可用，请选择大模型")


class MafiaManager(Supervisor):
    def __init__(self):
        self.lock = threading.Condition()
        self._match_listing = MatchListing()
        path = database_path("mafia")
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(
            """
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS matches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                seed INTEGER NOT NULL,
                config TEXT NOT NULL,
                latest INTEGER NOT NULL DEFAULT 0,
                winner TEXT NOT NULL DEFAULT '',
                result TEXT NOT NULL DEFAULT '',
                created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS frames (
                match_id INTEGER NOT NULL,
                turn INTEGER NOT NULL,
                state TEXT NOT NULL,
                events TEXT NOT NULL,
                PRIMARY KEY (match_id, turn)
            );
            CREATE TABLE IF NOT EXISTS calls (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                match_id INTEGER NOT NULL,
                turn INTEGER NOT NULL,
                seat TEXT NOT NULL,
                model TEXT NOT NULL,
                thought TEXT NOT NULL DEFAULT '',
                response TEXT NOT NULL DEFAULT '',
                failed TEXT NOT NULL DEFAULT '',
                seconds REAL NOT NULL DEFAULT 0,
                created INTEGER NOT NULL
            );
            """
        )
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}
        for col in ("input_tokens", "output_tokens", "reasoning_tokens", "cached_tokens"):
            if col not in cols:
                self.db.execute(f"ALTER TABLE calls ADD COLUMN {col} INTEGER")
        if "diagnostics" not in cols:
            self.db.execute("ALTER TABLE calls ADD COLUMN diagnostics TEXT")
        self.db.execute("CREATE INDEX IF NOT EXISTS calls_model_tokens ON calls(model,input_tokens,output_tokens)")
        traces.initialize(self.db)
        index_usage(self.db)
        self.db.commit()
        self.status = {
            "running": False,
            "busy": False,
            "single": False,
            "error": "",
            "speed": 1,
            "streams": {},
            "live_speeches": [],
            "acting": [],
        }
        self._model_revision = 0
        if not self.active_id():
            self._save_table(4041, dict.fromkeys(default_seats(), ""))

    def active_id(self):
        row = self.db.execute("SELECT value FROM meta WHERE key='active'").fetchone()
        return int(row[0]) if row else 0

    def _set_active(self, mid):
        self.db.execute(
            "INSERT INTO meta(key,value) VALUES('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (str(mid),),
        )
        self.db.commit()

    def listing(self):
        def project(state):
            return {
                "summary": summary(state) if state else {},
                "day": state["day"] if state else 1,
                "phase": state["phase"] if state else "night",
                "winner_team": state.get("winner_team", "") if state else "",
                "win_reason": state.get("win_reason", "") if state else "",
            }

        return self._match_listing.matches(self.db, project, include_total=True)

    def match_info(self, mid):
        row = self.db.execute(
            "SELECT id, seed, config, latest, winner, result, created FROM matches WHERE id=?",
            (mid,),
        ).fetchone()
        if not row:
            raise ValueError("找不到狼人杀对局")
        return {
            "id": row[0],
            "seed": row[1],
            "config": json.loads(row[2]),
            "latest": row[3],
            "winner": row[4],
            "result": row[5],
            "created": row[6],
        }

    def create(self, seed, models, max_days=8, win_rule=DEFAULT_RULE, *, free_interruption=False):
        if win_rule != DEFAULT_RULE or free_interruption is not False:
            raise ValueError("胜利条件固定为标准暗牌屠边，按顺序发言")
        seats = default_seats(len(models))
        check_models(models, seats)
        return self._save_table(seed, {s: models[s] for s in seats})

    def _save_table(self, seed, models):
        # An empty database needs a display frame. Blank seats cannot run.
        seats = list(models)
        state = standard(seed, seats)
        forum.enable(state, models)
        cfg = {"models": models, "dark": True, "rules_version": state["rules_version"],
               "dialogue_version": state["dialogue_version"], "pack_vote": state["pack_vote"],
               "max_days": 0, "seats": seats, "win_rule": state["win_rule"],
               "double_save": state["double_save"], "free_interruption": False}
        now = int(time.time())
        cur = self.db.execute(
            "INSERT INTO matches(seed,config,latest,winner,result,created) VALUES(?,?,0,'','',?)",
            (int(seed), json.dumps(cfg, ensure_ascii=False), now),
        )
        mid = cur.lastrowid
        self.db.execute(
            "INSERT INTO frames(match_id,turn,state,events) VALUES(?,0,?,?)",
            (mid, json.dumps(state, ensure_ascii=False), "[]"),
        )
        self._set_active(mid)
        return mid

    def timeline(self, mid, turn):
        """Only the node index for public replay links. No last-frame notebooks or speeches."""
        with self.lock:
            row = self.db.execute(
                "SELECT json_extract(state, '$.log') FROM frames WHERE match_id=? AND turn=?",
                (mid, turn),
            ).fetchone()
            if not row:
                raise ValueError("找不到帧")
        fields = ("turn", "type", "seat", "secret", "round", "interrupt", "resume",
                  "reply_to", "autonomous", "campaign", "defense")
        log = []
        for entry in json.loads(row[0]):
            node = {k: entry[k] for k in fields if k in entry}
            if entry["type"] == "witch":
                node.update(target=entry.get("target"), text="毒杀" if "毒杀" in entry.get("text", "") else "")
            log.append(node)
        return {"turn": turn, "log": log}

    def frame(self, mid, turn):
        with self.lock:
            row = self.db.execute(
                "SELECT state, events FROM frames WHERE match_id=? AND turn=?",
                (mid, turn),
            ).fetchone()
            if not row:
                raise ValueError("找不到帧")
            frame = {"turn": turn, "state": json.loads(row[0]), "events": json.loads(row[1])}
            # Normalize the original system announcement in older archived matches.
            for entry in frame["state"].get("log", []):
                if entry.get("type") == "system" and entry.get("text", "").startswith("暗影议会开启"):
                    entry["text"] = entry["text"].replace("暗影议会", "狼人杀", 1)
            frame["state"].pop("pending_dawn", None)
            frame["state"]["speech_order"] = forum.public_order(frame["state"])
            notebooks = player.archive(frame["state"])
            frame["state"].pop("_agency", None)
            frame["state"].pop("_cast", None)
            if notebooks:
                frame["state"]["notebooks"] = notebooks
            cfg = self.match_info(mid)["config"]
            return view_frame(frame, cfg.get("cast_models", cfg["models"]))

    def calls(self, mid, after=0):
        with self.lock:
            rows = self.db.execute(
                "SELECT seq,turn,seat,model,thought,response,failed,seconds,created,input_tokens,output_tokens,reasoning_tokens,cached_tokens FROM calls WHERE match_id=? AND seq>? ORDER BY seq ASC",
                (mid, after),
            ).fetchall()
            if not rows:
                return []
            match = self.match_info(mid)
            cfg = match["config"]
            render = speaker_text(cfg.get("cast_models", cfg["models"]))
            return [
                {
                    "seq": r[0],
                    "turn": r[1],
                    "seat": r[2],
                    "model": r[3],
                    "thought": r[4],
                    "response": view_response(r[5], render),
                    "failed": recovery.public_failure(r[6]),
                    "retried": r[6].endswith(("，已重试", "，自动重试")),
                    "seconds": r[7],
                    "created": r[8],
                    "input_tokens": r[9],
                    "output_tokens": r[10],
                    "reasoning_tokens": r[11],
                    "cached_tokens": r[12],
                }
                for r in rows if r[1] <= match["latest"]
            ]

    def status_payload(self, include_models=True):
        with self.lock:
            active, matches = self._match_listing.read(self.db, lambda: (self.active_id(), self.listing()))
            data = {
                "running": self.status["running"],
                "busy": self.status["busy"],
                "error": self.status["error"],
                "speed": self.status["speed"],
                "streams": dict(self.status["streams"]),
                "live_speeches": list(self.status["live_speeches"]),
                "acting": list(self.status["acting"]),
                "council_version": 7,
                "recovering": bool(self.status["running"] and self.status.get("recovery")),
                "recovery": self.status.get("recovery") if self.status["running"] else None,
                "seat_counts": list(ROLE_ROSTERS),
                "win_rules": {DEFAULT_RULE: WIN_RULES[DEFAULT_RULE]},
                "default_rule": DEFAULT_RULE,
                "id": active,
                "matches": matches,
            }
            if include_models:
                data["models"] = {k: v for k, v in MODELS.copy().items() if "|" in k}
            return data

    def control(self, body):
        action = body.get("action")
        with self.lock:
            if "id" in body and body["id"] != self.active_id():
                raise ValueError("另一窗口已切换对局，请刷新")
            if action == "pause":
                self.status["running"] = False
            elif action == "speed":
                spd = body.get("speed")
                if spd not in (0.5, 1, 2, 4):
                    raise ValueError("无效速度")
                self.status["speed"] = spd
            elif action == "select":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停并等待当前阶段结算")
                target = int(body["target"])
                self.match_info(target)
                self._set_active(target)
                self.status.update(running=False, error="", streams={}, live_speeches=[])
            elif action == "delete":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停对局再删除")
                target = int(body["target"])
                self.match_info(target)
                self.db.execute("DELETE FROM frames WHERE match_id=?", (target,))
                usage_audit.delete_match_calls(self.db, target)
                self.db.execute("DELETE FROM mafia_traces WHERE game_key=?", (str(target),))
                self._clear_ballot(target)
                self._clear_work(target)
                self.db.execute("DELETE FROM matches WHERE id=?", (target,))
                remaining = self.db.execute("SELECT id FROM matches ORDER BY id DESC LIMIT 1").fetchone()
                if remaining and self.active_id() == target:
                    self._set_active(remaining[0])
                elif not remaining:
                    self._save_table(4041, dict.fromkeys(default_seats(), ""))
                self.status.update(error="", streams={}, live_speeches=[])
                self.db.commit()
            elif action == "seat_model":
                live = self.status["busy"] or self.status["running"]
                repair = self.status.get("recovery") or {}
                if live or "repair" in body:
                    if (not self.status["running"] or not repair.get("seat")
                            or body.get("seat") != repair["seat"] or not repair.get("ticket")
                            or body.get("repair") != repair["ticket"]):
                        raise ValueError("该行动已变化，请刷新对局")
                mid = self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    raise ValueError("对局已结束")
                seat = body.get("seat")
                key = body.get("model")
                models = dict(m["config"]["models"])
                if not isinstance(seat, str) or seat not in models or not isinstance(key, str):
                    raise ValueError("请选择一个 AI 座位和可用模型")
                if live and key == models[seat]:
                    raise ValueError("请选择其他模型")
                check_models({seat: key})
                pending = self._ballot(mid)
                if pending and pending["seat"] == seat and key != models[seat]:
                    self._clear_ballot(mid)
                models[seat] = key
                cfg = dict(m["config"], models=models)
                if live:
                    # Keep every public name and alias stable through the replay.
                    cfg.setdefault("cast_models", m["config"]["models"])
                self.db.execute(
                    "UPDATE matches SET config=? WHERE id=?",
                    (json.dumps(cfg, ensure_ascii=False), mid),
                )
                self.db.commit()
                if live:
                    self._model_revision += 1
                    self.status["recovery"] = None
                self.status["error"] = ""
            elif action == "new":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停并等待当前阶段结算")
                count = int(body.get("count", 6))
                seed = int(body.get("seed", 4041))
                if not 0 < seed < 2**31:
                    raise ValueError("种子范围无效")
                seats = default_seats(count)
                models = body.get("models")
                if not isinstance(models, dict) or len(models) != len(seats):
                    raise ValueError("请为每个 AI 席位选择大模型")
                self.create(seed, models, win_rule=body.get("win_rule", DEFAULT_RULE),
                            free_interruption=body.get("free_interruption", False))
                self.status.update(running=True, single=False, error="", streams={}, live_speeches=[])
            elif action in ("play", "resume", "step"):
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停并等待当前阶段结算")
                mid = int(body["target"]) if action == "resume" else self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    raise ValueError("对局已结束")
                check_models(m["config"]["models"], m["config"]["seats"])
                if action == "resume":
                    self._set_active(mid)
                self.status.update(running=True, single=(action == "step"), error="", streams={}, live_speeches=[])
            else:
                raise ValueError("未知操作")
            self.lock.notify_all()

    # Keep the final speaker's ballot out of public frames, calls and streams.
    # Persist it in the same transaction as the speech so pause/restart is safe.
    def _ballot(self, mid):
        row = self.db.execute("SELECT value FROM meta WHERE key=?", (f"vote:{mid}",)).fetchone()
        return json.loads(row[0]) if row else None

    def _clear_ballot(self, mid):
        self.db.execute("DELETE FROM meta WHERE key=?", (f"vote:{mid}",))

    def _record_calls(self, mid, turn_no, records):
        now = int(time.time())
        for rec in (row for final in records for row in (*final.get("attempts", ()), final)):
            if rec.get("sealed_vote"):
                sealed = {"turn": turn_no, "seat": rec["seat"], "model": rec["model"], "vote": rec["sealed_vote"]}
                self.db.execute("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)",
                                (f"vote:{mid}", json.dumps(sealed, ensure_ascii=False)))
            usage = rec.get("usage") or {}
            in_tok = usage.get("input") if isinstance(usage, dict) and isinstance(usage.get("input"), int) else None
            out_tok = usage.get("output") if isinstance(usage, dict) and isinstance(usage.get("output"), int) else None
            rea_tok = usage.get("reasoning") if isinstance(usage, dict) and isinstance(usage.get("reasoning"), int) else None
            ca_tok = usage.get("cached") if isinstance(usage, dict) and isinstance(usage.get("cached"), int) else None
            # Do not include these operational fields in calls() or frames.
            # In particular, the action phase can identify a private skill.
            actual = route_key(rec.get("model", ""))
            details = {k: rec[k] for k in ("phase", "protocol", "limit", "effort", "action_id",
                                           "backup", "optional", "elapsed_ms", "failure_kind", "issue") if k in rec}
            cursor = self.db.execute(
                """
                INSERT INTO calls(
                    match_id,turn,seat,model,thought,response,failed,seconds,created,
                    input_tokens,output_tokens,reasoning_tokens,cached_tokens,diagnostics
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    mid,
                    turn_no,
                    rec.get("seat", ""),
                    actual,
                    rec.get("thought", ""),
                    rec.get("response", ""),
                    rec.get("failed", ""),
                    float(rec.get("seconds", 0.0)),
                    now,
                    in_tok,
                    out_tok,
                    rea_tok,
                    ca_tok,
                    json.dumps(details, separators=(",", ":")) if details else None,
                ),
            )
            router_pricing.save(self.db, cursor.lastrowid, actual, usage)

    def _clear_work(self, mid):
        self.db.execute("DELETE FROM meta WHERE key=?", (f"work:{mid}",))

    def _advance(self, mid, cur, models, acting, *, available=None, cast_models=None, on_visible=None):
        """One public frame. Pending simultaneous choices survive pause or restart."""
        turn = cur["turn"]
        with self.lock:
            row = self.db.execute("SELECT value FROM meta WHERE key=?", (f"work:{mid}",)).fetchone()
        work = json.loads(row[0]) if row else {"state": cur, "answers": {}, "events": []}
        # Use the same public identities as the current frame after restart.
        work["state"]["_cast"] = cur["_cast"]
        room.reopen(work["state"], work["answers"])
        render = speaker_text(cast_models or models)
        revision = self._model_revision

        def preview():
            # Preview only actor-supplied public fields, without modifying the
            # snapshot being read by the other listeners.
            state = work["state"]
            if not state["_agency"].get("hear") or state["log"][-1]["type"] != "speech":
                return
            if on_visible:
                on_visible()
            speech = state["last_speeches"][-1]
            reactions = {s: face for s, move in work["answers"].items()
                         if (face := player.acting(move, state["seats"]))}
            self.status["live_speeches"] = [dict(speech, text=render(speech["text"]), reactions=reactions)]

        def running():
            with self.lock:
                return self.status["running"] and self.active_id() == mid

        while running():
            st, answers = work["state"], work["answers"]
            tasks = room.pending(st, answers)
            if not tasks:
                st = room.resolve(st, answers, events_out=work["events"])
                work.update(state=st, answers={})
                if st["turn"] > turn and not st.get("lost") and not st["_agency"].get("hear"):
                    return st, work["events"]
                continue
            with self.lock:
                if revision != self._model_revision:
                    updated = self.match_info(mid)["config"]["models"]
                    for seat in models:
                        if models[seat] != updated[seat]:
                            recovery.reset_seat(st, seat)
                    revision, models = self._model_revision, updated
                enabled = available if available is not None else models.values()
                preview()
                speaker = next((t[0] for t in tasks.values() if t[1] == "day_speech"), None)
                info = recovery.status(st, tasks, models, enabled, speaker)
                if info and info.get("seat"):
                    prior = self.status.get("recovery") or {}
                    info["ticket"] = prior.get("ticket") or secrets.token_urlsafe(12)
                self.status["recovery"] = info

            def current(version=revision):
                return running() and version == self._model_revision

            # Dispatch identical snapshots. Persist each completed reply without
            # waiting for the slowest seat. Only the floor decides who speaks.
            def decide(snapshot, task, routes, active=current):
                with traces.scope(self, str(mid)):
                    return room.bot(snapshot, task, routes, can_retry=active)

            for slot, move, rec in room.batch(st, tasks, models, enabled, decide, current=current, acting=acting):
                with self.lock, self.db:
                    if revision != self._model_revision:
                        break
                    # A manual pause does not forfeit a missing decision. Keep
                    # every completed choice so resume only asks missing seats.
                    if move is not None or self.status["running"]:
                        task = tasks[slot]
                        room.accept(st, answers, slot, task, models[task[0]], move, rec)
                        if move is not None and task[1] == "day_speech":
                            self.status["recovery"] = None
                    if rec:
                        self._record_calls(mid, turn + 1, [rec])
                    self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)",
                                    (f"work:{mid}", json.dumps(work, ensure_ascii=False)))
                    preview()
        with self.lock:
            self.status.update(busy=False, streams={}, acting=[], live_speeches=[], recovery=None)
        return None

    def _loop(self):
        read_errors = 0
        while True:
            with self.lock:
                if self._closing:
                    return
                if not self.status["running"]:
                    self.lock.wait(timeout=30)
                    continue
                try:
                    mid = self.active_id()
                    m = self.match_info(mid)
                    if m["result"]:
                        self.status.update(running=False, busy=False)
                        continue
                    f_row = self.db.execute(
                        "SELECT state FROM frames WHERE match_id=? AND turn=?", (mid, m["latest"])
                    ).fetchone()
                    if not f_row:
                        raise ValueError("缺少当前回合存档")
                    cur = json.loads(f_row[0])
                    sealed = self._ballot(mid) if cur["phase"] == "day_vote" else None
                    cfg = m["config"]
                    cast_models = cfg.get("cast_models", cfg["models"])
                    render = speaker_text(cast_models)
                    read_errors = 0
                except (sqlite3.Error, ValueError, KeyError, TypeError) as exc:
                    # A transient read must not discard a ticket or stop the
                    # table. Re-enter through running/active_id after waiting.
                    read_errors += 1
                    error = getattr(exc, "sqlite_errorname", type(exc).__name__)
                    if read_errors in (1, 4):
                        logging.getLogger(__name__).warning("Council snapshot read failed (%s, line %d)",
                                                            error, exc.__traceback__.tb_lineno)
                    if read_errors <= 3 or error.startswith(("SQLITE_BUSY", "SQLITE_LOCKED")):
                        self.lock.wait(timeout=min(2, .15 * 2 ** min(read_errors - 1, 4)))
                        continue
                    self.status.update(running=False, busy=False, error="读取存档失败，已暂停，请重试或切换对局")
                    read_errors = 0
                    continue
                self.status.update(busy=True, streams={}, live_speeches=[], acting=[])

            shown_at = None

            def on_stream(seat, text):
                with self.lock:
                    if self.active_id() == mid:
                        if text is None:
                            if seat in self.status["acting"]:
                                self.status["acting"].remove(seat)
                        else:
                            if seat not in self.status["acting"]:
                                self.status["acting"].append(seat)
                            self.status["streams"][seat] = text

            def visible_since():
                nonlocal shown_at
                if shown_at is None:
                    shown_at = time.monotonic()

            def wait_display(seconds):
                # Wake immediately on pause, and preserve elapsed presentation time on speed changes.
                while seconds > 0 and self.status["running"] and not self.status["single"] and self.active_id() == mid:
                    speed = self.status["speed"]
                    then = time.monotonic()
                    self.lock.wait(timeout=seconds / speed)
                    seconds -= (time.monotonic() - then) * speed

            def on_speech(entry):
                with self.lock:
                    if self.active_id() == mid:
                        spoken = dict(entry, text=render(entry["text"]))
                        self.status["live_speeches"].append(spoken)
                        wait_display(min(5.2, 1.4 + len(spoken["text"]) * 0.068))
                        return self.status["running"]

            binding = traces.destination.set((self, str(mid)))
            try:
                phase = cur.get("phase")
                forum.enable(cur, cast_models)
                if cur.get("_agency"):
                    advanced = self._advance(mid, cur, cfg["models"], on_stream,
                                             available=MODELS, cast_models=cast_models, on_visible=visible_since)
                    if not advanced:
                        continue
                    nxt, events = advanced
                    records = []
                elif phase == "night":
                    actions, records = decide_night(cur, cfg, on_stream=on_stream)
                    nxt, events = step_night(cur, actions)
                elif phase == "signup":
                    choices, records = decide_signup(cur, cfg, on_stream=on_stream)
                    nxt, events = step_signup(cur, choices)
                elif phase == "dawn":
                    actions, records = decide_dawn(cur, cfg, on_stream=on_stream)
                    nxt, events = step_dawn(cur, actions)
                elif phase == "day_speech":
                    speeches, records = decide_day_speech(
                        cur, cfg, on_stream=on_stream, on_speech=on_speech, allow_reply=interruption_enabled(cur)
                    )
                    nxt, events = step_day_speech(cur, speeches, allow_reply=interruption_enabled(cur))
                    if nxt.get("duel"):
                        # No vote is binding until everyone has heard the response.
                        for record in records:
                            record.pop("sealed_vote", None)
                elif phase == "day_vote":
                    votes, hunter_shot, records = decide_day_vote(cur, cfg, on_stream=on_stream, sealed=sealed)
                    nxt, events = step_day_vote(cur, votes, hunter_shot=hunter_shot)
                else:
                    with self.lock:
                        self.status.update(running=False, busy=False, streams={}, live_speeches=[])
                    continue

                former = next((e["seat"] for e in events if e["type"] == "badge_lost"), None)
                if former and not nxt["result"] and not cur.get("_agency"):
                    choice, rec = decide_badge(nxt, former, cfg, on_stream=on_stream)
                    transfer_badge(nxt, events, former, choice["target"])
                    records.append(rec)
                with self.lock:
                    if phase == "day_vote":
                        self._clear_ballot(mid)
                    self._clear_work(mid)
                    self._record_calls(mid, nxt["turn"], records)
                    self.db.execute(
                        "INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                        (
                            mid,
                            nxt["turn"],
                            json.dumps(nxt, ensure_ascii=False),
                            json.dumps(events, ensure_ascii=False),
                        ),
                    )
                    self.db.execute(
                        "UPDATE matches SET latest=?, winner=?, result=? WHERE id=?",
                        (nxt["turn"], nxt.get("winner", ""), nxt.get("result", ""), mid),
                    )
                    self.db.commit()
                    if mid == self.active_id() and (nxt.get("result") or self.status.get("single")):
                        self.status["running"] = False
                    self.status.update(busy=False, streams={}, live_speeches=[], acting=[], recovery=None)
                    if nxt.get("autonomous") and phase == "day_speech":
                        spoken = nxt.get("last_speeches") or []
                        duration = min(6, 1.4 + len(spoken[-1]["text"]) * .068) if spoken else .5
                        if shown_at is not None and dialogue.enabled(nxt, "parallel"):
                            duration -= (time.monotonic() - shown_at) * self.status["speed"]
                        wait_display(duration)
                    else:
                        wait_display(3.6 if phase == "day_vote" else 2.1)
            except Exception as exc:  # noqa: BLE001
                logging.getLogger(__name__).error("Council step failed (%s, line %d)",
                                                  type(exc).__name__, exc.__traceback__.tb_lineno)
                with self.lock:
                    self.db.rollback()
                    self.status.update(
                        acting=[],
                        running=False,
                        busy=False,
                        streams={},
                        live_speeches=[],
                        recovery=None,
                        error="推理暂停，请重试或切换对局",
                    )
            finally:
                traces.destination.reset(binding)


def create_manager():
    return MafiaManager()
