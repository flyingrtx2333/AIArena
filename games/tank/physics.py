"""Identical axis order, radii and time steps for prediction and live play."""

import math
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache

STEPS = 80
MOVE_DIST = 0.85
SHELL_SPEED = 2.6
MAX_SHELL_SPEED = 4.6
MAX_BOUNCES = 10
TANK_R = 0.23
SHELL_R = 0.055
HIT_R = 0.265
SEP_R = 0.46


def teammates(st, a, b):
    teams = st.get("teams")
    return bool(teams and a != b and teams[a] == teams[b])


def shell_speed(st, ahead=0):
    """Muzzle speed for the next decision. In-flight shells keep their velocity."""
    base = st.get("shell_speed", 2.0)
    if "accelerate_after" not in st:
        return base
    steps = max(0, st["turn"] + ahead + 1 - st["accelerate_after"])
    return min(st["speed_cap"], round(base + steps * st["speed_step"], 2))


def reach(st, turns=1):
    return turns * (shell_speed(st) + MOVE_DIST) + HIT_R


def vector(angle, speed):
    if angle is None:
        return 0.0, 0.0
    rad = math.radians(angle)
    return math.cos(rad) * speed, math.sin(rad) * speed


def contact_time(tick, tank0, tank1, shot0, shot1):
    """Refine a confirmed hit within one linear step, in relative coordinates."""
    # A bounce reverses an axis at the step boundary and can arm an own
    # shell. Never extrapolate that contact backwards through the wall.
    if shot0[2] != shot1[2]:
        return tick
    x, y = shot0[0] - tank0[0], shot0[1] - tank0[1]
    dx, dy = shot1[0] - tank1[0] - x, shot1[1] - tank1[1] - y
    # First intersection of |(x,y) + t*(dx,dy)| with the hit circle.
    c = x * x + y * y - HIT_R * HIT_R
    if c <= 0:
        return tick - 1
    approach = -(x * dx + y * dy)
    disc = approach * approach - (dx * dx + dy * dy) * c
    fraction = c / (approach + math.sqrt(max(0.0, disc)))
    # Mirrored trajectories must tie despite trigonometric roundoff.
    return round(tick - 1 + min(1.0, fraction), 6)


@dataclass(frozen=True)
class PhysicsContext:
    tank_blocked: Callable[[float, float], bool]
    shell_blocked: Callable[[float, float], bool]


def arena_obstacles(st):
    # Snapshot mutable replay walls once before handing work to seat threads.
    return _arena(tuple(map(tuple, st["walls"])))


@lru_cache(maxsize=32)
def _arena(walls):
    return PhysicsContext(obstacles(walls, TANK_R), obstacles(walls, SHELL_R))


def obstacles(walls, radius):
    """Bucket expanded wall rectangles by tile; preserve strict edge comparisons."""
    tiles = defaultdict(list)
    rectangles = []
    for a, b, c, d in walls:
        left, right = min(a, c) - radius, max(a, c) + radius
        top, bottom = min(b, d) - radius, max(b, d) + radius
        rectangles.append((left, top, right, bottom))
        for i in range(math.floor(left), math.floor(right) + 1):
            for j in range(math.floor(top), math.floor(bottom) + 1):
                tiles[i, j].append((left, top, right, bottom))

    def blocked(x, y):
        for left, top, right, bottom in tiles.get((math.floor(x), math.floor(y)), ()):
            if left < x < right and top < y < bottom:
                return True
        return False

    blocked.rectangles = tuple(rectangles)
    return blocked


def drive(x, y, dx, dy, blocked, others):
    for axis in (0, 1):
        nx, ny = (x + dx, y) if axis == 0 else (x, y + dy)
        if blocked(nx, ny):
            continue
        for other in others:
            if other["alive"] and math.hypot(nx - other["x"], ny - other["y"]) < SEP_R:
                break
        else:
            x, y = nx, ny
    return x, y


