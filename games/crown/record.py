"""Produce an offline match from six models or the local tactical controller."""

import argparse
import json
from functools import partial
from pathlib import Path

from aiarena.models import debug_usage

from . import agents
from .engine import Hunt, local


def play(seed, chat=None, progress=None):
    h = Hunt(seed)
    data = h.run(partial(agents.decide, chat=chat) if chat else local, progress)
    data["models"] = list(agents.MODELS) if chat else []
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument(
        "--usage-db", type=Path, help="Explicitly enable audited real model play"
    )
    args = parser.parse_args()
    if args.output.exists():
        raise SystemExit("回放已存在")
    source = f"众生纪调试 · 恶灵同行 v1 · {args.seed}"
    turn = 0

    def chat(*values, **kw):
        return debug_usage.chat(
            *values,
            source=source,
            phase="六席观战验证 v1",
            turn=turn,
            path=args.usage_db,
            **kw,
        )

    def progress(h):
        global turn
        turn = h.beat
        print(
            h.beat,
            h.tick,
            len(h.alive()),
            sum(r["ok"] for r in h.records),
            "/",
            len(h.records),
            flush=True,
        )
        if h.records and not any(r["ok"] for r in h.records):
            raise SystemExit("首轮无有效回复")

    data = play(args.seed, chat if args.usage_db else None, progress)
    args.output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(data["winner"], len(data["frames"]))
