"""Bounded, private games. Clients never receive the shuffle seed or other ranks."""

import secrets
import threading
import time
from collections import OrderedDict

from games.junqi import deployment, engine, general, general_layout, marks, room

_sessions = OrderedDict()
_lock = threading.Lock()
_LIMIT = 128
_TTL = 2 * 60 * 60


def play(body, *, meter=None):
    action = body.get("action")
    token = body.get("token")
    with _lock:
        now = time.monotonic()
        while _sessions and next(iter(_sessions.values()))[0] < now - _TTL:
            _sessions.popitem(last=False)
        if action == "new":
            # A different seat always starts a fresh deal. A session can never
            # be used to inspect another army in the same game.
            me = body.get("seat", "A")
            if not isinstance(me, str) or me not in engine.NAMES:
                raise ValueError("请选择有效座位")
            formations = {}
            if general.enabled():
                bots = {s: "local" for s in engine.SEATS if s != me}
                for seat in bots:
                    row = deployment.submit(seat, bots, me)
                    if meter:
                        meter("junqi", row["decision_model"], row)
                    if row["failed"]:
                        raise ValueError(row["failed"])
                    formations[seat] = row["action"]["pieces"]
            st = engine.create(secrets.randbits(128), human=True, formations=formations)
            if formations:
                st.update(general.current().tags())
                st["layoutEngines"] = dict.fromkeys(formations, general_layout.LABEL)
            st["active"] = me
            setup = True
            token = secrets.token_urlsafe(24)
        elif not isinstance(token, str) or token not in _sessions:
            raise ValueError("棋局已过期，请重新开局")
        else:
            _, st, setup, me = _sessions[token]
        frames = []
        if action == "start" and setup:
            room.place(st, me, body.get("pieces"))
            st["phase"] = "play"
            setup = False
        elif action == "mark" and not setup:
            marks.edit(st, me, body)
        elif action == "surrender" and not setup:
            if st["turn"] != body.get("turn"):
                raise ValueError("棋局已更新，请刷新页面")
            st = engine.surrender(st, me, solo=True)
        elif action in ("move", "continue") and not setup:
            if (
                st["result"]
                or st["turn"] != body.get("turn")
                or (action == "move") != (st["active"] == me)
            ):
                raise ValueError("棋局已更新，请刷新页面")
            bots = {s: "local" for s in engine.SEATS if s != me}
            for _ in range(4):
                seat = st["active"]
                if seat == me:
                    st, _ = engine.step(st, {seat: body.get("move")})
                else:
                    answer, row = room.bot(st, (seat, "move", {}), bots)
                    if row and row.get("decision_model") and meter:
                        meter("junqi", row["decision_model"], row)
                    if answer is None:
                        raise ValueError(f"{general.bound(st).label} 暂不可用，请稍后重试")
                    st = room.resolve(st, {seat: answer})
                    if row and row.get("decision_model"):
                        st["decisionEngine"] = general.bound(st).label
                frames.append(room.view(st, me))
                if st["result"] or st["active"] == me:
                    break
        elif action not in ("resume", "new"):
            raise ValueError("当前状态不支持该操作")
        _sessions[token] = (now, st, setup, me)
        _sessions.move_to_end(token)
        if len(_sessions) > _LIMIT:
            _sessions.popitem(last=False)
        return {
            "token": token,
            "me": me,
            "setup": setup,
            "frames": frames or [engine.view(st, me) if setup else room.view(st, me)],
            "legal": engine.moves(st) if not setup and st["active"] == me else {},
        }
