"""Finished human councils. Store the journal once and project each turn as its viewer."""
import hashlib
import json
import zlib

from games import model_names
from games.mafia import debrief, engine, identity, player, room as council


def initialize(db):
    debrief.initialize(db)
    db.execute("""CREATE TABLE IF NOT EXISTS mafia_replays (
        id INTEGER PRIMARY KEY, capture TEXT UNIQUE NOT NULL, audience TEXT NOT NULL,
        header TEXT NOT NULL, journal BLOB NOT NULL
    )""")


def checkpoint(room, state):
    # Simultaneous ballots, pending dawn and tie-breaks cannot always be
    # distinguished from the text log. Keep their resolved boundaries only.
    keys = ("phase", "day", "pk", "election", "sheriff", "witch_potions", "lost", "duel")
    room.setdefault("council_turns", {})[str(state["turn"])] = {
        k: state[k] for k in keys if k in state
    }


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
            "models": {s: p.get("model", "真人") for s, p in seats.items()},
            "seats": st["seats"], "max_days": st["max_days"], "win_rule": engine.win_rule(st),
            "double_save": st.get("double_save", False),
        },
    }
    # No model requests, agent scratch state, seeds, invites or pending answers.
    journal = {k: st[k] for k in ("players", "log", "phase", "sheriff", "witch_potions", "finish_phase")
               if k in st}
    journal.update(turns=room.get("council_turns", {}), notebooks=player.archive(st),
                   autonomous=bool(st.get("_agency")))
    db.execute(
        "INSERT OR IGNORE INTO mafia_replays(capture,audience,header,journal) VALUES (?,?,?,?)",
        (capture, json.dumps(audience), json.dumps(header, ensure_ascii=False),
         zlib.compress(json.dumps(journal, ensure_ascii=False).encode(), 3)),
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
                potions["poison" if row["text"].startswith("使用毒药") else "heal"] = False
    return dict(phase=phase, day=day, sheriff=sheriff, witch_potions=potions)


def frame(db, participant, mid, turn):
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
    revealed = {r["seat"] for r in log if r["type"] == "fool"}
    for s, p in players.items():
        if (p["death_turn"] or 0) > turn:
            p.update(alive=True, death_turn=None, death_day=None, death_cause="")
        p["revealed"] = s in revealed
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
        state["_agency"] = {"history": data["notebooks"] if over else {}}
    # Use the live room's role, wolf chat and secret action visibility rules.
    view = council.view(state, me, replay=True)
    display = model_names.seat_text(info["names"])
    humans = {s for s, p in info["roomSeats"].items() if p["human"]}
    view["log"] = identity.display_log(view["log"], info["names"], humans)
    view.update(seats=state["seats"], result=display(view["result"]), win_reason=view["reason"],
                lineup=engine.public_lineup(p["role"] for p in players.values()),
                last_speeches=[dict(r, suspect=r["target"]) for r in view["log"]
                               if r["turn"] == turn and r["type"] == "speech"])
    if over:
        view["discussion"] = debrief.read(db, mid)
    return {"state": view, "events": []}
