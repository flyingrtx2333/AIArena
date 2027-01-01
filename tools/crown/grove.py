"""Vegetation, scree and eroded cliff courses for the abandoned court."""

import json
from functools import lru_cache
from math import cos, sin, tau
from random import Random

import meshoptimizer
import numpy as np
from forge import unit
from rig import GLB, PACK
from scipy.spatial.transform import Rotation as R

WILD = PACK / "library/wild"


@lru_cache(None)
def survey(name, mesh, budget):
    """Keep the original UV islands and surveyed normals when reducing distant scans."""
    folder = WILD / name
    g = GLB.__new__(GLB)
    g.data = json.loads(next(folder.glob("*.gltf")).read_text())
    g.bin = (folder / g.data["buffers"][0]["uri"]).read_bytes()
    p = g.data["meshes"][mesh]["primitives"][0]
    v, n, uv = [
        g.read(p["attributes"][k]) for k in ("POSITION", "NORMAL", "TEXCOORD_0")
    ]
    idx = g.read(p["indices"]).ravel().astype(np.uint32)
    dst = np.empty_like(idx)
    count = meshoptimizer.simplify(
        dst,
        idx,
        v,
        vertex_positions_stride=12,
        target_index_count=3 * budget,
        target_error=0.075,
    )
    keep, ids = np.unique(dst[:count], return_inverse=True)
    return v[keep], ids.reshape(-1, 3), uv[keep], n[keep]


def place(b, name, mesh, budget, p, size, yaw, lean=0):
    if name not in b.materials:
        folder = WILD / name
        d = json.loads(next(folder.glob("*.gltf")).read_text())
        mat = d["materials"][0]
        mat["name"] = name
        pbr = mat["pbrMetallicRoughness"]
        pbr.update(baseColorFactor=[0.44, 0.475, 0.46, 1], roughnessFactor=0.82)
        for item in (
            pbr["baseColorTexture"],
            mat["normalTexture"],
            pbr["metallicRoughnessTexture"],
        ):
            img = d["textures"][item["index"]]["source"]
            item["index"] = b.image(folder / d["images"][img]["uri"])
        if name != "rock_moss_set_01":
            mat["occlusionTexture"] = dict(
                pbr["metallicRoughnessTexture"], strength=0.81
            )
        b.materials[name] = len(b.g.data["materials"])
        b.g.data["materials"].append(mat)
    v, idx, uv, n = survey(name, mesh, budget)
    b.move(p, R.from_euler("YX", [yaw, lean]))
    b.mesh(name, v * size, idx, uv, unit(n / size))
    b.move()


def rubble(b, p, size, rotation):
    # Broken blocks have a buried base, chipped faces and a narrow bevel.
    # Fit the top to the erosion profile rather than leaving rectangular boxes.
    rng = Random(repr(p))
    e, w = size[0] / 2, size[2] / 2
    h = size[1]
    profile = np.array(
        [
            [-e * 0.6, -w],
            [e * 0.7, -w],
            [e, -w * 0.78],
            [e, w * 0.57],
            [e * 0.73, w],
            [-e * 0.8, w],
            [-e, w * 0.74],
            [-e, -w * 0.55],
        ]
    )
    loop = np.array([rng.uniform(0.61, 1.03) for _ in range(8)]) * h
    v = np.vstack(
        [
            np.column_stack((profile[:, 0] * s, loop * y, profile[:, 1] * s))
            for s, y in [(1.15, -1.4), (1, 0.24), (0.8, 0.48)]
        ]
    )
    idx = [[16, i + 17, i + 16] for i in range(1, 7)]
    for offset in (0, 8):
        for j in range(8):
            a = offset + j
            c = offset + (j + 1) % 8
            idx.extend([[a, a + 8, c], [c, a + 8, c + 8]])
    uv = np.column_stack([v[:, 0] + 0.47 * v[:, 1], v[:, 2] - 0.35 * v[:, 1]]) * 0.5
    b.move(p, rotation)
    b.mesh("Lichen", v, idx, uv)
    b.move()


