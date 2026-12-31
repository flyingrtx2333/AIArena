"""Cloud standing orders. Only the issuing empire's own observations may wake it."""

import re
from collections import deque
from copy import deepcopy

from games.starorbit.simulation import campaign, frontier, incidents
from games.starorbit.simulation.engine import visible
from games.starorbit.simulation.orders import diplomacy, issue
from games.starorbit.simulation.world import (
    TREATIES,
    Invalid,
    alliance,
    fleet,
    order_limit,
    owned,
    pact,
    stardate,
)

HELP = """可选预令：每行用明日或后日加一条军令，连续排期，每日不超当日上限，仅进造建研探编调科治待。例：明日 造 1 1。预令日免议，来信、交战、失地、失效等重议。可加一行 重议 矿<20 或 重议 敌到 5。"""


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
            if (
                k
                and k["turn"] == s["turn"]
                and (not k["owner"] or pact(s, c, k["owner"]) in ("盟", "通", "密"))
            ):
                q.append(path + [j])
    return []


def logistics(s, c):
    n = s["nations"][c]
    m, e, x = n["bank"]
    caps = []
    room = campaign.navy(s, c)["room"] if campaign.modern(s) else 12
    for name, stats in n["tech"].items():
        v = sum(stats)
        cap = min(room, 12, m // v, e // 2, x // (v - 10) if v > 10 else 12)
        caps.append(f"{name}≤{cap}")
    ships = fleet(s, c)
    moves = []
    for i in sorted({f["at"] for f in ships}):
        energy = 0
        costs = []
        for f in sorted(
            fleet(s, c, i), key=lambda f: (bool(f.get("wing")), -f["stats"][2])
        ):
            energy += max(1, 4 - f["stats"][2] - int("跃迁" in n.get("branches", [])))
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
            if not raw or raw.split()[0] not in (
                "进",
                "造",
                "建",
                "研",
                "探",
                "编",
                "调",
                "科",
                "治",
                "待",
                *(("推", "守") if s.get("ruleset", 1) >= 10 else ()),
            ):
                malformed = True
                continue
            days[int(line.startswith("后日"))].append(normalize(raw, s, c))
        else:
            now.append(line)
    plan = None
    if days[0] and not malformed and max(map(len, days)) <= order_limit(s, c):
        plan = {
            "issued": s["turn"] + 1,
            "days": [d for d in days if d],
            "conditions": conditions,
        }
        if frontier.enabled(s):
            plan["threats"] = {
                i: k["ships"]
                for i, k in s["nations"][c]["known"].items()
                if k["turn"] == s["turn"]
            }
        plan["owners"] = {
            str(k): v["owner"]
            for k, v in s["nations"][c]["known"].items()
            if v["owner"]
        }
    return {"text": "\n".join(now)}, plan


def check(s, c, orders, *, reserve=False):
    for i, reason in preflight(s, c, orders, reserve=reserve).items():
        return f"{orders[i]} · {reason}"
    return ""


def scheduled(s, c):
    """Compile only explicitly authorized next-day orders using current own intel."""
    n = s["nations"][c]
    raw = n["standing"]["days"][0]
    if s.get("ruleset", 1) < 10:
        return raw, ""
    result = []
    for line in raw:
        if not line.startswith("推 "):
            result.append(line)
            continue
        cmd = re.fullmatch(r"推 (\d{1,3}) (\d{1,3}) (\d{1,2}) (\d{1,3}) (\S+)", line)
        if not cmd or cmd[5] not in campaign.TACTICS:
            return [], "推进预令格式有误"
        src, dest, count, ceiling = map(int, cmd.groups()[:4])
        if not 1 <= count <= 12 or len(raw) != 1:
            return [], "推进须单独授权1至12艘"
        k = n["known"].get(str(dest), {})
        if k.get("turn") != s["turn"]:
            return [], "推进目标情报过期"
        if s.get("ruleset",1)>=11 and k["owner"]==c:
            return [], "推进目标已属我方"
        if sum(v for d, v in k["ships"].items() if d != c) > ceiling:
            return [], "目标外舰超过授权上限"
        deficit = count - len(fleet(s, c, src))
        if deficit > 0:
            result.append(f"造 {src} {deficit} 标准")
        result.append(f"进 {src} {dest} {count} {cmd[5]}")
    if len(result) > order_limit(s, c):
        return [], "军令额度变化"
    return result, ""


def wake(s, c):
    n = s["nations"][c]
    plan = n.get("standing")
    if not plan:
        return ""
    if (story := incidents.pending(s, c)) and story["start"] == s["turn"]:
        return story["title"] + "，复核预令"
    if plan["issued"] + plan.get("done", 0) != s["turn"]:
        return "计划过期"
    orders, reason = scheduled(s, c)
    if reason:
        return reason
    rolling = s.get("ruleset", 1) >= 10 and plan.get("delegated")
    allies = set(c + (alliance(s, c) or ""))
    route_stars = {
        a for line in orders if line.startswith("进 ") for a in line.split()[1:3]
    }
    if rolling:
        route_stars.update(
            line.split()[1]
            for line in orders
            if len(line.split()) > 1
            and line.split()[0] in ("守", "造", "建", "治", "探")
        )
        protected = {n["home"], *s["stars"][n["home"]]["links"]}
        protected.update(int(i) for i in route_stars if i.isdecimal() and len(i) <= 3)
        protected.update(frontier.mines(s, c))
    for event in s["events"]:
        if not visible(s, c, event):
            continue
        kind = event["kind"]
        if kind == "race" and event.get("mode") == "array":
            return event["text"]
        if (
            rolling
            and kind == "battle"
            and not protected.intersection(event.get("lane", [event.get("at")]))
            and sum(event.get("lost", {}).values()) < 3
        ):
            continue
        if frontier.planning(s) and kind in ("war", "battle", "pact"):
            # Public wars outside our coalition and away from the planned route
            # don't void a standing order. Reinforcements and races still interrupt.
            parties = {
                event.get("c"),
                event.get("other"),
                *event.get("participants", ()),
            }
            if (
                not parties.intersection(allies)
                and str(event.get("at")) not in route_stars
            ):
                continue
        if (
            kind in ("war", "pact", "fall", "trade", "cede", "battle", "invalid")
            or event.get("old") == c
            or (kind in ("mail", "broadcast") and event["c"] != c)
        ):
            return event["text"][:90]
    if s.get("joint", {}).get("ready"):
        return "联盟即将启动称霸倒计时"
    if s["streak"] or any(v.get("progress") for v in s["nations"].values()):
        return "胜利倒计时"
    if campaign.recent_races(s, c):
        return "对手倒计时刚中断，复核封锁"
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
    if frontier.enabled(s):
        if s["turn"] >= s["deadline"] - 3:
            return "临近最终结算"
        if any(
            e["kind"] in ("intel", "attrition") and visible(s, c, e)
            for e in s["events"]
        ):
            return "情报或补给发生变化"
        for i, k in n["known"].items():
            if k["turn"] != s["turn"]:
                continue
            for d, amount in k["ships"].items():
                if (
                    d != c
                    and not pact(s, c, d)
                    and amount > plan.get("threats", {}).get(i, {}).get(d, 0)
                    and (not rolling or int(i) in protected)
                ):
                    return "发现敌方增援"
    # Standing plans include the known garrisons. New arrivals were checked above.
    perimeter = (
        []
        if frontier.planning(s) and "threats" in plan
        else [n["home"], *s["stars"][n["home"]]["links"]]
    )
    for i in perimeter:
        k = n["known"].get(str(i), {})
        if k.get("turn") == s["turn"] and any(
            d != c and v and not pact(s, c, d) for d, v in k["ships"].items()
        ):
            return "首都附近出现外舰"
    for line in orders:
        args = line.split()
        if args[0] == "进" and len(args) >= 4:
            k = n["known"].get(args[2], {})
            if k.get("owner") not in (None, c, plan.get("owners", {}).get(args[2])):
                return "进军目标已属他国"
    if frontier.planning(s) and len(plan["days"][0]) > order_limit(s, c):
        return "军令额度变化"
    reserve = rolling and s.get("ruleset", 1) >= 13 and s["turn"] + 1 < s["deadline"]
    return check(s, c, orders, reserve=reserve)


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


def rehearsal(s, c, orders):
    trial = deepcopy(s)
    if frontier.enabled(s):
        trial["turn"] += 1
        # Only model the player's own unilateral diplomacy. Never inspect a rival's orders.
        unilateral = {"战", "解"}
        if s.get("ruleset", 1) >= 20:
            unilateral.update(TREATIES)
        declarations = [x for x in orders if x.split()[0] in unilateral]
        diplomacy(trial, {c: declarations}, {})
    return trial


def energy_balance(n, quota, extra):
    """Forecast net energy at current production. Don't count speculative captures."""
    charged = n.get("navy", quota)["energy_per_day"]
    return n["income"][1] + charged - campaign.upkeep(
        quota["ships"] + extra, quota["supported"]
    )


def build_limit(n, quota, cap):
    """Largest standard build with two days of reserve before other orders."""
    while cap and n["bank"][1] - 2 * cap + 2 * energy_balance(n, quota, cap) < 0:
        cap -= 1
    return cap


def preflight(s, c, orders, offers=None, *, reserve=False):
    """Validate sequentially against own inventory. Trades settle separately."""
    trial = rehearsal(s, c, orders)
    moving, errors = {}, {}
    if frontier.planning(s):
        invalid = {
            e["text"].rsplit(" · ", 1)[0]: e["text"].rsplit(" · ", 1)[-1]
            for e in trial["events"][len(s["events"]) :]
            if e["kind"] == "invalid"
        }
        errors.update(
            (i, line_err)
            for i, line in enumerate(orders)
            if (line_err := invalid.get(line))
        )
    for i, line in enumerate(orders):
        try:
            issue(trial, c, line, moving)
        except Invalid as exc:
            reason = str(exc)
            if reason == "没有该蓝图":
                reason += "，已研发：" + "、".join(trial["nations"][c]["tech"])
            errors[i] = reason
    # Only filter recommendations and wake delegated plans. An explicit model
    # order is legal even when the commander chooses to risk a shortage.
    if reserve and not errors:
        builds = [i for i, line in enumerate(orders) if line.startswith("造 ")]
        if builds:
            count = sum(int(orders[i].split()[2]) for i in builds)
            net = energy_balance(s["nations"][c], campaign.navy(s, c), count)
            if trial["nations"][c]["bank"][1] + 2 * net < 0:
                errors[builds[-1]] = "造舰和出征后预计两日内能源不足"
    # A counterparty may accept our offer after this check. Only flag
    # errors that cannot be resolved by any pending transfer.
    incoming, outgoing = set(), set()
    for oid, (src, dst, give, take) in (offers or {}).items():
        if give in TREATIES:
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


def valid_subset(s, c, seq, errors, offers):
    """Recheck the surviving original orders. Never resize, retarget or add a move."""
    if any(seq[i].split()[0] in ("战", "解", "收") for i in errors):
        return []
    valid = [line for i, line in enumerate(seq) if i not in errors]
    if not any(line.split()[0] in ("进", "造", "科", "调", "守", "建", "治") for line in valid):
        return []
    return [] if preflight(s, c, valid, offers) else valid


def needs_correction(s, orders, errors):
    """Keep the original order in the audit log. Don't pay for a new plan for
    a blocked secondary action when a meaningful command can still proceed."""
    if (
        not frontier.planning(s)
        or s["streak"]
        or any(n.get("progress") for n in s["nations"].values())
        or s["turn"] >= s["deadline"] - 3
    ):
        return True
    if not any(
        i not in errors
        and x.split()[0] in ("造", "进", "科", "建", "研", "治", "谍", "调", "编", "探")
        for i, x in enumerate(orders)
    ):
        return True
    return any(
        reason not in ("需先渗透", "停战保护期内", "目标必须是已知对方星系")
        and not reason.endswith("星仅余0艘待命")
        for reason in errors.values()
    )


def available(s, c, original, errors):
    trial, moving = rehearsal(s, c, original), {}
    for i, line in enumerate(original):
        if i not in errors:
            try:
                issue(trial, c, line, moving)
            except Invalid:
                # A pending trade may supply a missing blueprint.
                continue
    if frontier.enabled(s):
        trial["_room"] = campaign.navy(trial, c)["room"]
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
        "研 新名 攻 防 速 距 探，建 星号 名 矿 能 防(各0至5)。若要放弃该条，只回复一个字「待」。\n"
        f"预检失败：\n{detail}\n仅按顺序回复{len(errors)}行替代军令。不要编号、解释、通信或排期。"
    )


