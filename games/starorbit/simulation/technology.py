"""Civilization research and ship construction. A blueprint is frozen when built."""

from games.starorbit.simulation.world import emit, new_ship, fleet, require, site, cost
from games.starorbit.simulation import campaign

# Five sequential discoveries, then a permanent choice of one of two doctrines.
TREE = {
    "舰工": "模块龙骨 驱逐框架 巡洋船台 战列干坞 舰载机库 泰坦工程 蜂群船坞",
    "火控": "相干光束 穿甲弹芯 导引阵列 热沉网络 同步瞄准 重力炮 追猎矩阵",
    "防护": "隔舱 复合陶瓷 偏转场 反应装甲 磁流护罩 相位壁垒 逆向工程",
    "电子": "频谱侦听 宽带干扰 诱饵列阵 无源雷达 量子链路 静默舰队 先知阵列",
    "动力": "离子帆 变推引擎 聚变炉 矢量喷口 曲率泡 瞬跃 喷流回收",
    "工业": "真空冶炼 轨道吊装 分子熔炉 晶体合成 自动船厂 星环铸造 纳米复原",
    "生态": "藻类农场 循环水网 适应腺体 封闭穹顶 生态调谐 人工摇篮 迁徙船团",
    "商贸": "自由港 货运保险 星际清算 无人驳船 信标网络 星际银行 武装商队",
    "社会": "自治市民法 多语教育 劳资公约 议会改革 殖民宪章 多族共治 战时内阁",
    "遗产": "星图复原 古语译码 引力考古 奇点测量 超导回路 恒星采集器 深空避难所",
}
TREE = {key: row.split() for key, row in TREE.items()}
# The old six combat competencies are milestones, not the new research tree.
FOUNDATIONS = {
    "火控": "激光",
    "舰工": "导弹",
    "防护": "护盾",
    "电子": "隐身",
    "工业": "航母",
    "动力": "跃迁",
}
HULLS = {
    # hull statistics, alloys, rare elements
    "护卫舰": ([3, 2, 5, 1, 2], 2, 0),
    "驱逐舰": ([4, 3, 4, 2, 2], 4, 0),
    "巡洋舰": ([5, 4, 3, 3, 2], 6, 1),
    "战列舰": ([7, 6, 1, 3, 1], 11, 2),
    "航母": ([5, 5, 2, 5, 3], 13, 3),
    "无畏舰": ([8, 8, 2, 2, 2], 16, 3),
    "天启": ([8, 5, 2, 5, 4], 20, 5),
    "蜂巢母舰": ([6, 7, 2, 5, 4], 24, 6),
    "泰坦": ([9, 9, 1, 4, 2], 24, 6),
    "焚天神兵": ([13, 10, 1, 6, 4], 42, 12),
}

# Projects use the regular laboratory queue. The council's six foundations and
# the mutually exclusive engineering doctrines remain separate from these.
PROJECTS = {
    "无畏舰": dict(needs={"舰工": 4, "防护": 3, "工业": 2}, points=24, crystals=6),
    "天启": dict(needs={"舰工": 4, "火控": 4, "电子": 3}, points=36, crystals=9),
    "焚天神兵": dict(
        needs={"舰工": 6, "动力": 4, "遗产": 3}, prior="天启", points=72, crystals=18
    ),
}
DOCTRINES = {"泰坦": "泰坦工程", "蜂巢母舰": "蜂群船坞"}
STANDARD = ("护卫舰", "驱逐舰", "巡洋舰", "战列舰", "航母")
UNIQUE = {*DOCTRINES, "天启", "焚天神兵"}
ARMAMENT = {
    "天启": "天启脉冲炮",
    "泰坦": "裂界重炮",
    "蜂巢母舰": "蜂群机翼",
    "焚天神兵": "焚天光矛",
}


def level(n, path):
    return len(n["research"]["tree"][path])


def knows(n, doctrine):
    return doctrine in n["research"]["perks"]


def pending_requirements(n, hull):
    """Resolve shared research prerequisites without bypassing a locked doctrine."""
    spec = PROJECTS[hull]
    prior = spec.get("prior")
    if prior and prior not in n["research"]["projects"]:
        return pending_requirements(n, prior)
    missing = [p for p, rank in spec["needs"].items() if level(n, p) < rank]
    return min(missing, key=lambda p: level(n, p), default=hull)


