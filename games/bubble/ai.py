"""Simultaneous tactical choices for both local and provider-backed players."""

import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games.bubble import engine as game
from games.bubble.tactics import analyze, shortlist


def candidates(state, seat):
    """Diagnostics for all movement-legal commands, including unsafe ones."""
    return {m: (p.steps, p.score) for m, p in analyze(state, seat).items()}


def choices(state, seat):
    return shortlist(analyze(state, seat))


def prompts(state, seat, options):
    board = state["grid"].copy()
    for i, name in state["items"].items():
        board[int(i)] = {"reach": "r", "capacity": "c", "shield": "s"}[name]
    for b in state["bombs"]:
        board[b["pos"]] = str(b["fuse"])
    for s, p in state["players"].items():
        if p["alive"]:
            board[p["pos"]] = s
    map_text = "\n".join(
        "".join(board[i : i + game.W]) for i in range(0, game.SIZE, game.W)
    )
    system = (
        "泡岛四向混战，每人独立争胜。破箱开通内圈，抢道具，预判对手退路，布泡封路后尽快转弯。"
        "不要反复折返。潮水会从外围向内淹没整圈，护盾挡不住。最后存活获胜，限时看存活者积分。"
        "击倒20分，捡道具2分，破箱1分。"
        "每回合同步走一格，U上 R右 D下 L左 S停。!表示先在原地放泡再走，4回合后十字爆破。"
        "同格争抢会停步。#挡水，+木箱挡一次，~海水，数字为泡倒计时，触泡会连爆。"
        "r射程 c容量 s一次护盾。只从本回合备选中选一项，原样输出指令，不附解释。"
    )
    me = state["players"][seat]

    def xy(i):
        return f"{i % game.W},{i // game.W}"

    players = " ".join(
        f"{s}({xy(p['pos'])}){p['score']}分 射{p['reach']}盾{int(p['shield'])}"
        for s, p in state["players"].items()
        if p["alive"]
    )
    bombs = " ".join(
        f"{b['owner']}({xy(b['pos'])})余{b['fuse']}射{b['reach']}"
        for b in state["bombs"]
    )
    turn, limit = state["turn"], state["max_turns"]
    depth = game.depth(turn, limit)
    tide = (
        f"{(limit * (depth + 4) + 7) // 8 - turn}步后淹第{depth + 1}圈"
        if depth < 4
        else "决胜圈"
    )
    history = "→".join(xy(i) for i in [*me.get("trail", [])[-4:], me["pos"]])
    menu = []
    for action, plan in options.items():
        note = plan.goal
        if plan.steps < min(game.FUSE + 1, limit - turn):
            note += "，突围有险"
        elif plan.route and ("!" in action or note == "撤离爆区"):
            note += f"，后续可走{plan.route}"
        menu.append(f"{action} {note}")
    user = (
        f"你是{seat}，第{turn + 1}/{limit}回合。{tide}。坐标从左上0,0起。\n"
        f"{map_text}\n{players}\n你的轨迹 {history}，容量{me['capacity']}。场上泡 {bombs or '无'}\n"
        f"可选战术（后续走法未考虑对手新动作）{'；'.join(menu)}。\n"
        f"只回一个本步指令：{' / '.join(options)}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse(text, options):
    parts = text.strip().strip("`\"'").replace("！", "!").split(maxsplit=1)
    action = parts[0].upper() if parts else ""
    if action not in options:
        raise ValueError("指令不在本回合候选中")
    return action, parts[1][:120] if len(parts) > 1 else options[action].goal


def decide(state, seat, model, publish=None):
    start = time.monotonic()
    options = choices(state, seat)
    best = next(iter(options))
    row = {
        "model": model,
        "action": best,
        "thought": options[best].goal,
        "response": best,
        "failed": "",
    }
    if model != "local":
        platform, name = model.split("|", 1)
        usage = {}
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
                messages=prompts(state, seat, options),
            )
            row["response"] = text
            action, note = parse(text, options)
            row.update(action=action, thought=usage.get("_thought") or note)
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
    row["seconds"] = round(time.monotonic() - start, 3)
    return row


def decide_turn(state, config, publish=None, on_done=None):
    players = [s for s, p in state["players"].items() if p["alive"]]
    results = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(decide, state, s, config["models"][s], publish): s
            for s in players
        }
        for task in as_completed(futures):
            s = futures[task]
            results[s] = task.result()
            if on_done:
                on_done(s, results[s])
    return results
