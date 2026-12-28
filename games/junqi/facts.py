"""Conditional lines on the acting player's board. No policy, samples or hidden state."""

from games.junqi import engine as g
from games.junqi.tactics import home, possible

SYMBOL = {rank: letter for letter, rank in g.SYMBOLS.items()}


def symbols(ranks):
    return "".join(SYMBOL[r] for r in ranks)


def mine_evidence(pos, sides):
    """The mine inventory includes original squares whose pieces have since died."""
    if "constraints" not in pos.view:
        return {}
    _, domains, _ = pos.view["constraints"]
    result = {}
    for side in sorted(sides):
        candidates = [i for i, d in domains.items() if home(i) == side and "地雷" in d]
        fixed = [i for i in candidates if len(domains[i]) == 1]
        result[g.NAMES[side]] = [
            g.ARMY["地雷"] - len(fixed),
            len(candidates) - len(fixed),
            [i + 1 for i in fixed if pos.enemy.get(i) == ("地雷",)],
        ]
    return result


def branches(pos, a, b):
    """Identities with identical immediate consequences share a board."""
    rank = pos.board[a][1:]
    groups = {}
    for r in pos.enemy.get(b, ()):
        outcome = (
            "夺旗" if r == "旗" else {-1: "负", 0: "同灭", 1: "胜"}[g.duel(rank, r)]
        )
        groups.setdefault(outcome, []).append(r)
    return groups or {"行军": []}


def project(pos, a, b, outcome):
    board = pos.board.copy()
    piece, board[a] = board[a], ""
    if outcome == "夺旗":
        owner = board[b][0]
        board = ["" if p.startswith(owner) else p for p in board]
        if piece[1:] != "炸弹":
            board[b] = piece
    elif outcome == "同灭":
        board[b] = ""
    elif outcome != "负":
        board[b] = piece
    return board


def sources(pos, board, dst, *, ally=False):
    """Reverse open rail segments, including an engineer's bends and camp exits."""
    if board[dst] and dst in g.CAMPS:
        return
    reverse = board.copy()
    # Reverse from a synthetic opponent. A rail endpoint can be an occupied
    # camp's neighbouring road, and HQ cannot itself move in reverse.
    owner = next(s for s in g.SEATS if s not in pos.friends) if ally else pos.seat
    reverse[dst] = owner + "排长"
    direct = set(g.ROAD[dst]) | g.destinations(reverse, dst).keys()
    reverse[dst] = owner + "工兵"
    for i in sorted(direct | g.destinations(reverse, dst).keys()):
        p = board[i]
        if (
            not p
            or i in g.HQ
            or (p[0] in pos.friends) != ally
            or p.startswith(pos.seat)
        ):
            continue
        ranks = possible(pos.view, i) if ally else pos.enemy[i]
        mobile = tuple(
            r for r in ranks if r not in ("旗", "地雷") and (i in direct or r == "工兵")
        )
        if mobile:
            yield i, mobile


def counters(pos, board, dst):
    rank = board[dst][1:]
    for src, ranks in sources(pos, board, dst):
        wins = [r for r in ranks if g.duel(r, rank) > 0]
        trades = [r for r in ranks if g.duel(r, rank) == 0]
        if wins or trades:
            yield src, wins, trades


def actions(pos, menu):
    """All legal IDs, in coordinate order, with the same rules for every move."""
    groups = {}
    for n, (a, b, _) in enumerate(menu.values(), 1):
        labels = []
        for outcome, ranks in branches(pos, a, b).items():
            if ranks:
                labels.append(outcome + symbols(ranks))
            if outcome not in ("行军", "胜"):
                continue
            board = project(pos, a, b, outcome)
            hits = [str(i + 1) for i, _, _ in counters(pos, board, b)]
            if hits:
                labels.append("反" + "/".join(hits))
            targets = [
                str(i + 1) for i in sorted(g.destinations(board, b)) if i in pos.enemy
            ]
            if targets:
                labels.append("攻" + "/".join(targets))
        groups.setdefault(pos.board[a][1:] + str(a + 1), []).append((n, b + 1, labels))
    return groups


