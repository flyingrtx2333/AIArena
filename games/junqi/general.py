"""Frozen 军长 1.0 policy. The private model is installed separately from the site."""

import hashlib
import os
import threading
from pathlib import Path

from games.junqi import engine as g, tactics

MODEL = "local|junqizero-general-1.0"
LABEL = "军长1.0"
WEIGHTS = "e5a9da1a3c4d98ed4fce977cbfe3df4a1635419b136f42614f18ea7d0fe2e8c7"
_lock = threading.Lock()
_session = None
_rank = {name: i + 1 for i, name in enumerate(g.ARMY)}


def enabled():
    return bool(os.environ.get("ORBIT_JUNQI_POLICY"))


def _rotation(side):
    order = []
    for x, y in g.POINTS:
        for _ in range(side):
            x, y = y, -x
        order.append(g.POINTS.index((x, y)))
    return order


_rotations = tuple(_rotation(k) for k in range(4))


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
    return dict(board=board, meta=np.asarray([meta], dtype=np.int16),
                moves=np.asarray([pairs], dtype=np.uint8))


def session():
    global _session
    with _lock:
        if _session is None:
            import onnxruntime as ort

            data = Path(os.environ["ORBIT_JUNQI_POLICY"]).read_bytes()
            if hashlib.sha256(data).hexdigest() != WEIGHTS:
                raise ValueError("军长1.0 权重校验失败")
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = opts.inter_op_num_threads = 1
            _session = ort.InferenceSession(data, opts, providers=["CPUExecutionProvider"])
        return _session


def choose(view, legal, moves):
    import numpy as np

    features = inputs(view, legal, moves)
    scores, = session().run(["scores"], features)
    if scores.shape != (1, len(moves)) or not np.isfinite(scores).all():
        raise ValueError("军长1.0 未返回有效评分")
    return int(scores[0].argmax()) + 1
