"""Counterfactual advice for a single seat. Never submits a move."""

from collections import Counter, deque

from games.junqi import engine as g
from games.junqi import intelligence
from games.junqi.tactics import VALUE, combat, distance, home, possible


def no_interception(pos):
    """An immovable flag is under adjacent attack and no unit can hit that attacker."""
    return bool(
        pos.intruders
        and all(i in g.ROAD[pos.flag] for i in pos.intruders)
        and not any(b in pos.intruders or b in pos.targets for _, b in pos.scores)
    )


def waiting(pos):
    """Consecutive turns spent occupying friendly camps without fighting."""
    n = 0
    for a, b in pos.recent:
        if b not in g.CAMPS or home(b) != pos.seat:
            break
        n += 1
    return n


def initiative(pos, ids):
    """Concrete next threats or backup, not just a bonus for moving forward."""
    if pos.intruders or pos.ally_intruders:
        return []
    lines = []
    for a, b in sorted(ids, key=pos.scores.get, reverse=True):
        if b in g.HQ or (a, b) in pos.loops or (a, b) in pos.opens_rail:
            continue
        rank = pos.board[a][1:]
        hits = pos.counters[a, b]
        if b in pos.enemy:
            if rank == "工兵" and "地雷" not in pos.enemy[b]:
                continue
            if "地雷" in pos.enemy[b] and rank not in ("工兵", "炸弹"):
                continue
            if not any(g.duel(rank, r) > 0 for r in pos.enemy[b]):
                continue
        elif home(b) == pos.seat or hits:
            continue
        board = pos.board.copy()
        board[a], board[b] = "", board[a]
        next_hits = [
            j + 1
            for j in g.destinations(board, b)
            if j in pos.enemy
            and (rank != "工兵" or {"地雷", "旗"}.intersection(pos.enemy[j]))
            and any(g.duel(rank, r) >= 0 for r in pos.enemy[j])
        ]
        if not next_hits and b not in pos.enemy and b not in pos.gates:
            continue
        cover = pos.backup_at(a, b, hits) if hits else ()
        if hits and not cover:
            continue
        lines.append(
            [
                ids[a, b],
                rank,
                a + 1,
                b + 1,
                next_hits,
                [i + 1 for i in hits],
                [i + 1 for i in cover],
            ]
        )
        if len(lines) == 3:
            break
    return lines


def supported_push(pos, ids):
    """When the line is blocked, compare a defended challenge with standing still.

    The support squares are reachability only. A hidden bomb or a stronger
    counter can invalidate the exchange. Don't spend a scarce scout on this.
    """
    rows = []
    for (a, b), n in ids.items():
        unit = pos.board[a][1:]
        if (
            unit not in ("排长", "连长", "营长", "团长", "旅长")
            or b in g.HQ
            or b in pos.enemy
            or home(b) == pos.seat
            or (a, b) in pos.loops
            or (a, b) in pos.opens_rail
        ):
            continue
        hits = pos.counters[a, b]
        if not hits or len(hits) > 2:
            continue
        cover = [i + 1 for i in pos.backup_at(a, b, hits) if pos.board[i][1:] != "工兵"]
        if not cover:
            continue
        shadow = pos.board.copy()
        shadow[a], shadow[b] = "", shadow[a]
        next_hits = [
            j + 1
            for j in g.destinations(shadow, b)
            if j in pos.enemy
            and "地雷" not in pos.enemy[j]
            and any(g.duel(unit, r) > 0 for r in pos.enemy[j])
        ]
        if not next_hits and b not in pos.gates:
            continue
        score = (b in pos.gates, len(cover) - len(hits), len(next_hits), -VALUE[unit])
        rows.append(
            (score, [n, unit, a + 1, b + 1, next_hits, [i + 1 for i in hits], cover])
        )
    return [r[1] for r in sorted(rows, reverse=True)[:2]]


