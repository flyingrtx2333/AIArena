"""Validated orders and bilateral transactions."""

import math
import random
from copy import deepcopy

from world import (
    RES,
    Invalid,
    alliance,
    cost,
    emit,
    fleet,
    new_ship,
    numbers,
    owned,
    pair,
    require,
    site,
    target,
    war,
)


def transfer(s, c, d, token):
    src, dst = s["nations"][c], s["nations"][d]
    if token == "无":
        return
    require(len(token) > 1, "交易物格式错误")
    kind, v = token[0], token[1:]
    if kind in RES:
        j = RES.index(kind)
        amount = numbers([v], 1, 99999)[0]
        require(src["bank"][j] >= amount, "交易资源不足")
        src["bank"][j] -= amount
        dst["bank"][j] += amount
    elif kind == "星":
        i = site(s, v, c)
        require(len(owned(s, c)) > 1, "不能割让最后一星")
        s["stars"][i]["owner"] = d
        if src["home"] == i:
            src["home"] = max(owned(s, c), key=lambda j: sum(s["stars"][j]["prod"]))
        for unit in fleet(s, c, i):
            unit["at"] = src["home"]
        emit(s, "cede", f"{c} 将 {i} 星系转交 {d}", c, i, c + d)
    elif kind == "舰":
        fid = numbers([v], 1, 99999)[0]
        f = next((f for f in fleet(s, c) if f["id"] == fid), None)
        require(f, "舰船无效")
        f["of"] = d
        f["at"] = dst["home"] if dst["home"] in owned(s, d) else owned(s, d)[0]
    elif kind == "图":
        require(v in src["tech"] and v not in dst["tech"], "蓝图无效或重复")
        dst["tech"][v] = src["tech"][v][:]
    elif kind == "报":
        i = str(site(s, v))
        require(i in src["known"], "没有该星情报")
        if dst["known"].get(i, {}).get("turn", -1) <= src["known"][i]["turn"]:
            dst["known"][i] = deepcopy(src["known"][i])
            dst["known"][i]["source"] = c
    else:
        raise Invalid("未知交易物")


def diplomacy(s, orders, offers):
    proposed = set()
    blocked = set()
    accepted = []
    for c, seq in orders.items():
        for line in seq:
            op, *a = line.split()
            if op not in ["盟", "解", "战", "和", "收"]:
                continue
            try:
                require(len(a) == 1, "外交参数不符")
                d = a[0]
                if op == "收":
                    require(d in offers and offers[d][1] == c, "无此报价")
                    if d not in accepted:
                        accepted.append(d)
                else:
                    key = target(s, c, d)
                    if op == "解":
                        blocked.add(key)
                        if key in s["allies"]:
                            s["allies"].remove(key)
                            s["streak"].pop(key, None)
                            emit(
                                s,
                                "pact",
                                f"{c} 主动退出与 {d} 的联盟",
                                c,
                                other=d,
                                relation="退出",
                            )
                    elif op == "战":
                        blocked.add(key)
                        war(s, c, d)
                    else:
                        proposed.add((op, c, d))
            except Invalid as e:
                emit(s, "invalid", f"{line} · {e}", c, private=c)
    # Conflicting proposals use seed-based priority independent of request order.
    rng = random.Random(s["seed"] + s["turn"] * 997)
    accepted.sort()
    rng.shuffle(accepted)
    for oid in accepted:
        c, d, give, take = offers[oid]
        try:
            k = target(s, c, d)
            if give == take and give in ["盟", "和"]:
                proposed.update([(give, c, d), (give, d, c)])
                continue
            require(give != take, "交易物相同")
            copy = deepcopy(s)
            transfer(deepcopy(s), d, c, take)
            transfer(copy, c, d, give)
            transfer(copy, d, c, take)
            s.update(copy)
            emit(
                s,
                "trade",
                f"{c} 交付 {give}，{d} 交付 {take}",
                c,
                private=k,
                offer=oid,
                other=d,
                relation="交易",
            )
        except Invalid as e:
            emit(s, "invalid", f"交易 {oid} 失败 · {e}", c, private=c + d)
    pairs = sorted(
        {(op, pair(c, d)) for op, c, d in proposed if (op, d, c) in proposed}
    )
    rng.shuffle(pairs)
    for op, k in pairs:
        c, d = k
        if k in blocked:
            continue
        if op == "和" and k in s["wars"]:
            s["wars"].remove(k)
            emit(s, "pact", f"{c} 与 {d} 停战", c, other=d, relation="停战")
        if op == "盟" and k not in s["allies"]:
            if alliance(s, c) or alliance(s, d):
                emit(s, "invalid", f"{c} 与 {d} 结盟失败，已有盟友", c, private=k)
                continue
            if k in s["wars"]:
                s["wars"].remove(k)
            s["allies"].append(k)
            emit(s, "pact", f"{c} 与 {d} 缔结正式联盟", c, other=d, relation="结盟")


