"""Retarget Open Motion Project Male 2 captures onto the equipped cast, in metres."""

from functools import lru_cache

import numpy as np
from forge import unit
from rig import PACK
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as R


@lru_cache(None)
def capture(name):
    path = next((PACK / "motion/ACCAD/BVH").rglob(f"Male2_*_{name}.bvh"))
    lines = path.read_text().splitlines()
    end = lines.index("MOTION")
    rows = np.loadtxt(lines[end + 3 :])
    assert abs(float(lines[end + 2].split()[-1]) - 1 / 30) < 1e-5
    stack, orientations, points = [], {}, {}
    channel = 0
    for line in lines[:end]:
        words = line.split()
        if not words:
            continue
        if words[0] in ("ROOT", "JOINT", "End"):
            bone = words[1]
        elif words[0] == "{":
            stack.append(bone)
        elif words[0] == "}":
            stack.pop()
        elif words[0] == "OFFSET":
            offset = np.array(words[1:], dtype=float) / 100
        elif words[0] == "CHANNELS":
            count = int(words[1])
            values = rows[:, channel : channel + count]
            channel += count
            local = R.from_euler(
                "".join(w[0] for w in words[-3:]), values[:, -3:], degrees=True
            )
            if len(stack) == 1:
                points[bone] = values[:, :3] / 100
                orientations[bone] = local
            else:
                parent = stack[-2]
                points[bone] = points[parent] + orientations[parent].apply(offset)
                orientations[bone] = orientations[parent] * local
    assert channel == rows.shape[1]
    return points


# Source in, contact, out at 30 Hz. The time warp holds the apex through the
# contact, then spends the remaining time slowing the weapon on the way out.
TAKES = {
    "pierce": ("CrossRight", 5, 21, 46, 4),
    "draw": ("BodyCrossRight", 13, 30, 56, -26),
    "rise": ("UppercutRight", 5, 17, 44, -13),
    "wheel": ("ReverseSpinCrescentRight", 3, 27, 48, -6),
    "cleave": ("HookRight", 14, 32, 52, -30),
    "break": ("CrossRight", 6, 22, 48, -9),
}
# A point in each curve is (yaw, tip angle away from up, wrist x,y,z
# relative to shoulder). Blade and fist have different angular velocities.
PATHS = {
    "pierce": [
        (-53, 46, -0.22, -0.29, 0.32),
        (-51, 72, -0.30, -0.19, 0.16),
        (-16, 92, -0.16, -0.08, 0.23),
        (2, 85, 0.01, -0.06, 0.64),
        (5, 91, 0.05, -0.12, 0.54),
        (-30, 103, -0.23, -0.23, 0.36),
        (-55, 58, -0.18, -0.22, 0.32),
    ],
    "draw": [
        (-57, 77, -0.29, -0.24, 0.19),
        (-128, 104, -0.48, -0.21, -0.22),
        (-91, 103, -0.49, -0.16, 0.05),
        (2, 82, -0.015, -0.18, 0.62),
        (99, 63, 0.39, 0.055, 0.31),
        (128, 72, 0.43, 0.12, 0.09),
        (46, 44, 0.14, -0.11, 0.28),
    ],
    "rise": [
        (-41, 64, -0.17, -0.28, 0.35),
        (-135, 116, -0.32, -0.34, -0.19),
        (-65, 122, -0.38, -0.40, 0.12),
        (0, 82, 0.01, -0.16, 0.57),
        (28, 10, 0.05, 0.25, 0.34),
        (38, -54, 0.12, 0.36, 0.15),
        (-25, 10, -0.21, 0.06, 0.29),
    ],
    "wheel": [
        (86, 84, 0.13, -0.14, 0.34),
        (141, 87, 0.31, -0.04, -0.24),
        (113, 65, 0.35, -0.02, 0.15),
        (3, 84, 0.04, -0.19, 0.56),
        (-100, 105, -0.46, -0.29, 0.13),
        (-149, 102, -0.35, -0.26, -0.23),
        (-100, 79, -0.27, -0.26, 0.02),
    ],
    "cleave": [
        (-74, 66, -0.15, -0.26, 0.31),
        (-119, 58, -0.45, 0.09, -0.17),
        (-96, 69, -0.51, 0.032, 0.04),
        (0, 97, -0.07, -0.17, 0.54),
        (81, 111, 0.32, -0.32, 0.27),
        (106, 113, 0.46, -0.26, 0.08),
        (60, 76, 0.29, -0.16, 0.26),
    ],
    "break": [
        (-72, 64, -0.21, -0.11, 0.32),
        (-22, -61, -0.22, 0.38, -0.23),
        (-4, -19, -0.14, 0.48, 0.07),
        (1, 86, 0.012, -0.08, 0.57),
        (12, 132, -0.05, -0.43, 0.29),
        (23, 138, 0.05, -0.46, 0.24),
        (-27, 79, -0.19, -0.23, 0.25),
    ],
}
PATTERN = {
    0: ("pierce", "draw", "break", "pierce", "rise"),
    4: ("draw", "wheel", "pierce", "wheel", "rise", "break", "draw", "wheel", "pierce"),
    5: (
        "cleave",
        "break",
        "break",
        "draw",
        "rise",
        "cleave",
        "break",
        "rise",
        "cleave",
    ),
    7: ("break", "cleave"),
    8: ("break", "cleave", "rise", "draw", "break", "cleave", "draw"),
}


