"""Counterfactual advice for a single seat. Never submits a move."""

from collections import Counter, deque
from heapq import heappop, heappush
from itertools import pairwise

from games.junqi import engine as g
from games.junqi import facts, formations, intelligence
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
            if thin_attack(pos, rank, b):
                continue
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
            and not thin_attack(pos, unit, j)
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
    lone = last_army(pos)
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
                if not board[dst] and (lone or dst not in pos.gates):
                    if len(steps) <= (5 if lone else 3):
                        seen.add(dst)
                        queue.append(steps)
                    continue
                if board[dst]:
                    ranks = pos.enemy.get(dst, ())
                    if thin_attack(pos, rank, dst) or bad_opening_trade(pos, rank, dst):
                        continue
                    if "地雷" in ranks and rank not in ("工兵", "炸弹"):
                        continue
                    if not any(g.duel(rank, r) > 0 for r in ranks) or (
                        rank == "工兵" and dst not in pos.gates and len(ranks) > 1
                    ):
                        continue
                elif rank == "工兵":
                    continue
                if rank == "工兵" and dst in pos.gates:
                    # After the hypothetical clearance the engineer is
                    # vulnerable even to the weakest mobile defender.
                    trial = board.copy()
                    trial[dst] = unit
                    if any(
                        j != dst
                        and "地雷" not in rs
                        and dst in g.destinations(trial, j)
                        for j, rs in pos.enemy.items()
                    ):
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


# Both orientations are public. Never inspect the opponent's chosen layout
# or constrain their identity set: local exchanges are legal.
_FRONT = tuple(
    code[:5]
    for layout, _ in formations.OPENINGS.values()
    for code in (layout, formations.mirror(layout))
)


def opening_matchup(pos, rank, dst):
    """Counts under unmodified openings, distinct from fog-of-war deductions."""
    if not pos.view.get("tracked_from_start") or len(pos.enemy.get(dst, ())) < 2:
        return
    origin = pos.view.get("tracks", {}).get(dst, {}).get("origin", dst)
    if type(origin) is not int or home(origin) != pos.board[dst][0] or origin % 30 >= 5:
        return
    samples = [g.SYMBOLS[r[origin % 30]] for r in _FRONT]
    results = [g.duel(rank, enemy) for enemy in samples if enemy in pos.enemy[dst]]
    if len(results) >= 6:
        return results.count(1), results.count(0), results.count(-1)


def bad_opening_trade(pos, rank, dst):
    if dst in pos.gates or dst in pos.intruders or dst in pos.ally_intruders:
        return False
    sample = opening_matchup(pos, rank, dst)
    return bool(sample and not sample[0] and sample[2] > sample[1])


def next_army(pos):
    order = g.SEATS.index(pos.seat)
    return next(
        (
            s
            for s in g.SEATS[order + 1 :] + g.SEATS[:order]
            if pos.view["players"][s]["alive"]
        ),
        None,
    )


def sure_capture(pos, src, rank, nxt):
    """A definite mobile attacker can win with every remaining identity."""
    options = pos.enemy[src]
    return bool(
        nxt
        and pos.board[src][0] == nxt
        and options
        and all(r in g.RANKS and g.duel(r, rank) > 0 for r in options)
    )


def immediate_losses(pos):
    """Certain capture *if attacked*, with the next player's current lines only."""
    nxt = next_army(pos)
    if not nxt or nxt in pos.friends:
        return []
    facts = []
    for dst, attackers in pos.danger.items():
        if dst not in pos.legal:
            continue
        rank = pos.board[dst][1:]
        for src in attackers:
            if not sure_capture(pos, src, rank, nxt):
                continue
            options = pos.enemy[src]
            # The attacker vacates its old square. Re-evaluate the line to
            # the new square, including any newly unblocked friendly rail.
            shadow = pos.board.copy()
            shadow[src], shadow[dst] = "", shadow[src]
            cover = [
                i + 1
                for i, piece in enumerate(shadow)
                if piece.startswith(pos.seat)
                and dst in g.destinations(shadow, i)
                and any(g.duel(piece[1:], r) >= 0 for r in options)
            ]
            facts.append([dst + 1, rank, src + 1, cover])
    return facts


def exposed_scouts(pos):
    """A mobile enemy can always remove an engineer, even by trading."""
    nxt = next_army(pos)
    for dst, attackers in pos.danger.items():
        if dst not in pos.legal or pos.board[dst][1:] != "工兵":
            continue
        for src in attackers:
            ranks = pos.enemy[src]
            if (
                pos.board[src][0] == nxt
                and ranks
                and not {"旗", "地雷"}.intersection(ranks)
                and not sure_capture(pos, src, "工兵", nxt)
            ):
                yield [dst + 1, src + 1]


def staged_entries(pos):
    """Recover actual footholds even if the latest plan concerned another piece."""
    if last_army(pos):
        return
    seen = set()
    for turn, side, _, src, _, result, *_ in reversed(pos.view.get("journal", ())):
        if pos.view["turn"] - turn >= 12:
            break
        if side != pos.seat or src in seen:
            continue
        seen.add(src)
        if (
            result not in ("行军", "攻克")
            or src not in pos.legal
            or home(src) in (*pos.friends, "")
            or src % 30 < 15
            or src in pos.gates
        ):
            continue
        for dst in pos.legal[src]:
            if (
                dst not in pos.gates
                or home(dst) != home(src)
                or pos.board[dst]
                or (src, dst) in pos.opens_rail
                or gate_stops(pos, src, dst)
            ):
                continue
            yield turn, src, dst


