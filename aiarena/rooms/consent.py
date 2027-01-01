"""Per-participant permission for external inference, checked again at transport."""
import time
from contextlib import contextmanager

from aiarena.models import connections, model_names
from aiarena.rooms.directory import accounts
from aiarena.rooms.state import _desk, _hash

# Older clients only disclose room-local sharing. Never upgrade their decisions.
VERSION = "room-inference-1"
ACCOUNT_VERSION = "account-inference-1"
WAIT = "请所有玩家先确认第三方 AI 授权。若看不到入口，请更新客户端。"


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS room_ai_permissions (
        account TEXT NOT NULL, provider TEXT NOT NULL, version TEXT NOT NULL,
        allowed INTEGER NOT NULL, changed REAL NOT NULL, PRIMARY KEY(account, provider))""")


def providers(room):
    routes = _desk(room)
    # The host can fill unclaimed code seats in the start request.
    routes.update({s: room["models"][s] for s in room.get("code_seats", {})})
    return sorted({model_names.route_key(k).split("|", 1)[0] for k in routes.values() if k and "|" in k})


def _scope(room, member, destinations):
    return _hash("\0".join([VERSION, room["id"], member["id"], *destinations]))


def _account_scope(scope):
    return _hash(ACCOUNT_VERSION + "\0" + scope)


def _allowed(room, member, destinations):
    return member.get("inference", {}).get("scope") == _scope(room, member, destinations)


def _permission(db, account, room, member, destinations):
    """Return effective permission and whether the disclosure covers the account."""
    local = _allowed(room, member, destinations)
    if not account:
        return local, False
    # Read grants live so another room/device can revoke even between two retries.
    grants = set()
    for provider, allowed, changed in db.execute(
        "SELECT provider,allowed,changed FROM room_ai_permissions WHERE account=? AND version=?",
        (account, ACCOUNT_VERSION),
    ):
        if allowed:
            grants.add(provider)
        elif provider in destinations and changed >= member.get("inference", {}).get("at", 0):
            # A withdrawal must not uncover an older room-only permission.
            local = False
    if grants.issuperset(destinations):
        return True, True
    # Existing room-only grants keep their original withdrawal scope.
    return local, not local


def _permissions(room, destinations, db):
    players = accounts(room) if db is not None else {}
    for seat, member in room["members"].items():
        yield seat, _permission(db, players.get(seat), room, member, destinations)


def pending(room, db=None):
    destinations = providers(room)
    return bool(destinations) and any(not allowed for _, (allowed, _) in _permissions(room, destinations, db))


def project(room, seat, data, db=None):
    destinations = providers(room)
    if not destinations:
        return
    scope = _scope(room, room["members"][seat], destinations)
    permissions = dict(_permissions(room, destinations, db))
    allowed, account = permissions[seat]
    # Don't expose account identifiers, endpoint URLs or seat-to-model mappings.
    labels = sorted({"Arena LAN" if connections.is_lan(p) else
                     connections.PRESETS.get(p, ("Arena AI",))[0] for p in destinations})
    data["aiPrivacy"] = dict(scope=scope, providers=labels, allowed=allowed,
                             waiting=sum(not ok for ok, _ in permissions.values()))
    if account:
        data["aiPrivacy"]["accountScope"] = _account_scope(scope)


def decide(room, seat, body, db=None):
    member = room["members"][seat]
    destinations = providers(room)
    scope = _scope(room, member, destinations)
    if not destinations or body.get("scope") != scope:
        raise ValueError("AI 服务已变化，请重新查看授权内容")
    allow = body.get("allow")
    if type(allow) is not bool:
        raise ValueError("请选择是否授权")
    account = accounts(room).get(seat) if db is not None else None
    if "accountScope" in body and (not account or body["accountScope"] != _account_scope(scope)):
        raise ValueError("AI 服务已变化，请重新查看授权内容")
    now = time.time()
    if allow and "accountScope" not in body:
        member["inference"] = dict(scope=scope, version=VERSION, at=now)
        return
    if not allow:
        # Old clients can still revoke an active grant, but withdrawing a
        # room-only decision must not affect other rooms.
        granted, shared = _permission(db, account, room, member, destinations)
        if not granted or not shared:
            account = None
    member.pop("inference", None)
    if account:
        db.executemany("INSERT OR REPLACE INTO room_ai_permissions VALUES (?,?,?,?,?)",
                       [(account, p, ACCOUNT_VERSION, allow, now) for p in destinations])


def invalidate(room):
    destinations = providers(room)
    for member in room["members"].values():
        if not destinations or not _allowed(room, member, destinations):
            member.pop("inference", None)


@contextmanager
def guard(service, room):
    # Workers may outlive a withdrawal, provider switch, reset or room close.
    # Recheck on each transport attempt, without holding the lock over network I/O.
    def check(provider):
        with service.lock:
            current = service._load(room["id"])
            if (not current or current.get("matchTag") != room.get("matchTag")
                    or provider not in providers(current) or pending(current, service.db)):
                raise PermissionError(WAIT)

    token = connections.inference_guard.set(check)
    try:
        yield
    finally:
        connections.inference_guard.reset(token)
