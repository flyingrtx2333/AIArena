"""SQLite-backed supervisor and live stream manager for AI Tetris Arena."""

import json
import os
import sqlite3
import threading
import time
from pathlib import Path

from games import router_pricing, usage_audit
from games.match_listing import MatchListing
from games.tetris import banter
from games.tetris.ai import FAST_LIMIT, decide_turn
from games.tetris.engine import SEAT_IDS, board_metrics, new_state, step_turn
from provider import MODELS, ROOT

RETRY_DELAYS = (1, 2)


class TurnPaused(Exception):
    pass


def _db_path():
    if os.environ.get("ORBIT_TETRIS_DB"):
        return Path(os.environ["ORBIT_TETRIS_DB"])
    if os.environ.get("ORBIT_DB"):
        return Path(os.environ["ORBIT_DB"]).parent / "tetris.db"
    return ROOT / "runs" / "tetris.db"


def _default_models(count=4):
    cloud = [k for k in MODELS if "|" in k]
    chosen = []
    if cloud:
        for i in range(count):
            chosen.append(cloud[i % len(cloud)])
    else:
        chosen = ["local"] * count
    return {SEAT_IDS[i]: chosen[i] for i in range(count)}


class TetrisManager:
    def __init__(self):
        self.lock = threading.Condition()
        self._match_listing = MatchListing()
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
        self.db.execute("CREATE INDEX IF NOT EXISTS calls_match_turn ON calls(match_id,turn)")
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}
        for col in ("input_tokens", "output_tokens", "reasoning_tokens", "cached_tokens"):
            if col not in cols:
                self.db.execute(f"ALTER TABLE calls ADD COLUMN {col} INTEGER")
        # A successful seat can wait across pauses and service restarts.
        if "action_json" not in cols:
            self.db.execute("ALTER TABLE calls ADD COLUMN action_json TEXT")
        if "retry_limit" not in cols:
            self.db.execute("ALTER TABLE calls ADD COLUMN retry_limit INTEGER")
        self.db.execute("CREATE INDEX IF NOT EXISTS calls_model_tokens ON calls(model,input_tokens,output_tokens)")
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
            self.create(202601, _default_models(4), max_turns=120)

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
                players = json.loads(state_json).get("players") or {}
                for seat, p in players.items():
                    summary[seat] = {
                        "score": p.get("score", 0),
                        "lines": p.get("lines", 0),
                        "garbage_sent": p.get("garbage_sent", 0),
                        "alive": p.get("alive", True),
                        "ko_turn": p.get("ko_turn"),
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
            raise ValueError("找不到方块对局")
        return {
            "id": row[0],
            "seed": row[1],
            "config": json.loads(row[2]),
            "latest": row[3],
            "winner": row[4],
            "result": row[5],
            "created": row[6],
        }

    def create(self, seed, models, max_turns=120):
        seats = list(models.keys())
        cfg = {"models": models, "max_turns": max_turns, "seats": seats}
        state = new_state(seed, seats=seats, max_turns=max_turns)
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
                "elapsed": int(time.monotonic() - self.turn_start) if self.status["busy"] else 0,
                "error": self.status["error"],
                "speed": self.status["speed"],
                "streams": dict(self.status["streams"]),
                "id": self.active_id(),
                "matches": self._match_listing.read(self.db, self.listing),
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
                usage_audit.delete_match_calls(self.db, target)
                self.db.execute("DELETE FROM matches WHERE id=?", (target,))
                self.db.commit()
                if target == mid:
                    row = self.db.execute(
                        "SELECT id FROM matches ORDER BY id DESC LIMIT 1"
                    ).fetchone()
                    if row:
                        self._set_active(row[0])
                    else:
                        self.create(202601, _default_models(4), max_turns=120)
                self.status.update(error="", streams={})
            elif action in ("new", "play", "step", "resume"):
                if self.status["busy"]:
                    raise ValueError("正在结算当前回合，请稍候")
                if action == "new":
                    raw_models = body.get("models") or _default_models(int(body.get("count", 4)))
                    if len(raw_models) not in (2, 3, 4):
                        raise ValueError("参赛人数须为 2 至 4")
                    for v in raw_models.values():
                        if v != "local" and v not in MODELS:
                            raise ValueError("存在不可用的模型")
                    seed = int(body.get("seed", int(time.time()) % 1000000))
                    max_turns = max(20, min(300, int(body.get("max_turns", 120))))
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

    def previous_turn(self, mid, turn, models):
        """Only completed public results, including after resuming a saved match."""
        if not turn or all(key == "local" for key in models.values()):
            return {}
        row = self.db.execute(
            "SELECT state FROM frames WHERE match_id=? AND turn=?", (mid, turn - 1)
        ).fetchone()
        before = json.loads(row[0])["players"] if row else {}
        previous = {}
        # A turn can have multiple attempts. Only the final one counts for dialogue.
        for seat, model, seconds, failed, output, reasoning in self.db.execute(
            """SELECT seat,model,seconds,failed,output_tokens,reasoning_tokens
               FROM calls WHERE match_id=? AND turn=? ORDER BY seq""",
            (mid, turn),
        ):
            info = previous[seat] = {"score": before.get(seat, {}).get("score")}
            if seat in before:
                info["height"] = board_metrics(before[seat]["board"])[1]
            if models.get(seat) != model:
                info["changed"] = True
            elif model != "local":
                if failed:  # Legacy matches could advance after a failed call.
                    info["failures"] = 1
                elif seconds > 0:
                    info["seconds"] = seconds
                # A full reasoning reply or an empty, exhausted completion can
                # use more room. Transport and parsing failures never qualify.
                if reasoning and (output or 0) >= FAST_LIMIT and (not failed or failed.startswith("EmptyReply:")):
                    info["needs_reasoning_room"] = True
        return previous

    def _collect_turn(self, mid, cur, config, previous, publish):
        turn = cur["turn"] + 1
        actions = {}
        # Keep retry hints out of the completed turn's public recap.
        context = {s: dict(info) for s, info in previous.items()}
        with self.lock:
            rows = self.db.execute(
                """SELECT seat,model,action_json,thought,seconds,retry_limit FROM calls
                   WHERE match_id=? AND turn=? ORDER BY seq""", (mid, turn)
            ).fetchall()
        for seat, model, action, thought, seconds, limit in rows:
            if model != config["models"].get(seat):
                continue
            if action:
                actions[seat] = json.loads(action)
                publish(seat, thought, ready=True, seconds=seconds)
            elif limit:
                context.setdefault(seat, {})["retry_limit"] = limit

        def record(seat, d):
            # Store every attempt, including billed empty replies, before any
            # frame is committed. Never send another player's choice to a model.
            action = None if d["failed"] else d["action"]
            with self.lock, self.db:
                cursor = self.db.execute(
                    """INSERT INTO calls(match_id,turn,seat,model,thought,response,failed,seconds,
                       created,input_tokens,output_tokens,reasoning_tokens,cached_tokens,action_json,retry_limit)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (mid, turn, seat, d["model"], d["thought"], d["response"], d["failed"],
                     d["seconds"], int(time.time()), d.get("input_tokens"), d.get("output_tokens"),
                     d.get("reasoning_tokens"), d.get("cached_tokens"),
                     json.dumps(action, ensure_ascii=False) if action else None, d.get("retry_limit")),
                )
                router_pricing.save(self.db, cursor.lastrowid, d["model"], d)
            if action:
                actions[seat] = action
                publish(seat, d["thought"], ready=True, seconds=d["seconds"])
            else:
                publish(seat, d["failed"], failed=True)

        for attempt in range(len(RETRY_DELAYS) + 1):
            decisions = decide_turn(cur, config, publish=publish, on_ready=record,
                                    previous=context, skip=actions)
            failed = {s: d for s, d in decisions.items() if d["failed"]}
            if not failed:
                return actions
            if attempt == len(RETRY_DELAYS):
                break
            for seat, d in failed.items():
                context.setdefault(seat, {})["retry_limit"] = d["retry_limit"]
                publish(seat, d["failed"], retry=attempt + 1, retries=len(RETRY_DELAYS))
            with self.lock:
                if self.lock.wait_for(lambda: not self.status["running"], timeout=RETRY_DELAYS[attempt]):
                    break
        seats = "、".join(failed)
        raise TurnPaused(f"第 {turn} 回合 · {seats} 席决策失败，未落子。点击播放重试本回合。")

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
                self.turn_start = time.monotonic()
                self.status["busy"] = True
                self.status["streams"] = {}

            def publish(seat, thought, *, match_id=mid, turn=cur["turn"] + 1, **details):
                with self.lock:
                    if self.active_id() == match_id:
                        self.status["streams"][seat] = {
                            "seat": seat,
                            "turn": turn,
                            "thought": thought,
                            **details,
                        }

            start = self.turn_start
            try:
                with self.lock:
                    previous = self.previous_turn(mid, cur["turn"], m["config"]["models"])
                actions = self._collect_turn(mid, cur, m["config"], previous, publish)
                nxt, events = step_turn(cur, actions)
                earlier = banter.transcript(cur, previous)
                if earlier:
                    nxt["earlier_speech"] = earlier
                else:
                    nxt.pop("earlier_speech", None)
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
                        delay = max(0.08, 1.2 / self.status["speed"] - (time.monotonic() - start))
                        self.lock.wait(timeout=delay)
            except Exception as exc:  # noqa: BLE001
                with self.lock:
                    self.db.rollback()
                    self.status.update(
                        running=False,
                        busy=False,
                        streams={},
                        error=str(exc) if isinstance(exc, TurnPaused) else f"方块推理暂停 · {type(exc).__name__}: {str(exc)[:100]}",
                    )


manager = TetrisManager()
