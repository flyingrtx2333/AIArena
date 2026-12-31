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
    "泰坦": ([9, 9, 1, 4, 2], 24, 6),
}


def level(n, path):
    return len(n["research"]["tree"][path])


def knows(n, doctrine):
    return doctrine in n["research"]["perks"]


def advance(s, c, points):
    n = s["nations"][c]
    r, a = n["research"], n["agent"]
    r["points"] += points
    # A strategic research priority buys two levels, then the labs fill gaps.
    paths = [p for p in TREE if level(n, p) < 6]
    if not paths:
        return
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

    path = min(paths, key=rank)
    depth = level(n, path)
    price = 10 + 4 * depth + r["count"] // 4
    r.update(next=path, price=price)
    if r["points"] < price or n["bank"][2] < 2 + depth:
        return
    n["bank"][2] -= 2 + depth
    r["points"] -= price
    # An explicit preference takes precedence over the national posture.
    fork = a.get("fork", "甲" if a["policy"] in ("远征", "开拓", "科研") else "乙")
    name = TREE[path][depth + int(depth == 5 and fork == "乙")]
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
    if knows(n, "蜂群船坞"):
        ingot = max(1, ingot * 2 // 3)
    if n["civil"]["kind"] == "虚空":
        ingot = max(1, ingot - 1)
    return stats, ingot, rare


def available(n):
    limit = min(5, max(1, level(n, "舰工"))) + int(knows(n, "泰坦工程"))
    return list(HULLS)[:limit]


def construct(s, c, i, hull):
    n = s["nations"][c]
    i = site(s, i, c)
    require(s["stars"][i]["linked"], "船厂断供")
    require(hull in available(n), "尚未掌握舰体技术")
    require(campaign.navy(s, c)["room"] > 0, "运力不足")
    require(
        hull != "泰坦" or not any(f["name"] == hull for f in fleet(s, c)), "旗舰已服役"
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
