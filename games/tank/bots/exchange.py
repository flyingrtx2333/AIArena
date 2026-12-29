"""Simultaneous shot races and next-turn exposure from the same public frame."""

import math
from collections import defaultdict
from dataclasses import dataclass

from games.tank.bots.weights import WEIGHTS
from games.tank.physics import (
    HIT_R,
    MISS,
    MOVE_DIST,
    SEP_R,
    STEPS,
    advance,
    arena_obstacles,
    contact_time,
    drive,
    hit_tick,
    reach,
    shell_speed,
    teammates,
    vector,
)


def _separated(pa, pb):
    # Each axis either advances in one direction or stalls. Include one
    # more attempted step in case the stationary rival blocked an endpoint.
    margin = SEP_R + MOVE_DIST / STEPS + 1e-9
    for axis in (0, 1):
        a0, a1 = pa[0][axis], pa[-1][axis]
        b0, b1 = pb[0][axis], pb[-1][axis]
        if min(a0, a1) - max(b0, b1) > margin or min(b0, b1) - max(a0, a1) > margin:
            return True
    return False


def _paths(st, a, b, move_a, move_b, blocked):
    # Individual paths assume the other tank stays put. When the hulls could
    # touch, recompute both in the engine's actual seat order.
    if (math.dist(move_a.path[0], move_b.path[0]) > 2 * MOVE_DIST + SEP_R
            or _separated(move_a.path, move_b.path)):
        return move_a.path, move_b.path
    tanks = {s: t.copy() for s, t in st["tanks"].items() if t["alive"]}
    paths = {s: [(tanks[s]["x"], tanks[s]["y"])] for s in (a, b)}
    drivers = []
    for s, tank in tanks.items():
        if s in paths:
            dx, dy = vector((move_a if s == a else move_b).angle, MOVE_DIST)
            others = [t for t in tanks.values() if t is not tank]
            drivers.append((tank, paths[s], dx / STEPS, dy / STEPS, others))
    for _ in range(STEPS):
        for tank, path, dx, dy, others in drivers:
            point = drive(tank["x"], tank["y"], dx, dy, blocked, others)
            tank["x"], tank["y"] = point
            path.append(point)
    return paths[a], paths[b]


def _contact(pts, owner, a, b, pa, pb, precise, state=None):
    ta = MISS if state and teammates(state, owner, a) else hit_tick(pa, pts, owner == a)
    tb = MISS if state and teammates(state, owner, b) else hit_tick(pb, pts, owner == b)
    # A single shell still hits only one hull, in engine seat order.
    if precise and min(ta, tb) < MISS:
        i = min(ta, tb)
        path = pa if ta <= tb else pb
        at = contact_time(i, path[i - 1], path[i], pts[i - 1], pts[i])
        return (at, MISS) if ta <= tb else (MISS, at)
    return (ta, MISS) if ta <= tb else (MISS, tb)


def _can_fire(start, target, speed, distance, wall):
    # A wall tip can hide the centre while leaving one side of the hull
    # exposed. Probe those bearings using the engine's integer aim and ticks.
    bearing = math.degrees(math.atan2(target[1] - start[1], target[0] - start[0]))
    spread = math.degrees(math.asin(HIT_R / distance)) * WEIGHTS.edge_probe
    ticks = math.ceil(distance * STEPS / speed)
    for angle in (bearing, bearing + spread, bearing - spread):
        vx, vy = vector(round(angle), speed)
        shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
        for _ in range(ticks):
            if not advance(shell, wall, 0):
                break
            if math.hypot(shell["x"] - target[0], shell["y"] - target[1]) < HIT_R:
                return True
    return False


def _point_blank(a, b, speed, wall):
    """Could both tanks fire before the other has room to dodge next turn?"""
    distance = math.dist(a, b)
    if distance <= HIT_R:
        return True
    # At distance d the maximum miss distance for a straight shot in
    # open space is d * MOVE_DIST / shell_speed.
    if distance * MOVE_DIST > HIT_R * speed:
        return False
    return _can_fire(a, b, speed, distance, wall) and _can_fire(
        b, a, speed, distance, wall
    )


def _shared_exit(a, b, speed, wall, blocked):
    """Can two tanks leave cover side by side into unavoidable crossfire?"""
    if math.dist(a, b) * MOVE_DIST > HIT_R * speed:
        return False
    # Acceleration alone can put an open lane inside the danger radius
    # two turns from now. Only flag a corner if cover makes the difference.
    if _point_blank(a, b, speed, wall):
        return False
    # Test parallel peeks along the two wall axes. Half a move is shorter
    # than the thickness of a wall expanded by the hull radius, so the
    # midpoint and endpoint checks also reject moving through a wall.
    for dx, dy in ((0, -MOVE_DIST), (0, MOVE_DIST), (-MOVE_DIST, 0), (MOVE_DIST, 0)):
        if any(
            blocked(x + dx / 2, y + dy / 2) or blocked(x + dx, y + dy)
            for x, y in (a, b)
        ):
            continue
        if _point_blank((a[0] + dx, a[1] + dy), (b[0] + dx, b[1] + dy), speed, wall):
            return True
    return False


