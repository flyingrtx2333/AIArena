"""Ephemeral single-player games. Never publish the shuffle or call a provider."""

import secrets
import threading
import time
from collections import OrderedDict

from games.sanguo import ai, engine

_sessions = OrderedDict()
_lock = threading.Lock()


def play(body):
    token = body.get("token")
    action = body.get("action")
    with _lock:
        now = time.monotonic()
        while _sessions and next(iter(_sessions.values()))[0] < now - 7200:
            _sessions.popitem(last=False)
        if action == "new":
            hero = body.get("hero")
            if hero is not None and (not isinstance(hero, str) or hero not in engine.SKILLS):
                raise ValueError("无效武将")
            role = body.get("role")
            if role is not None and (not isinstance(role, str) or role not in engine.GOALS):
                raise ValueError("无效身份")
            state = engine.create(secrets.randbits(128), hero=hero, role=role, practice=True)
            token = secrets.token_urlsafe(24)
        elif not isinstance(token, str) or token not in _sessions:
            raise ValueError("试玩已过期，请重新开局")
        else:
            _, state = _sessions[token]
        frames = []
        if action == "move":
            if state["active"] != "A" or body.get("turn") != state["turn"]:
                raise ValueError("牌局已更新，请刷新页面")
            key = body.get("choice")
            while True:
                state, _ = engine.step(state, {state["active"]: key})
                if len(frames) < 7 or state["result"] or state["active"] == "A":
                    frames.append(engine.view(state, "A"))
                if state["result"] or state["active"] == "A":
                    break
                actor = engine.view(state, state["active"])
                key = ai.best_move(actor, engine.choices(actor))
        elif action not in ("new", "resume"):
            raise ValueError("无效的试玩操作")
        _sessions[token] = (now, state)
        _sessions.move_to_end(token)
        if len(_sessions) > 128:
            _sessions.popitem(last=False)
        visible = engine.view(state, "A")
        return dict(token=token, frames=frames or [visible], moves=engine.choices(visible))