def axes(across, up):
    z = unit(np.cross(across, up))
    y = unit(up)
    return R.from_matrix(np.stack([np.cross(y, z), y, z], axis=-1))


def blend(a, b, weight):
    return a * R.from_rotvec((a.inv() * b).as_rotvec() * weight[:, None])


def smooth(x):
    v = x.clip(0, 1)
    return v * v * (3 - 2 * v)


def perform(i, match, t, rest, q, parent, rot, hip, solve, align):
    """Use captured lower body, spine and line of action. Re-solve the reach
    for the actual weapon and skeleton. Resolve the support foot after blending.
    """
    if i not in PATTERN:
        return
    hits = sorted(
        {
            (e["t"], e["b"])
            for e in match["events"]
            if e["kind"] == "hit" and e["a"] == i
        }
    )
    contacts = dict(hits)
    for ix, (tick, target) in enumerate(contacts.items()):
        move = PATTERN[i][ix % len(PATTERN[i])]
        if match.get("rehearse") in TAKES:
            move = match["rehearse"]
        elif target < 0:
            move = (
                "cleave" if match["frames"][tick]["units"][i][4] == "slash" else "break"
            )
        boss = i == 8
        spin = move == "wheel"
        leap = (i == 4 and move in ("wheel", "break")) or (
            i == 5 and move == "break" and target == 8
        )
        rate = 1.14 if boss else 0.92 if i == 4 and not spin else 1
        region = np.flatnonzero(abs(t - tick * match["step"]) <= 0.745 * rate)
        u = (t[region] - tick * match["step"]) / rate
        weight = smooth((u + 0.74) / 0.24) * smooth((0.745 - u) / 0.30)
        name, start, peak, end, turn = TAKES[move]
        source = capture(name)
        at = PchipInterpolator(
            [-0.745, -0.43, -0.13, -0.042, 0, 0.05, 0.22, 0.745],
            [start, start + 3, peak - 6, peak - 1.55, peak, peak + 0.65, peak + 6, end],
        )(u)
        basis = R.from_euler("y", turn, degrees=True)

        def sample(bone, source=source, at=at, basis=basis):
            v = source[bone]
            return basis.apply(
                np.column_stack([np.interp(at, np.arange(len(v)), x) for x in v.T])
            )

        points = {k: sample(k) for k in source}
        h = points["Hips"]
        pelvis = axes(points["LeftUpLeg"] - points["RightUpLeg"], points["Spine"] - h)
        body = axes(points["LeftArm"] - points["RightArm"], points["Neck"] - h)
        drive = PchipInterpolator(
            [-0.74, -0.35, -0.12, 0, 0.15, 0.38, 0.745],
            [0, -0.11, -0.044, 0.138, 0.164, 0.085, 0],
        )(u.clip(-0.74, 0.745))
        # Shift the weight first. The blade follows the rotation of the shoulders.
        lean = PchipInterpolator(
            [-0.745, -0.34, -0.13, 0, 0.17, 0.45, 0.745], [0, -14, -10, 8, 18, 10, 0]
        )(u)
        if move == "rise":
            lean *= -1
        if spin:
            lean *= 0.23
        body = R.from_euler("x", lean[:, None], degrees=True) * body
        mid = pelvis.inv() * body
        chest = {
            23: pelvis,
            22: pelvis * R.from_rotvec(mid.as_rotvec() * 0.35),
            21: pelvis * R.from_rotvec(mid.as_rotvec() * 0.71),
            20: body,
            11: body,
            19: body,
            15: body,
        }
        # Keep sight of the opponent while allowing the head to lead the turn.
        face = axes(
            points["LeftArm"] - points["RightArm"], points["Head"] - points["Neck"]
        )
        chest[14] = (
            face if spin else blend(face, R.identity(len(u)), np.full_like(u, 0.72))
        )
        posed = {k: r * q[k] for k, r in chest.items()}
        for leg, arm, side in [(3, 10, "Left"), (7, 18, "Right")]:
            basis_leg = pelvis
            for bone, kid, b in [("UpLeg", "Leg", leg), ("Leg", "Foot", leg - 1)]:
                vector = points[side + kid] - points[side + bone]
                basis_leg = (
                    align(basis_leg.apply(rest[b - 1] - rest[b]), vector) * basis_leg
                )
                posed[b] = basis_leg * q[b]
            toe = points[side + "ToeBase"] - points[side + "Foot"]
            foot = align(pelvis.apply(rest[leg - 3] - rest[leg - 2]), toe) * pelvis
            for b in (leg - 2, leg - 3):
                posed[b] = foot * q[b]
        # Work relative to the moving hips, so a leap does not pull the arm straight.
        centers = {23: np.zeros_like(h)}
        for b in [22, 21, 20, 11, 19, 18, 10]:
            par = parent[b]
            centers[b] = centers[par] + chest[par].apply(rest[b] - rest[par])
        path = np.array(PATHS[move], float)
        if boss:
            path[3, 1] = 119 if move != "rise" else 113
            path[3, 3] = -0.29
        if target == 6:
            path[3, 1] = 112
            path[3, 3] = -0.31
        if leap and move == "break":
            path[3, 1] = 107
        knot = [-0.745, -0.33, -0.112, 0, 0.139, 0.326, 0.745]
        # An extremely short hold at impact. Keep the last few degrees moving.
        swing = np.interp(
            u,
            [-0.745, -0.23, -0.09, -0.022, 0, 0.045, 0.141, 0.36, 0.745],
            [-0.745, -0.23, -0.112, -0.014, 0, 0.009, 0.139, 0.36, 0.745],
        )
        heading, angle, x, y, z = PchipInterpolator(knot, path)(swing).T
        target_hand = np.stack([x, y, z], axis=1)
        if spin:
            # Keep the sword on the outside of the spin until the shoulders open.
            w = smooth((u + 0.24) / 0.16)[:, None]
            target_hand = w * target_hand + (1 - w) * body.apply([-0.38, -0.17, 0.29])
            wind = body * R.from_euler("YX", [-94, 94], degrees=True)
        pole = body.apply([-0.88, -0.78, -0.62])
        solve(rest, q, posed, 18, centers[18] + target_hand, centers[18], pole)
        blade = R.from_euler("YX", np.column_stack([heading, angle]), degrees=True)
        if spin:
            blade = blend(wind, blade, smooth((u + 0.24) / 0.16))
        posed[16] = blade * q[16]
        guard = points["LeftHand"] - points["LeftArm"]
        if i not in (0, 7):
            spread = smooth((u + 0.23) / 0.22) * smooth((0.35 - u) / 0.22)
            guard = (
                guard * (1 - spread[:, None])
                + body.apply([0.28, -0.21, -0.34]) * spread[:, None]
            )
        solve(
            rest,
            q,
            posed,
            10,
            centers[10] + guard,
            centers[10],
            body.apply([0.86, -0.76, -0.53]),
        )
        posed[8] = body * R.from_euler("y", 32, degrees=True) * q[8]
        # Root motion is split between stage blocking and local footwork.
        delta = h - basis.apply(source["Hips"][start])
        delta[:, 2] = delta[:, 2] * 0.59 + drive * (0.58 if boss else 1)
        delta[:, 0] *= 0.86
        proposed = rest[23] + delta
        hip[region] += weight[:, None] * (proposed - hip[region])
        for k, r in posed.items():
            rot[k][region] = blend(rot[k][region], r, weight)

        def joint(b, region=region):
            if b == 23:
                return hip[region]
            a = parent[b]
            return joint(a) + (rot[a][region] * q[a].inv()).apply(rest[b] - rest[a])

        floor = np.min([joint(b)[:, 1] - rest[b][1] for b in (0, 1, 4, 5)], axis=0)
        jump = 0
        if leap:
            start, duration, height = (
                (-0.47, 0.66, 0.57) if spin else (-0.52, 0.62, 0.77 if i == 4 else 0.46)
            )
            phase = ((u - start) / duration).clip(0, 1)
            jump = 4 * height * phase * (1 - phase)
        hip[region, 1] += weight * (jump - floor)
    # IK can switch the elbow pole at full extension. Filter in a continuous
    # quaternion hemisphere, then enforce the blade clearance on the result.
    for k in (9, 10, 16, 17, 18):
        v = rot[k].as_quat()
        v[1:] *= np.cumprod(np.where((v[1:] * v[:-1]).sum(1) < 0, -1, 1))[:, None]
        rot[k] = R.from_quat(gaussian_filter1d(v, 0.78 if k == 16 else 1.34, axis=0))

    # Limit downward tip travel using the blended wrist position (including
    # recovery and hit reactions), not just the target angle of the slash.
    def fk(b):
        if b == 23:
            return hip
        a = parent[b]
        return fk(a) + (rot[a] * q[a].inv()).apply(rest[b] - rest[a])

    height = fk(16)[:, 1]
    reach = {0: 1.32, 4: 1.14, 5: 1.225, 7: 1.30, 8: 1.37}[i]
    orientation = rot[16] * q[16].inv()
    v = orientation.apply([0, 1, 0])
    limit = np.minimum(0.99, (0.105 - height) / reach)
    delta = np.maximum(0, np.arccos(v[:, 1].clip(-1, 1)) - np.arccos(limit.clip(-1, 1)))
    rot[16] = R.from_rotvec(unit(np.cross(v, [0, 1, 0])) * delta[:, None]) * rot[16]


