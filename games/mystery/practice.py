"""Guest play and AI previews are local-only and kept out of ranked archives."""

import secrets
import threading
import time
from collections import OrderedDict

from games.mystery import ai, engine, scripts

_sessions = OrderedDict()
_lock = threading.Lock()


def _advance(state, me, move=None):
    frames = []
    while not state["result"]:
        actors = engine.acting(state)
        if me in actors and move is None:
            break
        actions = {s: move if s == me else ai.local(engine.view(state, s), s) for s in actors}
        move = None
        state, _ = engine.step(state, actions)
        frames.append(engine.view(state, me))
    return state, frames


def play(body):
    action, token = body.get("action"), body.get("token")
    if action in ("new", "watch"):
        state = engine.create(secrets.randbits(128), script=body.get("script", scripts.DEFAULT))
        if action == "watch":
            return dict(frames=[engine.view(state)] + _advance(state, None)[1])
        token = secrets.token_urlsafe(24)
    with _lock:
        now = time.monotonic()
        while _sessions and next(iter(_sessions.values()))[0] < now - 7200:
            _sessions.popitem(last=False)
        if action != "new":
            if not isinstance(token, str) or token not in _sessions:
                raise ValueError("试玩已过期，请重新开局")
            _, state = _sessions[token]
        frames = []
        if action == "move":
            if "A" not in engine.acting(state) or body.get("turn") != state["turn"]:
                raise ValueError("对局已更新，请刷新页面")
            move = engine.action(engine.view(state, "A"), "A", body.get("choice"), body.get("text", ""))
            state, frames = _advance(state, "A", move)
        elif action not in ("new", "resume"):
            raise ValueError("无效的试玩操作")
        _sessions[token] = now, state
        _sessions.move_to_end(token)
        if len(_sessions) > 128:
            _sessions.popitem(last=False)
        visible = engine.view(state, "A")
        return dict(token=token, frames=frames or [visible],
                    prompt=engine.human_prompt(visible, "A") if not state["result"] else None)
