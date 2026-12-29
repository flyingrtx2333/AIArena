"""Escape space after the current exchange, using only the public frame.

For each drive, branch on one possible shot per tank. A bit represents one
such world. Physics is shared across worlds: a trajectory is tested against
each shell once, not against every combination of enemy shots.
"""

import math
from dataclasses import dataclass
from itertools import product

from games.tank.bots import exchange
from games.tank.bots.weights import WEIGHTS
from games.tank.physics import (
    HIT_R,
    MAX_SHELL_SPEED,
    MOVE_DIST,
    STEPS,
    path,
    reach,
    teammates,
)

MAX_RIVAL_WORLDS = 64

# Try broad changes of heading first. Use exactly the same integer headings
# as the controller so a predicted escape can be executed next turn.
HEADINGS = (*range(0, 360, 45), *(round(i * 22.5) for i in range(1, 16, 2)))
FINE_HEADINGS = (*HEADINGS, *(i for i in range(0, 360, 10) if i not in HEADINGS))


@dataclass(frozen=True)
class Space:
    exits: int  # Worst-case distinct ways out, capped at three.
    trapped: int
    trials: int
    strong_risk: float = 0
    return_turn: int | None = None


def _return_turn(point, paths):
    """First late rebound through this position if the shooter holds it.

    Steering can still change, so this is a warning for narrow routes, not
    a predicted kill. Check through expiry, including a partial final turn.
    """
    hold = [point] * (STEPS + 1)
    first = None
    for pts in paths:
        stop = len(pts) - 1
        if first is not None:
            stop = min(stop, (first - 1) * STEPS)
        for offset in range(3 * STEPS, stop, STEPS):
            if exchange.hit_tick(hold, pts, True, offset) <= STEPS:
                first = offset // STEPS + 1
                break
    return first


def _near(start, pts, offset, radius=MAX_SHELL_SPEED + MOVE_DIST + HIT_R):
    # Even a partial turn before the terminal impact can threaten a route.
    return len(pts) > offset + 1 and math.dist(start, pts[offset][:2]) <= radius


def _safe(route, hazards, offset, worlds):
    for pts, own, mask in hazards:
        if mask & worlds and exchange.hit_tick(route, pts, own, offset) <= STEPS:
            worlds &= ~mask
            if not worlds:
                break
    return worlds


def _continuations(point, hazards, blocked, worlds, offset=2 * STEPS, extra=False):
    """Reconsider steering each turn, keeping each shell scenario consistent."""
    threats = [
        (p, own, mask)
        for p, own, mask in hazards
        if mask & worlds and _near(point, p, offset)
    ]
    if not threats and not extra:
        return worlds
    free = 0
    for angle in (None, *HEADINGS):
        if free == worlds:
            break
        route = (
            [point] * (STEPS + 1) if angle is None else path(point, angle, blocked, ())
        )
        safe = _safe(route, threats, offset, worlds & ~free)
        if safe and extra:
            safe = _continuations(route[-1], hazards, blocked, safe, offset + STEPS)
        free |= safe
    return free


def _exits(point, blocked, hazards, worlds, third, *, extra=False, refine=False):
    # Future tank positions are unknown. Respect walls and model hull contact
    # in the current exchange only. Do not count identical wall slides twice.
    threats = [(p, own, mask) for p, own, mask in hazards if _near(point, p, STEPS)]
    counts = [0, 0, 0]
    exits = []
    headings = FINE_HEADINGS if refine else HEADINGS
    for angle in (None, *headings):
        pending = worlds & ~(counts[0] if extra and not refine else counts[2])
        if not pending:
            break
        route = path(point, angle, blocked, ())
        safe = _safe(route, threats, STEPS, pending)
        if not safe:
            continue
        end = route[-1]
        for prev, mask in exits:
            if math.dist(prev, end) < WEIGHTS.exit_spacing:
                safe &= ~mask
        if safe and third:
            safe = _continuations(end, hazards, blocked, safe, extra=extra)
        if safe:
            exits.append((end, safe))
            counts[2] |= counts[1] & safe
            counts[1] |= counts[0] & safe
            counts[0] |= safe
    return counts


def _scenario_masks(groups):
    # Consecutive bits for all replies to one of our shots. A shell exists
    # only in worlds where the corresponding tank actually fired it.
    masks = {}
    for i, combination in enumerate(product(*groups)):
        for shot in combination:
            if shot is not None:
                masks[shot] = masks.get(shot, 0) | (1 << i)
    return masks


def _strong_shots(side):
    # Public shot races only. Neither a rival's chosen action nor the
    # order of menu construction can affect this estimate.
    best = max((race.value for race in side.races.values()), default=None)
    return {
        shot.angle if shot else None
        for i, move in enumerate(side.moves, 1)
        for key, shot in side.replies(i, move)
        if key in side.races and side.races[key].value == best
    }


def _preferred_worlds(groups, strong, masks, worlds):
    """Keep each rival's strongest feasible shot, including ties and holding fire."""
    for group, preferred in zip(groups, strong):
        if not preferred:
            continue
        # Angles absent here cannot reach this route or have already been
        # counted as hits. Represent those cases with the no-shot branch.
        relevant = {angle for _, angle in group[1:]}
        if preferred <= relevant:
            worlds &= sum(masks[k] for k in group[1:])
        for identity in group[1:]:
            if identity[1] not in preferred:
                worlds &= ~masks[identity]
    return worlds


