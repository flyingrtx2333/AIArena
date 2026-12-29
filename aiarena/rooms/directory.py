"""Small, viewer-independent room headers. All reads run under the room lock."""

import json

from aiarena.matches.replay_cache import revision
from aiarena.rooms.state import GAMES, _hash, _host, _seat


def close_version(room):
    # A stale confirmation must not end a different match. Turns in the same
    # match, however, should not invalidate the host's confirmation.
    tag = room.get("matchTag", room["id"]) if room["phase"] == "playing" else room["ticket"]
    # A refund confirmation cannot also authorize a charge after a resume.
    return _hash(room["phase"] + ":" + tag + (":refund" if room.get("creditFailure") else ""))


def accounts(room):
    return {
        s: room.get("creator", "owner") if m["id"] == "owner" else m["id"].removeprefix("player:")
        for s, m in room["members"].items()
        if m["id"] == "owner" or m["id"].startswith("player:")
    }


def _headers(db, cutoff):
    # One JSON traversal per room when rebuilding the index. Never retain a board, chat log,
    # invitation, raw action ticket or personalized response in the directory.
    rows = db.execute("""
        SELECT id, updated, json_extract(data, '$.game', '$.code', '$.phase', '$.paused',
            '$.creator', '$.manager', '$.members', '$.models', '$.ticket', '$.matchTag',
            '$.created_at', '$.finished_at', '$.last_ended_at', '$.charge', '$.creditFailure')
        FROM rooms WHERE updated >= ? ORDER BY updated DESC
    """, (cutoff,))
    for rid, updated, raw in rows:
        (game, code, phase, paused, creator, manager, members, models, ticket, tag,
         created, finished, previous, charge, refundable) = json.loads(raw)
        if game not in GAMES:
            continue
        header = dict(id=rid, game=game, creator=creator or "owner", manager=manager or "owner",
                      members={s: {"id": m["id"]} for s, m in members.items()}, code=code)
        seat = _seat(header, _host(header))
        host = members[seat]
        header["account"] = accounts(header).get(seat)
        header["version"] = close_version(dict(id=rid, phase=phase, ticket=ticket, matchTag=tag or rid,
                                               creditFailure=refundable))
        if charge and phase == "playing":
            header.update(heldPoints=charge, refundable=bool(refundable))
        header["row"] = dict(id=rid, code=code, game=game, title=GAMES[game].title,
                             phase=phase, paused=bool(paused), hostName=host["name"],
                             hostAvatar=host.get("avatar"), createdAt=created,
                             lastEndedAt=finished if phase == "finished" else previous,
                             count=len(members), size=len(models))
        yield updated, header


class RoomDirectory:
    def __init__(self):
        self.version = None
        self.rows = []

    def read(self, db, cutoff):
        # Recheck expiry on every request, including periods with no writes.
        # Uncommitted memberships must not survive a rollback.
        if db.in_transaction:
            return [row for _, row in _headers(db, cutoff)]
        version = revision(db)
        if version != self.version:
            self.rows = list(_headers(db, cutoff))
            self.version = version
        return [row for updated, row in self.rows if updated >= cutoff]