def partner_loss(pos, dst):
    """True only while the defender from the ally's last failed attack is still here."""
    if dst not in pos.enemy:
        return False
    for event in pos.view.get("log", ())[:4]:
        if event["seat"] in pos.friends:
            return (
                event["seat"] != pos.seat
                and event["outcome"] == "失利"
                and event["path"][-1] == dst
                and event["enemy"] == pos.board[dst][0]
            )
        if dst in (event["path"][0], event["path"][-1]):
            return False
    return False


def thin_attack(pos, rank, dst):
    """A weak attack on a piece with wins needs a concrete tactical payoff."""
    if (
        rank not in ("排长", "连长", "营长", "团长", "旅长", "师长")
        or dst not in pos.enemy
        or dst in g.HQ
        or dst in pos.gates
        or dst in pos.intruders
        or dst in pos.ally_intruders
        or dst in pos.ally_gates
    ):
        return False
    ranks = pos.enemy[dst]
    if "地雷" in ranks or all(g.duel(rank, r) >= 0 for r in ranks):
        return False
    # Reachability by two small units does not mean either can win.
    # Public victories matter even if we never saw the lost ally's rank.
    wins = pos.view.get("tracks", {}).get(dst, {}).get("wins", 0)
    return (
        (wins and partner_loss(pos, dst) and rank != "师长")
        or wins >= 3
        or wins >= 2
        and rank in ("排长", "连长", "营长", "团长")
        or bool(wins and combat(rank, ranks)[1] < 0.55)
    )


