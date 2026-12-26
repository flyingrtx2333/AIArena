"""Archived AI games. Human games never enter the scheduler."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.junqi import ai, engine
from provider import ROOT


def _db_path():
    if os.getenv("ORBIT_JUNQI_DB"):
        return Path(os.environ["ORBIT_JUNQI_DB"])
    main = os.getenv("ORBIT_DB")
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else ROOT / "runs") / "junqi.db"


class JunqiManager(ArcadeManager):
    title = "四国军棋"
    player_key = "players"
    summary_keys = ("score", "count", "flags", "revealed", "alive", "ko_turn")
    default_seed = 4
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(_db_path())

    def initial_match(self):
        self.create(self.default_seed, self.default_models(4), max_turns=200)

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("四国军棋需要四席")
        super().validate_models(models)

    def acting_seats(self, state):
        return [state["active"]]

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


manager = JunqiManager()