def approach(pos, ids):
    """A short approach to the surviving opponent. Stop at the first contact."""
    found = []
    for src in pos.legal:
        unit = pos.board[src]
        rank = unit[1:]
        board = pos.board.copy()
        board[src] = ""
        queue = deque([(src,)])
        seen = {src}
        while queue:
            path = queue.popleft()
            at = path[-1]
            board[at] = unit
            onward = g.destinations(board, at)
            board[at] = ""
            for dst in onward:
                if dst in seen or dst in g.HQ:
                    continue
                steps = (*path, dst)
                first = (src, steps[1])
                if first not in ids or first in pos.opens_rail or first in pos.loops:
                    continue
                risk = pos.counters[first]
                if (
                    risk
                    and not pos.board[first[1]]
                    and (len(risk) > 1 or rank not in ("连长", "排长", "营长", "团长"))
                ):
                    continue
                if not board[dst] and dst not in pos.gates:
                    if len(steps) <= 3:
                        seen.add(dst)
                        queue.append(steps)
                    continue
                if board[dst]:
                    ranks = pos.enemy.get(dst, ())
                    if "地雷" in ranks and rank not in ("工兵", "炸弹"):
                        continue
                    if not any(g.duel(rank, r) > 0 for r in ranks) or (
                        rank == "工兵" and dst not in pos.gates and len(ranks) > 1
                    ):
                        continue
                elif rank == "工兵":
                    continue
                if dst not in pos.gates and home(dst) in pos.friends:
                    continue
                priority = (
                    int(dst in pos.gates) * 5
                    + int(home(dst) not in pos.friends and dst < 120) * 2
                    + int(bool(board[dst]))
                    - len(risk) * 2
                    - len(steps),
                    -VALUE[rank],
                )
                found.append(
                    (
                        priority,
                        [
                            ids[first],
                            rank,
                            [i + 1 for i in steps],
                            "赢才贴本部"
                            if dst in pos.gates and board[dst]
                            else "贴本部"
                            if dst in pos.gates
                            else "接战",
                            [i + 1 for i in risk],
                        ],
                    )
                )
    choices = []
    for _, line in sorted(found, reverse=True):
        if not any(
            row[2][0] == line[2][0] or row[2][-1] == line[2][-1] for row in choices
        ):
            choices.append(line)
            if len(choices) >= 2:
                break
    return choices


def development(pos, ids):
    """Find a safe staging square that creates an attack or clears a teammate's rail."""
    rows = []
    for (a, b), number in ids.items():
        if (
            pos.board[b]
            or b in g.HQ
            or pos.counters[a, b]
            or (a, b) in pos.loops
            or (a, b) in pos.opens_rail
            or b in pos.gates
        ):
            continue
        board = pos.board.copy()
        board[b], board[a] = board[a], ""
        rank = board[b][1:]
        onward = g.destinations(board, b)
        threats = [
            x + 1
            for x in onward
            if x in pos.enemy
            and x not in pos.legal[a]
            and x not in g.HQ
            and "地雷" not in pos.enemy[x]
            and rank != "工兵"
            and any(g.duel(rank, r) > 0 for r in pos.enemy[x])
        ]
        freed = []
        for src in pos.legal:
            if a == src or not g.RAIL[src] or not g.RAIL[a]:
                continue
            extra = set(g.destinations(board, src)).difference(pos.legal[src], (a,))
            if extra:
                freed.append(src + 1)
        reach = len(onward) - len(pos.legal[a])
        if not (
            threats
            or freed
            or (rank in ("师长", "军长", "司令", "旅长") and reach >= 2)
        ):
            continue
        rows.append(
            (
                bool(threats),
                bool(freed),
                reach,
                number,
                [number, rank, a + 1, b + 1, threats, freed, reach],
            )
        )
    return [row[-1] for row in sorted(rows, reverse=True)[:2]]


def flag_window(pos, src, dst):
    """A guaranteed foothold at a known flag, not a guaranteed capture."""
    if not pos.confirmed.intersection(g.ROAD[dst]):
        return False
    rank = pos.board[src][1:]
    if gate_stops(pos, src, dst) or any(
        g.duel(rank, r) <= 0 for r in pos.enemy.get(dst, ())
    ):
        return False
    return not any(
        r in g.RANKS and g.duel(r, rank) >= 0
        for i in pos.counters[src, dst]
        for r in pos.enemy[i]
    )


def gate_stops(pos, src, dst):
    """Visible counters that can stop the intruder for every feasible rank.

    No claim that the opponent will choose this move, or that intervening
    players won't break the line. An unconfirmed mine cannot be counted on.
    """
    if dst not in pos.gates:
        return ()
    rank = pos.board[src][1:]
    if pos.board[dst] and not any(g.duel(rank, r) > 0 for r in pos.enemy[dst]):
        return ()
    return tuple(
        i
        for i in pos.counters[src, dst]
        if all(r not in ("旗", "地雷") and g.duel(r, rank) >= 0 for r in pos.enemy[i])
    )


def side_probe(pos, rank, dst):
    return (
        rank not in ("工兵", "炸弹")
        and dst not in pos.gates
        and dst not in g.HQ
        and "地雷" in pos.enemy.get(dst, ())
        and pos.field["工兵"] > 0
    )


def scout_trap(pos, src, dst):
    """Can the enemy follow our scout and cut its only usable way back?"""
    if (
        pos.board[dst]
        or dst in g.HQ
        or dst in g.CAMPS
        or dst in pos.gates
        or src in g.CAMPS
        or not pos.danger.get(src)
        or not pos.board[src].endswith("工兵")
    ):
        return False
    after = pos.board.copy()
    after[dst], after[src] = after[src], ""
    return all(
        i == src or (i in g.HQ and i not in pos.targets)
        for i in g.destinations(after, dst)
    )


