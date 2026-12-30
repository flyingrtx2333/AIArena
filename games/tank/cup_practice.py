"""Owner-controlled practice. No official turns, standings or cross-entrant context."""

import json
import time
import zlib
from collections import deque
from concurrent.futures import FIRST_COMPLETED, wait

from games.tank import cup_drills, cup_pool, ricochet

# Only cups created with the manual workflow have a row here. Historical cups,
# including partially played ones, continue with their original receipts.
SCHEMA = """
CREATE TABLE IF NOT EXISTS cup_preparation (
    cup INTEGER PRIMARY KEY, stage TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
    openings BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS cup_trials (
    cup INTEGER NOT NULL, player INTEGER NOT NULL, draft INTEGER NOT NULL,
    reports TEXT NOT NULL DEFAULT '[]', revision TEXT NOT NULL DEFAULT '',
    started INTEGER, error TEXT NOT NULL DEFAULT '', PRIMARY KEY(cup,player)
);
CREATE TABLE IF NOT EXISTS cup_retests (
    cup INTEGER NOT NULL, player INTEGER NOT NULL, receipt INTEGER NOT NULL,
    reports TEXT NOT NULL DEFAULT '[]', started INTEGER, PRIMARY KEY(cup,player)
);
CREATE TABLE IF NOT EXISTS cup_validation (
    cup INTEGER NOT NULL, player INTEGER NOT NULL,
    reports TEXT NOT NULL DEFAULT '[]', started INTEGER, PRIMARY KEY(cup,player)
);
"""
LOCAL = {"testing": "cup_trials", "retesting": "cup_retests", "validating": "cup_validation"}


def _openings(seeds, rules):
    excluded = set(map(abs, seeds))
    maps = []
    for i, (style, layout, seed, walls) in enumerate(cup_drills.DRILLS):
        while seed in excluded:
            seed += 1
        excluded.add(seed)
        opening = ricochet.create(seed, "AB", 80)
        opening.update(rules)
        opening["walls"][4:] = walls
        opening["drill"] = layout
        opening["partnerVersion"] = 2
        maps.append(dict(style=style, opening=opening, seat="AB"[i % 2]))
    # Store three unseen boards outside the observations sent to authors.
    for i, seed in enumerate((807331, 807441, 807551)):
        while seed in excluded:
            seed += 1
        excluded.add(seed)
        board = ricochet.create(seed, "AB", 80)
        board.update(rules, drill=f"验证图{i+1}", partnerVersion=2)
        maps[2*i]["validation"] = board
    return zlib.compress(json.dumps(maps).encode())


def register(db, cid, seeds, rules):
    db.execute("INSERT INTO cup_preparation(cup,stage,openings) VALUES(?,'draft',?)",
               (cid, _openings(seeds, rules)))


def schedule(blob, *, validation=False):
    maps = json.loads(zlib.decompress(blob))
    if validation:
        checks = [m for m in maps if "validation" in m]
        return [(m["validation"], "BA"[i % 2], m["style"]) for i, m in enumerate(checks)]
    if "seat" in maps[0]:
        return [(m["opening"], m["seat"], m["style"]) for m in maps]
    if "style" not in maps[0]:
        # Original manual cups stored one opening for each seat.
        return [(opening, seat, None) for opening, seat in zip(maps, "AB", strict=True)]
    return [(m["opening"], seat, m["style"]) for m in maps for seat in "AB"]


