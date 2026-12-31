"""Sovereigns choose durable goals; local officers fit and dispatch actual ship ids."""

from math import ceil
from games.starorbit.simulation import technology as tech
from games.starorbit.simulation.world import pact
from .strategy import route

SCHOOLS = {
    "钢铁洪流": "驱逐舰",
    "巨舰大炮": "战列舰",
    "蜂群战争": "航母",
    "幽灵舰队": "巡洋舰",
    "末日威慑": "天启",
    "堡垒防御": "无畏舰",
    "均衡": None,
}
SPECIAL = {
    "无畏舰": "抗远射",
    "天启": "破盾",
    "焚天神兵": "远射穿甲",
    "泰坦": "攻城",
    "蜂巢母舰": "拦截快舰",
}


def long_game(s):
    return s.get("ruleset", 1) >= 30 and (
        s["age"]["mode"] != "civil" or len(s["nations"]) > 8
    )


def interval(s, c):
    a = s["nations"][c]["agent"]
    if s["ruleset"] >= 34 and len(s["nations"]) > 8:
        if a.get("interrupt") == "收到外交提案":
            return 6
        if a.get("interrupt") == "首次接触" and a["last"] >= 8:
            return 12
    if (
        s["ruleset"] >= 32
        and len(s["nations"]) > 8
        and a.get("interrupt") in ("舰队重创", "首都迁移", "超级武器曝光")
    ):
        return 8
    if a.get("interrupt") in (
        "首都迁移",
        "收到外交提案",
        "舰队重创",
        "新政权",
        "超级武器曝光",
    ):
        return 4
    if a.get("interrupt") in ("首次接触", "主力交付"):
        return 8
    if a.get("interrupt") in ("领土失守", "收到来信") or any(c in k for k in s["wars"]):
        return 12 if len(s["nations"]) > 8 else 8
    return 24


def mandate(n, day, orders, ruleset):
    a = n["agent"]
    plan = a["strategy"]
    for op, *values in orders:
        if not values:
            continue
        if op == "军略" and values[0] in SCHOOLS and values[0] != plan["doctrine"]:
            plan.update(doctrine=values[0], since=day + 1)
        elif op == "编队":
            plan["name"] = values[0][:10]
            if len(values) > 1:
                plan["admiral"] = values[1][:8]
        elif op == "计划":
            plan["objective"] = "".join(values)[:32]
        elif op == "造舰" and values[0] == "取消":
            a.pop("commission", None)
        elif (
            op == "造舰" and values[0] in tech.UNIQUE and values[0] in tech.available(n)
        ):
            a["commission"] = dict(hull=values[0], until=day + 24)
        elif op == "专项" and values[0] == "取消":
            a.pop("project", None)
    if ruleset >= 31:
        # An explicit branch in 装 still wins over the doctrine default.
        plan["preferredFork"] = {"巨舰大炮": "甲", "蜂群战争": "乙"}.get(plan["doctrine"])
    if a.get("target") is not None:
        plan["target"] = a["target"]


def options(s, c):
    n = s["nations"][c]
    a = n["agent"]
    r = n["research"]
    if len(r["tree"]["舰工"]) < 2 and not a.get("project"):
        return ""
    plans = []
    priority = a.get("project") or {
        "末日威慑": "焚天神兵",
        "巨舰大炮": "泰坦",
        "蜂群战争": "蜂巢母舰",
        "堡垒防御": "无畏舰",
    }.get(a["strategy"]["doctrine"])
    for hull, desc in SPECIAL.items():
        if hull not in tech.PROJECTS or hull in r["projects"]:
            continue
        steps, pts, crystal = tech.route_cost(n, hull, tech.PROJECTS)
        days = max(
            steps, ceil((pts - r["points"]) / max(1, n["economy"].get("science", 3)))
        )
        _, ore, rare = tech.design(n, hull)
        label = f"{hull}{desc}约{days}天" + (
            f"缺{crystal - n['bank'][2]}晶" if crystal > n["bank"][2] else ""
        )
        plans.append((hull != priority, days, label + f"造{ore}合{rare}稀"))
    return " ".join(x[2] for x in sorted(plans)[:2])


