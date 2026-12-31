"""Persistent fleet commands, colony development and empire-wide policies."""

import random
from collections import Counter
from math import ceil

from games.starorbit.simulation import frontier
from games.starorbit.simulation.world import (
    active,
    array_unlocked,
    can_address,
    cost,
    emit,
    federation_rules,
    fleet,
    numbers,
    owned,
    pact,
    require,
    research_levels,
    site,
)

BRANCHES = {
    "激光": "",
    "导弹": "",
    "护盾": "",
    "隐身": "激光",
    "航母": "导弹",
    "跃迁": "护盾",
}
FOCUS = {"工业": 0, "贸易": 1, "科研": 2, "民生": None}
TACTICS = ("突击", "集火", "防御", "侦察", "撤退")
MISSIONS = ("渗透", "反谍", "破坏", "窃取", "误导")
POLICIES = ("制裁", "救援", "科研共享", "弃权")
DIPLOMACY = (
    "议会只决定政策，不能推举胜者。外交胜利须至少三国存续、本国无战争并连续三天独占有效伙伴数第一，"
    "伙伴须覆盖开局其他帝国的三分之二（向上取整）。需要有效条约和近十天内至少两个不同日期的双向实质交易，"
    "双方每次交换不同资源，每方至少8矿、8能或3晶，舰、蓝图、星系也算，赠送和情报不算。解约后重算。"
)
SPECIAL = ("编", "调", "科", "治", "谍", "议")
RULES = (
    "编 队名 战术 舰号列表(逗号分隔，同星)；调 队名 相邻星。战术只写突击/集火/防御/侦察/撤退(半血回邻星)。"
    "科 分支(激光近攻→隐身避远射、导弹射程→航母远攻、护盾减伤→跃迁省能，初级8矿6能6晶，高级双倍)；治 星号 工业/贸易/科研/民生(6矿4能)。"
    "谍 星号 渗透/反谍/破坏/窃取/误导(5能2晶，先渗透敌星，反谍限己星)。"
    "议 制裁/救援 国 或 议 科研共享/弃权，多数通过。"
)


def squad(s, c, name, tactic, ids, moving):
    require(0 < len(name) <= 10 and tactic in TACTICS, "队名或战术无效")
    chosen = numbers(ids.split(","), 1, 99999)
    units = [f for f in fleet(s, c) if f["id"] in chosen and f["id"] not in moving]
    require(
        len(units) == len(chosen) and len({f["at"] for f in units}) == 1,
        "请指定同星待命且不重复的己方舰号",
    )
    for f in fleet(s, c):
        if f.get("wing") == name:
            f.pop("wing")
            f.pop("tactic", None)
    for f in units:
        f.update(wing=name, tactic=tactic)
    emit(
        s,
        "command",
        f"{c} 编成「{name}」 · {len(units)} 艘 · {tactic}",
        c,
        units[0]["at"],
        c,
    )


def dispatch_cost(n, ship):
    return max(1, 4 - ship["stats"][2] - int("跃迁" in n.get("branches", [])))


def priority(ship):
    return (bool(ship.get("wing")), -ship["stats"][2])