def next_research(n):
    r, a = n["research"], n["agent"]
    paths = [p for p in TREE if level(n, p) < 6]
    if "projects" in r:
        remaining = [k for k in PROJECTS if k not in r["projects"]]
        goal = a.get("project")
        if goal in remaining:
            return pending_requirements(n, goal)
        for hull in remaining:
            if pending_requirements(n, hull) == hull:
                return hull
    if not paths:
        return None
    priority = a["school"]
    rotation = list(TREE)
    rotation = rotation[r["count"] % len(TREE) :] + rotation[: r["count"] % len(TREE)]

    def rank(p):
        return (
            level(n, p)
            - 2 * (p == priority)
            - (p == n["civil"]["aptitude"])
            - (p == "舰工"),
            rotation.index(p),
        )

    return min(paths, key=rank)


def level_price(depth, discoveries):
    return 10 + 4 * depth + discoveries // 4, 2 + depth


def price(n, path):
    if path in PROJECTS:
        spec = PROJECTS[path]
        return spec["points"], spec["crystals"]
    return level_price(level(n, path), n["research"]["count"])


def doctrine_choice(n):
    agent = n["agent"]
    return (agent.get("fork") or agent.get("strategy", {}).get("preferredFork")
            or ("甲" if agent["policy"] in ("远征", "开拓", "科研") else "乙"))


def advance(s, c, points):
    n = s["nations"][c]
    r, a = n["research"], n["agent"]
    r["points"] += points
    path = next_research(n)
    if not path:
        from .epochs import frontier_research
        frontier_research(s,c)
        return
    required, crystals = price(n, path)
    r.update(next=path, price=required)
    if r["points"] < required or n["bank"][2] < crystals:
        return
    n["bank"][2] -= crystals
    r["points"] -= required
    if path in PROJECTS:
        r["projects"].append(path)
        if a.get("project") == path:
            a.pop("project")
            if path in UNIQUE:
                a["commission"] = dict(hull=path, until=s["turn"] + 24)
        r["last"] = path
        r.pop("next", None)
        emit(s, "tech", f"{c} · 专项研究完成「{path}」", c, private=c, discovery=path)
        return
    depth = level(n, path)
    # An explicit preference takes precedence over the national posture.
    name = TREE[path][depth + int(depth == 5 and doctrine_choice(n) == "乙")]
    if depth == 5:
        r["perks"].append(name)
    r["tree"][path].append(name)
    r["count"] += 1
    r["last"] = name
    r.pop("next", None)
    if path in FOUNDATIONS and depth == 1:
        n.setdefault("branches", []).append(FOUNDATIONS[path])
    emit(s, "tech", f"{c} · {path}研究完成「{name}」", c, private=c, discovery=name)


