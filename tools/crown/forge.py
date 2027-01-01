"""Build indexed hard surface, fabric and masonry geometry in glTF metres (Y up)."""

from collections import defaultdict
from math import tau

import numpy as np
from rig import GLB, PACK


def blank(name):
    g = GLB.__new__(GLB)
    g.bin = bytearray()
    g.data = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": name}],
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
        "meshes": [{"name": name, "primitives": []}],
        "materials": [],
    }
    return g


def unit(x):
    return x / np.maximum(1e-9, np.linalg.norm(x, axis=-1, keepdims=True))


class Build:
    def __init__(self, g):
        self.g = g
        self.materials = {}
        self.textures = {}
        self.shapes = defaultdict(list)
        self.axis = np.eye(3)
        self.origin = np.zeros(3)
        self.joint = None

    def image(self, path):
        if path in self.textures:
            return self.textures[path]
        raw = path.read_bytes()
        g = self.g
        vs = g.data["bufferViews"]
        imgs = g.data.setdefault("images", [])
        tex = g.data.setdefault("textures", [])
        vs.append({"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(raw)})
        g.bin.extend(raw)
        g.bin.extend(b"\0" * (-len(g.bin) % 4))
        imgs.append(
            {"name": path.stem, "bufferView": len(vs) - 1, "mimeType": "image/jpeg"}
        )
        tex.append({"source": len(imgs) - 1})
        self.textures[path] = len(tex) - 1
        return len(tex) - 1

    def mat(self, name, color, metal=0, rough=0.62, glow=None, surface=None):
        p = {
            "baseColorFactor": [*color, 1.0],
            "metallicFactor": metal,
            "roughnessFactor": rough,
        }
        mat = {"name": name, "doubleSided": True, "pbrMetallicRoughness": p}
        if glow:
            mat["emissiveFactor"] = glow
        if surface:
            folder = PACK / "library/surfaces" / surface

            def image(mark):
                return {"index": self.image(next(folder.glob("*_" + mark + "_*.jpg")))}

            p["baseColorTexture"] = image(
                "albedo" if surface == "brown_leather" else "diff"
            )
            # The DX data is used on a vertically reflected UV chart in the engine.
            mat["normalTexture"] = image("nor_dx")
            if not metal:
                p["metallicRoughnessTexture"] = image("arm")
                mat["occlusionTexture"] = dict(
                    p["metallicRoughnessTexture"], strength=0.83
                )
        self.materials[name] = len(self.g.data["materials"])
        self.g.data["materials"].append(mat)

    def move(self, p=(0, 0, 0), rotation=None, joint=None):
        self.origin = np.array(p)
        self.axis = np.eye(3) if rotation is None else rotation.as_matrix()
        self.joint = joint

    def mesh(self, mat, v, idx, uv=None, normal=None):
        v = np.asarray(v).reshape(-1, 3)
        idx = np.asarray(idx).reshape(-1, 3)
        if normal is None:
            normal = np.zeros_like(v, dtype=float)
            a, b, c = v[idx].transpose(1, 0, 2)
            n = unit(np.cross(b - a, c - a))
            for j in range(3):
                np.add.at(normal, idx[:, j], n)
            normal = unit(normal)
        if uv is None:
            uv = np.stack([v[:, 0] + v[:, 2] * 0.71, v[:, 1] + v[:, 2] * 0.43], 1)
        self.shapes[mat].append(
            (
                v @ self.axis.T + self.origin,
                idx,
                np.asarray(uv).reshape(-1, 2),
                np.asarray(normal).reshape(-1, 3) @ self.axis.T,
                self.joint,
            )
        )

    def sheet(self, mat, points, us=1, vs=1, invert=False):
        points = np.asarray(points, dtype=float)
        rows, cols, _ = points.shape
        row, col = np.mgrid[0:rows, 0:cols]
        a = (col + row * cols)[:-1, :-1].flatten()
        tris = np.column_stack(
            [a, a + 1, a + cols, a + cols, a + 1, a + cols + 1]
        ).reshape(-1, 3)
        self.mesh(
            mat,
            points,
            tris[:, ::-1] if invert else tris,
            np.stack([us * col / (cols - 1), vs * row / (rows - 1)], 2),
        )

    def lathe(self, mat, p, profile, n=12, squash=1, rot=None, uv=1):
        theta = np.linspace(0, tau, n + 1)
        height, r = np.array(profile, dtype=float).T[:, :, None]
        x, z = r * np.sin(theta), r * np.cos(theta) * squash
        v = np.stack([x, np.zeros_like(x) + height, z], -1)
        if rot is not None:
            v = v @ rot.as_matrix().T
        self.sheet(mat, v + p, uv * max(r.ravel()) * tau, uv * float(np.ptp(height)))

    def rod(self, mat, a, b, r, n=7, tip=None):
        a = np.asarray(a)
        d = np.asarray(b) - a
        Y = unit(d)
        X = unit(np.cross(Y, [0, 0, 1] if abs(Y[2]) < 0.9 else [1, 0, 0]))
        Z = np.cross(X, Y)
        theta = np.linspace(0, tau, n + 1)
        xy = np.outer(np.sin(theta), X) + np.outer(np.cos(theta), Z)
        self.sheet(
            mat,
            [a + r * xy, b + (r if tip is None else tip) * xy],
            tau * r,
            np.linalg.norm(d),
        )

    def torus(self, mat, p, r, thick, rot=None, span=tau, n=48, cross=6):
        theta = np.linspace(0, span, n + 1)
        phi = np.linspace(0, tau, cross + 1)[:, None]
        rad = r + thick * np.cos(phi)
        v = np.stack(
            [
                rad * np.sin(theta),
                thick * np.sin(phi) + np.zeros((1, n + 1)),
                rad * np.cos(theta),
            ],
            2,
        )
        if rot is not None:
            v = v @ rot.as_matrix().T
        self.sheet(mat, v + p, r * span, tau * thick)

    def box(self, mat, p, scale, rot=None, uv=1):
        verts = []
        textures = []
        indices = []
        normals = []
        for i in range(3):
            for sign in (1, -1):
                corners = np.roll(
                    np.array(
                        [[sign, -1, -1], [sign, 1, -1], [sign, 1, 1], [sign, -1, 1]]
                    ),
                    i,
                    axis=1,
                )
                norm = np.eye(3)[i] * sign
                v = corners * scale * 0.5
                textures.append((v + np.array(p))[:, [(i + 1) % 3, (i + 2) % 3]] * uv)
                inds = np.array([[0, 1, 2], [0, 2, 3]]) + len(verts) * 4
                indices.append(inds if sign > 0 else inds[:, ::-1])
                verts.append(v)
                normals.append([norm] * 4)
        v = np.concatenate(verts)
        N = np.concatenate(normals)
        if rot is not None:
            v = rot.apply(v)
            N = rot.apply(N)
        self.mesh(mat, v + p, np.concatenate(indices), np.concatenate(textures), N)

    def finish(self):
        g = self.g
        for mat, calls in self.shapes.items():
            vv, ii, uv, normals, joints = zip(*calls)
            count = [len(a) for a in vv]
            offset = np.cumsum([0, *count[:-1]])
            ids = np.concatenate([v + k for v, k in zip(ii, offset)]).reshape(-1, 1)
            attrs = {
                "POSITION": g.add(np.concatenate(vv)),
                "NORMAL": g.add(np.concatenate(normals)),
                "TEXCOORD_0": g.add(np.concatenate(uv)),
            }
            if "skins" in g.data:
                order = g.data["skins"][0]["joints"]
                bone = np.repeat([order.index(j) for j in joints], count)
                attrs["JOINTS_0"] = g.add(
                    np.column_stack([bone, np.zeros((len(bone), 3))]), 5123
                )
                attrs["WEIGHTS_0"] = g.add(
                    np.tile([1.0, 0.0, 0.0, 0.0], (len(bone), 1))
                )
            g.data["meshes"][0]["primitives"].append(
                {
                    "indices": g.add(ids, 5125),
                    "attributes": attrs,
                    "material": self.materials[mat],
                    "mode": 4,
                }
            )
        return g
