"""Bake KayKit actions onto the 24-joint Grab3D skeletons in the asset library."""

import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation as R
from scipy.spatial.transform import Slerp

PACK = Path(__file__).resolve().parents[2] / "asset-library/packs/medieval"
ACTORS = [
    "armored-knight",
    "female-knight",
    "hooded-rogue",
    "leather-armor-warrior",
    "skeleton-warrior",
]


class GLB:
    def __init__(self, path):
        raw = path.read_bytes()
        (size,) = struct.unpack_from("<I", raw, 12)
        self.data = json.loads(raw[20 : 20 + size])
        self.bin = bytearray(raw[28 + size :])
        self.nodes = self.data["nodes"]
        self.ids = {n["name"]: i for i, n in enumerate(self.nodes)}
        self.clips = {c["name"]: c for c in self.data.get("animations", [])}

    def read(self, idx):
        acc = self.data["accessors"][idx]
        view = self.data["bufferViews"][acc["bufferView"]]
        dtype = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[
            acc["componentType"]
        ]
        count = acc["count"]
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        size = np.dtype(dtype).itemsize
        return np.ndarray(
            (count, n),
            dtype,
            self.bin,
            view.get("byteOffset", 0) + acc.get("byteOffset", 0),
            strides=(view.get("byteStride", size * n), size),
        ).copy()

    def add(self, array, kind=5126):
        a = np.array(array, dtype={5126: "<f4", 5125: "<u4", 5123: "<u2"}[kind])
        views = self.data["bufferViews"]
        views.append({"buffer": 0, "byteOffset": len(self.bin), "byteLength": a.nbytes})
        self.bin.extend(a.tobytes())
        self.bin.extend(b"\0" * (-len(self.bin) % 4))
        acc = self.data["accessors"]
        acc.append(
            {
                "bufferView": len(views) - 1,
                "componentType": kind,
                "count": len(a),
                "type": "MAT4"
                if a.shape[1] == 16
                else ["", "SCALAR", "VEC2", "VEC3", "VEC4"][a.shape[1]],
                "min": a.min(0).tolist(),
                "max": a.max(0).tolist(),
            }
        )
        return len(acc) - 1

    def save(self, path):
        self.data["buffers"][0]["byteLength"] = len(self.bin)
        text = json.dumps(self.data, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        path.write_bytes(
            struct.pack(
                "<4sIII4s",
                b"glTF",
                2,
                28 + len(text) + len(self.bin),
                len(text),
                b"JSON",
            )
            + text
            + struct.pack("<I4s", len(self.bin), b"BIN\0")
            + self.bin
        )

    def poses(self, clip=None, fps=30):
        values = {}
        times = np.array([0.0])
        if clip:
            anim = self.clips[clip]
            for channel in anim["channels"]:
                s = anim["samplers"][channel["sampler"]]
                values[channel["target"]["node"], channel["target"]["path"]] = (
                    self.read(s["input"]).ravel(),
                    self.read(s["output"]),
                )
            length = max(t[-1] for t, v in values.values())
            times = np.linspace(0, length, 1 + round(length * fps))
        pos, rots = {}, {}

        def visit(i, origin, orient, scale):
            n = self.nodes[i]

            def get(key, fallback):
                if (i, key) not in values:
                    return np.tile(n.get(key, fallback), (len(times), 1))
                t, v = values[i, key]
                if len(t) == 1:
                    return np.tile(v, (len(times), 1))
                if key == "rotation":
                    return Slerp(t, R.from_quat(v))(times.clip(t[0], t[-1])).as_quat()
                return np.stack([np.interp(times, t, u) for u in v.T], 1)

            pos[i] = origin + orient.apply(scale * get("translation", [0] * 3))
            rots[i] = orient * R.from_quat(get("rotation", [0, 0, 0, 1]))
            mult = scale * get("scale", [1] * 3)
            for child in n.get("children", []):
                visit(child, pos[i], rots[i], mult)

        for i in self.data["scenes"][0]["nodes"]:
            visit(i, 0, R.identity(), 1)
        return times, pos, rots


ACTIONS = {
    "ready": "Idle",
    "stride": "Walking_A",
    "sprint": "Running_A",
    "slash": "1H_Melee_Attack_Slice_Diagonal",
    "chop": "1H_Melee_Attack_Chop",
    "cast": "Spellcast_Shoot",
    "fall": "Death_A",
    "dead": "Death_A_Pose",
    "hit": "Hit_A",
    "block": "Block",
    "take": "PickUp",
}
# Target joint, source joint. Preserve the two additional clavicles and neck.
JOINTS = {
    23: 30,
    22: 21,
    21: 21,
    20: 20,
    15: 20,
    14: 18,
    11: 20,
    19: 20,
    10: 9,
    9: 8,
    8: 6,
    18: 16,
    17: 15,
    16: 13,
    3: 25,
    2: 24,
    1: 23,
    0: 22,
    7: 29,
    6: 28,
    5: 27,
    4: 26,
}
LINKS = {10: 9, 9: 8, 18: 17, 17: 16, 3: 2, 2: 1, 7: 6, 6: 5}


def bake(target, source, clips, short=False):
    _, tp, tr = target.poses()
    native = {
        key: target.poses(anim) for key, anim in [("stride", "walk"), ("sprint", "run")]
    }
    _, sp, sr = source.poses()
    parent = {
        child: i for i, n in enumerate(target.nodes) for child in n.get("children", [])
    }
    offsets = {}
    for i, j in JOINTS.items():
        align = R.identity()
        if i in LINKS:
            k = LINKS[i]
            align, _ = R.align_vectors((sp[JOINTS[k]] - sp[j])[0], (tp[k] - tp[i])[0])
        if i in (8, 16):
            align = offsets[parent[i]] * tr[parent[i]].inv()
        offsets[i] = align * tr[i]
    # Convert the Meshy centimeter armature to metres so imported root motion,
    # skin and weapons use the same space.
    skin = target.data["skins"][0]
    target.nodes[25].pop("scale")
    for node in target.nodes[:24]:
        if "translation" in node:
            node["translation"] = (np.array(node["translation"]) * 0.01).tolist()
    ibm = target.read(skin["inverseBindMatrices"])
    ibm[:, :15] *= 0.01
    skin["inverseBindMatrices"] = target.add(ibm)

    sword = GLB(PACK / "gear/models/medieval-longsword.glb")
    # Right fist centre, with the longsword aligned to KayKit's grip axis.
    grip = tp[16][0] + tr[16].apply([0, 0.085, 0])[0]
    basis = offsets[16].inv()
    blade = tr[16] * basis * sr[10] * R.from_euler("y", 90, degrees=True)
    xyz = grip + blade.apply((sword.read(0) + [0, 0.68, 0]) * (0.46 if short else 0.69))
    n = len(xyz)
    material = {
        "name": "TemperedSteel",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.64, 0.72, 0.82, 1.0],
            "metallicFactor": 0.78,
            "roughnessFactor": 0.32,
        },
    }
    target.data["materials"].append(material)
    target.data["meshes"][0]["primitives"].append(
        {
            "mode": 4,
            "material": len(target.data["materials"]) - 1,
            "indices": target.add(sword.read(3), 5125),
            "attributes": {
                "POSITION": target.add(xyz),
                "NORMAL": target.add(blade.apply(sword.read(1))),
                "TEXCOORD_0": target.add(sword.read(2)),
                "JOINTS_0": target.add(
                    np.tile([skin["joints"].index(16), 0, 0, 0], (n, 1)), 5123
                ),
                "WEIGHTS_0": target.add(np.tile([1.0, 0.0, 0.0, 0.0], (n, 1))),
            },
        }
    )

    target.data["animations"] = []
    for name, (times, p, q) in clips.items():
        # Native footwork fits the proportions of each full-height character
        # better than KayKit's short legs. Carry the blade forward and out.
        if name in native:
            times, p, q = native[name]
        anim = {"name": name, "channels": [], "samplers": []}
        if len(times) == 1:
            times = np.array([0.0, 1.0])
        tick = target.add(times[:, None])

        def key(i, prop, arr, times=times, anim=anim, tick=tick):
            if len(arr) == 1:
                arr = np.tile(arr, (len(times), 1))
            anim["channels"].append(
                {"target": {"node": i, "path": prop}, "sampler": len(anim["samplers"])}
            )
            anim["samplers"].append({"input": tick, "output": target.add(arr)})

        if name in native:
            key(23, "translation", p[23] - tp[25])
            for i in JOINTS:
                if i == 16:
                    heading = R.from_euler("y", -16, degrees=True) * R.from_euler(
                        "x", 68 if name == "sprint" else 108, degrees=True
                    )
                    rot = q[17].inv() * heading * blade.inv() * tr[16]
                else:
                    rot = q[parent[i]].inv() * q[i]
                key(i, "rotation", rot.as_quat())
            target.data["animations"].append(anim)
            continue
        absolute = {25: R.identity()}
        relative = {}
        origins = {23: np.zeros((len(p[30]), 3))}
        for i, j in JOINTS.items():
            absolute[i] = q[j] * sr[j].inv() * offsets[i]
            rel = absolute[parent[i]].inv() * absolute[i]
            relative[i] = rel
            if i != 23:
                origins[i] = origins[parent[i]] + absolute[parent[i]].apply(
                    target.nodes[i]["translation"]
                )
        shift = (p[30] - sp[30]) * 1.13
        shift[:, 1] = -np.minimum.reduce(
            [origins[i][:, 1] - (0.055 if i in (0, 4) else 0.115) for i in [0, 1, 4, 5]]
        )
        if name in ("dead", "fall"):
            shift[:, 1] = np.maximum(
                shift[:, 1], np.maximum(0.16, 0.145 - origins[14][:, 1])
            )
        key(23, "translation", shift)
        for i, rot in relative.items():
            a = rot.as_quat()
            for k in range(1, len(a)):
                if a[k] @ a[k - 1] < 0:
                    a[k] *= -1
            key(i, "rotation", a)
        target.data["animations"].append(anim)


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(exist_ok=True, parents=True)
    src = GLB(PACK / "motion/KayKit/Source/Knight.glb")
    clips = {key: src.poses(clip) for key, clip in ACTIONS.items()}
    print({k: round(float(t[-1]), 2) for k, (t, _, _) in clips.items()})
    for actor in ACTORS:
        g = GLB(PACK / f"rigs/grab3d-{actor}/grab3d-{actor}.glb")
        bake(g, src, clips, actor == "hooded-rogue")
        g.save(out / (actor.replace("-", "_") + ".glb"))
