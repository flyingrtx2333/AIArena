"""Plan one simultaneous turn from public board information only."""

from dataclasses import dataclass
from heapq import heappop, heappush
from random import Random

from games.bubble import engine as g

HORIZON = g.FUSE + 1  # placement tick, then four movement ticks
CELLS = range(g.SIZE)
EDGE = tuple(map(g.edge, CELLS))
CORE = [i for i in CELLS if EDGE[i] >= 4]
NEIGHBORS = [
    tuple((m, j) for m in "URDL" if (j := g.neighbor(i, m)) >= 0) for i in CELLS
]


def distance(a, b):
    return abs(a % g.W - b % g.W) + abs(a // g.W - b // g.W)


@dataclass
class Tick:
    blocked: set
    hits: dict
    water: int
    threatened: set


def forecast(state, extra=()):
    """Movement sees the old cover. Blasts and flooding resolve afterwards."""
    grid = state["grid"].copy()
    active = [b.copy() for b in (*state["bombs"], *extra)]
    fixed = {i for i, cell in enumerate(grid) if cell != "."}
    ticks, bursts = [], []
    turn, limit = state["turn"], state["max_turns"]
    end = min(turn + HORIZON, limit)
    # A safe square at detonation is useless if the next step can't beat the tide.
    if end < limit and g.depth(end + 1, limit) > g.depth(end, limit):
        end += 1
    for t in range(1, end - turn + 1):
        blocked = fixed.union(b["pos"] for b in active)
        active, hits = g.detonate(grid, active, bursts)
        depth = g.depth(state["turn"] + t, state["max_turns"])
        ticks.append(Tick(blocked, hits, depth, set(hits)))
        for i in hits:
            if grid[i] == "+":
                grid[i] = "."
                fixed.discard(i)
        if depth > g.depth(state["turn"] + t - 1, state["max_turns"]):
            active = [b for b in active if EDGE[b["pos"]] >= depth]
            for i in CELLS:
                if EDGE[i] < depth:
                    grid[i] = "~"
                    fixed.add(i)
    for t in range(len(ticks) - 2, -1, -1):
        ticks[t].threatened.update(ticks[t + 1].threatened)
    return ticks, grid, bursts


def field(grid, goals, crate_cost=None):
    """Reverse path costs. A crate on the route requires a placement and fuse."""
    costs = [999] * g.SIZE
    queue = []
    for pos in goals:
        costs[pos] = 0
        heappush(queue, (0, pos))
    while queue:
        cost, i = heappop(queue)
        if cost != costs[i]:
            continue
        for _, j in NEIGHBORS[i]:
            if grid[j] != "." and not (grid[j] == "+" and crate_cost):
                continue
            new = cost + (crate_cost if grid[j] == "+" else 1)
            if new < costs[j]:
                costs[j] = new
                heappush(queue, (new, j))
    return costs


@dataclass
class Escape:
    steps: int
    spent: bool
    exposure: int
    margin: int
    route: str


def escape(ticks, start, shield, occupied, inward, contested=None):
    """Keep a witness path per cell. Staying on a bubble is legal, re-entry isn't."""
    # Only count shields already held or picked up by the proposed first move.
    paths = {start: (0, 0, "")}
    best = Escape(0, False, 0, 0, "")
    for t, tick in enumerate(ticks):
        nxt = {}
        for i, (spent, risk, route) in paths.items():
            for move, j in (("S", i), *NEIGHBORS[i]) if t else (("", i),):
                if j != i and j in tick.blocked or EDGE[j] < tick.water:
                    continue
                used = spent + (j in tick.hits)
                if used > shield:
                    continue
                # Crossing a foe or remaining in the fuse line leaves fewer outs.
                cost = risk + (4 if j in occupied and t < 3 else 0)
                cost += j in tick.threatened
                # Don't count winning a race for the same exit as a reliable escape.
                if contested and t and t <= 2 and i in ticks[t - 1].threatened:
                    cost += 3 * (j in contested[t])
                if j not in nxt or (used, cost) < nxt[j][:2]:
                    nxt[j] = (used, cost, route + move)
        if not nxt:
            break
        paths = nxt
        j = min(paths, key=lambda k: (*paths[k][:2], inward[k]))
        spent, risk, route = paths[j]
        # A single refuge shared with a nearby rival can strand both on a collision.
        if contested and len(paths) == 1 and j in contested[t]:
            risk += 3
        best = Escape(t + 1, bool(spent), risk, min(6, len(paths)), route)
    return best


def territory(ticks, p):
    """Where could this rival be when all current bubbles have gone off?"""
    cells = {p["pos"]: p["shield"]}
    for tick in ticks:
        nxt = {}
        for i, shield in cells.items():
            for _, j in (("S", i), *NEIGHBORS[i]):
                if j != i and j in tick.blocked or EDGE[j] < tick.water:
                    continue
                if j in tick.hits and not shield:
                    continue
                nxt[j] = nxt.get(j, False) or (shield and j not in tick.hits)
        cells = nxt
    return len(cells)


@dataclass
class Plan:
    steps: int
    score: float
    goal: str
    route: str
    exposed: bool
    useful: bool
    exposure: int


def _bubble(seat, p):
    return {"owner": seat, "pos": p["pos"], "reach": p["reach"], "fuse": HORIZON}


def impact(origin, rivals, before, after):
    """Count only newly opened boxes and exits actually denied by this drop."""
    ticks, grid, bursts = after
    blast = next((b for b in bursts if b["pos"] == origin), None)
    if not blast:
        return 0, ""
    boxes = sum(a == "+" and b == "." for a, b in zip(before[1], grid))
    value = 5 * boxes
    goal = f"破{boxes}箱" if boxes else ""
    for name, p in rivals.items():
        if distance(origin, p["pos"]) > 6 and len(bursts) == 1:
            continue
        space = territory(before[0], p)
        if not space:
            continue
        left = territory(ticks, p)
        loss = 1 - left / space
        if left == 0:
            value += 32
            goal = "截断" + name + "退路"
        elif p["pos"] in blast["cells"] or loss >= 0.18:
            value += 8 + 12 * max(0, loss)
            goal = "封堵" + name
    return value, goal


def analyze(state, seat):
    p = state["players"][seat]
    here = p["pos"]
    rivals = {s: q for s, q in state["players"].items() if s != seat and q["alive"]}
    foes = {q["pos"] for q in rivals.values()}
    legal = g.possible(state, seat)
    before = forecast(state)
    # Plan through openings that are already scheduled, but never assume new loot.
    grid = [a if b == "~" else b for a, b in zip(state["grid"], before[1])]
    pursuit = field(grid, foes, HORIZON)
    core = [i for i in CORE if grid[i] == "."]
    inward = field(grid, core, HORIZON)
    loot = field(grid, [int(k) for k in state["items"] if grid[int(k)] == "."])
    turn, limit = state["turn"], state["max_turns"]
    # Leave time to both open the route and double back after each placement.
    isolated = (
        turn + 2 * inward[here] >= limit * 7 / 8 and field(grid, core)[here] == 999
    )
    upcoming = g.depth(turn + 2 * HORIZON, limit)
    urgent = isolated or upcoming > 0 and EDGE[here] <= upcoming
    trail = p.get("trail", [])
    stalled = here in trail[-4:] and not any(b["owner"] == seat for b in state["bombs"])
    rng = Random(f"{state['seed']}:{turn}:{seat}")
    reach = [foes]
    for tick in before[0]:
        reach.append(
            reach[-1]
            | {j for f in reach[-1] for _, j in NEIGHBORS[f] if j not in tick.blocked}
        )
    reach = reach[1:]
    enemies = [
        _bubble(s, q)
        for s, q in rivals.items()
        if distance(here, q["pos"]) <= max(q["reach"] + 1, 5)
        and "S!" in g.possible(state, s)
    ]
    retreat = here in before[0][0].threatened
    options = {}
    for drop in (False, True):
        if drop and "S!" not in legal:
            continue
        extra = [_bubble(seat, p)] if drop else []
        projection = forecast(state, extra) if drop else before
        ticks = projection[0]
        bonus, purpose = impact(here, rivals, before, projection) if drop else (0, "")
        if drop and isolated and purpose:
            # Open an actual path inland before the outer corridors disappear.
            opened = [a if b == "~" else b for a, b in zip(grid, projection[1])]
            gain = inward[here] - field(opened, core, HORIZON)[here]
            if gain > 0:
                bonus += 2 * gain
                purpose = "破箱开路"
        # Probe the worst collision on the first step and possible enemy chain
        # triggers. These are counterfactuals, never the opponents' actual orders.
        danger = forecast(state, extra + enemies)[0] if enemies else None
        # With a shield in hand a single hit is survivable even in a choke point.
        avoid = reach if drop and not p["shield"] else None
        held = escape(ticks, here, p["shield"], foes, inward, avoid)
        for action in legal:
            if action.endswith("!") != drop:
                continue
            pos = g.neighbor(here, action[0])
            item = state["items"].get(str(pos))
            shield = p["shield"] or item == "shield"
            path = (
                held if pos == here else escape(ticks, pos, shield, foes, inward, avoid)
            )
            contested = pos != here and pos in reach[0]
            risk = contested and (
                held.steps < len(ticks) or trail[-1:] == [here] and not retreat
            )
            # Don't leave dry ground for a retreat that can be cut off by the tide.
            # The longest-survival filter still allows this when it's the only exit.
            if EDGE[pos] < ticks[-1].water <= EDGE[here]:
                risk = True
            # Don't commit to a lane whose only escape is also an enemy approach.
            if (
                drop
                and not shield
                and (
                    path.exposure > 2
                    or retreat
                    and path.exposure
                    or contested
                    or any(
                        distance(pos, f) < distance(here, f) and distance(pos, f) <= 2
                        for f in foes
                    )
                )
            ):
                risk = True
            if danger and not risk:
                probe = escape(danger, pos, shield, foes, inward, avoid)
                risk = probe.steps < len(ticks) or (
                    drop and not shield and probe.exposure > 2
                )
            attack = pursuit[here] - pursuit[pos]
            center = inward[here] - inward[pos]
            # Keep a route towards the surviving island even when it's behind crates.
            score = 3 * attack + (5 if urgent else 1.1) * center
            score += max(0, 5 - loot[pos]) * 1.6
            score += (11 if item == "shield" and not p["shield"] else 7) if item else 0
            score += bonus - 1 + (5 if stalled else 0) if drop else 0
            score -= 10 if pos in foes else 8 if contested else 0
            score -= (1.4 if drop else 4) * path.exposure
            score -= (2.5 if stalled else 1.1) * trail.count(pos)
            score -= 3 if pos == here else 0
            score -= 9 if upcoming > EDGE[pos] else 0
            score -= 6 if path.spent else 0
            score += 0.65 * path.margin + rng.random() * 1.8
            goal = "靠近对手" if attack > 0 else "侧翼转移"
            if center > 0 and urgent:
                goal = "抢占内圈"
            if item or loot[pos] < min(loot[here], 5):
                goal = "抢补给"
            if retreat and not drop:
                goal = "撤离爆区"
            if pos == here:
                goal = "等待通道"
            if drop:
                goal = purpose or "布泡"
            # A move into an occupied tile can fail even if the opponent moves.
            useful = (
                bool(purpose)
                if drop
                else (
                    pos != here
                    and pos not in foes
                    and (
                        attack > 0
                        or center > 0
                        or item
                        or loot[pos] < loot[here]
                        or pos not in trail
                    )
                )
            )
            if (
                not drop
                and stalled
                and pos in trail
                and not item
                and not (urgent and center > 0)
                and not retreat
            ):
                useful = False
            exposure = path.exposure + (
                2 if contested and retreat and not shield else 0
            )
            options[action] = Plan(
                path.steps, score, goal, path.route, risk, bool(useful), exposure
            )
    return options


def shortlist(options):
    """Discard lethal and dominated orders before asking a model to choose."""
    longest = max(p.steps for p in options.values())
    live = {a: p for a, p in options.items() if p.steps == longest}
    robust = {a: p for a, p in live.items() if not p.exposed}
    live = robust or {a: p for a, p in live.items() if "!" not in a} or live
    # Getting out early leaves spare ticks for a collision or an unexpected chain.
    quiet = [p.exposure for a, p in live.items() if "!" not in a]
    if quiet:
        live = {a: p for a, p in live.items() if "!" in a or p.exposure == min(quiet)}
    forward = {a: p for a, p in live.items() if p.useful}
    live = forward or {a: p for a, p in live.items() if "!" not in a} or live
    ordered = sorted(live, key=lambda a: live[a].score, reverse=True)
    # Leave both an offensive and a positional choice when either can make progress.
    return {
        a: live[a]
        for a in ordered
        if live[a].score >= live[ordered[0]].score - 12
        or (live[a].useful and ("!" in a) != ("!" in ordered[0]))
    }
