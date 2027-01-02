"""Version-pinned Junqi policies. Private assets are installed outside the site."""

import hashlib
import os
import threading
import time
from collections import deque
from pathlib import Path
from statistics import median
from typing import NamedTuple

from games.junqi import engine as g, general16, intelligence, tactics

VERSION = "1.5"
MODEL = f"local|junqizero-general-{VERSION}"
LABEL = f"军长{VERSION}"
WEIGHTS = "dcb6003a8ba7551e3cd0501c7dd1de11a5c3ad8d5a792abc72be779a5c606738"
_lock = threading.Lock()
_session = None
_rank = {name: i + 1 for i, name in enumerate(g.ARMY)}


def enabled():
    return bool(os.environ.get("ORBIT_JUNQI_POLICY"))


class Policy(NamedTuple):
    label: str
    model: str
    build: str

    def tags(self):
        tags = {"decisionEngine": self.label, "layoutEngine": "X2"}
        if self != LEGACY:
            tags["decisionBuild"] = self.build
        return tags

    def move(self, view, legal, moves):
        if self == LEGACY:
            return choose(view, legal, moves)
        start = time.perf_counter()
        if self in (V23, V24):
            general16.observation(view)
            menu = sorted((a, b) for a, ends in legal.items() for b in ends)
            features = inputs(view, legal, menu)
            payload = {k: features[k].tolist() for k in ("board", "meta", "moves", "ranks")}
            index = general16.request({"actor24" if self == V24 else "actor23": payload})
            if type(index) is not int or not 0 <= index < len(menu):
                raise ValueError(f"{self.label} 非法走法")
            result = [(a, b) for a, b, *_ in moves].index(menu[index]) + 1
        else:
            result = general16.choose(view, legal, moves)
        with _metrics_lock:
            _timings[self].append((time.perf_counter() - start) * 1000)
        return result


LEGACY = Policy(LABEL, MODEL, VERSION)
L = Policy("军长1.6", "local|junqizero-general-1.6L", "1.6L")


V23 = Policy("军长2.3", "local|junqizero-general-2.3", "2.3")
V24 = Policy("军长2.4", "local|junqizero-general-2.4", "2.4")


def current():
    # This setting only selects the default for newly created games.
    if enabled() and os.environ.get("ORBIT_JUNQI_16L") and os.environ.get("ORBIT_JUNQI_23"):
        return V24 if os.environ.get("ORBIT_JUNQI_24") else V23
    return L if enabled() and os.environ.get("ORBIT_JUNQI_16L") else LEGACY


def bound(record):
    # Old rooms predate engine tags. Never upgrade an unlabelled game on resume.
    if record.get("decisionBuild") == V24.build:
        return V24
    if record.get("decisionBuild") == V23.build:
        return V23
    return L if record.get("decisionBuild") == L.build else LEGACY


def _rotation(side):
    order = []
    for x, y in g.POINTS:
        for _ in range(side):
            x, y = y, -x
        order.append(g.POINTS.index((x, y)))
    return order


_rotations = tuple(_rotation(k) for k in range(4))


def observe(state):
    """Use only public moves and this seat's losses for historical deductions."""
    seat = state["active"]
    view = g.command_view(state, seat)
    view["journal"] = [row[:6] for row in state.get("_journal", ())]
    view["losses"] = state.get("_losses", {}).get(seat, ())
    return view


def _contacts(board, at, vacated, rot):
    """First blockers in both movement modes, including friendly pieces and camps."""
    ordinary = {j for j in g.ROAD[at] if j != vacated and board[j]}
    for ray in g.RAYS[at]:
        for j in ray:
            if j != vacated and board[j]:
                ordinary.add(j)
                break

    seen = {at}
    pending = [at]
    turning = set()
    while pending:
        for j in g.RAIL[pending.pop()]:
            if j in seen:
                continue
            seen.add(j)
            if j != vacated and board[j]:
                turning.add(j)
            else:
                pending.append(j)

    # Zero pads a variable-length row. The second block is engineer-only.
    return [rot[j] + 1 for j in ordinary] + [
        len(rot) + rot[j] + 1 for j in turning - ordinary
    ]


def _lines(board, moves, rot):
    import numpy as np

    cache = {}
    pairs = []
    for src, dst, *_ in moves:
        if src not in cache:
            cache[src] = _contacts(board, src, src, rot)
        pairs.append((cache[src], _contacts(board, dst, src, rot)))
    width = max(1, max(len(row) for pair in pairs for row in pair))
    lines = np.zeros((1, len(moves), 2, width), dtype=np.int16)
    for k, pair in enumerate(pairs):
        for end, row in enumerate(pair):
            lines[0, k, end, :len(row)] = row
    return lines


