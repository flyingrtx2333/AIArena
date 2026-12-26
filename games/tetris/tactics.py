"""Rank real drops with the public preview, never the opponent's current move."""

from games.tetris.engine import (
    BOARD_H,
    CLEAR_WEIGHT,
    SHAPES,
    _apply_placement,
    board_metrics,
    garbage_effect,
    legal_placements,
)

HOLE_PENALTY = 2.5


def _wells(heights):
    # At an edge the wall forms the other side of the well.
    rim = [BOARD_H, *heights, BOARD_H]
    return [max(0, min(rim[i - 1], rim[i + 1]) - h) for i, h in enumerate(heights, 1)]


def _value(move):
    # A hole is costly even on a low board. The engine heuristic already
    # penalizes buried cells via aggregate height and stacks above row 14.
    return move["score_heuristic"] - HOLE_PENALTY * move["holes"] - 0.4 * move["max_height"]


def _attack_value(move, combo):
    # Count each attack row once, whether used for cancellation or sent.
    _, power = garbage_effect(move["lines_cleared"], combo, 0)
    return _value(move) + 3 * power


def _preview(board, queue, combo):
    """Follow a small number of strong continuations. No opponent prediction."""
    piece = queue[0]
    replies = legal_placements(board, piece)
    if not replies:
        return None, 0
    if len(queue) == 1:
        best = max(replies, key=lambda r: _attack_value(r, combo))
        return _attack_value(best, combo), best["lines_cleared"]
    replies.sort(key=lambda r: _attack_value(r, combo), reverse=True)
    paths = []
    for move in replies[:2]:
        sim, lines, _ = _apply_placement(board, piece, move["rot"], move["x"])
        future, _ = _preview(sim, queue[1:], lines > 0)
        # A search cut is not proof of a forced loss. Discourage dead ends
        # but never discard a legal choice just because of the beam width.
        score = _attack_value(move, combo)
        if future is None:
            score -= 40
        else:
            score += _future_gain(move, future)
        paths.append((score, lines))
    return max(paths)


def _future_gain(move, future):
    # Discount the change in board quality, not this turn's earned clear.
    position = _value(move) - move["lines_cleared"] * CLEAR_WEIGHT
    return 0.75 * (future - position)


def _guard_overflow(pool, piece, pending, opponent):
    """Reserve headroom for an attack that is possible on the public board."""
    if opponent is None or not any(
        not m["lines_cleared"] and m["max_height"] > BOARD_H - 4 for _, m in pool
    ):
        return pool
    best_clear = max(
        (o["lines_cleared"] for o in legal_placements(opponent["board"], piece)), default=0
    )
    _, attack = garbage_effect(best_clear, opponent["combo"], opponent["garbage_pending"])
    if not attack:
        return pool
    # In a duel all outgoing rows target us. Clearing defers insertion.
    # If no drop covers the worst case, keep playing for the original plan.
    ceiling = BOARD_H - min(4, pending + attack)
    safe = [(v, m) for v, m in pool if m["lines_cleared"] or m["max_height"] <= ceiling]
    return safe or pool


def _alternatives(pool, selected, high):
    """Prefer meaningful trade-offs to a worse copy of the first drop."""
    best = selected[0]

    def roofs_well(m):
        # One whole piece of extra holes, with no height or clear benefit.
        return (
            m["holes"] - best["holes"] >= 4
            and m["max_height"] >= best["max_height"]
            and not m["lines_cleared"]
            and m.get("setup", 0) <= best.get("setup", 0)
        )

    def offers_choice(m):
        # Equal metrics can still represent two very different placements.
        return not roofs_well(m) and (
            m["lines_cleared"] > best["lines_cleared"]
            or m.get("setup", 0) > best.get("setup", 0)
            or m.get("well", 0) >= 3
            or any(m[key] < best[key] for key in ("bumpiness", "max_height", "holes"))
            or all(m[key] == best[key] for key in ("lines_cleared", "max_height", "holes"))
        )

    kept = [best] + [m for m in selected[1:] if offers_choice(m)]
    if len(kept) == 1 and len(pool) > 1:
        # Look just beyond the shortlist before dropping the second choice.
        for score, move in pool[1:]:
            if pool[1][0] - score > HOLE_PENALTY:
                break
            if offers_choice(move):
                return [best, move]
        # In a quiet position, keep an alternative on a different column.
        # Never pad the menu with a strictly worse move in danger or when
        # it forfeits a clear or adds holes for no countervailing benefit.
        if high < 15 and not best["lines_cleared"] and selected[1]["holes"] <= best["holes"]:
            kept.append(selected[1])
    return kept


