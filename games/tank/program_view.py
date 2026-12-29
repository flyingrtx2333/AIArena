"""Read-only geometry for the programming event. Reuse the live fixed-step engine."""

import math
from functools import lru_cache

import numpy as np
from games.tank import physics as p, prompts

N = p.STEPS
H = 2 * N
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


def flight(b, blocked, limit):
    points = p.track(b, blocked, H, limit)[1 : H + 1]
    if len(points) < H:
        points += [(1.0e6, 1.0e6, -1)] * (H - len(points))
    return points


def normsq(v):
    return v[..., 0] ** 2 + v[..., 1] ** 2


def incoming(st, me, paths, blocked):
    ds = np.full(paths.shape[:2], 99.0**2)
    ahead = np.full(len(paths), 99.0**2)
    for b in st["shells"]:
        if p.teammates(st, me["seat"], b["owner"]):
            continue
        q = np.array(flight(b, blocked, st["max_bounces"]))
        if b["owner"] == me["seat"]:
            q[q[:, 2] == 0, :2] = 1.0e6
        # Endpoints from a single turn can be no farther than MOVE_DIST from origin.
        for i, (target, src) in enumerate(((ds, q[:N, :2]), (ahead, q[N:, :2]))):
            nearby = normsq(src - np.array(xy(me))).min()
            if nearby >= (math.sqrt(target.max()) + p.MOVE_DIST) ** 2:
                continue
            if not i:
                np.minimum(ds, normsq(paths - src), out=ds)
            else:
                np.minimum(ahead, normsq(paths[:, -1:, :] - src).min(axis=1), out=ahead)
    return ds, ahead


# One turn of eight launch sites plus slack for the order of concurrent seats.
# Only static ballistics are reusable. Recheck every tank and incoming shell.
@lru_cache(maxsize=12)
def _rays(x, y, speed, blocked, limit):
    rays = []
    for aim in range(360):
        vx, vy = p.vector(aim, speed)
        rays.append(
            flight(
                dict(x=x, y=y, vx=vx, vy=vy, bounces=0),
                blocked,
                limit,
            )
        )
    q = np.array(rays)
    q.setflags(write=False)
    return q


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
    paths = np.array(
        [
            p.path(xy(a), None if angle < 0 else angle, arena.tank_blocked, others)[
                1:
            ]
            for angle in range(-1, 360)
        ]
    )
    ds, ahead = incoming(st, me, paths, arena.shell_blocked)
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
        shots = [
            dict(
                aim=i,
                hit=hit[i],
                leadHit=future[i],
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
