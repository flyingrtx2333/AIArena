"""Durable 1v1 programming tournaments, independent of the free-play supervisor."""

import json
import logging
import threading
import time
import zlib
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import ExitStack

from aiarena.models.catalog import MODELS
from aiarena.models.model_names import family, program_cast, route_key
from games.tank import cup_drills, cup_pool, cup_practice, cup_rules, physics, program, ricochet


_PARALLEL = 4
_SCHEMA = """
CREATE TABLE IF NOT EXISTS tank_cups (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL,
    seeds TEXT NOT NULL, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS cup_players (
    cup INTEGER NOT NULL, player INTEGER NOT NULL, model TEXT NOT NULL, label TEXT NOT NULL,
    phase TEXT NOT NULL DEFAULT 'pending', error TEXT NOT NULL DEFAULT '',
    started INTEGER, repaired INTEGER NOT NULL DEFAULT 0, receipt INTEGER, cast_model TEXT,
    PRIMARY KEY (cup, player)
);
CREATE TABLE IF NOT EXISTS cup_games (
    cup INTEGER NOT NULL, number INTEGER NOT NULL, round INTEGER NOT NULL,
    seed INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL,
    turn INTEGER NOT NULL DEFAULT 0, winner TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL DEFAULT '', fault TEXT NOT NULL DEFAULT '', stats TEXT NOT NULL DEFAULT '{}',
    settled INTEGER,
    PRIMARY KEY (cup, number)
);
CREATE INDEX IF NOT EXISTS pending_cup ON cup_games(cup,number) WHERE result='';
CREATE TABLE IF NOT EXISTS cup_maps (
    cup INTEGER NOT NULL, seed INTEGER NOT NULL, opening BLOB NOT NULL,
    PRIMARY KEY (cup, seed)
);
CREATE TABLE IF NOT EXISTS cup_frames (
    cup INTEGER NOT NULL, number INTEGER NOT NULL, turn INTEGER NOT NULL, state BLOB NOT NULL,
    PRIMARY KEY (cup, number, turn)
);
"""


def _pack(state):
    return zlib.compress(json.dumps(state, ensure_ascii=False, separators=(",", ":")).encode(), 2)


def _rules(body):
    speed = body.get("shell_speed", physics.SHELL_SPEED)
    limit = body.get("max_bounces", physics.MAX_BOUNCES)
    # At 80 ticks/turn, 8.0 advances 0.1 per tick, below the 0.11 wall collision width.
    def valid_speed(value):
        return type(value) in (int, float) and 2 <= value <= 8 and round(value, 1) == value

    if not valid_speed(speed):
        raise ValueError("初始弹速须为 2.0 至 8.0，最多一位小数")
    # Older clients omit the cap. Preserve their original acceleration ceiling.
    cap = body.get("speed_cap", max(speed, min(physics.MAX_SHELL_SPEED, round(speed + 2, 1))))
    if not valid_speed(cap) or cap < speed:
        raise ValueError("弹速上限须介于初始弹速和 8.0 之间，最多一位小数")
    if type(limit) is not int or not 0 <= limit <= 99:
        raise ValueError("反弹上限须为 0 至 99 的整数")
    try:
        program.check_sandbox()
    except (program.BadStrategy, ImportError, OSError):
        raise ValueError("编程沙盒不可用") from None
    return dict(shell_speed=speed, max_bounces=limit, speed_cap=cap)


def _entry(key):
    return isinstance(key, str) and "|" in key and key in MODELS and route_key(key) in MODELS


def _duel_pool():
    return cup_pool.open_pool(_PARALLEL)


