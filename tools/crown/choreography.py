"""Sample the recorded combat timeline into continuous skeletal animation at 48 fps."""

import json
import sys
from pathlib import Path

import numpy as np
from armory import SCALE, SHAPES, equip
from duel import perform, running_stride
from forge import unit
from rig import GLB
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as R
from scipy.spatial.transform import Slerp

FPS = 48


def xyz(x, y, z):
    return np.stack(np.broadcast_arrays(x, y, z), axis=-1)


def align(src, dst):
    u, v = unit(src), unit(dst)
    return R.from_quat(
        unit(np.column_stack([np.cross(u, v), 1 + np.sum(u * v, axis=-1)]))
    )


def solve(bind, q, rot, base, tip, anchor, pole):
    """Analytic two-link IK with a world-space elbow or knee hint."""
    a, b, c = base, base - 1, base - 2
    upper = bind[b] - bind[a]
    lower = bind[c] - bind[b]
    l, r = np.linalg.norm(upper), np.linalg.norm(lower)
    delta = tip - anchor
    D = np.clip(
        np.linalg.norm(delta, axis=1, keepdims=True), abs(l - r) + 0.002, l + r - 0.0018
    )
    v = unit(delta)
    proj = (l * l - r * r + D * D) / (2 * D)
    height = np.sqrt(np.maximum(l * l - proj * proj, 0))
    knee = (
        anchor
        + proj * v
        + height * unit(pole - v * np.sum(v * pole, axis=1, keepdims=True))
    )
    end = anchor + v * D
    rot[a] = align(upper, knee - anchor) * q[a]
    rot[b] = align(lower, end - knee) * q[b]
    return end


