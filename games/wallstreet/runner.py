"""N-AI tables use the shared archive; human rooms stay private."""

from aiarena.matches.arcade import ArcadeManager
from aiarena.models import model_names
from aiarena.paths import database_path
from games.wallstreet import ai, engine

SEAT_COUNTS = (4, 5, 6, 7, 8)


class WallStreetManager(ArcadeManager):
    title = "AI华尔街"
    default_seed = 318
    default_turns = turn_limit = engine.DAYS * (engine.MAX_SEATS + 1)
    player_key = "players"
    summary_keys = ("name", "equity", "alive")
    acting_seats = staticmethod(engine.acting)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def initial_match(self):
        self.create(self.default_seed, self.default_models(6), max_turns=self.default_turns)

    @staticmethod
    def default_models(count):
        return dict.fromkeys(engine.SEATS[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (key == "local" or "|" in key and super().available(key))

    def validate_models(self, models):
        if not isinstance(models, dict) or tuple(models) not in [engine.SEATS[:n] for n in SEAT_COUNTS]:
            raise ValueError("AI华尔街支持 4 到 8 个席位")
        if not all(map(self.available, models.values())):
            raise ValueError("存在不可用的模型")

    def new_options(self, body):
        raw = body.get("stock_count", engine.STOCK_COUNT)
        try:
            count = int(raw)
        except (TypeError, ValueError):
            count = engine.STOCK_COUNT
        return {"stock_count": max(3, min(5, count))}

    def create(self, seed, models, max_turns=None, **options):
        return super().create(seed, models, self.default_turns, names=model_names.roster(models), **options)

    @staticmethod
    def new_state(seed, seats, max_turns, names=None, stock_count=engine.STOCK_COUNT):
        return engine.create(seed, seats, names=names, stock_count=stock_count)

    def frame(self, mid, turn):
        frame = super().frame(mid, turn)
        frame["state"] = engine.view(frame["state"], god=True)
        return frame


def create_manager():
    return WallStreetManager(database_path("wallstreet"), game="wallstreet")


def public_rules():
    return engine.rules()