def dispatch(s, c, op, args, moving):
    n = s["nations"][c]
    tactic = None
    if modern(s) and op == "进" and args and args[-1] in TACTICS:
        tactic = args[-1]
        args = args[:-1]
    if op == "调":
        require(len(args) == 2, "参数数量不符")
        ships = [f for f in fleet(s, c) if f.get("wing") == args[0]]
        require(ships and len({f["at"] for f in ships}) == 1, "舰队不存在或已分散")
        require(not any(f["id"] in moving for f in ships), "舰队已出发")
        i = ships[0]["at"]
    else:
        require(len(args) in (3, 4), "参数数量不符")
        i = site(s, args[0])
        num = numbers(args[2:3], 1)[0]
        available = [f for f in fleet(s, c, i) if f["id"] not in moving]
        if len(args) == 4:
            ids = numbers(args[3].split(","), 1, max(99999,s["serial"]))
            ships = [f for f in available if f["id"] in ids]
            require(
                len(ships) == num == len(ids),
                f"{i}星需{num}个不同舰号，可用{[f['id'] for f in available]}，也可省略ship_ids",
            )
        else:
            require(num <= len(available), f"{i}星仅余{len(available)}艘待命")
            ships = sorted(available, key=priority)[:num]
    j = site(s, args[1])
    require(j in s["stars"][i]["links"], "航道不相连")
    owner = s["stars"][j]["owner"]
    require(
        not owner or pact(s, c, owner) != "互", "互不侵犯条约禁止入境，须先解约或宣战"
    )
    cost(n, [0, sum(dispatch_cost(n, f) for f in ships), 0])
    if tactic:
        for f in ships:
            f["tactic"] = tactic
    moving.update({f["id"]: j for f in ships})
    label = f"「{args[0]}」" if op == "调" else ""
    emit(
        s,
        "move",
        f"{c} 派{label} {len(ships)} 艘舰艇从 {i} 驶向 {j}",
        c,
        j,
        src=i,
        num=len(ships),
        ship_ids=[f["id"] for f in ships],
    )


def policy(s, c, op, args, moving):
    n = s["nations"][c]
    if op == "编":
        require(len(args) == 3, "参数数量不符")
        squad(s, c, *args, moving)
    elif op == "科":
        require(len(args) == 1 and args[0] in BRANCHES, "科技分支无效")
        path = args[0]
        prev = BRANCHES[path]
        unlocked = n.get("branches", [])
        require(
            path not in unlocked and (not prev or prev in unlocked),
            "重复科技或缺少前置科技",
        )
        if frontier.enabled(s):
            require(n.get("research_day") != s["turn"], "每日仅可研发一项分支科技")
        cost(n, research_price(s, n, path))
        if frontier.enabled(s):
            n["research_day"] = s["turn"]
        bonus = ""
        if frontier.planning(s) and not unlocked:
            name, stats = frontier.PROTOTYPES[path]
            # A gifted or custom blueprint may already use the same name.
            title = name
            suffix = 1
            while title in n["tech"] and n["tech"][title] != list(stats):
                suffix += 1
                title = f"{name}{suffix}"
            n["tech"][title] = list(stats)
            n["prototype"] = title
            bonus = f" · 解锁{title}蓝图"
        n.setdefault("branches", []).append(path)
        emit(s, "tech", f"{c} 完成研究 · {path}{bonus}", c, private=c)
    elif op == "治":
        require(len(args) == 2 and args[1] in FOCUS, "殖民方向无效")
        i = site(s, args[0], c)
        st = s["stars"][i]
        require(st.get("focus") != args[1], "殖民地已采用该政策")
        cost(n, [6, 4, 0])
        st.update(
            focus=args[1],
            population=st.get("population", 1),
            morale=st.get("morale", 70),
        )
        emit(s, "colony", f"{c} 将{st['name']}规划为{args[1]}殖民地", c, i, c)
    elif op == "谍":
        require(len(args) == 2 and args[1] in MISSIONS, "情报任务无效")
        i = site(s, args[0])
        task = args[1]
        if task == "反谍":
            site(s, args[0], c)
        else:
            known = n["known"].get(str(i), {})
            require(known.get("owner") and known["owner"] != c, "需指定已知敌方星系")
            require(task == "渗透" or str(i) in n.get("agents", {}), "需先渗透")
        require(
            not any(t[:2] == (c, i) for t in s.get("_missions", [])), "每星每日限一次"
        )
        cost(n, [0, 5, 2])
        s.setdefault("_missions", []).append((c, i, task))
    elif op == "议":
        allowed = POLICIES if modern(s) else (*POLICIES, "推举")
        require(args and args[0] in allowed, "无效议案，议会不能指定胜者")
        if args[0] == "弃权":
            require(len(args) == 1, "弃权无需指定对象")
            s.setdefault("council", {}).setdefault("ballots", {}).pop(c, None)
            return
        if args[0] == "科研共享":
            require(len(args) == 1, "科研共享无需指定对象")
        else:
            require(len(args) == 2 and active(s, args[1]), "缺少有效议案对象")
            require(args[1] == c or can_address(s, c, args[1]), "尚未接触该国，不能定向提案")
        s.setdefault("council", {}).setdefault("ballots", {})[c] = " ".join(args)


