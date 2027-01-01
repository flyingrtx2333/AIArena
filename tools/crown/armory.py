"""Equip each seat on its own bind pose. The regent has a separate silhouette and regalia."""

from math import cos, pi, sin, tau
from random import Random

import numpy as np
from forge import Build
from rig import GLB, PACK
from scipy.spatial.transform import Rotation as R

SHAPES = [
    "armored_knight",
    "hooded_rogue",
    "female_knight",
    "leather_armor_warrior",
    "hooded_rogue",
    "leather_armor_warrior",
    None,
    "skeleton_warrior",
    "skeleton_warrior",
]
SCALE = [0.965, 1.02, 1.03, 0.99, 0.96, 1.095, 1.28, 1.1, 1.82]
CLOTH = [
    (0.40, 0.039, 0.017),
    (0.035, 0.13, 0.235),
    (0.51, 0.45, 0.27),
    (0.061, 0.148, 0.097),
    (0.18, 0.048, 0.08),
    (0.32, 0.106, 0.027),
    None,
    (0.095, 0.115, 0.105),
    (0.255, 0.018, 0.009),
]


def gear(b, name, material, scale, offset=(0, 0, 0), angle=0, cut=-2):
    part = GLB(PACK / "gear/models" / (name + ".glb"))
    p = part.data["meshes"][0]["primitives"][0]
    attrs = p["attributes"]
    v, n, uv = [part.read(attrs[k]) for k in ("POSITION", "NORMAL", "TEXCOORD_0")]
    idx = part.read(p["indices"]).reshape(-1, 3)
    if cut > -2:
        idx = idx[np.min(v[idx, 1], axis=1) > cut]
        keep, idx = np.unique(idx.ravel(), return_inverse=True)
        idx = idx.reshape(-1, 3)
        v, n, uv = v[keep], n[keep], uv[keep]
    rot = R.from_euler("y", angle, degrees=True)
    # Preserve the original UV chart and wear maps on each item.
    g = b.g
    slot = name.replace("-", "_")
    if slot not in b.materials:
        mat = part.data["materials"][p["material"]]
        mat["name"] = slot
        mat["doubleSided"] = True
        pbr = mat["pbrMetallicRoughness"]
        pbr["baseColorFactor"] = (
            [0.71, 0.74, 0.76, 1] if material == "Silver" else [0.49, 0.47, 0.44, 1]
        )
        pbr["roughnessFactor"] = 0.83
        for val in [
            pbr["baseColorTexture"],
            pbr["metallicRoughnessTexture"],
            mat["normalTexture"],
        ]:
            img = part.data["images"][part.data["textures"][val["index"]]["source"]]
            view = part.data["bufferViews"][img["bufferView"]]
            start = view.get("byteOffset", 0)
            size = view["byteLength"]
            img["name"] = slot + "_" + img["name"]
            img["bufferView"] = len(g.data["bufferViews"])
            g.data["bufferViews"].append(
                {"buffer": 0, "byteOffset": len(g.bin), "byteLength": size}
            )
            g.bin.extend(part.bin[start : start + size])
            g.bin.extend(b"\0" * (-len(g.bin) % 4))
            val["index"] = len(g.data["textures"])
            g.data["textures"].append({"source": len(g.data["images"])})
            g.data["images"].append(img)
        b.materials[slot] = len(g.data["materials"])
        g.data["materials"].append(mat)
    b.mesh(slot, rot.apply((v + offset) * scale), idx, uv, rot.apply(n))


