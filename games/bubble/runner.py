"""AI matches use their own archive. Browser practice never writes to it."""


from aiarena.matches.arcade import ArcadeManager
from aiarena.paths import database_path
from games.bubble import ai, engine


class BubbleManager(ArcadeManager):
    title = "泡岛突围"
    player_key = "players"
    summary_keys = ("score", "kills", "crates", "alive", "ko_turn")
    default_seed = 625
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(database_path("bubble"))

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


def create_manager():
    return BubbleManager()
