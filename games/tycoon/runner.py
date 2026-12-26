"""Archived AI games. Human games never enter the scheduler."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.tycoon import ai, engine
from provider import ROOT


def _db_path():
    if os.getenv("ORBIT_TYCOON_DB"):
        return Path(os.environ["ORBIT_TYCOON_DB"])
    main = os.getenv("ORBIT_DB")
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else ROOT / "runs") / "tycoon.db"


class TycoonManager(ArcadeManager):
    title = "海湾大富翁"
    player_key = "players"
    summary_keys = ("score", "cash", "plots", "income", "alive", "ko_turn")
    default_seed = 7026
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(_db_path())

    def create(self, seed, models, max_turns=80):
        # Equal opportunities for all investors even with a custom cap.
        return super().create(seed, models, max_turns - max_turns % len(models))

    def acting_seats(self, state):
        return [state["active"]]

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


manager = TycoonManager()
