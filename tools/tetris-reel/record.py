"""Record takes through FlyingrtxFast. Preserve every existing take."""
import argparse
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from aiarena.cast.speech_gateway import CAST, call_batch


def record(jobs, out):
    out.mkdir(parents=True, exist_ok=True)
    pending = []
    seen = set()
    for job in jobs:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", job["id"]):
            raise ValueError("Invalid take id")
        target = out / (job["id"] + ".wav")
        if target.exists() or target in seen:
            raise FileExistsError(f"Use a new take ID to preserve {target}")
        seen.add(target)
        speaker = job.get("speaker") or job.get("reference") or job["id"]
        if speaker not in CAST and speaker not in CAST.values():
            raise ValueError(f"Set speaker to a registered voice for {target.name}")
        line = {k: job[k] for k in ("seed", "style", "text", "cfg", "steps", "limit") if k in job}
        pending.append((target, dict(line, speaker=speaker)))
    while pending:
        width = 0
        for _, line in pending[:4]:
            if line.get("steps", 12) != 12 or line.get("cfg", 2.05) not in (1.84, 2.05):
                break
            width += 1
        size = 4 if width == 4 else 2 if width >= 2 else 1
        batch, pending = pending[:size], pending[size:]
        results = call_batch([line for _, line in batch], source="俄罗斯方块配音·VoxCPM2")
        for (target, _), audio in zip(batch, results, strict=True):
            with target.open("xb") as f:
                f.write(audio)
            print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("jobs", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--model", help=argparse.SUPPRESS)
    parser.add_argument("--threads", help=argparse.SUPPRESS)
    args = parser.parse_args()
    record(json.loads(args.jobs.read_text(encoding="utf8")), args.out)