def windows(match, i, t):
    # Wind-up, contact, follow-through, release. Cleave victims share one attack.
    wind = np.zeros_like(t)
    contact = wind.copy()
    follow = wind.copy()
    hit = wind.copy()
    swing = wind.copy()
    last = None
    for e in match["events"]:
        if e["kind"] not in ("hit", "heal", "curse", "poison"):
            continue
        u = t - e["t"] * match["step"]
        if e["kind"] == "hit" and e["b"] == i or e["kind"] == "poison" and e["a"] == i:
            hit += np.interp(u, [-0.02, 0.07, 0.20, 0.48], [0, 1, 0.53, 0])
        if e["a"] != i or e["t"] == last or e["kind"] == "poison":
            continue
        last = e["t"]
        key = match["frames"][e["t"]]["units"][i][4]
        lead = 0.72 if i == 8 else 0.46
        u = u + (0.17 if i in (1, 2, 3) and e["kind"] in ("hit", "heal") else 0)
        knots = [
            -lead,
            -lead * 0.52,
            -0.148 if i == 8 else -0.115,
            0,
            0.184,
            0.34,
            0.63,
        ]
        spline = PchipInterpolator(
            knots,
            np.array(
                [
                    [0, 1, 0.71, 0, 0, 0, 0],
                    [0, 0, 0.18, 1, 0.2, 0.04, 0],
                    [0, 0, 0, 0, 0.96, 0.85, 0],
                ]
            ),
            axis=1,
        )
        w, c, f = spline(u.clip(knots[0], knots[-1]))
        wind += w
        contact += c
        follow += f
        if key == "slash" or i == 8 and (e["t"] // 7) % 2 == 0:
            swing += w + c + f
    return wind, contact, follow, np.minimum(1, hit), np.minimum(swing, 1)


def animate(g, i, match, ribs):
    step = match["step"]
    poses = [f["units"][i] for f in match["frames"]]
    count = round(len(poses) * step * FPS)
    t = np.arange(count + 1) / FPS
    pos = np.array([p[:2] for p in poses]) / SCALE[i]
    displacement = np.linalg.norm(np.diff(pos, axis=0), axis=1)
    distance = np.interp(
        t, np.arange(len(pos)) * step, np.cumsum(np.r_[0, displacement])
    )
    velocity = gaussian_filter1d(np.gradient(distance) * FPS, 2.5)
    walk = np.clip(velocity / 1.85, 0, 1)
    run = np.clip((velocity - 2.38) / 1.05, 0, 1)
    attack, contact, follow, impact, sweep = windows(match, i, t)
    drive = contact + 0.65 * follow
    action = np.minimum(1, attack + contact + follow)
    flinch = impact * (1 - action * 0.82)
    phase = gaussian_filter1d(distance / (1.58 + 0.022 * (i % 3)), 1.35) + 0.31 * i
    foot = np.sin(phase * 2 * np.pi)
    stride = np.cos(phase * 2 * np.pi) * walk
    _, p, q0 = g.poses()
    rest = {k: v[0] for k, v in p.items()}
    q = {k: v[0] for k, v in q0.items()}
    parent = {
        child: k for k, n in enumerate(g.nodes) for child in n.get("children", [])
    }
    rot = {25: R.identity(len(t))}
    breath = np.sin(t * 3.2 + i)
    jab = drive * 0.176 - attack * 0.086 - flinch * 0.125
    hip = rest[23] + xyz(
        0.034 * walk * foot - 0.047 * attack + 0.029 * drive,
        -0.081
        - 0.055 * run
        - 0.052 * action
        + 0.033 * walk * np.cos(4 * np.pi * phase)
        + 0.007 * breath,
        jab,
    )
    yaw = -29 * attack + 24 * drive + 19 * follow - 10 * stride + 2 * breath
    lean = (
        5
        + run * 13
        + walk * 6
        - 12 * attack
        + 17 * contact
        + 14 * follow
        - 19 * flinch
        + breath * 1.4
    )
    for k, ratio in (
        (23, 0.24),
        (22, 0.49),
        (21, 0.74),
        (20, 1),
        (11, 1),
        (19, 1),
        (15, 0.77),
        (14, 0.2),
    ):
        rot[k] = (
            R.from_euler(
                "yxz",
                xyz(yaw, lean, -7 * attack + 6 * follow - 7 * flinch) * ratio,
                degrees=True,
            )
            * q[k]
        )
    joints = {23: hip}
    for k in [3, 7, 22, 21, 20, 11, 19, 18, 10, 15, 14]:
        par = parent[k]
        joints[k] = joints[par] + rot[par].apply(g.nodes[k]["translation"])
    # During stance each foot travels backwards at root speed. The remaining
    # part of its cycle arcs forward and rises above the ground.
    for a, s in [(3, 1), (7, -1)]:
        k = a - 2
        u = (phase + (0 if s == 1 else 0.5)) % 1
        lift = np.clip((u - 0.5) * 2, 0, 1)
        swing = np.sin(np.pi * lift)
        step_z = np.where(
            u < 0.5, (0.25 - u) * 1.6, -0.4 + 0.8 * lift**2 * (3 - 2 * lift)
        )
        z = step_z * walk + (1 - walk) * (-s * 0.204 + 0.028) + 0.054 * drive
        dest = xyz(
            s * (0.206 - 0.08 * walk),
            rest[k][1] + swing * (0.149 + 0.17 * run) * walk,
            z,
        )
        solve(rest, q, rot, a, dest, joints[a], np.array([s * 0.205, 0, 1.0]))
        rot[k] = (
            R.from_euler(
                "x",
                ((30 + 22 * run) * swing * walk - 15 * walk * np.sin(lift * 2 * np.pi))[
                    :, None
                ],
                degrees=True,
            )
            * q[k]
        )
        rot[k - 1] = rot[k] * q[k].inv() * q[k - 1]
    # Blade aims forward at the damage timestamp. The chest and elbow lead
    # the wrist and decelerate after it passes the contact point.
    ranged = i in (1, 2, 3)
    if not ranged:
        X = -0.34 - 0.205 * attack * sweep + 0.29 * contact + 0.6 * follow * sweep
        Y = -0.347 + 0.604 * attack - 0.018 * follow + 0.176 * contact
        Z = 0.224 + 0.35 * contact + 0.18 * follow - 0.086 * attack
        pitch = 55 + 48 * walk + 7 * run - 13 * stride + 3 * breath
        angle = (
            pitch * (1 - action)
            + attack * (43 * sweep - 38 * (1 - sweep))
            + contact * (121 if i == 8 else 79)
            + follow * (121 if i != 8 else 134)
        )
        heading = (
            -19 * (1 - action) - 76 * sweep * attack + 72 * sweep * follow + 6 * contact
        )
        angle = np.minimum(angle, 136)
    else:
        X = -0.364 - 0.109 * attack + 0.195 * contact
        Y = -0.236 + 0.285 * attack + 0.218 * contact + 0.097 * follow
        Z = 0.225 + 0.32 * contact + 0.22 * follow
        angle = 8 + 9 * walk - 26 * attack + 39 * contact + 15 * follow - 6 * stride
        heading = -7 + 15 * attack
    r = joints[18]
    dest = r + xyz(
        X + 0.196,
        Y + 0.074 * walk * foot + 0.037 * run,
        Z + 0.213 * stride * (1 - action),
    )
    right = solve(rest, q, rot, 18, dest, r, np.array([-0.8, -0.91, -0.57]))
    if i == 8:
        # The regent's blade extends 1.35 m from his wrist before world scaling.
        # Reserve 6.5 cm for the grip offset, then round off the downward stroke.
        cap = np.degrees(np.arccos(np.clip((0.096 - right[:, 1]) / 1.355, -1, 1)))
        angle = np.minimum(angle, cap)
    rot[16] = (
        R.from_euler(
            "YXZ", xyz(heading, angle, 10 * attack - 14 * follow), degrees=True
        )
        * q[16]
    )
    left_dest = joints[10] + xyz(
        0.126 - 0.207 * action,
        -0.34 + 0.268 * action + 0.064 * foot + 0.081 * run,
        0.244 + 0.19 * action - 0.244 * stride,
    )
    if i in (0, 7):
        left_dest += xyz(-0.061, 0.16 + impact * 0.09, 0.073)
    if i == 3:
        left_dest = joints[10] + xyz(
            0.095 - 0.43 * action, -0.34 + 0.39 * action, 0.15 + 0.22 * contact
        )
    solve(rest, q, rot, 10, left_dest, joints[10], np.array([0.75, -0.7, -0.63]))
    rot[8] = (
        R.from_euler(
            "yxz", xyz(38 - 16 * action, 5 + 10 * impact, 2 - 8 * action), degrees=True
        )
        * q[8]
    )
    running_stride(phase, velocity, action, q, rest, parent, rot, hip, solve, align)
    perform(i, match, t, rest, q, parent, rot, hip, solve, align)
    # Drive cape lag from the actual body turn, including full revolutions.
    forward = (rot[20] * q[20].inv()).apply([0, 0, 1])
    yaw = np.degrees(np.unwrap(np.arctan2(forward[:, 0], forward[:, 2])))
    cloth = {}
    for j, k in enumerate(ribs):
        delay = j * 3
        w = gaussian_filter1d((walk * 8 + run * 10 + 13 * attack - 5 * follow), 2)
        curl = np.interp(np.arange(len(t)) - delay, np.arange(len(t)), w)
        wave = 3.9 * np.sin(6 * t - j * 0.81 + i) + 2.6 * np.sin(10 * t - j * 0.67)
        fraction = j / 4
        lag = np.interp(np.arange(len(t)) - delay, np.arange(len(t)), yaw) - yaw
        lift = fraction**1.6
        shift = (
            xyz(
                -np.clip(lag, -115, 115) * 0.0039
                + 0.037 * np.sin(4.2 * t - j * 0.79 + i),
                0.018 + 0.039 * run + 0.015 * wave / 4,
                -0.03 - 0.22 * run - 0.072 * walk - 0.008 * wave - 0.12 * attack,
            )
            * lift
        )
        cloth[k] = q[20].inv().apply(shift) + g.nodes[k]["translation"]
        rot[k] = (
            rot[20]
            * q[20].inv()
            * R.from_euler(
                "xyz",
                xyz(
                    (curl + wave + 3) * j / 4,
                    3 * np.sin(3 * t - j) * j / 4,
                    2 * j * np.sin(3 * t - j * 0.43 + i),
                ),
                degrees=True,
            )
        )
    values = {k: rot[parent[k]].inv() * rot[k] for k in rot if k != 25}
    death = next((k * step for k, f in enumerate(poses) if not f[3]), None)
    if death is not None:
        sec, fall, orientation = g.poses("fall")
        elapsed = (t - death) / (1.32 if i == 8 else 1.04)
        u = elapsed.clip(0, sec[-1])
        blend = (elapsed / 0.215).clip(0, 1)
        blend = blend**2 * (3 - 2 * blend)
        final = np.stack([np.interp(u, sec, row) for row in fall[23].T], axis=-1)
        final[:, 1] -= 0.272 * (u / sec[-1]) ** 3
        hip = hip + (final - hip) * blend[:, None]
        for k, current in list(values.items()):
            fall_rot = orientation[k]
            if k in (2, 6):
                # Re-target the shin angle to keep the heels on the paving as
                # the pelvis settles, without floating the rest of the body.
                leg = fall[k - 1][-1] - fall[k][-1]
                delta = 0.131 - (fall[k][-1, 1] - 0.272)
                desired = np.arcsin(np.clip(delta / np.hypot(*leg[1:]), -1, 1))
                correction = np.arctan2(leg[1], leg[2]) - desired
                fall_rot = (
                    R.from_euler("x", (correction * (sec / sec[-1]) ** 3)[:, None])
                    * fall_rot
                )
            r = orientation[parent[k]].inv() * fall_rot
            delta = current.inv() * Slerp(sec, r)(u)
            values[k] = current * R.from_rotvec(delta.as_rotvec() * blend[:, None])
    clip = {"name": "Performance", "channels": [], "samplers": []}
    tick = g.add(t[:, None])

    def add(k, property_name, v):
        clip["channels"].append(
            {
                "target": {"node": k, "path": property_name},
                "sampler": len(clip["samplers"]),
            }
        )
        clip["samplers"].append({"input": tick, "output": g.add(v)})

    add(23, "translation", hip)
    for k, positions in cloth.items():
        add(k, "translation", positions)
    for k, rotations in values.items():
        a = rotations.as_quat()
        sign = np.where((a[1:] * a[:-1]).sum(axis=1) < 0, -1.0, 1.0)
        a[1:] *= np.cumprod(sign)[:, None]
        add(k, "rotation", a)
    g.data["animations"] = [clip]
    return right


BLADE_LENGTHS = {0: 1.28, 4: 1.077, 5: 1.15, 7: 1.25, 8: 1.34}


def weapon_path(g, clip, length):
    _, p, q = g.poses(clip, fps=FPS)
    grip = q[16] * g.poses()[2][16][0].inv()
    wrist = p[16] + grip.apply([0, 0, 0.065])
    return wrist, wrist + grip.apply([0, length, 0])


def sword_paths(match, cast, samples):
    """Export a short hilt / tip history, measured from the animated wrist.
    Both renderers can seek directly to a cut without simulating earlier frames.
    """
    frames = match["frames"]
    for i, length in BLADE_LENGTHS.items():
        ticks = sorted(
            {e["t"] for e in match["events"] if e["kind"] == "hit" and e["a"] == i}
        )
        if not ticks:
            continue
        g = GLB(cast / f"Seat{i}.glb")
        wrist, tip = weapon_path(g, "Performance", length)
        marks = np.array([f["blocking"][i] for f in frames])
        for tick in ticks:
            span = np.arange(
                max(0, tick * samples - 11), min(len(tip), tick * samples + 13)
            )
            x, y, yaw = [
                np.interp(span / samples, np.arange(len(a)), a) for a in marks.T
            ]
            cos = np.cos(np.radians(yaw))
            sin = np.sin(np.radians(yaw))

            def world(v, span=span, i=i, x=x, y=y, cos=cos, sin=sin):
                side, up, front = (v[span] * SCALE[i]).T
                return xyz(
                    x + front * cos + side * sin,
                    y + front * sin - side * cos,
                    up + 0.02,
                )

            path = np.hstack([world(wrist), world(tip)])
            yield {
                "a": i,
                "t": tick,
                "first": int(span[0]),
                "edge": path.round(4).tolist(),
            }


def link_crown(path, cast):
    """Export the animated head socket in metres relative to each character root."""
    match = json.loads(path.read_text())
    samples = round(match["step"] * FPS)
    match["edges"] = list(sword_paths(match, cast, samples))
    sockets = {}
    for k, f in enumerate(match["frames"]):
        i = f["holder"]
        f.pop("socket", None)
        if i is None:
            continue
        if i not in sockets:
            g = GLB(cast / f"Seat{i}.glb")
            _, p, q = g.poses("Performance", fps=FPS)
            expected = len(match["frames"]) * samples + 1
            if len(p[14]) != expected:
                raise ValueError("Unmatched performance")
            offset = [0, (0.154, 0.221, 0.152, 0.209, 0.213, 0.224)[i], 0.018]
            sockets[i] = (
                p[14] + (q[14] * g.poses()[2][14][0].inv()).apply(offset)
            ) * SCALE[i]
        f["socket"] = sockets[i][k * samples : (k + 1) * samples].round(4).tolist()
    path.write_text(json.dumps(match, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    from director import stage

    cast, out, source, dest = map(Path, sys.argv[1:5])
    if dest.resolve() == source.resolve():
        raise ValueError("Choose a new file for the staged replay")
    match = json.loads(source.read_text())
    out.mkdir(exist_ok=True, parents=True)
    for i in [8, 0, 4, 5, 1, 2, 3, 7]:
        g = GLB(cast / (SHAPES[i] + ".glb"))
        ribs = equip(g, i)
        animate(g, i, match, ribs)
        g.save(out / f"Seat{i}.glb")
        print("baked", i, flush=True)
    dest.write_text(json.dumps(stage(match), ensure_ascii=False))
    link_crown(dest, out)