def alerts(pos, src, dst):
    board = pos.board
    own = board[src][1:]
    options = pos.enemy[dst] if board[dst] else ()
    reasons = []
    if scout_trap(pos, src, dst):
        reasons.append(f"工兵仅能从{src + 1}原路退出，敌占该格就被困，其余本部会锁死")
    if dst in g.HQ and dst not in pos.targets:
        reasons.append(
            "非旗本部，敌子已锁死不能进攻。吃赢也永久锁住自己"
            if options
            else "空本部无旗，进入永久锁死"
        )
    if stops := gate_stops(pos, src, dst):
        sources = "/".join(str(i + 1) for i in stops)
        reasons.append(f"贴旗后{sources}有把握拦下，不能当下手必夺")
        if not options and own == "工兵":
            survivors = pos.surviving_replies(src, dst)
            if survivors and not any(pos.backup_at(src, dst, [i]) for i in survivors):
                reasons.append(
                    "工兵空走没有拆雷。普通军衔反吃后仍在，本军无子接力，并非互换"
                )
    if options:
        if all(g.duel(own, r) < 0 for r in options):
            reasons.append("交战必败")
        if "地雷" in options and dst not in g.HQ:
            if own in ("司令", "军长", "师长", "旅长"):
                reasons.append("主力试雷")
            elif side_probe(pos, own, dst):
                reasons.append("非旗口试雷，先比较工兵通路")
            if own not in ("工兵", "炸弹") and pos.view["tracks"].get(dst, {}).get(
                "wins"
            ):
                reasons.append("再撞未动守子")
        if (
            own == "工兵"
            and pos.field["工兵"] == 1
            and not {"旗", "地雷"}.intersection(options)
        ):
            reasons.append("末名工兵试非雷")
    else:
        for event in pos.view["log"][:4]:
            if event["path"][0] == dst and event["seat"] not in pos.friends:
                if (
                    own in ("炸弹", "工兵", "司令", "军长", "师长")
                    and pos.counters[src, dst]
                    and not flag_window(pos, src, dst)
                ):
                    reasons.append(
                        f"{dst + 1}已空，原敌子第{event['turn']}步走向{event['path'][-1] + 1}。本手无交战，落点受攻"
                    )
                break
        if (
            own == "工兵"
            and pos.counters[src, dst]
            and dst not in pos.gates
            and (src, dst) not in pos.guards
        ):
            reasons.append("工兵落点受攻，可能没轮到拆雷就丢了")
        if (
            dst in g.CAMPS
            and home(dst) == pos.seat
            and waiting(pos) >= 2
            and (src, dst) not in pos.guards
            and src not in pos.danger
            and not pos.intruders
            and not pos.ally_intruders
        ):
            reasons.append("连续占自家营，检查是否在空耗先手")
        # A straight incursion or possible turning engineer could step onto an empty
        # square beside a visible friendly flag. Only test quiet moves that vacate
        # the gate or withdraw a piece that could have guarded it.
        after = board.copy()
        after[dst], after[src] = board[src], ""
        for flag in g.HQ:
            if not (board[flag].endswith("旗") and board[flag][0] in pos.friends):
                continue
            for gate in g.ROAD[flag]:
                if after[gate] or not (
                    src == gate
                    or (
                        gate in pos.legal[src]
                        and gate not in g.destinations(after, dst)
                    )
                ):
                    continue
                for foe, _, unsafe in gate_attacks(pos, after, gate):
                    if unsafe:
                        reasons.append(
                            f"撤守后{foe + 1}可突入{gate + 1}贴旗{flag + 1}，"
                            f"本军未必能反吃{'/'.join(unsafe)}"
                        )
                        break
    if (
        (src, dst) in pos.loops
        and (src, dst) not in pos.withdrawals
        and not pos.intruders
        and not flag_window(pos, src, dst)
    ):
        reasons.append("重复调动，核对是否真有防守收益")
    if (
        not options
        and len(pos.unsupported.get((src, dst), ())) >= 2
        and dst not in pos.gates
        and (src, dst) not in pos.guards
        and src not in pos.danger
    ):
        sources = "/".join(str(i + 1) for i in pos.unsupported[src, dst])
        reasons.append(
            f"空走后暴露给{sources}，若遭上级吃掉可能换不回；比较带接应的落点"
        )
    if (
        own in ("军长", "司令")
        and dst not in pos.targets
        and not flag_window(pos, src, dst)
        and (not options or any(g.duel(own, r) > 0 for r in options))
        and (bombs := pos.bomb_replies(src, dst))
    ):
        reasons.append(
            "可能炸弹反击" + "/".join(str(i + 1) for i in bombs) + "，同灭无接力"
        )
    if (
        own == "工兵"
        and options
        and not {"地雷", "旗"}.intersection(options)
        and not reasons
    ):
        reasons.append("工兵碰非雷至多同灭")
    if (
        own in ("司令", "军长", "师长")
        and options
        and dst not in pos.targets
        and (src, dst) in pos.unsupported
    ):
        reasons.append("孤军深入，可能白丢主力")
    return reasons


