"""Persistent AI tables. Public playback follows the information at each turn."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.mystery import ai, engine, scripts
from provider import ROOT


class MysteryManager(ArcadeManager):
    title = "剧本杀"
    default_turns = turn_limit = 24
    default_seed = 715
    player_key = "players"
    summary_keys = ("name", "job", "alive")
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)
    acting_seats = staticmethod(engine.acting)

    @staticmethod
    def default_models(count):
        return dict.fromkeys(engine.SEATS, "local")

    def available(self, key):
        return isinstance(key, str) and (key == "local" or "|" in key and super().available(key))

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("剧本杀需要六名玩家")
        if not all(map(self.available, models.values())):
            raise ValueError("存在不可用的模型")

    def new_options(self, body):
        return {"script": body.get("script", scripts.DEFAULT)}

    def create(self, seed, models, max_turns=None, script=scripts.DEFAULT):
        return super().create(seed, models, self.default_turns, script=script)

    @staticmethod
    def new_state(seed, seats, max_turns, script):
        return engine.create(seed, seats, script=script)

    def listing(self):
        rows = super().listing()
        for row in rows:
            row["title"] = scripts.book(row["config"]["script"])["title"]
        return rows

    def frame(self, mid, turn):
        frame = super().frame(mid, turn)
        frame["state"] = engine.view(frame["state"])
        return frame


main = os.getenv("ORBIT_DB")
folder = Path(main).parent if main else ROOT / "runs"
manager = MysteryManager(Path(os.getenv("ORBIT_MYSTERY_DB") or (main if main == ":memory:" else folder / "mystery.db")))
