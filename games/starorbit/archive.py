"""One immutable snapshot per committed turn. Replaying needs no inference."""

import json
import sqlite3
import time

from aiarena.matches.match_listing import index_usage
from aiarena.models.model_names import route_key
from aiarena.models import router_pricing, usage_audit
from aiarena.paths import RUNS, database_path
from games.starorbit import recovery
from games.starorbit.ai.inference import INCOMPLETE
from games.starorbit.simulation.world import start


def store(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _restore_names(db, mid, state, names):
    """Repair the presentation of early V23 placeholder names only in decoded copies."""
    if state.get("ruleset") != 23 or not state["turn"] or state["age"].get("charters"):
        return
    nations = state["nations"]
    missing = [c for c,n in nations.items() if n.get("nick") == "国度" + c]
    if not missing:
        return
    if not names:
        from games.starorbit.ai.sovereign import charter, unique_name

        source = db.execute("SELECT trace FROM frames WHERE id=? AND turn=1", (mid,)).fetchone()
        if not source:
            return
        founding = json.loads(source[0]) or {}
        used = {n.get("nick") for n in nations.values()}
        for c in missing:
            text = founding.get(c, {}).get("command", {}).get("text", "")
            names[c] = unique_name(c, charter(text)[0], used)
            used.add(names[c])
    for c in missing:
        if c in names:
            n = nations[c]
            n.update(nick=names[c], name=n["prefix"] + "-" + names[c])


class Archive:
    """One writable connection per game instance. Readers can supply a WAL snapshot."""

    def __init__(self, *, defer_recovery=False):
        self.path = path = database_path("starorbit")
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = db = sqlite3.connect(path, check_same_thread=False)
        db.executescript("""
        PRAGMA journal_mode=WAL;
        BEGIN;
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

        columns = {r[1] for r in db.execute("PRAGMA table_info(calls)")}
        for name, definition in (
            ("thought", "TEXT NOT NULL DEFAULT ''"),
            ("timing", "TEXT NOT NULL DEFAULT '[]'"),
            ("diagnostics", "TEXT NOT NULL DEFAULT '{}'"),
            ("cached", "INTEGER"),
            ("reasoning_tokens", "INTEGER"),
        ):
            if name not in columns:
                db.execute(f"ALTER TABLE calls ADD COLUMN {name} {definition}")

        index_usage(db, "starorbit")
        usage_audit.index_calls(db, orbit=True)
        recovery.install(db)
        db.commit()
        if not defer_recovery:
            recovery.drain(db, self.restore_trace)

    def restore_trace(self, mid, turn, raw, db):
        self.restore(mid, turn, json.loads(raw), db=db)

    def record(self, mid, turn, c, phase, model, response, failed="", stamp=None, *, db=None):
        db = db or self.db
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

    def restore(self, mid, turn, trace, *, db=None):
        for phase in ("talk", "action", "retry", "joint", "command", "replan", "confirm"):
            for c, entry in trace.items():
                if phase in entry:
                    self.record(mid, turn, c, phase, entry.get("model", ""), entry[phase], db=db)

    def calls(self, mid, after=0):
        cur = self.db.execute(
            "SELECT * FROM calls WHERE match_id=? AND seq>? ORDER BY seq DESC", (mid, after)
        )
        rows = [dict(zip([d[0] for d in cur.description], row)) for row in cur]
        for row in rows:
            row["diagnostics"] = json.loads(row["diagnostics"])
            row["timing"] = json.loads(row["timing"])
        return rows

    def save(self, mid, state, trace, seconds):
        with self.db:
            self.db.execute(
                "INSERT INTO frames VALUES(?,?,?,?,?)",
                (mid, state["turn"], store(state), store(trace), round(seconds, 2)),
            )
            self.db.execute(
                "UPDATE matches SET latest=?,result=? WHERE id=?",
                (state["turn"], store(state["result"]), mid),
            )

            if not self.db.execute(
                "SELECT 1 FROM calls WHERE match_id=? AND turn=?", (mid, state["turn"])
            ).fetchone():
                self.restore(mid, state["turn"], trace)
            self.db.execute("DELETE FROM pending_traces WHERE id=? AND turn=?", (mid, state["turn"]))

    def create(self, seed, config, initial=None):
        s = initial or start(seed, config)
        with self.db:
            mid = self.db.execute(
                "INSERT INTO matches(created,config,seed,latest,result) VALUES(?,?,?,?,?)",
                (int(time.time()), store(config), seed, 0, "null"),
            ).lastrowid
            self.db.execute("INSERT INTO frames VALUES(?,0,?,'{}',0)", (mid, store(s)))
        return mid

    def branch(self, source, turn):
        """Copy committed game state only. Model calls and accounting stay on the parent."""
        if type(turn) is not int or turn < 0:raise ValueError("无效分支日期")
        cfg = self.config(source)
        state = self.frame(source,turn)["state"]
        if state.get("result") or state.get("ruleset",0)<30 or "age" not in state:
            raise ValueError("请选择新版文明战役终局前的日期")
        cfg["parent"]={"id":source,"turn":turn}
        seed=self.db.execute("SELECT seed FROM matches WHERE id=?",(source,)).fetchone()[0]
        with self.db:
            mid=self.db.execute("INSERT INTO matches(created,config,seed,latest,result) VALUES(?,?,?,?,?)",(int(time.time()),store(cfg),seed,turn,"null")).lastrowid
            rows=self.db.execute("INSERT INTO frames SELECT ?,turn,state,'{}',0 FROM frames WHERE id=? AND turn<=?",(mid,source,turn))
            if rows.rowcount!=turn+1:raise ValueError("历史存档不完整")
            # Branches deliberately copy no traces or usage from their parent.
            self.db.execute("DELETE FROM pending_traces WHERE id=?", (mid,))
        return mid

    def conclude(self,mid,turn):
        state=self.frame(mid,turn)["state"]
        if state.get("result") or state.get("age",{}).get("mode") not in ("eternal","conquest"):
            raise ValueError("只能结束进行中的无限战役")
        if self.db.execute("select 1 from calls where match_id=? and turn>?",(mid,turn)).fetchone():
            raise ValueError("有未结算的模型决策，请先完成当日")
        state["result"]={"winners":"","reason":"手动封存"}
        from games.starorbit.simulation.world import emit
        emit(state,"end","手动封存 · 银河史完结")
        with self.db:
            self.db.execute("UPDATE frames SET state=? WHERE id=? AND turn=?",(store(state),mid,turn))
            self.db.execute("UPDATE matches SET result=? WHERE id=?",(store(state["result"]),mid))

    def config(self, mid):
        return json.loads(self.db.execute("SELECT config FROM matches WHERE id=?", (mid,)).fetchone()[0])

    def update_config(self, mid, **changes):
        value = self.config(mid)
        value.update(changes)
        self.db.execute("UPDATE matches SET config=? WHERE id=?", (store(value), mid))

    def select(self, mid):
        with self.db:
            self.db.execute("DELETE FROM current")
            self.db.execute("INSERT INTO current VALUES(?)", (mid,))

    def active_id(self, *, reader=None):
        row = (reader or self.db).execute("SELECT id FROM current").fetchone()
        return row[0] if row else None

    def truncated_seats(self, mid, s, config):
        """Only the current attempt of the same model on this uncommitted day."""
        last = {}
        for phase, seat, model, meta in self.db.execute(
            "SELECT phase,seat,model,diagnostics FROM calls WHERE match_id=? AND turn=? ORDER BY seq",
            (mid, s["turn"] + 1),
        ):
            if model == route_key(config["models"].get(seat)):
                last[phase, seat] = json.loads(meta).get("finish")
        return {key for key, finish in last.items() if finish in ("length", "max_tokens")}

    def pending_phase(self, mid, s, config, phase, *, reader=None):
        seats = [c for c, n in s["nations"].items() if not n["dead"]]
        replies = {}
        for c, model, text, inp, out, sec, meta in (reader or self.db).execute(
            "SELECT seat,model,response,input,output,seconds,diagnostics FROM calls WHERE match_id=? AND turn=? AND phase=? AND failed='' ORDER BY seq",
            (mid, s["turn"] + 1, phase),
        ):
            if model != "local" and model == route_key(config["models"].get(c)) and text:
                diagnostics = json.loads(meta)
                if diagnostics.get("finish") in INCOMPLETE:
                    continue
                replies[c] = {"text": text, "input": inp, "output": out, "seconds": sec}
                if diagnostics.get("quick"):
                    replies[c]["quick"] = True
        return {c: replies[c] for c in seats if c in replies}

    def pending_talk(self, mid, s, config, *, reader=None):
        replies = self.pending_phase(mid, s, config, "talk", reader=reader)
        seats = [c for c, n in s["nations"].items() if not n["dead"]]
        return {c: replies[c] for c in seats} if seats and all(c in replies for c in seats) else None

    def listing(self, *, reader=None):
        seats = {}
        for mid, c, n, i, o, ca, u, f in (reader or self.db).execute(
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
            for i, t, conf, seed, k, result in (reader or self.db).execute(
                "SELECT * FROM matches ORDER BY id DESC"
            )
        ]

    def frame(self, mid, k, *, reader=None):
        row = (
            (reader or self.db)
            .execute("SELECT state,trace,seconds FROM frames WHERE id=? AND turn=?", (mid, k))
            .fetchone()
        )
        if not row:
            raise ValueError("没有该日期的存档")
        state = json.loads(row[0])
        _restore_names(reader or self.db, mid, state, {})
        frame = {"state": state, "trace": json.loads(row[1]), "seconds": row[2]}
        if "age" in state:
            from games.starorbit.simulation.technology import shipyard

            frame["shipyard"] = shipyard(state)
        return frame

    def token_totals(self):
        rows = self.db.execute(
            "SELECT model, SUM(COALESCE(input,0)+COALESCE(output,0)) FROM calls "
            "WHERE model IS NOT NULL AND model != '' GROUP BY model"
        ).fetchall()
        return {m: int(total) for m, total in rows if total}

    def import_trial(self, seed):
        with (RUNS / f"{seed}.jsonl").open() as stream:
            init = json.loads(next(stream))
            mid = self.create(seed, init["config"], init["state"])
            for line in stream:
                item = json.loads(line)
                self.save(mid, item["state"], item["trace"], item["seconds"])
            return mid

    def timeline(self, mid):
        """History for the director, visibility, charts and chronicle, without render frames."""

        def pick(obj, fields):
            return {k: obj[k] for k in fields if k in obj}

        rows = self.db.execute("SELECT turn,state,trace FROM frames WHERE id=? ORDER BY turn", (mid,))
        days = []
        names = {}
        for turn, raw, decisions in rows:
            state = json.loads(raw)
            if turn != len(days) or state["turn"] != turn:
                raise ValueError("存档不完整")
            _restore_names(self.db, mid, state, names)
            day = pick(
                state,
                (
                    "turn",
                    "events",
                    "deadline",
                    "result",
                    "streak",
                    "ruleset",
                    "science",
                    "joint",
                    "target",
                    "influence",
                    "allies",
                    "wars",
                ),
            )
            if state.get("ruleset",0)>=30:
                day["events"]=[{k:v for k,v in e.items() if k!="action"} for e in state["events"]]
            if "age" in state:
                day["age"] = pick(state["age"], ("arrayDay", "crisis", "history","mode","shape","epoch"))
            day["stars"] = [
                pick(x, ("owner", "name", "vein", "focus", "population")) for x in state["stars"]
            ]
            day["ships"] = [{"of": f["of"]} for f in state["ships"]]
            day["nations"] = {
                c: pick(
                    n,
                    (
                        "home",
                        "nick",
                        "progress",
                        "income",
                        "bank",
                        "tech",
                        "branches",
                        "dead",
                        "first_contacts",
                        "governmentSince",
                        "civil",
                    ),
                )
                | ({"discoveries": n["research"]["count"]} if "research" in n else {})
                | {
                    # Only same-day observations are visible in history and previous-day targets.
                    "known": {
                        i: pick(k, ("turn", "owner"))
                        for i, k in n.get("known", {}).items()
                        if k.get("turn") == turn
                    }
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


if __name__ == "__main__":
    import sys

    archive = Archive()
    try:
        for seed in sys.argv[1:]:
            print(archive.import_trial(int(seed)))
    finally:
        archive.db.close()