def _turn(frame, scripts, raw, *, observation=None):
    state = json.loads(zlib.decompress(frame))
    memory = state.pop("_memory", {})
    features = program.check_sandbox()
    sandboxes = cup_pool.begin(state["turn"] + 1)

    def decide(seat):
        view = features(state, seat)
        if observation is not None and seat == observation.seat and "moves" in view:
            observation.exits = sum(not move["oldHit"] for move in view["moves"])
        view["memory"] = memory.get(seat, {})
        start = time.perf_counter()
        action = program.execute(scripts[seat], view, sandbox=sandboxes.get(seat))
        return action, view["memory"], round((time.perf_counter() - start) * 1000, 2)

    actions, elapsed, fault = {}, {}, ""
    with ThreadPoolExecutor(max_workers=2) as seats:
        jobs = {s: seats.submit(decide, s) for s in "AB"}
        for s, job in jobs.items():
            try:
                actions[s], memory[s], elapsed[s] = job.result()
            except program.ScriptError as exc:
                if observation is not None and s == observation.seat:
                    observation.diagnostic = exc.diagnostic
                fault += s
    if fault:
        cup_pool.finish()
        winner = {"A": "B", "B": "A", "AB": ""}[fault]
        return None, state["turn"], winner, f"{fault} 策略执行失败", fault, raw

    before = state
    state, _ = ricochet.step(before, actions)
    if state["result"]:
        cup_pool.finish()
    if observation is not None:
        observation.record(before, actions, state)
    stats = json.loads(raw)
    cup_rules.accumulate(stats, state, elapsed)
    frame = _pack({**state, "_memory": memory})
    return frame, state["turn"], state["winner"] or "", state["result"] or "", "", json.dumps(stats)