def gate_attacks(pos, board, gate):
    """Project the rush and the reply on the same board, including vacated rails."""
    hold = board[gate]
    reverse = board.copy()
    reverse[gate] = pos.seat + "排长"
    straight = set(g.destinations(reverse, gate)).union(g.ROAD[gate])
    reverse[gate] = pos.seat + "工兵"
    reachable = straight.union(g.destinations(reverse, gate))
    for i in sorted(reachable.intersection(pos.enemy) - g.HQ):
        if not board[i] or board[i][0] in pos.friends:
            continue
        attackers = [
            r
            for r in pos.enemy[i]
            if r not in ("旗", "地雷")
            and (i in straight or r == "工兵")
            and (not hold or r != "炸弹")
            and (not hold.startswith(pos.seat) or g.duel(r, hold[1:]) > 0)
        ]
        if not attackers:
            continue
        shadow = board.copy()
        shadow[gate], shadow[i] = shadow[i], ""
        cover = [
            (j, p[1:])
            for j, p in enumerate(shadow)
            if p.startswith(pos.seat) and gate in g.destinations(shadow, j)
        ]
        unsafe = [r for r in attackers if not any(g.duel(x, r) >= 0 for _, x in cover)]
        yield i, [j + 1 for j, _ in cover], unsafe


def gates(pos):
    """Compute reach AND strength of defenders, on both allied fronts."""
    lines = []
    for hq in sorted(g.HQ):
        if not pos.board[hq].endswith("旗") or pos.board[hq][0] not in pos.friends:
            continue
        for gate in g.ROAD[hq]:
            if gate in pos.enemy:
                lines.append([hq + 1, gate + 1, "已贴旗"])
                continue
            for i, cover, unsafe in gate_attacks(pos, pos.board, gate):
                lines.append([hq + 1, gate + 1, i + 1, cover, unsafe])
    return lines


def interceptions(pos, ids, defenses):
    """Compare immediate removal with the cost of vacating another guard."""
    targets = {
        (row[1] if len(row) == 3 else row[2]) - 1
        for row in defenses
        if len(row) == 3 or row[-1]
    }
    rows = []
    for (a, b), n in ids.items():
        if b not in targets:
            continue
        rank = pos.board[a][1:]
        outcomes = {r: g.duel(rank, r) for r in pos.enemy[b]}
        # Only the mutual-loss branch vacates both squares. Remove the
        # intruder from the projected board before looking for new attacks.
        exposed = []
        if 0 in outcomes.values():
            shadow = pos.board.copy()
            shadow[a] = shadow[b] = ""
            for gate in g.ROAD[pos.flag]:
                if shadow[gate] and shadow[gate][0] not in pos.friends:
                    continue
                threats = {
                    r
                    for _, _, unsafe in gate_attacks(pos, shadow, gate)
                    for r in unsafe
                }
                if threats:
                    exposed.append([gate + 1, sorted(threats)])
        rows.append(
            [
                n,
                rank,
                a + 1,
                b + 1,
                [r for r, v in outcomes.items() if v > 0],
                [r for r, v in outcomes.items() if v == 0],
                exposed,
            ]
        )
    return rows


def reinforce(pos, ids):
    """Compare safe staging squares against threats two enemy moves from a flag.

    Recompute the rail after the invader leaves its origin. A scout able to
    reach the entrance may still be unable to dislodge even a platoon.
    """
    plans = []
    for line in gates(pos):
        if len(line) != 5 or not line[-1]:
            continue
        flag, entry, source, _, unsafe = line
        gate, enemy = entry - 1, source - 1
        options = []
        for (a, b), n in ids.items():
            if pos.board[b] or b == gate or b in g.HQ or pos.counters[a, b]:
                continue
            rank = pos.board[a][1:]
            better = [r for r in unsafe if g.duel(rank, r) >= 0]
            if not better:
                continue
            after = pos.board.copy()
            after[a], after[b] = "", after[a]
            after[gate], after[enemy] = after[enemy], ""
            if gate not in g.destinations(after, b):
                continue
            options.append(
                (
                    len(better),
                    b in g.CAMPS,
                    -VALUE[rank],
                    n,
                    [source, flag, entry, n, rank, a + 1, b + 1, better],
                )
            )
        if options:
            plans.append(max(options)[-1])
    return plans