def intelligence(s):
    missions = s.pop("_missions", [])
    # Resolve defensive sweeps first, without sharing rival orders during preflight.
    for c, i, task in sorted(missions, key=lambda t: t[2] != "反谍"):
        x = s["stars"][i]
        d = x["owner"]
        n = s["nations"][c]
        agents = n.setdefault("agents", {})
        key = str(i)
        result = "行动失败"
        if task == "反谍":
            x["security"] = s["turn"] + 2
            for other in s["nations"].values():
                other.get("agents", {}).pop(key, None)
            result = "已清查并设防三日"
        elif d and d != c and x.get("security", -1) < s["turn"]:
            if task == "渗透":
                agents[key] = d
                n["scans"].append(i)
                result = "情报网建立"
            elif agents.pop(key, None) == d:
                rival = s["nations"][d]
                if task=="破坏" and s.get("ruleset",1)>=30 and any(f["name"]=="焚天神兵" for f in fleet(s,d,i)):
                    for f in fleet(s,d,i):
                        if f["name"]=="焚天神兵":f["jammedUntil"]=s["turn"]+2
                    result="光矛停机三日"
                    emit(s,"intel",f"{i} 星焚天光矛遭破坏",d,i,d)
                elif task == "破坏" and x.get("vein") and frontier.enabled(s):
                    x["offline"] = s["turn"] + 2
                    result = "晶脉停产三天"
                    emit(s, "intel", x["name"] + "晶脉遇袭，停产三天", d, i, d)
                elif task == "破坏" and x["works"]:
                    w = x["works"].pop()
                    x["guard"] = max(0, x["guard"] - w["stats"][2] * 4)
                    result = "摧毁" + w["name"]
                    emit(s, "intel", f"{i} 星设施遇袭", d, i, d)
                elif task == "窃取":
                    tech = next((k for k in rival["tech"] if k not in n["tech"]), None)
                    if tech:
                        n["tech"][tech] = list(rival["tech"][tech])
                        result = "取得蓝图" + tech
                elif task == "误导":
                    rival["rumors"] = [
                        r for r in rival.get("rumors", []) if r["turn"] >= s["turn"] - 1
                    ]
                    rival["rumors"].append(
                        {"turn": s["turn"], "report": f"{c} 主力疑似撤回母星"}
                    )
                    result = "散布未核实情报"
        emit(s, "intel", f"{c} {task} {i} 星 · {result}", c, i, c)


def colony(x, income, day):
    if not x.get("focus"):
        return
    happy = x["focus"] == "民生"
    change = (6 if happy else -1) if x["linked"] else -8
    x["morale"] = min(100, max(0, x["morale"] + change))
    if not x["linked"] or x["morale"] < 30:
        return
    if day % 3 == 0 and x["morale"] >= 50:
        x["population"] = min(6, x["population"] + 1)
    j = FOCUS[x["focus"]]
    if j is not None:
        income[j] += x["population"] * (1 if j == 2 else 2)


def assembly(s, live):
    council = s.setdefault("council", {})
    votes = council.setdefault("ballots", {})
    for c, motion in list(votes.items()):
        if (
            c not in live
            or (" " in motion and motion.split()[1] not in live)
            or (modern(s) and motion.split()[0] not in POLICIES)
        ):
            del votes[c]
    majority = next(
        (v for v, k in Counter(votes.values()).items() if k * 2 > len(live)), ""
    )
    if majority != council.get("law", ""):
        council["law"] = majority
        emit(s, "council", "银河议会 · " + (majority or "原议案失去多数"))
    if majority:
        for c in live:
            bank = s["nations"][c]["bank"]
            if majority == "科研共享":
                bank[2] += 1
            elif majority == "制裁 " + c:
                bank[0] = max(0, bank[0] - 10)
            elif majority == "救援 " + c:
                bank[1] += 8
                s["stars"][s["nations"][c]["home"]]["guard"] += 3
    return majority


