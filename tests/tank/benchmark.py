"""Run with python -m tests.tank.benchmark, or pipe this file to a pre-P3 checkout."""

import statistics
import time

from games.tank import physics, radar, ricochet
from games.tank.bots import solver


def melee():
    state = ricochet.create(442194, list("ABCD"), 80)
    state.update(turn=13, serial=4)
    for tank, (x, y) in zip(state["tanks"].values(), [(5.5, 3.5), (6.5, 4.5), (6.5, 3.5), (5.5, 4.5)]):
        tank.update(x=x, y=y)
    state["shells"] = [
        {"id": i, "owner": owner, "x": x, "y": y, "vx": vx, "vy": vy, "bounces": 1}
        for i, (owner, x, y, vx, vy) in enumerate([
            ("B", 5.5, 2.55, 0, 3), ("C", 6.5, 5.45, 0, -3),
            ("D", 7.45, 3.5, -3, 0), ("A", 4.55, 4.5, 3, 0),
        ], 1)
    ]
    return state


def timings(fn, repeats=11):
    fn()
    samples = []
    for _ in range(repeats):
        physics._flight.cache_clear()
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000)
    return samples


def benchmark():
    state = melee()
    for label, fn in [
        ("observe x4", lambda: [radar.observe(state, s) for s in state["seats"]]),
        ("return_arcs x4", lambda: [radar.return_arcs(state, s, 31) for s in state["seats"]]),
        ("turn_options x1", lambda: solver.turn_options(state)),
    ]:
        samples = timings(fn)
        print(f"{label} ({len(samples)} cold flights)  median {statistics.median(samples):.2f} ms  "
              f"min {min(samples):.2f}  max {max(samples):.2f}", flush=True)


if __name__ == "__main__":
    benchmark()
