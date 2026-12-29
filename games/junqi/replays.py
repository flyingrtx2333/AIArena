"""Private, finished Junqi games. The public AI arena has a separate ID space."""

import json
import zlib
from copy import deepcopy

from aiarena.cast import expressions
from aiarena.rooms.state import _hash, _public_model
from games.junqi import marks, room_usage, table
from games.junqi.engine import public_state, replay_hq


REPLAY_TABLE = "junqi_replays"
USAGE_ACTION = "junqi_usage"


def read_usage(db, audience, seq, owner, *, replay):
    return room_usage.read(db, audience.get("matchTag"), seq, owner, replay=replay,
                           actors=audience.get("actors" if replay else "models"))


def legacy_attempts(db, cutoff):
    rows = db.execute("""
        WITH sends AS (
            SELECT tag, started, json_extract(meta,'$.platform') AS provider,
                   json_extract(meta,'$.model') AS model, json_extract(meta,'$.seat') AS seat,
                   json_extract(meta,'$.seconds'), json_extract(meta,'$.error') IS NULL,
                   json_extract(meta,'$.input'), json_extract(meta,'$.output'),
                   json_extract(meta,'$.cached'), json_extract(meta,'$.reasoning')
            FROM junqi_usage WHERE started > ? AND json_valid(meta)
                AND json_extract(meta,'$.phase') IN ('布阵','行军')
        )
        SELECT s.*, EXISTS (SELECT 1 FROM junqi_replays
            WHERE json_extract(audience,'$.matchTag')=s.tag),
            coalesce(s.provider, (SELECT min(provider) FROM sends
                WHERE tag=s.tag AND seat=s.seat AND model=s.model
                HAVING count(DISTINCT provider)=1))
        FROM sends s
    """, (cutoff,))
    # A few early receipts omitted the provider. Only restore it when
    # this exact seat and model had a single route in the same game.
    for tag, started, _, model, _, seconds, ok, inp, out, hits, reason, finished, provider in rows:
        if provider and model:
            yield _hash(tag), provider + "|" + model, started, seconds, ok, inp, out, hits, reason, finished


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_usage (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT NOT NULL, started REAL NOT NULL,
        meta TEXT NOT NULL, detail BLOB NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS junqi_usage_tag ON junqi_usage(tag,started)")
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_replays (
        id INTEGER PRIMARY KEY, capture TEXT UNIQUE NOT NULL,
        audience TEXT NOT NULL, header TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_frames (
        capture TEXT NOT NULL, turn INTEGER NOT NULL, frame BLOB NOT NULL,
        PRIMARY KEY(capture, turn))""")
    db.execute("""CREATE TABLE IF NOT EXISTS junqi_thoughts (
        capture TEXT NOT NULL, turn INTEGER NOT NULL, thought TEXT NOT NULL,
        PRIMARY KEY(capture, turn))""")


def prune(db):
    db.execute("""DELETE FROM junqi_usage WHERE tag NOT IN (
        SELECT json_extract(audience,'$.matchTag') FROM junqi_replays WHERE json_extract(audience,'$.matchTag') IS NOT NULL
        UNION SELECT json_extract(data,'$.matchTag') FROM rooms WHERE json_extract(data,'$.matchTag') IS NOT NULL)""")
    # Expired or abandoned games have no header and no remaining room.
    db.execute("""DELETE FROM junqi_frames WHERE capture NOT IN (
        SELECT capture FROM junqi_replays UNION
        SELECT json_extract(data,'$.capture') FROM rooms
        WHERE json_extract(data,'$.capture') IS NOT NULL)""")
    db.execute("DELETE FROM junqi_thoughts WHERE capture NOT IN (SELECT capture FROM junqi_frames)")


def _write(db, key, state, annotations=None):
    snapshot = public_state(state)
    if state.get("_talk"):
        snapshot["tableTalk"] = state["_talk"]
    if annotations is not None:
        snapshot["marksBySeat"] = annotations
    payload = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode()
    # Human notes can change between two moves. Replace only the current
    # unfinished snapshot, never an imported or already sealed replay.
    db.execute(
        """INSERT INTO junqi_frames VALUES (?,?,?)
           ON CONFLICT(capture,turn) DO UPDATE SET frame=excluded.frame
           WHERE NOT EXISTS (SELECT 1 FROM junqi_replays WHERE capture=excluded.capture)""",
        (key, state["turn"], zlib.compress(payload, 3)),
    )


def _backfill(db, key, final):
    """Undo only recorded contacts. Missing ranks and removed armies are unknown."""
    st = deepcopy(final)
    while st["log"]:
        event = st["log"].pop(0)
        seat, enemy = event["seat"], event["enemy"]
        outcome = event["outcome"]
        board, players = st["board"], st["players"]
        for side in event["out"]:
            players[side].update(alive=True, ko_turn=None, count=None)
            players[side].pop("surrendered", None)
        if outcome == "投降":
            # No route to undo. Missing ranks in partial legacy saves remain unknown.
            st.update(turn=event["turn"] - 1, result="", winner="", active=seat, quiet=None)
            _write(db, key, st)
            continue
        src, dst = event["path"][0], event["path"][-1]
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
    # Consume this before the room is serialized. Never copy private text into
    # a board snapshot, the answers, or the journal used for future prompts.
    if record := room.pop("_replay_thought", None):
        db.execute("INSERT OR IGNORE INTO junqi_thoughts VALUES (?,?,?)", (key, *record))
    if first and st["turn"]:
        _backfill(db, key, st)
    if event := room.pop("_late_dialogue", None):
        # Each live snapshot repeats the last 16 moves. Keep those copies in
        # sync without moving a piece or changing a historical annotation.
        rows = db.execute(
            "SELECT frame FROM junqi_frames WHERE capture=? AND turn>=? AND turn<?",
            (key, event["turn"], st["turn"]),
        ).fetchall()
        for (packed,) in rows:
            snapshot = json.loads(zlib.decompress(packed))
            for past in snapshot["log"]:
                if past["turn"] == event["turn"]:
                    for field in ("report", "replies"):
                        if field in event:
                            past[field] = event[field]
                    _write(db, key, snapshot)
                    break
    _write(db, key, st, marks.replay(st, room["members"]))
    if room["phase"] != "finished":
        return
    start = db.execute(
        "SELECT min(turn) FROM junqi_frames WHERE capture=?", (key,)
    ).fetchone()[0]
    # No invite links, raw replies, credentials or membership IDs in a header.
    audience = {
        "matchTag": room.get("matchTag"),
        "actors": {s: _public_model(p.get("avatar") or p["model"]) for s, p in seats.items() if not p["human"]},
        "id": room["id"],
        "creator": room.get("creator", "owner"),
        "members": {s: {"id": m["id"]} for s, m in room["members"].items()},
    }
    header = {
        "created": int(timestamp),
        "started_at": room.get("started_at"),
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


def _chat(db, capture, turn):
    # Each snapshot already holds up to 16 consecutive events. Read disjoint
    # windows to recover earlier speech even in archives predating room chat.
    rows = db.execute(
        """SELECT frame FROM junqi_frames WHERE capture=? AND turn<=?
           AND (?-turn)%16=0 ORDER BY turn""",
        (capture, turn, turn),
    )
    return [
        {
            "turn": e["turn"],
            "seat": line["seat"],
            "quip": report["quip"],
            "to": report.get("to"),
            **expressions.public(report),
        }
        for (packed,) in rows
        for e in reversed(json.loads(zlib.decompress(packed))["log"])
        for line in reversed(list(table.voices(e)))
        if (report := line.get("report", {})).get("quip") and e["turn"] <= turn
    ]


def frame(db, participant, mid, turn, *, review=False, owner=False):
    row = db.execute(
        """SELECT audience,frame,capture FROM junqi_replays JOIN junqi_frames USING(capture)
           WHERE id=? AND turn=?""",
        (-mid, turn),
    ).fetchone()
    if not row or not participant(audience := json.loads(row[0])):
        raise KeyError("回放不可用")
    state = json.loads(zlib.decompress(row[1]))
    replay_hq(state)
    annotations = state.pop("marksBySeat", None)
    if annotations is None:
        rows = db.execute(
            "SELECT frame FROM junqi_frames WHERE capture=? AND turn<=? ORDER BY turn",
            (row[2], turn),
        )
        annotations = marks.from_history(
            (json.loads(zlib.decompress(packed)) for (packed,) in rows),
            audience["members"],
        )
    frame_data = {
        "state": state,
        "events": state["log"][:1],
        "marks": annotations,
        "chat": table.merge_chat(_chat(db, row[2], turn), state.pop("tableTalk", ())),
    }
    if owner:
        private = db.execute(
            "SELECT thought FROM junqi_thoughts WHERE capture=? AND turn=?", (row[2], turn)
        ).fetchone()
        if private:
            frame_data["thought"] = private[0]
    return frame_data


def should_save(room):
    return (room.get("state") or {}).get("phase") == "play"
