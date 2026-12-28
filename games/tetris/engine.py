"""Deterministic multi-player AI Tetris engine with SRS pieces and garbage lines."""

import copy
import random

from aiarena.cast import expressions

BOARD_W = 10
BOARD_H = 20

PIECE_NAMES = ("I", "O", "T", "S", "Z", "J", "L")
PIECE_IDS = {name: i + 1 for i, name in enumerate(PIECE_NAMES)}
GARBAGE_ID = 8

SEAT_IDS = ("A", "B", "C", "D")
SEAT_COLORS = {
    "A": "#38bdf8",
    "B": "#f43f5e",
    "C": "#a855f7",
    "D": "#10b981",
}

# Standard SRS piece rotations (relative (x, y) cells within bounding box).
SHAPES = {
    "I": [
        [(0, 1), (1, 1), (2, 1), (3, 1)],
        [(2, 0), (2, 1), (2, 2), (2, 3)],
    ],
    "O": [
        [(0, 0), (1, 0), (0, 1), (1, 1)],
    ],
    "T": [
        [(1, 0), (0, 1), (1, 1), (2, 1)],
        [(1, 0), (1, 1), (2, 1), (1, 2)],
        [(0, 1), (1, 1), (2, 1), (1, 2)],
        [(1, 0), (0, 1), (1, 1), (1, 2)],
    ],
    "S": [
        [(1, 0), (2, 0), (0, 1), (1, 1)],
        [(1, 0), (1, 1), (2, 1), (2, 2)],
    ],
    "Z": [
        [(0, 0), (1, 0), (1, 1), (2, 1)],
        [(2, 0), (1, 1), (2, 1), (1, 2)],
    ],
    "J": [
        [(0, 0), (0, 1), (1, 1), (2, 1)],
        [(1, 0), (2, 0), (1, 1), (1, 2)],
        [(0, 1), (1, 1), (2, 1), (2, 2)],
        [(1, 0), (1, 1), (0, 2), (1, 2)],
    ],
    "L": [
        [(2, 0), (0, 1), (1, 1), (2, 1)],
        [(1, 0), (1, 1), (1, 2), (2, 2)],
        [(0, 1), (1, 1), (2, 1), (0, 2)],
        [(0, 0), (1, 0), (1, 1), (1, 2)],
    ],
}

SCORE_TABLE = {0: 0, 1: 100, 2: 300, 3: 500, 4: 800}
GARBAGE_TABLE = {0: 0, 1: 0, 2: 1, 3: 2, 4: 4}


def generate_queue(seed, length=200):
    """Seeded 7-bag sequence shared fairly across all players."""
    rng = random.Random(seed)
    seq = []
    while len(seq) < length:
        bag = list(PIECE_NAMES)
        rng.shuffle(bag)
        seq.extend(bag)
    return seq[:length]


def empty_board():
    return [[0] * BOARD_W for _ in range(BOARD_H)]


def new_state(seed, seats=None, max_turns=120):
    seats = list(seats or SEAT_IDS)
    if len(seats) not in (2, 3, 4):
        raise ValueError("参赛人数须为 2 至 4")
    queue = generate_queue(seed, max(160, max_turns + 20))
    players = {}
    for s in seats:
        players[s] = {
            "seat": s,
            "color": SEAT_COLORS.get(s, "#38bdf8"),
            "board": empty_board(),
            "score": 0,
            "lines": 0,
            "combo": 0,
            "garbage_pending": 0,
            "garbage_sent": 0,
            "alive": True,
            "ko_turn": None,
            "last_action": None,
            "plan": "",
            "taunt": "",
        }
    return {
        "seed": seed,
        "turn": 0,
        "max_turns": max_turns,
        "seats": seats,
        "queue": queue,
        "players": players,
        "winner": None,
        "result": "",
        "events": [],
    }


def _collides(board, cells, ox, oy):
    for cx, cy in cells:
        x, y = ox + cx, oy + cy
        if x < 0 or x >= BOARD_W or y >= BOARD_H:
            return True
        if y >= 0 and board[y][x] != 0:
            return True
    return False


def _clear_lines(board):
    kept = [row for row in board if any(cell == 0 for cell in row)]
    cleared = BOARD_H - len(kept)
    if cleared:
        new_rows = [[0] * BOARD_W for _ in range(cleared)]
        return new_rows + kept, cleared
    return board, 0


def board_metrics(board):
    heights = [0] * BOARD_W
    holes = 0
    for x in range(BOARD_W):
        seen_block = False
        for y in range(BOARD_H):
            if board[y][x] != 0:
                if not seen_block:
                    heights[x] = BOARD_H - y
                    seen_block = True
            elif seen_block:
                holes += 1
    agg_h = sum(heights)
    max_h = max(heights)
    bumpiness = sum(abs(heights[i] - heights[i + 1]) for i in range(BOARD_W - 1))
    return heights, max_h, agg_h, holes, bumpiness