def cover(pos, board, gate, ranks):
    """Only this player's pieces have known ranks. Vacate the raider's source first."""
    return [
        [i + 1, p[1:], symbols(r for r in ranks if g.duel(p[1:], r) >= 0) or "无"]
        for i, p in enumerate(board)
        if p.startswith(pos.seat) and gate in g.destinations(board, i)
    ]


def approaches(pos, board, *, camps=False, limits=None):
    """An attacker has to survive the gate battle to threaten the flag."""
    limits = limits or {}
    for flag in sorted(g.HQ, key=lambda f: (f != pos.flag, f)):
        p = board[flag]
        if (
            not p
            or p[0] != home(flag)
            or p[0] not in pos.friends
            or "旗" not in possible(pos.view, flag)
        ):
            continue
        for gate in sorted(g.ROAD[flag]):
            guard = board[gate]
            if guard and guard[0] not in pos.friends:
                ranks = [
                    r
                    for r in limits.get(gate, pos.enemy[gate])
                    if r not in ("旗", "地雷")
                ]
                if ranks:
                    yield (gate, flag), ranks
                continue
            # Do not use an ally's real identity to resolve a potential breach.
            defenders = (
                ()
                if not guard
                else (guard[1:],)
                if guard.startswith(pos.seat)
                else possible(pos.view, gate)
            )
            for src, ranks in sources(pos, board, gate):
                survivors = [
                    r
                    for r in ranks
                    if r in limits.get(src, ranks)
                    and (not guard or any(g.duel(r, other) > 0 for other in defenders))
                ]
                if survivors:
                    yield (src, gate, flag), survivors
            if camps and not guard and flag == pos.flag:
                for camp in sorted(g.CAMPS.intersection(g.ROAD[gate])):
                    if not board[camp]:
                        for src, ranks in sources(pos, board, camp):
                            if gate not in g.destinations(board, src):
                                yield (src, camp, gate, flag), ranks


def critical(pos):
    targets = set(pos.targets)
    for flag in pos.targets:
        targets.update(g.ROAD[flag])
    return any(targets.intersection(paths) for paths in pos.legal.values()) or any(
        approaches(pos, pos.board, camps=True)
    )


def after_entry(board, src, gate):
    result = board.copy()
    result[src], result[gate] = "", board[src]
    return result


def interception(board, origin, gate, at, stops):
    """Check both moves again after the defender's placement changes the rails."""
    if gate not in g.destinations(after_entry(board, origin, gate), at):
        return ""
    mobile = []
    for scout in (False, True):
        options = [r for r in stops if (r == "工兵") == scout]
        if options:
            shadow = board.copy()
            shadow[origin] = shadow[origin][0] + options[0]
            if gate in g.destinations(shadow, origin):
                mobile.extend(options)
    return symbols(mobile)


def relief(pos, ids, path, ranks):
    """All quiet placements of one defender, with one or two turns to get there.

    The opponent follows this particular line, all other pieces stand still.
    The move through camp takes one enemy turn. A direct rush affords no such tempo.
    """
    gate = path[-2]
    src = path[0]
    camp = path[1] if len(path) == 4 else None
    lines = {}
    for (a, b), n in ids.items():
        if pos.board[b] or b in g.HQ or b in path:
            continue
        rank = pos.board[a][1:]
        stops = [r for r in ranks if g.duel(rank, r) >= 0]
        if not stops:
            continue
        board = project(pos, a, b, "行军")
        origin = src
        if camp is not None:
            if camp not in g.destinations(board, src):
                continue
            board[src], board[camp] = "", board[src]
            origin = camp

        first = [a + 1, b + 1]
        if now := interception(board, origin, gate, b, stops):
            lines.setdefault(2, []).append([n, rank, [*first, gate + 1], now])
            continue
        for via in sorted(g.destinations(board, b)):
            # Exclude detours to a placement the same unit can reach this turn.
            if board[via] or via in (a, gate) or via in g.HQ or via in pos.legal[a]:
                continue
            board[via], board[b] = board[b], ""
            if later := interception(board, origin, gate, via, stops):
                lines.setdefault(3, []).append(
                    [n, rank, [*first, via + 1, gate + 1], later]
                )
            board[via], board[b] = "", board[via]
    return {
        (
            "需敌缓一手" if length == 3 and camp is None else f"可用{length - 1}手布防"
        ): entries
        for length, entries in sorted(lines.items())
    }


