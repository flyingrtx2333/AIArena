"""Deprecated exports for historical replays. Remove after callers migrate."""

from games.tank.bots.solver import (
    Move,
    Options,
    Shot,
    _angles,
    _command,
    _danger,
    _moves,
    _plan,
    _route_distance,
    _routes,
    _shot_score,
    _shots,
    options,
    simulate_shells,
    turn_options,
)
from games.tank.engine import order_radio as _radio
from games.tank.physics import bearing as _bearing
from games.tank.physics import heading as _heading
from games.tank.prompts import (
    JSON_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    _screened,
    _wall_map,
    build_prompts,
    direct_action,
)
from games.tank.turn_tool import load_object

__all__ = [
    "JSON_SYSTEM_PROMPT",
    "SYSTEM_PROMPT",
    "Move",
    "Options",
    "Shot",
    "_angles",
    "_bearing",
    "_command",
    "_danger",
    "_heading",
    "_moves",
    "_plan",
    "_radio",
    "_route_distance",
    "_routes",
    "_screened",
    "_shot_score",
    "_shots",
    "_wall_map",
    "build_prompts",
    "direct_action",
    "load_object",
    "options",
    "simulate_shells",
    "turn_options",
]
