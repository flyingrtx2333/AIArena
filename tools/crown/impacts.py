"""Ballistic debris and projectiles. Tick times belong to the authoritative replay."""

from collections import defaultdict
from math import atan2, cos, degrees, hypot, pi, sin
from random import Random

LUMEN = {
    "steel": (48, 10, 1.35),
    "hex": (2.4, 16, 62),
    "life": (4, 41, 20),
    "ash": (6.5, 1.65, 0.31),
    "ivory": (5.3, 9.6, 13.3),
    "copper": (13.0, 4.35, 1.3),
    "blood": (10.8, 0.51, 0.097),
    "petal": (0.36, 0.039, 0.008),
}
FRACTION = 12  # rendered frames per 250ms tick


def streak(point, vector, length, width):
    dx, dy, dz = vector
    return [
        *(v * 100 for v in point),
        0,
        degrees(atan2(dz, hypot(dx, dy))),
        degrees(atan2(dy, dx)),
        length,
        width,
        width,
    ]


def sword_trails(match):
    """Two tapered lines travel along the actual cutting edge. Each sample
    looks back ~105 ms, including when the spectator scrubs in reverse.
    """
    for hit in match.get("edges", []):
        shade = {8: "blood", 4: "ivory"}.get(hit["a"], "copper")
        for radius, width, count in [(0.972, 0.029, 5), (0.869, 0.012, 4)]:
            points = [
                [a + (b - a) * radius for a, b in zip(edge[:3], edge[3:])]
                for edge in hit["edge"]
            ]
            for j in range(count):
                path = []
                for k in range(1, len(points) - j):
                    a, b = points[k - 1 : k + 1]
                    v = [y - x for x, y in zip(a, b)]
                    length = hypot(*v)
                    taper = (1 - j / count) ** 1.28
                    width_at = width * taper * min(1, max(0, (length - 0.058) / 0.36))
                    midpoint = [(x + y) * 0.5 for x, y in zip(a, b)]
                    path.append(
                        (
                            hit["first"] + k + j,
                            streak(midpoint, v, length * 1.18, width_at),
                        )
                    )
                if path:
                    yield shade, path


def king_sweeps(match):
    """The king's extra hits reach 3.6 m. Show one pressure front per blow."""
    victims = defaultdict(set)
    for event in match["events"]:
        if event["kind"] == "hit" and event["a"] == 8 and event["b"] >= 0:
            victims[event["t"]].add(event["b"])
    for t, targets in victims.items():
        if len(targets) < 2:
            continue
        frame = match["frames"][t]
        x, y, yaw = frame.get("blocking", frame["units"])[8][:3]
        tick = t * FRACTION
        count = 48
        step = 2 * pi / count
        for i in range(count):
            a = yaw * pi / 180 + i * step
            dx, dy = cos(a), sin(a)
            h = 0.5 + 0.5 * sin(i * 13.3 + t)
            front = []
            for j in range(1, 12):
                u = j / 12
                r = 0.32 + 3.28 * (1 - (1 - u) ** 1.6) - 0.13 * h
                fade = sin(pi * u)
                p = (x + r * dx, y + r * dy, 0.085 + 0.13 * h * fade)
                front.append(
                    (
                        tick - 5 + j,
                        streak(
                            p,
                            (-dy, dx, 0.12 * cos(i * 4.1)),
                            step * r * (0.68 + h * 0.63),
                            (0.013 + 0.027 * h) * fade,
                        ),
                    )
                )
            yield "copper" if i % 5 == 0 else "blood", front
            # Skip alternate stones, lifting sparks as the front passes each one.
            if i % 2:
                continue
            path = []
            for j in range(15):
                u = j / 48
                r = 1.93 + 2.15 * u
                vz = 1.35 + h * 2.2
                z = 0.078 + u * (vz - 4.905 * u)
                if z <= 0.035:
                    break
                path.append(
                    (
                        tick - 1 + j,
                        streak(
                            (x + r * dx, y + r * dy, z),
                            (dx * 2.15, dy * 2.15, vz - 9.81 * u),
                            0.22 * (1 - j / 15),
                            0.015 * (1 - j / 15),
                        ),
                    )
                )
            yield "steel", path


