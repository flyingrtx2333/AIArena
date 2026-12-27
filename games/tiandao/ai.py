"""One independent decision per seat from the same public world state."""

import random
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games.router_pricing import metering
from games.tiandao import engine as g

STYLES = ("苦修", "丹修", "剑修", "寻珍")


def style(seed, seat):
    order = list(STYLES)
    random.Random(f"styles:{seed}").shuffle(order)
    return order[g.SEATS.index(seat)]


def local(state, seat):
    rng = random.Random(f"plan:{state['seed']}:{state['turn']}:{seat}")
    players = state["players"]
    p = players[seat]
    options = g.choices(state, seat)
    rivals = [s for s in players if s != seat]
    rng.shuffle(rivals)
    leader = max(rivals, key=lambda s: players[s]["score"])
    gap = players[leader]["score"] - p["score"]
    path = style(state["seed"], seat)
    invite = ""
    if not p["ally"]:
        singles = [s for s in rivals if not players[s]["ally"]]
        offered = [s for s in singles if players[s]["invite"] == seat]
        if offered:
            invite = offered[0]
        elif singles and rng.random() < 0.38:
            invite = rng.choice(singles)
    # An ally has a reason to desert when the only immortal seat is at stake.
    values = {
        "采药": 12 if p["stones"] < 2 else 2,
        "炼丹": 6 + 4 * (path == "丹修") + 2 * (state["sky"] == g.DROUGHT) - p["stock"],
        "闭关": 8
        + 3 * (path == "苦修")
        + 2 * ("太虚经" in p["gear"])
        + 4 * (state["sky"] == g.RAIN)
        - 5 * (state["sky"] == g.DROUGHT),
        "藏剑峰": 8 + 3 * (path == "剑修") + 2 * (path == "寻珍") - len(p["gear"]),
        "碧灵潭": 8 + 4 * (path == "寻珍") - len(p["gear"]),
        "天门": 15,
        "伏魔": 11 + 3 * (p["stones"] <= 2),
        "渡劫": 30,
    }
    for t in rivals:
        q = players[t]
        values["买" + t] = 10 + 2 * (p["ally"] == t) - 4 * (q["score"] >= 65)
        risk = 0.7 if q["score"] >= 72 else 0.34 if path == "剑修" else 0.16
        strike = t == leader and gap >= 0 and rng.random() < risk
        if p["move"].startswith("攻") or (t == p["ally"] and q["score"] < 54):
            strike = False
        values["攻" + t] = 15 + int(q["score"] >= 72) * 4 if strike else -10
    move = max(options, key=lambda k: values[k] + rng.uniform(-3.5, 3.5))
    return {"move": move, "invite": invite if move != "攻" + invite else ""}


def prompts(state, seat, options):
    sky = state["sky"]
    forecast = state["forecast"]
    lines = [
        (
            f"你是{seat}，第{state['turn'] + 1}/{state['max_turns']}轮。{sky}：{g.OMENS[sky]}。"
            f"第{forecast['turn']}轮预兆：{forecast['name']}。"
        ),
    ]
    for s, p in state["players"].items():
        lines.append(
            f"{s}{p['name']} {p['realm']} 修为{p['score']} 灵石{p['stones']} 草{p['herbs']} "
            f"在售丹{p['stock']} 宝物{','.join(p['gear']) or '无'} 战力{g.power(p)} "
            f"盟友{p['ally'] or '无'} 邀盟{p['invite'] or '无'} 上轮{p['move']}"
        )
    lines.extend(e["text"] for e in state["news"][-5:])
    lines.extend(k + " " + note for k, note in options.items())
    return [
        {
            "role": "system",
            "content": (
                "四名修士同时行动，唯一目标是独自飞升，超时无人胜。修为12/28/48/72依次筑基、金丹、元婴、化神。"
                "化神有2石可渡劫，同轮成功者劫力最高胜。渡劫失败损5修为，下次劫力+2。"
                "每处秘境每轮仅一人夺宝，凭战力和运气，遇险损3。惊鸿剑增战力，太虚经助闭关，青莲灯护渡劫，山河印二者兼备。"
                "可在行动后加空格和盟X向一人邀盟，同时互邀或回应上轮邀请即结盟，盟友加防，同攻一人威力更大。"
                "攻击盟友会背盟并获奇袭加成。先斗法再渡劫。留意对方抢先渡劫。"
                "只回复一个候选指令，可选附加盟约。示例：闭关 盟B 或 攻C。"
            ),
        },
        {"role": "user", "content": "\n".join(lines)},
    ]


def parse(text, seat, options):
    parts = text.strip().strip("`'\"。").upper().split()
    if len(parts) not in (1, 2) or parts[0] not in options:
        raise ValueError("非法行动")
    invite = ""
    if len(parts) == 2:
        if parts[1] not in ["盟" + t for t in g.SEATS if t != seat]:
            raise ValueError("非法盟约")
        invite = parts[1][1]
    return {"move": parts[0], "invite": invite}


def decide(state, seat, model, publish):
    start = time.monotonic()
    options = g.choices(state, seat)
    row = {"model": model, "failed": "", "response": ""}
    usage = {}
    if model == "local":
        action = local(state, seat)
        row["response"] = action["move"] + (
            " 盟" + action["invite"] if action["invite"] else ""
        )
    else:
        platform, name = model.split("|", 1)
        try:
            settings = connections.settings(platform, name)
            if settings["mode"] == "auto":
                settings = dict(settings, mode="off")
            budget = settings["budget"]
            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                min(budget, 256) if settings["mode"] == "off" else budget,
                settings,
                (lambda fragment: publish(seat, fragment)) if publish else None,
                messages=prompts(state, seat, options),
            )
            row["response"] = text
            action = parse(text, seat, options)
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            row["failed"] = f"{type(exc).__name__} · 本地接管"
            action = dict(local(state, seat), failed=True)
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
    row.update(
        action=action,
        thought=usage.get("_thought") or options[action["move"]],
        seconds=round(time.monotonic() - start, 3),
    )
    return row


def decide_turn(state, config, publish=None, on_done=None):
    decisions = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = {
            pool.submit(decide, state, s, config["models"][s], publish): s
            for s in g.SEATS
        }
        for task in as_completed(tasks):
            seat = tasks[task]
            decisions[seat] = task.result()
            if on_done:
                on_done(seat, decisions[seat])
    return decisions


def exhibition(seed):
    """A bounded replay for guests. Never call providers or enter official standings."""
    if not 0 <= seed <= 999999999:
        raise ValueError("种子超出范围")
    state = g.create(seed)
    frames = [{"state": state, "events": []}]
    while not state["result"]:
        actions = {s: local(state, s) for s in g.SEATS}
        state, events = g.step(state, actions)
        frames.append({"state": state, "events": events})
    return frames