def repair(s, c, original, errors, replacements):
    # Never let a correction consume resources reserved for another valid order.
    if len(replacements) == len(original) and all(
        line == replacements[i] for i, line in enumerate(original) if i not in errors
    ):
        replacements = [replacements[i] for i in errors]
    # A model may echo preserved orders in a different order during a repair.
    if len(replacements) > len(errors):
        replacements = list(replacements)
        for i, line in enumerate(original):
            if (
                i not in errors
                and line in replacements
                and len(replacements) > len(errors)
            ):
                replacements.remove(line)
    if len(errors) != len(replacements):
        return original
    revised = original.copy()
    for i, line in zip(errors, replacements):
        if not line.split() or line.split()[0] not in (
            "进",
            "造",
            "研",
            "建",
            "探",
            "编",
            "调",
            "科",
            "治",
            "谍",
            "议",
            "待",
        ):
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
            record["last"] = [s["turn"], e.get("lane", e["at"]), e["lost"].get(c, 0)]
        other = e.get("other")
        if not other or c not in (other, e["c"]):
            continue
        peer = other if c == e["c"] else e["c"]
        counts = record["contacts"].setdefault(peer, {})
        kind = e.get("relation", e["kind"])
        if kind == "退出" and e["c"] == c:
            kind = "我退出"
        if kind == "毁约" and e["c"] == c:
            kind = "我毁约"
        if e.get("donor"):
            kind = "援助我" if peer == e["donor"] else "我援助"
        counts[kind] = counts.get(kind, 0) + 1
        score = n.setdefault("trust", {})
        change = {"毁约": -4, "退出": -1, "援助我": 2, "交易": 1}.get(kind, 0)
        score[peer] = max(-10, min(10, score.get(peer, 0) + change))


def history(n):
    h = n.get("history")
    if not h:
        return ""
    facts = [f"交战{h['battles']}损舰{h['lost']}"]
    if "last" in h:
        day, star, losses = h["last"]
        place = f"{star[0]}↔{star[1]}航道" if isinstance(star, list) else f"{star}星"
        facts.append(f"最近第{day}日于{place}损{losses}舰")
    for peer, counts in sorted(h["contacts"].items()):
        facts.append(peer + "".join(k + str(v) for k, v in counts.items()))
    if len(h["goals"]) > 1:
        day, goal = h["goals"][0]
        facts.append(f"第{day}日旧目标{goal[:40]}")
    return "本国史：" + "；".join(facts) + "。\n"
