"""Only explicitly local seats may enter the heuristic controllers."""


def prepare_turn(state, *, arena=None):
    from games.tank.bots import solver

    return solver.turn_options(state, arena=arena)


def choose_local_action(state, seat, local_options=None):
    action = (local_options or prepare_turn(state)[seat]).choose()
    return action, action["plan"]
