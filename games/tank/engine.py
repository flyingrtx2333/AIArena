"""Stable engine entry points. Old grid frames are read directly from storage."""

from games.tank import ricochet

SEAT_IDS = ("A", "B", "C", "D")
# Historical action labels remain importable for consumers of saved records.
ACTIONS = ("move_n", "move_s", "move_e", "move_w", "fire_n", "fire_s", "fire_e", "fire_w", "hold")


def new_state(seed, seats=None, max_turns=80, *, team_mode=False):
    default = ricochet.LINEUPS[-1] if team_mode else SEAT_IDS
    return ricochet.create(seed, seats or default, max_turns, team_mode=team_mode)


def step_turn(state, actions):
    return ricochet.step(state, actions)
