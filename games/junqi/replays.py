"""Private, finished Junqi games. The public AI arena has a separate ID space."""

import json
import zlib
from copy import deepcopy

from games.junqi.engine import public_state


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_replays (
        id INTEGER PRIMARY KEY, capture TEXT UNIQUE NOT NULL,
        audience TEXT NOT NULL, header TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_frames (
        capture TEXT NOT NULL, turn INTEGER NOT NULL, frame BLOB NOT NULL,
        PRIMARY KEY(capture, turn))""")


def prune(db):
    # Expired or abandoned games have no header and no remaining room.
    db.execute("""DELETE FROM junqi_frames WHERE capture NOT IN (
        SELECT capture FROM junqi_replays UNION
        SELECT json_extract(data,'$.capture') FROM rooms
        WHERE json_extract(data,'$.capture') IS NOT NULL)""")


def _write(db, key, state):
    payload = json.dumps(
        public_state(state), ensure_ascii=False, separators=(",", ":")
    ).encode()
    db.execute(
        "INSERT OR IGNORE INTO junqi_frames VALUES (?,?,?)",
        (key, state["turn"], zlib.compress(payload, 3)),
    )


def _backfill(db, key, final):
    """Undo only recorded contacts. Missing ranks and removed armies are unknown."""
    st = deepcopy(final)
    while st["log"]:
        event = st["log"].pop(0)
        src, dst = event["path"][0], event["path"][-1]
        seat, enemy = event["seat"], event["enemy"]
        outcome = event["outcome"]
        board, players = st["board"], st["players"]
        for side in event["out"]:
            players[side].update(alive=True, ko_turn=None, count=None)
        for side in event["reveal"]:
            players[side]["revealed"] = False
        if outcome in ("失利", "同归于尽"):
            board[src] = seat + "?"
            players[enemy]["score"] -= 1
            if players[seat]["count"] is not None:
                players[seat]["count"] += 1
        else:
            board[src] = board[dst] or seat + "?"
            board[dst] = ""
        if outcome in ("攻克", "同归于尽", "夺旗"):
            board[dst] = enemy + ("旗" if outcome == "夺旗" else "?")
            players[seat]["score"] -= 1
            if players[enemy]["count"] is not None:
                players[enemy]["count"] += 1
        if outcome == "夺旗":
            players[seat]["flags"] -= 1
        st.update(turn=event["turn"] - 1, result="", winner="", active=seat, quiet=None)
        _write(db, key, st)


def _replay_seats(seats):
    # Uploaded photos are replaceable. Replay the character instead of
    # persisting a dead photo URL or showing a future upload in a past match.
    for seat in seats.values():
        if seat.get("avatar", "").startswith("custom-"):
            seat.pop("avatar")
    return seats


def save(db, room, timestamp, seats):
    st = room["state"]
    first = "capture" not in room
    key = room.setdefault("capture", room["ticket"])
    if first and st["turn"]:
        _backfill(db, key, st)
    _write(db, key, st)
    if room["phase"] != "finished":
        return
    start = db.execute(
        "SELECT min(turn) FROM junqi_frames WHERE capture=?", (key,)
    ).fetchone()[0]
    # No invite links, raw replies, credentials or membership IDs in a header.
    audience = {
        "id": room["id"],
        "creator": room.get("creator", "owner"),
        "members": {s: {"id": m["id"]} for s, m in room["members"].items()},
    }
    header = {
        "created": int(timestamp),
        "latest": st["turn"],
        "start": start,
        "winner": st["winner"],
        "result": st["result"],
        "summary": st["players"],
        "roomSeats": _replay_seats(seats),
        "names": {s: p["name"] for s, p in seats.items()},
        "config": {
            "max_turns": st["max_turns"],
            "models": {s: p.get("model", "真人") for s, p in seats.items()},
        },
    }
    db.execute(
        "INSERT OR IGNORE INTO junqi_replays(capture,audience,header) VALUES (?,?,?)",
        (key, json.dumps(audience), json.dumps(header, ensure_ascii=False)),
    )
    # Negative IDs cannot select, delete or overwrite an arena match.
    room["replay_id"] = -db.execute(
        "SELECT id FROM junqi_replays WHERE capture=?", (key,)
    ).fetchone()[0]


def listing(db, participant):
    rows = db.execute("SELECT id,audience,header FROM junqi_replays ORDER BY id DESC")
    items = []
    for mid, audience, header in rows:
        if participant(json.loads(audience)):
            item = dict(json.loads(header), id=-mid)
            _replay_seats(item["roomSeats"])
            items.append(item)
    return items


def frame(db, participant, mid, turn):
    row = db.execute(
        """SELECT audience,frame FROM junqi_replays JOIN junqi_frames USING(capture)
           WHERE id=? AND turn=?""",
        (-mid, turn),
    ).fetchone()
    if not row or not participant(json.loads(row[0])):
        raise KeyError("回放不可用")
    state = json.loads(zlib.decompress(row[1]))
    return {"state": state, "events": state["log"][:1]}