@dataclass
class Race:
    wins: int = 0
    losses: int = 0
    trades: int = 0
    trials: int = 0
    # In a duel each action faces the same counterplans in the same order.
    # Equal loss counts alone cannot tell whether two routes fail together.
    exposed: int = 0
    point_blank: int = 0
    shared_exit: int = 0

    def record(self, hit, incoming, point_blank=False, shared_exit=False):
        if incoming <= hit and incoming < MISS:
            self.exposed |= 1 << self.trials
        self.trials += 1
        self.wins += hit < incoming
        self.losses += incoming < hit
        self.trades += hit == incoming < MISS
        if hit == incoming == MISS:
            self.point_blank += point_blank
            self.shared_exit += shared_exit

    @property
    def value(self):
        return (self.wins - self.losses - WEIGHTS.race_trade * self.trades) / max(1, self.trials)

    @property
    def trade_penalty(self):
        # A rare rush matters, but its penalty must not flatten the difference
        # between an occasional rush and almost every reply ending point blank.
        if not self.trials:
            return 0
        fraction = self.point_blank / self.trials
        # A shared exit still leaves a turn to change course. Give it half
        # the incremental cost of stepping directly into the firing lane.
        risk = min(WEIGHTS.rush_cap, WEIGHTS.rush_root * math.sqrt(fraction)) + WEIGHTS.rush_rate * fraction
        return risk + (WEIGHTS.trade * self.trades + WEIGHTS.shared_exit * self.shared_exit) / self.trials


def _arrivals(side, index, move, owner, a, b, pa, pb, precise):
    return {
        key: _contact(shot.path, owner, a, b, pa, pb, precise) if shot else (MISS, MISS)
        for key, shot in side.replies(index, move)
    }


def compare(st, a, b, options, tracks, *, arena=None):
    """Evaluate each combination once, factoring shell travel out of the cross product.

    Compare against the quickest feasible countershot for each rival drive.
    Do not count a drive more heavily just because it has many firing angles.
    """
    left, right = options[a], options[b]
    exchanges = []
    arena = arena or arena_obstacles(st)
    blocked, wall = arena.tank_blocked, arena.shell_blocked
    speed = shell_speed(st, ahead=1)
    exit_speed = shell_speed(st, ahead=2)
    next_turn = st["turn"] + 1 < st["max_turns"]
    duel = len(options) == 2
    precise = duel and st.get("subtick_hits", False)
    near = [
        tr
        for tr in tracks.values()
        if any(
            math.dist(tr["pts"][0][:2], m.path[0]) <= reach(st)
            for m in (left.moves[0], right.moves[0])
        )
    ]
    for i, ma in enumerate(left.moves, 1):
        for j, mb in enumerate(right.moves, 1):
            pa, pb = _paths(st, a, b, ma, mb, blocked)
            ta = tb = MISS
            for tr in near:
                u, v = _contact(tr["pts"], tr["owner"], a, b, pa, pb, precise, st)
                ta, tb = min(ta, u), min(tb, v)

            shots_a = _arrivals(left, i, ma, a, a, b, pa, pb, precise)
            shots_b = _arrivals(right, j, mb, b, a, b, pa, pb, precise)
            # In a duel count exposure against the strongest replies below.
            # With more tanks, use each pair's fastest feasible countershot.
            close = (
                next_turn
                and ta == tb == MISS
                and _point_blank(pa[-1], pb[-1], speed, wall)
            )
            corner = (
                st["turn"] + 2 < st["max_turns"]
                and ta == tb == MISS
                and not close
                and _shared_exit(pa[-1], pb[-1], exit_speed, wall, blocked)
            )
            if duel:
                exchanges.append((ta, tb, shots_a, shots_b, close, corner))
            counter_b = min(u for u, _ in shots_b.values())
            counter_a = min(v for _, v in shots_a.values())
            for key, (self_hit, hit) in shots_a.items():
                left.races[key].record(
                    min(tb, hit),
                    min(ta, self_hit, counter_b),
                    close and not duel,
                    corner and not duel,
                )
            for key, (hit, self_hit) in shots_b.items():
                right.races[key].record(
                    min(ta, hit),
                    min(tb, self_hit, counter_a),
                    close and not duel,
                    corner and not duel,
                )

    if exchanges:
        # In a duel, also test the strongest public counterplans. A win
        # against a drive the rival would have to sacrifice is less useful.
        best_a = max(r.value for r in left.races.values())
        best_b = max(r.value for r in right.races.values())
        preferred_a = {k for k, r in left.races.items() if r.value == best_a}
        preferred_b = {k for k, r in right.races.items() if r.value == best_b}
        for ta, tb, shots_a, shots_b, close, corner in exchanges:
            for ka, (aa, ab) in shots_a.items():
                for kb, (ba, bb) in shots_b.items():
                    if ka not in preferred_a and kb not in preferred_b:
                        continue
                    hit_a, hit_b = min(ta, aa, ba), min(tb, ab, bb)
                    if kb in preferred_b:
                        left.counters[ka].record(hit_b, hit_a, close, corner)
                    if ka in preferred_a:
                        right.counters[kb].record(hit_a, hit_b, close, corner)


def evaluate(st, options, tracks, *, arena=None):
    arena = arena or arena_obstacles(st)
    seats = [s for s in st["tanks"] if s in options]
    for s in seats:
        options[s].races = defaultdict(Race)
        options[s].counters = defaultdict(Race)
    for i, a in enumerate(seats):
        for b in seats[i + 1 :]:
            if teammates(st, a, b):
                continue
            if math.dist(
                options[a].moves[0].path[0], options[b].moves[0].path[0]
            ) <= reach(st):
                compare(st, a, b, options, tracks, arena=arena)
