"""Per-seat constraint propagation. Only public moves, own casualties and masked cells."""

from functools import lru_cache
from random import Random

from games.junqi import engine as g

COPIES = tuple(g.ARMY.elements())
ALL = frozenset(g.ARMY)
MOBILE = ALL - {"旗", "地雷"}
SIDES = [[base + i for i in g.SLOTS] for base in range(0, 120, 30)]


@lru_cache(4096)
def supported(domains):
    """Keep a rank only if a full 25-piece assignment could contain it.
    Split copies into slots, find a matching, then test alternating cycles.
    """
    allowed = [[j for j, r in enumerate(COPIES) if r in options] for options in domains]
    owner = [-1] * len(COPIES)

    def assign(i, seen):
        for j in allowed[i]:
            if j not in seen:
                seen.add(j)
                if owner[j] < 0 or assign(owner[j], seen):
                    owner[j] = i
                    return True
        return False

    for i in sorted(range(len(domains)), key=lambda i: len(allowed[i])):
        if not assign(i, set()):
            raise ValueError("inconsistent rank inventory")
    reach = [sum(1 << owner[j] for j in edges) for edges in allowed]
    for i, targets in enumerate(reach):
        bit = 1 << i
        for k, mask in enumerate(reach):
            if mask & bit:
                reach[k] |= targets
    return tuple(
        frozenset(COPIES[j] for j in edges if reach[owner[j]] & (1 << i))
        for i, edges in enumerate(allowed)
    )


def permits(rank, other, result):
    if result == "夺旗":
        return other == "旗"
    return (
        other != "旗"
        and g.duel(rank, other) == {"攻克": 1, "失利": -1, "同归于尽": 0}[result]
    )


