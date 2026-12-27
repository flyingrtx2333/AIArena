"""A short move menu per active investor. No model call for forced moves."""

import time

import connections
from games.router_pricing import metering
from games.tycoon import engine


def best_move(state, menu):
    seat = state["active"]
    p = state["players"][seat]
    left = state["rounds"] - state["round"]
    opponents = sum(q["alive"] for q in state["players"].values()) - 1
    upcoming = engine.remaining(state)

    # Estimate immediate exposure along both legal routes, not by linear index.
    reach = [
        {pos for trail in engine.routes(state, q["pos"], 6) for pos in trail[1:]}
        for s, q in state["players"].items()
        if s != seat and q["alive"] and (s in upcoming or left)
    ]
    size = len(state["board"])

    def utility(key):
        opt = menu[key]
        site = state["board"][opt["pos"]]
        cash = p["cash"] + opt["reward"] - opt["fee"]
        bonus = {
            10: 120,
            22: 80,
            11: 200,
            12: 15,
            13: 80 + 40 * p["plots"],
            14: 70 * min(2, 3 - p["tickets"] + opt["boost"]),
            15: 170 * (not p["shield"]),
        }
        score = cash + bonus.get(site["icon"], 0)
        score -= opt["boost"] * min(left * 25, 75) + opt["shield"] * min(left * 30, 130)
        if not opt["cost"]:
            return score
        # Rental opportunity depends on remaining opponents' visits and nearby pawns.
        visits = (left * opponents + len(upcoming)) / size
        visits += sum(1 / 7 for area in reach if opt["pos"] in area)
        extra = opt["rent"]
        if opt["action"] == "升级":
            extra -= site["rent"]
        elif opt["pair"]:
            extra += next(
                t["rent"]
                for t in state["board"]
                if t["icon"] == site["icon"] and t is not site
            )
        if opt["action"] == "收购":
            score -= (opt["cost"] - site["price"]) * (1 + 1 / opponents)
            extra += site["rent"]
        reserve = min(300, left * 80)
        return (
            score
            + min(2, visits) * extra
            - max(0, reserve - (cash - opt["cost"])) * 0.55
        )

    return max(menu, key=utility)


def prompts(state, menu):
    seat = state["active"]
    me = state["players"][seat]
    system = (
        "海湾大富翁，期末比现金加房产原值。连街双租，收购另付原主溢价，"
        "余额不足六折卖地。顺风多走1格，过港补1券。只回选项字母。"
    )
    if state.get("bridges"):
        system += "外圈0-27、内圈28-43各自循环，桥4→30、18→38、34→11、42→25。"
    market = " ".join(
        f"{s}位{p['pos']}资产{p['score']}"
        for s, p in state["players"].items()
        if p["alive"]
    )
    lines = [
        f"第{state['round']}/{state['rounds']}轮 你{seat} 现金{me['cash']} 券{me['tickets']} {market}"
    ]
    for key, opt in menu.items():
        site = state["board"][opt["pos"]]
        desc = f"{key} {'用券' if opt['boost'] else ''}到{opt['pos']}"
        if opt["cross"]:
            desc += "过桥"
        if opt["reward"]:
            desc += f"过港+{opt['reward']}"
        if opt["shield"]:
            desc += "消耗免租"
        if opt["fee"]:
            desc += f"付{site['owner']}租{opt['fee']}"
        if opt["cost"]:
            desc += f"{opt['action']}{opt['cost']} 租金{opt['rent']}"
            if opt["pair"]:
                desc += "连街"
        else:
            desc += site["detail"] or opt["action"]
        lines.append(desc)
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": "\n".join(lines)},
    ]


def decide_turn(state, config, publish=None, on_done=None):
    start = time.monotonic()
    seat = state["active"]
    model = config["models"][seat]
    menu = engine.choices(state)
    action = best_move(state, menu)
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
                messages=prompts(state, menu),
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
    elif not row["forced"]:
        row["response"] = action
    opt = menu[action]
    note = (
        ("过桥 · " if opt["cross"] else "")
        + ("顺风 · " if opt["boost"] else "")
        + opt["action"]
        + " · "
        + state["board"][opt["pos"]]["name"]
    )
    row.update(
        action=action,
        thought=usage.get("_thought") or note,
        seconds=round(time.monotonic() - start, 3),
    )
    if on_done:
        on_done(seat, row)
    return {seat: row}


def practice(seed, moves, *, classic=False):
    """Reconstruct a private game from bounded choices, with no writes or API calls."""
    if (
        not 0 <= seed < 10**9
        or len(moves) > 20
        or any(c not in "ABCDEFGH" for c in moves)
    ):
        raise ValueError("无效试玩记录")
    state = engine.create(seed, "ABCD", human=True, classic=classic)
    frames = [{"turn": 0, "state": state, "events": []}]
    for key in moves:
        if state["active"] != "A":
            raise ValueError("试玩已结束")
        frames = []
        while True:
            seat = state["active"]
            if seat != "A":
                key = best_move(state, engine.choices(state))
            state, events = engine.step(state, {seat: key})
            frames.append({"turn": state["turn"], "state": state, "events": events})
            if state["result"] or state["active"] == "A":
                break
    return {"frames": frames, "choices": engine.choices(state)}
