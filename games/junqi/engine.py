"""Four-player Junqi. One shared graph for adjudication, path previews and drawing."""

from collections import Counter, deque
from random import Random

from games.junqi.formations import local_layout

MAX_TURNS = 400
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


SYMBOLS = {("雷" if k == "地雷" else k[0]): k for k in ARMY}


def layout(rng):
    return local_layout(rng, SYMBOLS)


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


def create(seed, seats=SEATS, max_turns=MAX_TURNS, *, human=False, deploying=False):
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


def public_state(state):
    """Internal intelligence and orders must never enter a client frame."""
    return {
        k: v
        for k, v in state.items()
        if k
        not in (
            "_books",
            "_marks",
            "_journal",
            "_losses",
            "_tracks",
            "_plans",
            "_campaign",
            "_orders",
            "_quips",
            "_talk",
            "_talk_limits",
            "pending",
            "seed",
        )
    }


def view(state, seat):
    """Public movement history contains no private ranks, even for lost battles."""
    # Opening explanations belong to spectators, not the opposing players.
    visible = public_state(state)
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


def command_view(state, seat):
    """An observer knows its own casualties, never the rank lost by a third party."""
    observed = view(state, seat)
    # Route analysis expects actual paths. A concession has a replay frame and
    # journal entry, but no origin, destination or battle.
    observed["log"] = [e for e in observed["log"] if e.get("outcome") != "投降"]
    observed["plan"] = state.get("_plans", {}).get(seat, "")
    observed["orders"] = state.get("_orders", {}).get(seat, [])
    observed["quips"] = state.get("_quips", [])
    observed["campaign"] = state.get("_campaign", {})
    # Old saves can lack part of the move history. An apparently stationary
    # piece on their front row could have arrived there after deployment.
    observed["tracked_from_start"] = state["turn"] == sum(
        p.get("surrendered", False) for p in state["players"].values()
    ) + sum(
        stats.get(region, 0)
        for stats in observed["campaign"].values()
        for region in (*SEATS, "center")
    )
    tracks = {}
    for key, track in state.get("_tracks", {}).items():
        i = int(key)
        if observed["board"][i] and not observed["board"][i].startswith(seat):
            tracks[i] = {
                "moved": track["moved"],
                "engineer": track["engineer"],
                "wins": track["wins"],
                "defeated": track["losses"].get(seat, []),
                "origin": track.get("origin", i),
                "trail": track.get("trail", []),
            }
    observed["tracks"] = tracks
    # Count our own decisions since the current occupant arrived or held an
    # attack. Never infer downtime from a truncated (16-ply) public log.
    waiting = {
        i
        for i, p in enumerate(state["board"])
        if p.startswith(seat) and p[1:] in ("司令", "军长", "师长") and i not in HQ
    }
    inactive = {}
    turns = 0
    for row in reversed(state.get("_journal", ())):
        if not waiting:
            break
        _, side, _, dst, defender, _ = row[:6]
        if dst in waiting and seat in (side, defender):
            inactive[dst] = turns
            waiting.remove(dst)
        if side == seat:
            turns += 1
    inactive.update(dict.fromkeys(waiting, turns))
    observed["inactive"] = inactive
    return observed


