"""Four independent tournament workers. Each duel stays on one worker."""

import atexit
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from contextlib import ExitStack, contextmanager
from typing import NamedTuple

from games.tank import program


class Lane(NamedTuple):
    executor: ProcessPoolExecutor
    turn: object


# These exist only in the spawned worker. No database or manager crosses over.
_turn = None
_seats = {}


def _init(counter):
    global _turn
    _turn = counter
    atexit.register(finish)
    program.check_sandbox()


def begin(turn):
    if _turn is not None:
        _turn.value = turn
        if not _seats:
            _seats.update({s: program.DuelSeat() for s in "AB"})
    return _seats


def finish():
    for sandbox in _seats.values():
        sandbox.close()
    _seats.clear()


@contextmanager
def open_pool(count):
    ctx = multiprocessing.get_context("spawn")
    with ExitStack() as stack:
        lanes = []
        for _ in range(count):
            turn = ctx.RawValue("i", 0)
            executor = stack.enter_context(ProcessPoolExecutor(
                max_workers=1, mp_context=ctx, initializer=_init, initargs=(turn,)))
            # Start imports and the sandbox check while authors write their drafts.
            executor.submit(finish)
            lanes.append(Lane(executor, turn))
        yield lanes


def available(pool, count):
    # In-process supervisors can also supply one shared executor.
    if isinstance(pool, list):
        return pool.copy()
    return [Lane(pool, None) for _ in range(count)]
