"""Verify the game and editor meshes before launching an expensive UE capture."""

import json
import sys
from pathlib import Path

import numpy as np
from armory import SCALE, SHAPES
from choreography import BLADE_LENGTHS, FPS, sword_paths, weapon_path
from duel import PATTERN
from precinct import PLINTHS
from rig import GLB


def validate(g, count):
    skin = g.data["skins"][0]
    size = len(skin["joints"])
    assert g.read(skin["inverseBindMatrices"]).shape == (size, 16)
    assert len([n for n in g.nodes if n["name"].startswith("Mantle")]) == 5
    for part in g.data["meshes"][0]["primitives"]:
        attrs = part["attributes"]
        v = g.read(attrs["POSITION"])
        assert np.isfinite(v).all()
        assert g.read(part["indices"]).max() < len(v)
        assert g.read(attrs["JOINTS_0"]).max() < size
        weights = g.read(attrs["WEIGHTS_0"])
        assert np.allclose(weights.sum(1), 1, atol=0.002)
    clip = g.clips["Performance"]
    for ch in clip["channels"]:
        sample = clip["samplers"][ch["sampler"]]
        ticks = g.read(sample["input"]).ravel()
        assert len(ticks) == count + 1 and np.allclose(
            ticks, np.arange(count + 1) / FPS
        )
        data = g.read(sample["output"])
        assert np.isfinite(data).all() and len(data) == len(ticks)
        if ch["target"]["path"] == "rotation":
            assert np.allclose(np.linalg.norm(data, axis=1), 1, atol=0.0001)
            assert np.all(np.sum(data[1:] * data[:-1], axis=1) >= 0)
        yield data


def check_stroke(g, i, match):
    # The full vertex support along the world up vector bounds the entire blade.
    # Stop at the death event, when the character transitions to a fall animation.
    _, p, q = g.poses("Performance", fps=FPS)
    _, bind, rotation = g.poses()
    wrist = 16
    local = (q[wrist] * rotation[wrist][0].inv()).as_matrix()[:, 1, :]
    hp = [f["units"][i][3] for f in match["frames"]]
    stop = round(match["step"] * FPS * (hp.index(0) if 0 in hp else len(hp)))
    assert stop > 0
    blade = {4: "medieval_longsword", 5: "viking_battle_axe"}.get(
        i, "claymore_greatsword"
    )
    part = next(
        p
        for p in g.data["meshes"][0]["primitives"]
        if g.data["materials"][p["material"]]["name"] == blade
    )
    vertices = g.read(part["attributes"]["POSITION"]) - bind[wrist][0]
    # Every extrema of a rigid object lies on its convex hull.
    from scipy.spatial import ConvexHull

    hull = vertices[ConvexHull(vertices).vertices]
    lowest = ((local[:stop] @ hull.T).min(axis=1) + p[wrist][:stop, 1]) * SCALE[
        i
    ] + 0.02
    assert lowest.min() >= 0, (i, int(np.argmin(lowest)), float(lowest.min()))
    return float(lowest.min())


def verify_surfaces(g):
    materials = g.data["materials"]
    film = next(
        p
        for p in g.data["meshes"][0]["primitives"]
        if materials[p["material"]]["name"] == "Film"
    )
    vertices = g.read(film["attributes"]["POSITION"])
    faces = g.read(film["indices"]).reshape(-1, 3)
    a, b, c = vertices[faces].transpose(1, 0, 2)
    assert np.all(np.cross(b - a, c - a)[:, 1] > 0), "Puddle winding"
    assert np.all(g.read(film["attributes"]["NORMAL"])[:, 1] > 0.98), (
        "Puddle reflection normals"
    )


def verify_plinths(g):
    slate = next(
        p
        for p in g.data["meshes"][0]["primitives"]
        if g.data["materials"][p["material"]]["name"] == "Slate"
    )
    vertices = g.read(slate["attributes"]["POSITION"])[
        np.unique(g.read(slate["indices"]))
    ]
    for x, z in PLINTHS:
        radius = np.hypot(vertices[:, 0] - x, vertices[:, 2] - z)
        height = vertices[:, 1]
        for level in (-0.22, 1.85):
            rim = (radius > 1.3) & (radius < 1.75) & (abs(height - level) < 0.035)
            assert rim.sum() >= 8, ("Broken statue plinth", x, z, level)


def verify(match, pack):
    frames = match["frames"]
    count = round(len(frames) * match["step"] * FPS)
    floor = []
    for path in (pack, pack / "ue5/sanctuary"):
        verify_surfaces(GLB(path / "Paving.glb"))
        verify_plinths(GLB(path / "Sanctum.glb"))
    for i, shape in enumerate(SHAPES):
        if shape is None:
            continue
        name = f"Seat{i}.glb"
        g = GLB(pack / "ue5/sanctuary" / name)
        web = GLB(pack / name)
        for a, b in zip(validate(g, count), validate(web, count), strict=True):
            assert np.array_equal(a, b), name
        if i in PATTERN:
            floor.append(check_stroke(g, i, match))
            extras = web.data["asset"]["extras"]
            assert tuple(extras["moves"]) == PATTERN[i]
            for move in set(PATTERN[i]):
                a, b = weapon_path(web, "strike_" + move, BLADE_LENGTHS[i])
                k = round(0.75 * FPS)
                assert np.allclose(
                    extras["strikes"][move],
                    np.hstack([a, b])[k - 11 : k + 13],
                    atol=0.00006,
                )
    samples = round(match["step"] * FPS)
    assert all(len(f["socket"]) == samples for f in frames if f["holder"] is not None)
    assert list(sword_paths(match, pack / "ue5/sanctuary", samples)) == match["edges"]
    print(
        f"8 synchronized rigs, {count + 1} samples each, minimum weapon clearance {min(floor):.3f} m"
    )


if __name__ == "__main__":
    verify(json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]))
