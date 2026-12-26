"""SQLite-backed supervisor and live stream manager for Shadow Council (Werewolf)."""

import json
import os
import sqlite3
import threading
import time
from pathlib import Path

from games.mafia.ai import decide_day_speech, decide_day_vote, decide_night
from games.mafia.engine import (
    ROLE_ROSTERS,
    default_seats,
    new_state,
    step_day_speech,
    step_day_vote,
    step_night,
    summary,
)
from provider import MODELS, ROOT


def _db_path():
    if os.environ.get("ORBIT_MAFIA_DB"):
        return Path(os.environ["ORBIT_MAFIA_DB"])
    if os.environ.get("ORBIT_DB"):
        return Path(os.environ["ORBIT_DB"]).parent / "mafia.db"
    return ROOT / "runs" / "mafia.db"


def _default_models(count=6):
    seats = default_seats(count)
    cloud = [k for k in MODELS if "|" in k]
    chosen = [cloud[i % len(cloud)] for i in range(count)] if cloud else ["local"] * count
    return {seats[i]: chosen[i] for i in range(count)}


class MafiaManager:
    def __init__(self):
        self.lock = threading.Condition()
        path = _db_path()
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
        self.db.commit()
        self.status = {
            "running": False,
            "busy": False,
            "single": False,
            "error": "",
            "speed": 1,
            "streams": {},
            "live_speeches": [],
        }
        self._started = False
        if not self.active_id():
            self.create(4041, _default_models(6), max_days=8)

    def start(self):
        if not self._started:
            self._started = True
            threading.Thread(target=self._loop, daemon=True).start()

    def active_id(self):
        row = self.db.execute("SELECT value FROM meta WHERE key='active'").fetchone()
        return int(row[0]) if row else 0

    def _set_active(self, mid):
        self.db.execute(
            "INSERT INTO meta(key,value) VALUES('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (str(mid),),
        )
        self.db.commit()

    def _usage_map(self):
        rows = self.db.execute(
            """
            SELECT match_id,
                   COUNT(*),
                   SUM(CASE WHEN failed!='' THEN 1 ELSE 0 END),
                   SUM(COALESCE(input_tokens, 0)),
                   SUM(COALESCE(output_tokens, 0)),
                   SUM(COALESCE(reasoning_tokens, 0)),
                   SUM(COALESCE(cached_tokens, 0)),
                   SUM(CASE WHEN model!='local' AND (input_tokens IS NULL OR output_tokens IS NULL) THEN 1 ELSE 0 END),
                   SUM(seconds)
            FROM calls
            GROUP BY match_id
            """
        ).fetchall()
        out = {}
        for r in rows:
            inp = int(r[3] or 0)
            outp = int(r[4] or 0)
            out[r[0]] = {
                "count": int(r[1] or 0),
                "failed": int(r[2] or 0),
                "input": inp,
                "output": outp,
                "reasoning": int(r[5] or 0),
                "cached": int(r[6] or 0),
                "total": inp + outp,
                "tokens": inp + outp,
                "missing": int(r[7] or 0),
                "seconds": round(float(r[8] or 0), 2),
            }
        return out

    def listing(self):
        usage_map = self._usage_map()
        rows = self.db.execute(
            "SELECT id, seed, config, latest, winner, result, created FROM matches ORDER BY id DESC"
        ).fetchall()
        out = []
        for r in rows:
            mid, seed, cfg_raw, latest, winner, result, created = r
            f_row = self.db.execute(
                "SELECT state FROM frames WHERE match_id=? AND turn=?", (mid, latest)
            ).fetchone()
            st = json.loads(f_row[0]) if f_row else None
            out.append(
                {
                    "id": mid,
                    "seed": seed,
                    "config": json.loads(cfg_raw),
                    "latest": latest,
                    "winner": winner,
                    "result": result,
                    "created": created,
                    "summary": summary(st) if st else {},
                    "day": st["day"] if st else 1,
                    "phase": st["phase"] if st else "night",
                    "winner_team": st.get("winner_team", "") if st else "",
                    "usage": usage_map.get(
                        mid,
                        {
                            "count": 0,
                            "failed": 0,
                            "input": 0,
                            "output": 0,
                            "reasoning": 0,
                            "cached": 0,
                            "total": 0,
                            "tokens": 0,
                            "missing": 0,
                            "seconds": 0.0,
                        },
                    ),
                }
            )
        return out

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

    def create(self, seed, models, max_days=8):
        seats = list(models.keys())
        if len(seats) not in ROLE_ROSTERS:
            raise ValueError("暗影议会目前仅支持 6 或 8 人局")
        cfg = {"models": models, "max_days": int(max_days), "seats": seats}
        state = new_state(seed, seats=seats, max_days=max_days)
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

    def frame(self, mid, turn):
        with self.lock:
            row = self.db.execute(
                "SELECT state, events FROM frames WHERE match_id=? AND turn=?",
                (mid, turn),
            ).fetchone()
            if not row:
                raise ValueError("找不到帧")
            return {"turn": turn, "state": json.loads(row[0]), "events": json.loads(row[1])}

    def calls(self, mid, after=0):
        with self.lock:
            rows = self.db.execute(
                "SELECT seq,turn,seat,model,thought,response,failed,seconds,created,input_tokens,output_tokens,reasoning_tokens,cached_tokens FROM calls WHERE match_id=? AND seq>? ORDER BY seq ASC",
                (mid, after),
            ).fetchall()
            return [
                {
                    "seq": r[0],
                    "turn": r[1],
                    "seat": r[2],
                    "model": r[3],
                    "thought": r[4],
                    "response": r[5],
                    "failed": r[6],
                    "seconds": r[7],
                    "created": r[8],
                    "input_tokens": r[9],
                    "output_tokens": r[10],
                    "reasoning_tokens": r[11],
                    "cached_tokens": r[12],
                }
                for r in rows
            ]

    def status_payload(self, include_models=True):
        with self.lock:
            data = {
                "running": self.status["running"],
                "busy": self.status["busy"],
                "error": self.status["error"],
                "speed": self.status["speed"],
                "streams": dict(self.status["streams"]),
                "live_speeches": list(self.status["live_speeches"]),
                "id": self.active_id(),
                "matches": self.listing(),
            }
            if include_models:
                data["models"] = MODELS.copy()
            return data

    def control(self, body):
        action = body.get("action")
        with self.lock:
            if action == "pause":
                self.status["running"] = False
            elif action == "speed":
                spd = body.get("speed")
                if spd not in (0.5, 1, 2, 4):
                    raise ValueError("无效速度")
                self.status["speed"] = spd
            elif action == "select":
                if self.status["busy"]:
                    raise ValueError("请等待当前阶段结算")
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
                self.db.execute("DELETE FROM calls WHERE match_id=?", (target,))
                self.db.execute("DELETE FROM matches WHERE id=?", (target,))
                remaining = self.db.execute("SELECT id FROM matches ORDER BY id DESC LIMIT 1").fetchone()
                if remaining:
                    self._set_active(remaining[0])
                else:
                    self.create(4041, _default_models(6), max_days=8)
                self.db.commit()
            elif action == "seat_model":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停再更换模型")
                mid = self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    raise ValueError("对局已结束")
                seat = body.get("seat")
                key = body.get("model")
                models = dict(m["config"]["models"])
                if seat not in models:
                    raise ValueError("未知席位")
                if key not in MODELS:
                    raise ValueError("所选模型不可用")
                models[seat] = key
                cfg = dict(m["config"], models=models)
                self.db.execute(
                    "UPDATE matches SET config=? WHERE id=?",
                    (json.dumps(cfg, ensure_ascii=False), mid),
                )
                self.db.commit()
                self.status["error"] = ""
            elif action == "new":
                if self.status["busy"]:
                    raise ValueError("请等待当前阶段结算")
                count = int(body.get("count", 6))
                if count not in ROLE_ROSTERS:
                    raise ValueError("人数须为 6 或 8")
                seed = int(body.get("seed", 4041))
                if not 0 < seed < 2**31:
                    raise ValueError("种子范围无效")
                seats = default_seats(count)
                raw_models = body.get("models") or {}
                models = {}
                for s in seats:
                    k = raw_models.get(s, "local")
                    if k not in MODELS:
                        raise ValueError("所选模型不可用")
                    models[s] = k
                max_days = int(body.get("max_days", 8))
                max_days = max(4, min(15, max_days))
                self.create(seed, models, max_days=max_days)
                self.status.update(running=True, single=False, error="", streams={}, live_speeches=[])
            elif action in ("play", "resume", "step"):
                if self.status["busy"]:
                    raise ValueError("请等待当前阶段结算")
                if action == "resume":
                    target = int(body["target"])
                    self.match_info(target)
                    self._set_active(target)
                mid = self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    raise ValueError("对局已结束")
                self.status.update(running=True, single=(action == "step"), error="", streams={}, live_speeches=[])
            else:
                raise ValueError("未知操作")
            self.lock.notify_all()

    def _record_calls(self, mid, turn_no, records):
        now = int(time.time())
        for rec in records:
            usage = rec.get("usage") or {}
            in_tok = usage.get("input") if isinstance(usage, dict) and isinstance(usage.get("input"), int) else None
            out_tok = usage.get("output") if isinstance(usage, dict) and isinstance(usage.get("output"), int) else None
            rea_tok = usage.get("reasoning") if isinstance(usage, dict) and isinstance(usage.get("reasoning"), int) else None
            ca_tok = usage.get("cached") if isinstance(usage, dict) and isinstance(usage.get("cached"), int) else None
            self.db.execute(
                """
                INSERT INTO calls(
                    match_id,turn,seat,model,thought,response,failed,seconds,created,
                    input_tokens,output_tokens,reasoning_tokens,cached_tokens
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    mid,
                    turn_no,
                    rec.get("seat", ""),
                    rec.get("model", "local"),
                    rec.get("thought", ""),
                    rec.get("response", ""),
                    rec.get("failed", ""),
                    float(rec.get("seconds", 0.0)),
                    now,
                    in_tok,
                    out_tok,
                    rea_tok,
                    ca_tok,
                ),
            )

    def _loop(self):
        while True:
            with self.lock:
                if not self.status["running"]:
                    self.lock.wait(timeout=30)
                    continue
                mid = self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    self.status.update(running=False, busy=False)
                    continue
                f_row = self.db.execute(
                    "SELECT state FROM frames WHERE match_id=? AND turn=?", (mid, m["latest"])
                ).fetchone()
                cur = json.loads(f_row[0])
                cfg = m["config"]
                self.status.update(busy=True, streams={}, live_speeches=[])

            def on_stream(seat, text):
                with self.lock:
                    if self.active_id() == mid:
                        self.status["streams"][seat] = text

            def on_speech(entry):
                with self.lock:
                    if self.active_id() == mid:
                        self.status["live_speeches"].append(entry)

            t0 = time.monotonic()
            try:
                phase = cur.get("phase")
                if phase == "night":
                    actions, records = decide_night(cur, cfg, on_stream=on_stream)
                    nxt, events = step_night(cur, actions)
                elif phase == "day_speech":
                    speeches, records = decide_day_speech(
                        cur, cfg, on_stream=on_stream, on_speech=on_speech
                    )
                    nxt, events = step_day_speech(cur, speeches)
                elif phase == "day_vote":
                    votes, hunter_shot, records = decide_day_vote(cur, cfg, on_stream=on_stream)
                    nxt, events = step_day_vote(cur, votes, hunter_shot=hunter_shot)
                else:
                    with self.lock:
                        self.status.update(running=False, busy=False, streams={}, live_speeches=[])
                    continue

                elapsed = time.monotonic() - t0
                with self.lock:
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
                    self.status.update(busy=False, streams={}, live_speeches=[])
                    if self.status["running"]:
                        base_wait = 1.6 if all(v == "local" for v in cfg["models"].values()) else 1.2
                        self.lock.wait(timeout=max(0.15, base_wait / self.status["speed"] - elapsed))
            except Exception as exc:  # noqa: BLE001
                with self.lock:
                    self.status.update(
                        running=False,
                        busy=False,
                        streams={},
                        live_speeches=[],
                        error=f"推理暂停 · {type(exc).__name__}: {str(exc)[:120]}",
                    )


manager = MafiaManager()
