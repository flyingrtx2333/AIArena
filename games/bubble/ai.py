"""Reachability-based local policy and simultaneous model decisions."""

import random
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games.bubble import engine as game


def distance(a, b):
    return abs(a % game.W - b % game.W) + abs(a // game.W - b // game.W)


def forecast(state, extra=None):
    # Resolve chains on each projected tick, including newly opened paths.
    grid = state["grid"].copy()
    bombs = [b.copy() for b in state["bombs"]]
    if extra:
        bombs.append(extra)
    timeline = []
    for t in range(1, game.FUSE + 2):
        water = game.depth(state["turn"] + t, state["max_turns"])
        blocked = {b["pos"] for b in bombs}
        fire = set()
        for b in bombs:
            b["fuse"] -= 1
        while True:
            blast = next((b for b in bombs if not b["fuse"] or b["pos"] in fire), None)
            if not blast:
                break
            bombs.remove(blast)
            fire.update(game.footprint(grid, blast["pos"], blast["reach"]))
        timeline.append((grid.copy(), blocked, fire, water))
        for i in fire:
            grid[i] = "."
        bombs = [b for b in bombs if game.edge(b["pos"]) >= water]
    return timeline


def survival(timeline, start):
    reachable = {start}
    for t, (grid, bombs, fire, tide) in enumerate(timeline):
        if t:
            reachable |= {
                j
                for i in reachable
                for m in "URDL"
                if (j := game.neighbor(i, m)) >= 0 and grid[j] == "." and j not in bombs
            }
        reachable = {i for i in reachable if i not in fire and game.edge(i) >= tide}
        if not reachable:
            return t
    return len(timeline)


def candidates(state, seat):
    me = state["players"][seat]
    origin = me["pos"]
    others = [p["pos"] for s, p in state["players"].items() if s != seat and p["alive"]]
    before = forecast(state)
    after = forecast(
        state, {"pos": origin, "reach": me["reach"], "fuse": game.FUSE + 1}
    )
    area = set(game.footprint(state["grid"], origin, me["reach"]))
    crates = sum(state["grid"][i] == "+" for i in area)
    foes = sum(i in area for i in others)
    near = min((distance(origin, j) for j in others), default=99)
    rng = random.Random(f"{state['seed']}:{state['turn']}:{seat}")
    options = {}
    for move in game.possible(state, seat):
        pos = game.neighbor(origin, move[0])
        drop = move.endswith("!")
        timeline = after if drop else before
        safe = survival(timeline, pos)
        score = 100 * safe + rng.random() * 2.5
        if pos in others:
            score -= 4
        if str(pos) in state["items"]:
            score += 10
        if drop:
            score += crates * 5 + foes * 9 + (5 if near <= 3 else 0) - 3
        if move[0] == "S":
            score -= 2
        if any(pos in fire for _, _, fire, _ in timeline):
            score -= 3
        score -= min((distance(pos, j) for j in others), default=0)
        score -= min((distance(pos, int(j)) for j in state["items"]), default=0) * 0.35
        score += game.edge(pos) * (
            1.6 if state["turn"] > state["max_turns"] * 0.4 else 0.18
        )
        options[move] = (safe, score)
    return options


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
        "你在泡岛突围中争取独自生存。每回合同步移动一格 U上 R右 D下 L左 S停，"
        "末尾!表示移动前在原地放泡，4回合后十字引爆，遇箱+停止，石#挡水，触泡连爆。"
        "同格争抢会停步。数字为引爆倒计时。r增射程 c增容量 s一次护盾，~海水必死。"
        "击倒对手20分，破箱1分，拾取2分，限时按存活者积分。"
        "只回复合法指令，可在指令后空一格附简短战术，如 R! 封路。"
    )
    me = state["players"][seat]
    viable = [m for m, (safe, _) in options.items() if safe == game.FUSE + 1]
    bombs = [
        (b["pos"] % game.W, b["pos"] // game.W, b["fuse"], b["reach"])
        for b in state["bombs"]
    ]
    tides = [game.depth(state["turn"] + t, state["max_turns"]) for t in range(1, 6)]
    user = (
        f"你是{seat}，第{state['turn'] + 1}/{state['max_turns']}回合。"
        f"射程{me['reach']} 容量{me['capacity']} 护盾{int(me['shield'])}\n{map_text}\n"
        f"泡(x,y,倒计时,射程,坐标从0起){bombs}，未来5回合淹没圈数{tides}。"
        f"合法指令 {list(options)}，不计对手时有逃生路径 {viable}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def decide(state, seat, model, publish=None):
    start = time.monotonic()
    options = candidates(state, seat)
    best = max(options, key=lambda key: options[key][1])
    row = {
        "model": model,
        "action": best,
        "thought": "布泡后撤" if "!" in best else "寻找安全通道",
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
            action, *plan = text.strip().split(maxsplit=1)
            if action.upper() not in options:
                raise ValueError("非法指令")
            row.update(
                action=action.upper(),
                thought=usage.get("_thought") or " ".join(plan)[:120],
            )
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
