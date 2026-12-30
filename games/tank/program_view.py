"""Read-only geometry for the programming event. Reuse the live fixed-step engine."""

import math
from functools import lru_cache

import numpy as np
from games.tank import physics as p, prompts

N = p.STEPS
H = 4 * N
MOVES = np.arange(-1, 360)
R = p.HIT_R


def xy(o):
    return o["x"], o["y"]


def tank(t):
    return dict(
        x=t["x"],
        y=t["y"],
        vx=t.get("vx", 0),
        vy=t.get("vy", 0),
        aim=t["angle"],
        fire=t.get("fired", False),
        seat=t["seat"],
    )


def flight(b, blocked, limit, horizon=H):
    points = p.track(b, blocked, horizon, limit)[1:]
    if len(points) < horizon:
        points += [(1.0e6, 1.0e6, -1)] * (horizon - len(points))
    return points


def normsq(v):
    return v[..., 0] ** 2 + v[..., 1] ** 2


def incoming(st, me, paths, blocked):
    ds = np.full(paths.shape[:2], 99.0**2)
    ahead = np.full(len(paths), 99.0**2)
    samples = [[] for _ in range(N)]
    for b in st["shells"]:
        if p.teammates(st, me["seat"], b["owner"]):
            continue
        q = np.array(flight(b, blocked, st["max_bounces"], 2 * N))
        if b["owner"] == me["seat"]:
            q[q[:, 2] == 0, :2] = 1.0e6
        # Only these samples can reach any two-turn endpoint. The extra
        # per-tick data stays inside the SDK for optional mobility queries.
        for i in np.flatnonzero(normsq(q[N:, :2] - xy(me)) <= (2 * p.MOVE_DIST + R + 1e-8) ** 2):
            samples[i].extend(q[N + i, :2])
        # Endpoints from a single turn can be no farther than MOVE_DIST from origin.
        for i, (target, src) in enumerate(((ds, q[:N, :2]), (ahead, q[N:, :2]))):
            nearby = normsq(src - np.array(xy(me))).min()
            if nearby >= (math.sqrt(target.max()) + p.MOVE_DIST) ** 2:
                continue
            if not i:
                np.minimum(ds, normsq(paths - src), out=ds)
            else:
                np.minimum(ahead, normsq(paths[:, -1:, :] - src).min(axis=1), out=ahead)
    return ds, ahead, samples


@lru_cache(maxsize=16)
def _wall_grid(blocked):
    # Convert each strict open interval (left,right) to [nextfloat(left),right).
    # The engine predicate is constant within each resulting cell, even on edges.
    def edges(axis):
        return np.array(sorted({v for rect in blocked.rectangles for v in (
            math.nextafter(rect[axis], math.inf), rect[axis + 2]
        )}))

    xs, ys = edges(0), edges(1)
    grid = np.zeros((len(xs)+1, len(ys)+1), dtype=bool)
    grid[1:, 1:] = [[blocked(x, y) for y in ys] for x in xs]
    return xs, ys, grid


@lru_cache(maxsize=12)
def _rays(x, y, speed, blocked, limit):
    """Batch the 360 paths. Match physics.advance including its add/undo rounding."""
    xs, ys, walls = _wall_grid(blocked)
    dx, dy = np.array([p.vector(a, speed) for a in range(360)]).T.copy() / N
    x, y = np.full(360, x, dtype=float), np.full(360, y, dtype=float)
    count = np.zeros(360, dtype=int)
    q = np.empty((H, 360, 3))
    for points in q:
        x += dx
        bx = walls[xs.searchsorted(x, "right"), ys.searchsorted(y, "right")]
        np.subtract(x, dx, out=x, where=bx)
        np.negative(dx, out=dx, where=bx)
        y += dy
        by = walls[xs.searchsorted(x, "right"), ys.searchsorted(y, "right")]
        np.subtract(y, dy, out=y, where=by)
        np.negative(dy, out=dy, where=by)
        count += bx | by
        points[:, 0], points[:, 1], points[:, 2] = x, y, count
    q[q[:, :, 2] > limit] = (1.0e6, 1.0e6, -1)
    q = q.transpose(1, 0, 2)
    q.setflags(write=False)
    return q


_DRIVE = np.array([p.vector(angle, p.MOVE_DIST) for angle in (None, *range(360))]).T / N