def running_stride(phase, velocity, action, q, rest, parent, rot, hip, solve, align):
    """Loop the advancing run by distance, and resolve support feet
    independently to remove the change in height across the loop seam.
    """
    u = smooth((velocity - 0.85) / 1.54) * (1 - np.minimum(1, action))
    if not u.any():
        return
    src = capture("ReadyToRun")

    def cycle(name):
        # Source frames 51..71 are just over one full stride. Match both
        # ends in position and velocity before sampling the moving phase.
        p = (src[name] - src["Hips"])[49:74].copy()
        fade = smooth(np.linspace(0, 1, 5))[:, None]
        p[:5] = p[:5] * fade + p[-5:] * (1 - fade)
        x = np.arange(20) / 20
        return np.column_stack(
            [np.interp(phase + 0.48, x, v, period=1) for v in p[:20].T]
        )

    points = {k: cycle(k) for k in src}
    pelvis = axes(points["LeftUpLeg"] - points["RightUpLeg"], points["Spine"])
    body = axes(points["LeftArm"] - points["RightArm"], points["Neck"])
    # Dampen the forward lean under plate armour.
    torso = blend(pelvis, body, np.full_like(u, 0.82))
    head = blend(body, R.identity(len(u)), np.full_like(u, 0.59))
    basis = {
        23: pelvis,
        22: blend(pelvis, torso, np.full_like(u, 0.35)),
        21: blend(pelvis, torso, np.full_like(u, 0.72)),
        20: torso,
        19: torso,
        11: torso,
        15: head,
        14: head,
    }
    pose = {k: r * q[k] for k, r in basis.items()}
    at = {23: np.zeros_like(hip)}
    for k in (3, 7, 22, 21, 20, 11, 19, 18, 10):
        par = parent[k]
        at[k] = at[par] + basis[par].apply(rest[k] - rest[par])
    height = (rest[23][1] - rest[1][1]) / 0.86
    for leg, arm, side, sign in [(3, 10, "Left", 1), (7, 18, "Right", -1)]:
        ankle = points[side + "Foot"] * [0.94, height, 0.775]
        # The capture crosses 2.45 m per cycle. The game uses shorter
        # strides. During contact cancel root travel exactly in world space,
        # and keep the captured high heel and the knee action in flight.
        progress = (phase + (0 if leg == 3 else 0.5)) % 1
        lift = smooth((progress - 0.36) / 0.22) * smooth((1 - progress) / 0.16)
        swing = np.clip((progress - 0.44) / 0.56, 0, 1)
        travel = np.where(
            progress < 0.44, (0.22 - progress) * 1.6, -0.352 + 0.704 * smooth(swing)
        )
        ankle[:, 2] = travel - hip[:, 2] + lift * 0.15 * (ankle[:, 2] - travel)
        ankle[:, 1] = ankle[:, 1] * lift + (rest[leg - 2][1] - hip[:, 1]) * (1 - lift)
        knee = points[side + "Leg"] - points[side + "UpLeg"]
        solve(rest, q, pose, leg, ankle, at[leg], knee)
        toe = points[side + "ToeBase"] - points[side + "Foot"]
        # The target boot has a higher ankle and a shorter sole.
        angle = (np.arctan2(-toe[:, 1], toe[:, 2]) - 0.43) * lift
        sole = R.from_euler("x", angle[:, None])
        pose[leg - 2] = sole * q[leg - 2]
        pose[leg - 3] = sole * q[leg - 3]
        grip = points[side + "Hand"] - points[side + "Arm"]
        grip[:, 0] = sign * (0.112 + 0.19 * abs(grip[:, 0]))
        grip[:, 1] += 0.086
        grip[:, 2] = grip[:, 2] * 0.84 + 0.171
        solve(
            rest,
            q,
            pose,
            arm,
            at[arm] + grip,
            at[arm],
            np.array([sign * 0.38, -0.53, -1]),
        )
    for k, target in pose.items():
        rot[k] = blend(rot[k], target, u)

    # Resolve the sole contact AFTER retargeting to the hero's proportions.
    # During suspension both feet briefly leave the ground.
    def position(k):
        if k == 23:
            return hip
        par = parent[k]
        return position(par) + (rot[par] * q[par].inv()).apply(rest[k] - rest[par])

    offset = np.minimum.reduce([position(k)[:, 1] - rest[k][1] for k in (0, 1, 4, 5)])
    air = (
        np.clip((np.cos((phase + 0.055) * 2 * np.pi) ** 2 - 0.86) / 0.14, 0, 1) * 0.025
    )
    hip[:, 1] += u * (gaussian_filter1d(air - offset, 0.77))