def _bounded_groups(groups, rivals, strong, point):
    sizes = list(map(len, groups))
    if math.prod(sizes) <= MAX_RIVAL_WORLDS:
        return groups
    # Trim the largest branches first so every opponent retains a no-shot
    # world and comparable coverage, even with unequal numbers of legal shots.
    while math.prod(sizes) > MAX_RIVAL_WORLDS:
        largest = sizes.index(max(sizes))
        sizes[largest] -= 1

    def threat(identity):
        rival, angle = identity
        shot = rivals[rival][angle]
        gap = math.dist(point, shot.path[STEPS][:2])
        return angle not in strong[rival], gap, shot.tick, angle

    return [
        [None, *sorted(group[1:], key=threat)[:size - 1]] if len(group) > size else group
        for group, size in zip(groups, sizes)
    ]


def evaluate(st, seat, options, tracks, blocked):
    remaining = st["max_turns"] - st["turn"]
    if remaining < 2:
        return
    side = options[seat]
    if st.get("teams"):
        tracks = {k: tr for k, tr in tracks.items() if not teammates(st, seat, tr["owner"])}
    returning = [tr["pts"] for tr in tracks.values() if tr["owner"] == seat]
    # Only model shots feasible alongside at least one safe rival drive.
    rivals = []
    strong = []
    for other, opponent in options.items():
        if other != seat and not teammates(st, seat, other):
            if len(options) > 2:
                strong.append(_strong_shots(opponent))
            rivals.append(
                {
                    shot.angle: shot
                    for i, move in enumerate(opponent.moves, 1)
                    for _, shot in opponent.replies(i, move)
                    if shot
                }
            )
    radius = reach(st, min(remaining - 1, 2))
    for i, move in enumerate(side.moves, 1):
        if move.hit:
            continue
        point = move.path[-1]
        live = [
            (tr["pts"], tr["owner"] == seat)
            for tr in tracks.values()
            if _near(point, tr["pts"], STEPS, radius)
        ]
        paths = {}
        groups = []
        for j, rival in enumerate(rivals):
            group = [None]
            for angle, shot in rival.items():
                pts = shot.path
                # Current-turn deaths already count in exchange.Race.
                if (
                    _near(point, pts, STEPS, radius)
                    and exchange.hit_tick(move.path, pts, False) > STEPS
                ):
                    paths[j, angle] = (pts, False)
                    group.append((j, angle))
            groups.append(group)
        shots = list(side.replies(i, move))
        for key, shot in shots:
            if shot and _near(point, shot.path, STEPS, radius):
                paths[key] = (shot.path, True)
        if not live and not paths:
            continue

        own = [None, *(key for key, _ in shots if key in paths)]
        groups = _bounded_groups(groups, rivals, strong, point)
        size = math.prod(map(len, groups))
        worlds = (1 << (len(own) * size)) - 1
        masks = _scenario_masks([own, *groups])
        preferred = _preferred_worlds(groups, strong, masks, worlds)
        hazards = [(pts, owner, worlds) for pts, owner in live]
        hazards.extend((*paths[key], mask) for key, mask in masks.items())
        counts = _exits(point, blocked, hazards, worlds, remaining >= 3)
        # Check a sole exit one turn further. In a crossfire also probe
        # smaller steering corrections against the strongest replies.
        narrow = counts[0] & ~counts[1]
        limited = (
            preferred & ~counts[1]
            if strong and returning and counts[0] != worlds
            else 0
        )
        safety = counts
        if (narrow or limited) and remaining >= 4 and (returning or len(own) > 1):
            later = hazards + [
                (tr["pts"], tr["owner"] == seat, worlds)
                for tr in tracks.values()
                if not _near(point, tr["pts"], STEPS, radius)
                and _near(point, tr["pts"], STEPS, reach(st, 3))
            ]
            if narrow:
                viable = _exits(point, blocked, later, narrow, True, extra=True)
                counts[0] = (counts[0] & ~narrow) | viable[0]
            if limited:
                # A precision dodge helps against that specific reply. It
                # should not inflate the ordinary steering space or shot value.
                fine = _exits(
                    point, blocked, later, limited, True, extra=True, refine=True
                )
                safety = [(old & ~limited) | new for old, new in zip(counts, fine)]
        # In the first scenario no one fires. Compare it with adding just
        # one shot, so a shooter gets credit only for exits it actually cuts.
        baseline = sum(bool(covered & 1) for covered in counts)
        if baseline:
            for j, group in enumerate(groups):
                for identity in group[1:]:
                    bit = masks[identity] & -masks[identity]
                    left = sum(bool(covered & bit) for covered in counts)
                    rivals[j][identity[1]].cuts += max(0, baseline - left)
        live_return = None
        if counts[1] != worlds and remaining >= 4:
            live_return = _return_turn(point, returning)
        for key, shot in shots:
            mask = masks.get(key, (1 << size) - 1)
            exits = sum(mask & covered == mask for covered in counts)
            trapped = (mask & ~counts[0]).bit_count()
            focus = preferred & mask
            risk = 0
            if strong and trapped:
                # One narrow corridor can be sealed by a new shot next
                # turn. Prefer independent exits to a single fragile route.
                stuck = (focus & ~safety[0]).bit_count()
                single = (focus & safety[0] & ~safety[1]).bit_count()
                risk = (stuck + WEIGHTS.single_exit * single) / focus.bit_count()
            warning = live_return
            if exits < 2 and shot and remaining >= 4:
                due = _return_turn(point, [shot.path])
                if due and (warning is None or due < warning):
                    warning = due
            side.space[key] = Space(
                exits, trapped, size, risk, warning if exits < 2 else None
            )
