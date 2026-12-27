"""Ephemeral presence and per-match, revocable, read-only audience passes."""
import secrets
import time

from games import model_names
from games.mafia import identity


class Visitors:
    def __init__(self):
        self.sessions = {}
        self.tickets = {}

    def prune(self):
        now = time.monotonic()
        for mapping in (self.sessions, self.tickets):
            for key, value in list(mapping.items()):
                if now - value["seen"] > 120:
                    del mapping[key]

    def clear(self, rid):
        self.tickets = {k: v for k, v in self.tickets.items() if v["room"] != rid}

    def apply(self, room, name):
        self.prune()
        current = [v for v in self.tickets.values() if v["room"] == room["id"]]
        if len(current) >= 12 or any(name.casefold() == v["name"].casefold() for v in current):
            raise ValueError("观战申请已满或昵称重复")
        token = secrets.token_urlsafe(32)
        self.tickets[token] = dict(room=room["id"], name=name, approved=False,
                                   seen=time.monotonic(), key=secrets.token_urlsafe(12))
        return {"pass": token}

    def watch(self, token, leave):
        self.prune()
        item = self.tickets.get(token) if isinstance(token, str) else None
        if not item:
            raise PermissionError
        if leave:
            del self.tickets[token]
            return None
        item["seen"] = time.monotonic()
        return item["room"] if item["approved"] else None

    def status(self, room, identity, host, body):
        self.prune()
        rid = room["id"]
        now = time.monotonic()
        if "decision" in body:
            if not host or body["decision"] not in ("allow", "remove"):
                raise PermissionError
            for token, item in self.tickets.items():
                if item["room"] == rid and item["key"] == body.get("key"):
                    if body["decision"] == "remove":
                        del self.tickets[token]
                    else:
                        item["approved"] = True
                    break
        self.sessions[rid, identity] = dict(seen=now, away=body.get("away") is True)
        presence = {}
        for seat, member in room["members"].items():
            last = self.sessions.get((rid, member["id"]))
            presence[seat] = ("offline" if not last or now - last["seen"] > 24 else
                              "away" if last["away"] or now - last["seen"] > 10 else "online")
        audience = [dict(name=v["name"], key=v["key"], approved=v["approved"])
                    for v in self.tickets.values() if v["room"] == rid]
        return {"presence": presence, "viewers": sum(a["approved"] for a in audience),
                **({"audience": audience} if host else {})}


def public_table(room, game, models):
    """A positive list of public fields. Never borrow a participant's projection."""
    state = room.get("state") or {}
    names = {s: m["name"] for s, m in room["members"].items()}
    names.update(model_names.roster(models, reserved=names.values()))
    names = state.get("_cast", {}).get("names", names)
    display = model_names.seat_text(names)
    events = []
    label = "等待开局"
    if state:
        label = display(state.get("result", "")) or f'第 {state["turn"]} 回合'
        if room["game"] == "mafia":
            if not state.get("result"):
                label = f'第 {state["day"]} 天 · ' + game.e.PHASE_LABELS[state["phase"]]
            rows = [r for r in state["log"] if not r.get("secret", True)]
            for r in identity.display_log(rows[-100:], names, room["members"]):
                events.append({"who": names.get(r.get("seat"), ""), "text": r["text"]})
        else:
            # These games keep their public log in reverse chronological order.
            field = "outcome" if room["game"] == "junqi" else "text"
            for r in reversed(state["log"][:80]):
                if not r.get("secret") and r.get(field):
                    events.append({"who": names.get(r.get("seat"), ""), "text": display(r[field])})
    return {"title": game.title, "label": label, "players": list(names.values()), "events": events}
