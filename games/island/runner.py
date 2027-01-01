"""Eight teams rotate through the landing sites on the same island."""

from aiarena.matches.strategy_series import StrategySeries
from games.island import engine


class Island(StrategySeries):
    game = "island"
    title = "AI荒岛求生"
    engine = engine
    default_seed = 12
    lineups = [list("ABCDEFGH")]
    scoring = "每轮依名次得 8 至 1 分，同名次同分。每轮轮换一个登陆点，每 8 轮换岛。总积分相同则并列。"

    @staticmethod
    def schedule(seats, rounds):
        return [dict(seats=seats[i % 8:] + seats[:i % 8], map=i // 8) for i in range(rounds)]

    @classmethod
    def holdouts(cls, state):
        # Distinct seeds can have identical pairs of groves and orchards.
        first, _ = super().holdouts(state)
        excluded = {engine.terrain(state["seed"] + i) for i in range((state["rounds"] + 7) // 8)}
        seeds = []
        while len(seeds) < 2:
            terrain = engine.terrain(first)
            if terrain not in excluded:
                excluded.add(terrain)
                seeds.append(first)
            first += 1
        return seeds

    @staticmethod
    def points(board):
        scores, previous = {}, None
        for i, seat in enumerate(board["ranking"]):
            p = board["players"][seat]
            key = p["alive"], p["out"], p["score"]
            if key != previous:
                points = 8 - i
            scores[seat], previous = points, key
        return scores


public_rules = Island.rules
create_manager = Island
