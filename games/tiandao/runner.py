"""Four-seat official matches share the arcade scheduler and replay format."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.tiandao import ai, engine
from provider import ROOT


def _db_path():
    main = os.getenv("ORBIT_DB")
    if path := os.getenv("ORBIT_TIANDAO_DB"):
        return Path(path)
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else ROOT / "runs") / "tiandao.db"


class TiandaoManager(ArcadeManager):
    title = "天道争锋"
    player_key = "players"
    summary_keys = ("score", "realm", "stones", "alive")
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(_db_path())

    def initial_match(self):
        self.create(7291, self.default_models(4), max_turns=40)

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("天道争锋须为四位修士")
        super().validate_models(models)

    @staticmethod
    def default_models(count):
        return dict.fromkeys(engine.SEATS, "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


manager = TiandaoManager()