def candidates(player, piece, upcoming, *, opponent=None):
    """Keep successful attacks and preparations, with a bounded local search."""
    board = player["board"]
    options = legal_placements(board, piece)
    if not options:
        return []
    heights, high, _, holes, _ = board_metrics(board)
    wells = _wells(heights)
    pending = player["garbage_pending"]
    # Search the visible preview only. Extra work is useful for setup,
    # combos and danger. A pending garbage insertion breaks the forecast.
    depth = 1
    if not pending:
        if high >= 12 or player["combo"] or any(o["lines_cleared"] for o in options):
            depth = 3
        elif max(wells) >= 3:
            depth = 2
    preview = (upcoming or [])[:depth]
    ranked = []
    # In danger, check every escape. In normal play bound second-ply work.
    shortlist = (
        options
        if high >= 15
        else options[:8] + [o for o in options[8:] if o["lines_cleared"]]
    )
    for move in shortlist:
        lines = move["lines_cleared"]
        rot, x = move["rot"], move["x"]
        sim, _, _ = _apply_placement(board, piece, rot, x)
        # A landing in direct contact with the floor of a deep well,
        # not a roof over it. Use the pre-clear landing coordinates.
        move["well"] = max(
            (
                wells[x + dx]
                for dx, dy in SHAPES[piece][rot]
                if move["landing_y"] + dy == BOARD_H - heights[x + dx] - 1
            ),
            default=0,
        )
        score = _attack_value(move, player["combo"])
        # A clean clear is bankable now. Give it a one-hole margin over
        # speculative continuations, never a bonus for burying a new hole.
        if lines and move["holes"] <= holes:
            score += HOLE_PENALTY
        if not lines:
            incoming = min(4, pending)
            if move["max_height"] + incoming > BOARD_H:
                move["blocked"] = True
            score -= 3 * incoming
            # Covering a deep well can make the skyline look flat. Its
            # cost beyond one whole piece deserves an extra penalty.
            score -= HOLE_PENALTY * max(0, move["holes"] - holes - 4)
            score -= sum(max(0, d - 2) for d in _wells(board_metrics(sim)[0]))
        # Incoming rows are unknown until settlement. Don't promise a follow-up
        # if already queued garbage is about to move the board.
        if preview and (lines or not pending):
            future, setup = _preview(sim, preview, lines > 0)
            if future is None:
                move["blocked"] = True
            else:
                move["setup"] = setup
                score += _future_gain(move, future)
        ranked.append((score, move))
    ranked.sort(key=lambda pair: pair[0], reverse=True)
    # Prefer surviving drops. Keep a real choice even on a forced loss.
    pool = [(score, m) for score, m in ranked if not m.get("blocked")] or ranked
    pool = _guard_overflow(pool, piece, pending, opponent)
    # Only spend tokens on a third alternative if it scores within roughly
    # one hole penalty of the leader. Always include the largest safe clear.
    count = 3 if len(pool) >= 3 and pool[0][0] - pool[2][0] <= HOLE_PENALTY else 2
    selected = [m for _, m in pool[:count]]
    clear = max((m for _, m in pool), key=lambda m: m["lines_cleared"])
    if clear["lines_cleared"] and clear not in selected:
        selected[-1] = clear
    return _alternatives(pool, selected, high)