def clearance(pos, ids, target=None, *, shelter=False):
    """Clear a blocker to let a scout use the rail on its next turn."""
    scouts = [a for a in pos.legal if pos.board[a].endswith("工兵")]
    objectives = {
        i for i, ranks in pos.enemy.items() if "地雷" in ranks and i not in g.HQ
    }
    if target is not None:
        objectives.intersection_update({target})
    if not scouts or not objectives:
        return []
    plans = {}

    def explore(board, scout, first=None):
        unit = board[scout]
        board[scout] = ""
        seen = {scout}
        queue = deque([(scout, [scout + 1])])
        while queue:
            i, cells = queue.popleft()
            board[i] = unit
            paths = g.destinations(board, i)
            board[i] = ""
            for dst in paths:
                if dst in seen:
                    continue
                if (
                    shelter
                    and not first
                    and i == scout
                    and dst not in objectives
                    and (
                        pos.counters[scout, dst]
                        or (scout, dst) in pos.loops
                        and (scout, dst) not in pos.withdrawals
                    )
                ):
                    # Don't mark it visited: it may be reachable later via a
                    # protected staging square. This only rates the first ply.
                    continue
                seen.add(dst)
                path = [*cells, dst + 1]
                if dst in objectives:
                    cost = len(path) + int(bool(first))
                    if dst not in plans or cost < plans[dst][0]:
                        plans[dst] = (
                            cost,
                            [
                                first or ids[scout, path[1] - 1],
                                path,
                                *(["先让路"] if first else []),
                            ],
                        )
                elif not board[dst] and dst not in g.HQ and len(path) < 5:
                    queue.append((dst, path))
        board[scout] = unit

    for scout in scouts:
        explore(pos.board.copy(), scout)
    for (a, b), n in ids.items():
        if (
            pos.board[b]
            or not g.RAIL[a]
            or pos.counters[a, b]
            or b in g.HQ
            or (a, b) in pos.loops
        ):
            continue
        board = pos.board.copy()
        board[a], board[b] = "", board[a]
        for scout in scouts:
            if scout != a:
                explore(board, scout, n)
    return [
        plans[k][1]
        for k in sorted(
            plans,
            key=lambda i: (len(pos.enemy[i]) != 1, i not in pos.gates, plans[i][0], i),
        )[:4]
    ]


def race_clock(pos, ids, paths):
    """Ply deadlines with the current seating. All lines are conditional."""
    start = g.SEATS.index(pos.seat)
    order = [
        s for s in g.SEATS[start:] + g.SEATS[:start] if pos.view["players"][s]["alive"]
    ]
    turn = pos.view["turn"] + 1
    lap = len(order)
    clock = {}
    threats = []
    for row in gates(pos):
        flag, gate = row[:2]
        direct = len(row) == 3
        if not direct and not row[-1]:
            continue
        source = gate if direct else row[2]
        enemy = pos.board[source - 1][0]
        when = turn + order.index(enemy)
        threats.append([source, gate, flag, when if direct else when + lap])
    attacks = []
    for (a, b), n in ids.items():
        for f in pos.confirmed:
            if b == f:
                attacks.append([n, b + 1, f + 1, turn, "即刻夺旗"])
            elif b in g.ROAD[f]:
                ranks = pos.enemy.get(b, ())
                wins = [g.duel(pos.board[a][1:], r) > 0 for r in ranks]
                if wins and not any(wins):
                    continue
                attacks.append(
                    [
                        n,
                        b + 1,
                        f + 1,
                        turn + lap,
                        "即使贴旗也有确定拦截手段"
                        if gate_stops(pos, a, b)
                        else "必能贴旗"
                        if all(wins)
                        else "须先吃赢",
                        [i + 1 for i in pos.counters[a, b]],
                    ]
                )
    if attacks or threats:
        clock["假设无人出局且无人阻断，每轮行动顺序"] = [g.NAMES[s] for s in order]
        if threats:
            clock["可能丢旗[敌源,入口,旗,最早步]"] = threats
        if attacks:
            clock["攻明旗[编号,到,旗,最早夺旗步,首战,反击源]"] = attacks
        if paths:
            clock["工兵通路[目标,最快接触步]"] = [
                [row[1][-1], turn + lap * (len(row[1]) - 2 + int(len(row) > 2))]
                for row in paths
            ]
    return clock


