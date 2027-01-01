"""A pair of fractured gold arcs, tapered crenellations, and a glow material."""

import math
import sys
from pathlib import Path

from rig import GLB


def create(out):
    g = GLB.__new__(GLB)
    g.bin = bytearray()
    g.data = {
        "asset": {"version": "2.0"},
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "Crown", "mesh": 0}],
    }
    verts = []
    indices = []
    for side in (-1, 1):
        for j in range(33):
            a = 0.095 + (math.pi - 0.19) * j / 32
            for radius, base, tooth in (
                (0.19, 0.0, 0),
                (0.22, 0.075, 1),
                (0.201, 0.075, 1),
                (0.176, 0.0, 0),
            ):
                r = radius + 0.025 * tooth * (j % 8 == 4)
                verts.append(
                    [
                        side * r * math.sin(a),
                        base
                        + tooth * (0.029 * max(0, 4 - abs(j % 8 - 4)))
                        + side * 0.016,
                        r * math.cos(a),
                    ]
                )
            n = len(verts) - 4
            if j == 0:
                continue
            for k in range(4):
                i = n + k
                h = n + (k + 1) % 4
                face = [i - 4, h - 4, h, i - 4, h, i]
                indices.extend(face if side == 1 else face[::-1])
    g.data["materials"] = [
        {
            "name": "CrownGold",
            "doubleSided": True,
            "emissiveFactor": [1.0, 0.38, 0.025],
            "pbrMetallicRoughness": {
                "baseColorFactor": [1.0, 0.58, 0.13, 1.0],
                "metallicFactor": 0.72,
                "roughnessFactor": 0.25,
            },
        }
    ]
    g.data["meshes"] = [
        {
            "primitives": [
                {
                    "attributes": {"POSITION": g.add(verts)},
                    "material": 0,
                    "indices": g.add([[n] for n in indices], 5123),
                }
            ]
        }
    ]
    g.save(out / "relic.glb")


if __name__ == "__main__":
    create(Path(sys.argv[1]))
