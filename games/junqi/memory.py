"""Personal notes are model-authored. Battle evidence belongs to the referee."""

import re

from games import expressions
from games.junqi import engine as g
from games.junqi import marks, table
from games.junqi.orders import clean

TRAITS = ("性格", "心情", "承诺", "信心", "压力", "对家信任", *g.NAMES.values())


def notes(raw):
    """Small patches, never an arbitrary model-supplied state object."""
    if not isinstance(raw, list):
        return []
    result = []
    for item in raw[:5]:
        parts = re.split(r"[：:=\s]+", clean(item, 58).strip("「」"), maxsplit=1)
        if len(parts) == 2 and parts[0] in (*TRAITS, "记", "标") and parts[1]:
            result.append(tuple(parts))
    return result


def _owner(state, seat, book):
    # Legacy frames may predate notebooks but still name the last occupant.
    return book.get("owner") or state["players"].get(seat, {}).get("report", {}).get(
        "model"
    )


def store(state, seat, model, plan, patch=(), listen=None):
    books = state.get("_books", {})
    book = books.get(seat, {})
    # Replacing a player does not transfer that player's private intentions.
    if _owner(state, seat, book) not in (None, model):
        book = {}
        for key in ("_plans", "_orders", "_marks"):
            state[key] = {s: p for s, p in state.get(key, {}).items() if s != seat}
    book = {**book, "owner": model}
    # A response can wait through a few quiet shuffles, but never follows
    # a replacement player. Pre-upgrade one-round entries expire on this move.
    move = state["log"][0] if state.get("log") else {}
    gate = move.get("seat") == seat and move.get("hq") == "gate"
    pending = {
        key: take
        for key, take in book.pop("listen", {}).items()
        if not gate and "gate" not in take and take.get("until", -1) > state["turn"]
    }
    if listen and "静默" in listen:
        pending.clear()
    elif listen:
        for key, take in listen.items():
            if gate:
                if key in table.DEFENSE.values():
                    pending[key] = dict(
                        take, gate=move["path"][-1], until=state["turn"] + 3
                    )
            else:
                pending[key] = dict(take, until=state["turn"] + 12)
    if pending:
        book["listen"] = pending
    for key, value in patch:
        if key == "记":
            events = book.get("events", [])
            if not any(line == value for _, line in events):
                book["events"] = [*events[-15:], [state["turn"], value]]
        elif key in TRAITS:
            book[key] = value
    state["_books"] = {**books, seat: book}
    g.remember(state, seat, plan)


def project(state, seat, model):
    view = g.command_view(state, seat)
    book = state.get("_books", {}).get(seat, {})
    guesses = state.get("_marks", {}).get(seat, {})
    if _owner(state, seat, book) not in (None, model):
        book = {}
        guesses = {}
        view.update(plan="", orders=[])
    view["marks"] = marks.project(view, guesses, automatic=True)
    view["notes"] = {k: v for k, v in book.items() if k not in ("owner", "listen")}
    view["ready_reactions"] = [
        key
        for key, take in book.get("listen", {}).items()
        if take.get("until", -1) > state["turn"]
    ]
    view["journal"] = state.get("_journal", [])
    view["losses"] = dict(state.get("_losses", {}).get(seat, []))
    return view


def settle(state, seat, order, report, models=None):
    """Commit public performances after adjudication. The draft is never archived."""
    event = state["log"][0]
    if isinstance(order, dict):
        listen = order.get("listen")
        # Drafts for a next-turn counter are moot if the attacking piece
        # never survived to threaten the headquarters.
        if order.get("gate_attempt") and event.get("hq") != "gate":
            listen = {"静默": {}}
        store(
            state,
            seat,
            order["model"],
            order.get("plan"),
            order.get("mind", ()),
            listen,
        )
        marks.apply_orders(state, seat, order.get("mind", ()))
        report = table.landed(event, order, report, table.previous(state, seat))
    else:
        g.remember(state, seat, order)
        if seat in state.get("_books", {}) and state["_books"][seat].get("listen"):
            state["_books"] = {
                **state["_books"],
                seat: {k: v for k, v in state["_books"][seat].items() if k != "listen"},
            }
    replies = table.interjections(state, report, models)
    if replies:
        event["replies"] = replies
    if report.get("quip") or replies:
        if state.get("_journal"):
            state["_journal"][-1] = [
                *state["_journal"][-1],
                report.get("quip", ""),
                report.get("to"),
                expressions.public(report),
                *([replies] if replies else []),
            ]
        speech = [r["quip"] for r in (report, *replies) if r.get("quip")]
        if speech:
            state["_quips"] = [*state.get("_quips", []), *speech]
    return report


def order(row):
    return {
        k: row[k]
        for k in (
            "model",
            "plan",
            "mind",
            "when",
            "probe",
            "combat",
            "listen",
            "gate_attempt",
        )
        if k in row
    }
