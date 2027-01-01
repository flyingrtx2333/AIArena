"""Build the browser rigs from the unmodified FrameMark exports.

uv run --with numpy==2.6.0 --with pillow==13.0.0 --with meshoptimizer==0.2.30a0 \
    tools/web/life_rig.py /path/to/Tide.glb /path/to/Both.glb
"""
import ctypes as ct
import gzip
import io
import json
from pathlib import Path
import struct
import sys

import meshoptimizer
import numpy as np
from PIL import Image

PUBLIC = Path(__file__).resolve().parents[2] / "public/games/life"
TYPES = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
SHAPES = ("blink", "smile", "aa", "oh", "joy", "sad")


class Source:
    """These two exports use non-interleaved arrays and translation-only rest bones."""

    def __init__(self, path, version):
        with open(path, "rb") as file:
            assert file.read(4) == b"glTF"
            file.seek(12)
            length, kind = struct.unpack("<II", file.read(8))
            self.doc = json.loads(file.read(length))
            assert self.doc["asset"]["generator"] == "FrameMark · " + version
            file.read(8)
            self.data = file.read()
        self.images = {}

    def view(self, block):
        desc = self.doc["bufferViews"][block["bufferView"]]
        assert "byteStride" not in desc
        offset = desc.get("byteOffset", 0) + block.get("byteOffset", 0)
        return memoryview(self.data)[offset:offset + desc["byteLength"]]

    def array(self, index):
        a = self.doc["accessors"][index]
        width = {"VEC2": 2, "VEC3": 3, "VEC4": 4, "SCALAR": 1, "MAT4": 16}[a["type"]]
        dtype = TYPES[a["componentType"]]
        if "sparse" in a:
            assert "bufferView" not in a
            sparse = a["sparse"]
            ids = sparse["indices"]
            rows = np.frombuffer(self.view(ids), TYPES[ids["componentType"]])
            data = np.zeros((a["count"], width), dtype=dtype)
            data[rows] = np.frombuffer(self.view(sparse["values"]), dtype).reshape(-1, width)
        else:
            data = np.frombuffer(self.view(a), dtype, a["count"] * width).reshape(-1, width)
        if a.get("normalized"):
            data = data.astype("f") / np.iinfo(data.dtype).max
        return data

    def skeleton(self):
        skin, = self.doc["skins"]
        bones = [self.doc["nodes"][i] for i in skin["joints"]]
        assert skin["joints"] == list(range(len(bones)))
        parents = {i: j for j, bone in enumerate(bones) for i in bone.get("children", [])}
        bind = self.array(skin["inverseBindMatrices"])
        origin = []
        result = []
        for i, bone in enumerate(bones):
            parent = parents.get(i, -1)
            assert not {"scale", "rotation", "matrix"}.intersection(bone)
            offset = np.array(bone["translation"])
            origin.append(offset + (origin[parent] if parent >= 0 else 0))
            assert np.allclose(origin[-1], -bind[i, 12:15], atol=1e-5)
            result.append([bone["name"], parent, *offset.round(7).tolist()])
        return result

    def colors(self, mesh):
        attr = mesh["attributes"]
        mat = self.doc["materials"][mesh["material"]]["pbrMetallicRoughness"]
        color = np.array(mat.get("baseColorFactor", [1, 1, 1])[:3], dtype="f")
        if "COLOR_0" in attr:
            color = self.array(attr["COLOR_0"])[:, :3] * color
        # Bake the painted atlas into vertex colours before reducing geometry.
        if "baseColorTexture" in mat:
            source = self.doc["textures"][mat["baseColorTexture"]["index"]]["source"]
            if source not in self.images:
                raw = self.view(self.doc["images"][source])
                self.images[source] = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"))
            pixels = self.images[source]
            uv = self.array(attr["TEXCOORD_0"]) % 1
            x, y = (uv * pixels.shape[1::-1]).astype(int).T
            srgb = pixels[y % len(pixels), x % pixels.shape[1]].astype("f") / 255
            color = color * np.where(srgb < .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)
        assert color.ndim == 2
        return color


def region(claude, i):
    if i < 6:
        return "face"
    if (claude and (i == 11 or 66 <= i <= 75 or i == 95)) or (not claude and i >= 122):
        return "dress"
    if (claude and (22 <= i <= 57 or 63 <= i <= 65 or 86 <= i <= 89)) or (not claude and (8 <= i <= 22 or 41 <= i <= 71)):
        return "hair"
    return "body"


