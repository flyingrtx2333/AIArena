"""Cloud standing orders. Only the issuing empire's own observations may wake it."""

import re
from collections import deque
from copy import deepcopy

from engine import visible
from orders import issue
from world import Invalid, fleet, owned, stardate

HELP = """可选预令：每行用明日或后日加一条军令，连续排期，每日≤8条，仅进造建研探待。例：明日 造 1 1。预令日免议，来信、交战、失地、失效等重议。可加一行 重议 矿<20 或 重议 敌到 5。"""


def route(s, c, start, goal):
    """Shortest known safe route to a destination, excluding hostile intermediate stars."""
    q = deque([[start]])
    seen = {start}
    while q:
        path = q.popleft()
        for j in sorted(s["stars"][path[-1]]["links"]):
            if j in seen:
                continue
            seen.add(j)
            if j == goal:
                return path + [j]
            k = s["nations"][c]["known"].get(str(j))
            if k and k["owner"] in (None, c) and k["turn"] == s["turn"]:
                q.append(path + [j])
    return []


def logistics(s, c):
    n = s["nations"][c]
    m, e, x = n["bank"]
    caps = []
    for name, stats in n["tech"].items():
        v = sum(stats)
        cap = min(12, m // v, e // 2, x // (v - 10) if v > 10 else 12)
        caps.append(f"{name}≤{cap}")
    ships = fleet(s, c)
    moves = []
    for i in sorted({f["at"] for f in ships}):
        energy = 0
        costs = []
        for f in sorted(fleet(s, c, i), key=lambda f: -f["stats"][2]):
            energy += max(1, 4 - f["stats"][2])
            if energy > e:
                break
            costs.append(energy)
        moves.append(f"{i}:" + ("/".join(map(str, costs)) or "不可动"))
    # Supply route advice only when a model explicitly identified a destination.
    path = ""
    match = re.search(r"(?:攻占|前往|增援|进攻|夺取)\s*(\d{1,3})", n["plan"])
    if match:
        dest = int(match[1])
        paths = [
            p for i in sorted({f["at"] for f in ships}) if (p := route(s, c, i, dest))
        ]
        if paths:
            path = "；参考航线" + "→".join(map(str, min(paths, key=len)))
    return (
        "单笔可造"
        + ",".join(caps)
        + f"；可探{min(8, e // 3, x)}次；起点:派1/2/…艘累计耗能 "
        + ",".join(moves)
        + path
    )


def split(answer, lines, normalize, s, c):
    days = [[], []]
    conditions = []
    now = []
    malformed = False
    for line in lines(answer.get("complete", answer["text"])):
        if line.startswith("重议"):
            cond = line[2:].strip(" :：")
            if re.fullmatch(r"[矿能晶][<>]\d{1,5}|敌到\s*\d{1,3}", cond):
                conditions.append(cond)
            else:
                malformed = True
        elif line.startswith(("明日", "后日")):
            raw = line[2:].strip(" :：")
            if not raw or raw.split()[0] not in ("进", "造", "建", "研", "探", "待"):
                malformed = True
                continue
            days[int(line.startswith("后日"))].append(normalize(raw, s, c))
        else:
            now.append(line)
    plan = None
    if days[0] and not malformed and max(map(len, days)) <= 8:
        plan = {
            "issued": s["turn"] + 1,
            "days": [d for d in days if d],
            "conditions": conditions,
        }
        plan["owners"] = {
            str(k): v["owner"]
            for k, v in s["nations"][c]["known"].items()
            if v["owner"]
        }
    return {"text": "\n".join(now)}, plan


def check(s, c, orders):
    for i, reason in preflight(s, c, orders).items():
        return f"{orders[i]} · {reason}"
    return ""


def wake(s, c):
    n = s["nations"][c]
    plan = n.get("standing")
    if not plan:
        return ""
    if plan["issued"] + plan.get("done", 0) != s["turn"]:
        return "计划过期"
    for event in s["events"]:
        if not visible(s, c, event):
            continue
        kind = event["kind"]
        if (
            kind in ("war", "pact", "fall", "trade", "cede", "battle", "invalid")
            or event.get("old") == c
            or (kind in ("mail", "broadcast") and event["c"] != c)
        ):
            return event["text"][:90]
    if s["streak"] or s.get("core", {}).get("days"):
        return "胜利倒计时"
    for cond in plan["conditions"]:
        if cond.startswith("敌到"):
            k = n["known"].get(str(int(cond[2:])), {})
            if k.get("turn") == s["turn"] and any(
                d != c and v for d, v in k["ships"].items()
            ):
                return cond
        else:
            value = n["bank"]["矿能晶".index(cond[0])]
            threshold = int(cond[2:])
            if (cond[1] == "<" and value < threshold) or (
                cond[1] == ">" and value > threshold
            ):
                return cond
    for i in [n["home"], *s["stars"][n["home"]]["links"]]:
        k = n["known"].get(str(i), {})
        if k.get("turn") == s["turn"] and any(
            d != c and v and "".join(sorted((c, d))) not in s["allies"]
            for d, v in k["ships"].items()
        ):
            return "首都附近出现外舰"
    for line in plan["days"][0]:
        args = line.split()
        if args[0] == "进" and len(args) == 4:
            k = n["known"].get(args[2], {})
            if k.get("owner") not in (None, c, plan.get("owners", {}).get(args[2])):
                return "进军目标已属他国"
    return check(s, c, plan["days"][0])


def context(s, c, reason):
    n = s["nations"][c]
    plan = n.get("standing")
    old = ""
    if plan:
        old = f"原预令({stardate(plan['issued'])})" + str(plan["days"])
    return (
        ("\n" + old + ("；重议：" + reason if reason else "") + "\n")
        if old or reason
        else ""
    )


def delta(n):
    if "delta" not in n:
        return ""
    return "昨日净变(星舰矿能晶)" + " ".join(f"{v:+d}" for v in n["delta"]) + "\n"


def preflight(s, c, orders, offers=None):
    """Validate sequentially against own inventory. Trades settle separately."""
    trial = deepcopy(s)
    moving, errors = {}, {}
    for i, line in enumerate(orders):
        try:
            issue(trial, c, line, moving)
        except Invalid as exc:
            reason = str(exc)
            if reason == "没有该蓝图":
                reason += "，已研发：" + "、".join(trial["nations"][c]["tech"])
            errors[i] = reason
    # A counterparty may accept our offer after this check. Only flag
    # errors that cannot be resolved by any pending transfer.
    incoming, outgoing = set(), set()
    for oid, (src, dst, give, take) in (offers or {}).items():
        if give in ("盟", "和"):
            continue
        if src == c or (dst == c and "收 " + oid in orders):
            incoming.add(take if src == c else give)
            outgoing.add(give if src == c else take)
    if incoming:
        # Defer inventory-dependent checks without consulting anyone else's state.
        receives_ships = any(item.startswith("舰") for item in incoming)
        cedes_land = any(item.startswith("星") for item in outgoing)
        may_gain_resources = any(
            item.startswith(("矿", "能", "晶")) for item in incoming
        )
        for i, reason in list(errors.items()):
            args = orders[i].split()
            if reason.startswith("没有该蓝图"):
                pending = "图" + args[-1] in incoming
            elif reason == "星系不属于你":
                pending = "星" + args[1] in incoming
            elif reason.endswith("艘待命"):
                pending = cedes_land or (
                    receives_ships and int(args[1]) == s["nations"][c]["home"]
                )
            elif reason.startswith("库存不足"):
                pending = may_gain_resources
            else:
                pending = False
            if pending:
                # Later orders can depend on this production or delivery.
                return {
                    j: msg
                    for j, msg in errors.items()
                    if j < i or msg in ("航道不相连", "参数数量不符", "数值超出范围")
                }
    return errors


def available(s, c, original, errors):
    trial, moving = deepcopy(s), {}
    for i, line in enumerate(original):
        if i not in errors:
            try:
                issue(trial, c, line, moving)
            except Invalid:
                # A pending trade may supply a missing blueprint.
                continue
    trial["ships"] = [f for f in trial["ships"] if f["id"] not in moving]
    return trial


def correction_prompt(s, c, original, errors):
    n = s["nations"][c]
    ships = sorted({f["at"] for f in fleet(s, c)})
    routes = "；".join(
        f"{i}星{len(fleet(s, c, i))}艘可去{s['stars'][i]['links']}" for i in ships
    )
    remaining = [line for i, line in enumerate(original) if i not in errors]
    detail = "\n".join(f"第{i + 1}条 {original[i]}：{why}" for i, why in errors.items())
    return (
        f"你是{c}国，修复无效军令。扣除保留军令后剩余矿能晶{n['bank']}，己星{owned(s, c)}，舰型{'、'.join(n['tech'])}。\n"
        f"{routes}\n保留军令（勿重复）：{'；'.join(remaining) or '无'}\n"
        "允许：造 星号 艘数（省略舰名即标准舰），进 起点 终点 艘数，探 星号，"
        "研 新名 攻 防 速 距 探，建 星号 名 矿 能 防，或单独写待放弃该条。\n"
        f"预检失败：\n{detail}\n仅按顺序回复{len(errors)}行替代军令。不要编号、解释、通信或排期。"
    )


def repair(s, c, original, errors, replacements):
    # Never let a correction consume resources reserved for another valid order.
    if len(replacements) == len(original) and all(
        line == replacements[i] for i, line in enumerate(original) if i not in errors
    ):
        replacements = [replacements[i] for i in errors]
    if len(errors) != len(replacements):
        return original
    revised = original.copy()
    for i, line in zip(errors, replacements):
        if line.split()[0] not in ("进", "造", "研", "建", "探", "待"):
            return original
        revised[i] = line
    if preflight(s, c, revised):
        return original
    return revised


def remember(s, c):
    """Bounded state derived only from this country's own events."""
    n = s["nations"][c]
    record = n.setdefault(
        "history", {"contacts": {}, "battles": 0, "lost": 0, "goals": []}
    )
    goals = record["goals"]
    if n["plan"] and (not goals or goals[-1][1] != n["plan"]):
        goals.append([s["turn"], n["plan"][:140]])
        del goals[:-4]
    for e in s["events"]:
        if not visible(s, c, e):
            continue
        if e["kind"] == "battle" and c in e["participants"]:
            record["battles"] += 1
            record["lost"] += e["lost"].get(c, 0)
            record["last"] = [s["turn"], e["at"], e["lost"].get(c, 0)]
        other = e.get("other")
        if not other or c not in (other, e["c"]):
            continue
        peer = other if c == e["c"] else e["c"]
        counts = record["contacts"].setdefault(peer, {})
        kind = e.get("relation", e["kind"])
        if kind == "退出" and e["c"] == c:
            kind = "我退出"
        counts[kind] = counts.get(kind, 0) + 1


def history(n):
    h = n.get("history")
    if not h:
        return ""
    facts = [f"交战{h['battles']}损舰{h['lost']}"]
    if "last" in h:
        day, star, losses = h["last"]
        facts.append(f"最近第{day}日于{star}星损{losses}舰")
    for peer, counts in sorted(h["contacts"].items()):
        facts.append(peer + "".join(k + str(v) for k, v in counts.items()))
    if len(h["goals"]) > 1:
        day, goal = h["goals"][0]
        facts.append(f"第{day}日旧目标{goal[:40]}")
    return "本国史：" + "；".join(facts) + "。\n"
