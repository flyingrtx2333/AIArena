"""Decisions use exactly the information visible at the active seat."""

import time

import connections
from games.junqi import engine as g


def distance(a, b):
    x, y = g.POINTS[a]
    u, v = g.POINTS[b]
    return abs(x - u) + abs(y - v)


def menu_for(view):
    seat = view["active"]
    board = view["board"]
    friends = g.team(seat)
    targets = [
        i
        for i in g.HQ
        if board[i]
        and board[i][0] not in friends
        and board[i][1:] in ("?", "旗")
        and (board[i][1:] == "旗" or not view["players"][board[i][0]]["revealed"])
    ]
    # Captured headquarters can be empty or hold a piece of another army.
    targets = [i for i in targets if g.SEATS[i // 30] == board[i][0]]
    mine = board.index(seat + "旗")
    history = view["log"]
    # Track surviving pieces by their public trajectories. A defender that
    # repelled multiple probes is a better bomb target than an unknown piece.
    wins = {}
    for event in reversed(history):
        a, b = event["path"][0], event["path"][-1]
        count = wins.pop(a, 0)
        outcome = event["outcome"]
        if outcome == "失利":
            wins[b] = wins.get(b, 0) + 1
        elif outcome == "同归于尽":
            wins.pop(b, None)
        else:
            wins[b] = count + int(outcome == "攻克")
    moves = []
    for src, options in g.moves(view).items():
        kind = board[src][1:]
        for dst in options:
            target = board[dst]
            goal = min(
                targets,
                key=lambda i: distance(dst, i) + (0 if board[i][1:] == "旗" else 2),
            )
            dist = distance(dst, goal)
            score = (
                (distance(src, goal) - dist) * 2.4
                - 1.25 * dist
                + (4 if board[goal][1:] == "旗" else 0)
            )
            note = "逼近大本营"
            if dst in g.CAMPS:
                score += 2
                note = "进入行营"
            if target:
                possible_mine = (
                    dst < 120 and dst % 30 >= 20 and g.SEATS[dst // 30] == target[0]
                )
                score += 15
                note = "试探敌阵"
                if possible_mine:
                    score += (
                        18 if kind == "工兵" else -9 if kind in ("司令", "军长") else 0
                    )
                    note = "工兵排雷" if kind == "工兵" else "突破后防"
                if wins.get(dst):
                    if kind == "炸弹" or (kind == "工兵" and possible_mine):
                        note = "截击强子" if kind == "炸弹" else "工兵排雷"
                        score += 26
                    elif kind not in ("司令", "军长"):
                        score -= 18 + min(12, wins[dst] * 5)
                elif not possible_mine:
                    score += (
                        7
                        if kind in ("军长", "师长", "司令")
                        else -6
                        if kind == "炸弹"
                        else 0
                    )
                if distance(dst, mine) <= 3:
                    score += 45
                    note = "回防军旗"
                if dst in targets:
                    score += 250 if target[1:] == "旗" else 85
                    note = "争夺军旗"
            else:
                for e in history:
                    if e["seat"] == seat and dst == e["path"][0]:
                        score -= 21
                if distance(src, mine) <= 1 and any(
                    p and p[0] not in friends and distance(i, mine) < 4
                    for i, p in enumerate(board)
                ):
                    score -= 28
            moves.append((score, src, dst, note))
    moves.sort(reverse=True)
    return {chr(65 + i): (a, b, n) for i, (_, a, b, n) in enumerate(moves[:10])}


def best_move(state):
    return menu_for(g.view(state, state["active"]))["A"][:2]


def prompts(view, menu):
    seat = view["active"]
    board = view["board"]

    def label(i):
        p = board[i]
        return (
            (p or "空")
            + str(g.POINTS[i])
            + ("营" if i in g.CAMPS else "本部" if i in g.HQ else "")
        )

    lines = [
        f"你是{seat}，友方{g.team(seat)}，己旗{label(board.index(seat + '旗'))}，第{view['turn'] + 1}步。"
    ]
    lines.append(
        "对方本部 "
        + " ".join(
            label(i)
            for i in sorted(g.HQ)
            if g.SEATS[i // 30] not in g.team(seat) and board[i]
        )
    )
    lines.extend(
        f"{k} {label(a)}→{label(b)} {note}" for k, (a, b, note) in menu.items()
    )
    return [
        {
            "role": "system",
            "content": "四国暗棋。A南B西C北D东，右下为正坐标，?为暗子。夺双方敌旗并保己旗，工兵可排雷，炸弹同灭。合法候选按本地评价排序。只回一个选项字母。",
        },
        {"role": "user", "content": "\n".join(lines)},
    ]


def decide_turn(state, config, publish=None, on_done=None):
    start = time.monotonic()
    seat = state["active"]
    model = config["models"][seat]
    view = g.view(state, seat)
    menu = menu_for(view)
    action = "A"
    row = {"model": model, "response": "", "failed": "", "forced": len(menu) == 1}
    usage = {}
    if model != "local" and not row["forced"]:
        platform, name = model.split("|", 1)
        try:
            opts = connections.settings(platform, name)
            if opts["mode"] == "auto":
                opts = dict(opts, mode="off")
            budget = (
                min(opts["budget"], 256) if opts["mode"] == "off" else opts["budget"]
            )
            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                budget,
                opts,
                (lambda text: publish(seat, text)) if publish else None,
                messages=prompts(view, menu),
            )
            row["response"] = text
            key = text.strip().strip("`\"'").upper()
            if key not in menu:
                raise ValueError("无效选项")
            action = key
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            row["failed"] = f"{type(exc).__name__} · 本地接管"
        row.update(
            input_tokens=usage.get("prompt_tokens"),
            output_tokens=usage.get("completion_tokens"),
            reasoning_tokens=(usage.get("completion_tokens_details") or {}).get(
                "reasoning_tokens"
            ),
            cached_tokens=(usage.get("prompt_tokens_details") or {}).get(
                "cached_tokens", usage.get("prompt_cache_hit_tokens")
            ),
        )
    elif not row["forced"]:
        row["response"] = action
    src, dst, note = menu[action]
    note += f" · {g.POINTS[src]} → {g.POINTS[dst]}"
    row.update(
        action=[src, dst],
        thought=usage.get("_thought") or note,
        seconds=round(time.monotonic() - start, 3),
    )
    if on_done:
        on_done(seat, row)
    return {seat: row}
