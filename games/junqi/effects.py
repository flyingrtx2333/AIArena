"""Immediate effects of played moves, reconstructed from one observer's log."""

from games.junqi import engine as g


def square(i):
    site = "营" if i in g.CAMPS else "本部" if i in g.HQ else ""
    return str(i + 1) + site


def _lines(board, at, friends):
    # Enemy ranks were unknown. Give ordinary geometric lines only, even if
    # someone has since discovered that a particular piece is an engineer.
    targets = {i for i in g.destinations(board, at) if board[i]}
    sources = {
        i
        for i, token in enumerate(board)
        if token and token[0] not in friends and at in g.destinations(board, i)
    }
    return targets, sources


def _cells(indices):
    return "、".join(str(i + 1) for i in sorted(indices)) or "无"


def recent(view, seat, limit=5):
    """Undo a few rotations. A knockout removes a whole army, so stop there
    or at a journal gap rather than guessing where those pieces were.
    """
    friends = g.team(seat)
    board = [p if not p or p[0] == seat else p[0] + "?" for p in view["board"]]
    cutoff = max((p.get("ko_turn") or 0 for p in view["players"].values()), default=0)
    rows = []
    turn = view["turn"]
    for t, side, src, dst, defender, result, *_ in reversed(view.get("journal", ())):
        if t != turn or t <= cutoff or result in ("投降", "夺旗") or src is None:
            break
        turn -= 1
        survives = result in ("行军", "攻克")
        occupant = board[dst]
        expected = side if survives else defender if result == "失利" else ""
        if board[src] or occupant[:1] != expected:
            break
        if side == seat and survives:
            after, exposed = _lines(board, dst, friends)
        lost = view.get("losses", {}).get(t, "?")
        board[src] = occupant if survives else side + (lost if side == seat else "?")
        if result != "失利":
            board[dst] = (
                defender + (lost if defender == seat else "?") if defender else ""
            )
        if side != seat:
            continue
        row = f"{t}步 {board[src][1:]}{square(src)}→{square(dst)} {result}"
        if survives:
            before, threatened = _lines(board, src, friends)
            row += f" 可攻{_cells(before)}→{_cells(after)} 受攻{_cells(threatened)}→{_cells(exposed)}"
        rows.append(row)
        if len(rows) == limit:
            break
    return rows[::-1]