def reply(view):
    """Lightweight reply for a simulated seat, never using the sampled hidden ranks."""
    board = view["board"]
    friends = g.team(view["active"])
    flags = [
        i
        for i in g.HQ
        if board[i] and board[i][0] not in friends and "旗" in possible(view, i)
    ]
    dangers = {
        i
        for h in g.HQ
        if board[h].endswith("旗") and board[h][0] in friends
        for i in g.ROAD[h]
        if board[i] and board[i][0] not in friends
    }

    def weight(move):
        a, b = move
        r = board[a][1:]
        if b in flags:
            return 1000 - VALUE[r]
        score = -min((distance(b, f) for f in flags), default=0)
        if board[b]:
            gain, clear = combat(r, possible(view, b))
            score += gain + 15 * clear
            if r == "炸弹" and view["tracks"].get(b, {}).get("wins"):
                score += 34
            if b in dangers:
                score += 100 + 50 * clear
        if any(b in g.ROAD[h] for h in flags):
            score += 26
            if any(b in g.ROAD[h] and board[h].endswith("旗") for h in flags) and (
                not board[b] or any(g.duel(r, x) > 0 for x in possible(view, b))
            ):
                score += 75
        if b in g.CAMPS:
            score += 3
        return score

    return max(
        ((a, b) for a, paths in g.moves(view).items() for b in paths), key=weight
    )


def mine_evidence(pos):
    """Mine stock belongs to the original army, including pieces already removed."""
    if "constraints" not in pos.view:
        return {}
    _, domains, _ = pos.view["constraints"]
    counts = {}
    for a, b in pos.scores:
        if "地雷" not in pos.enemy.get(b, ()) or b in g.HQ:
            continue
        side = home(b)
        if side in counts:
            continue
        candidates = [i for i, d in domains.items() if home(i) == side and "地雷" in d]
        fixed = [i for i in candidates if len(domains[i]) == 1]
        counts[side] = [
            g.ARMY["地雷"] - len(fixed),
            len(candidates) - len(fixed),
            [i + 1 for i in fixed if pos.enemy.get(i) == ("地雷",)],
        ]
    return {g.NAMES[s]: v for s, v in counts.items()}


def compare(pos, moves):
    """Sample common boards. Extend a flag race by one lap, always reapplying fog."""
    v = pos.view
    sample = list(intelligence.worlds(v))
    if not sample:
        return []
    race = bool(
        gates(pos)
        or pos.intruders
        or pos.ally_intruders
        or pos.raiders
        or any(b in pos.gates or b in pos.targets for _, b in moves.values())
    )
    results = []
    for n, (a, b) in moves.items():
        losses = survives = lost_flags = taken = 0
        for board in sample:
            sim = {
                k: v[k]
                for k in (
                    "active",
                    "players",
                    "turn",
                    "max_turns",
                    "quiet",
                    "result",
                    "seats",
                    "winner",
                )
            }
            sim.update(board=board, log=[])
            st, events = g.step(sim, {pos.seat: (a, b)})
            losses += int(events[0]["outcome"] == "失利")
            for _ in range(3):
                side = st["active"]
                if not side or side == pos.seat:
                    break
                st, _ = g.step(st, {side: reply(g.command_view(st, side))})
            survives += int(st["board"][b] == board[a])
            if race:
                for index in range(4):
                    side = st["active"]
                    if not side or (index and side == pos.seat):
                        break
                    st, _ = g.step(st, {side: reply(g.command_view(st, side))})
            for s in g.SEATS:
                if v["players"][s]["alive"] and not st["players"][s]["alive"]:
                    if s in pos.friends:
                        lost_flags += 1
                    else:
                        taken += 1
        results.append(
            [n, len(sample), losses, survives, taken, lost_flags, 2 if race else 1]
        )
    return results


def ally_rescue(pos, ids):
    """Can our side intercept before the raider acts? Use no ally hole cards."""
    partner = next(s for s in pos.friends if s != pos.seat)
    if not pos.view["players"][partner]["alive"]:
        return []
    order = g.SEATS[g.SEATS.index(pos.seat) :] + g.SEATS[: g.SEATS.index(pos.seat)]
    status = []
    for intruder in sorted(pos.ally_intruders | pos.ally_gates):
        foe = pos.board[intruder][0]
        ours = [n for (_, b), n in ids.items() if b == intruder]
        before = order.index(partner) < order.index(foe)
        defenders = []
        if before:
            for i, piece in enumerate(pos.board):
                if not piece.startswith(partner) or i in g.HQ:
                    continue
                ranks = possible(pos.view, i)
                if not any(r in g.RANKS or r == "炸弹" for r in ranks):
                    continue
                shadow = pos.board.copy()
                if "工兵" in ranks:
                    shadow[i] = partner + "工兵"
                if intruder in g.destinations(shadow, i):
                    defenders.append(i + 1)
        status.append(
            {
                "来敌": intruder + 1,
                "本手直接拦截": ours or "无合法走法，勿反复找直救，另算牵制或抢旗",
                "队友能否先动": before,
                "队友可能够到（身份及胜负未知）": defenders,
                "旗已确认": intruder in pos.ally_intruders,
            }
        )
    return status