def after_revision(db, cid):
    """Save the accepted receipts once. Replaying them never invokes an author."""
    blob = db.execute("SELECT openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()[0]
    games = schedule(blob)
    if "drill" in games[0][0]:
        db.execute("""INSERT OR IGNORE INTO cup_retests(cup,player,receipt)
                      SELECT p.cup,p.player,p.receipt FROM cup_players p JOIN cup_trials t USING(cup,player)
                      WHERE p.cup=? AND p.phase='ready' AND t.revision='changed'""", (cid,))
        if incomplete(db, cid, len(games), "retesting"):
            db.execute("UPDATE cup_preparation SET stage='retesting' WHERE cup=?", (cid,))
            return True
    return False


def recover(db):
    # A crash after a provider received a request must never trigger another send.
    db.execute("""UPDATE cup_trials SET revision='fallback',error='服务重启，保留初稿'
                  WHERE revision IN ('queued','sending')""")
    pending = db.execute("SELECT cup FROM cup_preparation WHERE stage='revising'").fetchall()
    for cid, in pending:
        if not after_revision(db, cid):
            db.execute("UPDATE tank_cups SET status='waiting' WHERE id=?", (cid,))
            db.execute("UPDATE cup_preparation SET stage='review' WHERE cup=?", (cid,))


def _choose_drafts(db, cid, players, count):
    if (not isinstance(players, list) or any(type(i) is not int or not 0 <= i < 32 for i in players)
            or len(set(players)) != len(players)):
        raise ValueError("初稿选择无效")
    for i in players:
        row = db.execute("""SELECT t.draft FROM cup_trials t JOIN cup_retests r USING(cup,player)
            JOIN cup_players p USING(cup,player) JOIN calls c ON c.seq=t.draft
            WHERE t.cup=? AND t.player=? AND p.phase='ready' AND t.revision='changed'
            AND p.receipt=r.receipt AND c.match_id=-t.cup AND c.seat=cast(t.player+1 AS TEXT)
            AND c.program IS NOT NULL AND json_array_length(r.reports)=?""", (cid, i, count)).fetchone()
        if not row:
            raise ValueError("仅能选择已完成复测的参赛者初稿")
        db.execute("UPDATE cup_players SET receipt=? WHERE cup=? AND player=?", (row[0], cid, i))


def control(db, cid, body):
    row = db.execute("""SELECT stage,version,openings FROM cup_preparation JOIN tank_cups ON cup=id
                        WHERE cup=? AND status='waiting'""", (cid,)).fetchone()
    if (not row or type(body.get("version")) is not int or row[1] != body["version"]
            or row[0] not in ("draft", "review")):
        raise ValueError("赛前状态已变更，请刷新")
    action = body["action"]
    if action == "cup_trial" and body.get("mode") == "validation":
        if row[0] != "review" or not schedule(row[2], validation=True):
            raise ValueError("本届暂无独立验证地图")
        added = db.execute("""INSERT OR IGNORE INTO cup_validation(cup,player)
                      SELECT r.cup,r.player FROM cup_retests r JOIN cup_players p USING(cup,player)
                      WHERE r.cup=? AND p.phase='ready' AND json_array_length(r.reports)=?""",
                           (cid, len(schedule(row[2]))))
        if not added.rowcount:
            raise ValueError("没有待验证的修改稿")
        stage = "validating"
    elif action == "cup_trial" and row[0] == "draft":
        db.execute("""INSERT INTO cup_trials(cup,player,draft)
                      SELECT cup,player,receipt FROM cup_players WHERE cup=? AND phase='ready'""", (cid,))
        stage = "testing"
    elif action == "cup_revise" and row[0] == "review":
        players = body.get("players")
        if (not isinstance(players, list) or not 1 <= len(players) <= 32
                or any(type(i) is not int or not 0 <= i < 32 for i in players)
                or len(set(players)) != len(players)):
            raise ValueError("请选择要修改策略的参赛者")
        count = len(schedule(row[2]))
        for i in players:
            changed = db.execute("""UPDATE cup_trials SET revision='queued',started=NULL
                                    WHERE cup=? AND player=? AND revision='' AND json_array_length(reports)=?
                                    AND EXISTS (SELECT 1 FROM cup_players p WHERE p.cup=cup_trials.cup
                                                AND p.player=cup_trials.player AND p.phase='ready')""",
                                 (cid, i, count))
            if not changed.rowcount:
                raise ValueError("未完成试跑或已使用修改机会")
        stage = "revising"
    elif action == "cup_start":
        _choose_drafts(db, cid, body.get("drafts", []), len(schedule(row[2])))
        stage = "frozen"
    else:
        raise ValueError("当前阶段无法执行此操作")
    db.execute("UPDATE cup_preparation SET stage=?,version=version+1 WHERE cup=?", (stage, cid))
    return db.execute("UPDATE tank_cups SET status='running',error='' WHERE id=?", (cid,))


def _play(opening, seat, code, step, style=None):
    """Keep the four positional arguments used by supervisors during rollout."""
    observation = cup_drills.Observation(seat, style, opening["seed"], opening.get("drill"))
    partners = cup_drills.PARTNERS if opening.get("partnerVersion") == 2 else cup_drills.LEGACY_PARTNERS
    scripts = {seat: code, observation.other: partners[style or "强攻"]}
    frame = zlib.compress(json.dumps(opening).encode())
    raw = "{}"
    while True:
        frame, turn, winner, result, fault, raw = step(frame, scripts, raw, observation=observation)
        if observation.other in fault:
            raise RuntimeError("本地陪练执行失败")
        if fault or result:
            events = [] if fault else json.loads(zlib.decompress(frame))["events"]
            return observation.finish(turn, winner, fault, events, json.loads(raw))


def incomplete(db, cid, count, stage):
    table = LOCAL[stage]
    return db.execute(f"""SELECT 1 FROM {table} JOIN cup_players USING(cup,player)
                          WHERE cup=? AND phase='ready' AND json_array_length(reports)<?""",
                      (cid, count)).fetchone()


def run(cups, cid, pool, step, parallel, stage="testing"):
    table = LOCAL[stage]
    validation = stage == "validating"
    with cups.lock:
        maps = cups.db.execute("SELECT openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()[0]
        games = schedule(maps, validation=validation)
        if validation:
            games = [game for game in games for _ in range(2)]
            rows = cups.db.execute("""SELECT v.player,a.program,b.program,v.reports FROM cup_validation v
                JOIN cup_trials t USING(cup,player) JOIN cup_retests r USING(cup,player)
                JOIN calls a ON a.seq=t.draft JOIN calls b ON b.seq=r.receipt WHERE v.cup=? ORDER BY v.player""",
                                   (cid,)).fetchall()
        else:
            receipt = "receipt" if stage == "retesting" else "draft"
            rows = cups.db.execute(f"""SELECT player,program,NULL,reports FROM {table} JOIN calls ON seq={receipt}
                                      WHERE cup=? ORDER BY player""", (cid,)).fetchall()
    # Each saved report advances only that entrant to its next practice game.
    reports = {i: json.loads(raw) for i, _, _, raw in rows}
    todo = deque((i, (a, b) if validation else (a,)) for i, a, b, _ in rows if len(reports[i]) < len(games))
    jobs = {}
    free = cup_pool.available(pool, parallel)
    while True:
        with cups.lock, cups.db:
            while todo and cups._running(cid) and free:
                i, scripts = todo.popleft()
                if not cups.db.execute("SELECT 1 FROM cup_players WHERE cup=? AND player=? AND phase='ready'",
                                       (cid, i)).fetchone():
                    continue
                n = len(reports[i])
                cups.db.execute(f"UPDATE {table} SET started=? WHERE cup=? AND player=?",
                                (int(time.time()), cid, i))
                opening, seat, style = games[n]
                lane = free.pop()
                if lane.turn is not None:
                    lane.turn.value = 0
                    cups.trial_live[i] = lane.turn
                code = scripts[n % len(scripts)]
                jobs[lane.executor.submit(_play, opening, seat, code, step, style)] = (i, scripts, lane)
        if not jobs:
            return
        for job in wait(jobs, return_when=FIRST_COMPLETED).done:
            i, scripts, lane = jobs.pop(job)
            free.append(lane)
            reports[i].append(job.result())
            if len(reports[i]) < len(games):
                todo.append((i, scripts))
            with cups.lock, cups.db:
                cups.trial_live.pop(i, None)
                cups.db.execute(f"UPDATE {table} SET reports=? WHERE cup=? AND player=?",
                                (json.dumps(reports[i], ensure_ascii=False), cid, i))
    return len(games)


def describe(db, cid, players, owner):
    row = db.execute("SELECT stage,version,openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()
    if not row:
        return None
    stage, version, blob = row
    games = schedule(blob)
    count = len(games)
    checks = len(schedule(blob, validation=True))

    def visible(raw):
        reports = json.loads(raw)
        if owner:
            return reports
        public = ("seat", "style", "layout", "outcome", "turns", "shots")
        return [{k: r[k] for k in public if k in r} for r in reports]

    for i, raw, revision, started, error, replay, replay_started, extra, checked, draft in db.execute(
            """SELECT t.player,t.reports,t.revision,t.started,t.error,r.reports,r.started,
                      v.reports,v.started,p.receipt=t.draft
               FROM cup_trials t JOIN cup_players p USING(cup,player) LEFT JOIN cup_retests r USING(cup,player)
               LEFT JOIN cup_validation v USING(cup,player) WHERE t.cup=?""", (cid,)):
        if players[i]["phase"] == "skipped":
            continue
        trial = dict(reports=visible(raw), revision=revision)
        if owner and error:
            trial["error"] = error
        if replay is not None:
            started = replay_started
            trial["retest"] = visible(replay)
            if extra is not None:
                trial["validation"] = visible(extra)
                started = checked
            if stage == "frozen":
                trial["selected"] = "draft" if draft else "revision"
        pending = (len(trial["validation"]) < 2*checks if extra is not None else
                   len(trial.get("retest", trial["reports"])) < count)
        if started and (revision == "sending" or pending):
            trial["elapsed"] = max(0, int(time.time()) - started)
        players[i]["trial"] = trial
    prep = dict(stage=stage, version=version, trialCount=count)
    if checks:
        prep["validationCount"] = checks
    if "drill" in games[0][0]:
        prep["retest"] = True
    return prep
