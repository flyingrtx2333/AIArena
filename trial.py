"""Autonomous, unsteered local trials. JSONL contains model outputs and resulting snapshots."""

import json
import sys
import time

from brain import turn
from provider import ROOT, Inference
from world import IDS, start


def trial(seed, limit=72):
    config = {"limit": limit, "models": {c: "local" for c in IDS}}
    s = start(seed)
    ai = Inference()
    try:
        with (ROOT / "runs" / f"{seed}.jsonl").open("x") as stream:
            print(
                json.dumps(
                    {"state": s, "trace": {}, "config": config}, ensure_ascii=False
                ),
                file=stream,
                flush=True,
            )
            while not s["result"]:
                t = time.monotonic()
                s, trace = turn(s, config, ai)
                print(
                    json.dumps(
                        {"state": s, "trace": trace, "seconds": time.monotonic() - t},
                        ensure_ascii=False,
                    ),
                    file=stream,
                    flush=True,
                )
                print(
                    s["turn"],
                    round(time.monotonic() - t, 1),
                    [x["text"] for x in s["events"]],
                    flush=True,
                )
    finally:
        ai.stop()


if __name__ == "__main__":
    trial(*[int(a) for a in sys.argv[1:]])
