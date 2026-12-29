"""Finished human councils. Store the journal once and project each turn as its viewer."""
import hashlib
import json
import zlib

from aiarena.models import model_names
from games.mafia import debrief, engine, forum, identity, traces
from games.mafia import room as council


REPLAY_TABLE = "mafia_replays"


def legacy_attempts(db, cutoff):
    return db.execute("""
        SELECT game_key, json_extract(meta,'$.provider') || '|' || json_extract(meta,'$.model'),
               started, json_extract(meta,'$.seconds'),
               json_extract(meta,'$.error') IS NULL AND coalesce(json_extract(meta,'$.accepted'),1),
               json_extract(meta,'$.usage.input'), json_extract(meta,'$.usage.output'),
               json_extract(meta,'$.usage.cached'), json_extract(meta,'$.usage.reasoning'),
               EXISTS (SELECT 1 FROM mafia_replays WHERE trace_key=game_key)
        FROM mafia_traces WHERE started > ? AND json_valid(meta)
            AND json_extract(meta,'$.phase') != 'debrief'
            AND json_extract(meta,'$.provider') IS NOT NULL AND json_extract(meta,'$.model') IS NOT NULL
    """, (cutoff,))


def initialize(db):
    debrief.initialize(db)
    traces.initialize(db)
    db.execute("""CREATE TABLE IF NOT EXISTS mafia_replays (
        id INTEGER PRIMARY KEY, capture TEXT UNIQUE NOT NULL, audience TEXT NOT NULL,
        header TEXT NOT NULL, journal BLOB NOT NULL
    )""")
    if "trace_key" not in {r[1] for r in db.execute("PRAGMA table_info(mafia_replays)")}:
        db.execute("ALTER TABLE mafia_replays ADD COLUMN trace_key TEXT")
    db.execute("CREATE INDEX IF NOT EXISTS mafia_replay_trace ON mafia_replays(trace_key)")


def prune(db):
    # Keep in-progress matches through restarts, but not abandoned private prompts.
    live = [traces.room_key({"matchTag": tag}) for tag, in db.execute(
        """SELECT json_extract(data,'$.matchTag') FROM rooms
           WHERE json_extract(data,'$.game')='mafia' AND json_extract(data,'$.phase')='playing'"""
    ) if tag]
    db.execute("""DELETE FROM mafia_traces WHERE game_key NOT IN (SELECT value FROM json_each(?))
                  AND NOT EXISTS (SELECT 1 FROM mafia_replays WHERE trace_key=game_key)""", (json.dumps(live),))


def checkpoint(room, state):
    # Simultaneous ballots, pending dawn and tie-breaks cannot always be
    # distinguished from the text log. Keep their resolved boundaries only.
    keys = ("phase", "day", "pk", "election", "sheriff", "witch_potions", "lost")
    boundary = {k: state[k] for k in keys if k in state}
    if order := forum.public_order(state):
        boundary["speech_order"] = order
    if state.get("last_words"):
        boundary["last_words"] = state["last_words"][:]
    room.setdefault("council_turns", {})[str(state["turn"])] = boundary


def save(db, room, timestamp, seats):
    st = room["state"]
    capture = hashlib.sha256(room["ticket"].encode()).hexdigest()
    audience = {
        "id": room["id"],
        "creator": room.get("creator", "owner"),
        "members": {s: {"id": m["id"]} for s, m in room["members"].items()},
    }
    header = {
        "created": int(timestamp),
        "started_at": room.get("started_at"),
        "latest": st["turn"],
        "day": st["day"],
        "winner": st["winner"],
        "winner_team": st["winner_team"],
        "result": st["result"],
        "win_reason": st["win_reason"],
        "summary": engine.summary(st),
        "roomSeats": {s: {k: p[k] for k in ("name", "human", "avatar", "position", "model") if k in p}
                      for s, p in seats.items()},
        "names": {s: p["name"] for s, p in seats.items()},
        "config": {
            "dark": bool(st.get("dark")),
            "rules_version": st.get("rules_version", 1),
            "pack_vote": bool(st.get("pack_vote")),
            "models": {s: p.get("model", "真人") for s, p in seats.items()},
            "seats": st["seats"], "max_days": st["max_days"], "win_rule": engine.win_rule(st),
            "double_save": st.get("double_save", False),
            "free_interruption": engine.free_interruption(st),
        },
    }
    # No model requests, agent scratch state, seeds, invites or pending answers.
    journal = {k: st[k] for k in ("players", "log", "phase", "sheriff", "witch_potions", "finish_phase")
               if k in st}
    # Only the short AI annotations belong in participant review.
    # Never archive human notes, ongoing memos or native reasoning.
    notebooks = {}
    for seat, entries in st.get("_agency", {}).get("history", {}).items():
        if seat in room["members"] or seat not in seats or seats[seat].get("human"):
            continue
        notes = [{k: entry[k] for k in ("day", "turn", "phase", "note")}
                 for entry in entries if entry.get("note")]
        if notes:
            notebooks[seat] = notes
    journal.update(turns=room.get("council_turns", {}), notebooks=notebooks,
                   autonomous=bool(st.get("_agency")), activity=room.get("council_activity", []))
    db.execute(
        "INSERT OR IGNORE INTO mafia_replays(capture,audience,header,journal,trace_key) VALUES (?,?,?,?,?)",
        (capture, json.dumps(audience), json.dumps(header, ensure_ascii=False),
         zlib.compress(json.dumps(journal, ensure_ascii=False).encode(), 3), traces.room_key(room)),
    )
    room["replay_id"] = -db.execute(
        "SELECT id FROM mafia_replays WHERE capture=?", (capture,)
    ).fetchone()[0]