CLEAR_WEIGHT = 3.4


def _heuristic_score(lines, max_h, agg_h, holes, bumpiness, landing_y):
    # Dellacherie-inspired fast evaluation
    return round(
        lines * CLEAR_WEIGHT
        - agg_h * 0.51
        - holes * 0.92
        - bumpiness * 0.19
        - max(0, max_h - 14) * 1.35
        + landing_y * 0.04,
        3,
    )


def legal_placements(board, piece_type):
    """Enumerate all valid hard-drop (rot, x) placements with tactical metrics."""
    rotations = SHAPES[piece_type]
    pid = PIECE_IDS[piece_type]
    results = []
    for rot_idx, cells in enumerate(rotations):
        min_cx = min(cx for cx, _ in cells)
        max_cx = max(cx for cx, _ in cells)
        min_cy = min(cy for _, cy in cells)
        for ox in range(-min_cx, BOARD_W - max_cx):
            oy = -min_cy
            if _collides(board, cells, ox, oy):
                continue
            while not _collides(board, cells, ox, oy + 1):
                oy += 1
            sim = [row[:] for row in board]
            for cx, cy in cells:
                nx, ny = ox + cx, oy + cy
                if 0 <= ny < BOARD_H and 0 <= nx < BOARD_W:
                    sim[ny][nx] = pid
            sim, lines = _clear_lines(sim)
            _, max_h, agg_h, holes, bumpiness = board_metrics(sim)
            score = _heuristic_score(lines, max_h, agg_h, holes, bumpiness, oy)
            results.append(
                {
                    "rot": rot_idx,
                    "x": ox,
                    "landing_y": oy,
                    "lines_cleared": lines,
                    "max_height": max_h,
                    "agg_height": agg_h,
                    "holes": holes,
                    "bumpiness": bumpiness,
                    "score_heuristic": score,
                }
            )
    results.sort(key=lambda r: -r["score_heuristic"])
    return results


def _apply_placement(board, piece_type, rot_idx, ox):
    cells = SHAPES[piece_type][rot_idx % len(SHAPES[piece_type])]
    pid = PIECE_IDS[piece_type]
    min_cy = min(cy for _, cy in cells)
    oy = -min_cy
    if _collides(board, cells, ox, oy):
        return board, 0, True
    while not _collides(board, cells, ox, oy + 1):
        oy += 1
    sim = [row[:] for row in board]
    for cx, cy in cells:
        nx, ny = ox + cx, oy + cy
        if ny < 0:
            return sim, 0, True
        sim[ny][nx] = pid
    sim, lines = _clear_lines(sim)
    return sim, lines, False


def _inject_garbage(board, count, rng):
    if count <= 0:
        return board, False
    overflow = any(any(cell != 0 for cell in board[y]) for y in range(min(count, BOARD_H)))
    hole_col = rng.randrange(BOARD_W)
    garbage_rows = []
    for _ in range(count):
        row = [GARBAGE_ID] * BOARD_W
        row[hole_col] = 0
        garbage_rows.append(row)
    trimmed = board[count:] if count < BOARD_H else []
    new_board = trimmed + garbage_rows[-BOARD_H:]
    if len(new_board) < BOARD_H:
        new_board = [[0] * BOARD_W for _ in range(BOARD_H - len(new_board))] + new_board
    return new_board, overflow


def _choose_target(state, attacker):
    alive_opponents = [
        s for s in state["seats"] if s != attacker and state["players"][s]["alive"]
    ]
    if not alive_opponents:
        return None
    # Target lowest stack opponent (most pressure), tie-break round-robin
    def key(s):
        _, max_h, _, _, _ = board_metrics(state["players"][s]["board"])
        return (max_h, state["players"][s]["score"], s)

    alive_opponents.sort(key=key)
    return alive_opponents[0]


def garbage_effect(lines, combo_before, pending):
    """Return rows cancelled and attack left after a prospective clear."""
    if not lines:
        return 0, 0
    attack = GARBAGE_TABLE.get(lines, 4) + int(combo_before > 0)
    cancelled = min(attack, pending)
    return cancelled, attack - cancelled


def board_ascii(board, top_rows=12):
    """Compact ASCII view of the board for LLM prompts."""
    # Show top populated slice or bottom top_rows
    first_non_empty = BOARD_H
    for y in range(BOARD_H):
        if any(cell != 0 for cell in board[y]):
            first_non_empty = y
            break
    start = max(0, min(first_non_empty - 1, BOARD_H - top_rows))
    end = min(BOARD_H, start + top_rows)
    lines = []
    for y in range(start, end):
        row_str = "".join("." if c == 0 else ("G" if c == GARBAGE_ID else "#") for c in board[y])
        lines.append(f"{y:02d}|{row_str}|")
    return "\n".join(lines)


