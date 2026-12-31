"""Rules for new campaigns. Terrain and aggregate influence are public, owners are not."""

import re

from games.starorbit.simulation.world import (
    active,
    can_address,
    can_upgrade_truce,
    emit,
    owned,
    pact,
    pair,
    require,
    site,
    target,
    war,
)

DEADLINE = 36
SCIENCE = "六项科技、连通至少三星且其中至少两座晶脉运转"
MECHANICS = (
    "每日限一项分支科技。晶脉连通后额外日产3晶，渗透后可破坏使其停产3天。"
    "战 国 星号可向已知敌星发起有限战争，夺取目标即停战。和约停战3天。"
    "战时可用换 国 和 矿20（索赔，可换成星号如星3、能、晶或属），对调付求即主动赔付。"
    "附属国停战4天，每天向对方缴纳矿能净产的两成。"
)
RULES = MECHANICS + (
    "第36日仍无赢家按影响力决胜，每连通星4分、运转晶脉再加4分、每分支科技2分、每有效伙伴3分。"
)
# First research grants one optional 12-point design. Further hulls can be
# acquired through design, trade or intelligence without changing the tech tree.
PROTOTYPES = {
    "激光": ("突袭舰", (5, 2, 3, 1, 1)),
    "导弹": ("长弓舰", (3, 1, 2, 4, 2)),
    "护盾": ("重盾舰", (3, 5, 1, 2, 1)),
}


def prototype_brief(s, c):
    if not planning(s) or s["nations"][c].get("branches"):
        return ""
    return "仅首次研究赠蓝图，当日可造：" + "、".join(
        branch + "→" + name + "".join(map(str, stats))
        for branch, (name, stats) in PROTOTYPES.items()
    )


DOCTRINES = (
    "远征派，善于集中优势兵力夺取咽喉",
    "实业派，重视连通、贸易与经济封锁",
    "学术派，偏好技术突破与反间谍",
    "纵横派，重视秘密合作和拆解强敌联盟",
    "游击派，偏好切断补给和佯攻",
    "海权派，偏好远程舰与机动打击",
    "守备派，倾向以堡垒和反攻击退入侵者",
    "情报派，偏好破坏对手关键产业",
)


def enabled(s):
    return s.get("ruleset", 1) >= 3


def planning(s):
    """Keep old saved decisions, including their interrupt and validation rules, reproducible."""
    return s.get("ruleset", 1) >= 4


def single_orders(s):
    return s.get("ruleset", 1) >= 7


def ports_enabled(s):
    return s.get("ruleset", 1) >= 6


def ports(s, c):
    return [
        x["id"]
        for x in s["stars"]
        if x["owner"] == c
        and x["linked"]
        and x.get("focus") == "贸易"
        and x.get("population", 1) >= 3
    ]


def commerce(s):
    return s.get("ruleset", 1) >= 5


def seed_frontiers(s, width):
    # Use one identical non-capital crossing in each rotationally symmetric sector.
    sector = s["stars"][2 : width + 1]
    crossing = max(
        sector,
        key=lambda x: (any(j > width for j in x["links"]), x["prod"][2], x["id"]),
    )["id"]
    for i, n in enumerate(s["nations"].values()):
        s["stars"][i * width + crossing]["vein"] = True
        n["doctrine"] = DOCTRINES[(s["seed"] + i) % len(DOCTRINES)]
    s.update(objectives={}, truces={}, influence={}, deadline=DEADLINE)


def running(x, day):
    return bool(x.get("vein") and x["linked"] and x.get("offline", -1) < day)


def mines(s, c):
    return [x["id"] for x in s["stars"] if x["owner"] == c and running(x, s["turn"])]


def standings(s, live):
    for c in live:
        n = s["nations"][c]
        links = sum(s["stars"][i]["linked"] for i in owned(s, c))
        s["influence"][c] = (
            4 * (links + len(mines(s, c)))
            + 2 * len(n.get("branches", []))
            + 3 * len(n.get("partners", []))
        )
    s["influence"] = {c: s["influence"][c] for c in live}


def declare(s, c, d, star):
    key = target(s, c, d)
    require(key not in s["truces"], "停战保护期内")
    i = site(s, star)
    require(
        s["nations"][c]["known"].get(str(i), {}).get("owner") == d,
        "目标必须是已知对方星系",
    )
    if planning(s) and key in s["wars"] and s["objectives"].get(c + d) == i:
        return
    war(s, c, d)
    s["objectives"][c + d] = i
    emit(
        s,
        "war",
        f"{c} 对 {d} 宣布有限战争 · 目标{s['stars'][i]['name']}",
        c,
        i,
        other=d,
        relation="索地",
    )


