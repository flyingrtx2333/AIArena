"""One immutable snapshot per committed turn. Replaying needs no inference."""

import json
import os
import sqlite3
import time

from games import router_pricing
from provider import INCOMPLETE, ROOT
from world import start

(ROOT / "runs").mkdir(exist_ok=True)
db = sqlite3.connect(
    os.environ.get("ORBIT_DB", str(ROOT / "runs" / "matches.sqlite3")),
    check_same_thread=False,
)
db.executescript("""
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS matches(
 id INTEGER PRIMARY KEY, created INTEGER, config TEXT, seed INTEGER, latest INTEGER, result TEXT);
CREATE TABLE IF NOT EXISTS frames(
 id INTEGER, turn INTEGER, state TEXT, trace TEXT, seconds REAL, PRIMARY KEY(id,turn));
CREATE TABLE IF NOT EXISTS current(id INTEGER);
CREATE TABLE IF NOT EXISTS calls(
 seq INTEGER PRIMARY KEY, match_id INTEGER, turn INTEGER, seat TEXT, phase TEXT,
 model TEXT, input INTEGER, output INTEGER, seconds REAL, failed TEXT, response TEXT, stamp INTEGER);
CREATE INDEX IF NOT EXISTS calls_match ON calls(match_id,turn);
CREATE INDEX IF NOT EXISTS calls_model_tokens ON calls(model,input,output);
""")


if "thought" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
    db.execute("ALTER TABLE calls ADD COLUMN thought TEXT NOT NULL DEFAULT ''")


if "timing" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
    db.execute("ALTER TABLE calls ADD COLUMN timing TEXT NOT NULL DEFAULT '[]'")


if "diagnostics" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
    db.execute("ALTER TABLE calls ADD COLUMN diagnostics TEXT NOT NULL DEFAULT '{}'")


if "cached" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
    db.execute("ALTER TABLE calls ADD COLUMN cached INTEGER")

if "reasoning_tokens" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
    db.execute("ALTER TABLE calls ADD COLUMN reasoning_tokens INTEGER")


def store(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def record(mid, turn, c, phase, model, response, failed="", stamp=None):
    cursor = db.execute(
        "INSERT INTO calls(match_id,turn,seat,phase,model,input,output,seconds,failed,response,stamp,thought,timing,diagnostics,cached,reasoning_tokens) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            mid,
            turn,
            c,
            phase,
            model,
            response.get("input"),
            response.get("output"),
            response.get("seconds"),
            failed,
            response.get("text", ""),
            stamp,
            response.get("thought", ""),
            store(response.get("timing", [])),
            store(response.get("diagnostics", {})),
            response.get("cached"),
            response.get("reasoning_tokens"),
        ),
    )
    router_pricing.save(db, cursor.lastrowid, model, response)


def restore(mid, turn, trace):
    for phase in ("talk", "action", "retry", "joint", "command", "replan", "confirm"):
        for c, entry in trace.items():
            if phase in entry:
                record(mid, turn, c, phase, entry.get("model", ""), entry[phase])


def calls(mid, after=0):
    cur = db.execute(
        "SELECT * FROM calls WHERE match_id=? AND seq>? ORDER BY seq DESC", (mid, after)
    )
    rows = [dict(zip([d[0] for d in cur.description], row)) for row in cur]
    for row in rows:
        row["diagnostics"] = json.loads(row["diagnostics"])
        row["timing"] = json.loads(row["timing"])
    return rows


with db:
    for mid, k, trace in db.execute(
        "SELECT id,turn,trace FROM frames f WHERE turn>0 AND NOT EXISTS (SELECT 1 FROM calls WHERE match_id=f.id AND turn=f.turn)"
    ).fetchall():
        restore(mid, k, json.loads(trace))


def save(mid, state, trace, seconds):
    with db:
        db.execute(
            "INSERT INTO frames VALUES(?,?,?,?,?)",
            (mid, state["turn"], store(state), store(trace), round(seconds, 2)),
        )
        db.execute(
            "UPDATE matches SET latest=?,result=? WHERE id=?",
            (state["turn"], store(state["result"]), mid),
        )

        if not db.execute(
            "SELECT 1 FROM calls WHERE match_id=? AND turn=?", (mid, state["turn"])
        ).fetchone():
            restore(mid, state["turn"], trace)


def create(seed, config, initial=None):
    s = initial or start(seed, config)
    with db:
        mid = db.execute(
            "INSERT INTO matches(created,config,seed,latest,result) VALUES(?,?,?,?,?)",
            (int(time.time()), store(config), seed, 0, "null"),
        ).lastrowid
        db.execute("INSERT INTO frames VALUES(?,0,?,'{}',0)", (mid, store(s)))
    return mid


def config(mid):
    return json.loads(
        db.execute("SELECT config FROM matches WHERE id=?", (mid,)).fetchone()[0]
    )


def update_config(mid, **changes):
    value = config(mid)
    value.update(changes)
    db.execute("UPDATE matches SET config=? WHERE id=?", (store(value), mid))


def select(mid):
    with db:
        db.execute("DELETE FROM current")
        db.execute("INSERT INTO current VALUES(?)", (mid,))


def active_id(*, reader=None):
    row = (reader or db).execute("SELECT id FROM current").fetchone()
    return row[0] if row else None