def foliage(b):
    rng = Random(103)
    rand = rng.uniform
    b.mat("Heartwood", [0.33, 0.24, 0.17], rough=0.86, surface="dark_wooden_planks")
    b.mat("Lichen", [0.31, 0.32, 0.26], rough=0.79, surface="mossy_stone_wall")
    b.mat("Garnet", [0.265, 0.016, 0.009], rough=0.69, glow=[0.017, 0.001, 0])
    b.mat("Saffron", [0.67, 0.142, 0.012], rough=0.72, glow=[0.055, 0.008, 0.001])
    b.mat("Carmine", [0.62, 0.038, 0.007], rough=0.7, glow=[0.042, 0.003, 0.001])
    # Individual folded lobes on the flagstones and at the tips of the branches.
    leaf = np.array(
        [
            [0, 0.15, 0],
            [-0.24, 0, -0.39],
            [-0.79, 0.05, -0.27],
            [-0.44, 0.14, 0.04],
            [-0.97, 0, 0.53],
            [-0.32, 0.23, 0.34],
            [0, 0.09, 1.15],
            [0.23, 0.18, 0.41],
            [0.89, -0.07, 0.56],
            [0.35, 0.11, 0.04],
            [0.7, 0.1, -0.37],
            [0.15, 0, -0.29],
        ]
    )
    faces = np.array([[0, i, 1 + i % 11] for i in range(1, 12)])
    leaves = [[], [], []]

    def scatter(p, width, bank):
        a = rand(-0.12, 0.12) if bank else rand(-1.4, 1.4)
        v = (
            R.from_euler(
                "YXZ",
                [rand(-3.14, 3.14), a, rand(-0.12, 0.12) if bank else rand(-1.2, 1.2)],
            ).apply(leaf * width)
            + p
        )
        leaves[rng.choice([0, 0, 1, 2, 2, 2])].append(v)

    def branch(p, d, r, k):
        end = p + d
        bend = (
            p
            + d * rand(0.4, 0.65)
            + np.array([rand(-r, r), r * rand(-1.1, 1.4), rand(-r, r)])
        )
        b.rod("Heartwood", p, bend, r, 7, r * 0.86)
        b.rod("Heartwood", bend, end, r * 0.89, 7, r * 0.66 if k else 0.004)
        if not k:
            for _ in range(rng.randint(13, 28)):
                scatter(
                    end + [rand(-0.7, 0.7), rand(-0.26, 0.26), rand(-0.65, 0.65)],
                    rand(0.09, 0.24),
                    False,
                )
            return
        for j in range(3 if k != 2 else 2):
            turn = j * 2.05 + rand(-0.86, 0.86)
            axis = unit(
                0.52 * unit(d) + np.array([cos(turn), rand(-0.51, 0.93), sin(turn)])
            )
            branch(
                end,
                axis * np.linalg.norm(d) * rand(0.52, 0.84),
                r * rand(0.4, 0.64),
                k - 1,
            )

    trees = [
        (19, -5, 1.21),
        (35.5, -6.45, 1.37),
        (21.2, 3.0, 0.82),
        (34.7, 5.4, 0.71),
        (20, 15, 1.11),
        (25.4, 27, 1.2),
        (33, 10.4, 0.8),
        (39, 29, 1.09),
        (47.3, 9.85, 0.98),
        (53, 28.5, 1.17),
        (61.2, 10.4, 1.11),
        (67, 26.2, 0.89),
        (74.2, 12.4, 1.34),
    ]
    for x, z, size in trees:
        a = rand(-3, 3)
        place(b, "root_cluster_01", 0, 7500, (x, -0.33, z), size * 1.38, a)
        root = np.array([x, -0.2, z])
        knee = root + np.array([cos(a), 1.94, sin(a)]) * size
        b.rod("Heartwood", root, knee, size * 0.62, 11, 0.37 * size)
        for j in range(3):
            angle = a + j * 2.1
            branch(
                knee,
                np.array([cos(angle) * 1.65, rand(0.68, 2.82), sin(angle) * 1.65])
                * size,
                0.265 * size,
                3,
            )
    # Windrows collect around plinths. Keep the centre of the fight clear.
    for x, z in [
        (22.5, -5.1),
        (30.9, -5.4),
        (24, 1.3),
        (31, 1.2),
        (27.4, -2),
        (24, 9),
        (25.3, 15),
        (33, 16),
        (33, 24),
        (43, 14),
        (42, 24.7),
        (54, 16.2),
        (59, 19.6),
        (66, 18),
    ]:
        for _ in range(307):
            p = [x + rng.gauss(0, 1.92), rand(0.009, 0.032), z + rng.gauss(0, 0.76)]
            scatter(p, rand(0.034, 0.094), True)
    for m, vs in zip(("Garnet", "Saffron", "Carmine"), leaves):
        b.mesh(
            m,
            np.vstack(vs),
            faces[None, :, :] + np.arange(len(vs))[:, None, None] * len(leaf),
        )
    # Irregular strata replace the circular wall of identical spires.
    for j in range(47):
        a = tau * j / 47
        d = rand(39, 55)
        p = (43 + cos(a) * d, -rand(3, 9), 11 + sin(a) * d)
        place(
            b,
            "rock_face_01",
            0,
            3600,
            p,
            [rand(2.5, 5.1), rand(4.3, 9.1), rand(3, 6)],
            -a - 1.57,
            rand(-0.31, 0.12),
        )
    for x, z, yaw in [
        (16, -7, 1.3),
        (15, 6, 1.6),
        (15, 18, 1.52),
        (18, 31, 1.88),
        (32, 32, 3.4),
        (37, -5, -1.83),
        (41, 6, 0.16),
        (49, 6, -0.26),
        (57, 32, 3.17),
        (61, 7, -0.12),
        (73, 30, 3.25),
    ]:
        place(
            b,
            "rock_face_01",
            0,
            5200,
            (x, -0.66, z),
            [rand(1.5, 2.7), rand(1.2, 3.2), 1.7],
            yaw,
        )
    for x, z in [(x, z) for x, z, _ in trees] + [
        (22, -7),
        (33, -7.7),
        (29, -8.43),
        (21.2, 8.6),
        (31.2, 11),
        (23.4, 21),
        (37.5, 19.9),
        (43, 20),
        (53, 12),
        (47, 28),
        (58.4, 26),
        (69, 11),
    ]:
        for k in range(15):
            a = rand(0, tau)
            radius = rand(1.1, 3.7)
            s = rand(0.38, 0.96) if k < 3 else rand(0.045, 0.31)
            place(
                b,
                "rock_moss_set_01",
                rng.randrange(6),
                2300 if k < 3 else 430,
                [x + cos(a) * radius, -s * 0.24, z + sin(a) * radius],
                s,
                rand(0, tau),
                rand(-0.82, 0.82),
            )
        for k in range(5):
            # Tumbled sections of carved coursing break the regular gallery line.
            a = rand(0, tau)
            rubble(
                b,
                (x + cos(a) * 1.6, rand(-0.17, 0.42), z + sin(a) * 1.6),
                [rand(0.6, 1.42), rand(0.24, 0.73), rand(0.51, 1.27)],
                R.from_euler("xyz", [rand(-0.31, 0.56), a, rand(-0.64, 0.41)]),
            )
    for x, z in [
        (24, -6.32),
        (32.4, -3.1),
        (23, 2.6),
        (22, 13.1),
        (38.6, 11.5),
        (52, 25.2),
        (60, 12.2),
    ]:
        place(
            b, "dead_tree_trunk", 0, 5200, [x, -0.05, z], rand(0.75, 1.34), rand(-3, 3)
        )
    survey.cache_clear()