def _paths(start, blocked, others):
    # Within touching range keep the engine's exact hypot and seat ordering.
    if any(math.dist(start, xy(t)) <= p.MOVE_DIST + p.SEP_R + 1e-9 for t in others):
        return np.array([p.path(start, angle, blocked, others)[1:] for angle in (None, *range(360))])
    xs, ys, walls = _wall_grid(blocked)
    x, y = (np.full(len(MOVES), coord, dtype=float) for coord in start)
    dx, dy = _DRIVE
    paths = np.empty((N, len(MOVES), 2))
    for points in paths:
        # As in drive(), reject a blocked component without adding then undoing.
        nx = x + dx
        x = np.where(walls[xs.searchsorted(nx, "right"), ys.searchsorted(y, "right")], x, nx)
        ny = y + dy
        y = np.where(walls[xs.searchsorted(x, "right"), ys.searchsorted(ny, "right")], y, ny)
        points[:, 0], points[:, 1] = x, y
    return paths.transpose(1, 0, 2)


def features(st, seat):
    a = st["tanks"][seat]
    others = sorted(
        (t for s, t in st["tanks"].items() if s != seat and t["alive"]),
        key=lambda t: math.dist(xy(t), xy(a)),
    )
    opponents = [t for t in others if not p.teammates(st, seat, t["seat"])]
    b = opponents[0]
    me = tank(a)
    speed = p.shell_speed(st)
    arena = p.arena_obstacles(st)
    paths = _paths(xy(a), arena.tank_blocked, others)
    ds, ahead, samples = incoming(st, me, paths, arena.shell_blocked)
    hits = ds < R * R
    old = np.where(hits.any(axis=1), hits.argmax(axis=1) + 1, 0)
    gap = np.sqrt(ds.min(axis=1))
    moves = [
        dict(
            move=i - 1,
            x=x,
            y=y,
            travel=math.dist(xy(a), (x, y)),
            dist=math.dist(xy(b), (x, y)),
            oldHit=int(old[i]),
            gap=gap[i],
            nextGap=math.sqrt(ahead[i]),
        )
        for i, (x, y) in enumerate(paths[:, -1])
    ]
    q = _rays(*xy(a), speed, arena.shell_blocked, st["max_bounces"])

    def first(mask):
        return np.where(mask.any(axis=1), mask.argmax(axis=1) + 1, 0).tolist()

    wall = first(q[:, :, 2] > 0)
    ray_ids = np.arange(360)

    def reflections(ticks):
        return np.where(ticks, q[ray_ids, np.array(ticks) - 1, 2], 0).astype(int).tolist()

    def target(t):
        other = tank(t)
        v = other["vx"], other["vy"]
        direction = p.bearing(*v) if any(v) else None
        blockers = [a] + [o for o in others if o is not t]
        lead = np.array(
            p.path(xy(t), direction, arena.tank_blocked, blockers, steps=H)[1:]
        )
        still = normsq(q[:, :, :2] - xy(t))
        moving = normsq(q[:, :, :2] - lead)
        hit = first(still < R * R)
        future = first(moving < R * R)
        bounce, lead_bounce = reflections(hit), reflections(future)
        shots = [
            dict(
                aim=i,
                hit=hit[i],
                leadHit=future[i],
                bounces=bounce[i],
                leadBounces=lead_bounce[i],
                miss=math.sqrt(still[i].min()),
                leadMiss=math.sqrt(moving[i].min()),
                wall=wall[i],
            )
            for i in range(360)
        ]
        return dict(
            enemy=other,
            shots=shots,
            distance=math.dist(xy(a), xy(t)),
            bearing=p.bearing(t["x"] - a["x"], t["y"] - a["y"]),
            clear=not prompts._screened(a, t, st["walls"]),
        )

    # Cull ticks outside the maximum swept radius; use matching ticks, not path crossings.
    close = (q[:, :N, 2] > 0) & (
        normsq(q[:, :N, :2] - xy(a)) < (R + p.MOVE_DIST + 1.0e-8) ** 2
    )
    unsafe = [[] for _ in range(360)]
    for aim in np.flatnonzero(close.any(axis=1)):
        take = close[aim]
        d = normsq(paths[:, take, :] - q[aim, :N, :2][take])
        unsafe[aim] = MOVES[(d < R * R).any(axis=1)].tolist()
    return dict(
        turn=st["turn"] + 1,
        maxTurns=st["max_turns"],
        steps=N,
        shotTurns=H // N,
        moveSpeed=p.MOVE_DIST,
        tankRadius=p.TANK_R,
        shellRadius=p.SHELL_R,
        hitRadius=R,
        maxBounces=st["max_bounces"],
        memory={},
        future=samples,
        speed=speed,
        width=st["width"],
        height=st["height"],
        me=me,
        allies=[tank(t) for t in others if p.teammates(st, seat, t["seat"])],
        bullets=st["shells"],
        walls=st["walls"],
        moves=moves,
        unsafe=unsafe,
        targets=[target(t) for t in opponents],
    )
