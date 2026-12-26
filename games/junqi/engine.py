"""Four-player Junqi. One shared graph for adjudication, path previews and drawing."""

from collections import Counter, deque
from random import Random

SEATS = "ABCD"  # clockwise starting in the south
NAMES = dict(zip(SEATS, "南西北东"))
TEAMS = ("AC", "BD")
RANKS = ("工兵", "排长", "连长", "营长", "团长", "旅长", "师长", "军长", "司令")
ARMY = Counter(
    dict(zip((*RANKS, "旗", "地雷", "炸弹"), (3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 3, 2)))
)
CAMP = {6, 8, 12, 16, 18}
BASE = {26, 28}
SLOTS = [i for i in range(30) if i not in CAMP]
CAMPS = {i + offset for offset in range(0, 120, 30) for i in CAMP}
HQ = {i + offset for offset in range(0, 120, 30) for i in BASE}


def team(seat):
    return TEAMS[SEATS.index(seat) % 2]


def make_map():
    # IDs 0..119 are army-relative, 120..128 are the nine central stations.
    points, rails, roads, curves = [], [], [], []
    for quarter in range(4):
        start = quarter * 30
        for i in range(30):
            r, c = divmod(i, 5)
            x, y = c - 2, r + 3
            for _ in range(quarter):
                x, y = -y, x
            points.append((x, y))
            a = start + i
            if c < 4:
                (rails if r in (0, 4) else roads).append((a, a + 1))
            if r < 5:
                (rails if c in (0, 4) and r < 4 else roads).append((a, a + 5))
            if i in CAMP:
                for d in (-6, -4, 4, 6):
                    if i + d not in CAMP or d > 0:
                        roads.append((a, a + d))
        curves.append((start, (start + 30) % 120 + 4))
    for y in (-2, 0, 2):
        for x in (-2, 0, 2):
            points.append((x, y))
    ids = {p: i for i, p in enumerate(points)}
    for fixed in (-2, 0, 2):
        for u, v in [(-3, -2), (-2, 0), (0, 2), (2, 3)]:
            rails.extend(
                ((ids[u, fixed], ids[v, fixed]), (ids[fixed, u], ids[fixed, v]))
            )
    return {
        "points": points,
        "roads": roads,
        "rails": rails,
        "curves": curves,
        "camps": sorted(CAMPS),
        "bases": sorted(HQ),
        "slots": SLOTS,
    }


MAP = make_map()
POINTS = MAP["points"]
ROAD = [[] for _ in POINTS]
RAIL = [[] for _ in POINTS]
for key, graph in (("roads", ROAD), ("rails", RAIL), ("curves", RAIL)):
    for u, v in MAP[key]:
        graph[u].append(v)
        graph[v].append(u)


def _rays(start):
    """Outer arcs link two sidings. Right-angle junctions are engineer-only."""

    def extend(a, b, path):
        x, y = POINTS[b]
        px, py = POINTS[a]
        branched = False
        for end in RAIL[b]:
            if end == start or end in path:
                continue
            ex, ey = POINTS[end]
            # A corner can continue both straight and around the outer arc.
            arriving_arc = px != x and py != y
            leaving_arc = ex != x and ey != y
            if arriving_arc or leaving_arc:
                if (end if arriving_arc else a) != b + 5:
                    continue
            elif not (ex == x == px or ey == y == py):
                continue
            branched = True
            yield from extend(b, end, path + [end])
        if not branched:
            yield path

    for first in RAIL[start]:
        yield from extend(start, first, [first])


RAYS = [list(_rays(i)) for i in range(len(POINTS))]


def destinations(board, src):
    piece = board[src]
    if not piece or src in HQ or piece[1:] in ("旗", "地雷"):
        return {}
    allies = team(piece[0])
    paths = {}

    def visit(dst, path):
        target = board[dst]
        if not target or (dst not in CAMPS and target[0] not in allies):
            paths[dst] = path
        return not target

    for dst in ROAD[src]:
        visit(dst, [src, dst])
    if piece[1:] == "工兵":
        queue = deque([[src]])
        seen = {src}
        while queue:
            path = queue.popleft()
            for dst in RAIL[path[-1]]:
                if dst not in seen:
                    seen.add(dst)
                    if visit(dst, path + [dst]):
                        queue.append(path + [dst])
    else:
        for ray in RAYS[src]:
            path = [src]
            for dst in ray:
                path = path + [dst]
                if not visit(dst, path):
                    break
    return paths


def moves(state):
    if state["result"] or not state["active"]:
        return {}
    board = state["board"]
    return {
        i: paths
        for i, p in enumerate(board)
        if p.startswith(state["active"]) and (paths := destinations(board, i))
    }


def layout(rng):
    # Keep a mobile officer in each wing, cover the flag, avoid locking a general in HQ.
    army = {}
    flag = rng.choice([26, 28])
    army[flag] = "旗"
    army[54 - flag] = rng.choice(["排长", "连长", "营长"])
    mines = rng.sample([i for i in range(20, 30) if i not in HQ], 3)
    if flag - 5 not in mines and rng.random() < 0.7:
        mines[0] = flag - 5
    for i in mines:
        army[i] = "地雷"
    wings = rng.sample(["师长", "军长", "旅长", "团长", "工兵", "司令"], 2)
    rng.shuffle(wings)
    army[0], army[4] = wings
    for i in rng.sample([i for i in SLOTS if i not in army and 5 <= i < 20], 2):
        army[i] = "炸弹"
    rest = list((ARMY - Counter(army.values())).elements())
    rng.shuffle(rest)
    return [army[i] if i in army else rest.pop() for i in SLOTS]