def design(n, hull):
    stats, ingot, rare = HULLS[hull]
    stats = list(stats)
    guns, plate, engines = (level(n, p) for p in ("火控", "防护", "动力"))
    stats[0] += guns // 2 + knows(n, "重力炮")
    stats[1] += plate // 2 + 2 * knows(n, "相位壁垒")
    stats[2] += engines // 2 + knows(n, "瞬跃")
    stats[3] += int(guns >= 3)
    stats[4] += level(n, "电子") // 2 + 2 * knows(n, "先知阵列")
    from math import isqrt
    stats[0]+=isqrt(max(0,n["research"].get("cycles",0)-6))
    if "维度跃迁" in n["research"].get("wonders",[]):stats[2]+=1
    if knows(n, "蜂群船坞"):
        ingot = max(1, ingot * 2 // 3)
    if n["civil"]["kind"] == "虚空":
        ingot = max(1, ingot - 1)
    return stats, ingot, rare


def available(n):
    ordinary = STANDARD[: max(1, level(n, "舰工"))]
    if "projects" not in n["research"]:
        return list(ordinary) + (["泰坦"] if knows(n, "泰坦工程") else [])
    unlocked = set(ordinary) | set(n["research"]["projects"])
    unlocked.update(hull for hull, perk in DOCTRINES.items() if knows(n, perk))
    return [hull for hull in HULLS if hull in unlocked]


def route_cost(n, hull, catalog):
    """Minimum bill for the outstanding work, including shared prerequisites once."""
    spec = catalog[hull]
    if spec.get("doctrine") and level(n, "舰工") == 6:
        return None
    needs = dict(spec["needs"])
    points = crystals = projects = 0
    while hull in PROJECTS and hull not in n["research"].get("projects", ()):
        item = catalog[hull]
        projects += 1
        points += item["points"]
        crystals += item["crystals"]
        for path, rank in item["needs"].items():
            needs[path] = max(rank, needs.get(path, 0))
        hull = item.get("prior")
    # The global surcharge depends on the number of basic discoveries, not
    # their ordering. Completing a project does not raise that surcharge.
    basics = 0
    for path, rank in needs.items():
        for depth in range(level(n, path), rank):
            research, crystal = level_price(depth, n["research"]["count"] + basics)
            basics += 1
            points += research
            crystals += crystal
    return (projects + basics, points, crystals) if projects + basics else None


def shipyard(s):
    """Read-only projections for the viewer, never part of a save or AI prompt."""
    catalog = {}
    for hull in HULLS:
        if hull in PROJECTS:
            item = PROJECTS[hull]
        elif hull in DOCTRINES:
            item = {"doctrine": DOCTRINES[hull], "needs": {"舰工": 6}}
        else:
            rank = STANDARD.index(hull)
            item = {"needs": {"舰工": rank + 1} if rank else {}}
        catalog[hull] = dict(item, unique=hull in UNIQUE, weapon=ARMAMENT.get(hull))
    yards = {}
    for c, n in s["nations"].items():
        path = next_research(n)
        unlocked = available(n)
        extra=n["research"].get("cycles") if not path else None
        yards[c] = dict(
            next=path or ("前沿研究" if extra is not None else None),
            fork=doctrine_choice(n),
            cost=price(n, path) if path else ((80+20*extra,12+2*int(extra**.5)) if extra is not None else None),
            available=unlocked,
            routes={
                hull: bill
                for hull in HULLS
                if s["ruleset"] >= 29
                and hull not in unlocked
                and (bill := route_cost(n, hull, catalog))
            },
            designs={k: design(n, k) for k in HULLS},
        )
    return dict(catalog=catalog, yards=yards)


def construct(s, c, i, hull):
    n = s["nations"][c]
    i = site(s, i, c)
    require(s["stars"][i]["linked"], "船厂断供")
    require(hull in available(n), "尚未掌握舰体技术")
    require(campaign.navy(s, c)["room"] > 0, "运力不足")
    require(
        hull not in UNIQUE or not any(f["name"] == hull for f in fleet(s, c)),
        "旗舰已服役",
    )
    stats, ingot, rare = design(n, hull)
    stores = n["economy"]
    require(stores["alloy"] >= ingot and stores["rare"] >= rare, "船坞原料不足")
    cost(n, [sum(stats) // 2, 3, 0])
    stores["alloy"] -= ingot
    stores["rare"] -= rare
    n["tech"][hull] = stats
    new_ship(s, c, i, hull, stats)
    ship = s["ships"][-1]
    ship["weapon"] = n["agent"]["weapon"]
    if s["ruleset"] >= 29:
        ship["weapon"] = ARMAMENT.get(hull, ship["weapon"])
        if n["agent"].get("commission", {}).get("hull") == hull:
            n["agent"].pop("commission")
    ship["plating"] = n["agent"]["plating"]
    ship["jam"] = level(n, "电子") // 2 + knows(n, "静默舰队")
    emit(
        s,
        "build",
        f"{c} 交付{hull} · {ship['weapon']} / {ship['plating']}",
        c,
        i,
        hull=hull,
    )


def salvo(shooter, target, distance, power, armour):
    """V29 capital armaments trade sustained fire for specific firing windows."""
    weapon = shooter.get("weapon")
    cooldown = 8
    if weapon == "天启脉冲炮":
        power += 4 if target.get("plating") == "力场" else 1
    elif weapon == "裂界重炮":
        armour = max(0, armour - 2)
        power += 3 if not target["id"] else 0
    elif weapon == "蜂群机翼":
        cooldown = 5
        if target["stats"][2] >= 4:
            power += 2
    elif weapon == "焚天光矛":
        cooldown = 12
        if distance > 6:
            power += 7
            armour = 0
        else:
            power -= 4
    if target.get("ship") == "无畏舰" and distance > 6:
        power -= 2
    return max(1, power - armour), cooldown


def strike(shooter, target, nation, distance):
    """Return a bounded modifier; fighters and electronic warfare counter range."""
    weapon = shooter.get("weapon")
    plating = target.get("plating")
    bonus = int((weapon, plating) in (("光束", "装甲"), ("动能", "力场")))
    if weapon == "鱼雷":
        bonus += 2 if target["stats"][1] >= 5 else -1
    if shooter.get("ship") == "驱逐舰" and target.get("ship") in ("航母", "护卫舰"):
        bonus += 1
    if distance > 6 and target.get("jam", 0) > shooter["stats"][4] // 2:
        bonus -= 2
    if knows(nation, "追猎矩阵") and target["stats"][2] >= 4:
        bonus += 2
    if nation["civil"]["kind"] == "意识" and distance > 6:
        bonus += 1
    return bonus
