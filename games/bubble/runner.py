"""AI matches use their own archive. Browser practice never writes to it."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.bubble import ai, engine
from provider import ROOT


def _db_path():
    if os.getenv("ORBIT_BUBBLE_DB"):
        return Path(os.environ["ORBIT_BUBBLE_DB"])
    main = os.getenv("ORBIT_DB")
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else ROOT / "runs") / "bubble.db"


class BubbleManager(ArcadeManager):
    title = "泡岛突围"
    player_key = "players"
    summary_keys = ("score", "kills", "crates", "alive", "ko_turn")
    default_seed = 625
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(_db_path())

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


manager = BubbleManager()
