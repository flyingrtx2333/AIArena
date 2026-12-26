"""Private four-army tables. Only adjudication ever sees all four formations."""

import secrets

from games.junqi import ai, deployment
from games.junqi import engine as g

title = "四国军棋"
sizes = (4,)
paced = {"move"}
retryable = deployment.RETRYABLE
positions = {s: side + "军" for s, side in g.NAMES.items()}


def begin(seats):
    state = g.create(secrets.randbits(128), seats, max_turns=200, human=True)
    state.update(phase="deploy", active="")
    return state


def pending(state, answers):
    if state["phase"] == "deploy":
        return {s: (s, "deploy", {}) for s in g.SEATS if s not in answers}
    seat = state["active"]
    return {seat: (seat, "move", {})} if seat and seat not in answers else {}


def _slots(seat):
    start = g.SEATS.index(seat) * 30
    return [start + i for i in g.SLOTS]


def _pieces(state, seat):
    return [state["board"][i][1:] for i in _slots(seat)]


def _place(state, seat, pieces):
    g.validate(pieces)
    for i, piece in zip(_slots(seat), pieces):
        state["board"][i] = seat + piece


def prompt(state, task):
    _seat, kind, _ = task
    if kind == "deploy":
        return {
            "title": "秘密布阵",
            "choices": {"deploy": "确认布阵"},
            "limit": 25,
            "formations": {
                name: deployment.parse(code) for name, code in deployment.FORMATIONS
            },
        }
    legal = g.moves(state)
    return {
        "title": "轮到你行军",
        "legal": legal,
        "choices": {
            f"{src}-{dst}": "进攻" if state["board"][dst] else "行军"
            for src, paths in legal.items()
            for dst in paths
        },
    }


def human(state, task, choice, text):
    seat, kind, _ = task
    if kind == "deploy":
        # Keep the submitted army visible to its owner on reconnect. Other
        # players see the same sealed tiles until all four submissions arrive.
        pieces = deployment.parse(text) if text else _pieces(state, seat)
        _place(state, seat, pieces)
        return pieces
    return [int(n) for n in choice.split("-")]


def bot(state, task, models, *, correction=False):
    seat, kind, _ = task
    # The ordinary spectator game fills missing seats with model characters.
    # Give the AI directional aliases for humans, never their account names.
    lineup = {s: models.get(s, positions[s] + "玩家") for s in g.SEATS}
    if kind == "deploy":
        if models[seat] == "local":
            return _pieces(state, seat), None
        row = deployment.submit(
            seat,
            models[seat],
            deployment.prompts(seat, lineup, "A", correction=correction),
            correction=correction,
        )
        return row["action"], row
    row = ai.decide_turn(state, {"models": lineup}, correction=correction)[seat]
    return {"move": row["action"], "plan": row.get("plan", "")}, None if row[
        "forced"
    ] else row


def pause_reason(state, seat, failure):
    """Two assisted moves are allowed per seat before holding its third turn."""
    reason = {
        "auth": "模型鉴权失败，请检查密钥或访问权限",
        "credit": "模型额度不足，请检查余额",
        "config": "模型配置无效，请检查模型和接口设置",
        "disabled": "模型已停用，请重新启用",
    }.get(failure)
    if reason:
        return positions[seat] + reason
    if state["phase"] == "deploy":
        return (
            positions[seat]
            + deployment.FAILURES.get(failure, "布阵失败")
            + "，请重试布阵"
        )
    # The public log retains 16 moves, enough for the last two turns of any
    # surviving army. A successful turn or a new game clears the streak.
    previous = [e for e in state["log"] if e["seat"] == seat][:2]
    if len(previous) == 2 and all(e.get("assisted") for e in previous):
        detail = {
            "invalid": "走法无效",
            "empty": "模型回复为空",
            "rate": "请求被限流",
            "filtered": "回复被拦截",
            "service": "模型服务暂不可用",
        }[failure]
        return f"{positions[seat]}连续三轮决策失败，本轮{detail}"
    return ""


def resolve(state, answers):
    if state["phase"] == "deploy":
        for s in g.SEATS:
            answer = answers[s]
            if isinstance(answer, dict):
                g.remember(state, s, answer.get("plan"))
                answer = answer["pieces"]
            _place(state, s, answer)
        state.update(phase="play", active="A")
        return state
    seat = state["active"]
    answer = answers[seat]
    if isinstance(answer, dict):
        nxt = g.step(state, {seat: answer["move"]})[0]
        g.remember(nxt, seat, answer.get("plan"))
        return nxt
    return g.step(state, answers)[0]


def view(state, seat):
    visible = g.view(state, seat)
    # Only public battle events. No plans, provider output or private ranks.
    visible["log"] = [dict(event, text=event["outcome"]) for event in visible["log"]]
    return visible