def cease(s, key, payer="", detail="", *, negotiated=False, protection=0):
    # The neutral zone uses the normal non-aggression rules, with a fixed expiry.
    if key in s["wars"]:
        s["wars"].remove(key)
    s["pacts"][key] = "互"
    days = 8 if negotiated and s.get('ruleset',1) >= 24 else (4 if payer else 3)
    days = max(days, protection)
    s["truces"][key] = {"until": s["turn"] + days, "payer": payer}
    for k in (key, key[::-1]):
        s["objectives"].pop(k, None)
    for f in s["ships"]:
        c = f["of"]
        if c in key and s["stars"][f["at"]]["owner"] == key.replace(c, ""):
            land = owned(s, c)
            home = s["nations"][c]["home"]
            if land:
                f["at"] = home if home in land else land[0]
    a, b = key
    emit(
        s,
        "pact",
        f"{a} 与 {b} 停战 {days} 天" + (" · " + detail if detail else ""),
        a,
        other=b,
        relation="停战",
    )


def demands(s, c, d, give, take, transfer):
    """Resolve the payment and truce on the caller's private transaction copy."""
    k = pair(c, d)
    require(k in s["wars"], "议和须处于交战状态")
    payer, recipient, item = (d, c, take) if give == "和" else (c, d, give)
    if item == "属":
        require(
            not any(payer in key and v["payer"] for key, v in s["truces"].items()),
            "已有附属关系",
        )
        cease(s, k, payer, f"{payer} 成为 {recipient} 的附属国")
    else:
        require(item[:1] in ("矿", "能", "晶", "星"), "无效的议和条件")
        transfer(s, payer, recipient, item)
        cease(s, k, detail=f"{payer} 向 {recipient} 支付{item}")


def after_battles(s):
    for sides, i in list(s["objectives"].items()):
        c, d = sides
        k = pair(c, d)
        if k not in s["wars"] or s["stars"][i]["owner"] != d:
            s["objectives"].pop(sides, None)
            if (
                k in s["wars"]
                and owned(s, d)
                and any(
                    e["kind"] == "claim"
                    and e["at"] == i
                    and e["old"] == d
                    and e["c"] == c
                    for e in s["events"]
                )
            ):
                cease(s, k, detail=f"{c} 夺取{s['stars'][i]['name']}")


