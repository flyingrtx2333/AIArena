"""Join fixed-clock rounds without re-encoding the picture or padding each voice track."""

import argparse
import json
import subprocess
import sys
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

from freeze import VOICES, inputs, verify
from make import HERE, ROOT, S, checksum

FPS = 30


def probe(path):
    return json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_chapters",
                "-of",
                "json",
                path,
            ]
        )
    )


def chapters(rounds):
    last_winner, wins, index = None, 0, 0
    result = []
    for number, directory in enumerate(rounds, 1):
        plan = json.loads((directory / "plan.json").read_text())
        if plan["seriesRound"] != number or plan["fps"] != FPS:
            raise ValueError(f"Unexpected round number or frame rate in {directory}")
        end = plan["turns"][-1]["state"]
        winner = plan["modelIds"][end["seats"].index(end["winner"])]
        wins = wins + 1 if winner == last_winner else 1
        last_winner = winner
        if plan.get("winStreak", 1) != wins:
            raise ValueError(
                f"Check the winning streak in round {number}: expected {wins}"
            )
        title = f"ROUND {number:02}  " + " VS ".join(plan["names"])
        count = round(plan["duration"] * FPS)
        video = probe(directory / "picture.mp4")["streams"][0]
        if (
            video["codec_name"],
            video["width"],
            video["height"],
            video["avg_frame_rate"],
            int(video["nb_frames"]),
        ) != ("h264", 1080, 1920, "30/1", count):
            raise ValueError(f"Incompatible picture in round {number}")
        result.append((index, index + count, title))
        index += count
    return result


def join(rounds, target):
    marks = chapters(rounds)
    with TemporaryDirectory(dir=target.parent) as tmp:
        folder = Path(tmp)
        shots, sound, meta = (
            folder / name for name in ("shots.txt", "sound.wav", "chapters.txt")
        )
        # Exact sample boundaries prevent a new AAC priming delay at each round.
        with (
            wave.open(str(sound), "wb") as mix,
            shots.open("w", encoding="utf-8") as files,
            meta.open("w", encoding="utf-8") as tags,
        ):
            mix.setparams((2, 2, S, 0, "NONE", "NONE"))
            print(";FFMETADATA1", file=tags)
            for directory, (start, end, title) in zip(rounds, marks, strict=True):
                path = str((directory / "picture.mp4").resolve()).replace("'", "'\\''")
                print(f"file '{path}'", file=files)
                print(f"duration {(end - start) / FPS:.9f}", file=files)
                with wave.open(str(directory / "mix.wav")) as track:
                    if track.getparams()[:4] != (2, 2, S, (end - start) * S // FPS):
                        raise ValueError(f"Unaligned audio for {directory}")
                    mix.writeframes(track.readframes(track.getnframes()))
                escaped = "".join("\\" + c if c in "=;#\\" else c for c in title)
                print(
                    f"[CHAPTER]\nTIMEBASE=1/{FPS}\nSTART={start}\nEND={end}\ntitle={escaped}",
                    file=tags,
                )
                print(f"{start / FPS:7.2f}s   {title}")
        movie = folder / target.name
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                shots,
                "-i",
                sound,
                "-f",
                "ffmetadata",
                "-i",
                meta,
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-map_chapters",
                "2",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "256k",
                "-movflags",
                "+faststart",
                movie,
            ],
            check=True,
        )
        info = probe(movie)
        picture, audio = info["streams"][:2]
        frames = marks[-1][1]
        if (
            int(picture["nb_frames"]) != frames
            or any(
                abs(float(stream["duration"]) - frames / FPS) > 0.002
                for stream in (picture, audio)
            )
            or len(info["chapters"]) != len(marks)
        ):
            raise ValueError("Unexpected series length or chapter count")
        for chapter, (start, end, title) in zip(info["chapters"], marks, strict=True):
            if (
                chapter["tags"]["title"] != title
                or abs(float(chapter["start_time"]) - start / FPS) > 0.002
                or abs(float(chapter["end_time"]) - end / FPS) > 0.002
            ):
                raise ValueError(f"Incorrect chapter timing: {title}")
        movie.replace(target)
        print(target, frames, "frames")


def pack(rounds, assets, target, archive):
    # Share artwork and selected WAVs across rounds. Keep the MP4 separately.
    sources = {Path("tools/tetris-reel/series.py"): Path(__file__)}
    for i, directory in enumerate(rounds, 1):
        record = directory / "plan.json"
        plan = json.loads(record.read_text())
        sources.update(inputs(plan, assets))
        edit = HERE / f"{int(plan['match'])}.json"
        if edit.exists() and json.loads(edit.read_text())["seed"] == plan["seed"]:
            sources[edit.relative_to(ROOT)] = edit
        sources[Path(f"rounds/{i:02}.json")] = record
    hashes = {str(k): checksum(v) for k, v in sources.items()}
    with ZipFile(archive, "x", compression=ZIP_DEFLATED, compresslevel=3) as z:
        for path, source in sources.items():
            z.write(source, str(path))
        z.writestr("manifest.json", json.dumps(hashes, sort_keys=True, indent=2))
        z.writestr("movie.sha256", checksum(target) + "  " + target.name + "\n")
    print(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "rounds", nargs="*", type=Path, help="Rendered directories in broadcast order"
    )
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--assets", type=Path, default=ROOT / VOICES)
    parser.add_argument("--archive", type=Path)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    if not args.rounds:
        if (ROOT / "manifest.json").exists():
            verify(ROOT)
        for record in sorted((ROOT / "rounds").glob("*.json")):
            directory = args.out.parent / ("round-" + record.stem)
            subprocess.run(
                [
                    sys.executable,
                    HERE / "make.py",
                    record,
                    "--assets",
                    args.assets,
                    "--out",
                    directory,
                ],
                check=True,
            )
            args.rounds.append(directory)
    if not args.rounds:
        parser.error(
            "Specify rendered round directories or run inside a series archive"
        )
    join(args.rounds, args.out)
    if args.archive:
        pack(args.rounds, args.assets, args.out, args.archive)