def listing(db, participant):
    rows = db.execute("SELECT id,audience,header FROM mafia_replays ORDER BY id DESC")
    return [dict(json.loads(header), id=-mid, me=me) for mid, audience, header in rows
            if (me := participant(json.loads(audience)))]


def _legacy(log, turn):
    # Before checkpoints, an entry recorded the phase that produced it.
    following = next((r for r in log if r["turn"] > turn), None)
    phase, day = (following["phase"], following["day"]) if following and turn else ("night", 1)
    sheriff = ""
    potions = {"heal": True, "poison": True}
    for row in log:
        if row["turn"] > turn:
            break
        if row["type"] in ("sheriff", "badge"):
            sheriff = row["target"]
        if row["type"] == "witch" and row["target"]:
            if row["seat"] == row["target"]:
                potions = {"heal": False, "poison": False}
            else:
                potions["poison" if engine.used_poison(row) else "heal"] = False
    return dict(phase=phase, day=day, sheriff=sheriff, witch_potions=potions)


def _attach_reasons(view):
    """Match saved annotations to their resolved event, never to a nearby action."""
    phases = {"wolf_chat": "night", "seer": "night", "witch": "night",
              "vote": "day_vote", "election_vote": "day_vote", "hunter": "hunter_shot", "badge": "badge"}
    notes = {}
    for seat, entries in view["notebooks"].items():
        for entry in entries:
            if entry.get("note"):
                key = seat, entry["day"], entry["turn"], entry["phase"]
                notes[key] = entry["note"] if key not in notes else None
    for row in view["log"]:
        phase = phases.get(row["type"])
        if not phase or not row["seat"] or row.get("missed"):
            continue
        if note := notes.get((row["seat"], row["day"], row["turn"], phase)):
            row["decision_note"] = note


