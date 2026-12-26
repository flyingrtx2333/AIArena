"""Bounded, private games. Clients never receive the shuffle seed or other ranks."""

import secrets
import threading
import time
from collections import OrderedDict

from games.junqi import ai, engine

_sessions = OrderedDict()
_lock = threading.Lock()
_LIMIT = 128
_TTL = 2 * 60 * 60


def play(body):
    action = body.get("action")
    token = body.get("token")
    with _lock:
        now = time.monotonic()
        while _sessions and next(iter(_sessions.values()))[0] < now - _TTL:
            _sessions.popitem(last=False)
        if action == "new":
            st = engine.create(secrets.randbits(128), human=True)
            setup = True
            token = secrets.token_urlsafe(24)
        elif not isinstance(token, str) or token not in _sessions:
            raise ValueError("棋局已过期，请重新开局")
        else:
            _, st, setup = _sessions[token]
        frames = []
        if action == "start" and setup:
            pieces = body.get("pieces")
            engine.validate(pieces)
            for i, kind in zip(engine.SLOTS, pieces):
                st["board"][i] = "A" + kind
            setup = False
        elif action in ("move", "continue") and not setup:
            if (
                st["result"]
                or st["turn"] != body.get("turn")
                or (action == "move") != (st["active"] == "A")
            ):
                raise ValueError("棋局已更新，请刷新页面")
            for _ in range(4):
                seat = st["active"]
                move = body.get("move") if seat == "A" else ai.best_move(st)
                st, _ = engine.step(st, {seat: move})
                frames.append(engine.view(st, "A"))
                if st["result"] or st["active"] == "A":
                    break
        elif action not in ("resume", "new"):
            raise ValueError("当前状态不支持该操作")
        _sessions[token] = (now, st, setup)
        _sessions.move_to_end(token)
        if len(_sessions) > _LIMIT:
            _sessions.popitem(last=False)
        return {
            "token": token,
            "setup": setup,
            "frames": frames or [engine.view(st, "A")],
            "legal": engine.moves(st) if not setup and st["active"] == "A" else {},
        }
