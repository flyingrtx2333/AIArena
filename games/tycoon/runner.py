"""Archived AI games. Human games never enter the scheduler."""


from aiarena.matches.arcade import ArcadeManager
from aiarena.paths import database_path
from games.tycoon import ai, engine


class TycoonManager(ArcadeManager):
    title = "海湾大富翁"
    player_key = "players"
    summary_keys = ("score", "cash", "plots", "income", "alive", "ko_turn")
    default_seed = 7026
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(database_path("tycoon"))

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


def create_manager():
    return TycoonManager()