def tribute(s):
    for k, terms in list(s["truces"].items()):
        payer = terms["payer"]
        if can_upgrade_truce(s, k) and pact(s, *k) == "盟":
            if terms["until"] <= s["turn"]:
                del s["truces"][k]
            continue
        if not all(active(s, c) for c in k) or pact(s, *k) != "互":
            del s["truces"][k]
            continue
        if payer and terms["until"] - s["turn"] < 4:
            other = k.replace(payer, "")
            a, b = s["nations"][payer], s["nations"][other]
            tax = []
            for j in (0, 1):
                value = min(a["bank"][j], max(0, a["income"][j] // 5))
                tax.append(value)
                a["bank"][j] -= value
                b["bank"][j] += value
                a["income"][j] -= value
                b["income"][j] += value
            emit(
                s,
                "tribute",
                f"{payer} 向 {other} 进贡 {tax[0]} 矿 {tax[1]} 能",
                payer,
                private=k,
                other=other,
            )
        if terms["until"] <= s["turn"]:
            del s["truces"][k]
            del s["pacts"][k]
            s.get("exchanges", {}).pop(k, None)
            emit(
                s,
                "pact",
                f"{k[0]} 与 {k[1]} 停战期满",
                k[0],
                other=k[1],
                relation="期满",
            )


def valid_goods(give, take):
    return (
        all(re.fullmatch(r"[矿能晶][1-9][0-9]{0,2}", k) for k in (give, take))
        and give[0] != take[0]
        and all(int(k[1:]) >= (3 if k[0] == "晶" else 8) for k in (give, take))
    )


def contacted(s, c, d):
    return can_address(s, c, d) and any(
        k["owner"] == d for k in s["nations"][c]["known"].values()
    )


def subscribe(s, c, d, give, take, oid, *, signed=False, term=3):
    """The recipient explicitly accepted both the delivery schedule and any new treaty."""
    key = target(s, c, d)
    require(
        term == 3 or (term == 12 and signed and s.get("ruleset", 1) >= 32),
        "商约期限无效",
    )
    require(valid_goods(give, take), "商约需每日互换不同资源，至少8矿、8能或3晶")
    require(key not in s.get("contracts", {}), "已有商约")
    if signed:
        from games.starorbit.simulation.world import RES

        require(can_address(s, d, c), "尚未双向接触")
        if key in s["truces"]:
            require(
                s["truces"][key]["until"] >= s["turn"] + term,
                "停战期短于商约" if term != 3 else "停战期不足三天",
            )
        require(s["age"].get("embargo", {}).get(key, 0) < s["turn"], "商约违约期")
        require(
            all(
                s["nations"][who]["bank"][RES.index(item[0])] >= int(item[1:])
                for who, item in ((c, give), (d, take))
            ),
            "首期库存不足",
        )
        if key in s["wars"]:
            cease(s, key, negotiated=True, protection=term)
    else:
        require(contacted(s, c, d), "发起商约需先发现对方星系")
        require(key not in s["wars"] and key not in s["truces"], "交战或停战保护中")
    if not pact(s, c, d):
        s["pacts"][key] = "互"
        emit(s, "pact", f"{c} 与 {d} 缔结互不侵犯条约", c, other=d, relation="互不侵犯")
    s.setdefault("contracts", {})[key] = {
        "goods": {c: give, d: take},
        "start": s["turn"],
        "offer": oid,
        **({"signed": True} if signed else {}),
        **({"term": term} if term != 3 else {}),
    }
    emit(
        s,
        "pact",
        f"{c} 与 {d} 签订{'十二' if term == 12 else '三'}日商约 · 每日{give}换{take}",
        c,
        private=key,
        other=d,
        relation="签约",
    )


def deliveries(s, record_exchange):
    """After combat and production, both legs settle or neither does. No cross-funding."""
    from games.starorbit.simulation.world import RES

    balances = {c: n["bank"][:] for c, n in s["nations"].items()}
    for key, deal in list(s.get("contracts", {}).items()):
        a, b = key
        goods = deal["goods"]
        reason = ""
        short = []
        if (
            not all(active(s, c) for c in key)
            or not pact(s, a, b)
            or key in s["wars"]
            or (key in s["truces"] and not deal.get("signed"))
            or any(
                e.get("relation") in ("退出", "毁约")
                and {e["c"], e["other"]} == set(key)
                for e in s["events"]
            )
        ):
            reason = "条约终止"
        elif short := [
            c
            for c, item in goods.items()
            if balances[c][RES.index(item[0])] < int(item[1:])
        ]:
            reason = "交割库存不足"
            if deal.get("signed"):
                reason = "、".join(short) + " 库存不足，暂停签约8日"
        if reason:
            del s["contracts"][key]
            emit(
                s,
                "pact",
                f"{a} 与 {b} 商约中止 · {reason}",
                a,
                private=key,
                other=b,
                relation="中止",
                **({"defaulters": short} if short and deal.get("signed") else {}),
            )
            continue
        for c, item in goods.items():
            index, amount = RES.index(item[0]), int(item[1:])
            balances[c][index] -= amount
            s["nations"][c]["bank"][index] -= amount
            s["nations"][key.replace(c, "")]["bank"][index] += amount
            s["nations"][c]["bank"][1] += 2
        record_exchange(s, key, goods[a], goods[b])
        if deal.get("signed") and s.get("ruleset", 1) >= 27:
            from games.starorbit.simulation import industries

            industries.process(s, a, b, goods[b])
            industries.process(s, b, a, goods[a])
        day = 1 + s["turn"] - deal["start"]
        emit(
            s,
            "trade",
            f"{a} 交付 {goods[a]}，{b} 交付 {goods[b]}",
            a,
            private=key,
            other=b,
            relation="交易",
            offer=deal["offer"],
            installment=day,
            **({"term": deal["term"]} if "term" in deal else {}),
        )
        if day > 3 and day % 3 == 0 and deal.get("term") == 12:
            for c in key:
                s["nations"][c]["research"]["points"] += 6
            emit(
                s,
                "trade",
                f"{a} 与 {b} 长期商路 · 双方研究点 +6",
                a,
                other=b,
                private=key,
                relation="商路红利",
            )
        if day >= deal.get("term", 3):
            del s["contracts"][key]