def events(s):
    if s["turn"] % 6:
        return
    rng = random.Random(s["seed"] * 71 + s["turn"])
    kind = rng.choice(["远古遗迹", "恒星风暴", "未知舰群"])
    # Each surviving empire faces the same event at one of its colonies.
    for c, n in s["nations"].items():
        if n["dead"]:
            continue
        i = rng.choice(owned(s, c))
        star = s["stars"][i]
        if kind == "远古遗迹":
            n["bank"][2] += 5
            detail = "获得 5 晶"
        elif kind == "恒星风暴":
            n["bank"][1] = max(0, n["bank"][1] - 6)
            detail = "损失至多 6 能"
        else:
            star["guard"] = max(0, star["guard"] - 4)
            for f in fleet(s, c, i):
                f["hp"] = max(1, f["hp"] - 3)
            detail = "防线与驻舰受损"
        emit(s, "anomaly", f"{star['name']} · {kind} · {detail}", c, i)


def recent_races(s, c):
    """Public near-wins only. A fresh run needs three more resolutions."""
    if s.get("ruleset", 1) < 15 or (s["deadline"] or float("inf")) - s["turn"] < 3:
        return {}
    return {
        d: n["interrupted"]
        for d, n in s["nations"].items()
        if d != c and not n["dead"] and n.get("interrupted")
    }


def array_holder(s, levels):
    """Only the bloc supplying the central star can operate the array."""
    center = s["stars"][0]
    if center["owner"] and center["linked"]:
        for bloc, level in levels.items():
            if level == len(BRANCHES) and center["owner"] in bloc:
                if sum(len(frontier.mines(s, c)) for c in bloc) >= 2:
                    return bloc
    return ""


def science_race(s):
    levels = research_levels(s)
    ranked = sorted(levels, key=levels.get, reverse=True)
    old = s.get("science", {})
    race = s["science"] = {"levels": levels, "days": 0}
    for n in s["nations"].values():
        n["progress"] = {}
    if len(ranked) < 2:
        return "", ""
    best, second = ranked[:2]
    array = array_unlocked(s, levels)
    if array:
        if ("age" in s and s["turn"] == s["age"]["arrayDay"]) or not array_unlocked(s, old.get("levels", {})):
            emit(s, "race", "银心阵列开放" if "age" in s else "两个阵营科技达到5项，银心阵列开放", mode="array", phase="unlocked")
        best = array_holder(s, levels)
    elif levels[best] < len(BRANCHES) or levels[best] - levels[second] < 2:
        best = ""
    continuing = old.get("bloc") == best and (old.get("mode") == "array") == array
    if old.get("mode") == "array" and not continuing:
        previous = old["bloc"]
        emit(s, "race", f"{previous} 银心阵列中断 · {old['days']}/3 归零", previous[0],
             mode="array", phase="broken", bloc=previous)
    if not best:
        return "", ""
    days = 1 + (old["days"] if continuing else 0)
    race.update(bloc=best, days=days)
    # One public countdown per country, including a two-commander federation.
    lead = max(best, key=lambda c: len(s["nations"][c].get("branches", [])))
    s["nations"][lead]["progress"] = {"科技胜利": days}
    if array:
        race["mode"] = "array"
        phase = "complete" if days >= 3 else "progress"
        action = "启动" if days == 1 else "建成" if days >= 3 else "运转"
        emit(s, "race", f"{best} 银心阵列{action} · {days}/3", lead,
             mode="array", phase=phase, bloc=best)
    if days >= 3:
        return best, "科技胜利"
    if not array:
        emit(s, "race", f"{best} 科技领先 {levels[best]} 比 {levels[second]} · {days}/3", lead)
    return "", ""