def validate(pieces):
    if (
        not isinstance(pieces, list)
        or len(pieces) != 25
        or not all(isinstance(p, str) for p in pieces)
        or Counter(pieces) != ARMY
    ):
        raise ValueError("请使用完整的 25 枚军棋")
    for i, rank in zip(SLOTS, pieces):
        if rank == "旗" and i not in BASE:
            raise ValueError("军旗必须放在大本营")
        if rank == "地雷" and i < 20:
            raise ValueError("地雷只能放在后两排")
        if rank == "炸弹" and i < 5:
            raise ValueError("炸弹不能放在第一排")


def create(seed, seats=SEATS, max_turns=320, *, human=False, deploying=False):
    if list(seats) != list(SEATS):
        raise ValueError("四国军棋须有南、西、北、东四席")
    rng = Random(seed)
    board = [""] * len(POINTS)
    for j, seat in enumerate(SEATS):
        pieces = ["?"] * len(SLOTS) if deploying else layout(rng)
        for i, kind in zip(SLOTS, pieces):
            board[j * 30 + i] = seat + kind
    state = {
        "board": board,
        "seats": list(SEATS),
        "active": "A" if human else SEATS[seed % 4],
        "turn": 0,
        "max_turns": max_turns,
        "quiet": 0,
        "winner": "",
        "result": "",
        "log": [],
        "players": {
            s: {
                "alive": True,
                "count": 25,
                "score": 0,
                "flags": 0,
                "revealed": False,
                "ko_turn": None,
            }
            for s in SEATS
        },
    }
    if deploying:
        state.update(seed=seed, phase="deploy", first=state["active"], active="")
    return state


def view(state, seat):
    """Public movement history contains no private ranks, even for lost battles."""
    # Opening explanations belong to spectators, not the opposing players.
    visible = state.copy()
    visible.pop("plans", None)
    return dict(
        visible,
        board=[
            p
            if not p
            or p[0] == seat
            or (p[1:] == "旗" and state["players"][p[0]]["revealed"])
            else p[0] + "?"
            for p in state["board"]
        ],
    )


def duel(attacker, defender):
    if defender == "旗":
        return 0 if attacker == "炸弹" else 1
    if "炸弹" in (attacker, defender) or attacker == defender:
        return 0
    if defender == "地雷":
        return 1 if attacker == "工兵" else -1
    return 1 if RANKS.index(attacker) > RANKS.index(defender) else -1


def _out(st, seat, event, reason):
    st["players"][seat].update(alive=False, count=0, ko_turn=st["turn"])
    for i, p in enumerate(st["board"]):
        if p.startswith(seat):
            st["board"][i] = ""
    event["out"][seat] = reason


def _advance(st, seat, event):
    for offset in range(1, 5):
        surviving = [t for t in TEAMS if any(st["players"][s]["alive"] for s in t)]
        if len(surviving) == 1:
            winners = surviving[0]
            st.update(
                active="",
                winner=",".join(winners),
                result=("南北" if winners == "AC" else "东西") + "联军胜",
            )
            return
        nxt = SEATS[(SEATS.index(seat) + offset) % 4]
        if not st["players"][nxt]["alive"]:
            continue
        st["active"] = nxt
        if moves(st):
            break
        _out(st, nxt, event, "无棋可走")
    if st["quiet"] >= 70 or st["turn"] >= st["max_turns"]:
        st.update(
            active="",
            result="和棋 · "
            + ("连续 70 步未交战" if st["quiet"] >= 70 else "达到步数上限"),
        )


def step(state, actions):
    seat = state["active"]
    move = actions.get(seat)
    if (
        not isinstance(move, (tuple, list))
        or len(move) != 2
        or not all(type(i) is int for i in move)
    ):
        raise ValueError("无效走法")
    src, dst = move
    path = moves(state).get(src, {}).get(dst)
    if not path:
        raise ValueError("不能走到该位置")
    board = state["board"].copy()
    players = {s: p.copy() for s, p in state["players"].items()}
    st = dict(
        state,
        board=board,
        players=players,
        turn=state["turn"] + 1,
        quiet=state["quiet"] + 1,
    )
    st.pop("plans", None)
    a, d = board[src], board[dst]
    event = {
        "turn": st["turn"],
        "seat": seat,
        "path": path,
        "enemy": d[:1],
        "outcome": "行军",
        "out": {},
        "reveal": [],
    }
    board[src] = ""
    if not d:
        board[dst] = a
    else:
        st["quiet"] = 0
        result = duel(a[1:], d[1:])
        event["outcome"] = {-1: "失利", 0: "同归于尽", 1: "攻克"}[result]
        board[dst] = a if result > 0 else d if result < 0 else ""
        for lost, opponent in (
            (a if result <= 0 else "", d),
            (d if result >= 0 else "", a),
        ):
            if lost:
                players[lost[0]]["count"] -= 1
                players[opponent[0]]["score"] += 1
                if lost[1:] == "司令":
                    players[lost[0]]["revealed"] = True
                    event["reveal"].append(lost[0])
        if d[1:] == "旗":
            event["outcome"] = "夺旗"
            players[seat]["flags"] += 1
            _out(st, d[0], event, "军旗被夺")
    _advance(st, seat, event)
    st["log"] = [event, *state["log"][:15]]
    return st, [event]