def _track_survivor(before, after, event):
    """Move observations with the surviving token. Never copy a captured token's record."""
    if not event["path"]:
        after["_tracks"] = {
            k: v for k, v in before.get("_tracks", {}).items() if after["board"][int(k)]
        }
        after["_campaign"] = before.get("_campaign", {})
        return
    src, dst = event["path"][0], event["path"][-1]
    records = before.get("_tracks", {}).copy()
    attacker = records.pop(str(src), {})
    defender = records.pop(str(dst), {})
    turning = attacker.get("engineer", False)
    if not turning and len(event["path"]) > 2:
        # A legal non-engineer route across an outer arc is not evidence.
        board = before["board"].copy()
        board[src] = event["seat"] + "排长"
        turning = dst not in destinations(board, src)
    surviving = after["board"][dst]
    if surviving:
        moved = surviving[0] == event["seat"]
        previous = attacker if moved else defender
        engineer = turning if moved else previous.get("engineer", False)
        trail = previous.get("trail", [])
        if moved:
            trail = [*trail[-2:], dst]
        losses = previous.get("losses", {}).copy()
        if event["enemy"]:
            lost = before["board"][dst if moved else src]
            losses[lost[0]] = [*losses.get(lost[0], []), lost[1:]]
        records[str(dst)] = {
            "origin": previous.get("origin", src if moved else dst),
            "trail": trail,
            "moved": moved or previous.get("moved", False),
            "engineer": engineer,
            "wins": previous.get("wins", 0) + int(bool(event["enemy"])),
            "losses": losses,
        }
    if event["out"]:
        records = {k: v for k, v in records.items() if after["board"][int(k)]}
    after["_tracks"] = records
    # This ledger is public evidence only. Never inspect actual ranks here.
    campaign = before.get("_campaign", {}).copy()
    side, rival = event["seat"], event["enemy"]
    stats = campaign.get(side, {}).copy()
    wing = SEATS[dst // 30] if dst < 120 else "center"
    stats[wing] = stats.get(wing, 0) + 1
    if rival:
        stats["contacts"] = stats.get("contacts", 0) + 1
        if turning and event["outcome"] in ("失利", "同归于尽"):
            stats["engineers"] = stats.get("engineers", 0) + 1
        if defender.get("engineer") and event["outcome"] in ("攻克", "同归于尽"):
            other = campaign.get(rival, {})
            campaign[rival] = {**other, "engineers": other.get("engineers", 0) + 1}
    recent = stats.get("moves", [])
    stats["moves"] = [*recent[-7:], [event["turn"], src, dst, event["outcome"]]]
    if rival:
        stats["last_contact"] = [event["turn"], dst, rival, event["outcome"]]
    campaign[side] = stats
    for owner in event.get("reveal", ()):
        campaign[owner] = {**campaign.get(owner, {}), "reveal": event["turn"]}
    after["_campaign"] = campaign


def remember(state, seat, plan):
    if plan:
        orders = state.get("_orders", {})
        prior = orders.get(seat, [])
        if not prior or prior[-1][1] != plan:
            # Preserve the original objective and the two most recent revisions.
            trail = [*prior, [state["turn"], plan]]
            state["_orders"] = {**orders, seat: trail[:1] + trail[1:][-2:]}
        state["_plans"] = {**state.get("_plans", {}), seat: plan}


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


def hq_alarm(state, cell):
    """A public approach to either live headquarters, never a test of a hidden flag."""
    board = state["board"]
    if cell >= 120 or cell % 30 < 15 or cell in HQ or not board[cell]:
        return ""
    side = SEATS[cell // 30]
    if board[cell][0] in team(side) or not state["players"][side]["alive"]:
        return ""
    near = False
    for offset in BASE:
        base = cell // 30 * 30 + offset
        if not board[base].startswith(side):
            continue
        if state["players"][side]["revealed"] and board[base] != side + "旗":
            continue
        if any(
            e["enemy"] == side and e["path"][-1] == base and e["outcome"] == "失利"
            for e in state["log"]
        ) or any(
            row[3] == base and row[4] == side and row[5] == "失利"
            for row in state.get("_journal", ())
        ):
            continue
        if cell in ROAD[base]:
            return "gate"
        if any(
            entry not in HQ and not board[entry] and entry in ROAD[base]
            for entry in ROAD[cell] + RAIL[cell]
        ):
            near = True
    return "near" if near else ""


def hq_event(state, event):
    """Classify the landed move. Taking a garrison is not taking the flag."""
    if not event["path"]:
        return ""
    dst = event["path"][-1]
    if dst not in HQ:
        if event["outcome"] in ("行军", "攻克") and state["board"][dst].startswith(
            event["seat"]
        ):
            return hq_alarm(state, dst)
        return ""
    side = SEATS[dst // 30]
    if event["outcome"] == "夺旗":
        return "flag"
    if event["enemy"] == side and (
        not state["players"][side]["revealed"] or side in event["reveal"]
    ):
        return "miss"
    return ""


def replay_hq(state):
    """Show public danger on old saves too. No speech or model records are changed."""
    for e in state["log"][:4]:
        if "hq" not in e and (signal := hq_event(state, e)):
            e["hq"] = signal


def surrender(state, seat, *, solo):
    """Resign one army, or concede the alliance in a single-human game."""
    if (
        state.get("phase") != "play"
        or state["result"]
        or not state["active"]
        or seat not in state["players"]
        or (
            not solo
            and (seat != state["active"] or not state["players"][seat]["alive"])
        )
    ):
        raise ValueError("当前不能投降")
    st = dict(
        state,
        turn=state["turn"] + 1,
        board=state["board"].copy(),
        players={s: p.copy() for s, p in state["players"].items()},
    )
    st.pop("plans", None)
    event = {
        "turn": st["turn"],
        "seat": seat,
        "path": [],
        "enemy": "",
        "outcome": "投降",
        "out": {},
        "reveal": [],
    }
    st["players"][seat]["surrendered"] = True
    if st["players"][seat]["alive"]:
        _out(st, seat, event, "投降")
    if solo:
        for ally in team(seat):
            if st["players"][ally]["alive"]:
                _out(st, ally, event, "联军认负")
    _advance(st, seat, event)
    if st["winner"]:
        st["result"] += " · " + NAMES[seat] + "军投降"
    _track_survivor(state, st, event)
    st["_journal"] = [
        *state.get("_journal", []),
        [st["turn"], seat, None, None, "", "投降"],
    ]
    st["log"] = [event, *state["log"][:15]]
    return st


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
                own = st.get("_losses", {})
                st["_losses"] = {
                    **own,
                    lost[0]: [*own.get(lost[0], []), [st["turn"], lost[1:]]],
                }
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
    _track_survivor(state, st, event)
    # Keep one compact public record per ply. No paths through a hidden board,
    # real identities, commentary, model output or personal notes are archived here.
    st["_journal"] = [
        *state.get("_journal", []),
        [st["turn"], seat, src, dst, d[:1], event["outcome"]],
    ]
    st["log"] = [event, *state["log"][:15]]
    if signal := hq_event(st, event):
        event["hq"] = signal
    return st, [event]