def cape(g, seating, L, origin):
    # Five inertial ribs with smooth vertex weights. Inverse bind matrices
    # are expressed in glTF column-major order, like the imported skin.
    skin = g.data["skins"][0]
    rest = g.poses()
    q = rest[2][20][0]
    ribs = []
    inv = list(g.read(skin["inverseBindMatrices"]))
    for k in range(5):
        p = origin + [0, -L * k / 4, -0.17 - 0.095 * k / 4]
        leaf = len(g.nodes)
        ribs.append(leaf)
        g.nodes[20].setdefault("children", []).append(leaf)
        g.nodes.append(
            {
                "name": "Mantle" + str(k),
                "translation": q.inv().apply(p - origin).tolist(),
                "rotation": q.inv().as_quat().tolist(),
            }
        )
        skin["joints"].append(leaf)
        matrix = np.eye(4)
        matrix[:3, 3] = -p
        inv.append(matrix.T.ravel())
    skin["inverseBindMatrices"] = g.add(np.stack(inv))
    b = Build(g)
    b.mat("Damask", CLOTH[seating], rough=0.89, surface="brown_leather")
    b.mat("Embroidery", [0.44, 0.24, 0.067], 0.7, 0.46)
    rng = Random(75 + seating)
    width = [0.303, 0.27, 0.287, 0.158, 0.226, 0.198, 0, 0.24, 0.496][seating]
    b.move(origin, joint=20)
    hem = np.array([rng.uniform(-0.04, 0.05) for i in range(61)])
    for i in [2, 4, 7, 13, 15, 22, 37, 42, 51, 57]:
        hem[i] += rng.uniform(0.04, 0.23)
    points = []
    for t in np.linspace(0, 1, 37):
        row = []
        for i, u in enumerate(np.linspace(-1, 1, 61)):
            flute = sin(18 * u + 2 * t + seating) * (0.022 + 0.013 * t) + 0.014 * sin(
                32 * u + t * 4
            )
            skew = 0.25 * u if seating in (3, 4, 5) else 0.06 * sin(u * pi * 2)
            row.append(
                [
                    u * width * (0.85 + 0.47 * t**0.84) + t * t * 0.133,
                    0.066 - t * L + 0.134 * t * u * u + (skew + hem[i]) * t**5,
                    -0.183 + flute + 0.111 * u * u - 0.145 * t - 0.213 * t * t,
                ]
            )
        points.append(row)
    b.sheet("Damask", points, 1.2, 2.2, True)
    for j in [2, 5, 54, 57]:
        b.sheet(
            "Embroidery", np.array(points)[:, j : j + 2] + [0, 0, -0.003], invert=True
        )
    b.sheet("Embroidery", np.array(points)[32 : 33 + 1] + [0, 0, -0.002], invert=True)
    before = len(g.data["meshes"][0]["primitives"])
    b.finish()
    for part in g.data["meshes"][0]["primitives"][before:]:
        attrs = part["attributes"]
        t = np.clip(
            (origin[1] + 0.065 - g.read(attrs["POSITION"])[:, 1]) * 4 / L, 0, 3.999
        )
        k = t.astype(int)
        joints = np.zeros((len(t), 4))
        joints[:, 0] = len(inv) - 5 + k
        joints[:, 1] = joints[:, 0] + 1
        weights = np.zeros_like(joints)
        weights[:, 0] = 1 - (t - k)
        weights[:, 1] = t - k
        attrs["JOINTS_0"] = g.add(joints, 5123)
        attrs["WEIGHTS_0"] = g.add(weights)
    return ribs


def weapon(b, i):
    if i in (1, 2):
        b.rod("Noir", (0, -0.72, 0), (0, 0.93, 0), 0.026, 12)
        for h in (-0.7, -0.57, -0.14, 0.16, 0.56, 0.72, 0.77):
            b.lathe("Brass", [0, h, 0], [(0, 0.031), (0.016, 0.042), (0.036, 0.03)], 10)
        b.torus("Brass", [0, 0.985, 0], 0.136, 0.014, R.from_euler("x", pi / 2), n=32)
        for s in (-1, 1):
            b.rod("Brass", (0, 0.77, 0), (0.14 * s, 0.96, 0), 0.038, 6, 0.011)
            b.rod("Brass", (0.14 * s, 0.96, 0), (0.11 * s, 1.21, 0), 0.019, 6, 0.001)
        b.lathe("Coal", [0, 0.98, 0], [(-0.115, 0.001), (0, 0.044), (0.1, 0.001)], 6)
    elif i == 3:
        gear(b, "wooden-longbow", "Brass", 0.766, angle=180)
    elif i == 5:
        gear(b, "viking-battle-axe", "Silver", 0.69, (0, 0.55, 0))
    else:
        scale = {0: 0.765, 4: 0.645, 7: 0.735, 8: 0.807}[i]
        gear(
            b,
            "claymore-greatsword" if i in (8, 0, 7) else "medieval-longsword",
            "Silver",
            scale,
            (0, 0.76, 0),
            90,
        )
        if i == 8:
            for s in (-1, 1):
                b.rod("Brass", [0, 0.145, 0], [s * 0.27, 0.27, 0], 0.033, 7, 0.003)
                b.rod(
                    "Brass", [s * 0.035, 0.18, 0], [s * 0.098, 0.46, 0], 0.022, 6, 0.001
                )
                b.rod(
                    "Coal", [0, 0.202, 0.017 * s], [0, 1.20, 0.01 * s], 0.007, 5, 0.001
                )
            b.lathe(
                "Brass",
                [0, -0.175, 0],
                [(-0.071, 0.002), (0, 0.054), (0.04, 0.033)],
                10,
            )


