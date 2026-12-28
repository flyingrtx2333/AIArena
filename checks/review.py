"""Audit independent pilots. Recompute only the overtime rule. Never rerun the models."""

import collections
import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from games.starorbit.simulation.engine import finish
from aiarena.paths import ROOT
from games.starorbit.simulation.world import owned


def audit(seed):
    quiet = 0
    streak = {}
    times = []
    peak = 0
    events = collections.Counter()
    for line in (ROOT / "runs" / f"{seed}.jsonl").read_text().splitlines():
        row = json.loads(line)
        s = row["state"]
        if not s["turn"]:
            continue
        s["result"] = None
        s["quiet"] = quiet
        s["streak"] = streak
        events.update(e["kind"] for e in s["events"])
        for trace in row["trace"].values():
            peak = max(peak, trace["talk"]["peak"], trace["action"]["peak"])
        finish(s)
        quiet, streak = s["quiet"], s["streak"]
        times.append(row["seconds"])
        if s["result"]:
            break
    return {
        "seed": seed,
        "turn": s["turn"],
        "result": s["result"],
        "land": {c: len(owned(s, c)) for c in s["nations"]},
        "peak": peak,
        "median_seconds": round(statistics.median(times), 2),
        "events": dict(events),
    }


if __name__ == "__main__":
    for seed in sys.argv[1:]:
        print(json.dumps(audit(int(seed)), ensure_ascii=False))