def joint_front(pos, ids):
    """Attacks, shared targets and rail clearances on this player's board only.

    Treat an unseen partner as an ordinary mobile piece only when it must
    be mobile. Never require an ally to have a particular hidden rank.
    """
    ally = next(s for s in pos.friends if s != pos.seat)
    board = pos.board
    partners = {}
    for i, piece in enumerate(board):
        if not piece.startswith(ally) or i in g.HQ:
            continue
        ranks = possible(pos.view, i)
        if set(ranks).intersection(("地雷", "旗")):
            continue
        partners[i] = g.destinations(board, i)
    # A concrete chance to punish the piece that just took our teammate.
    revenge = set()
    for e in pos.view["log"][:4]:
        if e["seat"] == pos.seat:
            break
        at = e["path"][-1]
        if (
            e["enemy"] == ally
            and e["outcome"] == "攻克"
            and board[at].startswith(e["seat"])
        ) or (
            e["seat"] == ally
            and e["outcome"] == "失利"
            and board[at].startswith(e["enemy"])
        ):
            revenge.add(at)

    def viable(unit, target):
        if target in g.HQ or target not in pos.enemy:
            return False
        options = pos.enemy[target]
        if thin_attack(pos, unit, target) or bad_opening_trade(pos, unit, target):
            return False
        if "地雷" in options:
            return unit == "工兵" and len(options) == 1
        if unit == "工兵":
            return False
        if (
            unit == "排长"
            and target not in pos.gates
            and combat(unit, options)[1] < 0.35
        ):
            return False
        if unit == "炸弹":
            return target in revenge or bool(
                pos.view.get("tracks", {}).get(target, {}).get("wins")
            )
        return any(g.duel(unit, r) > 0 for r in options) or all(
            g.duel(unit, r) == 0 for r in options
        )

    rows = []
    for (a, b), n in ids.items():
        rank = board[a][1:]
        if b in g.HQ or (a, b) in pos.loops or (a, b) in pos.opens_rail:
            continue
        risk = pos.counters[a, b]
        # A possible trade is not the same as giving up a piece. In
        # particular, a proven mobile winner cannot be a hidden bomb.
        can_lose = bool(
            risk and (pos.surviving_replies(a, b) or pos.bomb_replies(a, b))
        )
        if b in pos.enemy:
            if not viable(rank, b):
                continue
            targets = [b]
            mode = "接力打刚赢过队友的子" if b in revenge else "现在打"
        else:
            if can_lose and (
                rank not in ("排长", "连长", "营长", "团长") or len(risk) > 2
            ):
                continue
            shadow = board.copy()
            shadow[a], shadow[b] = "", board[a]
            targets = [
                j
                for j in g.destinations(shadow, b)
                if viable(rank, j) and j not in pos.legal[a]
            ]
            opened = [
                (i, j)
                for i, reach in partners.items()
                if a in g.ROAD[i] or g.RAIL[a] and g.RAIL[i]
                for j in g.destinations(shadow, i)
                if j not in reach
                and j in pos.enemy
                and "地雷" not in pos.enemy[j]
                and (j not in g.HQ or j in pos.targets)
            ]
            if opened and not risk and not alerts(pos, a, b):
                i, j = max(opened, key=lambda x: x[1] in pos.targets)
                rows.append(
                    (
                        80 if j in pos.targets else 39,
                        [n, rank, [a + 1, b + 1], "让路后队友可打", j + 1, [i + 1], []],
                    )
                )
            if not targets:
                continue
            mode = "下手可打"
        if alerts(pos, a, b):
            continue
        cover = (
            [i for i in pos.backup_at(a, b, risk) if board[i][1:] != "工兵"]
            if risk
            else []
        )
        for j in targets:
            reaches = [
                i + 1
                for i, reach in partners.items()
                if j in reach and (b == j or j in g.destinations(shadow, i))
            ]
            if can_lose and b != j and not cover and not reaches:
                continue
            if rank in ("军长", "司令", "师长") and can_lose and not cover:
                continue
            # An ally already in that opponent's territory is evidence of
            # pressure, not evidence of a plan or of their combat strength.
            side = board[j][0]
            score = (32 if j == b else 18) + 12 * bool(reaches) + 18 * (j in revenge)
            # Prefer a credible second strike over the cheapest way to
            # touch the same enemy twice. Inventory weights are a prior.
            _, chance = combat(rank, pos.enemy[j])
            score += round(20 * chance)
            if chance < 0.35 and risk and not cover:
                score -= 16
            score += 6 * bool(pos.pressure.get(side)) + 5 * (j in pos.gates)
            score += 7 * all(g.duel(rank, r) >= 0 for r in pos.enemy[j])
            score += (
                4 * bool(cover) - 4 * len(risk) - (VALUE[rank] // 4 if can_lose else 0)
            )
            # Can one opponent evacuate both units before our next turn?
            other = [x + 1 for x in targets if x != j and board[x][0] == side]
            timing = mode
            if other and chance >= 0.45:
                timing = f"同时威胁{j + 1}和{other[0]}，核对反吃及逃路"
                score += 27
            elif b != j and pos.enemy[j] == ("工兵",):
                timing = "追工兵易被拐弯逃走"
                score -= 10
            if risk and not can_lose:
                timing += "，所列反击至多同灭"
            rows.append(
                (
                    score,
                    [
                        n,
                        rank,
                        [a + 1, b + 1],
                        timing,
                        j + 1,
                        reaches[:2],
                        [i + 1 for i in risk],
                    ],
                )
            )
    chosen = []
    for _, line in sorted(rows, reverse=True):
        if not any(r[0] == line[0] or r[4] == line[4] for r in chosen):
            chosen.append(line)
            if len(chosen) == 2:
                break
    return chosen


def continuation(pos, ids):
    """Revalidate a previously shown route, including every intermediate rail."""
    path = pos.view.get("follow_path", [])
    if len(path) < 2:
        return
    a, b, *_ = steps = [i - 1 for i in path]
    target = steps[-1]
    if (a, b) not in ids or (a, b) in pos.opens_rail or alerts(pos, a, b):
        return
    board = pos.board.copy()
    rank = board[a][1:]
    if target in pos.enemy:
        options = pos.enemy[target]
        if (
            thin_attack(pos, rank, target)
            or bad_opening_trade(pos, rank, target)
            or ("地雷" in options and rank != "工兵")
            or not any(g.duel(rank, r) > 0 for r in options)
        ):
            return
    elif target not in pos.gates:
        return
    for src, dst in pairwise(steps):
        if dst not in g.destinations(board, src) or (board[dst] and dst != target):
            return
        board[src], board[dst] = "", board[src]
    risk = pos.counters[a, b]
    if risk and not pos.board[b]:
        return
    return [
        ids[a, b],
        rank,
        path,
        "接续上手攻势",
        target + 1,
        [],
        [x + 1 for x in risk],
    ]


def challenge(pos, ids):
    """Offer a stand-off against a mobile blocker, never a blind mine probe.

    The other player can still retreat or trade. Count visible material and
    actual interceptors, not the sampled identities of their hidden pieces.
    """
    if (
        pos.view["quiet"] < 7
        or pos.intruders
        or pos.ally_intruders
        or pos.direct_raiders
        or pos.retake
        or len(pos.targets) != 1
    ):
        return
    target = next(iter(pos.confirmed), None)
    if target is None or last_army(pos):
        return
    choices = []
    for (a, b), number in ids.items():
        rank = pos.board[a][1:]
        if (
            rank not in ("司令", "军长", "师长", "旅长")
            or pos.board[b]
            or b in g.HQ
            or (a, b) in pos.loops
            or (a, b) in pos.opens_rail
            or pos.surviving_replies(a, b)
        ):
            continue
        hits = pos.counters[a, b]
        if len(hits) != 1:
            continue
        foe = hits[0]
        ranks = pos.enemy[foe]
        if (
            "地雷" in ranks
            or "旗" in ranks
            or foe in pos.legal[a]
            or any(g.duel(rank, r) < 0 for r in ranks)
            or not any(g.duel(rank, r) > 0 for r in ranks)
        ):
            continue
        board = pos.board.copy()
        board[b], board[a] = board[a], ""
        if foe not in g.destinations(board, b):
            continue
        guard = bool(set(g.ROAD[foe]).intersection(g.ROAD[target]))
        score = (
            guard,
            home(foe) == home(target),
            -distance(b, target),
            -VALUE[rank],
            -number,
        )
        timing = "牵制守子" if guard else "逼移动子应招"
        risk = (
            "有炸或同级可同灭"
            if any(g.duel(rank, r) == 0 for r in ranks)
            else "正碰我占优"
        )
        choices.append(
            (
                score,
                [
                    number,
                    rank,
                    [a + 1, b + 1],
                    f"{timing}，对方可逃；{risk}，无单损反吃",
                    foe + 1,
                    [],
                    [foe + 1],
                ],
            )
        )
    if choices:
        return max(choices)[1]


def attack_options(pos, ids):
    """One bounded set of alternatives for briefing, simulations and review."""
    if (
        pos.intruders
        or pos.ally_intercepts
        or pos.raiders
        or pos.retake
        or any(b in pos.targets for _, b in ids)
    ):
        return []
    rows = joint_front(pos, ids)
    if (line := challenge(pos, ids)) and not any(
        row[2][-1] == row[4] or row[0] == line[0] for row in rows
    ):
        rows = [line, *rows[:1]]
    if follow := continuation(pos, ids):
        other = [line for line in rows if line[0] != follow[0]]
        same = next((line for line in rows if line[0] == follow[0]), None)
        if same and same[4] == follow[4]:
            follow[5] = same[5]
        rows = [follow, *other[:1]]
    if len(rows) < 2 and pos.view["quiet"] >= 4:
        for n, rank, path, goal, hits in approach(pos, ids):
            a, b = path[0] - 1, path[1] - 1
            if (
                any(r[0] == n for r in rows)
                or alerts(pos, a, b)
                or rank == "工兵"
                and hits
                or len(path) == 2
                and b in pos.enemy
            ):
                continue
            rows.append([n, rank, path, goal, path[-1], [], hits])
            if len(rows) == 2:
                break
    return rows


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
    if not pos.confirmed.intersection(g.ROAD[dst]) or last_army(pos):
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


def entry_condition(pos, src, dst):
    """Do not describe the best-case outcome as an unconditional flag entry."""
    unit = pos.board[src][1:]
    ranks = pos.enemy.get(dst, ())
    wins = [r for r in ranks if g.duel(unit, r) > 0]
    if len(wins) == len(ranks):
        return ""
    if not wins:
        return "无法占格"
    if len(wins) <= 3:
        return "仅胜" + "/".join(wins)
    return "须先吃赢"


def cleared_by_partner(log, seat, at):
    """Return the ally who traded on a square, until it is reoccupied."""
    for event in log:
        if event["path"][-1] != at:
            continue
        if event["outcome"] == "同归于尽":
            return next(
                (
                    s
                    for s in (event["seat"], event["enemy"])
                    if s and s != seat and s in g.team(seat)
                ),
                None,
            )
        break


def trades_for_flag(pos, src, dst):
    """Trading the last scout can save either flag, even without a capture."""
    return (
        pos.board[src].endswith("工兵")
        and (dst in pos.intruders or dst in pos.ally_intruders)
        and all(g.duel("工兵", r) >= 0 for r in pos.enemy[dst])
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


def engineer_followup(pos, src, dst):
    """After a successful defusal, can either ally exploit the opening?

    Show reach after a visible interception, including an empty destination
    after a trade. Only count ally reach that doesn't require an unconfirmed rank.
    """
    if (
        not pos.board[src].endswith("工兵")
        or "地雷" not in pos.enemy.get(dst, ())
        or dst in g.HQ
        or not pos.counters[src, dst]
    ):
        return
    result = {}
    if len(pos.enemy[dst]) > 1:
        result["前提"] = "未证雷。仅遇真雷可占格，撞普通子无胜算"
    lines = []
    for counter in gate_stops(pos, src, dst):
        board = pos.board.copy()
        board[src] = board[counter] = ""
        kinds = {g.duel(r, "工兵") for r in pos.enemy[counter]}
        for win in sorted(kinds):
            board[dst] = pos.board[counter] if win else ""
            own, ally = [], []
            for i, piece in enumerate(board):
                if not piece or piece[0] not in pos.friends or i in g.HQ:
                    continue
                if piece[0] == pos.seat:
                    if dst in g.destinations(board, i):
                        own.append(i + 1)
                else:
                    ranks = possible(pos.view, i)
                    if {"旗", "地雷"}.intersection(ranks):
                        continue
                    # Don't count a rail bend unless we know this is an engineer.
                    if tuple(ranks) == ("工兵",):
                        board[i] = piece[0] + "工兵"
                    if dst in g.destinations(board, i):
                        ally.append(i + 1)
                    board[i] = piece
            lines.append([counter + 1, "敌留" if win else "同灭空格", own, ally])
    if lines:
        result["贴旗后若被拦[拦截格,结果,我可达起点,队友确定可达起点]"] = lines
        if not any(own or ally for _, _, own, ally in lines):
            result["代价"] = "即使拆成，被拦后没有确定能接上的子。比较先送接应再拆"
    return result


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


def only_exit(pos, dst):
    """The sole field unit can leave a dead end only by retracing its steps."""
    return (
        not pos.board[dst]
        and dst not in g.HQ
        and last_army(pos)
        and sum(b not in g.HQ for _, b in pos.scores) == 1
    )


def alerts(pos, src, dst):
    if only_exit(pos, dst):
        return []
    board = pos.board
    own = board[src][1:]
    options = pos.enemy[dst] if board[dst] else ()
    reasons = []
    if dst in g.HQ and last_army(pos):
        reasons.append("最后一枚活动子入本部后再无棋可走；另一敌军能走即负")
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
        elif thin_attack(pos, own, dst):
            wins = pos.view["tracks"][dst]["wins"]
            reasons.append(
                f"追撞强子：{dst + 1}这枚已赢{wins}次，仍可能是更大子。核实失利后谁能换回"
            )
        if "地雷" in options and dst not in g.HQ:
            if own in ("司令", "军长", "师长", "旅长"):
                reasons.append("主力试雷")
            elif (
                own == "工兵"
                and len(options) > 1
                and not pos.confirmed.intersection(g.ROAD[dst])
                and not pos.view["tracks"].get(dst, {}).get("wins")
                and (hits := pos.surviving_replies(src, dst))
                and not any(pos.backup_at(src, dst, [x]) for x in hits)
            ):
                reasons.append(
                    "工兵盲拆：未证实是雷，即使拆成也可能被反吃，本军没有接力"
                )
            elif (
                dst in pos.gates
                and own in ("排长", "连长", "营长", "团长")
                and len(options) > 1
                and not (pos.intruders or pos.ally_intruders)
            ):
                reasons.append("小子试雷，撞雷不清障")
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
            and not trades_for_flag(pos, src, dst)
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
        if pos.counters[src, dst] and (src, dst) not in pos.guards:
            nxt = next_army(pos)
            for foe in pos.counters[src, dst]:
                if not sure_capture(pos, foe, own, nxt):
                    continue
                cover = pos.backup_at(src, dst, [foe])
                if not any(
                    g.duel(board[i][1:], r) >= 0 for i in cover for r in pos.enemy[foe]
                ):
                    reasons.append(f"下家{foe + 1}能吃，本军无法立即换回")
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
        and not trades_for_flag(pos, src, dst)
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
        stops = [j + 1 for j, _ in cover]
        # On a partner's exposed front, a mobile hidden defender in a
        # camp can at least trade with a scout. Do not order a second
        # rescue for threats every possible identity can already stop.
        if unsafe and home(gate) in pos.friends and home(gate) != pos.seat:
            for j, piece in enumerate(shadow):
                if not piece.startswith(home(gate)) or gate not in g.destinations(
                    shadow, j
                ):
                    continue
                ranks = possible(pos.view, j)
                if not ranks or "地雷" in ranks or "旗" in ranks:
                    continue
                remaining = [r for r in unsafe if any(g.duel(x, r) < 0 for x in ranks)]
                if len(remaining) < len(unsafe):
                    stops.append(j + 1)
                    unsafe = remaining
        yield i, stops, unsafe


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


def urgent_gate(pos):
    """Do not escalate every turn just because an ally has revealed a flag.

    A speculative turning scout is listed in the briefing even if we have
    no way to cover the entrance. Escalate real rushes and useful rescues.
    """
    warnings = [r for r in gates(pos) if len(r) == 5 and r[-1]]
    if any(
        flag == pos.flag + 1 or unsafe != ["工兵"] or source - 1 in pos.scouts
        for flag, _, source, _, unsafe in warnings
    ):
        return True
    return bool(warnings and reinforce(pos, pos.scores))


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


def _relief_routes(pos, ids, foe, gate, ranks, *, camp=None):
    """Project one guard, the rush, then the recapture. No hidden identities."""
    origin = foe if camp is None else camp

    def covers(board, at):
        if gate not in g.destinations(board, origin):
            return False
        after = board.copy()
        after[origin], after[gate] = "", after[origin]
        return gate in g.destinations(after, at)

    immediate, delayed = [], []
    for (src, dst), n in ids.items():
        if pos.board[dst] or dst == gate or dst in g.HQ or (src, dst) in pos.opens_rail:
            continue
        rank = pos.board[src][1:]
        stops = [r for r in ranks if g.duel(rank, r) >= 0]
        if not stops:
            continue
        board = pos.board.copy()
        board[src], board[dst] = "", board[src]

        # A raider cannot both hit the guard and rush on the same turn.
        # Reject other known counterattacks on our first staging square.
        hits = pos.counters[src, dst]
        if set(hits) - {foe}:
            continue
        if camp is not None:
            if camp not in g.destinations(board, foe):
                continue
            board[foe], board[camp] = "", board[foe]
        path = [src + 1, dst + 1]
        if covers(board, dst):
            immediate.append([n, rank, [*path, gate + 1], stops])
        elif not hits or camp is not None:
            for via in g.destinations(board, dst):
                if board[via] or via in g.HQ or via in (src, gate):
                    continue
                board[dst], board[via] = "", board[dst]
                ready = covers(board, via)
                board[dst], board[via] = board[via], ""
                if ready:
                    delayed.append([n, rank, [*path, via + 1, gate + 1], stops])
                    break

    def priority(row):
        return (-len(row[3]), VALUE[row[1]], row[0])

    best = sorted(immediate, key=priority)[:2]
    keep = len(best[0][3]) if best else 0
    later = [r for r in sorted(delayed, key=priority) if len(r[3]) > keep]
    return best, later[:2]


def camp_rush(pos, ids):
    """An enemy entering an empty camp cannot be intercepted there."""
    gate = pos.gate
    if pos.board[gate] or pos.intruders:
        return
    for camp in sorted(pos.watch):
        if pos.board[camp]:
            continue
        for foe, ranks in pos.enemy.items():
            if (
                home(foe) != pos.seat
                or not ranks
                or {"地雷", "旗"}.intersection(ranks)
                or camp not in g.destinations(pos.board, foe)
                or gate in g.destinations(pos.board, foe)
            ):
                continue
            # After both enemy moves the camp is empty again.
            if any(
                g.duel(r, enemy) >= 0
                for r in pos.gate_replies(pos.board, foe)
                for enemy in ranks
            ):
                continue
            now, later = _relief_routes(pos, ids, foe, gate, ranks, camp=camp)
            if now or later:
                return {
                    "敌可借营攻我真旗": [foe + 1, camp + 1, gate + 1, pos.flag + 1],
                    "回防[首手编号,子,逐手格含反击,能拦身份]": (later or now)[:2],
                    "时机": "敌入营后免攻，现有守子挡不住它出营贴旗。若走此线，比较现在回防与立即抢旗。沿途可能被截。",
                }


def flag_emergency(pos, ids, defenses):
    """A reachable gate is not defended if every current response loses."""
    for row in defenses:
        if len(row) != 5 or row[0] != pos.flag + 1 or not row[-1]:
            continue
        flag, entry, source, cover, unsafe = row
        foe, gate = source - 1, entry - 1
        if (
            pos.board[gate]
            or set(unsafe) != set(pos.enemy[foe])
            or gate not in g.destinations(pos.board, foe)
        ):
            continue
        now, later = _relief_routes(pos, ids, foe, gate, unsafe)
        return {
            "本军真旗": [g.NAMES[pos.seat], flag],
            "敌下手可进，随后可夺旗": [source, entry, flag],
            "若不变阵，本军能回击但必败": [[i, pos.board[i - 1][1:]] for i in cover]
            or "无人能回击",
            "应对直冲": now,
            "仅当敌缓一手才赶得上": later,
            "读法": "各行是本手编号、子、逐手格、能吃或兑掉的来敌身份。末步是敌贴旗后的反击。其余棋静止，途中仍可能被截。先核对能否守住，别把能到当能打赢。",
        }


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


BOMB_LINES = "炸弹同灭开路[首手,逐手格,途中受攻格及敌源,炸后我可接应起点,敌可回堵起点]"


def bomb_routes(pos, ids, target=None):
    """A bomb removes the blocker but never occupies the gate. Rebuild both lines."""
    goals = {
        i
        for i in (pos.gates if target is None else {target})
        if i not in g.HQ and "地雷" in pos.enemy.get(i, ())
    }
    if not goals or not pos.field["炸弹"]:
        return {}
    plans = []
    for src in pos.legal:
        if pos.board[src][1:] != "炸弹":
            continue
        board = pos.board.copy()
        bomb, board[src] = board[src], ""
        # Compare a fast route and one that minimizes exposed stops. Use the
        # vacated origin to account for newly open rail lines along the path.
        threats = {}
        for protected in (True, False):
            seen = set()
            queue = [(0, 0, (src,))]
            while queue and not goals.issubset(seen):
                risk, steps, path = heappop(queue)
                at = path[-1]
                if at in seen:
                    continue
                seen.add(at)
                if at in goals:
                    # Both the bomb and the defender disappear before reinforcement.
                    board[at] = ""
                    follow = [
                        i + 1
                        for i, unit in enumerate(board)
                        if unit.startswith(pos.seat) and at in g.destinations(board, i)
                    ]
                    board[at] = pos.board[at]
                    hits = [[i + 1, threats[i]] for i in path[1:-1] if threats[i]]
                    row = [
                        ids[src, path[1]],
                        [i + 1 for i in path],
                        hits,
                        follow,
                        threats[at],
                    ]
                    if row not in plans:
                        plans.append(row)
                    continue
                board[at] = bomb
                moves = g.destinations(board, at)
                board[at] = ""
                for dst in moves:
                    if dst in seen or dst in g.HQ or (board[dst] and dst not in goals):
                        continue
                    if dst not in threats:
                        threats[dst] = [j + 1 for j in pos.replies(src, dst)]
                    exposed = protected and dst not in goals and bool(threats[dst])
                    heappush(queue, (risk + exposed, steps + 1, (*path, dst)))
    if not plans:
        return {}
    plans.sort(key=lambda row: (not row[3], len(row[2]), len(row[1]), row[0]))
    return {
        BOMB_LINES: plans[:4],
        "炸路假设": "其余棋不动，受攻含可能活动的暗子。炸后入口空，仍要另派一子接力。未证工兵转弯另计，每手重查。",
    }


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
                        else entry_condition(pos, a, b),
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
    lone = sole_unit(view)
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
        if lone and b in g.HQ:
            return -1000
        if b in flags:
            return 1000 - VALUE[r]
        score = 0 if lone else -min((distance(b, f) for f in flags), default=0)
        if board[b]:
            ranks = possible(view, b)
            if r not in ("炸弹", "工兵") and "地雷" in ranks:
                if lone or ranks == ("地雷",):
                    return -900
                score -= VALUE[r]
            gain, clear = combat(r, ranks, gate=any(b in g.ROAD[h] for h in flags))
            score += gain + 15 * clear
            if r == "炸弹" and view["tracks"].get(b, {}).get("wins"):
                score += 34
            if b in dangers:
                score += 100 + 50 * clear
        if not lone and any(b in g.ROAD[h] for h in flags):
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


def mine_blockade(pos):
    """Pigeonhole bound, counting enemy casualties as possible mine locations too."""
    if "constraints" not in pos.view or pos.field["工兵"]:
        return {}
    at, domains, _ = pos.view["constraints"]
    result = {}
    for flag in sorted(pos.confirmed):
        gates = g.ROAD[flag]
        if not all("地雷" in pos.enemy.get(i, ()) for i in gates):
            continue
        side = pos.board[flag][0]
        origins = {at[i] for i in gates}
        elsewhere = sum(
            1
            for i, ranks in domains.items()
            if i not in origins and home(i) == side and "地雷" in ranks
        )
        minimum = g.ARMY["地雷"] - elsewhere
        if minimum < 2:
            continue
        mobile = [
            i + 1
            for i, ranks in pos.enemy.items()
            if pos.board[i][0] == side and i not in g.HQ and "地雷" not in ranks
        ]
        result[flag + 1] = {
            "旗口": sorted(i + 1 for i in gates),
            "至少雷数": minimum,
            "本部外已排除雷的敌子": mobile,
            "取舍": (
                "最后一炸若拿去兑子，就失去主动清雷能力。比较炸后接力与兑子收益。"
                if pos.field["炸弹"] == 1
                else "比较封堵活动子、断退路与赌旗口。敌军无合法棋可走也出局。"
            ),
        }
    return result


def mine_evidence(pos):
    sides = {
        home(b)
        for _, b in pos.scores
        if b not in g.HQ and "地雷" in pos.enemy.get(b, ())
    }
    return facts.mine_evidence(pos, sides)


def compare(pos, moves, *, deep=False):
    """Sample common boards. Extend a flag race by one lap, always reapplying fog."""
    v = pos.view
    sample = list(intelligence.worlds(v, count=24 if deep else 8))
    if not sample:
        return []
    race = bool(
        deep
        or gates(pos)
        or pos.intruders
        or pos.ally_intruders
        or pos.raiders
        or any(b in pos.gates or b in pos.targets for _, b in moves.values())
    )
    # Restore the public movement ledger, never the actual casualties of
    # another player. The engine copies records on write in each branch.
    tracks = {
        str(i): {
            **{
                k: t[k]
                for k in ("moved", "origin", "wins", "engineer", "trail")
                if k in t
            },
            "losses": {pos.seat: t.get("defeated", [])},
        }
        for i, t in v.get("tracks", {}).items()
    }

    def simulate(st, side):
        observed = g.command_view(st, side)
        if side == pos.seat:
            # A proven mine is immobile. Do not forget the proof on our
            # second turn or give it to a simulated opponent or ally.
            observed["ranks"] = {
                i: rs
                for i, rs in pos.enemy.items()
                if rs == ("地雷",)
                and observed["board"][i] == pos.board[i]
                and not observed["tracks"].get(i, {}).get("moved")
            }
        return g.step(st, {side: reply(observed)})[0]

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
            sim.update(
                board=board, log=[], _tracks=tracks, _campaign=v.get("campaign", {})
            )
            st, events = g.step(sim, {pos.seat: (a, b)})
            losses += int(events[0]["outcome"] == "失利")
            for _ in range(3):
                side = st["active"]
                if not side or side == pos.seat:
                    break
                st = simulate(st, side)
            survives += int(st["board"][b] == board[a])
            if race:
                for index in range(4):
                    side = st["active"]
                    if not side or (index and side == pos.seat):
                        break
                    st = simulate(st, side)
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
        reachable = {(a, b): n for (a, b), n in ids.items() if b == intruder}
        ours = [n for move, n in reachable.items() if move in pos.ally_intercepts]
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
                "本手直接拦截": ours
                or (
                    "能到的子必败，无法拦截，换线争先"
                    if reachable
                    else "无合法走法，勿反复找直救，另算牵制或抢旗"
                ),
                "队友能否先动": before,
                "队友可能够到（身份及胜负未知）": defenders,
                "旗已确认": intruder in pos.ally_intruders,
            }
        )
    return status