def issue(s, c, line, moving):
    op, *a = line.split()
    if op in ["盟", "解", "战", "和", "收", "待"]:
        return
    n = s["nations"][c]

    def count(*choices):
        require(len(a) in choices, "参数数量不符")

    if op == "进":
        count(3)
        i = site(s, a[0])
        j = site(s, a[1])
        num = numbers(a[2:], 1)[0]
        require(j in s["stars"][i]["links"], "航道不相连")
        ships = [f for f in fleet(s, c, i) if f["id"] not in moving]
        require(num <= len(ships), f"{i}星仅余{len(ships)}艘待命")
        ships.sort(key=lambda f: -f["stats"][2])
        chosen = ships[:num]
        cost(n, [0, sum(max(1, 4 - f["stats"][2]) for f in chosen), 0])
        for f in chosen:
            moving[f["id"]] = j
        emit(s, "move", f"{c} 派 {num} 艘舰艇从 {i} 驶向 {j}", c, j, src=i, num=num)
    elif op == "造":
        count(2, 3)
        i = site(s, a[0], c)
        num = numbers(a[1:2], 1, 12)[0]
        name = a[2] if len(a) > 2 else "标准"
        require(name in n["tech"], "没有该蓝图")
        stats = n["tech"][name]
        v = sum(stats)
        cost(n, [v * num, 2 * num, max(0, v - 10) * num])
        for _ in range(num):
            new_ship(s, c, i, name, stats)
        emit(s, "build", f"{c} 在 {i} 建造 {num} 艘「{name}」", c, i, c)
    elif op == "研":
        count(4, 6)
        name = a[0]
        require(name not in n["tech"] and len(name) <= 12, "蓝图重名或过长")
        stats = numbers(a[1:], 1, 5)
        if len(stats) == 3:
            stats.extend([1, 1])
        v = sum(stats)
        cost(n, [v, 2 * v, math.ceil(v * v / 24)])
        n["tech"][name] = stats
        emit(
            s,
            "tech",
            f"{c} 研发「{name}」· 攻防速距探 " + "/".join(map(str, stats)),
            c,
            private=c,
        )
    elif op == "建":
        count(5)
        i = site(s, a[0], c)
        x = s["stars"][i]
        stats = numbers(a[2:], 0, 5)
        v = sum(stats)
        require(0 < v and len(a[1]) <= 12, "设施参数无效")
        cost(n, [3 * v, 2 * v, math.ceil(v * v / 24)])
        x["works"].append({"name": a[1], "stats": stats})
        x["guard"] += stats[2] * 4
        emit(s, "build", f"{c} 在 {i} 建成「{a[1]}」", c, i, c)
    elif op == "探":
        count(1)
        i = site(s, a[0])
        cost(n, [0, 3, 1])
        n["scans"].append(i)
        emit(s, "scan", f"{c} 侦察 {i} 星系", c, i, c)
    else:
        raise Invalid("无法执行的指令")
