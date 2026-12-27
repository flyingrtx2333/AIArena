"""Personal notes are model-authored. Battle evidence belongs to the referee."""

import re

from games.junqi import engine as g
from games.junqi.orders import clean

TRAITS = ("性格", "心情", "承诺", *g.NAMES.values())


def notes(raw):
    """Small patches, never an arbitrary model-supplied state object."""
    if not isinstance(raw, list):
        return []
    result = []
    for item in raw[:5]:
        parts = re.split(r"[：:=\s]+", clean(item, 58).strip("「」"), maxsplit=1)
        if len(parts) == 2 and parts[0] in (*TRAITS, "记") and parts[1]:
            result.append(tuple(parts))
    return result


def _owner(state, seat, book):
    # Legacy frames may predate notebooks but still name the last occupant.
    return book.get("owner") or state["players"].get(seat, {}).get("report", {}).get(
        "model"
    )


def store(state, seat, model, plan, patch=()):
    books = state.get("_books", {})
    book = books.get(seat, {})
    # Replacing a player does not transfer that player's private intentions.
    if _owner(state, seat, book) not in (None, model):
        book = {}
        for key in ("_plans", "_orders"):
            state[key] = {s: p for s, p in state.get(key, {}).items() if s != seat}
    book = {**book, "owner": model}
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
    if _owner(state, seat, book) not in (None, model):
        book = {}
        view.update(plan="", orders=[])
    view["notes"] = {k: v for k, v in book.items() if k != "owner"}
    view["journal"] = state.get("_journal", [])
    view["losses"] = dict(state.get("_losses", {}).get(seat, []))
    return view


def settle(state, seat, order, report):
    """Commit only after a legal move. A conditional line is private until it lands."""
    if isinstance(order, dict):
        store(state, seat, order["model"], order.get("plan"), order.get("mind", ()))
        if order.get("when") and order["when"] != state["log"][0]["outcome"]:
            report = {
                k: v
                for k, v in report.items()
                if k not in ("quip", "to", "reply_to", "expression", "intensity")
            }
    else:
        g.remember(state, seat, order)
    if report.get("quip"):
        if state.get("_journal"):
            state["_journal"][-1] = [
                *state["_journal"][-1],
                report["quip"],
                report.get("to"),
            ]
        state["_quips"] = [*state.get("_quips", []), report["quip"]]
    return report


def order(row):
    return {k: row[k] for k in ("model", "plan", "mind", "when") if k in row}