def sole_unit(view, count=None):
    """One field piece cannot enter HQ and then fight a second opponent."""
    seat = view["active"]
    live = [s for s, p in view["players"].items() if p["alive"]]
    if len(live) != 3 or sum(s in g.team(seat) for s in live) != 1:
        return False
    if count is None:
        count = sum(
            i not in g.HQ and p.startswith(seat) and p[1:] != "地雷"
            for i, p in enumerate(view["board"])
        )
    return count == 1


def last_army(pos):
    return sole_unit(pos.view, sum(pos.field.values()))


def sealed_target(pos):
    """Only public eliminations and proven mine squares can establish this ending."""
    if (
        pos.field["工兵"]
        or pos.field["炸弹"]
        or len(pos.targets) != 1
        or not all(pos.enemy.get(i) == ("地雷",) for i in g.ROAD[pos.targets[0]])
        or sum(p["alive"] for p in pos.view["players"].values()) != 3
    ):
        return None
    survivors = [
        i for i, ranks in pos.enemy.items() if i not in g.HQ and ranks != ("地雷",)
    ]
    if len(survivors) == 1 and "地雷" not in pos.enemy[survivors[0]]:
        return survivors[0]
    return None


def pursuit(pos, ids, target):
    """Reach a firing square or a camp near the last opponent. No speculative captures."""
    plans = []
    for src in pos.legal:
        board = pos.board.copy()
        unit, board[src] = board[src], ""
        can_win = any(g.duel(unit[1:], r) >= 0 for r in pos.enemy[target])
        queue = deque([(src,)])
        seen = {src}
        while queue:
            path = queue.popleft()
            at = path[-1]
            board[at] = unit
            dests = g.destinations(board, at)
            board[at] = ""
            if (can_win and target in dests) or (
                at in g.CAMPS and target in g.ROAD[at]
            ):
                if len(path) > 1:
                    plans.append(
                        (
                            not can_win,
                            len(path),
                            [
                                ids[path[:2]],
                                unit[1:],
                                [i + 1 for i in path],
                                "能接战" if can_win and target in dests else "占营卡位",
                            ],
                        )
                    )
                break
            if len(path) >= 6:
                continue
            for b in dests:
                if b in seen or b in g.HQ or board[b]:
                    continue
                if at == src and (
                    (src, b) not in ids or (src, b) in pos.loops or pos.counters[src, b]
                ):
                    continue
                queue.append((*path, b))
                seen.add(b)
    return [x[-1] for x in sorted(plans)[:2]]