def races(s, live):
    law = assembly(s, live)
    leader = diplomatic_leader(s, live) if modern(s) else ""
    if federation_rules(s):
        return science_race(s)
    for c in live:
        n = s["nations"][c]
        linked = sum(bool(s["stars"][i].get("linked")) for i in owned(s, c))
        checks = {
            "科技胜利": len(n.get("branches", [])) == 6
            and linked >= 3
            and (not frontier.enabled(s) or len(frontier.mines(s, c)) >= 2),
            "经济胜利": linked >= ceil(len(s["stars"]) / 3)
            and sum(n["income"]) >= 100
            and sum(n["bank"]) >= 500
            and (not frontier.ports_enabled(s) or len(frontier.ports(s, c)) >= 3),
            "外交胜利": c == leader
            if modern(s)
            else (len(live) >= 3 and law == "推举 " + c),
        }
        old = n.get("progress", {})
        n["progress"] = {k: old.get(k, 0) + 1 for k, ok in checks.items() if ok}
        if s.get("ruleset", 1) >= 15:
            # Record the date the public countdown broke, never why it broke.
            recent = {
                k: day for k, day in n.get("interrupted", {}).items()
                if s["turn"] - day < 3 and not checks[k]
            }
            recent.update({k: s["turn"] for k, v in old.items() if v == 2 and not checks[k]})
            if recent:
                n["interrupted"] = recent
            else:
                n.pop("interrupted", None)
        for name, days in n["progress"].items():
            if days == 1:
                emit(s, "race", f"{c} 启动{name}倒计时 · 1/3", c)
    for name in ("科技胜利", "经济胜利", "外交胜利"):
        winners = "".join(
            c for c in live if s["nations"][c]["progress"].get(name, 0) >= 3
        )
        if winners:
            return winners, name
    return "", ""


def foreign_brief(s, c):
    n = s["nations"][c]
    treaties = [k + v for k, v in s.get("pacts", {}).items() if c in k or v != "密"]
    races_now = {k: v["progress"] for k, v in s["nations"].items() if v.get("progress")}
    rumors = [r["report"] for r in n.get("rumors", []) if r["turn"] >= s["turn"] - 1]
    if federation_rules(s):
        return (
            f"条约{treaties}。互禁入境，通可借道，密另享情报。信任{n.get('trust', {})}。"
            + frontier.MECHANICS + frontier.prototype_brief(s, c)
            + (f"未核实消息{rumors}" if rumors else "") + "\n"
        )
    return (
        f"条约{treaties}。互禁入境，通可借道，密另享情报。信任{n.get('trust', {})}。"
        f"领土倒计时{s['streak']}，其他倒计时{races_now}。议会票{s.get('council', {}).get('ballots', {})}。"
        + (
            frontier.RULES + "连续3天" + frontier.SCIENCE
            if frontier.enabled(s)
            else "连续3天六项科技且连通3星"
        )
        + "，或连通至少1/3星日净收入≥100库存≥500，皆可独胜。只有领土胜利可共享。"
        + (
            DIPLOMACY
            + f"本国伙伴{n.get('partners', [])}，各国伙伴数量{s.get('diplomacy', {}).get('counts', {})}，避免助领跑国独胜。"
            if modern(s)
            else "三国存续过半推举可独胜。"
        )
        + (
            "经济胜利另需三座连通且人口≥3的贸易殖民地。"
            if frontier.ports_enabled(s)
            else ""
        )
        + frontier.prototype_brief(s, c)
        + (
            "第五项额外16矿12能18晶，第六项额外24矿18能36晶。"
            if frontier.commerce(s)
            else ""
        )
        + (f"未核实消息{rumors}" if rumors else "")
        + "\n"
    )


