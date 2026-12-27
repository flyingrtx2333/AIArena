"""Verify the private Sound recording pack and final subtitle cues before a reel export."""
import argparse
import json
import re
import wave
from pathlib import Path


def timestamp(raw):
    h, m, s, ms = map(int, re.split("[:,]", raw))
    return ((h * 60 + m) * 60 + s) * 1000 + ms


def check(folder, subtitles, cast):
    manifest = json.loads((folder / "sound.json").read_text())
    voices = json.loads(cast.read_text())
    if manifest["provider"] != "OpenAI Sound" or not manifest["tracks"]:
        raise ValueError("需要 OpenAI Sound 录音单")
    roles = set()
    for track, job in manifest["tracks"].items():
        role = job["character"]
        roles.add(role)
        if not re.fullmatch("[A-Za-z0-9_-]+", track) or not voices.get(role):
            raise ValueError(f"未登记的声线或音轨 {track}")
        base = folder / "takes" / track
        if not base.with_suffix(".dat").stat().st_size:
            raise ValueError(f"缺少配套文件 {track}")
        with wave.open(str(base.with_suffix(".wav"))) as f:
            if f.getsampwidth() != 2 or f.getframerate() != 48000:
                raise ValueError(f"请核对采样格式 {track}")
            if abs(f.getnframes() / 48000 - job["seconds"]) > .1:
                raise ValueError(f"请核对时长 {track}")
    if len(roles) != len({voices[k] for k in roles}):
        raise ValueError("多名角色共用同一声线")
    cues = re.split(r"\n\s*\n", subtitles.read_text(encoding="utf-8-sig").strip())
    last = 0
    for index, cue in enumerate(cues, 1):
        number, timing, line = cue.split("\n", 2)
        start, end = map(timestamp, timing.split(" --> "))
        if number != str(index) or not last <= start < end:
            raise ValueError(f"字幕时间重叠或序号有误 {number}")
        if not line.strip() or not all(c.isalnum() or c in " \n" for c in line):
            raise ValueError(f"字幕含标点或空行 {number}")
        last = end
    print(f"已核对 {len(roles)} 个声线、{len(manifest['tracks'])} 条录音和 {len(cues)} 条字幕")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("subtitles", type=Path)
    parser.add_argument("--cast", type=Path, default=Path(__file__).resolve().parents[2] /
                        "evidence/reels/voices/sound-cast.json")
    args = parser.parse_args()
    check(args.folder, args.subtitles, args.cast)