def containment(pos, ids):
    """When the flag is sealed, identify moves restricting the last mobile unit.

    Count possible escapes on a static board. Camp immunity, railway turns
    and enemy captures are adjudicated by the normal movement generator.
    """
    at = sealed_target(pos)
    if at is None:
        return {}
    ranks = pos.enemy[at]
    ally = next(s for s in pos.friends if s != pos.seat)
    board = pos.board.copy()
    if "工兵" in ranks:
        board[at] = board[at][0] + "工兵"
    old = g.destinations(board, at)
    lines = []
    for (a, b), n in ids.items():
        if b in g.HQ or (a, b) in pos.opens_rail or (a, b) in pos.loops:
            continue
        rank = board[a][1:]
        if not any(g.duel(rank, r) >= 0 for r in ranks):
            continue
        if b == at:
            lines.append((3, 0, VALUE[rank], [n, rank, a + 1, b + 1, "直接拦截"]))
            continue
        if board[b]:
            continue
        after = board.copy()
        after[a], after[b] = "", board[a]
        exits = g.destinations(after, at)
        # A camp protects the occupant. Only count actual attacks after
        # each hypothetical escape; vacating the original square matters.
        focus = at in g.destinations(after, b)
        allies = [
            i
            for i, p in enumerate(after)
            if p.startswith(ally)
            and "地雷" not in possible(pos.view, i)
            and i not in g.HQ
        ]
        cover = 0
        for dst in exits:
            trial = after.copy()
            trial[at], trial[dst] = "", after[at]
            if (dst != b and dst in g.destinations(trial, b)) or any(
                dst != j and dst in g.destinations(trial, j) for j in allies
            ):
                cover += 1
        if focus or len(exits) < len(old) or cover:
            lines.append(
                (
                    int(focus),
                    cover - len(exits),
                    VALUE[rank],
                    [
                        n,
                        rank,
                        a + 1,
                        b + 1,
                        "可追击" if focus else "限制去路",
                        len(exits),
                        cover,
                    ],
                )
            )
    return {
        "仅余活动敌子": at + 1,
        "静态追击[编号,子,逐手格,目的]": pursuit(pos, ids, at),
        "交手必败的己方兵种": [
            r for r in pos.field if all(g.duel(r, o) < 0 for o in ranks)
        ],
        "围堵[编号,子,起,到,作用,敌可能去处数,其中我或队友能再碰的数量]": [
            r[-1] for r in sorted(lines, reverse=True)[:3]
        ],
        "胜法": "敌旗三面已证雷，本军无法拆。只剩这一颗能动，吃掉、同灭或令其无路可走即可。先比直接攻击、封行营和两面夹击。可碰不保证能赢，不要只追旧格。",
    }