def military_brief(s, c):
    n = s["nations"][c]
    units = []
    for i in sorted({f["at"] for f in fleet(s, c)}):
        lineup = [
            str(f["id"])
            + f["name"]
            + "/"
            + str(f["hp"])
            + ("/" + f.get("wing", "") + f["tactic"] if f.get("tactic") else "")
            for f in fleet(s, c, i)
        ]
        units.append(f"{i}星:" + ",".join(lineup))
    sites = []
    for i in owned(s, c):
        x = s["stars"][i]
        works = ",".join(w["name"] + str(w["stats"]) for w in x["works"])
        sites.append(
            f"{i}星防{x['guard']}"
            + ("断供" if not x["linked"] else "")
            + works
            + (
                f"{x['focus']}人口{x['population']}民心{x['morale']}"
                if x.get("focus")
                else ""
            )
        )
    return (
        f"科技{n.get('branches', [])}，已渗透{n.get('agents', {})}。己星{'；'.join(sites)}。"
        f"舰号舰型/血量/编队战术{'；'.join(units)}。\n"
        + (
            f"当前选择与代价{briefing(s, c)}。进 出发星 目的星 数量 后可加战术，无须另编队。超编维护费递增，连续缺能两日将退役超编舰。\n"
            if modern(s)
            else ""
        )
        + RULES
        + ("" if federation_rules(s) else "联 其他成员字母(至少三国非全场，同日互选)。")
        + "建造须在今日开始时的己星进行。\n"
    )


def modern(s):
    # Saved turns with no ruleset keep their original rules, including their verdict.
    return s.get("ruleset", 1) >= 2


def record_exchange(s, key, give, take):
    if not modern(s):
        return

    def substantial(item):
        minimum = {"矿": 8, "能": 8, "晶": 3}
        return item[0] in "舰图星" or (
            item[0] in minimum and int(item[1:]) >= minimum[item[0]]
        )

    if (
        give[0] != take[0]
        and substantial(give)
        and substantial(take)
        and pact(s, *key)
        and key not in s["wars"]
    ):
        dates = s.setdefault("exchanges", {}).setdefault(key, [])
        if s["turn"] not in dates:
            dates.append(s["turn"])


def diplomatic_leader(s, live):
    """Count relationships, not ballots. A tie breaks the qualifying streak."""
    partners = {c: [] for c in live}
    network = s.setdefault("exchanges", {})
    for key, days in list(network.items()):
        a, b = key
        if (
            a not in partners
            or b not in partners
            or not pact(s, a, b)
            or key in s["wars"]
        ):
            del network[key]
            continue
        valid = sorted({t for t in days if 0 <= s["turn"] - t < 10})
        if not valid:
            del network[key]
            continue
        network[key] = valid
        if len(valid) >= 2:
            partners[a].append(b)
            partners[b].append(a)
    required = ceil(2 * (len(s["nations"]) - 1) / 3)
    for c, peers in partners.items():
        s["nations"][c]["partners"] = sorted(peers)
    best = max(map(len, partners.values()), default=0)
    leaders = [c for c, peers in partners.items() if len(peers) == best]
    leader = ""
    if (
        not federation_rules(s)
        and len(live) >= 3
        and best >= required
        and len(leaders) == 1
        and not any(leaders[0] in war for war in s["wars"])
    ):
        leader = leaders[0]
    s["diplomacy"] = {
        "required": required,
        "leader": leader,
        "counts": {c: len(v) for c, v in partners.items()},
    }
    return leader


def upkeep(count, supported):
    excess = max(0, count - supported)
    return ceil(count / 3) + excess + ceil(excess * excess / 4)


def navy(s, c):
    """Supply is based on connected colonies, never the size of the treasury."""
    n = s["nations"][c]
    linked = sum(bool(s["stars"][i].get("linked")) for i in owned(s, c))
    supported = 6 + 3 * linked + (4 if "航母" in n.get("branches", []) else 0)
    if "age" in s:
        supported = min(24, supported + int(n["civil"]["ideal"] == "秩序") * 2)
    maximum = supported + supported // 2
    count = len(fleet(s, c))
    excess = max(0, count - supported)
    return {
        "ships": count,
        "supported": supported,
        "limit": maximum,
        "excess": excess,
        "room": max(0, maximum - count),
        "energy_per_day": upkeep(count, supported),
    }


