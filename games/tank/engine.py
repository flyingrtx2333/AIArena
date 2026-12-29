"""Stable engine entry points. Old grid frames are read directly from storage."""

from games.tank import ricochet

SEAT_IDS = ("A", "B", "C", "D")
# Historical action labels remain importable for consumers of saved records.
ACTIONS = ("move_n", "move_s", "move_e", "move_w", "fire_n", "fire_s", "fire_e", "fire_w", "hold")


def new_state(seed, seats=None, max_turns=80):
    return ricochet.create(seed, seats or SEAT_IDS, max_turns)


def step_turn(state, actions):
    return ricochet.step(state, actions)
