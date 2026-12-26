"""Build the arena walk-on from reusable, separately recorded PA cues."""

from itertools import pairwise
from math import ceil

import numpy as np

S = 48000


def arrange(plan):
    intro = plan.get("entrance")
    if not intro:
        return
    expected = [str(plan["seriesRound"]), *plan["names"], "start"]
    lines = intro["lines"]
    if [line["call"] for line in lines] != expected:
        raise ValueError(
            "Recheck the recorded round and both full model names before announcing this bout"
        )
    if "stage" in plan:
        if (
            plan["turns"][0]["start"] != plan["stage"]["end"]
            or plan["stage"]["end"] > 7
        ):
            raise ValueError("Invalid arena opening length")
        return
    start = plan["turns"][0]["start"]
    t = 0.09
    marks = []
    announcements = []
    for line in lines:
        lo, hi = line["cut"]
        if not 0 <= lo < hi:
            raise ValueError(f"Invalid announcer cut for {line['call']}")
        marks.append(round(t, 4))
        cue = {"at": marks[-1], "track": line["track"], "cut": line["cut"], "pa": True}
        # Splice pauses in the original recording, leaving the speaker at natural speed.
        removed = 0
        last = lo
        for a, b in line.get("skip", []):
            if not last < a < b < hi:
                raise ValueError(f"Check pause cuts for {line['call']}")
            removed += b - a
            last = b
        if removed:
            cue["skip"] = line["skip"]
        announcements.append(cue)
        t += hi - lo - removed + 0.06
    fps = plan["fps"]
    delay = max(0, ceil((t + 0.08 - start) * fps - 1e-6) / fps)
    stage = dict(zip(("round", "left", "right", "duel"), marks))
    stage.update(delay=delay, end=round(start + delay, 5))
    if stage["end"] > 7:
        raise ValueError(
            "Walk-on exceeds 7 seconds. Tighten pauses or shorten the announcement."
        )
    plan["stage"] = stage
    for turn in plan["turns"]:
        turn["start"] = round(turn["start"] + delay, 5)
    for line in plan["voices"]:
        line["at"] = round(line["at"] + delay, 5)
    plan["voices"] = announcements + plan["voices"]
    plan["duration"] += delay
    plan["outro"] = round(plan["outro"] + delay, 5)
    plan["poster"] = 0
    samples = [0, 0.27, stage["left"] - 0.04]
    for mark, stop in pairwise(marks[1:]):
        samples.extend(
            mark + min(delta, stop - mark - 0.05)
            for delta in (0.16, 0.44, 0.7, 0.95, 1.25, 1.6, 2.25)
        )
    samples.extend([stage["duel"] + 0.26, stage["end"] - 0.18])
    plan["proofs"] = sorted({round(t, 5) for t in samples}) + [
        round(t + delay, 5) for t in plan["proofs"] if t >= start
    ]


def stadium(stage, crowd, dry, duck):
    """Mix the stands, reflections and entrance hits on an isolated stereo bus."""
    end = stage["end"]
    n = round((end + 0.85) * S)
    t = np.arange(n) / S
    bus = np.zeros((n, 2), dtype=np.float32)
    # Reserve the first cheer for the tunnel opening. Loop a crossfaded interior
    # section for longer introductions, excluding the cut-off at the source tail.
    crowd = crowd.mean(axis=1)
    if len(crowd) < 5 * S or np.max(abs(crowd)) < 0.01:
        raise ValueError("The arena needs at least five seconds of audible crowd")
    crowd = crowd / np.sqrt(np.mean(crowd**2))
    source = crowd[S // 2 : min(len(crowd) - S // 2, n + S // 2)]
    loop = source[S : -S // 2]
    cross = S // 3
    while len(source) < n:
        fade = np.linspace(0, np.pi / 2, cross)
        seam = source[-cross:] * np.cos(fade) + loop[:cross] * np.sin(fade)
        source = np.concatenate((source[:-cross], seam, loop[cross:]))
    # A second vantage point from the stands gives the mono field recording width.
    left = source[:n]
    right = 0.57 * left + 0.80 * np.roll(left, 3873)
    ramp = np.minimum(1, t / 0.055) * np.clip((end + 0.40 - t) / 0.86, 0, 1)
    cheers = 0.48 + 0.60 * np.exp(-t / 0.25)
    for key in ("left", "right", "duel"):
        cheers += 0.46 * np.exp(-(((t - stage[key] - 0.12) / 0.33) ** 2))
    level = ramp * cheers * (0.021 + 0.037 * duck[:n])
    bus += np.column_stack((left, right)) * level[:, None]
    # Short PA reflections and a diffuse tail. Dry announcements stay centered.
    dry = dry[:n].copy()
    dry[round(end * S) :] = 0
    rng = np.random.default_rng(772146)
    taps = np.arange(0.047, 0.79, 0.014)
    for channel in range(2):
        for j, seconds in enumerate(taps):
            shift = round((seconds + rng.uniform(-0.006, 0.006)) * S)
            gain = (0.137 if j == 0 else 0.056 * rng.choice((-1, 1))) * np.exp(
                -seconds * 5.3
            )
            bus[shift:, channel] += dry[: n - shift, channel] * gain
    # Stereo fly-bys and a short descending bass hit follow each lighting cue.
    for i, hit in enumerate(
        [stage["round"], stage["left"], stage["right"], stage["duel"], end]
    ):
        at = round(hit * S)
        u = np.arange(max(-at, -S // 3), min(n - at, S)) / S
        ix = slice(max(0, at - S // 3), min(n, at + S))
        v = np.maximum(u, 0)
        sweep = np.exp(-np.abs(u) * np.where(u < 0, 10, 15))
        air = rng.normal(size=len(v))
        air = np.convolve(air, np.ones(10) / np.sqrt(10), mode="same") * sweep
        tone = np.sin(2 * np.pi * (58 * v + 4.3 * (1 - np.exp(-24 * v)))) * np.exp(
            -6 * v
        )
        bright = np.sin(
            2 * np.pi * [523.25, 659.25, 784, 1046.5, 1318.5][i] * v
        ) * np.exp(-9 * v)
        pan = (1 if i == 1 else -1) * np.tanh(8 * u)
        bus[ix] += (tone * 0.16 + bright * 0.05)[:, None] + 0.043 * air[
            :, None
        ] * np.column_stack((1 - pan * 0.55, 1 + pan * 0.55))
    return bus
