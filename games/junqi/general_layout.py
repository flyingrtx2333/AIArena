"""Private X2 opening selector. One seat, one batch, no board or roster input."""

import json
import logging
import os
import random
import threading
import time
from pathlib import Path

from games.junqi import engine as g, general

LABEL = "X2"
MODEL = general.MODEL + "-x2"
_WEIGHTS = "1abd1a1cc8c75573b1fd9ed67aeaae79c90d022f67148e706d9a6bab8fd8a52a"
_TEMPLATES = "6c79ee772a6f12e9a7a7c40e3f575c2c73aed4c4cadc703dcd611900a4e657fd"
_lock = threading.Lock()
_assets = None


def assets():
    global _assets
    with _lock:
        if _assets is None:
            path = Path(os.environ["ORBIT_JUNQI_POLICY"])
            library = json.loads(general.verified(path.with_name(path.stem + "-templates.json"), _TEMPLATES))
            session = general.load(path.with_name(path.stem + "-X2.onnx"), _WEIGHTS)
            _assets = session, library
        return _assets


def candidates(seed, library):
    """Reproduce the two sealed pool generators. Each row follows g.SLOTS."""
    rng = random.Random(seed)
    if library is not None:
        rows = [row for group in library for row in rng.sample(group, 64)]
        mirror = [g.SLOTS.index(i // 5 * 5 + 4 - i % 5) for i in g.SLOTS]
        rng.shuffle(rows)
        return [[row[i] for i in mirror] if rng.randrange(2) else row for row in rows]

    rows = []
    for _ in range(256):
        row = [None] * 25
        row[rng.choice((21, 23))] = 9
        for pos in rng.sample([i for i in range(15, 25) if row[i] is None], 3):
            row[pos] = 10
        for pos in rng.sample([i for i in range(5, 25) if row[i] is None], 2):
            row[pos] = 11
        rest = [k for k, rank in enumerate(g.RANKS) for _ in range(g.ARMY[rank])]
        rng.shuffle(rest)
        rows.append([rest.pop() if value is None else value for value in row])
    return rows


def select(session, rows, role, seed):
    import numpy as np

    k, adjusted = session.run(["anchor", "adjusted"], {
        "layouts": np.asarray(rows, dtype=np.int64),
        "roles": np.full(256, role, dtype=np.int64),
    })
    if any(arr.shape != (256,) or not np.isfinite(arr).all() for arr in (k, adjusted)):
        raise ValueError("X2 布阵评分无效")
    keep = sorted(range(256), key=lambda i: -k[i])[:64]
    order = sorted(keep, key=lambda i: -(adjusted[i] + .2 * k[i]))
    return order[random.Random(str(seed) + "X").randrange(6)]


def arrange(seat, first, seed):
    start = time.monotonic()
    session, library = assets()
    loaded = time.monotonic()
    template = random.Random(str(seed) + "pool").getrandbits(1)
    rows = candidates(seed, library if template else None)
    role = (g.SEATS.index(seat) - g.SEATS.index(first)) % 4
    prepared = time.monotonic()
    idx = select(session, rows, role, seed)
    end = time.monotonic()
    if end - start >= 0.5:
        logging.getLogger(__name__).warning(
            "Slow X2 layout: assets %.3fs, candidates %.3fs, inference %.3fs",
            loaded - start, prepared - loaded, end - prepared,
        )
    ranks = tuple(g.ARMY)
    pieces = [ranks[i] for i in rows[idx]]
    g.validate(pieces)
    return pieces
