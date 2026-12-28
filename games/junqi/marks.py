"""Seat-private guesses. Identify a survivor by its army and original square."""

import re

from games.junqi import engine as g
from games.junqi import intelligence
from games.junqi.tactics import possible


def _targets(view):
    for i, piece in enumerate(view["board"]):
        if piece.endswith("?"):
            origin = view["tracks"].get(i, {}).get("origin", i)
            yield i, piece[0] + str(origin)


def _valid(ranks):
    return (
        isinstance(ranks, list)
        and len(ranks) <= 3
        and all(isinstance(rank, str) and rank in g.ARMY for rank in ranks)
        and len(set(ranks)) == len(ranks)
    )


def edit(state, seat, body):
    """No turn required. A late click cannot label a replacement on the same cell."""
    ranks = body.get("ranks")
    if not _valid(ranks):
        raise ValueError("请选择至多三个不同的军衔")
    view = g.command_view(state, seat)
    key = body.get("piece")
    if state["result"] or key not in dict(_targets(view)).values():
        raise ValueError("这枚棋子已离场或亮明身份")
    book = state.setdefault("_marks", {}).setdefault(seat, {})
    if ranks:
        book[key] = ranks
    else:
        book.pop(key, None)


def apply_orders(state, seat, patch):
    """Apply only the final decision. Other armies cannot move during this ply."""
    changes = [value for kind, value in patch if kind == "标"]
    if not changes:
        return
    targets = dict(_targets(g.command_view(state, seat)))
    book = dict(state.get("_marks", {}).get(seat, {}))
    for line in changes:
        match = re.fullmatch(r"(\d{1,3})\s+(.+)", line)
        if not match or not (key := targets.get(int(match[1]) - 1)):
            continue
        ranks = (
            []
            if match[2] == "清除"
            else re.split(r"[/、]", match[2].replace("军旗", "旗"))
        )
        ranks = [g.SYMBOLS.get(rank, rank) for rank in ranks]
        if _valid(ranks):
            book[key] = ranks  # Empty suppresses automatic suggestions for this piece.
    state["_marks"] = {**state.get("_marks", {}), seat: book}


def _clues(view, i, track):
    if track["engineer"] or track["defeated"]:
        return list(possible(view, i))
    return []


def project(view, book, *, automatic=False):
    result = {}
    for i, key in _targets(view):
        if automatic and (ranks := view.get("ranks", {}).get(i)):
            guesses = [r for r in book.get(key, ()) if r in ranks]
            if guesses:
                result[i] = {"ranks": guesses}
            elif len(ranks) == 1 or (
                len(ranks) <= 3 and view["tracks"].get(i, {}).get("wins")
            ):
                result[i] = {"ranks": list(ranks), "inferred": True}
            continue
        if key in book:
            if book[key]:
                result[i] = {"ranks": book[key]}
        elif automatic and (track := view["tracks"].get(i)):
            # Derived from this observer's evidence, never passed off as a model quote.
            ranks = _clues(view, i, track)
            if 1 <= len(ranks) <= 3:
                result[i] = {"ranks": ranks, "inferred": True}
    return result


def player_view(state, seat):
    visible = g.view(state, seat)
    if state["result"] or state.get("phase") == "deploy":
        return visible
    view = g.command_view(state, seat)
    visible["marks"] = project(view, state.get("_marks", {}).get(seat, {}))
    visible["markHints"] = {
        i: {
            "origin": track["origin"],
            "losses": track["defeated"],
            "possible": _clues(view, i, track),
        }
        for i, track in view["tracks"].items()
        if view["board"][i].endswith("?")
    }
    return visible


def replay(state, humans=()):
    """The only projection across seats. Used for archived frames, never play."""
    result = {}
    for seat in g.SEATS:
        book = state.get("_marks", {}).get(seat, {})
        if not book and (seat in humans or not state.get("_tracks")):
            continue
        view = g.command_view(state, seat)
        if seat not in humans and state.get("_books", {}).get(seat, {}).get("audit"):
            intelligence.attach(
                view,
                state.get("_journal", ()),
                state.get("_losses", {}).get(seat, ()),
                seat,
            )
        row = project(view, book, automatic=seat not in humans)
        if row:
            result[seat] = row
    return result


def from_history(frames, humans=(), *, previous=None, remember=None):
    """Recover only evidence from a complete legacy prefix, never missing notes."""
    if len(humans) == len(g.SEATS):
        return {}
    start = previous["turn"] + 1 if previous else 0
    for expected, current in enumerate(frames, start):
        if current["turn"] != expected:
            return {}  # Partial imports lack the original ranks and routes.
        if not expected and any(piece.endswith("?") for piece in current["board"]):
            return {}
        if previous is not None:
            if not current["log"] or current["log"][0]["turn"] != expected:
                return {}
            g._track_survivor(previous, current, current["log"][0])
        if remember:
            remember(current)
        previous = current
    return replay(previous, humans) if previous else {}