def advance(b, blocked, max_bounces=None):
    """Return False on the terminating impact, before testing tank contact."""
    reflected = False
    for axis in ("x", "y"):
        speed = "v" + axis
        delta = b[speed] / STEPS
        b[axis] += delta
        if blocked(b["x"], b["y"]):
            b[axis] -= delta
            # A simultaneous corner strike counts once. Legacy frames keep
            # their original per-axis tally and unlimited reflections.
            if not reflected or max_bounces is None:
                if max_bounces is not None and b["bounces"] >= max_bounces:
                    return False
                b["bounces"] += 1
                reflected = True
            b[speed] *= -1
    return True


@lru_cache(maxsize=1024)
def _flight(blocked, limit, x, y, vx, vy, bounces):
    # Reuse an airborne shell's tail on the next public frame. The wall
    # index, bounce budget and actual velocity are all part of the key.
    b = {"x": x, "y": y, "vx": vx, "vy": vy, "bounces": bounces}
    pts = []
    for _ in range(STEPS):
        if not advance(b, blocked, limit):
            break
        pts.append((b["x"], b["y"], b["bounces"]))
    return tuple(pts), b["vx"], b["vy"]


def track(shell, blocked, horizon, limit):
    pts = [(shell["x"], shell["y"], shell["bounces"])]
    vx, vy = shell["vx"], shell["vy"]
    while horizon > 0:
        x, y, bounces = pts[-1]
        segment, vx, vy = _flight(blocked, limit, x, y, vx, vy, bounces)
        pts.extend(segment[:horizon])
        if len(segment) < STEPS:
            break
        horizon -= STEPS
    return pts


def _open(x, y):
    return False


def _path_obstacles(x, y, dx, dy, blocked, others):
    # Axis slides can only shorten each component of the displacement.
    # Keep the full drive order and round the swept box outwards.
    left, right = min(x, x + dx) - 1e-9, max(x, x + dx) + 1e-9
    top, bottom = min(y, y + dy) - 1e-9, max(y, y + dy) + 1e-9
    nearby = [
        t for t in others if t["alive"] and left - SEP_R <= t["x"] <= right + SEP_R
        and top - SEP_R <= t["y"] <= bottom + SEP_R
    ]
    rectangles = getattr(blocked, "rectangles", None)
    if rectangles is not None:
        for a, b, c, d in rectangles:
            if a <= right and b <= bottom and c >= left and d >= top:
                break
        else:
            blocked = _open
    return blocked, nearby


def path(start, angle, blocked, others, *, steps=STEPS):
    dx, dy = vector(angle, MOVE_DIST)
    x, y = start
    dx, dy = dx / STEPS, dy / STEPS
    blocked, others = _path_obstacles(x, y, dx * steps, dy * steps, blocked, others)
    points = [start]
    for _ in range(steps):
        x, y = drive(x, y, dx, dy, blocked, others)
        points.append((x, y))
    return points


MISS = STEPS + 1
# Also a conservative bound for older, slower shells.
MAX_CLOSING_SPEED = (MAX_SHELL_SPEED + MOVE_DIST) / STEPS


def hit_tick(path, pts, own, offset=0, *, first=1, last=STEPS):
    end = min(last, STEPS, len(pts) - 1 - offset)
    if end < 1 or (own and not pts[offset + end][2]):
        return MISS
    # Even a head-on approach cannot close the gap faster than this.
    # Wall bounces and sliding only reduce the displacement in a tick.
    i = first
    while i <= end:
        bx, by, bounces = pts[offset + i]
        x, y = path[i]
        d = math.hypot(bx - x, by - y)
        if d < HIT_R and (not own or bounces):
            return i
        i += max(1, int((d - HIT_R) / MAX_CLOSING_SPEED))
    return MISS


def bearing(dx, dy):
    return round(math.degrees(math.atan2(dy, dx))) % 360


def heading(angle):
    return (
        "原地"
        if angle is None
        else ("右", "右下", "下", "左下", "左", "左上", "上", "右上")[
            int((angle + 22.5) // 45) % 8
        ]
    )
