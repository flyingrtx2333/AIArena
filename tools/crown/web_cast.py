"""Generate lightweight, rigged game LODs without touching the library masters."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path

import meshoptimizer
import numpy as np
from armory import SCALE, SHAPES, equip
from choreography import BLADE_LENGTHS, FPS, animate, weapon_path
from director import FIRE
from duel import PATTERN
from rig import GLB, PACK

cache = {}


def simplify(path, out, g=None):
    if g is None:
        g = GLB(path)
    if path.stem == "Offering":
        g.data["asset"]["extras"] = {"fires": FIRE}
    views = g.data["bufferViews"]
    # Keep UV seams and the original skinned joints at surviving vertices.
    for mesh in g.data["meshes"]:
        for part in mesh["primitives"]:
            attrs = part["attributes"]
            idx = g.read(part["indices"]).ravel().astype(np.uint32)
            limit = 29502 if path.stem.startswith("Seat") else 34650
            mat = g.data["materials"][part["material"]]["name"]
            if path.stem == "Offering" and mat in ("Garnet", "Carmine", "Saffron"):
                # Preserve silhouettes by sampling whole leaves instead of
                # collapsing their disconnected triangles to a handful of dots.
                keep = np.arange(len(idx) // 33)[::3]
                use = (keep[:, None] * 12 + np.arange(12)).ravel()
                _, triangles = np.unique(idx.reshape(-1, 33)[keep], return_inverse=True)
                part["indices"] = g.add(triangles.reshape(-1, 1), 5125)
                for key, value in attrs.items():
                    attrs[key] = g.add(g.read(value)[use])
                continue
            if len(idx) <= limit or path.stem == "Paving":
                continue
            dst = np.empty_like(idx)
            xyz = g.read(attrs["POSITION"])
            # meshopt measures error relative to the entire mesh. Letting a
            # 75 m colonnade lose 1.7% removes whole plinths and parts of arches.
            error = {"Sanctum": 0.00042, "Offering": 0.0014}.get(path.stem, 0.017)
            n = meshoptimizer.simplify(
                dst,
                idx,
                xyz,
                vertex_positions_stride=12,
                target_index_count=limit,
                target_error=error,
            )
            keep, remap = np.unique(dst[:n], return_inverse=True)
            part["indices"] = g.add(remap.reshape(-1, 1), 5125)
            for key, value in attrs.items():
                attrs[key] = g.add(
                    g.read(value)[keep], 5123 if key.startswith("JOINTS") else 5126
                )
    # Compact obsolete bind poses and old clips as well as full-resolution mesh data.
    refs = []
    for mesh in g.data["meshes"]:
        for prim in mesh["primitives"]:
            refs.append((prim, "indices"))
            refs.extend((prim["attributes"], k) for k in prim["attributes"])
    for anim in g.data.get("animations", []):
        for sampler in anim["samplers"]:
            refs.extend((sampler, name) for name in ("input", "output"))
    for skin in g.data.get("skins", []):
        refs.append((skin, "inverseBindMatrices"))
    used = sorted({row[k] for row, k in refs})
    for row, k in refs:
        row[k] = used.index(row[k])
    g.data["accessors"] = [g.data["accessors"][i] for i in used]
    # Share identical textures for the different materials on a mesh. Keep normal
    # maps for the masonry, and compact the source textures into smaller JPEG mips.
    images = g.data["images"]
    textures = g.data["textures"]
    g.data["textures"] = []
    g.data["images"] = []
    used_images = {}
    for m in g.data["materials"]:
        for key in ["occlusionTexture", "emissiveTexture"]:
            m.pop(key, None)
        p = m["pbrMetallicRoughness"]
        # Preserve the micro-normal and roughness variation on armour, skin
        # and wet stone. These data textures are sampled in linear space.
        for index in (
            p.get("baseColorTexture"),
            m.get("normalTexture"),
            p.get("metallicRoughnessTexture"),
        ):
            if index is None:
                continue
            source = textures[index["index"]]["source"]
            if source not in used_images:
                image = dict(images[source])
                view = views[image["bufferView"]]
                start = view.get("byteOffset", 0)
                raw = g.bin[start : start + view["byteLength"]]
                is_body = path.stem.startswith("Seat") and m is g.data["materials"][0]
                near_surface = is_body or path.stem in ("Paving", "Sanctum", "Vigil")
                width = 1024 if near_surface else 512
                if index is not p.get("baseColorTexture"):
                    width = 512 if near_surface else 256
                key = (hashlib.sha256(raw).digest(), width)
                if key not in cache:
                    cache[key] = subprocess.run(
                        [
                            "ffmpeg",
                            "-nostdin",
                            "-loglevel",
                            "error",
                            "-i",
                            "pipe:0",
                            "-vf",
                            f"scale={width}:{width}:force_original_aspect_ratio=decrease",
                            "-frames:v",
                            "1",
                            "-q:v",
                            "6",
                            "-f",
                            "mjpeg",
                            "pipe:1",
                        ],
                        input=raw,
                        stdout=subprocess.PIPE,
                        check=True,
                    ).stdout
                mip = cache[key]
                image.update(bufferView=len(views), mimeType="image/jpeg")
                views.append(
                    {"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(mip)}
                )
                g.bin.extend(mip)
                used_images[source] = len(g.data["textures"])
                g.data["textures"].append({"source": len(g.data["images"])})
                g.data["images"].append(image)
            index["index"] = used_images[source]
    remap = {}
    compact = []
    binary = bytearray()
    for row in [*g.data["accessors"], *g.data["images"]]:
        v = row["bufferView"]
        if v not in remap:
            remap[v] = len(compact)
            view = views[v]
            compact.append(dict(view, byteOffset=len(binary)))
            start = view.get("byteOffset", 0)
            binary.extend(g.bin[start : start + view["byteLength"]])
            binary.extend(b"\0" * (-len(binary) % 4))
        row["bufferView"] = remap[v]
    g.data["bufferViews"] = compact
    g.bin = binary
    tmp = out / (path.name + ".part")
    g.save(tmp)
    tmp.replace(out / path.name)


def live_clips(g, i, ribs):
    """Short loops driven by the same skeleton solver for unrecorded matches."""
    action_clips = []
    for key in ["ready", "stride", "sprint", "chop", "slash", "cast", "hit"]:
        step = 0.25
        cycles = {"stride": 3, "sprint": 4}.get(key, 0)
        count = 9 if cycles else 6
        distance = cycles * (1.58 + 0.022 * (i % 3)) * SCALE[i]
        frames = [
            {"units": [[k * distance / (count - 1), 0, 0, 100, key]] * 9}
            for k in range(count)
        ]
        events = []
        if key in ("chop", "slash", "cast", "hit"):
            events = [
                {
                    "t": 3,
                    "kind": "hit",
                    "a": -1 if key == "hit" else i,
                    "b": i if key == "hit" else -1,
                }
            ]
        animate(g, i, {"frames": frames, "step": step, "events": events}, ribs)
        clip = g.data["animations"][0]
        clip["name"] = key
        action_clips.append(clip)
    # Local and new model matches have different contact times. Export a
    # reusable attack library, including the measured blade path of each take.
    if i in PATTERN:
        strikes = {}
        for move in dict.fromkeys(PATTERN[i]):
            key = "strike_" + move
            action = "chop" if move in ("pierce", "break") else "slash"
            scene = {
                "frames": [{"units": [[0, 0, 0, 100, action]] * 9} for _ in range(7)],
                "step": 0.25,
                "rehearse": move,
                "events": [{"kind": "hit", "t": 3, "a": i, "b": 8 if i != 8 else 4}],
            }
            animate(g, i, scene, ribs)
            clip = g.data["animations"][0]
            clip["name"] = key
            g.clips[key] = clip
            wrist, tip = weapon_path(g, key, BLADE_LENGTHS[i])
            hit = round(0.75 * FPS)
            strikes[move] = (
                np.hstack((wrist, tip))[hit - 11 : hit + 13].round(4).tolist()
            )
            action_clips.append(clip)
        g.data["asset"]["extras"] = {"moves": PATTERN[i], "strikes": strikes}
    return action_clips


if __name__ == "__main__":
    dest = Path(sys.argv[4]) if len(sys.argv) > 4 else PACK.parents[1] / "games/crown"
    dest.mkdir(exist_ok=True, parents=True)
    cast, art, record = map(Path, sys.argv[1:4])
    match = json.loads(record.read_text())
    simplify(PACK / "rigs/grab3d-arctic-wolf/grab3d-arctic-wolf.glb", dest)
    for path in sorted(art.glob("*.glb")):
        simplify(path, dest)
    for i, shape in enumerate(SHAPES):
        if not shape:
            continue
        g = GLB(cast / (shape + ".glb"))
        ribs = equip(g, i)
        old = [a for a in g.data["animations"] if a["name"] in ("take", "fall", "dead")]
        old.extend(live_clips(g, i, ribs))
        animate(g, i, match, ribs)
        # Keep reusable action clips for live matches and the bespoke premiere performance.
        g.data["animations"].extend(old)
        simplify(Path(f"Seat{i}.glb"), dest, g)
