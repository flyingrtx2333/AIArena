"""Calculate camera rails for the replay and the matching HTML overlay."""

import hashlib
import json
import sys
from math import atan2, cos, degrees, hypot, radians, sin
from pathlib import Path

# Editorial camera marks for the first recorded match only. Each marks a
# simulation tick, subject(s), horizontal camera offset and lens height.
FIRE = [
    (23.1, -5.55),
    (31.9, -5.55),
    (20.6, 0.3),
    (34.5, 0.3),
    (22.2, 7.9),
    (32.65, 9.6),
    (22, 17.2),
    (32.6, 27.4),
    (37, 19.86),
    (46, 20),
    (40, 10.65),
    (48, 27.75),
    (54, 13.15),
    (63, 23.3),
    (68, 14.55),
    (68, 22.65),
]

FIRST = [
    (0, [0, 1, 4, 5], 6.65, 1.38, 1.97, 1.18, 62),
    (16, [0, 1, 2], -5.03, -0.71, 1.17, 1.67, 63),
    (28, [1, 2, 3, 4], 4.83, 0.45, 5.9, 3.75, 77),
    (40, [4, 6], 0.56, -3.97, 0.85, 1.38, 67),
    (53, [0, 7], 0.84, 3.45, 1.44, 0.87, 67),
    (61, [1, 3], -5.12, -1.4, 1.32, 1.86, 56),
    (77, [2, 4, 5], -5.45, 0.88, 3.85, 2.48, 74),
    (91, [4, 5], 1.62, 4.85, 1.58, 1.04, 71),
    (101, [4, 8], 4.05, 2.68, 1.29, 0.73, 73),
    (107, [4, 8], -3.15, -2.16, 0.88, 1.71, 82),
    (114, [2, 5, 8], 0.12, 4.93, 5.04, 3.93, 73),
    (120, [5, 8], 4.74, 1.23, 1.16, 1.78, 72),
    # Rise clear of the king's crown and the blue rim lamp for the three-way hit.
    (127, [0, 4, 5, 8], 0.7, 3.16, 7.0, 8.15, 79),
    (133, [4, 8], -3.35, -1.93, 1.8, 1.21, 83),
    (139, [4, 0, 8], 4.35, 3.4, 1.13, 1.94, 74),
    (148, [0, 5], 4.23, 1.85, 1.54, 2.64, 69),
    (159, [0, 1, 3], 0.91, -5.81, 1.96, 2.37, 69),
    (173, [0, 1, 2], 0.38, 4.52, 3.21, 1.47, 67),
    (186, [0, 1], 4.44, 1.4, 2.05, 1.34, 61),
    (198, [2, 3], -4.5, 1.2, 1.31, 1.74, 65),
    (212, [0, 1], -4.5, 0.4, 1.61, 2.22, 68),
    (227, [0, 5], 4.55, -1.95, 1.38, 2.18, 66),
]


def premiere(g):
    if g["seed"] != 12631 or len(g["frames"]) != 240 or not g.get("models"):
        return False
    # A different model run can have the same seed and duration.
    poses = json.dumps(
        [f["units"] for f in g["frames"]], separators=(",", ":")
    ).encode()
    return (
        hashlib.sha256(poses).hexdigest()
        == "a1010f3b2147bed11c710efbf260937ab2ce74a619c8e596d9b57175cf43317a"
    )


def ease(t):
    t = min(max(t, 0), 1)
    return t * t * (3 - 2 * t)