def flag_line(pos, board, path, ranks, *, played=False):
    gate, flag = path[-2:]
    enemy = board[path[0]][0]
    after = after_entry(board, path[0], gate)
    start = g.SEATS.index(pos.seat)
    order = g.SEATS[start:] + g.SEATS[:start]
    # If the raider is already adjacent, our projected order has spent our
    # last turn. A teammate may or may not act before the threatened capture.
    before = order[int(played) : order.index(enemy)] if len(path) == 2 else order
    guards = cover(pos, after, gate, ranks) if pos.seat in before else []
    line = {
        "敌军": g.NAMES[enemy],
        "若敌走": [i + 1 for i in path],
        "来敌可能": symbols(ranks),
        "我可回击[格,子,能吃或兑的来敌]": guards,
    }
    if len(path) == 2:
        line["夺旗前还能行动的我方"] = [
            g.NAMES[s]
            for s in before
            if s in pos.friends and pos.view["players"][s]["alive"]
        ]
    elif board[gate]:
        line["贴旗前提"] = f"先攻克{gate + 1}守子"
    if flag != pos.flag:
        line["对家旗"] = "已明" if board[flag].endswith("旗") else "假设在此"
    ally = [
        [
            i + 1,
            symbols(options),
            symbols(r for r in ranks if any(g.duel(x, r) >= 0 for x in options))
            or "无",
        ]
        for i, options in sources(pos, after, gate, ally=True)
        if board[i][0] in before
    ]
    if ally:
        line["对家[格,能到的身份,可能吃兑的来敌]"] = ally
    uncovered = [r for r in ranks if not any(SYMBOL[r] in x[2] for x in guards)]
    if uncovered:
        line["本席现有回击均无法清除"] = symbols(uncovered)
    return line, uncovered


def flag_lines(pos, menu):
    ids = {m[:2]: n for n, m in enumerate(menu.values(), 1)}
    rows = []
    for path, ranks in approaches(pos, pos.board, camps=True):
        line, uncovered = flag_line(pos, pos.board, path, ranks)
        if (
            uncovered
            and path[-1] == pos.flag
            and len(path) > 2
            and not pos.board[path[-2]]
        ):
            line.update(relief(pos, ids, path, uncovered))
        rows.append(line)
    return rows


def inspect_move(pos, a, b, *, simulate=False):
    """Branch by duel result, then enumerate counter/counter-counter possibilities."""
    rank = pos.board[a][1:]
    result = {"走法": [rank, a + 1, b + 1], "分支": {}}
    for outcome, ranks in branches(pos, a, b).items():
        after = project(pos, a, b, outcome)
        branch = {"守方候选": ranks} if ranks else {}
        if after[b].startswith(pos.seat):
            branch["占格后可攻"] = [
                i + 1
                for i in sorted(g.destinations(after, b))
                if after[i] and after[i][0] not in pos.friends
            ]
            replies = []
            for src, wins, trades in counters(pos, after, b):
                line = {"敌源": src + 1, "吃我": wins, "同灭": trades}
                if wins:
                    board = after.copy()
                    board[src], board[b] = "", board[src]
                    line["若吃我，本席回击[格,子,可吃兑身份]"] = cover(
                        pos, board, b, wins
                    )
                replies.append(line)
            branch["可能反击"] = replies
        if simulate:
            attacks = []
            for path, enemies in approaches(
                pos, after, limits={b: ranks} if outcome == "负" else {}
            ):
                entry, _ = flag_line(pos, after, path, enemies, played=True)
                gate = path[-2]
                if (
                    len(path) > 2
                    and after[b].startswith(pos.seat)
                    and b != gate
                    and gate not in g.destinations(after_entry(after, path[0], gate), b)
                ):
                    entry["该子打不到旗口"] = [b + 1, gate + 1]
                attacks.append(entry)
            branch["旗前路线"] = attacks
        result["分支"][outcome] = branch
    return result
