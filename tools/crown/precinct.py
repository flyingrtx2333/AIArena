"""The drowned abbey. Physical stone relief, tracery, bronze inlay and ruin silhouettes."""

import json
import sys
from math import cos, pi, sin, tau
from pathlib import Path
from random import Random

import numpy as np
from director import FIRE
from forge import Build, blank
from grove import foliage
from rig import GLB, PACK
from scipy.spatial.transform import Rotation as R

PLINTHS = [
    (21.4, -8.47),
    (33.6, -8.47),
    (20.3, 6),
    (36, 29.5),
    (45, 29.5),
    (65, 10.7),
    (73, 25),
]
UP = R.from_euler("x", pi / 2)
RNG = Random(274)
rand = RNG.uniform


def stone(b, architecture=True):
    b.mat("Weathered", [0.32, 0.34, 0.36], rough=0.81, surface="castle_brick_broken_06")
    if architecture:
        b.mat("Slate", [0.245, 0.258, 0.23], rough=0.76, surface="mossy_sandstone")
    b.mat("Gilt", [0.69, 0.365, 0.126], 0.86, 0.31)
    b.mat("Iron", [0.13, 0.135, 0.133], 0.7, 0.43)
    if architecture:
        b.mat("Wine", [0.193, 0.022, 0.016], rough=0.78, surface="brown_leather")
    b.mat("Ember", [1, 0.38, 0.032], glow=[1, 0.285, 0.028])


def paving(out):
    RNG.seed(274)
    b = Build(blank("Paving"))
    for m, c, r in [("Court", 0.34, 0.52), ("Worn", 0.25, 0.32), ("Pale", 0.44, 0.67)]:
        b.mat(m, [c * 0.8, c * 0.91, c], rough=r, surface="monastery_stone_floor")
    b.mat("Moss", [0.33, 0.37, 0.33], rough=0.81, surface="grassy_cobblestone")
    b.mat("Soil", [0.35, 0.30, 0.31], rough=0.72, surface="brown_mud_leaves_01")
    b.mat("Gilt", [0.59, 0.335, 0.103], 0.83, 0.225)
    b.mat("Joint", [0.048, 0.053, 0.06], 0.3, 0.43)
    b.mat("Film", [0.062, 0.078, 0.083], 0.23, 0.192)
    b.box("Joint", [43, -0.135, 8], [88, 0.19, 66])
    # Continuous texture coordinates through the individual bevelled flagstones.
    for row in range(-18, 39):
        for col in range(9, 70):
            x = col * 1.215 + (row % 2) * 0.607
            z = row * 0.94
            if x > 38 and z < 6:
                continue
            m = RNG.choices(["Court", "Worn", "Pale"], [6, 2, 1])[0]
            # Grass and earth reclaim entire courses around the periphery.
            exposed = (
                24 < x < 31.5
                and -6.2 < z < 25
                or x > 30
                and (12 < z < 18.7 or 21 < z < 27 or x > 52 and 16 < z < 23)
            )
            wear = (
                sin(x * 1.07 + z * 0.7) + cos(z * 0.92 - x * 0.456) + rand(-0.51, 0.51)
            )
            if not exposed or wear > 1.72:
                m = "Moss" if wear > -0.8 else "Soil"
            h = rand(-0.019, 0.01) if exposed else rand(-0.053, 0.045)
            e = 0.605 - rand(0.001, 0.009)
            w = 0.468 - rand(0.001, 0.006)
            v = np.array(
                [
                    [-e + 0.05, -w],
                    [e - 0.035, -w],
                    [e, -w + 0.044],
                    [e, w - 0.055],
                    [e - 0.037, w],
                    [-e + 0.03, w],
                    [-e, w - 0.04],
                    [-e, -w + 0.035],
                ]
            )
            v += np.array([[rand(-0.019, 0.019), rand(-0.02, 0.02)] for _ in range(8)])
            uv = np.stack([(v[:, 0] + x) / 3.8, (v[:, 1] + z) / 3.8], 1)
            loops = [
                np.column_stack([v[:, 0] * s + x, np.full(8, y), v[:, 1] * s + z])
                for s, y in [(0.967, h), (1, h - 0.021), (1, -0.061)]
            ]
            idx = [[0, i + 1, i] for i in range(1, 7)]
            for j in [0, 8]:
                for k in range(8):
                    a = j + k
                    d = j + (k + 1) % 8
                    idx.extend([[a, d, a + 8], [d, d + 8, a + 8]])
            b.mesh(m, np.vstack(loops), idx, np.tile(uv, (3, 1)))
    for x, z, radius in [
        (27.5, -2, 5.1),
        (27.5, 15, 4.8),
        (52.3, 18, 3.75),
        (67, 18.7, 2.55),
    ]:
        for r in (1.4, radius - 0.09, radius):
            b.torus("Gilt", [x, 0.006, z], r, 0.014, n=128)
        for i in range(16):
            a = tau * i / 16
            b.move([x, 0.015, z], R.from_euler("y", a))
            r = radius * 0.79
            b.rod("Gilt", (0, 0, r), (0.14, 0, r + 0.22), 0.012, 4)
            b.rod("Gilt", (0, 0, r), (-0.14, 0, r + 0.22), 0.012, 4)
            if i % 2 == 0:
                b.rod("Gilt", (0, 0, r - 0.05), (0, 0, 1.57), 0.022, 5, 0.003)
                b.box(
                    "Gilt",
                    (0, 0, r + 0.31),
                    (0.08, 0.013, 0.08),
                    R.from_euler("y", pi / 4),
                )
        b.move()
    # Shallow pools settle in low spots across several courses of stone.
    for _ in range(176):
        x, z = rand(16, 72), rand(-10, 33)
        if x > 37 and z < 9:
            continue
        r = rand(0.35, 1.65)
        # One radial distance per angle keeps adjacent triangles consistently
        # wound. Independent x/z jitter used to flip the reflected sky to black.
        a = np.arange(40) * tau / 40
        phase = rand(-pi, pi)
        radial = r * (
            1
            + 0.16 * np.sin(3 * a + phase)
            + 0.094 * np.sin(7 * a)
            + 0.046 * np.cos(11 * a - phase)
        )
        ring = np.column_stack(
            (
                x + radial * np.cos(a),
                np.full_like(a, -0.003),
                z + 0.54 * radial * np.sin(a),
            )
        )
        pts = np.vstack((ring, [x, -0.003, z]))
        b.mesh("Film", pts, [[40, (j + 1) % 40, j] for j in range(40)])
    b.finish().save(out / "Paving.glb")


