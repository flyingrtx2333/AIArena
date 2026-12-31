"""Validated orders and bilateral transactions."""

import math
import random
from copy import deepcopy

from games.starorbit.simulation import campaign, frontier
from games.starorbit.simulation.world import (
    RES,
    TREATIES,
    Invalid,
    active,
    alliance,
    can_upgrade_truce,
    cost,
    emit,
    federation_rules,
    fleet,
    new_ship,
    numbers,
    owned,
    pair,
    require,
    site,
    target,
    war,
    withdraw,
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
        f.pop("tactic", None)
        f.pop("orbit", None)
        f.pop("wing", None)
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
    protected = set(s.get("truces", {})) if frontier.enabled(s) else set()
    blocked = set(protected)
    accepted = []
    contracts = []
    leagues = {}
    for c, seq in orders.items():
        for line in seq:
            op, *a = line.split()
            if op == "联":
                if federation_rules(s):
                    emit(s, "invalid", "联邦限两个成员，须双方同意盟约", c, private=c)
                    continue
                peers = "".join(a)
                if (
                    len(a) == 1
                    and 2 <= len(peers) < len(s["nations"]) - 1
                    and c not in peers
                    and len(set(peers)) == len(peers)
                    and all(active(s, d) for d in peers)
                ):
                    leagues.setdefault("".join(sorted(c + peers)), set()).add(c)
                else:
                    emit(s, "invalid", "多国联盟须至少三国且不可包含全场", c, private=c)
                continue
            if op not in TREATIES and op not in ("解", "战", "收"):
                continue
            try:
                if op == "战" and len(a) == 2 and frontier.enabled(s):
                    frontier.declare(s, c, *a)
                    blocked.add(pair(c, a[0]))
                    continue
                require(len(a) == 1, "外交参数不符")
                d = a[0]
                if op == "收":
                    require(d in offers and offers[d][1] == c, "无此报价")
                    if d not in accepted:
                        accepted.append(d)
                else:
                    key = target(s, c, d)
                    if op != "盟" or not can_upgrade_truce(s, key):
                        require(key not in protected, "停战保护期内")
                    if op == "解":
                        blocked.add(key)
                        withdraw(s, c, d)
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
            if frontier.commerce(s) and give.startswith("商") and take.startswith("商"):
                require(k not in blocked, "商约与宣战、解约或停战冲突")
                contracts.append((c, d, give[1:], take[1:], oid))
                continue
            if give == take and give in TREATIES:
                proposed.update([(give, c, d), (give, d, c)])
                continue
            require(give != take, "交易物相同")
            copy = deepcopy(s)
            if frontier.enabled(s) and "和" in (give, take):
                require(k not in blocked, "交战指令与议和冲突")
                frontier.demands(copy, c, d, give, take, transfer)
                s.update(copy)
                blocked.add(k)
                continue
            transfer(deepcopy(s), d, c, take)
            transfer(copy, c, d, give)
            transfer(copy, d, c, take)
            s.update(copy)
            campaign.record_exchange(s, k, give, take)
            emit(
                s,
                "trade",
                f"{c} 交付 {give}，{d} 交付 {take}",
                c,
                private=k,
                offer=oid,
                other=d,
                relation="交易",
                donor=c if take == "无" else d if give == "无" else None,
            )
        except Invalid as e:
            emit(s, "invalid", f"交易 {oid} 失败 · {e}", c, private=c + d)
    for block, supporters in sorted(leagues.items()):
        keys = {pair(a, b) for a in block for b in block if a < b}
        if (
            set(block) != supporters
            or keys & blocked
            or any(set(alliance(s, c) or "") - set(block) for c in block)
        ):
            continue
        for g in list(s["allies"]):
            if set(g) <= set(block):
                s["allies"].remove(g)
        for k in keys:
            s.get("pacts", {}).pop(k, None)
            if k in s["wars"]:
                s["wars"].remove(k)
        s["allies"].append(block)
        emit(s, "pact", f"{block} 组建多国联盟", block[0], participants=list(block))
    pairs = sorted(
        {(op, pair(c, d)) for op, c, d in proposed if (op, d, c) in proposed}
    )
    rng.shuffle(pairs)
    for op, k in pairs:
        c, d = k
        if k in blocked and not (op == "盟" and can_upgrade_truce(s, k)):
            continue
        if op == "和" and k in s["wars"]:
            if frontier.enabled(s):
                frontier.cease(s, k, negotiated=True)
                blocked.add(k)
                continue
            s["wars"].remove(k)
            emit(s, "pact", f"{c} 与 {d} 停战", c, other=d, relation="停战")
        if op in ("互", "通", "密") and d not in (alliance(s, c) or ""):
            if k in s["wars"]:
                s["wars"].remove(k)
            if s.setdefault("pacts", {}).get(k) != op:
                s["pacts"][k] = op
                emit(
                    s,
                    "pact",
                    f"{c} 与 {d} 缔结{TREATIES[op]}",
                    c,
                    private=k if op == "密" else "",
                    other=d,
                    relation=TREATIES[op],
                )
        if op == "盟" and d not in (alliance(s, c) or ""):
            if federation_rules(s) and not any(active(s, p) and p not in k for p in s["nations"]):
                emit(s, "invalid", "最后两个帝国不能合并为联邦", c, private=k)
                continue
            if alliance(s, c) or alliance(s, d):
                emit(s, "invalid", f"{c} 与 {d} 结盟失败，已有盟友", c, private=k)
                continue
            if k in s["wars"]:
                s["wars"].remove(k)
            s.get("pacts", {}).pop(k, None)
            s["allies"].append(k)
            label = "组建联邦" if federation_rules(s) else "缔结正式联盟"
            if s.get("ruleset", 1) >= 34 and "age" in s:
                label += " · 共同防御生效"
            emit(s, "pact", f"{c} 与 {d} {label}", c, other=d, relation="结盟")

    for c, d, give, take, oid in contracts:
        try:
            frontier.subscribe(s, c, d, give, take, oid)
        except Invalid as e:
            emit(s, "invalid", f"商约 {oid} 失败 · {e}", c, private=c + d)


def issue(s, c, line, moving):
    op, *a = line.split()
    if op in TREATIES or op in ("联", "解", "战", "收", "待"):
        return
    n = s["nations"][c]

    def count(*choices):
        require(len(a) in choices, "参数数量不符")

    if op == "船" and "age" in s:
        from games.starorbit.simulation.technology import construct
        count(2)
        construct(s, c, *a)
    elif op in ("进", "调"):
        campaign.dispatch(s, c, op, a, moving)
    elif op == "守" and s.get("ruleset", 1) >= 8:
        count(2)
        i = site(s, a[0])
        ships = [f for f in fleet(s, c, i) if f["id"] not in moving]
        require(ships and a[1] in campaign.TACTICS, "没有待命舰船或战术无效")
        for f in ships:
            f["tactic"] = a[1]
        emit(s, "command", f"{c} 驻守 {i} 星 · {len(ships)} 艘 · {a[1]}", c, i, c)
    elif op in campaign.SPECIAL:
        campaign.policy(s, c, op, a, moving)
    elif op == "造":
        if s.get("ruleset", 1) >= 29:
            from games.starorbit.simulation.technology import HULLS

            require(len(a) < 3 or a[2] not in HULLS, "文明舰体须由船厂交付")
        count(2, 3)
        i = site(s, a[0], c)
        num = numbers(a[1:2], 1, 12)[0]
        name = a[2] if len(a) > 2 else "标准"
        require(name in n["tech"], "没有该蓝图")
        stats = n["tech"][name]
        v = sum(stats)
        if campaign.modern(s):
            quota = campaign.navy(s, c)
            require(
                num <= quota["room"], f"舰队运力不足，今日最多增建{quota['room']}艘"
            )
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
