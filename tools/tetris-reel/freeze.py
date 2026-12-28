"""Archive a local reel, its renderer and the exact inputs needed to rebuild it."""

import argparse
import json
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

from make import HERE, ROOT, checksum

PUBLIC = ROOT / "public"
GAME = PUBLIC / "games/tetris"
VOICES = Path("evidence/reels/voices")


def verify(folder):
    manifest = json.loads((folder / "manifest.json").read_text())
    for name, expected in manifest.items():
        if checksum(folder / name) != expected:
            raise ValueError(f"Changed file in reel master: {name}")
    print(f"Verified {len(manifest)} files in {folder}")


def inputs(plan, assets):
    # Only the public artwork, selected WAVs and renderer travel with the edit.
    files = [PUBLIC / "mark.svg", *sorted((PUBLIC / "logos").glob("*.svg"))]
    files.extend(GAME / f for f in ("sound.js", "pieces.js", "stage.js"))
    actors = PUBLIC / "shared/actors"
    files.extend(
        actors / f
        for f in (
            "actor.vert",
            "actor.frag",
            "cast.json",
            "renderer.js",
            "performance.js",
            "expressions.js",
            "dynamics.js",
            "gaze.js",
            "conversation.js",
            "articulation.js",
            "pacing.js",
        )
    )
    files.extend(sorted(actors.glob("*.webp")))
    files.extend(actors / "poses" / f for f in ("openai.webp", "gemini.webp"))
    files.extend(
        HERE / f
        for f in (
            "make.py",
            "film.js",
            "entrance.js",
            "entrance.py",
            "10.json",
            "announcer.json",
            "capture.cjs",
            "freeze.py",
            "record.py",
            "README.md",
        )
    )
    sources = {file.relative_to(ROOT): file for file in files}
    for name, digest in plan["sources"].items():
        if (
            Path(name).name != name
            or not name.endswith(".wav")
            or checksum(assets / name) != digest
        ):
            raise ValueError(f"Unverified recording: {name}")
        sources[VOICES / name] = assets / name
    return sources


def archive(render, assets, dest):
    if dest.exists():
        raise FileExistsError(f"Choose a new version, {dest} already exists")
    plan = json.loads((render / "plan.json").read_text())
    sources = inputs(plan, assets)
    for name in ["plan.json", "poster.jpg", f"AIArena-{plan['match']:02d}.mp4"]:
        sources[Path(name)] = render / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest.parent) as tmp:
        folder = Path(tmp) / "master"
        hashes = {}
        for name, source in sources.items():
            target = folder / name
            target.parent.mkdir(parents=True, exist_ok=True)
            copyfile(source, target)
            hashes[str(name)] = checksum(target)
        (folder / "manifest.json").write_text(
            json.dumps(hashes, indent=2, sort_keys=True)
        )
        folder.rename(dest)
    verify(dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("master", type=Path)
    parser.add_argument(
        "--render",
        type=Path,
        help="Create a new master from the finished render directory",
    )
    parser.add_argument("--assets", type=Path, default=ROOT / VOICES)
    args = parser.parse_args()
    if args.render:
        archive(args.render, args.assets, args.master)
    else:
        verify(args.master)
