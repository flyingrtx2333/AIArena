"""Server-authoritative practice. The browser never receives another trader's book."""

import secrets
import threading
import time
from collections import OrderedDict

from aiarena.models import model_names
from games.wallstreet import ai, engine

_sessions = OrderedDict()
_lock = threading.Lock()
_cast = model_names.portrait_models(engine.SEATS[1:], {})


def _advance(state, order):
    if "A" not in engine.acting(state):
        raise ValueError("已经结束，请重新开局")
    human = engine.action(engine.view(state, "A"), "A", order)
    while True:
        moves = {s: human if s == "A" else ai.local(engine.view(state, s), s) for s in engine.acting(state)}
        state, _ = engine.step(state, moves)
        if state["result"] or "A" in engine.acting(state):
            return state


def play(body):
    action, token = body.get("action"), body.get("token")
    with _lock:
        now = time.monotonic()
        while _sessions and next(iter(_sessions.values()))[0] < now - 7200:
            _sessions.popitem(last=False)
        if action == "new":
            token = secrets.token_urlsafe(24)
            state = engine.create(secrets.randbits(128), names={"A": "我", **model_names.roster(_cast)})
        elif action in ("resume", "move"):
            if not isinstance(token, str) or token not in _sessions:
                raise ValueError("试玩已过期，请重新开局")
            _, state = _sessions[token]
            if action == "move":
                if type(body.get("turn")) is not int or body["turn"] != state["turn"]:
                    raise ValueError("进度已更新，请刷新页面")
                state = _advance(state, body.get("order"))
        else:
            raise ValueError("无效的试玩操作")
        _sessions[token] = now, state
        _sessions.move_to_end(token)
        if len(_sessions) > 128:
            _sessions.popitem(last=False)
        return dict(token=token, state=engine.view(state, "A"), cast=_cast.copy())
