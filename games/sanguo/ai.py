"""Local and remote commanders choose from the same masked seat projection."""

import json
import time

from aiarena.models.model_names import route_key
from aiarena.models import connections
from aiarena.models.router_pricing import metering
from games.sanguo import engine


def best_move(state, menu):
    """Infer loyalties from public attacks on the lord and on their attackers."""
    seat = state["active"]
    people = state["players"]
    me = people[seat]
    role = me["role"]
    if state["phase"] == "defend":
        return "闪"
    alive = [s for s, p in people.items() if p["alive"]]
    lord = next(s for s in alive if people[s].get("role") == "主公")
    pressure = dict.fromkeys(people, 0)
    for row in reversed(state["log"]):
        src, dst = row["seat"], row["target"]
        if row["card"] == "桃" and dst == lord:
            pressure[src] -= 3
        if row["card"] in ("杀", "战鼓", *engine.SKILLS.values()):
            if dst == lord:
                pressure[src] += 4
            elif pressure[dst] > 0:
                pressure[src] -= 1
            elif src == lord:
                pressure[dst] += 0.5

    if state["phase"] == "rescue":
        dst = state["attack"]["target"]
        save = (dst == seat or (dst == lord and (role == "忠臣" or role == "内奸" and len(alive) > 2))
                or (role == "反贼" and pressure[dst] >= 4 and dst != lord)
                or (role == "主公" and pressure[dst] < 0 and me["hp"] > 1))
        return "桃" if save else "不救"

    def value(key):
        card, target = menu[key]["card"], menu[key]["target"]
        if card == "蓄势":
            return 0
        if card == "桃":
            return 12 if me["hp"] == 1 else 2
        other = people[target]
        known = other.get("role")
        if role == "反贼":
            if target != lord:
                return -1
            threat = 5
        elif role == "内奸":
            if target == lord and len(alive) > 2:
                return -1
            threat = 3 + (min(4, pressure[target]) if people[lord]["hp"] <= 2 else 0)
        else:
            if known in ("忠臣", "主公"):
                return -1
            threat = 6 if known else min(5, max(-1, pressure[target]))
        bonus = 2 if state["mark"] == target and card == "杀" else 0
        if card == me["skill"]:
            bonus += 3
        if card == "战鼓":
            bonus -= 1
        return 3 + threat + bonus + (3 - other["hp"]) * 1.2

    return max(menu, key=value)


def prompts(state, menu):
    options = {str(i): opt["label"] for i, opt in enumerate(menu.values(), 1)}
    effects = {opt["card"]: engine.CARDS[opt["card"]] for opt in menu.values()}
    public = {**state, "log": [row["text"] for row in state["log"][:12]]}
    role = state["players"][state["active"]]["role"]
    system = (
        f"三国烽火五人身份局。你是{state['active']}号{role}，目标是{engine.GOALS[role]}。"
        "一主公一忠臣两反贼一内奸。主公公开，其他身份从出牌推断。主公死亡时仅内奸独活则内奸胜，否则反贼胜。"
        f"每轮每人补至四张，出一张牌或发动技能或蓄势。{engine.ROUNDS}轮未决则平局。"
        "出牌或蓄势加一点战意spirit，满两点可消耗发动武将技，技能不受闪影响。"
        "mark为战鼓目标。defend阶段可用闪免伤。rescue阶段可用桃救attack.target。只回复选项数字。"
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(
            dict(局势=public, 效果=effects, 选项=options), ensure_ascii=False, separators=(",", ":")
        )},
    ]


def decide_turn(state, config, publish=None, on_done=None):
    start = time.monotonic()
    seat = state["active"]
    visible = engine.view(state, seat)
    menu = engine.choices(visible)
    key = best_move(visible, menu)
    model = config["models"][seat]
    usage = {}
    row = dict(model=model, failed="", response="", forced=len(menu) == 1)
    if model != "local" and not row["forced"]:
        try:
            platform, name = route_key(model).split("|", 1)
            opts = connections.game_settings(platform, name, game="sanguo")
            reply, usage = connections.chat(
                platform, connections.token_for(platform, ""), name, "", opts["budget"], opts,
                (lambda text: publish(seat, text)) if publish else None,
                messages=prompts(visible, menu),
            )
            row["response"] = reply
            answer = reply.strip().strip('`"')
            if answer not in {str(i) for i in range(1, len(menu) + 1)}:
                raise ValueError("无效选项")
            key = list(menu)[int(answer) - 1]
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            row["failed"] = f"{type(exc).__name__} · 本地接管"
        row.update(
            **metering(usage),
            input_tokens=usage.get("prompt_tokens"),
            output_tokens=usage.get("completion_tokens"),
            reasoning_tokens=(usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
            cached_tokens=(usage.get("prompt_tokens_details") or {}).get(
                "cached_tokens", usage.get("prompt_cache_hit_tokens")
            ),
        )
    row.update(action=key, thought=usage.get("_thought") or menu[key]["label"],
               seconds=round(time.monotonic() - start, 3))
    if on_done:
        on_done(seat, row)
    return {seat: row}