def step_turn(state, actions):
    """Advance all alive players by one synchronous piece drop."""
    if state.get("winner") or state.get("result"):
        return copy.deepcopy(state), []

    nxt = copy.deepcopy(state)
    turn_idx = nxt["turn"]
    piece_type = nxt["queue"][turn_idx % len(nxt["queue"])]
    events = []
    outgoing = []

    for seat in nxt["seats"]:
        p = nxt["players"][seat]
        # A player who tops out before placing cannot repeat last turn's speech.
        p["taunt"] = ""
        expressions.refresh(p, None)
        if not p["alive"]:
            continue
        act = actions.get(seat) or {}
        options = legal_placements(p["board"], piece_type)
        if not options:
            p["alive"] = False
            p["ko_turn"] = turn_idx + 1
            events.append({"type": "ko", "seat": seat, "reason": "top_out"})
            continue

        rot, ox = act.get("rot"), act.get("x")
        if not any(o["rot"] == rot and o["x"] == ox for o in options):
            raise ValueError(f"{seat} 席缺少合法落点，回合未结算")

        new_board, lines, topped = _apply_placement(p["board"], piece_type, rot, ox)
        p["board"] = new_board
        p["last_action"] = {
            "piece": piece_type,
            "rot": rot,
            "x": ox,
            "lines": lines,
        }
        p["plan"] = str(act.get("plan") or "")[:60]
        p["taunt"] = str(act.get("taunt") or "")[:40]
        if p["taunt"]:
            p.update(expressions.public(act))

        if topped:
            p["alive"] = False
            p["ko_turn"] = turn_idx + 1
            events.append({"type": "ko", "seat": seat, "reason": "top_out"})
            continue

        events.append({"type": "place", "seat": seat, "piece": piece_type, "rot": rot, "x": ox, "lines": lines})

        if lines > 0:
            cancel, garbage = garbage_effect(lines, p["combo"], p["garbage_pending"])
            p["garbage_pending"] -= cancel
            p["combo"] += 1
            p["lines"] += lines
            bonus = (p["combo"] - 1) * 50 if p["combo"] >= 2 else 0
            p["score"] += SCORE_TABLE.get(lines, 800) + bonus
            target = None
            if garbage > 0:
                target = _choose_target(nxt, seat)
                if target:
                    p["garbage_sent"] += garbage
                    outgoing.append((seat, target, garbage))
            events.append(
                {
                    "type": "clear",
                    "seat": seat,
                    "lines": lines,
                    "combo": p["combo"],
                    "garbage": garbage,
                    "target": target,
                }
            )
        else:
            p["combo"] = 0
            p["score"] += 10

    # Deliver garbage after all placements so same-turn clears can cancel
    for src, target, amount in outgoing:
        if nxt["players"][target]["alive"]:
            nxt["players"][target]["garbage_pending"] += amount

    rng = random.Random(nxt["seed"] * 1009 + turn_idx)
    for seat in nxt["seats"]:
        p = nxt["players"][seat]
        if not p["alive"] or p["garbage_pending"] <= 0:
            continue
        # If player didn't clear this turn, apply up to 4 pending garbage rows
        if (p.get("last_action") or {}).get("lines", 0) == 0:
            apply_cnt = min(4, p["garbage_pending"])
            p["garbage_pending"] -= apply_cnt
            p["board"], overflow = _inject_garbage(p["board"], apply_cnt, rng)
            events.append({"type": "garbage_in", "seat": seat, "count": apply_cnt})
            if overflow:
                p["alive"] = False
                p["ko_turn"] = turn_idx + 1
                events.append({"type": "ko", "seat": seat, "reason": "garbage"})

    nxt["turn"] = turn_idx + 1
    nxt["events"] = events

    alive = [s for s in nxt["seats"] if nxt["players"][s]["alive"]]
    if len(alive) == 1 and len(nxt["seats"]) > 1:
        w = alive[0]
        nxt["winner"] = w
        nxt["result"] = f"{w} 胜出（生存胜利）"
    elif len(alive) == 0:
        ranked = sorted(
            nxt["seats"],
            key=lambda s: (-nxt["players"][s]["score"], -nxt["players"][s]["lines"], s),
        )
        nxt["winner"] = ranked[0]
        nxt["result"] = f"{ranked[0]} 胜出（同回合结算）"
    elif nxt["turn"] >= nxt["max_turns"]:
        ranked = sorted(
            alive,
            key=lambda s: (-nxt["players"][s]["score"], -nxt["players"][s]["lines"], s),
        )
        nxt["winner"] = ranked[0]
        nxt["result"] = f"{ranked[0]} 胜出（积分胜利）"

    return nxt, events
