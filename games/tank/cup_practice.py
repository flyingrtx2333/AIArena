"""Owner-controlled practice. No official turns, standings or cross-entrant context."""

import json
import time
import zlib
from collections import deque
from concurrent.futures import FIRST_COMPLETED, wait

from games.tank import cup_drills, ricochet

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
"""


def _openings(seeds, rules):
    excluded = set(map(abs, seeds))
    maps = []
    for style, seed in cup_drills.STYLES:
        while seed in excluded:
            seed += 1
        excluded.add(seed)
        opening = ricochet.create(seed, "AB", 80)
        opening.update(rules)
        maps.append(dict(style=style, opening=opening))
    return zlib.compress(json.dumps(maps).encode())


def register(db, cid, seeds, rules):
    db.execute("INSERT INTO cup_preparation(cup,stage,openings) VALUES(?,'draft',?)",
               (cid, _openings(seeds, rules)))


def schedule(blob):
    maps = json.loads(zlib.decompress(blob))
    if "style" not in maps[0]:
        # Original manual cups stored one opening for each seat.
        return [(opening, seat, None) for opening, seat in zip(maps, "AB", strict=True)]
    return [(m["opening"], seat, m["style"]) for m in maps for seat in "AB"]


def recover(db):
    # A draft prepared during rollout can use the new drills without touching
    # receipts. Once practice starts the stored schedule is immutable.
    drafts = db.execute("""SELECT cup,seeds,openings FROM cup_preparation JOIN tank_cups ON cup=id
                           WHERE stage='draft' AND NOT EXISTS
                           (SELECT 1 FROM cup_trials t WHERE t.cup=tank_cups.id)""").fetchall()
    for cid, seeds, blob in drafts:
        opening = json.loads(zlib.decompress(blob))[0]
        if "style" not in opening:
            rules = {k: opening[k] for k in ricochet.NEW_RULES if k in opening}
            db.execute("UPDATE cup_preparation SET openings=?,version=version+1 WHERE cup=?",
                       (_openings(json.loads(seeds), rules), cid))
    # A crash after a provider received a request must never trigger another send.
    db.execute("""UPDATE cup_trials SET revision='fallback',error='服务重启，保留初稿'
                  WHERE revision IN ('queued','sending')""")
    db.execute("""UPDATE tank_cups SET status='waiting' WHERE id IN
                  (SELECT cup FROM cup_preparation WHERE stage='revising')""")
    db.execute("UPDATE cup_preparation SET stage='review' WHERE stage='revising'")


def control(db, cid, body):
    row = db.execute("""SELECT stage,version,openings FROM cup_preparation JOIN tank_cups ON cup=id
                        WHERE cup=? AND status='waiting'""", (cid,)).fetchone()
    if (not row or type(body.get("version")) is not int or row[1] != body["version"]
            or row[0] not in ("draft", "review")):
        raise ValueError("赛前状态已变更，请刷新")
    action = body["action"]
    if action == "cup_trial" and row[0] == "draft":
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
        stage = "frozen"
    else:
        raise ValueError("当前阶段无法执行此操作")
    db.execute("UPDATE cup_preparation SET stage=?,version=version+1 WHERE cup=?", (stage, cid))
    return db.execute("UPDATE tank_cups SET status='running',error='' WHERE id=?", (cid,))


def _play(opening, seat, code, step, style=None):
    """Keep the four positional arguments used by supervisors during rollout."""
    observation = cup_drills.Observation(seat, style, opening["seed"])
    scripts = {seat: code, observation.other: cup_drills.PARTNERS[style or "强攻"]}
    frame = zlib.compress(json.dumps(opening).encode())
    raw = "{}"
    while True:
        frame, turn, winner, result, fault, raw = step(frame, scripts, raw, observation=observation)
        if observation.other in fault:
            raise RuntimeError("本地陪练执行失败")
        if fault or result:
            events = [] if fault else json.loads(zlib.decompress(frame))["events"]
            return observation.finish(turn, winner, fault, events, json.loads(raw))


def run(cups, cid, pool, step, parallel):
    with cups.lock:
        maps = cups.db.execute("SELECT openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()[0]
        games = schedule(maps)
        rows = cups.db.execute("""SELECT player,program,reports FROM cup_trials JOIN calls ON seq=draft
                                  WHERE cup=? ORDER BY player""", (cid,)).fetchall()
    # Each saved report advances only that entrant to its next practice game.
    reports = {i: json.loads(raw) for i, _, raw in rows}
    todo = deque((i, code) for i, code, _ in rows if len(reports[i]) < len(games))
    jobs = {}
    while True:
        with cups.lock, cups.db:
            while todo and cups._running(cid) and len(jobs) < parallel:
                i, code = todo.popleft()
                if not cups.db.execute("SELECT 1 FROM cup_players WHERE cup=? AND player=? AND phase='ready'",
                                       (cid, i)).fetchone():
                    continue
                n = len(reports[i])
                cups.db.execute("UPDATE cup_trials SET started=coalesce(started,?) WHERE cup=? AND player=?",
                                (int(time.time()), cid, i))
                opening, seat, style = games[n]
                jobs[pool.submit(_play, opening, seat, code, step, style)] = (i, code)
        if not jobs:
            return
        for job in wait(jobs, return_when=FIRST_COMPLETED).done:
            i, code = jobs.pop(job)
            reports[i].append(job.result())
            if len(reports[i]) < len(games):
                todo.append((i, code))
            with cups.lock, cups.db:
                cups.db.execute("UPDATE cup_trials SET reports=? WHERE cup=? AND player=?",
                                (json.dumps(reports[i], ensure_ascii=False), cid, i))
    return len(games)


def describe(db, cid, players, owner):
    row = db.execute("SELECT stage,version,openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()
    if not row:
        return None
    stage, version, blob = row
    count = len(schedule(blob))
    for i, raw, revision, started, error in db.execute(
            "SELECT player,reports,revision,started,error FROM cup_trials WHERE cup=?", (cid,)):
        if players[i]["phase"] == "skipped":
            continue
        reports = json.loads(raw)
        if not owner:
            public = ("seat", "style", "outcome", "turns", "shots")
            reports = [{k: r[k] for k in public if k in r} for r in reports]
        trial = dict(reports=reports, revision=revision)
        if owner and error:
            trial["error"] = error
        if started and (revision == "sending" or len(reports) < count):
            trial["elapsed"] = max(0, int(time.time()) - started)
        players[i]["trial"] = trial
    return dict(stage=stage, version=version, trialCount=count)
