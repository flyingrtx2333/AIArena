"""Private four-army tables. Only adjudication ever sees all four formations."""

import secrets

from games.junqi import ai, deployment, marks, memory, orders, social, table
from games.junqi import engine as g

title = "四国军棋"
sizes = (4,)
paced = {"move"}
retryable = deployment.RETRYABLE
positions = {s: side + "军" for s, side in g.NAMES.items()}


def begin(seats):
    state = g.create(secrets.randbits(128), seats, human=True)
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
        "limit": 21,  # optional "@B " prefix and up to 18 public characters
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
    move = [int(n) for n in choice.split("-")]
    if not text:
        return move
    target = None
    if text.startswith("@"):
        address, _, text = text.partition(" ")
        target = address[1:]
        if (
            target not in g.SEATS
            or target == seat
            or not state["players"][target]["alive"]
        ):
            raise ValueError("请选择还在对局中的其他玩家")
    line = social.public_quip(text, str, state["log"], guesses=("40", "39"), human=True)
    if not line:
        raise ValueError("请换一句简短的公开聊天，别带坐标或特殊符号")
    reaction = {"quip": line}
    if target:
        reaction["to"] = target
    return {"move": move, "reaction": reaction}


def bot(state, task, models, *, correction=False, allow_assist=True):
    seat, kind, _ = task
    # The ordinary spectator game fills missing seats with model characters.
    # The shared roster disambiguates multiple humans without account data.
    lineup = {s: models.get(s, "玩家") for s in g.SEATS}
    if kind == "deploy":
        if models[seat] == "local":
            return _pieces(state, seat), None
        row = deployment.submit(
            seat,
            models[seat],
            deployment.prompts(seat, lineup, "A", correction=correction),
            correction=correction,
            lineup=lineup,
        )
        return row["action"], row
    row = ai.decide_turn(state, {"models": lineup}, correction=correction, allow_assist=allow_assist)[seat]
    if row["failed"] and (not allow_assist or row.get("agent")):
        return None, row
    answer = {"move": row["action"], "order": memory.order(row)}
    if row.get("reaction"):
        answer["reaction"] = row["reaction"]
    if row["failed"]:
        # Only written if the room actually settles an assisted move. Do
        # not keep the old model plan or claim it chose the substitute.
        answer["order"] = {
            "model": row["model"],
            "audit": {"route": "代走 " + orders.binding(state["board"], row["action"])},
        }
    return answer, None if row["forced"] else row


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


def reactions(state, answers, models, current):
    """Use the committed ply when available. A sealed final move needs a preview."""
    if answers is None:
        settled = state
        line = state["log"][0].get("report", {})
        if line.get("quip"):
            # The actor's words enter this scene once, as its opening line.
            journal = state["_journal"]
            settled = dict(
                state,
                _journal=[*journal[:-1], journal[-1][:6]],
                _quips=state.get("_quips", [])[:-1],
            )
    else:
        seat = state["active"]
        answer = answers[seat]
        move = answer["move"] if isinstance(answer, dict) else answer
        settled, _ = g.step(state, {seat: move})
        line = answer.get("reaction", {}) if isinstance(answer, dict) else {}
    lineup = {s: models.get(s, "玩家") for s in g.SEATS}
    scene, calls = social.after_move(settled, lineup, current, line)
    return (lineup, scene), calls


def resolve(state, answers, *, performance=None):
    if state["phase"] == "deploy":
        for s in g.SEATS:
            answer = answers[s]
            if isinstance(answer, dict):
                memory.store(
                    state,
                    s,
                    answer.get("model", "local"),
                    answer.get("plan"),
                    answer.get("mind", ()),
                )
                answer = answer["pieces"]
            _place(state, s, answer)
        state.update(phase="play", active="A")
        return state
    seat = state["active"]
    answer = answers[seat]
    lineup, scene = performance or (None, None)
    if isinstance(answer, dict):
        nxt = g.step(state, {seat: answer["move"]})[0]
        report = memory.settle(
            nxt,
            seat,
            answer.get("order", answer.get("plan")),
            answer.get("reaction", {}),
            lineup,
            scene=scene,
        )
        if report:
            nxt["log"][0]["report"] = report
        return nxt
    nxt = g.step(state, answers)[0]
    memory.settle(nxt, seat, None, {}, lineup, scene=scene)
    return nxt


def view(state, seat):
    visible = marks.player_view(state, seat)
    # Only public battle events. No plans, provider output or private ranks.
    visible["log"] = [dict(event, text=event["outcome"]) for event in visible["log"]]
    # Keep the public conversation available after the 16-move log rolls over.
    # Never expose the underlying journal, orders or a provider's raw response.
    visible["chat"] = table.timeline(state)
    return visible