class Cups:
    def __init__(self, manager):
        self.manager = manager
        self.db, self.lock = manager.db, manager.lock
        self.db.executescript(_SCHEMA + cup_practice.SCHEMA)
        # Legacy cups settled strictly by game number. Leave their records untouched.
        if "settled" not in {r[1] for r in self.db.execute("PRAGMA table_info(cup_games)")}:
            self.db.execute("ALTER TABLE cup_games ADD COLUMN settled INTEGER")
        if "cast_model" not in {r[1] for r in self.db.execute("PRAGMA table_info(cup_players)")}:
            self.db.execute("ALTER TABLE cup_players ADD COLUMN cast_model TEXT")
        self.playing = set()
        self.trial_live = {}
        self._archived_activity = {}
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.worker = None
        self.active = None
        # Skipped requests may still be in transit. Keep their ledger callbacks
        # alive without tying the tournament supervisor to their network timeout.
        self.writers = ThreadPoolExecutor(max_workers=32, thread_name_prefix="CupWriter")

    def start(self):
        with self.lock, self.db:
            if self.worker:
                return
            cup_practice.recover(self.db)
            # A paid request with no durable receipt must never be silently sent twice.
            self.db.execute("""UPDATE cup_players SET phase='failed',error='服务重启时请求中断'
                WHERE phase IN ('writing','repairing')""")
            self.db.execute("""UPDATE tank_cups SET status='failed',error='部分策略未就绪'
                WHERE status='running' AND id IN (SELECT cup FROM cup_players WHERE phase='failed')""")
            self.worker = threading.Thread(target=self._loop, name="TankCups", daemon=True)
            self.worker.start()

    def close(self):
        self.stop.set()
        self.wake.set()
        if self.worker:
            self.worker.join()
        self.writers.shutdown(wait=True, cancel_futures=True)

    def create(self, body):
        models, seeds, name = body.get("models"), body.get("seeds"), body.get("name", "")
        if not isinstance(name, str) or len(name.strip()) > 60:
            raise ValueError("赛事名称最多 60 个字")
        if not isinstance(models, list) or not 2 <= len(models) <= 32 or not all(map(_entry, models)):
            raise ValueError("请选择 2 至 32 个已启用的模型")
        routes = [route_key(model) for model in models]
        if len(set(routes)) != len(models):
            raise ValueError("请勿重复选择同一模型")
        if (not isinstance(seeds, list) or not 1 <= len(seeds) <= 10
                or any(type(s) is not int or abs(s) >= 2**53 for s in seeds)
                or len(set(map(abs, seeds))) != len(seeds)):
            raise ValueError("请选择 1 至 10 张不同的地图，种子须为安全整数")
        rules = _rules(body)
        openings = []
        for seed in seeds:
            opening = ricochet.create(seed, "AB", 80)
            opening.update(rules)
            openings.append((seed, _pack(opening)))
        with self.lock, self.db:
            cid = self.db.execute(
                "INSERT INTO tank_cups(name,created,seeds,status) VALUES(?,?,?,'running')",
                (name.strip(), int(time.time()), json.dumps(seeds)),
            ).lastrowid
            self.db.executemany("INSERT INTO cup_maps VALUES(?,?,?)",
                                [(cid, seed, frame) for seed, frame in openings])
            cup_practice.register(self.db, cid, seeds, rules)
            # Scores and receipts always use the underlying route. Pin the selected
            # portrait separately so a later binding change cannot recast a cup.
            self.db.executemany("INSERT INTO cup_players(cup,player,model,label,cast_model) VALUES(?,?,?,?,?)",
                                [(cid, i, route, MODELS[route], key if key != route else None)
                                 for i, (key, route) in enumerate(zip(models, routes))])
            self._schedule(cid, range(len(models)), seeds)
        self.wake.set()
        return cid

    def _schedule(self, cid, players, seeds):
        games = cup_rules.schedule(len(players), seeds)
        self.db.executemany(
            "INSERT INTO cup_games(cup,number,round,seed,a,b) VALUES(?,?,?,?,?,?)",
            ((cid, n, r, seed, players[a], players[b]) for n, (r, seed, a, b) in enumerate(games, 1)),
        )

    def _skip(self, cid, body):
        row = self.db.execute("""SELECT seeds,status,stage,version FROM tank_cups
            LEFT JOIN cup_preparation ON cup=id WHERE id=?""", (cid,)).fetchone()
        if not row or row[1] == "finished" or row[2] == "frozen" or self.db.execute(
                "SELECT 1 FROM cup_games WHERE cup=? AND (turn>0 OR result!='') LIMIT 1", (cid,)).fetchone():
            raise ValueError("赛事已开打或不存在，不能重排")
        seeds, status, stage, version = row
        players = self.db.execute("""SELECT player,phase,receipt,program IS NOT NULL
            FROM cup_players LEFT JOIN calls ON seq=receipt
            WHERE cup=? AND phase!='skipped' ORDER BY player""", (cid,)).fetchall()
        ready = {i for i, phase, _, saved in players if phase == "ready" and saved}
        if "player" in body:
            i = body["player"]
            if (stage is None or type(body.get("version")) is not int or body["version"] != version
                    or type(i) is not int or not any(i == p[0] for p in players)):
                raise ValueError("参赛状态已变更，请刷新")
            remove = [i]
        else:
            # Preserve the previous all-failures action, including legacy cups.
            remove = [i for i, phase, receipt, _ in players if phase == "failed" and not receipt]
            if (status not in ("failed", "paused") or not remove or len(remove) + len(ready) != len(players)
                    or body.get("failed") != remove or not all(type(i) is int for i in body["failed"])):
                raise ValueError("参赛状态已变更，请刷新")
        keep = [p[0] for p in players if p[0] not in remove]
        if len(keep) < 2:
            raise ValueError("至少保留 2 个参赛模型")
        # Stable IDs keep all previous receipts, trials and billing on their original seats.
        self.db.executemany("UPDATE cup_players SET phase='skipped' WHERE cup=? AND player=?",
                            [(cid, i) for i in remove])
        self.db.execute("DELETE FROM cup_games WHERE cup=?", (cid,))
        self._schedule(cid, keep, json.loads(seeds))
        changed = self.db.execute("UPDATE cup_preparation SET version=version+1 WHERE cup=?", (cid,))
        if stage is None:
            return self.db.execute("UPDATE tank_cups SET status='running',error='' WHERE id=?", (cid,))
        if stage == "draft" and ready.issuperset(keep):
            return self.db.execute("UPDATE tank_cups SET status='waiting',error='' WHERE id=?", (cid,))
        # Skipping never resumes paused work or retries another failed author.
        return changed

    def _rewrite(self, cid, body):
        # Only reset an idle pre-match round. A paused writer may still be saving a receipt.
        row = self.db.execute("""SELECT seeds,version FROM tank_cups JOIN cup_preparation ON id=cup
            WHERE id=? AND status IN ('waiting','failed','paused') AND stage IN ('draft','review')
            AND NOT EXISTS (SELECT 1 FROM cup_games WHERE cup=id AND (turn>0 OR result!=''))
            AND NOT EXISTS (SELECT 1 FROM cup_players WHERE cup=id AND phase IN ('writing','repairing'))""",
                              (cid,)).fetchone()
        if not row or self.active == cid or type(body.get("version")) is not int or body["version"] != row[1]:
            raise ValueError("仅可在赛前空闲时修改规则，请刷新赛事状态")
        if not {"shell_speed", "speed_cap", "max_bounces"} <= body.keys():
            raise ValueError("请填写完整弹道规则")
        rules = _rules(body)
        for seed in json.loads(row[0]):
            blob, = self.db.execute("SELECT opening FROM cup_maps WHERE cup=? AND seed=?", (cid, seed)).fetchone()
            opening = json.loads(zlib.decompress(blob))
            opening.update(rules)
            self.db.execute("UPDATE cup_maps SET opening=? WHERE cup=? AND seed=?", (_pack(opening), cid, seed))
        # Calls (including prior programs and usage) are immutable. Only current selections expire.
        for table in ("cup_validation", "cup_retests", "cup_trials"):
            self.db.execute(f"DELETE FROM {table} WHERE cup=?", (cid,))
        self.db.execute("""UPDATE cup_players SET phase='pending',started=NULL,receipt=NULL,repaired=0,error=''
                           WHERE cup=? AND phase!='skipped'""", (cid,))
        self.db.execute("""UPDATE cup_preparation SET stage='draft',version=version+1,openings=? WHERE cup=?""",
                        (cup_practice._openings(json.loads(row[0]), rules), cid))
        return self.db.execute("UPDATE tank_cups SET status='running',error='' WHERE id=?", (cid,))

    def control(self, body):
        action = body["action"]
        if action == "cup_new":
            return self.create(body)
        cid = body.get("cup")
        if type(cid) is not int or not 0 < cid < 2**63:
            raise ValueError("无效赛事")
        with self.lock, self.db:
            if action in ("cup_trial", "cup_revise", "cup_start"):
                changed = cup_practice.control(self.db, cid, body)
            elif action == "cup_rewrite":
                changed = self._rewrite(cid, body)
            elif action == "cup_pause":
                changed = self.db.execute("UPDATE tank_cups SET status='paused' WHERE id=? AND status='running'", (cid,))
            elif action == "cup_resume":
                changed = self.db.execute("""UPDATE tank_cups SET status='running',error=''
                    WHERE id=? AND status IN ('paused','failed')""", (cid,))
                if changed.rowcount:
                    self.db.execute("""UPDATE cup_players SET phase='pending',error='',started=NULL
                        WHERE cup=? AND phase='failed' AND receipt IS NULL""", (cid,))
            elif action == "cup_retry":
                player = body.get("player")
                if type(player) is not int or not 0 <= player < 32:
                    raise ValueError("无效参赛模型")
                # A single retry must never start other pending, paused requests.
                changed = self.db.execute("""UPDATE tank_cups SET status='running',error=''
                    WHERE id=? AND (status='running' OR (status IN ('failed','paused') AND NOT EXISTS (
                        SELECT 1 FROM cup_players WHERE cup=? AND phase='pending')))""", (cid, cid))
                if changed.rowcount:
                    changed = self.db.execute("""UPDATE cup_players SET phase='pending',error='',started=NULL
                        WHERE cup=? AND player=? AND phase='failed' AND receipt IS NULL""", (cid, player))
            elif action == "cup_skip":
                changed = self._skip(cid, body)
            else:
                raise ValueError("无效赛事操作")
            if not changed.rowcount:
                raise ValueError("赛事状态已变更，请刷新")
        self.wake.set()
        return cid

    def _running(self, cid):
        return not self.stop.is_set() and self.db.execute(
            "SELECT 1 FROM tank_cups WHERE id=? AND status='running'", (cid,)
        ).fetchone()

    def _loop(self):
        with ExitStack() as stack:
            self._serve(stack)

    def _serve(self, stack):
        pool = None
        while not self.stop.is_set():
            self.wake.clear()
            if self.stop.is_set():
                return
            with self.lock:
                row = self.db.execute("SELECT id FROM tank_cups WHERE status='running' ORDER BY id LIMIT 1").fetchone()
                self.active = row[0] if row else None
            if not row:
                # Keep warmed workers across the manual review, then release idle RAM.
                if not self.wake.wait(120 if pool else None):
                    stack.close()
                    pool = None
                continue
            cid = row[0]
            try:
                if pool is None:
                    pool = stack.enter_context(_duel_pool())
                self._run(cid, pool)
                with self.lock:
                    waiting = self.db.execute("SELECT status FROM tank_cups WHERE id=?", (cid,)).fetchone() == ("waiting",)
                if not waiting:
                    stack.close()
                    pool = None
            except Exception as exc:
                stack.close()
                pool = None
                logging.getLogger(__name__).error("Tank cup %s interrupted (%s)", cid, type(exc).__name__)
                with self.lock, self.db:
                    self.db.execute("""UPDATE tank_cups SET status='failed',error='赛事中断，请检查沙盒或存储后继续'
                        WHERE id=? AND status='running'""", (cid,))

    def _prepare(self, cid, state, views, player, revision=None):
        index, model, repaired = player

        def skipped():
            return self.db.execute("SELECT 1 FROM cup_players WHERE cup=? AND player=? AND phase='skipped'",
                                   (cid, index)).fetchone()

        def progress(started, repairing):
            with self.lock, self.db:
                if skipped() or not self._running(cid):
                    raise program.BadStrategy("已暂停，等待继续")
                if revision:
                    self.db.execute("""UPDATE cup_trials SET revision='sending', started=?
                        WHERE cup=? AND player=? AND revision='queued'""", (int(time.time()), cid, index))
                    return
                self.db.execute("""UPDATE cup_players SET phase=?, started=coalesce(started,?),
                    repaired=max(repaired,?) WHERE cup=? AND player=?""",
                    ("repairing" if repairing else "writing", int(time.time()), repairing, cid, index))

        def save(seat, row, code):
            # Negative ledger IDs are reserved for tournaments. One receipt per
            # transport attempt, including invalid code, never copied to a duel.
            with self.lock, self.db:
                seq = self.manager._record_call(-cid, 0, seat, row)
                ignored = skipped()
                self.db.execute("UPDATE calls SET trace=?,program=? WHERE seq=?",
                                (row.get("trace"), None if ignored else code, seq))
                if ignored:
                    return
                if revision:
                    outcome = "fallback" if not code else "kept" if code == revision[0] else "changed"
                    self.db.execute("""UPDATE cup_trials SET revision=?,error=? WHERE cup=? AND player=?""",
                                    (outcome, row["failed"], cid, index))
                    if outcome != "changed":
                        return
                if code:
                    self.db.execute("""UPDATE cup_players SET receipt=?,phase='ready',error=''
                        WHERE cup=? AND player=?""", (seq, cid, index))

        def validate(code):
            for seat in "AB":
                program.execute(code, dict(views[seat]), checking=True)

        with self.lock:
            if not self._running(cid):
                return
        try:
            if not _entry(route_key(model)):
                raise ValueError
            program.generate(state, str(index + 1), model, validate, save, progress,
                             can_repair=not repaired, revision=revision)
            return
        except program.BadStrategy as exc:
            error = str(exc)
        except ValueError:
            error = "模型或沙盒配置无效"
        with self.lock, self.db:
            if skipped():
                return
            if revision:
                self.db.execute("""UPDATE cup_trials SET revision='fallback',error=?
                                   WHERE cup=? AND player=? AND revision IN ('queued','sending')""",
                                (error, cid, index))
                return
            self.db.execute("UPDATE cup_players SET phase='failed',error=? WHERE cup=? AND player=?",
                            (error, cid, index))

    def _authors(self, cid, revising=False):
        if revising:
            return self.db.execute("""SELECT p.player,coalesce(p.cast_model,p.model),p.repaired,
                    c.program,t.reports FROM cup_trials t JOIN cup_players p USING(cup,player)
                    JOIN calls c ON c.seq=t.draft WHERE t.cup=? AND t.revision='queued'
                    AND p.phase='ready'""", (cid,)).fetchall()
        return self.db.execute("""SELECT player,coalesce(cast_model,model),repaired,NULL,NULL
                    FROM cup_players WHERE cup=? AND phase='pending' ORDER BY player""", (cid,)).fetchall()

    def _write(self, cid, *, revising=False):
        with self.lock:
            if not self._authors(cid, revising):
                return
        opening = self.frame(cid, 1, 0)["state"]
        features = program.check_sandbox()
        views = {s: features(opening, s) for s in "AB"}
        jobs = {}
        while True:
            self.wake.clear()
            with self.lock:
                for i, in self.db.execute("SELECT player FROM cup_players WHERE cup=? AND phase='skipped'", (cid,)):
                    if i in jobs:
                        jobs.pop(i).cancel()
                for i, job in list(jobs.items()):
                    if job.done():
                        job.result()
                        del jobs[i]
                if self._running(cid):
                    for i, model, repaired, code, reports in self._authors(cid, revising):
                        if i in jobs:
                            continue
                        revision = (code, cup_drills.feedback(json.loads(reports))) if revising else None
                        jobs[i] = self.writers.submit(self._prepare, cid, opening, views,
                                                      (i, model, repaired), revision)
                        jobs[i].add_done_callback(lambda _: self.wake.set())
            if not jobs:
                return
            self.wake.wait()

    def _run(self, cid, pool):
        with self.lock:
            row = self.db.execute("SELECT stage FROM cup_preparation WHERE cup=?", (cid,)).fetchone()
        stage = row[0] if row else None
        if stage in (None, "draft"):
            self._write(cid)
        elif stage == "revising":
            self._write(cid, revising=True)
            with self.lock, self.db:
                if not self._running(cid) or self._authors(cid, revising=True):
                    return
                if cup_practice.after_revision(self.db, cid):
                    stage = "retesting"
                    row = (stage,)
        if stage in cup_practice.LOCAL:
            try:
                trial_count = cup_practice.run(self, cid, pool, _turn, _PARALLEL, stage)
            finally:
                with self.lock:
                    self.trial_live.clear()
        with self.lock, self.db:
            if not self._running(cid):
                return
            # The owner can skip the last writer and start a new stage before
            # this pass wakes up. Never settle that newer stage from here.
            if row != self.db.execute("SELECT stage FROM cup_preparation WHERE cup=?", (cid,)).fetchone():
                return
            # A single-player retry may have arrived as the writer pool closed.
            if self.db.execute("SELECT 1 FROM cup_players WHERE cup=? AND phase='pending'", (cid,)).fetchone():
                return
            scripts = dict(self.db.execute("""SELECT player,program FROM cup_players LEFT JOIN calls ON seq=receipt
                WHERE cup=? AND phase!='skipped'""", (cid,)))
            if not all(scripts.values()):
                self.db.execute("UPDATE tank_cups SET status='failed',error='部分策略未就绪' WHERE id=?", (cid,))
                return
            if stage is not None and stage != "frozen":
                if stage in cup_practice.LOCAL and cup_practice.incomplete(self.db, cid, trial_count, stage):
                    return
                if stage in cup_practice.LOCAL or stage == "revising":
                    self.db.execute("UPDATE cup_preparation SET stage='review' WHERE cup=?", (cid,))
                self.db.execute("UPDATE tank_cups SET status='waiting' WHERE id=?", (cid,))
                return
            pending = deque(self.db.execute("""SELECT number,a,b,turn,stats FROM cup_games
                WHERE cup=? AND result='' ORDER BY number""", (cid,)))
            done = self._done(cid)

        # One outstanding turn per duel. The supervisor alone commits frames,
        # including in-flight turns on pause, before a restart can resume them.
        jobs, batch = {}, []
        free = cup_pool.available(pool, _PARALLEL)
        draining = False
        try:
            while True:
                with self.lock:
                    draining = draining or not self._running(cid)
                    if draining:
                        batch.clear()
                    while not draining and pending and free:
                        number, a, b, turn, raw = pending.popleft()
                        batch.append((number, a, b, self._blob(cid, number, turn), raw, free.pop()))
                        self.playing.add(number)
                    if not jobs and not batch:
                        if not draining:
                            with self.db:
                                self.db.execute("UPDATE tank_cups SET status='finished' WHERE id=?", (cid,))
                        return
                for number, a, b, frame, raw, lane in batch:
                    job = lane.executor.submit(_turn, frame, {"A": scripts[a], "B": scripts[b]}, raw)
                    jobs[job] = (number, a, b, lane)
                batch.clear()
                for job in wait(jobs, return_when=FIRST_COMPLETED).done:
                    number, a, b, lane = jobs.pop(job)
                    frame, turn, winner, result, fault, raw = job.result()
                    with self.lock, self.db:
                        if frame is not None:
                            self.db.execute("INSERT INTO cup_frames VALUES(?,?,?,?)", (cid, number, turn, frame))
                        if result:
                            free.append(lane)
                            done += 1
                            self.playing.remove(number)
                        else:
                            batch.append((number, a, b, frame, raw, lane))
                        self.db.execute("""UPDATE cup_games SET turn=?,winner=?,result=?,fault=?,stats=?,settled=?
                            WHERE cup=? AND number=?""",
                            (turn, winner, result, fault, raw, done if result else None, cid, number))
        finally:
            with self.lock:
                self.playing.clear()

    def _done(self, cid):
        return self.db.execute("SELECT count(*) FROM cup_games WHERE cup=? AND result!=''", (cid,)).fetchone()[0]

    def _blob(self, cid, number, turn):
        if turn == 0:
            row = self.db.execute("""SELECT opening FROM cup_games JOIN cup_maps USING(cup,seed)
                WHERE cup=? AND number=?""", (cid, number)).fetchone()
        else:
            row = self.db.execute("SELECT state FROM cup_frames WHERE cup=? AND number=? AND turn=?",
                                  (cid, number, turn)).fetchone()
        if not row:
            raise ValueError("找不到帧")
        return row[0]

    def frame(self, cid, number, turn):
        with self.lock:
            frame = self._blob(cid, number, turn)
        state = json.loads(zlib.decompress(frame))
        state.pop("_memory", None)
        return dict(turn=turn, state=state, events=state.get("events", []))

    def _players(self, cid, owner):
        players = []
        rows = self.db.execute("""SELECT p.player,coalesce(p.cast_model,p.model),p.label,p.phase,p.error,p.started,p.repaired,
            count(c.seq),sum(c.seconds),sum(c.input_tokens + c.output_tokens)
            FROM cup_players p LEFT JOIN calls c ON c.match_id=? AND c.seat=cast(p.player+1 AS TEXT)
            WHERE p.cup=? GROUP BY p.player ORDER BY p.player""", (-cid, cid))
        for i, model, label, phase, error, started, repaired, count, seconds, tokens in rows:
            if not owner:
                # The stable entry number disambiguates multiple versions of one family.
                model = program_cast({str(i+1): model})[0][str(i+1)]
                label = family(model)
            player = dict(id=i, model=model, label=label, phase=phase, repaired=bool(repaired),
                          attempts=count, seconds=round(seconds or 0, 2), tokens=tokens)
            if phase in ("writing", "repairing"):
                player["elapsed"] = max(0, int(time.time()) - started)
            if owner:
                player["error"] = error
            players.append(player)
        return players

    def listing(self, owner):
        with self.lock:
            items = []
            for cid, name, created, seeds, status, count, done, size in self.db.execute("""
                SELECT id,name,created,seeds,status,count(*),sum(g.result!=''),
                    (SELECT count(*) FROM cup_players WHERE cup=id AND phase!='skipped')
                FROM tank_cups JOIN cup_games g ON g.cup=id GROUP BY id ORDER BY id DESC"""):
                items.append(dict(id=cid, name=name, created=created, seeds=json.loads(seeds),
                                  status=status, total=count, done=done, size=size))
        return dict(owner=owner, cups=items)

    def _from_replay(self, cid, number):
        # Pre-upgrade results are immutable. Cache only derived counters, never
        # private script memory, and decompress outside the live game lock.
        key = cid, number
        with self.lock:
            if key in self._archived_activity:
                return self._archived_activity[key]
            frames = self.db.execute("""SELECT state FROM cup_frames
                WHERE cup=? AND number=? ORDER BY turn""", key).fetchall()
        summary = {}
        for frame, in frames:
            cup_rules.activity(summary, json.loads(zlib.decompress(frame)))
        with self.lock:
            self._archived_activity[key] = summary
        return summary

    def detail(self, cid, owner, after=None):
        with self.lock:
            row = self.db.execute("SELECT name,created,seeds,status,error FROM tank_cups WHERE id=?", (cid,)).fetchone()
            if not row:
                raise ValueError("找不到赛事")
            name, created, seeds, status, error = row
            players = self._players(cid, owner)
            preparation = cup_practice.describe(self.db, cid, players, owner)
            done = self._done(cid)
            if after is None or (preparation and preparation["stage"] != "frozen"):
                opening = self._blob(cid, 1, 0)
            else:
                opening = None
            if after is not None and not 0 <= after <= done:
                raise ValueError("无效赛程进度")
            active = self.active == cid and status == "running"
            if active:
                for i, counter in self.trial_live.items():
                    if "trial" in players[i]:
                        players[i]["trial"]["turn"] = counter.value
            playing = sorted(self.playing) if active else []
            # A patch carries all open boards and only newly settled results.
            # Recompute ranks from all finished games whenever the count changes.
            query = """SELECT number,round,seed,a,b,turn,winner,result,fault,stats,coalesce(settled,number)
                       FROM cup_games WHERE cup=?"""
            if after == done:
                query += " AND result='' AND turn>0"
            elif after is not None:
                query += " AND (result!='' OR turn>0)"
            rows = self.db.execute(query + " ORDER BY number", (cid,)).fetchall()
        games, changes = [], []
        for n, r, seed, a, b, t, w, res, f, stats, settled in rows:
            game = dict(number=n, round=r, seed=seed, A=a, B=b, turn=t, winner=w, result=res, fault=f,
                        stats=json.loads(stats))
            games.append(game)
            if after is not None and (not res or settled > after):
                changes.append(game)
        entrants = [p["id"] for p in players if p["phase"] != "skipped"]
        data = dict(id=cid, name=name, created=created, seeds=json.loads(seeds), status=status, active=active,
                    error=error if owner else "", owner=owner, players=players, done=done, playing=playing)
        if preparation:
            data["preparation"] = preparation
        data["total"] = len(entrants) * (len(entrants) - 1) * len(data["seeds"])
        if opening is not None:
            rules = json.loads(zlib.decompress(opening))
            data["rules"] = {k: rules[k] for k in ("shell_speed", "speed_cap", "max_bounces")}
        if after != done:
            data["standings"] = cup_rules.standings(len(players), games, entrants)
            data["highlights"] = cup_rules.highlights(games, lambda n: self._from_replay(cid, n))
        data["games"] = games if after is None else changes
        for game in data["games"]:
            game["stats"].pop("activity", None)
        return data

    def duel(self, cid, number, owner):
        with self.lock:
            row = self.db.execute("""SELECT seed,a,b,turn,winner,result FROM cup_games
                WHERE cup=? AND number=?""", (cid, number)).fetchone()
            if not row:
                raise ValueError("找不到比赛")
            seed, a, b, turn, winner, result = row
            players = self._players(cid, owner)
            status, created = self.db.execute("SELECT status,created FROM tank_cups WHERE id=?", (cid,)).fetchone()
            running = self.active == cid and status == "running" and number in self.playing
            # Display the frozen request policy even if the model settings later change.
            policies = {}
            for player, response in self.db.execute("""SELECT player,response FROM cup_players
                    JOIN calls ON receipt=seq WHERE cup=? AND player IN (?,?)""", (cid, a, b)):
                data = json.loads(response)
                policies["A" if player == a else "B"] = {k: data[k] for k in ("requested", "limit", "supported")}
        models = {s: players[i]["model"] for s, i in zip("AB", (a, b))}
        config = dict(seats=list("AB"), models=models, max_turns=80, decision_mode="program")
        match = dict(id=number, seed=seed, created=created, config=config, latest=turn,
                     winner=winner, result=result, usage=dict(count=0))
        return dict(id=number, spectator=True, matches=[match], speed=1, profiles={}, streams={}, busy=False,
                    running=running, error="", cloudReplay=False, program_policy=dict(match=number, seats=policies),
                    models={players[i]["model"]: players[i]["label"] for i in (a, b)})