def reconstruct(view, journal, losses, observer):
    """Replay public origins, including dead pieces. No access to initial formations."""
    at = {i: i for ids in SIDES for i in ids}
    domains = {
        i: frozenset(
            r
            for r in ALL
            if (r != "旗" or i in g.HQ)
            and (r != "地雷" or i % 30 >= 20)
            and (r != "炸弹" or i % 30 >= 5)
        )
        for i in at
    }
    battles = []
    for n, row in enumerate(journal, 1):
        turn, side, src, dst, other, result = row[:6]
        if result == "投降":
            if n != turn or view["players"][side].get("ko_turn") != turn:
                raise ValueError("incomplete history")
            at = {
                i: k
                for i, k in at.items()
                if view["players"][g.SEATS[k // 30]].get("ko_turn") != turn
            }
            continue
        a = at.pop(src)
        b = at.pop(dst, None)
        if (
            n != turn
            or g.SEATS[a // 30] != side
            or (g.SEATS[b // 30] if b is not None else "") != other
        ):
            raise ValueError("incomplete history")
        domains[a] &= MOBILE
        # Ignore historical blockers here. Older journals omit armies removed
        # by immobilisation. A surviving engineer's precise track is used below.
        if dst not in g.ROAD[src] and not any(dst in ray for ray in g.RAYS[src]):
            domains[a] &= {"工兵"}
        if other:
            if turn in losses:
                fallen = a if side == observer else b
                domains[fallen] &= {losses[turn]}
            for k, fell in (
                (a, result in ("失利", "同归于尽")),
                (b, result in ("攻克", "同归于尽", "夺旗")),
            ):
                army = g.SEATS[k // 30]
                if fell:
                    death = view["campaign"].get(army, {}).get("reveal")
                    if death == turn:
                        domains[k] &= {"司令"}
                    elif death or not view["players"][army]["revealed"]:
                        domains[k] -= {"司令"}
            battles.append((a, b, result))
        if result in ("攻克", "行军"):
            at[dst] = a
        elif result == "失利":
            at[dst] = b
        elif result == "夺旗":
            at = {i: k for i, k in at.items() if g.SEATS[k // 30] != other}
            # A survivor stays inside HQ; another incursion is possible later.
            # No piece can leave HQ. A later attack records the previous occupier
            # even if the current board no longer shows that survivor.
            next_owner = next(
                (r[4] for r in journal[n:] if r[3] == dst), view["board"][dst][:1]
            )
            if next_owner == side:
                domains[a] -= {"炸弹"}
                at[dst] = a
            elif view["players"][side]["alive"]:
                domains[a] &= {"炸弹"}
        elif result != "同归于尽":
            raise ValueError("unknown result")
        for army, player in view["players"].items():
            if player.get("ko_turn") == turn:
                at = {i: k for i, k in at.items() if g.SEATS[k // 30] != army}
    alive = {s for s, p in view["players"].items() if p["alive"]}
    at = {i: k for i, k in at.items() if g.SEATS[k // 30] in alive}
    if set(at) != {i for i, p in enumerate(view["board"]) if p}:
        raise ValueError("incomplete board")
    for i, k in at.items():
        p = view["board"][i]
        if p[0] != g.SEATS[k // 30]:
            raise ValueError("seat mismatch")
        if p[1:] != "?":
            domains[k] &= {p[1:]}
        if view["players"][p[0]]["revealed"]:
            domains[k] -= {"司令"}
        if view.get("tracks", {}).get(i, {}).get("engineer"):
            domains[k] &= {"工兵"}
    pairs = []
    for a, b, result in battles:
        pairs.append(
            (
                a,
                b,
                tuple(
                    (x, y)
                    for x in domains[a]
                    for y in domains[b]
                    if permits(x, y, result)
                ),
            )
        )
    while True:
        before = domains.copy()
        for a, b, valid in pairs:
            ok = [(x, y) for x, y in valid if x in domains[a] and y in domains[b]]
            domains[a] &= frozenset(x for x, _ in ok)
            domains[b] &= frozenset(y for _, y in ok)
        for ids in SIDES:
            domains.update(zip(ids, supported(tuple(domains[i] for i in ids))))
        if domains == before:
            return at, domains, pairs


def attach(view, journal, losses, observer):
    if (
        not view["tracked_from_start"]
        or len(journal) != view["turn"]
        or not view["players"][observer]["alive"]
    ):
        return
    try:
        at, domains, pairs = reconstruct(view, journal, dict(losses), observer)
    except (ValueError, IndexError, KeyError, TypeError):
        # Legacy and partial replays retain the original single-piece bounds.
        return
    view["constraints"] = (at, domains, pairs)
    view["ranks"] = {
        i: tuple(r for r in g.ARMY if r in domains[k]) for i, k in at.items()
    }


def worlds(view, count=8):
    """Bounded, reproducible legal completions. Not a calibrated probability model."""
    if "constraints" not in view:
        return
    at, domains, pairs = view["constraints"]
    rng = Random(321 + view["turn"])
    links = {i: [] for i in domains}
    for a, b, valid in pairs:
        links[a].append((b, valid))
        links[b].append((a, tuple((y, x) for x, y in valid)))
    # Resolve constrained encounters before assigning the free pieces. Otherwise
    # the last few ranks can strand a full search branch behind arbitrary fillers.
    singles = {i: next(iter(d)) for i, d in domains.items() if len(d) == 1}
    uncertain = [i for i in domains if i not in singles]
    neighbors = {
        i: [
            (j, {x: frozenset(y for r, y in valid if r == x) for x in domains[i]})
            for j, valid in links[i]
        ]
        for i in uncertain
    }

    def draw():
        chosen = singles.copy()
        stock = [g.ARMY.copy() for _ in SIDES]
        for i, r in chosen.items():
            stock[i // 30][r] -= 1
        budget = 350

        def fill(todo):
            nonlocal budget
            if not todo:
                return True
            if budget <= 0:
                return False
            budget -= 1

            def available(i):
                return [
                    r
                    for r in g.ARMY
                    if r in domains[i]
                    and stock[i // 30][r]
                    and all(
                        chosen[j] in allowed[r]
                        for j, allowed in neighbors[i]
                        if j in chosen
                    )
                ]

            options = {i: available(i) for i in todo}
            i = min(todo, key=lambda k: (len(options[k]), -len(links[k])))
            choices = [r for r in options[i] for _ in range(stock[i // 30][r])]
            rng.shuffle(choices)
            for r in dict.fromkeys(choices):
                if any(
                    j in options and allowed[r].isdisjoint(options[j])
                    for j, allowed in neighbors[i]
                ):
                    continue
                stock[i // 30][r] -= 1
                chosen[i] = r
                if fill([j for j in todo if j != i]):
                    return True
                del chosen[i]
                stock[i // 30][r] += 1
            return False

        return chosen if fill(uncertain) else None

    for _ in range(count):
        if chosen := draw():
            board = view["board"].copy()
            for i, k in at.items():
                board[i] = board[i][0] + chosen[k]
            yield board