def maintain(s, c, income):
    n = s["nations"][c]
    quota = navy(s, c)
    income[1] -= quota["energy_per_day"]
    deficit = n["bank"][1] + income[1] < 0
    # Only the unsupported portion can be mothballed. A brief shortage is recoverable.
    n["shortage"] = n.get("shortage", 0) + 1 if deficit and quota["excess"] else 0
    if n["shortage"] >= 2:
        count = min(quota["excess"], ceil(quota["excess"] / 3))
        weakest = sorted(
            fleet(s, c), key=lambda f: (f["hp"], sum(f["stats"]), f["id"])
        )[:count]
        ids = {f["id"] for f in weakest}
        s["ships"] = [f for f in s["ships"] if f["id"] not in ids]
        emit(
            s,
            "attrition",
            f"{c} 连续缺能，退役 {count} 艘超编舰",
            c,
            private=c,
            ship_ids=sorted(ids),
        )
    n["navy"] = navy(s, c)


def research_price(s, n, branch):
    price = [16, 12, 12] if BRANCHES[branch] else [8, 6, 6]
    if frontier.commerce(s):
        extra = {4: (16, 12, 18), 5: (24, 18, 36)}.get(len(n.get("branches", ())))
        if extra:
            return [a + b for a, b in zip(price, extra)]
    return price


def affordable_research(n, s=None):
    acquired = n.get("branches", [])
    tech = {}
    for branch, prev in BRANCHES.items():
        price = research_price(s or {}, n, branch)
        if (
            branch not in acquired
            and (not prev or prev in acquired)
            and all(a >= b for a, b in zip(n["bank"], price))
        ):
            tech[branch] = price
    return tech


def briefing(s, c):
    """Legal choices derived only from current resources and this seat's intel."""
    n = s["nations"][c]

    def affordable(costs):
        return all(a >= b for a, b in zip(n["bank"], costs))

    tech = affordable_research(n, s)
    enemies = []
    for i, k in n["known"].items():
        d = k["owner"]
        if not d or d == c or not active(s, d) or pact(s, c, d) in ("盟", "密"):
            continue
        missions = ["渗透"]
        if n.get("agents", {}).get(i) == d:
            missions = ["窃取", "误导"]
            if k.get("works") or s["stars"][int(i)].get("vein"):
                missions.append("破坏")
        enemies.append(
            {
                "star": int(i),
                "owner": d,
                "seen": k["turn"],
                "missions": missions,
                "ships": k["ships"].get(d, 0),
                "fort": k.get("guard", 0),
            }
        )
    enemies.sort(key=lambda k: (-k["seen"], -k["ships"], k["star"]))
    pressure = {}
    for i in sorted({f["at"] for f in fleet(s, c)}):
        group = fleet(s, c, i)
        targets = [
            k["star"]
            for k in enemies
            if k["star"] in s["stars"][i]["links"] and not pact(s, c, k["owner"])
        ]
        damaged = [f["id"] for f in group if f["hp"] * 2 <= 6 + 3 * f["stats"][1]]
        if targets or damaged:
            pressure[str(i)] = {"hostile_neighbors": targets, "damaged_ids": damaged}
    budget = navy(s, c)
    budget["room_before_excess"] = max(0, budget["supported"] - budget["ships"])
    budget["shortage_days"] = n.get("shortage", 0)
    return {
        "navy": budget,
        "affordable_branches": tech,
        "fronts": pressure,
        "intel_targets": enemies[:6] if affordable([0, 5, 2]) else [],
        "counterintelligence_sites": [
            i
            for i in owned(s, c)
            if (s["stars"][i].get("works") or s["stars"][i].get("vein"))
            and s["stars"][i].get("security", -1) <= s["turn"]
        ]
        if affordable([0, 5, 2])
        else [],
        "partnership_days": {
            k.replace(c, ""): days
            for k, days in s.get("exchanges", {}).items()
            if c in k
        },
    }