def stage(g):
    """Leave the simulation positions intact. Separate actors on the same nav point."""
    g["fires"] = FIRE
    first = premiere(g)
    if first:
        g["performance"] = "sanctuary-2"
    else:
        g.pop("performance", None)
    # Start tick, arrival tick, exit tick, mark, facing. Keep the fallen at the mark.
    marks = {
        8: (96, 102, None, 27.5, -3.36, 90),
        4: (97, 104, None, 26.47, -1.83, -56),
        5: (99, 111, 152, 27.78, -1.41, -98),
        0: (122, 132, 149, 29.02, -1.81, -134),
        2: (97, 109, 149, 26.42, 2.04, -80),
        1: (113, 123, 149, 27.7, 3.27, -92),
        3: (122, 132, 144, 29.14, 3.16, -104),
    }
    # Each fighter recovers to a different range and circles before closing.
    # At the time of a cut the attacker's blade, rather than their feet,
    # reaches the opponent. Keep the other lanes open for the next attack.
    contacts = {
        i: sorted(
            {
                e["t"]
                for e in g["events"]
                if e["kind"] == "hit" and e["a"] == i and 100 <= e["t"] <= 144
            }
        )
        for i in (0, 4, 5, 8)
    }
    for t, f in enumerate(g["frames"]):
        stage = [p[:3] for p in f["units"]]
        if first:
            moment = min(t, 144)
            k = moment - 102
            king_x = 27.5 + 0.48 * sin(k * 0.235)
            king_y = -3.54 + 0.39 * sin(k * 0.158)
            for i, (start, stop, leave, mx, my, face) in marks.items():
                weight = ease((t - start) / (stop - start))
                if leave:
                    weight *= 1 - ease((t - leave) / 6)
                if not weight:
                    continue
                if i == 8:
                    mx, my = king_x, king_y
                    face = (
                        90
                        + 20 * sin(k * 0.295)
                        + 32 * ease((128 - t) / 13)
                        + 14 * ease((108 - t) / 6)
                    )
                elif i in (0, 4, 5):
                    theta, near, far = {
                        4: (139 + 18 * sin(k * 0.295), 1.87, 2.98),
                        5: (87 + 15 * sin(k * 0.295), 1.79, 2.64),
                        0: (35 + 10 * sin(k * 0.225), 2.06, 2.81),
                    }[i]
                    phase = min(abs(moment - s) for s in contacts[i])
                    radius = near + (far - near) * ease(phase / 2.65)
                    if t >= 144 and i == 4:
                        radius = 2.25
                    if i == 5 and t >= 144:
                        theta = 87 - 28 * ease((t - 144) / 5)
                        radius = 2.02
                    mx = king_x + radius * cos(radians(theta))
                    my = king_y + radius * sin(radians(theta))
                    face = theta - 180
                x, y, yaw = stage[i]
                turn = (face - yaw + 180) % 360 - 180
                if i == 5 and t >= 146:
                    mx -= 0.61 * ease((t - 146) / 3)
                    # Follow the departing crown after the first betrayal.
                    face = degrees(atan2(stage[0][1] - my, stage[0][0] - mx))
                    turn = (face - yaw + 180) % 360 - 180
                stage[i] = [
                    x + (mx - x) * weight,
                    y + (my - y) * weight,
                    yaw + turn * weight,
                ]
        for _ in range(3):
            for i, a in enumerate(stage[:6]):
                if not f["units"][i][3]:
                    continue
                for j, b in enumerate(stage[:i]):
                    if not f["units"][j][3]:
                        continue
                    dx = a[0] - b[0]
                    dy = a[1] - b[1]
                    norm = hypot(dx, dy)
                    if norm >= 0.87:
                        continue
                    if norm < 0.001:
                        dy, norm = 0.001, 0.001
                    offset = (0.87 - norm) / norm / 2
                    a[0] += dx * offset
                    a[1] += dy * offset
                    b[0] -= dx * offset
                    b[1] -= dy * offset
        f["blocking"] = [[round(v, 4) for v in p] for p in stage]
        if f["holder"] is None and f["drop"] and first and t == 144:
            f["relic"] = [28.25, -2.37]
    # Smooth heading through tight corners and staggered stops. Never change the
    # game coordinates used for navigation, targeting, damage or forensic replay.
    frames = g["frames"]
    for i in range(len(frames[0]["units"])):
        poses = [f["blocking"][i][:] for f in frames]
        for k, (x, y, a) in enumerate(poses):
            if k:
                poses[k][2] = poses[k - 1][2] + (a - poses[k - 1][2] + 180) % 360 - 180
        for k, f in enumerate(frames):

            def at(j, axis, k=k, poses=poses):
                return poses[max(0, min(k + j, len(poses) - 1))][axis]

            for axis in range(3):
                w = 0.27 if axis == 2 else 0.19
                f["blocking"][i][axis] = round(
                    w * (at(-1, axis) + at(1, axis)) + (1 - 2 * w) * at(0, axis), 4
                )
    return direct(g)


def direct(g):
    frames = g["frames"]
    shots = FIRST if premiere(g) else []
    if not shots:
        for i in range(0, len(frames), 16):
            f = frames[i]
            subject = f["holder"]
            if subject is None:
                subject = next((j for j, u in enumerate(f["units"][:6]) if u[3]), 0)
            x, y, _r, *_ = f["units"][subject]
            shots.append(
                (i, [subject], 4 if x > 32 else 1, 1 if x > 32 else 5, 3.5, 4, 74)
            )
    for index, (start, ids, dx, dy, low, high, fov) in enumerate(shots):
        stop = shots[index + 1][0] if index + 1 < len(shots) else len(frames)
        for t in range(start, stop):
            frame = frames[t]
            v = (t - start) / (stop - start)

            def avg(axis, t=t, ids=ids):
                samples = [
                    frames[j].get("blocking", frames[j]["units"])[i][axis]
                    for j in range(max(0, t - 2), min(len(frames), t + 3))
                    for i in ids
                ]
                return sum(samples) / len(samples)

            angle = (v - 0.5) * (
                (0.38 if start == 107 else 0.63)
                if start in (107, 120, 133)
                else 0.36
                if start in (40, 53, 101, 114, 127, 139)
                else 0.18
            )
            x = dx * cos(angle) - dy * sin(angle)
            y = dy * cos(angle) + dx * sin(angle)
            z = low + (high - low) * v
            target = 1.77 if 91 <= start <= 144 and start != 127 else 1.13
            if start in (40, 53, 101, 107, 114, 120, 127, 133, 139):
                hits = [
                    e["t"] for e in g["events"] if e["kind"] == "hit" and e["a"] in ids
                ]
                phase = min((abs(t - h) for h in hits), default=10)
                push = 1.045 - 0.121 * ease(1 - phase / 2.15)
                x *= push
                y *= push
                z -= 0.115 * ease(1 - phase / 1.35)
                if start in (107, 133):
                    target += 0.19 * sin(v * 3.14159)
            if "blocking" in frame:
                frame["focus"] = round(100 * hypot(x, y, target - z))
            frame["cam"] = [
                round(n, 4)
                for n in [
                    avg(0) + x,
                    avg(1) + y,
                    z,
                    0,
                    degrees(atan2(target - z, hypot(x, y))),
                    degrees(atan2(-y, -x)),
                    fov,
                    index,
                ]
            ]
    return g


if __name__ == "__main__":
    data = stage(json.loads(Path(sys.argv[1]).read_text()))
    Path(sys.argv[2]).write_text(
        json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    )
