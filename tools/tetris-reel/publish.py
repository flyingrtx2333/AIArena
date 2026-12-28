"""Publish verified local highlights for the shared arena server."""

import argparse
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

CATALOG = ROOT / "public/highlights/catalog.json"


def preview(obj, src):
    """Install a content-addressed file shared by all listeners."""
    dst = ROOT / "runs/highlights/preview" / obj
    if not re.fullmatch(r"[a-f0-9]{20}\.(?:webp|mp4)", obj):
        raise ValueError("Unexpected preview name")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dst.parent) as directory:
        tmp = Path(directory) / dst.name
        shutil.copyfile(src, tmp)
        with tmp.open("rb") as f:
            digest = hashlib.sha256()
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(chunk)
        if not digest.hexdigest().startswith(dst.stem):
            raise ValueError("Preview differs from published content")
        tmp.replace(dst)


def probe(video, cover):
    def inspect(path):
        out = subprocess.check_output([
            "ffprobe", "-v", "error", "-show_chapters", "-show_format", "-show_streams",
            "-of", "json", str(path),
        ])
        return json.loads(out)

    data, picture = inspect(video), inspect(cover)["streams"][0]
    if (picture["codec_name"] not in {"webp", "png", "mjpeg"}
            or picture["width"] * 9 != picture["height"] * 16):
        raise ValueError("A 16:9 PNG, JPEG or WebP cover is required")
    codecs = {s["codec_name"] for s in data["streams"]}
    if video.suffix != ".mp4" or not {"h264", "aac"} <= codecs:
        raise ValueError("An MP4 with H.264 and AAC is required")
    duration = float(data["format"]["duration"])
    chapters = []
    for section in data["chapters"]:
        start = float(section["start_time"])
        text = section.get("tags", {}).get("title", "").strip()
        if not text or start >= duration or (chapters and start <= chapters[-1][0]):
            raise ValueError("Invalid MP4 chapter")
        duel = re.fullmatch(r"(?:ROUND\s+)?\d+\s+(.+?)\s+VS\s+(.+)", text, re.I)
        chapters.append([start, *duel.groups()] if duel else [start, text])
    if not chapters or chapters[0][0] != 0:
        raise ValueError("MP4 chapter markers must start at zero")
    stream = next(s for s in data["streams"] if s["codec_type"] == "video")
    return round(duration), chapters, stream["height"] > stream["width"]


def stage(path):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    obj = f"{digest[:20]}{path.suffix}"
    preview(obj, path)
    return obj


def thumbnail(cover):
    """Create the optional list image beside a staged, content-addressed WebP."""
    target = cover.with_suffix(".thumb.webp")
    if target.is_file():
        return
    width = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width",
        "-of", "csv=p=0", str(cover),
    ])
    if int(width) <= 640:
        return
    with tempfile.TemporaryDirectory(dir=cover.parent) as work:
        small = Path(work) / "thumb.webp"
        subprocess.run(["cwebp", "-quiet", "-resize", "640", "360", "-q", "84",
                        str(cover), "-o", str(small)], check=True)
        if 0 < small.stat().st_size < cover.stat().st_size:
            small.replace(target)


def publish(args):
    slug = args.id
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        raise ValueError("Use a lowercase episode ID with hyphens")
    if not all(field.strip() for field in (args.game, args.episode, args.title)):
        raise ValueError("Missing game, episode or title")
    duration, chapters, vertical = probe(args.video, args.cover)
    with tempfile.TemporaryDirectory() as work:
        picture = args.cover
        if picture.suffix != ".webp":
            picture = Path(work) / "cover.webp"
            subprocess.run(["cwebp", "-quiet", "-resize", "640", "360", "-q", "90",
                            str(args.cover.resolve()), "-o", str(picture)], check=True)
        video = stage(args.video)
        cover = stage(picture)
        thumbnail(ROOT / "runs/highlights/preview" / cover)
        entry = dict(id=slug, game=args.game, episode=args.episode, title=args.title,
                     duration=duration, chapters=chapters, src=video, cover=cover)
        if vertical:
            entry["vertical"] = True
    # Lock the directory because the catalog inode changes on each atomic publish.
    fd = os.open(CATALOG.parent, os.O_RDONLY)
    tmp = None
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if args.stage:
            library = ROOT / "runs/highlights/preview/library"
            library.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile("w", dir=library, delete=False) as f:
                tmp = Path(f.name)
                json.dump(entry, f, ensure_ascii=False)
            tmp.replace(library / (slug + ".json"))
            print(f"Staged {slug}")
            return
        items = json.loads(CATALOG.read_text()) if CATALOG.exists() else []
        for i, old in enumerate(items):
            if old["id"] == slug:
                if old.get("uploadDate"):
                    entry["uploadDate"] = old["uploadDate"]
                if old.get("revision") or old["src"] != video:
                    entry["revision"] = video.split(".")[0]
                if old.get("hidden"):
                    entry["hidden"] = True
                if old == entry:
                    print(f"Already published {args.episode} {args.title}")
                    return
                items[i] = entry
                break
        else:
            entry["uploadDate"] = datetime.now(UTC).isoformat(timespec="seconds")
            items.insert(0, entry)
        with tempfile.NamedTemporaryFile("w", dir=CATALOG.parent, delete=False) as f:
            tmp = Path(f.name)
            json.dump(items, f, indent=2, ensure_ascii=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        tmp.chmod(0o644)
        tmp.replace(CATALOG)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
        os.close(fd)
    print(f"Published {args.episode} {args.title}.")


def backfill_thumbnails():
    for entry in json.loads(CATALOG.read_text()):
        name = entry["cover"]
        if re.fullmatch(r"[a-f0-9]{20}\.webp", name) and not entry.get("hidden"):
            thumbnail(ROOT / "runs/highlights/preview" / name)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__,
                                epilog="Run with --thumbnails alone to build missing list images.")
    p.add_argument("--game", default="俄罗斯方块")
    for name in ("id", "episode", "title"):
        p.add_argument("--" + name, required=True)
    p.add_argument("--video", type=Path, required=True)
    p.add_argument("--cover", type=Path, required=True)
    p.add_argument("--stage", action="store_true", help="Verify and store local files only, without listing")
    try:
        if sys.argv[1:] == ["--thumbnails"]:
            backfill_thumbnails()
        else:
            publish(p.parse_args())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"Publish stopped before activation: {exc}")