def advice(pos, ids, paths=()):
    rank = lambda i: pos.board[i][1:]
    mobilized = Counter(rank(i) for i in pos.legal)
    defenses = gates(pos)
    info = {
        "可动兵种及数量": dict(mobilized),
        "两军旗防[旗,入口,来敌,我方能到,仍可能挡不住]": defenses,
        "队友本部受压": ally_rescue(pos, ids),
    }
    if any(r[0] != pos.flag + 1 for r in defenses):
        info["队友旗防口径"] = (
            "含队友任何可能身份都能拦截的守子，仍要留意他是否被调开。仅工兵可能突入时别当成已经杀到。"
        )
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
    if blocked := mine_blockade(pos):
        info["按库存核算的旗口下界，未定位到单格"] = blocked
    if mines := mine_evidence(pos):
        info["按初始身份核算[未定位雷数,可能原位数含阵亡,在场已证雷格]"] = mines
        info["试雷代价"] = (
            "不能靠撞掉小子拆雷，吃亏后原格仍封死。只贴疑旗且无接力时，"
            "先找工兵、炸弹和绕行，也比较原路撤回保存兵力。试错不等于确认是雷。"
        )
    clear = clearance(pos, ids)
    if not clear:
        info.update(bomb_routes(pos, ids))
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
    if emergency := flag_emergency(pos, ids, defenses):
        info["本军旗口失守风险"] = emergency
        for key in ("应对直冲", "仅当敌缓一手才赶得上"):
            for n, _, path, _ in emergency[key][:1]:
                choices[n] = path[0] - 1, path[1] - 1
    elif rush := camp_rush(pos, ids):
        info["借营突袭"] = rush
        n, _, path, _ = rush["回防[首手编号,子,逐手格含反击,能拦身份]"][0]
        choices[n] = path[0] - 1, path[1] - 1
    covers = reinforce(pos, ids)
    if covers:
        info["提前防守[来敌,旗,入口,调兵编号,援军,起,到,能多拦下的军衔]"] = covers
        info["告急"] = (
            "下轮再调可能来不及。工兵能到不代表能挡。先比较增援、截杀来敌、抢旗的时序，其他人可能中途封路。"
        )
        for _, _, _, n, _, a, b, _ in covers[:2]:
            choices[n] = a - 1, b - 1
    offense = [] if covers else attack_options(pos, ids)
    if offense:
        info["主动进攻"] = offense
        for n, _, path, *_ in offense:
            choices[n] = path[0] - 1, path[1] - 1
    if (
        not offense
        and pos.view["quiet"] >= 8
        and not (pos.intruders or pos.ally_intruders or covers)
    ):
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
        routes = [] if offense else development(pos, ids)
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
    if lines := info.get(BOMB_LINES):
        n, path, hits, relay, _ = lines[0]
        if relay and not hits:
            choices[n] = path[0] - 1, path[1] - 1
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
