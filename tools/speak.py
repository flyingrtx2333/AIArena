"""Fetch current voice availability or create a WAV from one private JSON line."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from aiarena.cast.speech_gateway import call, call_batch


def main():
    if len(sys.argv) == 1:
        print(json.dumps(call(), ensure_ascii=False))
        return
    outputs = [Path(p) for p in sys.argv[1:]]
    if len(set(outputs)) != len(outputs) or any(p.exists() for p in outputs):
        raise FileExistsError("请为每条录音指定新的文件名")
    body = json.load(sys.stdin)
    jobs = body if isinstance(body, list) else [body]
    if len(jobs) != len(outputs):
        raise ValueError("录音与输出数量不符")
    for target, data in zip(outputs, call_batch(jobs), strict=True):
        with target.open("xb") as f:
            f.write(data)


if __name__ == "__main__":
    main()