def tracks(match):
    """Pool non-overlapping tracks, keeping cuts and individual pulses seekable."""
    paths = defaultdict(list)
    rng = Random(match["seed"])
    rand = rng.uniform
    frames = match["frames"]

    def loc(t, i):
        f = frames[max(0, min(t, len(frames) - 1))]
        return f.get("blocking", f["units"])[i]

    def add(color, points):
        if not points:
            return
        start, first = points[0]
        end, last = points[-1]
        keys = [
            (start - 1, first[:6] + [0, 0, 0]),
            *points,
            (end + 1, last[:6] + [0, 0, 0]),
        ]
        paths[color].append(keys)

    for e in match["events"]:
        if e["kind"] not in ("hit", "heal"):
            continue
        a, b, t = e["a"], e["b"], e["t"]
        if a < 0 or b < 0:
            continue
        x, y = loc(t, b)[:2]
        cx, cy = loc(t - 1, a)[:2]
        d = max(0.1, hypot(cx - x, cy - y))
        ux, uy = (cx - x) / d, (cy - y) / d
        contact = 0.445 if b == 8 else 0.263
        x += ux * contact
        y += uy * contact
        z = (
            rand(1.21, 1.66)
            if b == 8
            else rand(0.61, 0.92)
            if b == 6
            else rand(0.93, 1.39)
        )
        color = "life" if e["kind"] == "heal" else "hex" if a == 1 else "steel"
        tick = t * FRACTION
        if a in (1, 2, 3) and d > 1.42:
            # The hand releases before the damage event. Always arrive on the correct tick.
            travel = 10 if d > 5 else 8
            cx -= 0.57 * ux + 0.24 * uy
            cy -= 0.57 * uy - 0.24 * ux
            h = 1.48 if a == 3 else 1.94
            for j in range(1 if a == 3 else 4):
                path = []
                for k in range(travel + 1):
                    u = k / travel
                    phi = 2 * pi * u + j * 2.1
                    r = 0.095 * sin(pi * u) if j else 0
                    p = (
                        cx + (x - cx) * u - uy * r * cos(phi),
                        cy + (y - cy) * u + ux * r * cos(phi),
                        h + (z - h) * u + 0.44 * u * (1 - u) + r * sin(phi),
                    )
                    path.append(
                        (
                            tick - travel + k,
                            streak(
                                p,
                                (x - cx, y - cy, z - h + 0.44 * (1 - 2 * u)),
                                0.69 if a == 3 else 0.215 if not j else 0.12,
                                0.012 if a == 3 else 0.041 if not j else 0.012,
                            ),
                        )
                    )
                add(color, path)
        # Collisions leave a short shower of hot chips. Their tails align with the velocity.
        healing = e["kind"] == "heal"
        for j in range(18 if a == 8 or b == 8 else 12):
            angle = rand(-pi, pi)
            speed = rand(0.6, 3.9 if a == 8 else 3.1)
            dx, dy = (cos(angle) + ux * 0.37) * speed, (sin(angle) + uy * 0.37) * speed
            vz = rand(-1.45, 3.96)
            duration = rng.randint(10, 24)
            sx, sy = x + rand(-0.063, 0.063), y + rand(-0.063, 0.063)
            if healing:
                dx *= 0.27
                dy *= 0.27
                vz = rand(0.94, 2.75)
            gravity = 1.1 if healing else 9.81
            width = rand(0.004, 0.014)
            path = []
            for k in range(duration):
                u = k / 48
                p = (sx + dx * u, sy + dy * u, z + vz * u - 0.5 * gravity * u * u)
                if p[2] < 0.025:
                    break
                v = (dx, dy, vz - gravity * u)
                fade = 1 - k / duration
                path.append(
                    (
                        tick + k,
                        streak(
                            p, v, (0.016 + hypot(*v) * 0.034) * fade, width * fade**0.6
                        ),
                    )
                )
            add(color, path)
        for k in range(3):
            v = (rand(-1, 1), rand(-1, 1), rand(-0.34, 0.34))
            add(
                color,
                [
                    (tick, streak((x, y, z), v, 0.44, 0.043)),
                    (tick + 2, streak((x, y, z), v, 0.16, 0.017)),
                ],
            )
    for shade, path in king_sweeps(match):
        add(shade, path)
    for shade, path in sword_trails(match):
        add(shade, path)
    # Broad, tumbling maple leaves drift in front of the pillars and through
    # the backlight. Use a separate random stream to keep the spark field stable.
    wind = Random(201)
    for _ in range(64 if match.get("fires") else 0):
        x, y = wind.choice(
            [
                (23, -5),
                (29, -2),
                (20, 8),
                (31, 15),
                (37, 26),
                (44, 12),
                (56, 17),
                (65, 19),
            ]
        )
        start = -wind.randrange(144)
        while start < len(frames) * FRACTION:
            dx, dy = wind.uniform(-5, 3), wind.uniform(-4, 4)
            r = wind.uniform(0.036, 0.082)
            path = []
            for k in range(0, 169, 6):
                u = k / 168
                a = u * 12 + dx
                p = (
                    x + dx + u * 3.4 + cos(a) * 0.51,
                    y + dy + sin(a) * 0.47,
                    5.1 * (1 - u) + 0.18 * sin(u * 17) ** 2,
                )
                row = streak(p, (cos(a), sin(a), sin(2 * a)), r * 1.5, r * 0.84)
                row[-1] = 0.005
                path.append((start + k, row))
            add("petal", path)
            start += wind.randrange(184, 228)
    # Light wind carries the brazier embers across the nave. No camera-space sprites.
    for x, y in match.get("fires", []):
        for _ in range(5):
            start = -rng.randrange(148)
            while start < len(frames) * FRACTION:
                path = []
                drift = rand(-0.74, 1.53)
                dx, dy = rand(-0.27, 0.27), rand(-0.27, 0.27)
                height = rand(1.1, 3.6)
                diameter = rand(0.006, 0.021)
                for k in range(0, 145, 12):
                    u = k / 144
                    size = diameter * sin(pi * u)
                    p = (
                        x + dx + u * (drift + sin(4 * u) * 0.52),
                        y + dy + u * cos(3 * u + drift),
                        1.64 + height * u,
                    )
                    path.append(
                        (start + k, streak(p, (drift, 0, height), size * 1.9, size))
                    )
                add("ash", path)
                start += rng.randint(152, 208)
    for color, items in paths.items():
        pool = []
        for keys in sorted(items, key=lambda k: k[0][0]):
            seq = next((p for p in pool if p[-1][0] < keys[0][0]), None)
            if seq is None:
                seq = []
                pool.append(seq)
            seq.extend(keys)
        for keys in pool:
            yield color, keys


def sample_keys(keys, study):
    if not study:
        return [(t / FRACTION, row) for t, row in keys]
    by_frame = dict(keys)
    return [
        (i + k / FRACTION, by_frame.get(t * FRACTION + k, [0] * 9))
        for i, t in enumerate(study)
        for k in range(FRACTION)
    ]
