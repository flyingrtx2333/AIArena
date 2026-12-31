"""Encode local, low-bandwidth copies of published highlights. Never uploads files."""

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "public/highlights/catalog.json"
PREVIEW = ROOT / "runs/highlights/preview"


def inspect(path):
    data = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_chapters", "-show_format", "-show_streams",
        "-of", "json", str(path),
    ]))
    streams = data["streams"]
    video = next(s for s in streams if s["codec_type"] == "video"
                 and not s["disposition"]["attached_pic"])
    audio = next(s for s in streams if s["codec_type"] == "audio")
    return video, audio, float(data["format"]["duration"]), data["chapters"]


def faststart(path):
    # Walk top-level boxes. Searching video bytes for a text marker is ambiguous.
    with path.open("rb") as stream:
        while len(header := stream.read(8)) == 8:
            tag = header[4:]
            if tag == b"moov":
                return True
            if tag == b"mdat":
                return False
            size = int.from_bytes(header[:4], "big")
            if size == 1:
                size = int.from_bytes(stream.read(8), "big") - 8
            if size < 8:
                break
            stream.seek(size - 8, 1)
    return False


def ffmpeg(source, *args):
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-n", "-threads", "2",
        "-filter_threads", "1", "-i", str(source), "-map", "0:v:0", "-map", "0:a:0",
        *args,
    ], check=True)


def encode(source, target, width, height):
    # Keep 2-second seek points and put the audio budget into one speech channel.
    ffmpeg(
        source, "-map_chapters", "0", "-map_metadata", "0",
        "-vf", f"fps=24,scale={width}:{height}:flags=bicubic,setsar=1",
        "-c:v", "libx264", "-threads:v", "3", "-preset", "veryfast",
        "-profile:v", "high", "-level:v", "3.0", "-pix_fmt", "yuv420p",
        "-b:v", "260k", "-maxrate", "320k", "-bufsize", "480k", "-g", "48",
        "-c:a", "aac", "-ac", "1", "-ar", "48000", "-b:a", "56k", "-threads:a", "1",
        "-movflags", "+faststart", str(target),
    )


def validate(target, size, duration, chapters):
    video, audio, seconds, markers = inspect(target)
    video_rate = int(video["bit_rate"])
    audio_rate = int(audio["bit_rate"])
    if ((video["width"], video["height"]) != size or video["codec_name"] != "h264"
            or video["pix_fmt"] != "yuv420p" or Fraction(video["avg_frame_rate"]) != 24
            or audio["codec_name"] != "aac" or audio["channels"] != 1
            or int(audio["sample_rate"]) != 48000 or not faststart(target)):
        raise ValueError("Unexpected MP4 layout, dimensions or codecs")
    if not (0 < video_rate <= 320_000 and 0 < audio_rate <= 64_000):
        raise ValueError(f"Unexpected bitrate: video={video_rate} audio={audio_rate}")
    lengths = (seconds, float(video["duration"]), float(audio["duration"]))
    if any(abs(t - duration) > 0.08 for t in lengths):
        raise ValueError(f"Duration drift from {duration} to {seconds}")
    for before, after in zip(chapters, markers, strict=True):
        if (before["tags"]["title"] != after["tags"]["title"]
                or abs(float(before["start_time"]) - float(after["start_time"])) > 0.002
                or abs(float(before["end_time"]) - float(after["end_time"])) > 0.08):
            raise ValueError("Chapter names or timings changed")
    ffmpeg(target, "-threads:v", "1", "-threads:a", "1", "-f", "null", "-")
    length = target.stat().st_size
    return dict(
        seconds=seconds, delta=round(seconds - duration, 6), chapters=len(markers),
        size=length, kbps=round(length * 8 / seconds / 1000, 1),
        video_kbps=round(video_rate / 1000, 1), audio_kbps=round(audio_rate / 1000, 1),
    )


def convert(item, output):
    name = item["src"]
    if not re.fullmatch(r"[a-f0-9]{20}\.mp4", name):
        raise ValueError("Expected a published preview filename")
    source = PREVIEW / name
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest()[:20] != source.stem:
            raise ValueError(f"Source checksum mismatch: {name}")
    video, _, seconds, chapters = inspect(source)
    if (abs(item["duration"] - seconds) > 0.501 or not chapters
            or len(chapters) != len(item["chapters"])
            or any(abs(float(ch["start_time"]) - ref[0]) > 0.002
                   for ch, ref in zip(chapters, item["chapters"]))):
        raise ValueError(f"Catalog duration or chapters differ from {name}")
    width, height = video["width"], video["height"]
    if min(width, height) * 16 != max(width, height) * 9:
        raise ValueError("Expected a landscape or portrait 16:9 recording")
    size = (640, 360) if width > height else (360, 640)
    target = output / f"{source.stem}.mobile.mp4"
    if target.exists():
        # Allow an interrupted batch to resume without replacing completed files.
        result = validate(target, size, seconds, chapters)
    else:
        with tempfile.TemporaryDirectory(dir=output) as directory:
            pending = Path(directory) / target.name
            encode(source, pending, *size)
            result = validate(pending, size, seconds, chapters)
            pending.replace(target)
    return dict(file=target.name, source_seconds=seconds, source_size=source.stat().st_size, **result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Local staging directory")
    parser.add_argument("slugs", nargs="*", help="Episode IDs, defaults to all published episodes")
    args = parser.parse_args()
    catalog = {row["id"]: row for row in json.loads(CATALOG.read_text(encoding="utf-8"))}
    requested = list(dict.fromkeys(args.slugs)) or list(catalog)
    unknown = set(requested) - catalog.keys()
    if unknown:
        parser.error(f"Unknown episode(s): {', '.join(sorted(unknown))}")
    if args.output.resolve().is_relative_to(PREVIEW.resolve()):
        parser.error("Use a separate output directory outside the preview library")
    args.output.mkdir(parents=True, exist_ok=True)
    failed = 0
    for slug in requested:
        try:
            result = convert(catalog[slug], args.output)
        except (OSError, ValueError, KeyError, StopIteration, subprocess.CalledProcessError) as exc:
            failed += 1
            result = {"error": str(exc) or "Missing audio or video stream"}
        print(json.dumps(dict(slug=slug, **result)), flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