# The python binding omits this signature. ARM64 needs it to pass the
# target error in a floating point register rather than as a variadic arg.
_simplify = meshoptimizer.simplifier.lib.meshopt_simplifyWithAttributes
_ptr, _size = ct.c_void_p, ct.c_size_t
_simplify.argtypes = [_ptr, _ptr, _size, _ptr, _size, _size, _ptr, _size,
                      _ptr, _size, _ptr, _size, ct.c_float, ct.c_uint, _ptr]
_simplify.restype = _size


def reduce_mesh(idx, xyz, normals, colors, i, name, part):
    # Reserve more vertices for the expressive features and the hand silhouette.
    if part == "face":
        budget = [5700, 1100, 3300, 2600, 720, 820][i]
    elif part == "hair":
        budget = min(3400, 70 + len(idx) // 94)
    elif part == "dress":
        budget = min(3800, 56 + len(idx) // 53)
    else:
        budget = min(3200, 65 + len(idx) // 44)
    if "Palm" in name:
        budget = 2600
    if len(idx) <= budget * 3:
        return idx
    dest = np.empty_like(idx)
    features = np.column_stack((normals, colors)).astype("f")
    weights = np.array([.015] * 3 + ([.14] if part == "face" else [.025]) * 3, "f")
    n = meshoptimizer.simplify_with_attributes(
        dest, idx, xyz, features, weights, target_index_count=budget * 3, target_error=.35,
        options=meshoptimizer.SIMPLIFY_PRUNE,
    )
    return dest[:n]


def pack_group(parts):
    idx = []
    total = 0
    for triangles, attrs in parts:
        idx.append(triangles + total)
        total += len(attrs["position"])
    faces = np.concatenate(idx)
    assert total < 65536 and faces.max() < total
    blob = bytearray(faces.astype("<u2").tobytes())
    for name in parts[0][1]:
        blob.extend(np.vstack([a[name] for _, a in parts]).tobytes())
    return [total, len(faces)], blob


def build(path, version, output):
    src = Source(path, version)
    bones = src.skeleton()
    claude = version.startswith("Claude")
    groups = {key: [] for key in ("face", "hair", "body", "dress")}
    for i, mesh in enumerate(src.doc["meshes"]):
        pr, = mesh["primitives"]
        a = pr["attributes"]
        xyz, normals = src.array(a["POSITION"]), src.array(a["NORMAL"])
        color = src.colors(pr)
        idx = src.array(pr["indices"]).ravel().astype("uint32")
        name = mesh["name"]
        part = region(claude, i)
        # Omit sub-pixel strands sitting on top of the full hair locks.
        if part == "hair" and any(word in name for word in ("Strands", "Thread", "filaments", "Filament")):
            continue
        slim = reduce_mesh(idx, xyz, normals, color, i, name, part)
        if not len(slim):
            continue
        rows, remap = np.unique(slim, return_inverse=True)
        positions = xyz[rows] - [0, 1, 0]
        assert abs(positions).max() < 1.08
        weights = src.array(a["WEIGHTS_0"])[rows]
        weights = np.rint(weights / weights.sum(axis=1, keepdims=True) * 255).astype(int)
        weights[np.arange(len(rows)), weights.argmax(axis=1)] += 255 - weights.sum(axis=1)
        attrs = {
            "position": np.rint(positions * 30000).astype("<i2"),
            "normal": np.rint(normals[rows].clip(-1, 1) * 127).astype("i1"),
            "color": np.rint(np.sqrt(color[rows].clip(0, 1)) * 255).astype("u1"),
            "joints": src.array(a["JOINTS_0"])[rows].astype("u1"),
            "weights": weights.astype("u1"),
        }
        if part == "face":
            targets = dict(zip(mesh["extras"]["targetNames"], pr["targets"], strict=True))
            for key in SHAPES:
                delta = src.array(targets[key]["POSITION"])[rows] if key in targets else np.zeros_like(positions)
                attrs[key] = np.rint(delta * 1000000).clip(-32767, 32767).astype("<i2")
        groups[part].append((remap, attrs))

    header = {"source": version, "bones": bones, "morphs": SHAPES, "groups": {}}
    data = bytearray()
    for key, parts in groups.items():
        header["groups"][key], block = pack_group(parts)
        data.extend(block)
    meta = json.dumps(header, separators=(",", ":")).encode()
    raw = struct.pack("<I", len(meta)) + meta + data
    dest = PUBLIC / output
    dest.write_bytes(gzip.compress(raw, compresslevel=7, mtime=0))
    print(version, dest.stat().st_size, header["groups"], sum(i[1] // 3 for i in header["groups"].values()))


if __name__ == "__main__":
    build(sys.argv[1], "DeepSeek · Tide VI", "tide-6.rig")
    build(sys.argv[2], "Claude · Iris 23", "iris-23.rig")