def truncated_seats(mid, s, config):
    """Only the current attempt of the same model on this uncommitted day."""
    last = {}
    for phase, seat, model, meta in db.execute(
        "SELECT phase,seat,model,diagnostics FROM calls WHERE match_id=? AND turn=? ORDER BY seq",
        (mid, s["turn"] + 1),
    ):
        if model == config["models"].get(seat):
            last[phase, seat] = json.loads(meta).get("finish")
    return {key for key, finish in last.items() if finish in ("length", "max_tokens")}


def pending_phase(mid, s, config, phase, *, reader=None):
    seats = [c for c, n in s["nations"].items() if not n["dead"]]
    replies = {}
    for c, model, text, inp, out, sec, meta in (reader or db).execute(
        "SELECT seat,model,response,input,output,seconds,diagnostics FROM calls WHERE match_id=? AND turn=? AND phase=? AND failed='' ORDER BY seq",
        (mid, s["turn"] + 1, phase),
    ):
        if model != "local" and model == config["models"].get(c) and text:
            diagnostics = json.loads(meta)
            if diagnostics.get("finish") in INCOMPLETE:
                continue
            replies[c] = {"text": text, "input": inp, "output": out, "seconds": sec}
            if diagnostics.get("quick"):
                replies[c]["quick"] = True
    return {c: replies[c] for c in seats if c in replies}


def pending_talk(mid, s, config, *, reader=None):
    replies = pending_phase(mid, s, config, "talk", reader=reader)
    seats = [c for c, n in s["nations"].items() if not n["dead"]]
    return (
        {c: replies[c] for c in seats}
        if seats and all(c in replies for c in seats)
        else None
    )


def listing(*, reader=None):
    seats = {}
    for mid, c, n, i, o, ca, u, f in (reader or db).execute(
        "SELECT match_id,seat,count(*),sum(input),sum(output),sum(coalesce(cached,0)),sum(input IS NULL OR output IS NULL),sum(failed!='') FROM calls GROUP BY match_id,seat"
    ):
        seats.setdefault(mid, {})[c] = {
            "count": n,
            "input": i,
            "output": o,
            "cached": ca or 0,
            "missing": u,
            "failed": f,
        }
    totals = {}
    for mid, by_seat in seats.items():
        rows = by_seat.values()
        totals[mid] = {
            "count": sum(r["count"] for r in rows),
            "tokens": sum((r["input"] or 0) + (r["output"] or 0) for r in rows),
            "cached": sum(r["cached"] for r in rows),
            "missing": sum(r["missing"] for r in rows),
        }
    return [
        {
            "id": i,
            "created": t,
            "seats": seats.get(i, {}),
            "usage": totals.get(i, {"count": 0, "tokens": 0, "cached": 0, "missing": 0}),
            "config": json.loads(conf),
            "seed": seed,
            "latest": k,
            "result": json.loads(result),
        }
        for i, t, conf, seed, k, result in (reader or db).execute(
            "SELECT * FROM matches ORDER BY id DESC"
        )
    ]


def frame(mid, k, *, reader=None):
    row = (reader or db).execute(
        "SELECT state,trace,seconds FROM frames WHERE id=? AND turn=?", (mid, k)
    ).fetchone()
    if not row:
        raise ValueError("没有该日期的存档")
    return {"state": json.loads(row[0]), "trace": json.loads(row[1]), "seconds": row[2]}


def token_totals():
    rows = db.execute(
        "SELECT model, SUM(COALESCE(input,0)+COALESCE(output,0)) FROM calls "
        "WHERE model IS NOT NULL AND model != '' GROUP BY model"
    ).fetchall()
    return {m: int(total) for m, total in rows if total}


def import_trial(seed):
    with (ROOT / "runs" / f"{seed}.jsonl").open() as stream:
        init = json.loads(next(stream))
        mid = create(seed, init["config"], init["state"])
        for line in stream:
            item = json.loads(line)
            save(mid, item["state"], item["trace"], item["seconds"])
        return mid


if __name__ == "__main__":
    import sys

    for seed in sys.argv[1:]:
        print(import_trial(int(seed)))


def timeline(mid):
    """History for the director, visibility, charts and chronicle, without render frames."""
    def pick(obj, fields):
        return {k: obj[k] for k in fields if k in obj}

    rows = db.execute("SELECT turn,state,trace FROM frames WHERE id=? ORDER BY turn", (mid,))
    days = []
    for turn, raw, decisions in rows:
        state = json.loads(raw)
        if turn != len(days) or state["turn"] != turn:
            raise ValueError("存档不完整")
        day = pick(state, ("turn", "events", "deadline", "result", "streak", "ruleset", "joint", "target",
                           "influence", "allies", "wars"))
        day["stars"] = [pick(x, ("owner", "name", "vein", "focus", "population")) for x in state["stars"]]
        day["ships"] = [{"of": f["of"]} for f in state["ships"]]
        day["nations"] = {
            c: pick(n, ("home", "nick", "progress", "income", "bank", "tech", "branches", "dead", "first_contacts")) | {
                # Only same-day observations are visible in history and previous-day targets.
                "known": {i: pick(k, ("turn", "owner")) for i, k in n.get("known", {}).items()
                          if k.get("turn") == turn}
            }
            for c, n in state["nations"].items()
        }
        trace = {}
        for c, details in (json.loads(decisions) or {}).items():
            trace[c] = {k: True for k in ("preflight", "local_check", "executed") if details.get(k)}
            if isinstance(details.get("action"), dict) and details["action"].get("quick"):
                trace[c]["action"] = {"quick": True}
        days.append({"state": day, "trace": trace})
    if not days:
        raise ValueError("没有该对局的存档")
    return days
