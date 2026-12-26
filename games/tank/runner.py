"""SQLite-backed supervisor and live stream manager for AI Tank Arena."""

import json
import os
import sqlite3
import threading
import time
from pathlib import Path

from games.tank import ricochet
from games.tank.ai import decide_turn
from games.tank.engine import SEAT_IDS, step_turn
from provider import MODELS, ROOT


def _db_path():
    if os.environ.get("ORBIT_TANK_DB"):
        return Path(os.environ["ORBIT_TANK_DB"])
    if os.environ.get("ORBIT_DB"):
        return Path(os.environ["ORBIT_DB"]).parent / "tank.db"
    return ROOT / "runs" / "tank.db"


def _default_models(count=4):
    cloud = [k for k in MODELS if "|" in k]
    chosen = [cloud[i % len(cloud)] for i in range(count)] if cloud else ["local"] * count
    return {SEAT_IDS[i]: chosen[i] for i in range(count)}


class TankManager:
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
        }
        self._started = False
        if not self.active_id():
            self.create(8842, _default_models(4), max_turns=80)
        else:
            self._upgrade_unplayed_legacy()

    def _upgrade_unplayed_legacy(self):
        mid = self.active_id()
        if not mid:
            return
        row = self.db.execute(
            "SELECT seed, config, latest FROM matches WHERE id=?",
            (mid,),
        ).fetchone()
        if not row or row[2] != 0:
            return
        seed, config_raw, _ = row
        call_count = self.db.execute(
            "SELECT COUNT(*) FROM calls WHERE match_id=?",
            (mid,),
        ).fetchone()[0]
        if call_count > 0:
            return
        frame_row = self.db.execute(
            "SELECT state FROM frames WHERE match_id=? AND turn=0",
            (mid,),
        ).fetchone()
        if not frame_row:
            return
        state = json.loads(frame_row[0])
        if state.get("mode") == "ricochet":
            return
        cfg = json.loads(config_raw)
        seats = cfg.get("seats") or list((cfg.get("models") or {}).keys()) or list(SEAT_IDS)
        max_turns = int(cfg.get("max_turns") or 80)
        new_state = ricochet.create(seed, seats=seats, max_turns=max_turns)
        self.db.execute(
            "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
            (json.dumps(new_state, ensure_ascii=False), mid),
        )
        self.db.commit()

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

    def listing(self):
        usage_rows = self.db.execute(
            """
            SELECT match_id,
                   COUNT(*),
                   SUM(CASE WHEN failed != '' THEN 1 ELSE 0 END),
                   COALESCE(SUM(input_tokens), 0),
                   COALESCE(SUM(output_tokens), 0),
                   COALESCE(SUM(reasoning_tokens), 0),
                   COALESCE(SUM(cached_tokens), 0),
                   SUM(CASE WHEN model != 'local' AND (input_tokens IS NULL OR output_tokens IS NULL) THEN 1 ELSE 0 END),
                   COALESCE(SUM(seconds), 0)
            FROM calls GROUP BY match_id
            """
        ).fetchall()
        usage_map = {
            r[0]: {
                "count": r[1],
                "failed": r[2] or 0,
                "input": r[3],
                "output": r[4],
                "reasoning": r[5],
                "cached": r[6],
                "tokens": r[3] + r[4],
                "missing": r[7] or 0,
                "seconds": round(r[8] or 0, 2),
            }
            for r in usage_rows
        }
        empty_usage = {
            "count": 0,
            "failed": 0,
            "input": 0,
            "output": 0,
            "reasoning": 0,
            "cached": 0,
            "tokens": 0,
            "missing": 0,
            "seconds": 0,
        }
        rows = self.db.execute(
            """
            SELECT m.id, m.seed, m.config, m.latest, m.winner, m.result, m.created, f.state
            FROM matches m
            LEFT JOIN frames f ON f.match_id = m.id AND f.turn = m.latest
            ORDER BY m.id DESC
            """
        ).fetchall()
        out = []
        for mid, seed, cfg, latest, winner, result, created, state_json in rows:
            summary = {}
            if state_json:
                tanks = json.loads(state_json).get("tanks") or {}
                for seat, t in tanks.items():
                    summary[seat] = {
                        "score": t.get("score", 0),
                        "kills": t.get("kills", 0),
                        "hp": t.get("hp", 0),
                        "max_hp": t.get("max_hp", 0),
                        "alive": t.get("alive", True),
                        "ko_turn": t.get("ko_turn"),
                    }
            out.append(
                {
                    "id": mid,
                    "seed": seed,
                    "config": json.loads(cfg),
                    "latest": latest,
                    "winner": winner,
                    "result": result,
                    "created": created,
                    "summary": summary,
                    "usage": usage_map.get(mid, empty_usage),
                }
            )
        return out

    def match_info(self, mid):
        row = self.db.execute(
            "SELECT id, seed, config, latest, winner, result, created FROM matches WHERE id=?",
            (mid,),
        ).fetchone()
        if not row:
            raise ValueError("找不到坦克对局")
        return {
            "id": row[0],
            "seed": row[1],
            "config": json.loads(row[2]),
            "latest": row[3],
            "winner": row[4],
            "result": row[5],
            "created": row[6],
        }

    def create(self, seed, models, max_turns=80):
        seats = list(models.keys())
        cfg = {"models": models, "max_turns": max_turns, "seats": seats}
        state = ricochet.create(seed, seats=seats, max_turns=max_turns)
        now = int(time.time())
        cur = self.db.execute(
            "INSERT INTO matches(seed,config,latest,winner,result,created) VALUES(?,?,0,'','',?)",
            (seed, json.dumps(cfg, ensure_ascii=False), now),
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
                "id": self.active_id(),
                "matches": self.listing(),
            }
            if include_models:
                data["models"] = MODELS.copy()
            return data

    def control(self, body):
        with self.lock:
            action = body.get("action")
            mid = self.active_id()
            if action == "pause":
                self.status["running"] = False
            elif action == "speed":
                spd = body.get("speed")
                if spd not in (0.5, 1, 2, 4):
                    raise ValueError("无效速度")
                self.status["speed"] = spd
            elif action == "seat_model":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停并等待当前回合结束")
                m = self.match_info(mid)
                seat = body.get("seat")
                key = body.get("model")
                models = dict(m["config"]["models"])
                if seat not in models:
                    raise ValueError("未知席位")
                if key != "local" and key not in MODELS:
                    raise ValueError("所选模型不可用")
                models[seat] = key
                cfg = dict(m["config"], models=models)
                self.db.execute(
                    "UPDATE matches SET config=? WHERE id=?",
                    (json.dumps(cfg, ensure_ascii=False), mid),
                )
                self.db.commit()
                self.status["error"] = ""
            elif action == "select":
                if self.status["busy"]:
                    raise ValueError("正在结算当前回合，请稍候")
                target = int(body["target"])
                self.match_info(target)
                self._set_active(target)
                self.status.update(running=False, single=False, error="", streams={})
            elif action == "delete":
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停当前对局再删除")
                target = int(body["target"])
                self.match_info(target)
                self.db.execute("DELETE FROM frames WHERE match_id=?", (target,))
                self.db.execute("DELETE FROM calls WHERE match_id=?", (target,))
                self.db.execute("DELETE FROM matches WHERE id=?", (target,))
                self.db.commit()
                if target == mid:
                    row = self.db.execute(
                        "SELECT id FROM matches ORDER BY id DESC LIMIT 1"
                    ).fetchone()
                    if row:
                        self._set_active(row[0])
                    else:
                        self.create(8842, _default_models(4), max_turns=80)
                self.status.update(error="", streams={})
            elif action in ("new", "play", "step", "resume"):
                if self.status["busy"]:
                    raise ValueError("正在结算当前回合，请稍候")
                if action == "new":
                    raw_models = body.get("models") or _default_models(4)
                    if list(raw_models) not in [list(SEAT_IDS[:2]), list(SEAT_IDS)]:
                        raise ValueError("坦克大战须为 2 或 4 名玩家")
                    for v in raw_models.values():
                        if v != "local" and v not in MODELS:
                            raise ValueError("存在不可用的模型")
                    seed = int(body.get("seed", int(time.time()) % 1000000))
                    max_turns = max(20, min(200, int(body.get("max_turns", 80))))
                    mid = self.create(seed, raw_models, max_turns=max_turns)
                elif action == "resume":
                    mid = int(body["target"])
                    self.match_info(mid)
                    self._set_active(mid)
                m = self.match_info(mid)
                if m["result"]:
                    raise ValueError("对局已结束")
                self.status.update(
                    running=True,
                    single=action == "step",
                    error="",
                    streams={},
                )
            else:
                raise ValueError("未知操作")
            self.lock.notify_all()

    def _loop(self):
        while True:
            with self.lock:
                if not self.status["running"]:
                    self.lock.wait(timeout=30)
                    continue
                mid = self.active_id()
                m = self.match_info(mid)
                if m["result"]:
                    self.status["running"] = False
                    continue
                cur = json.loads(
                    self.db.execute(
                        "SELECT state FROM frames WHERE match_id=? AND turn=?",
                        (mid, m["latest"]),
                    ).fetchone()[0]
                )
                alive_seats = [s for s in cur["seats"] if cur["tanks"][s]["alive"]]
                started_at = time.time()
                self.status["busy"] = True
                self.status["streams"] = {
                    s: {
                        "seat": s,
                        "turn": cur["turn"] + 1,
                        "thought": "",
                        "started": started_at,
                        "done": False,
                    }
                    for s in alive_seats
                }

            def publish(seat, thought):
                with self.lock:
                    if self.active_id() == mid:
                        prev = self.status["streams"].get(seat) or {}
                        self.status["streams"][seat] = {
                            "seat": seat,
                            "turn": cur["turn"] + 1,
                            "thought": thought,
                            "started": prev.get("started", started_at),
                            "done": False,
                        }

            def on_done(seat, d):
                with self.lock:
                    if self.active_id() == mid:
                        prev = self.status["streams"].get(seat) or {}
                        self.status["streams"][seat] = {
                            "seat": seat,
                            "turn": cur["turn"] + 1,
                            "thought": d.get("thought") or "",
                            "failed": d.get("failed") or "",
                            "seconds": d.get("seconds"),
                            "reasoning_tokens": d.get("reasoning_tokens"),
                            "started": prev.get("started", started_at),
                            "done": True,
                        }

            start = time.monotonic()
            try:
                decisions = decide_turn(cur, m["config"], publish=publish, on_done=on_done)
                actions = {s: d["action"] for s, d in decisions.items()}
                simulate = ricochet.step if cur.get("mode") == "ricochet" else step_turn
                nxt, events = simulate(cur, actions)
                now = int(time.time())
                with self.lock:
                    self.db.execute(
                        "INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                        (
                            mid,
                            nxt["turn"],
                            json.dumps(nxt, ensure_ascii=False),
                            json.dumps(events, ensure_ascii=False),
                        ),
                    )
                    for s, d in decisions.items():
                        self.db.execute(
                            "INSERT INTO calls(match_id,turn,seat,model,thought,response,failed,seconds,created,input_tokens,output_tokens,reasoning_tokens,cached_tokens) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (
                                mid,
                                nxt["turn"],
                                s,
                                d["model"],
                                d["thought"],
                                d["response"],
                                d["failed"],
                                d["seconds"],
                                now,
                                d.get("input_tokens"),
                                d.get("output_tokens"),
                                d.get("reasoning_tokens"),
                                d.get("cached_tokens"),
                            ),
                        )
                    self.db.execute(
                        "UPDATE matches SET latest=?, winner=?, result=? WHERE id=?",
                        (nxt["turn"], nxt.get("winner") or "", nxt.get("result") or "", mid),
                    )
                    self.db.commit()
                    self.status["streams"] = {}
                    self.status["busy"] = False
                    if nxt.get("result") or self.status.get("single"):
                        self.status["running"] = False
                    else:
                        delay = max(0.08, 1.0 / self.status["speed"] - (time.monotonic() - start))
                        self.lock.wait(timeout=delay)
            except Exception as exc:  # noqa: BLE001
                with self.lock:
                    self.status.update(
                        running=False,
                        busy=False,
                        streams={},
                        error=f"坦克推理暂停 · {type(exc).__name__}: {str(exc)[:100]}",
                    )


manager = TankManager()
