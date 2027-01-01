"""Completed private trading sessions. Only the human seat's closing view is archived."""
import json
import zlib

from aiarena.rooms.state import _hash
from games.wallstreet import engine

REPLAY_TABLE = "wallstreet_replays"
USAGE_ACTION = "wallstreet_usage"


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS wallstreet_replays (
        id INTEGER PRIMARY KEY, capture TEXT UNIQUE NOT NULL, audience TEXT NOT NULL,
        header TEXT NOT NULL, closing BLOB NOT NULL, receipts TEXT NOT NULL
    )""")


def should_save(room):
    return room["phase"] == "finished" and room["state"]["result"] and not room.get("replay_id")


def save(db, room, timestamp, seats):
    # A is the only human. Never archive the underlying order books or AI-only conversations.
    capture = _hash(room["matchTag"])
    audience = dict(id=room["id"], creator=room.get("creator", "owner"), capture=capture,
                    members={"A": {"id": room["members"]["A"]["id"]}})
    closing = engine.view(room["state"], "A")
    header = dict(created=int(timestamp), latest=closing["turn"], day=closing["day"],
                  winner=closing["winner"], result=closing["result"], summary=closing["players"],
                  names={s: p["name"] for s, p in seats.items()}, roomSeats=seats,
                  config=dict(seats=closing["seats"], max_turns=engine.DAYS * (len(closing["seats"]) + 1),
                              models={s: p.get("model", "真人") for s, p in seats.items()}))
    db.execute("""INSERT OR IGNORE INTO wallstreet_replays
                  (capture, audience, header, closing, receipts) VALUES (?,?,?,?,?)""",
               (capture, json.dumps(audience), json.dumps(header, ensure_ascii=False),
                zlib.compress(json.dumps(closing, ensure_ascii=False).encode()),
                json.dumps(room.get("market_calls", []))))
    room["replay_id"] = -db.execute("SELECT id FROM wallstreet_replays WHERE capture=?", (capture,)).fetchone()[0]


def listing(db, participant):
    rows = db.execute("SELECT id, audience, header FROM wallstreet_replays ORDER BY id DESC")
    return [dict(json.loads(header), id=-mid, me="A") for mid, audience, header in rows
            if participant(json.loads(audience)) == "A"]


def frame(db, participant, mid, turn, *, review=False, owner=False):
    row = db.execute("SELECT audience, closing FROM wallstreet_replays WHERE id=?", (-mid,)).fetchone()
    if not row or participant(json.loads(row[0])) != "A":
        raise ValueError("对局不存在")
    closing = json.loads(zlib.decompress(row[1]))
    if turn != closing["turn"]:
        raise ValueError("仅可查看收盘记录")
    return dict(state=closing, events=[])


def read_usage(db, audience, seq, owner, *, replay):
    # The service has already verified participation and the live match identifier.
    if not owner or seq is not None:
        raise PermissionError
    if replay:
        row = db.execute("SELECT receipts FROM wallstreet_replays WHERE capture=?", (audience["capture"],)).fetchone()
        return dict(calls=json.loads(row[0]))
    return dict(calls=audience.get("market_calls", []))