def planning(s, c):
    n = s["nations"][c]
    a = n["agent"]
    plan = a["strategy"]
    goal = a.get("project")
    order = a.get("commission")
    line = f"军略{plan['doctrine']}"
    if goal:
        line += " 专研" + goal
    if order and order["until"] > s["turn"]:
        line += " 备造" + order["hull"]
    if plan.get("target") is not None:
        line += f" 目标星{plan['target']}"
    if a.get("fleet"):
        line += f" {a['fleet']['flag']}编队{len(a['fleet']['ids'])}舰"
    return line


def construction(s, c, ships, designs, preferred):
    n = s["nations"][c]
    a = n["agent"]
    if a.get("commission", {}).get("until", 0) <= s["turn"]:
        a.pop("commission", None)
    order = a.get("commission", {}).get("hull")
    if order in designs:
        return order
    doctrine = a["strategy"]["doctrine"]
    if doctrine == "巨舰大炮" and "泰坦" in designs:
        return "泰坦"
    if doctrine == "蜂群战争" and "蜂巢母舰" in designs:
        return "蜂巢母舰"
    if doctrine == "末日威慑" and "焚天神兵" in designs:
        return "焚天神兵"
    if a.get("fleet") and len(a["fleet"]["ids"]) < 3 and "驱逐舰" in designs:
        return "驱逐舰"
    want = SCHOOLS[doctrine]
    return preferred or (want if want in designs else None)


def threat(s, c, i):
    n = s["nations"][c]
    intel = n["known"].get(str(i), {})
    if intel.get("turn") != s["turn"]:
        return 0
    return sum(
        num for d, num in intel["ships"].items() if d != c and pact(s, c, d) != "盟"
    )


def dock(s, c, ready, groups):
    def risk(i):
        nearby = sum(threat(s, c, j) for j in s["stars"][i]["links"])
        return (threat(s, c, i) > 0, nearby > groups[i], -min(groups[i], 4), nearby, i)

    return min(ready, key=risk)


def organize(s, c, ships):
    a = s["nations"][c]["agent"]
    old = a.pop("fleet", {})
    for f in ships:
        f.pop("formation", None)
    flags = [f for f in ships if f["name"] in tech.UNIQUE]
    if not flags:
        return
    flag = max(
        flags,
        key=lambda f: (
            f["name"] == "焚天神兵",
            f["id"] == old.get("leader"),
            f["stats"][0],
        ),
    )
    others = [f for f in ships if f["at"] == flag["at"] and f is not flag]
    others.sort(
        key=lambda f: (
            f["name"] in tech.UNIQUE,
            f["id"] not in old.get("ids", []),
            -f["hp"],
            f["id"],
        )
    )
    group = [flag, *others[:7]]
    for f in group:
        f["formation"] = flag["id"]
    a["fleet"] = dict(
        at=flag["at"],
        leader=flag["id"],
        flag=flag["name"],
        ids=[f["id"] for f in group],
        mission="集结",
    )
    return a["fleet"]


def dispatch(s, c, ships, i, j, amount, tactic):
    a = s["nations"][c]["agent"]
    wing = a.get("fleet")
    units = [f for f in ships if f["at"] == i]
    units.sort(key=lambda f: (f["name"] in tech.UNIQUE, -f["stats"][2]))
    if wing and wing["at"] == i:
        group = [next(f for f in units if f["id"] == k) for k in wing["ids"]]
        screen = [f for f in group if f["name"] not in tech.UNIQUE]
        friends = [f for f in units if f not in group]
        damaged = any(f["hp"] * 2 < 6 + 3 * f["stats"][1] for f in group)
        danger = threat(s, c, j)
        linked = s["stars"][i]["linked"] and s["stars"][i]["owner"] == c
        if damaged and linked or len(screen) < 2 or danger > amount + 1 or amount < 3:
            wing["mission"] = "维修" if damaged and linked else "待援"
            units = friends
        else:
            wing["mission"] = "出击"
            units = [
                group[0],
                *screen,
                *[f for f in group[1:] if f not in screen],
                *friends,
            ]
            tactic = "集火"
    selected = units[:amount]
    if len(selected) < 3:
        selected = [f for f in selected if f["name"] not in tech.UNIQUE]
    if not selected:
        return None, 0
    ids = ",".join(str(f["id"]) for f in selected)
    return f"进 {i} {j} {len(selected)} {ids} {tactic}", len(selected)


def destination(s, c, i, target):
    a = s["nations"][c]["agent"]
    wing = a.get("fleet")
    if not wing:
        return target
    if wing["at"] != i and len(wing["ids"]) < 4 and route(s, c, i, wing["at"]):
        return wing["at"]
    return target