def equip(g, i):
    _, positions, _ = g.poses()
    P = {j: p[0] for j, p in positions.items()}
    b = Build(g)
    # Keep the baked skin and PBR maps, discard the uniform rehearsal swords.
    mesh = g.data["meshes"][0]
    mesh["primitives"] = mesh["primitives"][:1]
    base = mesh["primitives"][0]
    pbr = g.data["materials"][0]["pbrMetallicRoughness"]
    pbr["baseColorFactor"] = (
        [0.46, 0.45, 0.385, 1.0] if i != 8 else [0.24, 0.194, 0.147, 1.0]
    )
    pbr["roughnessFactor"] = 0.75
    b.mat("Noir", [0.31, 0.37, 0.43], 0.74, 0.48, surface="metal_plate_02")
    b.mat("Silver", [0.85, 0.88, 0.9], 0.86, 0.21, surface="metal_plate_02")
    b.mat("Brass", [0.75, 0.443, 0.162], 0.815, 0.36)
    b.mat("Wrap", [0.142, 0.159, 0.181], 0.075, 0.78, surface="brown_leather")
    b.mat(
        "Coal",
        [0.68, 0.28, 0.044],
        glow=[1, 0.281, 0.023] if i != 1 else [0.2, 0.61, 1],
    )
    covered = i in (0, 2, 7, 8)
    if covered:
        vertices = g.read(base["attributes"]["POSITION"])
        idx = g.read(base["indices"]).reshape(-1, 3)
        base["indices"] = g.add(
            idx[vertices[idx, 1].max(axis=1) < P[14][1] - 0.02].reshape(-1, 1), 5125
        )
    b.move(P[14], joint=14)
    if covered:
        # The attached helm starts below the neck. Remove the display pedestal.
        b.lathe(
            "Wrap",
            [0, 0, -0.02],
            [(-0.18, 0.099), (-0.036, 0.089), (0.042, 0.069), (0.129, 0.047)],
            24,
            1.11,
        )
        if i in (0, 2, 7):
            if i in (0, 2):
                gear(
                    b,
                    "medieval-knight-helmet",
                    "Silver" if i == 2 else "Noir",
                    0.228,
                    (0, 0.176, 0.055),
                    cut=-0.68,
                )
            else:
                gear(
                    b,
                    "great-helm-crusader-helmet",
                    "Noir",
                    0.208,
                    (0, 0.115, 0.1),
                    cut=-0.68,
                )
            if i == 0:
                for side in [-1, 1]:
                    for j in range(5):
                        b.rod(
                            "Brass",
                            [side * 0.097, 0.056 - 0.02 * j, -0.015],
                            [side * (0.18 - j * 0.013), 0.282 - j * 0.042, -0.177],
                            0.019,
                            5,
                            0.002,
                        )
            if i == 2:
                b.torus("Brass", [0, 0.12, 0.02], 0.179, 0.009, R.from_euler("x", 0.26))
        else:
            b.lathe(
                "Noir",
                [0, 0, 0.02],
                [
                    (-0.151, 0.094),
                    (-0.066, 0.126),
                    (0.032, 0.14),
                    (0.112, 0.155),
                    (0.211, 0.1),
                    (0.25, 0.004),
                ],
                25,
                1.12,
            )
            b.lathe(
                "Brass",
                [0, 0.093, 0.015],
                [
                    (-0.02, 0.16),
                    (-0.014, 0.173),
                    (0.002, 0.172),
                    (0.01, 0.16),
                    (0.038, 0.158),
                    (0.047, 0.173),
                    (0.056, 0.16),
                ],
                32,
                1.12,
            )
            for j in range(15):
                a = j * tau / 15
                d = np.array([sin(a), 0, cos(a)])
                p = d * 0.166 + [0, 0.115, 0.012]
                tip = d * (0.306 if j % 3 == 0 else 0.253) + [
                    0,
                    0.54 if j % 3 == 0 else 0.348,
                    0.006,
                ]
                b.rod("Noir", p, tip, 0.047, 6, 0.001)
                b.rod("Brass", p + 0.048 * d, tip, 0.008, 5, 0.001)
                b.rod(
                    "Brass",
                    d * 0.156 + [0, 0.085, 0.028],
                    d * 0.107 + [0, -0.143, 0.024],
                    0.014,
                    5,
                    0.003,
                )
            for s in (-1, 1):
                b.rod(
                    "Coal",
                    [0.018 * s, 0.048, 0.186],
                    [0.096 * s, 0.063, 0.156],
                    0.011,
                    6,
                    0.004,
                )
                b.rod(
                    "Brass",
                    [0, 0.093, 0.204],
                    [0.136 * s, 0.09, 0.151],
                    0.019,
                    6,
                    0.001,
                )
            b.rod("Brass", [0, 0.096, 0.201], [0, -0.103, 0.188], 0.022, 7, 0.001)
    else:
        for k in range(4 if i != 5 else 0):
            b.lathe(
                "Wrap",
                [0, 0.011 - 0.021 * k, 0.029],
                [(-0.076, 0.09), (-0.053, 0.117), (-0.035, 0.126), (0.008, 0.102)],
                33,
                1.22,
                R.from_euler("z", (-1) ** k * 0.19),
            )
    b.move(P[20], joint=20)
    if i in (0, 5, 7, 8):
        gear(
            b,
            "plate-armor-breastplate",
            "Noir",
            0.341 if i == 8 else 0.303,
            (0, -0.51, 0.171),
        )
    for side in (-1, 1):
        # Nested plates with a raised, contrasting edge along each shoulder.
        for j in range(3 if i in (0, 5, 7, 8) else 1 if i == 2 else 0):
            joint = 18 if side < 0 else 10
            size = (0.171 if i == 8 else 0.135 if i in (0, 5, 7) else 0.111) - j * 0.012
            shift = P[joint] + [side * (0.038 + 0.04 * j), 0.01 - 0.066 * j, 0]
            b.move(shift, R.from_euler("z", -side * (0.36 + j * 0.15)), joint)
            b.lathe(
                "Noir",
                [0, 0, 0],
                [
                    (-0.063, size * 0.88),
                    (-0.051, size),
                    (-0.013, size * 1.025),
                    (0.059, size * 0.88),
                    (0.1, size * 0.46),
                    (0.115, 0.001),
                ],
                24,
                1.105,
                uv=2.5,
            )
            if i in (0, 7, 8):
                for a in np.linspace(-1.28, 1.28, 9):
                    d = np.array([sin(a), 0.0, 1.105 * cos(a)])
                    b.rod(
                        "Brass",
                        d * size * 1.026 + [0, -0.02, 0],
                        d * size * 1.081 + [0, -0.02, 0],
                        0.008,
                        7,
                        0.004,
                    )
                    if not j:
                        b.rod(
                            "Brass",
                            d * size * 0.962 + [0, 0.033, 0],
                            d * size * 0.5 + [0, 0.104, 0],
                            0.006,
                            6,
                            0.002,
                        )
            b.lathe(
                "Brass",
                [0, 0, 0],
                [(-0.058, size * 1.03), (-0.045, size * 1.04), (-0.039, size * 1.02)],
                18,
                1.13,
            )
            if i == 8 and not j:
                for k in (-1, 0, 1):
                    b.rod(
                        "Brass",
                        [0.076 * side, 0.041, k * 0.118],
                        [side * 0.23, 0.35 - abs(k) * 0.101, k * 0.185],
                        0.052,
                        6,
                        0.001,
                    )
        b.move(P[20], joint=20)
        for j in range(4 if i == 8 else 0):
            b.rod(
                "Brass",
                [side * (0.04 + 0.009 * j), -0.14 + j * 0.033, 0.205],
                [side * 0.19, -0.06 + j * 0.031, 0.138],
                0.007,
                6,
            )
        if i == 8:
            # Articulated tassets and greaves shield the exposed leg joints.
            shin = 2 if side == 1 else 6
            thigh = shin + 1
            b.move(P[thigh], R.from_euler("z", side * 0.19), thigh)
            for k in range(4):
                off = [side * 0.027, -0.065 * k, 0.008]
                b.lathe(
                    "Noir",
                    off,
                    [(-0.135, 0.135), (-0.087, 0.136), (-0.027, 0.114), (0.01, 0.111)],
                    17,
                    1.22,
                )
                b.lathe(
                    "Brass",
                    off,
                    [(-0.136, 0.135), (-0.126, 0.14), (-0.119, 0.138)],
                    17,
                    1.235,
                )
            b.move(P[shin], R.from_euler("x", 0.32), shin)
            b.lathe(
                "Noir",
                [0, 0, 0],
                [
                    (-0.391, 0.067),
                    (-0.26, 0.084),
                    (-0.198, 0.109),
                    (-0.101, 0.099),
                    (-0.025, 0.106),
                    (0.021, 0.101),
                    (0.112, 0.031),
                ],
                19,
                1.15,
            )
            for h, r in [(-0.35, 0.08), (-0.22, 0.112), (-0.033, 0.112)]:
                b.lathe(
                    "Brass",
                    [0, h, 0],
                    [(-0.009, r - 0.01), (0.003, r), (0.017, r - 0.005)],
                    19,
                    1.16,
                )
            for d in [-1, 1]:
                b.rod(
                    "Brass",
                    [0, 0.121, 0.074],
                    [0.105 * d, -0.023, 0.061],
                    0.016,
                    6,
                    0.008,
                )
                b.rod(
                    "Brass",
                    [0, -0.236, 0.115],
                    [0.105 * d, -0.023, 0.061],
                    0.006,
                    6,
                    0.012,
                )
    # These imported rigs have one bone for the entire open hand. Fold the
    # distal palm around the haft and layer articulated finger plates over it.
    attrs = base["attributes"]
    joints = g.read(attrs["JOINTS_0"])
    weights = g.read(attrs["WEIGHTS_0"])
    order = g.data["skins"][0]["joints"]
    v = g.read(attrs["POSITION"])
    for joint in [16, 8] if i in (0, 7) else [16]:
        bound = (weights * (joints == order.index(joint))).sum(1) > 0.38
        palm = v[bound] - P[joint]
        palm[:, 1] = np.maximum(-0.095, palm[:, 1] * 0.72)
        palm[:, 0] *= 0.62
        palm[:, 2] *= 0.63
        v[bound] = palm + P[joint]
        b.move(P[joint] + [0, -0.033, 0.041], joint=joint)
        b.lathe(
            "Wrap",
            [0, 0, 0],
            [(-0.078, 0.012), (-0.055, 0.062), (0.04, 0.061), (0.078, 0.004)],
            15,
            1.06,
        )
        for finger in range(4):
            h = (finger - 1.5) * 0.03
            b.lathe(
                "Noir",
                [0, h, 0.025],
                [(-0.013, 0.044), (-0.006, 0.056), (0.007, 0.054), (0.013, 0.041)],
                12,
                1.09,
            )
        b.rod("Noir", [0.041, 0.045, 0.03], [0.044, -0.027, 0.079], 0.021, 9, 0.018)
        b.lathe(
            "Brass",
            [0, 0.029, 0],
            [(-0.004, 0.065), (0.006, 0.068), (0.009, 0.066)],
            16,
            1.09,
        )
    attrs["POSITION"] = g.add(v)
    b.move(P[16] + [0, -0.033, 0.065], joint=16)
    weapon(b, i)
    if i in (0, 7):
        b.move(P[8] + [0.035, -0.063, 0.134], joint=8)
        gear(b, "knight-heater-shield", "Noir", 0.474)
        for r in [0.094, 0.14, 0.154]:
            b.torus("Brass", [0, 0.04, 0.061], r, 0.005, R.from_euler("x", pi / 2))
        for a in np.arange(16) * tau / 16:
            d = np.array([sin(a), cos(a), 0])
            b.rod(
                "Brass",
                d * 0.104 + [0, 0.04, 0.058],
                d * (0.233 if a % (tau / 4) < 0.01 else 0.167) + [0, 0.04, 0.068],
                0.012,
                5,
                0.001,
            )
    if i == 3:
        b.move(P[20] + [0.135, -0.183, -0.394], R.from_euler("z", -0.47), 20)
        b.lathe("Wrap", [0, 0, 0], [(-0.26, 0.066), (0.17, 0.091), (0.18, 0.078)], 15)
        for j in range(7):
            a = j * tau / 7
            x, z = 0.064 * sin(a), 0.064 * cos(a)
            h = 0.504 + 0.055 * cos(13 * a)
            b.rod("Brass", [x, 0.15, z], [x, h, z], 0.007, 6)
            b.rod("Wrap", [x, h - 0.16, z], [x * 1.4, h, z * 1.4], 0.007, 5, 0.021)
    b.finish()
    return cape(g, i, [1.22, 1.26, 1.19, 0.72, 0.91, 0.94, 0, 1.06, 1.325][i], P[20])
