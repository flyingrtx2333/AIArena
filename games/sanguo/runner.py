"""Public AI-only matches and replay archive."""


from aiarena.matches.arcade import ArcadeManager
from aiarena.paths import database_path
from games.sanguo import ai, engine


class SanguoManager(ArcadeManager):
    title = "三国烽火"
    default_seed = 208
    default_turns = turn_limit = 7 * len(engine.SEATS) * engine.ROUNDS
    player_key = "players"
    summary_keys = ("name", "role", "hp", "max_hp", "alive", "ko_turn", "damage")
    new_state = staticmethod(engine.create)
    simulate = staticmethod(engine.step)
    decide_turn = staticmethod(ai.decide_turn)

    def __init__(self):
        super().__init__(database_path("sanguo", "sanguo-identity.db"))

    @staticmethod
    def default_models(count):
        return dict.fromkeys(engine.SEATS, "local")

    def available(self, key):
        return isinstance(key, str) and (key == "local" or "|" in key and super().available(key))

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("三国烽火需要五位武将")
        if not all(self.available(key) for key in models.values()):
            raise ValueError("存在不可用的模型")

    def create(self, seed, models, max_turns=None):
        return super().create(seed, models, self.default_turns)

    def acting_seats(self, state):
        return [state["active"]]

    def frame(self, mid, turn):
        frame = super().frame(mid, turn)
        frame["state"] = engine.view(frame["state"], None, replay=True)
        return frame


def create_manager():
    return SanguoManager()


def public_rules():
    return dict(skills=engine.SKILLS, cards=engine.CARDS, goals=engine.GOALS, rounds=engine.ROUNDS)
