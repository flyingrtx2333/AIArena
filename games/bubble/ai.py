"""Simultaneous tactical choices for both local and provider-backed players."""

import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from itertools import pairwise

import connections
from games.router_pricing import metering
from games.bubble import engine as game
from games.bubble.tactics import analyze, shortlist


def candidates(state, seat):
    """Diagnostics for all movement-legal commands, including unsafe ones."""
    return {m: (p.steps, p.score) for m, p in analyze(state, seat).items()}


def choices(state, seat):
    return shortlist(analyze(state, seat))


def prompts(state, seat, options):
    turn, limit = state["turn"], state["max_turns"]
    depth = game.depth(turn, limit)
    board = state["grid"].copy()
    for i, name in state["items"].items():
        board[int(i)] = {"reach": "r", "capacity": "c", "shield": "s"}[name]
    for b in state["bombs"]:
        board[b["pos"]] = str(b["fuse"])
    for s, p in state["players"].items():
        if p["alive"]:
            board[p["pos"]] = s
    # Flooded rings never reopen. Use coordinates relative to the remaining map.
    lines = [
        "".join(board[y * game.W + depth : (y + 1) * game.W - depth])
        for y in range(depth, game.H - depth)
    ]
    system = (
        "混战求生，超时比存活者积分。击倒20拾物2破箱1。破箱向内，堵敌后转弯，勿折返。"
        "同步走一格，抢格停步。U上R右D下L左S停，!先原地放泡，4步后十字连爆。"
        "#墙+箱挡爆。只照抄一个候选指令，勿增删!。"
    )
    me = state["players"][seat]
    players = " ".join(
        f"{s}{p['score']}/{p['reach']}{'盾' if p['shield'] else ''}"
        for s, p in state["players"].items()
        if p["alive"]
    )
    header = f"你{seat} {turn + 1}/{limit} 容量{me['capacity']} 分/射程 {players}"
    trail = [*me.get("trail", [])[-4:], me["pos"]]
    if len(trail) > 1:
        moves = {v: k for k, v in game.DIRECTIONS.items()}
        header += " 近步" + "".join(moves[b - a] for a, b in pairwise(trail))
    if depth < 4:
        until = (limit * (depth + 4) + 7) // 8 - turn
        header += f" {until}步后外圈淹没，盾无效"
    if state["items"]:
        header += " r射程c容量s单次盾"
    lines.insert(0, header)
    if state["bombs"]:
        # A player glyph may cover a bubble, so list every live fuse separately.
        bombs = " ".join(
            f"{b['owner']}({b['pos'] % game.W - depth},{b['pos'] // game.W - depth})"
            f"{b['fuse']}/{b['reach']}"
            for b in state["bombs"]
        )
        lines.append(f"数字为泡(左上0,0)余步/射程 {bombs}")
    menu = []
    for action, plan in options.items():
        note = plan.goal
        if plan.steps < min(game.FUSE + 1, limit - turn):
            note += " 有险"
        elif plan.route and ("!" in action or note == "撤离爆区"):
            note += f" 后续可走{plan.route}"
        menu.append(f"{action} {note}")
    lines.append("候选 " + "；".join(menu))
    user = "\n".join(lines)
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
    if model != "local" and len(options) == 1:
        # A provider cannot change the result. Don't fabricate a response or usage.
        row.update(forced=True, response="", thought="唯一候选 · " + options[best].goal)
    elif model != "local":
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
            **metering(usage),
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