def advice(pos, ids, paths=()):
    rank = lambda i: pos.board[i][1:]
    mobilized = Counter(rank(i) for i in pos.legal)
    defenses = gates(pos)
    info = {
        "可动兵种及数量": dict(mobilized),
        "两军旗防[旗,入口,来敌,我方能到,仍可能挡不住]": defenses,
        "队友本部受压": ally_rescue(pos, ids),
    }
    if defenses and all(len(line) == 5 and not line[-1] for line in defenses):
        info["现有接防"] = (
            "逐路单独突入都有反吃或同灭手段。保留接防线路即可比较进攻，不必为同一路重复堆子。"
        )
    elif stops := interceptions(pos, ids, defenses):
        info[
            "抢先截击[编号,子,起,敌源,可吃,同灭,同灭后仍有风险的入口及可能突入兵种]"
        ] = stops
        info["接防取舍"] = (
            "这枚来敌已贴旗或有突破口。比较谁能多挡住哪些身份。"
            "弱子若失利，还来得及再拦吗？同灭换掉守子时也要查其他入口。"
        )
    if task := pos.view.get("task"):
        info["上手执行追踪"] = task
    if (idle := waiting(pos)) >= 2:
        info["连续占自家营手数"] = idle
        info["主动权"] = (
            "先明确在防哪一枚。没有实际威胁时比较带接应出击、抢敌营、打通主力或工兵线路，避免只在自家营里挪。"
        )
    if idle >= 2 or pos.view["quiet"] >= 8:
        info["展开[编号,子,起,到,存活可攻,被反击源,接应]"] = initiative(pos, ids)
    info["本部永久锁定，不能出动"] = [
        str(i + 1) + rank(i)
        for i in sorted(g.HQ)
        if pos.board[i].startswith(pos.seat) and rank(i) not in ("旗", "地雷")
    ]
    info["已锁死的非旗敌子，无法移动或反击"] = [
        i + 1 for i in sorted(g.HQ) if i in pos.enemy and i not in pos.targets
    ]
    info["本部外工兵与炸弹"] = [
        str(i + 1) + rank(i)
        for i, p in enumerate(pos.board)
        if i not in g.HQ and p.startswith(pos.seat) and rank(i) in ("工兵", "炸弹")
    ]
    if pos.field["工兵"] == 1:
        info["最后工兵"] = (
            "打非雷非旗必消失。除非救旗或有明确兑子收益，否则保留它开路。"
        )
    elif not pos.field["工兵"]:
        info["缺兵"] = (
            "无可用工兵。考虑绕雷"
            + ("或用炸弹同灭" if pos.field["炸弹"] else "")
            + "。"
        )
    info["确定暗子"] = {
        i + 1: rs[0]
        for i, rs in pos.enemy.items()
        if len(rs) == 1 and pos.board[i].endswith("?")
    }
    info["未动雷区[格,胜场,曾击败我]"] = [
        [i + 1, tr.get("wins", 0), tr.get("defeated", [])]
        for i, rs in pos.enemy.items()
        if "地雷" in rs
        for tr in [pos.view.get("tracks", {}).get(i, {})]
        if tr or any(i in path for path in pos.legal.values())
    ]
    if mines := mine_evidence(pos):
        info["按初始身份核算[未定位雷数,可能原位数含阵亡,在场已证雷格]"] = mines
        info["试雷代价"] = (
            "不能靠撞掉小子拆雷，吃亏后原格仍封死。只贴疑旗且无接力时，"
            "先找工兵、炸弹和绕行，也比较原路撤回保存兵力。试错不等于确认是雷。"
        )
    clear = clearance(pos, ids)
    info["抢旗时间表"] = race_clock(pos, ids, clear)
    info["工兵通路[首手,工兵逐手格,需先让路时注明]"] = clear
    risks = {}
    for n, path, *prepare in clear:
        if prepare or len(path) < 3:
            continue
        hits = pos.counters[path[0] - 1, path[1] - 1]
        if hits:
            risks[n] = [i + 1 for i in hits]
    if risks:
        info["工兵首手可能被截[编号:反击源]"] = risks
        info["先避开反击再接近（后续仍需重算）"] = [
            line for line in clearance(pos, ids, shelter=True) if line not in clear
        ]
        info["通路核对"] = (
            "同一首手通往多处仍只是一条出路。若刚从这里退过，先排掉拦截子或改道。"
            "没有掩护时，比较对家接力、让路、改攻弱口，不要反复出营逃回。"
        )
    front = sorted(pos.scores, key=pos.scores.get, reverse=True)
    choices = {}
    covers = reinforce(pos, ids)
    if covers:
        info["提前防守[来敌,旗,入口,调兵编号,援军,起,到,能多拦下的军衔]"] = covers
        info["告急"] = (
            "下轮再调可能来不及。工兵能到不代表能挡。先比较增援、截杀来敌、抢旗的时序，其他人可能中途封路。"
        )
        for _, _, _, n, _, a, b, _ in covers[:2]:
            choices[n] = a - 1, b - 1
    if pos.view["quiet"] >= 8 and not (pos.intruders or pos.ally_intruders or covers):
        advance = info.get("展开[编号,子,起,到,存活可攻,被反击源,接应]", [])
        if (
            not advance
            and pos.view["quiet"] >= 12
            and not pos.raiders
            and not pos.retake
        ):
            advance = supported_push(pos, ids)
            if advance:
                info["有接应的争点[编号,子,起,到,存活可攻,敌可打回,我可再打]"] = advance
                info["取舍"] = (
                    "安全出击暂无进展。比较用次要子争点或继续调兵；接应仅代表可达，核对能否换回。"
                )
        for n, _, a, b, *_ in advance[:2]:
            choices[n] = a - 1, b - 1
    # Give a concrete breakthrough equal scrutiny to another safe camp.
    # A later contested square still needs a fresh decision before attacking.
    if not pos.intruders and not pos.ally_intruders and not covers:
        for n, path, fights, hits in paths:
            move = path[0] - 1, path[1] - 1
            if hits or path[-1] - 1 not in pos.confirmed or move in pos.loops:
                continue
            if move[1] in pos.enemy or move in pos.opens_rail:
                continue
            choices[n] = move
            info["突破口"] = {
                "首手": n,
                "后续假设其他子不动": path[2:],
                "须先打赢": fights,
                "其中可能是雷": [i for i in fights if "地雷" in pos.enemy[i - 1]],
                "核对": "比较先占跳板和守在原地的收益。后续若遇疑雷或反击重新计算，别照路线硬撞。",
            }
            break
    if not (
        pos.intruders
        or pos.ally_intruders
        or pos.raiders
        or covers
        or pos.retake
        or any(b in pos.targets for _, b in ids)
    ):
        routes = development(pos, ids)
        if routes:
            info["无直接反击的转场[编号,子,起,到,新增可攻格,让路给,可达格增量]"] = (
                routes
            )
            if (
                pos.view["quiet"] >= 4
                or idle
                or any(len(t) >= 2 for t in pos.trails.values())
            ):
                n, _, a, b, *_ = routes[0]
                choices[n] = a - 1, b - 1
    # Several units can enter the same safe camp. Spend one comparison slot
    # on that square, leaving room for alternate attacks and support. A
    # contested square or a gate can warrant comparing different ranks.
    staging = set()
    used = set()
    attacks = set()
    for a, b in front:
        if ((a, b) in pos.loops and (a, b) not in pos.withdrawals) or (
            b in g.HQ and b not in pos.targets
        ):
            continue
        routine = b not in pos.enemy and b not in pos.gates and (a, b) not in pos.guards
        if routine and (a in used or b in staging):
            continue
        if (
            a in attacks
            and b in pos.enemy
            and b not in pos.targets
            and b not in pos.intruders
            and b not in pos.ally_intruders
            and b not in pos.gates
        ):
            continue
        if b in pos.enemy and all(g.duel(rank(a), r) < 0 for r in pos.enemy[b]):
            continue
        if side_probe(pos, rank(a), b):
            continue
        if routine and rank(a) == "工兵" and pos.counters[a, b]:
            continue
        if (
            rank(a) == "工兵"
            and b in pos.enemy
            and not {"地雷", "旗"}.intersection(pos.enemy[b])
            and b not in pos.intruders
            and b not in pos.ally_intruders
        ):
            continue
        if (
            idle >= 2
            and b in g.CAMPS
            and home(b) == pos.seat
            and (a, b) not in pos.guards
            and a not in pos.danger
        ):
            continue
        choices[ids[a, b]] = a, b
        used.add(a)
        if routine:
            staging.add(b)
        if b in pos.enemy:
            attacks.add(a)
        if len(choices) >= 4:
            break
    for move, n in ids.items():
        if clear and clear[0][0] == n:
            choices[n] = move
    info["对照走法[编号,棋子,起,终,存活后反击源]"] = [
        [n, rank(a), a + 1, b + 1, [i + 1 for i in pos.counters[a, b]]]
        for n, (a, b) in choices.items()
    ]
    info["交锋[编号,可胜,同灭,落败,可接力格]"] = [
        [
            n,
            *[
                "".join(r[0] for r in pos.enemy[b] if g.duel(rank(a), r) == result)
                for result in (1, 0, -1)
            ],
            [i + 1 for i in pos.backup_at(a, b, hits)]
            if (hits := pos.surviving_replies(a, b))
            and any(g.duel(rank(a), r) > 0 for r in pos.enemy[b])
            else [],
        ]
        for n, (a, b) in choices.items()
        if b in pos.enemy and b not in g.HQ
    ]
    info[
        "有限试算[编号,样本数,当场败,一轮后此格仍有同级己子,灭敌军次,己队出局次,推演轮数]"
    ] = compare(pos, choices)
    return {k: v for k, v in info.items() if v}
