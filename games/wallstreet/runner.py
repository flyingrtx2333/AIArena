"""Seven-AI tables use the shared archive; human rooms stay private."""

from aiarena.matches.arcade import ArcadeManager
from aiarena.models import model_names
from aiarena.paths import database_path
from games.wallstreet import ai, engine


class WallStreetManager(ArcadeManager):
    title = "AI华尔街"
    default_seed = 318
    default_turns = turn_limit = 2 * engine.DAYS
    player_key = "players"
    summary_keys = ("name", "equity", "alive")
    acting_seats = staticmethod(engine.acting)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    @staticmethod
    def default_models(count):
        return dict.fromkeys(engine.SEATS, "local")

    def available(self, key):
        return isinstance(key, str) and (key == "local" or "|" in key and super().available(key))

    def validate_models(self, models):
        if not isinstance(models, dict) or tuple(models) != engine.SEATS:
            raise ValueError("AI华尔街需要七个席位")
        if not all(map(self.available, models.values())):
            raise ValueError("存在不可用的模型")

    def create(self, seed, models, max_turns=None):
        return super().create(seed, models, self.default_turns, names=model_names.roster(models))

    @staticmethod
    def new_state(seed, seats, max_turns, names=None):
        return engine.create(seed, seats, names=names)

    def frame(self, mid, turn):
        frame = super().frame(mid, turn)
        frame["state"] = engine.view(frame["state"])
        return frame


def create_manager():
    return WallStreetManager(database_path("wallstreet"), game="wallstreet")


def public_rules():
    return engine.rules()
