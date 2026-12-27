"""Paired local policy matches on identical boards. No provider or database.

    git show ad606fc:games/junqi/tactics.py > /tmp/junqi_v1.py
    python -m checks.junqi_matchup /tmp/junqi_v1.py --first 3000 --count 256
    git show 307f181:games/junqi/tactics.py > /tmp/junqi_v2.py
    python -m checks.junqi_matchup /tmp/junqi_v2.py --both-masked --first 5200 --count 160

Use a trusted Python file containing the old Position implementation. The
baseline receives its original command view. New evidence also scores both
sides' decisions after the fact. These results do not measure model win rates.
"""

import argparse
import json
import multiprocessing
import time
from collections import Counter
from functools import lru_cache
from runpy import run_path

from games.junqi import engine as g
from games.junqi import memory, tactics


@lru_cache(maxsize=1)
def previous(path):
    return run_path(path)["Position"]


def score(seed, path, both_masked=False):
    original = previous(path)
    base = g.create(seed)
    results = Counter()
    for team in ("AC", "BD"):
        state = base
        while not state["result"]:
            s = state["active"]
            v = memory.project(state, s, "local")
            assert "ranks" in v, (seed, state["turn"], team)
            mode = "new" if s in team else "old"
            pos = (
                tactics.Position(v)
                if mode == "new"
                else original(v if both_masked else g.command_view(state, s))
            )
            a, b = pos.best()

            def add(key, k=1, mode=mode):
                results[mode + "_" + key] += k

            add("moves")
            add("loops", int((a, b) in pos.loops))
            add(
                "miss",
                int(
                    any(y in pos.confirmed for _, y in pos.scores)
                    and b not in pos.confirmed
                ),
            )
            if v["board"][b]:
                rank = v["board"][a][1:]
                add("fights")
                add("suicide", int(all(g.duel(rank, r) < 0 for r in v["ranks"][b])))
                if state["board"][b].endswith("地雷"):
                    add(
                        "defused"
                        if rank == "工兵"
                        else "traded"
                        if rank == "炸弹"
                        else "mined"
                    )
                    if rank in ("司令", "军长", "师长", "旅长"):
                        add("majorMine")
            state, (e,) = g.step(state, {s: (a, b)})
            if e["outcome"] == "夺旗":
                add("flags")
        winner = state["winner"][:1]
        results["draw" if not winner else "win" if winner in team else "loss"] += 1
    results["pair" + str(results["win"] - results["loss"])] += 1
    return results


if __name__ == "__main__":
    start = time.time()
    parser = argparse.ArgumentParser(description="Local Junqi policy comparison")
    parser.add_argument("baseline", help="Path to a trusted prior tactics.py")
    parser.add_argument(
        "--both-masked",
        action="store_true",
        help="Use the same projected evidence for two AI 2.0 policies",
    )
    parser.add_argument("--first", type=int, default=3000)
    parser.add_argument("--count", type=int, default=256)
    parser.add_argument("--jobs", type=int, default=3)
    args = parser.parse_args()
    first, n, jobs = args.first, args.count, args.jobs
    counts = Counter()
    with multiprocessing.get_context("spawn").Pool(jobs) as pool:
        from functools import partial

        for i, results in enumerate(
            pool.imap(
                partial(score, path=args.baseline, both_masked=args.both_masked),
                range(first, first + n),
            )
        ):
            counts.update(results)
            if (i + 1) % 16 == 0 or i + 1 == n:
                print(
                    i + 1,
                    round(time.time() - start, 1),
                    json.dumps(counts, sort_keys=True),
                    flush=True,
                )
