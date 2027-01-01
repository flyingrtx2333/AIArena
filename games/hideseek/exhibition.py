"""Rebuild the first replay from the same engine and local policies as a live cup."""

import gzip
import json
import os
from contextlib import closing
from unittest.mock import patch

from aiarena.matches import strategy_series
from games.hideseek.runner import EXHIBITION, HideSeek


def record():
    class LocalRun(HideSeek):
        initial_match = strategy_series.StrategySeries.initial_match

    with patch.dict(os.environ, ORBIT_HIDESEEK_DB=":memory:"), closing(LocalRun()) as game:
        mid = game.active_id()
        frames = game.db.execute("SELECT state,events FROM frames WHERE match_id=? AND turn>0 ORDER BY turn", (mid,))
        return [(json.loads(state), json.loads(events)) for state, events in frames]


if __name__ == "__main__":
    raw = json.dumps(record(), ensure_ascii=False, separators=(",", ":")).encode()
    EXHIBITION.write_bytes(gzip.compress(raw, mtime=0))
