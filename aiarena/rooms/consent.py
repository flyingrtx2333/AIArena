"""Room-local, per-participant permission for external inference."""
import time
from contextlib import contextmanager

from aiarena.models import connections, model_names
from aiarena.rooms.state import _desk, _hash

# Change this version when the disclosure or purpose changes.
VERSION = "room-inference-1"
WAIT = "请所有玩家先确认第三方 AI 授权。若看不到入口，请更新客户端。"


def providers(room):
    routes = _desk(room)
    # The host can fill unclaimed code seats in the start request.
    routes.update({s: room["models"][s] for s in room.get("code_seats", {})})
    return sorted({model_names.route_key(k).split("|", 1)[0] for k in routes.values() if k and "|" in k})


def _scope(room, member, destinations):
    return _hash("\0".join([VERSION, room["id"], member["id"], *destinations]))


def _allowed(room, member, destinations):
    return member.get("inference", {}).get("scope") == _scope(room, member, destinations)


def pending(room):
    destinations = providers(room)
    return bool(destinations) and any(not _allowed(room, m, destinations) for m in room["members"].values())


def project(room, seat, data):
    destinations = providers(room)
    if not destinations:
        return
    member = room["members"][seat]
    # Don't expose account identifiers, endpoint URLs or seat-to-model mappings.
    labels = sorted({"Arena LAN" if connections.is_lan(p) else
                     connections.PRESETS.get(p, ("Arena AI",))[0] for p in destinations})
    data["aiPrivacy"] = dict(scope=_scope(room, member, destinations), providers=labels,
                             allowed=_allowed(room, member, destinations),
                             waiting=sum(not _allowed(room, m, destinations) for m in room["members"].values()))


def decide(room, seat, body):
    member = room["members"][seat]
    destinations = providers(room)
    if not destinations or body.get("scope") != _scope(room, member, destinations):
        raise ValueError("AI 服务已变化，请重新查看授权内容")
    if body.get("allow") is True:
        member["inference"] = dict(scope=body["scope"], version=VERSION, at=int(time.time()))
    elif body.get("allow") is False:
        member.pop("inference", None)
    else:
        raise ValueError("请选择是否授权")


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
                    or provider not in providers(current) or pending(current)):
                raise PermissionError(WAIT)

    token = connections.inference_guard.set(check)
    try:
        yield
    finally:
        connections.inference_guard.reset(token)