def statue(out):
    folder = PACK / "library/keep/gothic_statue"
    g = GLB.__new__(GLB)
    g.data = json.loads(next(folder.glob("*.gltf")).read_text())
    g.bin = bytearray((folder / g.data["buffers"][0].pop("uri")).read_bytes())
    # Bake the pivot to the pedestal base so placement is independent of importer settings.
    v = g.read(0)
    v[:, 1] -= v[:, 1].min()
    v[:, 2] -= (v[:, 2].min() + v[:, 2].max()) * 0.5
    g.data["meshes"][0]["primitives"][0]["attributes"]["POSITION"] = g.add(v)
    g.data["nodes"] = [{"mesh": 0, "name": "Vigil"}]
    g.data["meshes"][0]["name"] = "Vigil"
    g.data["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"] = [
        0.4,
        0.41,
        0.415,
        1,
    ]
    for img in g.data["images"]:
        raw = (folder / img.pop("uri")).read_bytes()
        img["bufferView"] = len(g.data["bufferViews"])
        g.data["bufferViews"].append(
            {"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(raw)}
        )
        g.bin.extend(raw)
        g.bin.extend(b"\0" * (-len(g.bin) % 4))
    g.save(out / "Vigil.glb")


def column(b, x, z, h, s=1):
    profile = [
        (-0.1, 1),
        (0.4, 1),
        (0.45, 0.94),
        (0.49, 0.94),
        (0.65, 0.79),
        (0.77, 0.78),
        (0.81, 0.84),
        (0.91, 0.84),
        (1, 0.64),
        (1.3, 0.64),
        (1.36, 0.56),
        (h - 1.42, 0.50),
        (h - 1.34, 0.63),
        (h - 1.19, 0.63),
        (h - 0.84, 0.8),
        (h - 0.8, 0.85),
        (h - 0.35, 0.85),
        (h - 0.25, 0.95),
        (h, 1.02),
        (h, 0.01),
    ]
    b.lathe("Weathered", [x, 0, z], [(y, r * s) for y, r in profile], 14, uv=0.47)
    for y in [1.4, h - 1.37, h - 0.37]:
        b.torus(
            "Gilt",
            [x, y, z],
            (0.57 if y < 2 else 0.63 if y < h - 1 else 0.87) * s,
            0.03 * s,
            n=20,
            cross=5,
        )
    for a in np.arange(8) * tau / 8:
        b.rod(
            "Slate",
            [x + cos(a) * 0.56 * s, 1.23, z + sin(a) * 0.56 * s],
            [x + cos(a) * 0.5 * s, h - 1.24, z + sin(a) * 0.5 * s],
            0.109 * s,
            7,
            0.088 * s,
        )
    b.lathe(
        "Slate",
        [x, h - 0.06, z],
        [
            (0, 0.8 * s),
            (0.38, 0.77 * s),
            (0.52, 0.47 * s),
            (1.84, 0.32 * s),
            (1.9, 0.39 * s),
            (2.13, 0.37 * s),
            (4.8, 0.005),
        ],
        8,
    )


def arch(b, x, z, w, h):
    for a in [-1, 1]:
        # Compound lancet ribs springing from each capital.
        for depth, r, mat in [
            (0, 0.415, "Weathered"),
            (0.41, 0.13, "Slate"),
            (-0.41, 0.13, "Slate"),
            (0.54, 0.038, "Gilt"),
        ]:
            v = []
            for angle in np.linspace(0, pi / 3, 21):
                s, c = sin(angle), cos(angle)
                v.append(
                    [
                        [
                            x + a * (w * (c - 0.5) + r * c * cos(t)),
                            h + w * s + r * s * cos(t),
                            z + depth + r * sin(t),
                        ]
                        for t in np.linspace(0, tau, 10)
                    ]
                )
            b.sheet(mat, v, tau * r, w * 0.46, invert=a < 0)
        for n in range(12):
            angle = (n + 0.5) * pi / 36
            b.box(
                "Slate",
                [
                    x + a * (w * (cos(angle) - 0.5) + 0.64 * cos(angle)),
                    h + (w + 0.64) * sin(angle),
                    z,
                ],
                (0.64, w * pi / 36 * 0.98, 0.78),
                R.from_euler("z", a * angle),
                0.4,
            )
    b.rod("Iron", [x - w * 0.5, h + 0.82, z], [x + w * 0.5, h + 0.82, z], 0.051)


def standard(b, x, y, z, w, h):
    rows = 48
    cols = 36
    edges = [rand(-0.06, 0.25) for _ in range(cols + 1)]
    for i in (4, 10, 15, 22, 24, 31):
        edges[i] += rand(0.2, 0.84)
    v = []
    for t in np.linspace(0, 1, rows):
        row = []
        for i, s in enumerate(np.linspace(-0.5, 0.5, cols + 1)):
            wind = t * (0.61 * sin(1.35 * t + s) + 0.08 * cos(t * 7 + s))
            row.append(
                [
                    x + s * w + wind,
                    y - t * h + (edges[i] + 1.1 * abs(s)) * t**3,
                    z + 0.08 * sin(26 * s + t * 2) + 0.22 * t * cos(t * 5.2 + s * 6),
                ]
            )
        v.append(row)
    b.sheet("Wine", v, 1, 3)
    v = np.array(v)
    for j in (2, cols - 3):
        b.sheet("Gilt", v[:, j : j + 2] + [0, 0, 0.009])


def gallery(b, p, yaw, count, w, h, banners=True):
    b.move(p, R.from_euler("y", yaw))
    for i in range(count + 1):
        x = i * w
        column(b, x, 0, h, 0.86 if w < 6 else 1.13)
        if i == count:
            break
        arch(b, x + w / 2, 0, w, h - 0.35)
        if banners and i % 2 == 0:
            standard(b, x + w * 0.5, h + 0.81, 0.3, w * 0.42, h * 0.94)
        b.box("Weathered", [x + w / 2, 0.42, 0], [w, 0.8, 0.82], uv=0.48)
        b.box("Slate", [x + w / 2, 0.93, 0], [w, 0.19, 0.93], uv=0.48)
        for j in range(1, 14):
            b.rod(
                "Iron",
                [x + w * j / 14, 0.9, 0],
                [x + w * j / 14, rand(1.49, 2.25), 0],
                0.034,
                5,
                0.005,
            )
    b.move()


def astrolabe(b, x, y, z, r):
    b.move([x, y, z])
    for length, size, mat in [
        (1, 0.103, "Slate"),
        (0.944, 0.028, "Gilt"),
        (0.868, 0.063, "Iron"),
        (0.85, 0.016, "Gilt"),
        (0.482, 0.056, "Gilt"),
        (0.446, 0.013, "Ember"),
        (0.42, 0.12, "Iron"),
    ]:
        b.torus(mat, [0, 0, 0], r * length, size, UP, n=112)
    for i in range(64):
        a = i * tau / 64
        d = sin(a)
        c = cos(a)
        b.rod(
            "Gilt",
            [r * d * 0.86, r * c * 0.86, 0],
            [r * d * 0.994, r * c * 0.994, 0],
            0.016,
            5,
        )
        if i % 4 == 0:
            b.rod(
                "Iron",
                [r * d * 0.438, r * c * 0.438, 0],
                [r * d * 0.85, r * c * 0.85, 0],
                0.067,
                7,
                0.019,
            )
            b.torus(
                "Gilt", [r * d * 0.665, r * c * 0.665, 0], r * 0.132, 0.023, UP, n=28
            )
            b.rod(
                "Gilt",
                [r * d, r * c, 0],
                [
                    r * d * (1.17 if i % 8 else 1.32),
                    r * c * (1.17 if i % 8 else 1.32),
                    0,
                ],
                0.091,
                5,
                0.002,
            )
    b.move()


def shrine(out):
    RNG.seed(211)
    b = Build(blank("Sanctum"))
    stone(b)
    # Rays pass between the nave's columns. Nothing crosses a camera corridor.
    gallery(b, [5, -0.07, -13.6], 0, 5, 9, 10, False)
    gallery(b, [17, 0, -12], -pi / 2, 7, 6, 8)
    gallery(b, [37, 0, 5.6], pi / 2, 3, 6, 8)
    gallery(b, [16, 0, 32.4], 0, 10, 6.1, 8)
    gallery(b, [35, 0, 7.8], 0, 7, 6.1, 6.7)
    gallery(b, [78, 0, 5], -pi / 2, 5, 6.1, 10, False)
    gallery(b, [34, 0, 19.9], 0, 2, 6, 5.3, False)
    for x, z, w in [(68.8, 18.6, 9.9), (55.8, 18.6, 10.5)]:
        b.move([x, 0, z], R.from_euler("y", pi / 2))
        for sign in (-1, 1):
            column(b, w * sign / 2, 0, 8)
        arch(b, 0, 0, w, 7.6)
        b.move()
    astrolabe(b, 27.5, 6.9, -12.2, 4.1)
    for k in [-1, 1]:
        for j in range(3):
            x = 27.5 + k * (8 + j * 1.83)
            standard(b, x, 13, -11.3, 1.45, rand(6.4, 11.5))
    # Stepped plinths and votive candles.
    for n in range(9):
        b.box(
            "Slate",
            [27.5, 0.15 * n - 0.08, -10.6 - 0.41 * n],
            [18 - n, 0.27, 4.3],
            uv=0.44,
        )
    for x, z in PLINTHS:
        b.lathe(
            "Slate",
            [x, 0, z],
            [
                (-0.22, 1.7),
                (0.4, 1.7),
                (0.65, 1.37),
                (1.46, 1.31),
                (1.6, 1.46),
                (1.85, 1.46),
                (1.87, 0.01),
            ],
            10,
            uv=0.43,
        )
    b.finish().save(out / "Sanctum.glb")


def scatter(out):
    RNG.seed(274)
    b = Build(blank("Offering"))
    stone(b, architecture=False)
    for x, z in FIRE:
        b.lathe(
            "Iron",
            [x, 0, z],
            [
                (0, 0.48),
                (0.25, 0.39),
                (0.39, 0.22),
                (1.02, 0.14),
                (1.1, 0.29),
                (1.29, 0.48),
                (1.43, 0.51),
                (1.43, 0.45),
                (1.27, 0.27),
                (1.25, 0.01),
            ],
            14,
        )
        for y, r in [(1.37, 0.51), (1.06, 0.23), (0.31, 0.34)]:
            b.torus("Gilt", [x, y, z], r, 0.022, n=24)
        for j in range(14):
            a = tau * j / 14
            b.rod(
                "Iron",
                [x + 0.38 * sin(a), 1.29, z + 0.38 * cos(a)],
                [x + 0.57 * sin(a), 1.7, z + 0.57 * cos(a)],
                0.055,
                6,
                0.002,
            )
            b.rod(
                "Ember",
                [x + rand(-0.22, 0.22), 1.29, z + rand(-0.22, 0.22)],
                [x + rand(-0.12, 0.32), rand(1.58, 1.81), z + rand(-0.19, 0.19)],
                rand(0.06, 0.146),
                6,
                0.005,
            )
        for _ in range(14):
            dx, dz = rand(-1.3, 1.3), rand(-1.1, 1.1)
            h = rand(0.11, 0.48)
            r = rand(0.023, 0.052)
            b.lathe(
                "Weathered",
                [x + dx, 0, z + dz],
                [(0.01, r), (h, r), (h + 0.002, 0.001)],
                6,
            )
            b.rod(
                "Ember",
                [x + dx, h, z + dz],
                [x + dx + 0.014, h + 0.068, z + dz],
                0.019,
                5,
                0.002,
            )
    foliage(b)
    b.finish().save(out / "Offering.glb")


if __name__ == "__main__":
    dest = Path(sys.argv[1])
    dest.mkdir(exist_ok=True, parents=True)
    for fn in (paving, statue, shrine, scatter):
        fn(dest)
