"""Deprecated import path. Remove after historical duel checks migrate."""

from games.tank.bots.exchange import (
    MISS,
    Race,
    _arrivals,
    _can_fire,
    _contact,
    _paths,
    _point_blank,
    _shared_exit,
    compare,
    evaluate,
    hit_tick,
)
from games.tank.physics import MAX_CLOSING_SPEED

__all__ = [
    "MAX_CLOSING_SPEED",
    "MISS",
    "Race",
    "_arrivals",
    "_can_fire",
    "_contact",
    "_paths",
    "_point_blank",
    "_shared_exit",
    "compare",
    "evaluate",
    "hit_tick",
]