def inputs(view, legal, moves):
    """Encode only the acting seat's observations, preserving the menu's order."""
    import numpy as np

    me = view["active"]
    seat = g.SEATS.index(me)
    rot = _rotations[seat]
    board = np.zeros((1, len(rot), 13), dtype=np.uint8)
    for i, piece in enumerate(view["board"]):
        if not piece:
            continue
        side, rank = piece[0], piece[1:]
        shown = view["players"][side]["revealed"]
        if side != me and rank != "?" and not (shown and rank == "旗"):
            raise ValueError("军棋视图未脱敏")
        track = view["tracks"].get(i, {})
        lost = track.get("defeated") or ()
        mask = sum(1 << (_rank[r] - 1) for r in tactics.possible(view, i))
        board[0, rot[i]] = (
            1 + (g.SEATS.index(side) - seat) % 4, _rank.get(rank, 0), mask & 255, mask >> 8,
            track.get("moved", False), min(track.get("wins", 0), 15),
            _rank[lost[-1]] if lost else 0, min(view.get("inactive", {}).get(i, 0), 63),
            rot[track.get("origin", i)] + 1, 0, 0, shown, len(legal.get(i, ())),
        )
    for age, event in enumerate(view["log"][:12]):
        path = event.get("path")
        if path:
            for cell, feature in ((rot[path[0]], 9), (rot[path[-1]], 10)):
                if not board[0, cell, feature]:
                    board[0, cell, feature] = 12 - age
    meta = [view["turn"], view["quiet"]]
    for i in range(4):
        p = view["players"][g.SEATS[(seat + i) % 4]]
        meta.extend((p["alive"], p["count"], p["revealed"]))
    pairs = [(rot[a], rot[b], len(legal[a][b]) - 1) for a, b, *_ in moves]

    # The original encoder uses the per-piece bounds above. Keep the stronger
    # inventory constraints separate, just as they were during training.
    journal = view.get("journal", ())
    refined = view.copy()
    intelligence.attach(refined, journal, view.get("losses", ()), me)
    ranks = board[:, :, 2].astype(np.int32) + 256 * board[:, :, 3].astype(np.int32)
    for i, candidates in refined.get("ranks", {}).items():
        ranks[0, rot[i]] = sum(1 << (_rank[r] - 1) for r in candidates)
    previous = next((r for r in reversed(journal) if r[1] == me), None)
    back = (previous[3], previous[2]) if previous else None
    return dict(
        board=board,
        meta=np.asarray([meta], dtype=np.int16),
        moves=np.asarray([pairs], dtype=np.uint8),
        ranks=ranks,
        lines=_lines(view["board"], moves, rot),
        reverse=np.asarray([[(a, b) == back for a, b, *_ in moves]], dtype=np.uint8),
    )


def verified(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"{LABEL} 权重校验失败")
    return data


def load(path, digest):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    return ort.InferenceSession(verified(path, digest), opts, providers=["CPUExecutionProvider"])


def session():
    global _session
    with _lock:
        if _session is None:
            _session = load(Path(os.environ["ORBIT_JUNQI_POLICY"]), WEIGHTS)
        return _session


_recent = deque(maxlen=256)
_recent23 = deque(maxlen=256)
_recent_l = deque(maxlen=256)
_metrics_lock = threading.Lock()


_timings = {V24: deque(maxlen=256), V23: _recent23, L: _recent_l, LEGACY: _recent}


def performance():
    policy = current()
    recent = _timings[policy]
    with _metrics_lock:
        values = sorted(recent)
    loaded = general16.loaded() if policy != LEGACY else _session is not None
    return dict(label=policy.label, enabled=enabled(), loaded=loaded,
                samples=len(values), limit=recent.maxlen,
                median=round(median(values), 2) if values else None,
                p95=round(values[(len(values)*95-1)//100], 2) if values else None)


def choose(view, legal, moves):
    import numpy as np

    start = time.perf_counter()
    features = inputs(view, legal, moves)
    scores, = session().run(["scores"], features)
    if scores.shape != (1, len(moves)) or not np.isfinite(scores).all():
        raise ValueError(f"{LABEL} 未返回有效评分")
    chosen = int(scores[0].argmax()) + 1
    with _metrics_lock:
        _recent.append((time.perf_counter() - start) * 1000)
    return chosen
