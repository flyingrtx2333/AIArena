"""Owner-controlled practice. No official turns, standings or cross-entrant context."""

import json
import math
import time
import zlib
from collections import deque
from concurrent.futures import FIRST_COMPLETED, wait

from games.tank import ricochet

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

# The same local sparring partner for every entrant, using the public SDK.
_PARTNER = """
function decide(g) {
    const m = g.best(g.moves, p => (p.oldHit ? -1000 : 0) + Math.min(p.gap,1)
        + Math.min(p.nextGap,1) + p.travel - g.pathDistance(p,g.enemy));
    const s = g.best(g.shots.filter(s => !g.selfHit(m.move,s.aim)), s =>
        Math.max(s.hit ? 400-s.hit : -s.miss, s.leadHit ? 400-s.leadHit : -s.leadMiss));
    return {move:m.move, aim:s ? s.aim : g.bearing, fire:!!s};
}
"""


def register(db, cid, seeds, rules):
    excluded = set(map(abs, seeds))
    openings = []
    for seed in (932142, 636631):
        while seed in excluded:
            seed += 1
        opening = ricochet.create(seed, "AB", 80)
        opening.update(rules)
        openings.append(opening)
    db.execute("INSERT INTO cup_preparation(cup,stage,openings) VALUES(?,'draft',?)",
               (cid, zlib.compress(json.dumps(openings).encode())))


def recover(db):
    # A crash after a provider received a request must never trigger another send.
    db.execute("""UPDATE cup_trials SET revision='fallback',error='服务重启，保留初稿'
                  WHERE revision IN ('queued','sending')""")
    db.execute("""UPDATE tank_cups SET status='waiting' WHERE id IN
                  (SELECT cup FROM cup_preparation WHERE stage='revising')""")
    db.execute("UPDATE cup_preparation SET stage='review' WHERE stage='revising'")


def control(db, cid, body):
    row = db.execute("""SELECT stage,version FROM cup_preparation JOIN tank_cups ON cup=id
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
        for i in players:
            changed = db.execute("""UPDATE cup_trials SET revision='queued',started=NULL
                                    WHERE cup=? AND player=? AND revision='' AND json_array_length(reports)=2
                                    AND EXISTS (SELECT 1 FROM cup_players p WHERE p.cup=cup_trials.cup
                                                AND p.player=cup_trials.player AND p.phase='ready')""",
                                 (cid, i))
            if not changed.rowcount:
                raise ValueError("未完成试跑或已使用修改机会")
        stage = "revising"
    elif action == "cup_start":
        stage = "frozen"
    else:
        raise ValueError("当前阶段无法执行此操作")
    db.execute("UPDATE cup_preparation SET stage=?,version=version+1 WHERE cup=?", (stage, cid))
    return db.execute("UPDATE tank_cups SET status='running',error='' WHERE id=?", (cid,))


def _play(opening, seat, code, step):
    """One independent match in a duel worker. Discard both scripts' private memory."""
    other = "B" if seat == "A" else "A"
    scripts = {seat: code, other: _PARTNER}
    state = opening
    frame = zlib.compress(json.dumps(opening).encode())
    raw, closest = "{}", math.inf
    last = []
    while True:
        frame, turn, winner, result, fault, raw = step(frame, scripts, raw)
        if fault:
            if other in fault:
                raise RuntimeError("本地陪练执行失败")
            result = "执行失败"
            break
        prev = state
        state = json.loads(zlib.decompress(frame))
        me, enemy = (state["tanks"][s] for s in (seat, other))
        start = prev["tanks"][seat]
        closest = min(closest, math.hypot(me["x"] - enemy["x"], me["y"] - enemy["y"]))
        last.append(f'第{turn}回合 ({start["x"]:.2f},{start["y"]:.2f}) {me["plan"]}')
        if result:
            break

    stats = json.loads(raw)
    shots = stats.get(seat, {}).get("shots", 0)
    moved = stats.get("activity", {}).get(seat, {}).get("moved", 0)
    outcome = "胜" if winner == seat else "负" if winner else "平"
    details = []
    if fault:
        outcome = "执行失败"
        details.append(f"第{turn+1}回合未能提交有效动作")
    else:
        for hit in state["events"]:
            own = hit["owner"] == hit["seat"]
            new = hit["shell_id"] > prev["serial"]
            if hit["seat"] == seat:
                cause = ("新弹自伤" if new else "旧弹自伤") if own else "被对手击毁"
                outcome = cause if winner else "平局"
            else:
                cause = "对手自伤" if own else "击毁对手"
            details.append(f'第{hit["tick"]}步{cause}，反弹{hit["bounces"]}次')
    closest_text = f"最近回合末车距{closest:.2f}，" if math.isfinite(closest) else ""
    report = (f'{seat}位 {outcome}，{turn}回合，开火{shots}次，移动超过0.08的回合{moved}，'
              + closest_text + "；".join(details + last[-3:]))
    return dict(seat=seat, outcome=outcome, turns=turn, shots=shots, report=report)


def run(cups, cid, pool, step, parallel):
    with cups.lock:
        maps = cups.db.execute("SELECT openings FROM cup_preparation WHERE cup=?", (cid,)).fetchone()[0]
        openings = json.loads(zlib.decompress(maps))
        rows = cups.db.execute("""SELECT player,program,reports FROM cup_trials JOIN calls ON seq=draft
                                  WHERE cup=? ORDER BY player""", (cid,)).fetchall()
    # Start every first game before assigning second games. Persist each completed
    # trial independently. A restart may replay local work only.
    reports = {i: json.loads(raw) for i, _, raw in rows}
    todo = deque((i, code) for i, code, _ in rows if len(reports[i]) < 2)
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
                jobs[pool.submit(_play, openings[n], "AB"[n], code, step)] = (i, code)
        if not jobs:
            return
        for job in wait(jobs, return_when=FIRST_COMPLETED).done:
            i, code = jobs.pop(job)
            reports[i].append(job.result())
            if len(reports[i]) < 2:
                todo.append((i, code))
            with cups.lock, cups.db:
                cups.db.execute("UPDATE cup_trials SET reports=? WHERE cup=? AND player=?",
                                (json.dumps(reports[i], ensure_ascii=False), cid, i))


def describe(db, cid, players, owner):
    row = db.execute("SELECT stage,version FROM cup_preparation WHERE cup=?", (cid,)).fetchone()
    if not row:
        return None
    stage, version = row
    for i, raw, revision, started, error in db.execute(
            "SELECT player,reports,revision,started,error FROM cup_trials WHERE cup=?", (cid,)):
        if players[i]["phase"] == "skipped":
            continue
        reports = json.loads(raw)
        if not owner:
            for info in reports:
                info.pop("report")
        trial = dict(reports=reports, revision=revision)
        if owner and error:
            trial["error"] = error
        if started and (revision == "sending" or len(reports) < 2):
            trial["elapsed"] = max(0, int(time.time()) - started)
        players[i]["trial"] = trial
    return dict(stage=stage, version=version)