def frame(db, participant, mid, turn, *, review=False, owner=False):
    row = db.execute(
        "SELECT audience,header,journal FROM mafia_replays WHERE id=?", (-mid,)
    ).fetchone()
    if not row or not (me := participant(json.loads(row[0]))):
        raise KeyError("回放不可用")
    info = json.loads(row[1])
    if not 0 <= turn <= info["latest"]:
        raise KeyError("回放不可用")
    data = json.loads(zlib.decompress(row[2]))
    over = turn == info["latest"]
    log = [r for r in data["log"] if r["turn"] <= turn]
    now = [r for r in log if r["turn"] == turn]
    players = data["players"]
    revealed = {r["seat"] for r in log if r["type"] in ("fool", "hunter")}
    for s, p in players.items():
        if (p["death_turn"] or 0) > turn:
            p.update(alive=True, death_turn=None, death_day=None, death_cause="")
        p["revealed"] = s in revealed or p.get("death_cause") == "自爆"
    boundary = data["turns"].get(str(turn))
    if not boundary:
        boundary = (dict(phase=data["phase"], day=info["day"], sheriff=data["sheriff"],
                         witch_potions=data["witch_potions"]) if over else _legacy(data["log"], turn))
    state = dict(info["config"], **boundary, turn=turn, players=players, log=log,
                 last_votes={r["seat"]: r["target"] or "abstain" for r in now
                             if r["type"] in ("vote", "election_vote")},
                 result=info["result"] if over else "", win_reason=info["win_reason"] if over else "",
                 winner_team=info["winner_team"] if over else "",
                 finish_phase=data.get("finish_phase") if over else None)
    if data["autonomous"]:
        state["_agency"] = {"replay": True}
    # Use the live room's role, wolf chat and secret action visibility rules.
    view = council.view(state, me, replay=True)
    display = model_names.seat_text(info["names"])
    humans = {s for s, p in info["roomSeats"].items() if p["human"]}
    events = []
    if review:
        # The archive exists only after resolution and the participant check
        # above must succeed. Retain the normal seat projection for fog mode.
        # Reveal resolved AI decisions, never raw requests, native reasoning,
        # or another human's unrevealed private chat.
        visible = {(r["turn"], r["type"], r["seat"], r["text"]) for r in view["log"]}
        view["log"] = [
            r for r in log if not r.get("secret") or r["seat"] not in humans
            or (r["turn"], r["type"], r["seat"], r["text"]) in visible
        ]
        for s, p in players.items():
            view["players"][s].update(role=p["role"], role_name=p["role_name"],
                                      team=p["team"], revealed=p["revealed"], death_cause=p["death_cause"], cause=p["death_cause"])
        view["witch_potions"] = state["witch_potions"]
        for seat, entries in data.get("notebooks", {}).items():
            if seat not in humans and (notes := [entry for entry in entries if entry["turn"] <= turn]):
                view["notebooks"][seat] = notes
        view["review"] = True
        _attach_reasons(view)
        view["review_activity"] = [
            entry if owner else {k: entry[k] for k in ("seat", "phase", "day", "turn", "seconds",
                                                       "input", "output", "cached", "reasoning") if k in entry}
            for entry in data.get("activity", [])
            if entry["turn"] <= turn and entry["seat"] not in humans
        ]
        # Restore action events from the immutable journal. These are actual
        # resolved decisions; never infer notes or reconstruct provider output.
        now_visible = [r for r in view["log"] if r["turn"] == turn]
        for r in now_visible:
            kind, seat, target = r["type"], r["seat"], r["target"]
            if kind == "wolf_chat" and not seat:
                events.append(dict(type="wolf_result", target=target))
            elif kind in ("wolf_chat", "hunter", "fool"):
                events.append(dict(type=kind, seat=seat, target=target))
            elif kind == "seer" and target in players:
                events.append(dict(type=kind, seat=seat, target=target,
                                   team=players[target]["team"]))
            elif kind == "witch" and target:
                events.append(dict(type="witch_poison" if engine.used_poison(r) else "witch_save",
                                   seat=seat, target=target, self_save=seat == target))
            elif kind == "death":
                for dead in target.split(","):
                    if dead in players:
                        events.append(dict(type="death", seat=dead, cause=players[dead]["death_cause"]))
        killed = [e["seat"] for e in events if e["type"] == "death"
                  and e["cause"] in ("狼刀", "毒杀")]
        saved = next((e["target"] for e in events if e["type"] == "witch_save"), None)
        # A poison death or a pack suggestion is not proof of the actual
        # wolf target. For old archives show only a recorded outcome/final choice.
        decision = next((r for r in reversed(now_visible) if r["type"] == "wolf_chat"
                         and (r.get("final") or not r["seat"])), None)
        if decision is not None:
            wolf_target = decision["target"] or None
        else:
            wolf_target = saved or next((e["seat"] for e in events
                                         if e["type"] == "death" and e["cause"] == "狼刀"), None)
            if not wolf_target:
                wolf_target = next((r["target"] for r in reversed(now_visible)
                                    if r["type"] == "wolf_chat" and "final" not in r
                                    and r["text"].startswith("决定刀")), None)
        view["last_night"] = dict(killed=killed, saved=saved, wolf_target=wolf_target)
        view["seer_checks"] = [dict(day=r["day"], target=r["target"], team=players[r["target"]]["team"])
                               for r in view["log"] if r["type"] == "seer" and r["target"] in players]
        view["witch_saved"] = next((r["target"] for r in reversed(view["log"])
                                    if r["type"] == "witch" and r["target"]
                                    and not engine.used_poison(r)), "")
    view["log"] = identity.display_log(view["log"], info["names"], humans)
    view.update(seats=state["seats"], result=display(view["result"]), win_reason=view["reason"],
                lineup=engine.public_lineup(p["role"] for p in players.values()),
                last_speeches=[dict(r, suspect=r["target"]) for r in view["log"]
                               if r["turn"] == turn and r["type"] == "speech"])
    if over:
        view["discussion"] = debrief.read(db, mid)
    return {"state": view, "events": events}


def should_save(room):
    return room["phase"] == "finished" and (room.get("state") or {}).get("result") and not room.get("replay_id")
