"""Seat-balanced series and read-only audits. Never opens the live archive for writes."""

import argparse
import json
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

from aiarena.models import connections
from aiarena.models.catalog import MODELS
from games.starorbit.ai import brain, strategy
from games.starorbit.ai.inference import Inference
from games.starorbit.simulation.founding import roster
from games.starorbit.simulation.world import owned, start


def schedule(models, seeds):
    seats = roster(len(models))
    for seed in seeds:
        for offset in range(len(models)):
            yield seed, dict(zip(seats, models[offset:] + models[:offset]))


def audit(path):
    with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as db:
        for (mid,) in db.execute("SELECT id FROM matches ORDER BY id"):
            counts = Counter()
            previous = None
            for raw, log in db.execute(
                "SELECT state,trace FROM frames WHERE id=? ORDER BY turn", (mid,)
            ):
                current = json.loads(raw)
                for c, t in json.loads(log).items():
                    counts["seat_days"] += 1
                    counts["plans_executed"] += int("executed" in t)
                    counts["quick"] += int(bool(t.get("action", {}).get("quick")))
                    counts["repaired"] += int(bool(t.get("repaired")))
                    if previous:
                        errors = strategy.preflight(previous, c, t["orders"])
                        counts["inventory_only_warnings"] += len(errors)
                counts["invalid_events"] += sum(
                    e["kind"] == "invalid" for e in current["events"]
                )
                previous = current
            calls, failed, missing, tokens = db.execute(
                """SELECT count(*),sum(failed!=''),sum(input IS NULL OR output IS NULL),
                sum(coalesce(input,0)+coalesce(output,0)) FROM calls WHERE match_id=?""",
                (mid,),
            ).fetchone()
            yield dict(
                match=mid,
                calls=calls,
                failed=failed or 0,
                missing=missing or 0,
                known_tokens=tokens or 0,
                **counts,
            )


class Contest(Inference):
    def options(self, key):
        opts = super().options(key)
        return dict(opts, budget=connections.capped(opts["budget"], self.budget))


def play(ai, seed, models, turns):
    config = {"models": models, "style": "quality", "width": 6, "limit": ai.budget}
    state = start(seed, config)
    counters = {c: Counter() for c in models}

    def log(c, model, reply, failed):
        row = counters[c]
        row["calls"] += 1
        row["missing"] += int(any(reply.get(k) is None for k in ("input", "output")))
        row["tokens"] += sum(reply.get(k) or 0 for k in ("input", "output"))

    def progress(stage):
        ai.phase = brain.PHASES.get(stage, "talk")

    ai.log = log
    for _ in range(turns):
        state, trace = brain.turn(state, config, ai, progress)
        for c, t in trace.items():
            row = counters[c]
            row["days"] += 1
            row["orders"] += len(t["orders"])
            row["planned"] += int(
                "standing" in state["nations"][c] and "executed" not in t
            )
            row["wake"] += int("wake" in t)
            row["executed"] += int("executed" in t)
            row["quick"] += int(bool(t.get("action", {}).get("quick")))
            row["preflight"] += int("preflight" in t)
            row["repaired"] += int(bool(t.get("repaired")))
            row["invalid"] += sum(
                e["kind"] == "invalid" and e["c"] == c for e in state["events"]
            )
            row["trades"] += sum(
                e["kind"] == "trade" and c in e["private"] for e in state["events"]
            )
        if state["result"]:
            break
    for c, row in counters.items():
        row["stars"] = len(owned(state, c))
        if state["result"]:
            row["finished"] = 1
            row["wins"] = int(c in state["result"]["winners"])
            row["draws"] = int(not state["result"]["winners"])
    return {
        "seed": seed,
        "models": models,
        "result": state["result"],
        "seats": counters,
    }


def standings(games):
    totals = defaultdict(Counter)
    for game in games:
        for c, row in game["seats"].items():
            total = totals[game["models"][c]]
            total.update(row)
            total["games"] += 1
    for t in totals.values():
        t["win_rate"] = t["wins"] / t["finished"] if t["finished"] else None
        t["stars_per_1k"] = (
            1000 * t["stars"] / t["tokens"]
            if t["tokens"] and not t["missing"]
            else None
        )
        t["invalid_per_day"] = t["invalid"] / t["days"]
    return totals


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--audit", type=Path)
    parser.add_argument("--models", nargs="+", default=["local", "local"])
    parser.add_argument("--seeds", type=int, nargs="+", default=[7291])
    parser.add_argument("--turns", type=int, default=10)
    parser.add_argument(
        "--budget",
        type=int,
        default=256,
        choices=[256, 512, 1024, 2048, 4096, 8192, 16384],
    )
    parser.add_argument("--run", action="store_true", help="实际推理，云端模型会计费")
    args = parser.parse_args()
    if args.audit:
        for item in audit(args.audit):
            print(json.dumps(item))
    else:
        if not 2 <= len(args.models) <= 8 or args.turns < 1:
            parser.error("需要 2–8 个席位及正数回合")
        if "local" in args.models and args.budget > 256:
            parser.error("含本地模型时使用 256 Token 上限")
        series = list(schedule(args.models, args.seeds))
        print(
            json.dumps(
                {
                    "schedule": series,
                    "turns": args.turns,
                    "budget": args.budget,
                    "width": 6,
                    "style": "quality",
                }
            ),
            flush=True,
        )
        if args.run:
            if any(m not in MODELS for m in args.models):
                parser.error("模型未配置")
            ai = Contest()
            ai.budget = args.budget
            ai.style = "quality"
            ai.publish = lambda *args: None
            games = []
            try:
                for seed, models in series:
                    games.append(play(ai, seed, models, args.turns))
                    print(json.dumps(games[-1], ensure_ascii=False), flush=True)
                print(json.dumps({"standings": standings(games)}, ensure_ascii=False))
            finally:
                ai.stop()
