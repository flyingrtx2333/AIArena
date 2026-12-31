"""Seeded non-player actors, expedition chains, treaties and galaxy-wide crises."""

from games.starorbit.simulation import industries, statecraft
from games.starorbit.simulation.technology import knows
from games.starorbit.simulation.world import (
    active,
    can_address,
    can_upgrade_truce,
    emit,
    fleet,
    owned,
    pact,
    pair,
    war,
)

ENCLAVES = ("海盗", "独立城邦", "星际商团", "原始文明", "未知生命", "远古遗民")
CRISES = ("遗民觉醒", "智能叛乱", "星疫", "裂隙入侵", "恒星熄灭", "巨构争夺")
ACCORDS = ("互", "通", "密", "和", "盟", "保护", "附庸")
ACTIONS = (*ACCORDS, "独立", "解", "战", "援", "制裁", "代理")


def seed_galaxy(s, rng):
    stars = [x for x in s["stars"][1:] if not x["owner"]]
    rng.shuffle(stars)
    for actor, x in zip(ENCLAVES, stars):
        x["enclave"] = actor
    # Different opponents every campaign; the order is not serialized in advance.
    s["age"]["actors"] = {actor: x["id"] for actor, x in zip(ENCLAVES, stars)}


def encounters(s):
    day = s["turn"]
    actors = s["age"]["actors"]
    for who, i in list(actors.items()):
        x = s["stars"][i]
        c = x["owner"]
        if who in ("海盗", "星际商团", "未知生命") and day % 5 == 0:
            links = [j for j in x["links"] if j not in actors.values()]
            if not links:
                links = [i]
            i = links[(s["seed"] + day // 5) % len(links)]
            actors[who] = i
            x.pop("enclave", None)
            x = s["stars"][i]
            c = x["owner"]
            x["enclave"] = who
        if not c or not active(s, c):
            continue
        n = s["nations"][c]
        e = n["economy"]
        if who == "海盗" and day % 5 == 0:
            if fleet(s, c, i) or knows(n, "武装商队"):
                e["alloy"] += 3
                detail = "护航舰击退劫掠，回收 3 合金"
            else:
                n["bank"][1] = max(0, n["bank"][1] - 12)
                x["shutdown"] = day + 1
                detail = "航运受阻，港口停产"
        elif who == "星际商团" and day % 5 == 0 and n["bank"][0] >= 5:
            n["bank"][0] -= 5
            e["rare"] += 2
            detail = "以 5 矿购入 2 稀有元素"
        elif who == "未知生命" and day % 5 == 0:
            if n["agent"]["policy"] in ("科研", "民生"):
                n["research"]["points"] += 9
                detail = "完成活体观测，获得 9 研究点"
            else:
                x["morale"] = max(0, x["morale"] - 10)
                detail = "共鸣干扰，民心下降"
        elif who in ("远古遗民", "原始文明", "独立城邦"):
            project = s["age"]["missions"].setdefault(who, dict(stage=0, owner=c))
            if project["owner"] != c:
                project.update(stage=0, owner=c)
            if project["stage"] and day < project["due"]:
                continue
            if not project["stage"]:
                project.update(stage=1, due=day + 5)
                detail = "发现地下遗迹，五日后开掘 · 选择科研、民生或开发"
            else:
                policy = n["agent"]["policy"]
                if policy in ("科研", "民生", "通商"):
                    x["landmark"] = dict(name=who + "使馆", bonus=[0, 2, 2])
                    e["prosperity"] += 6
                    detail = "签订共居公约，永久设立使馆"
                else:
                    e["alloy"] += 14
                    x["morale"] = max(0, x["morale"] - 30)
                    detail = "拆取遗迹，获得 14 合金，当地抗议"
                del actors[who]
                x.pop("enclave", None)
                project["stage"] = 2
        else:
            continue
        emit(s, "encounter", f"{x['name']} · {who} · {detail}", c, i, actor=who)

    for who, i in actors.items():
        s["stars"][i]["enclave"] = who


def pledge(s, c, amount):
    """A sovereign signs a cumulative limit for this crisis, never for future crises."""
    event = s["age"]["crisis"]
    if not event or "pledges" not in event:
        return
    paid = event["aid"].get(c, 0)
    event["pledges"][c] = max(paid, min(amount, event["need"]))
    if not amount and "standby" in event:
        event["standby"].pop(c, None)


def reserve(s, c, amount):
    event = s["age"]["crisis"]
    if event and "standby" in event and amount >= 0 and amount % 2 == 0:
        event["standby"][c] = min(amount, event["need"])


def share(s, c):
    """Split unpaid lots equally; count previous contributions against each share."""
    event = s["age"]["crisis"]
    live = [d for d in s["nations"] if active(s, d)]
    if not live or c not in live:
        return 0
    paid = event["aid"]
    targets = {d: paid.get(d, 0) for d in live}
    for _ in range((event["need"] - sum(paid.values())) // 2):
        targets[min(live, key=targets.get)] += 2
    return targets[c]


def appeal(s, c):
    event = s["age"]["crisis"]
    total = sum(event["aid"].values())
    callers = [
        d
        for d, target in event.get("appeals", {}).items()
        if target == c and active(s, d) and can_address(s, c, d)
    ]
    requested = "、".join(callers) + "向我募捐。" if callers else ""
    paid = event["aid"].get(c, 0)
    if sector := event.get("sector"):
        exposed = "本国" if s["nations"][c]["industry"]["supply"] == sector else ""
        return (
            f"{event['name']}至{event['end']}日缺{event['need']-total}合金。{requested}"
            f"已付{paid}/认{event['pledges'].get(c,0)}。救=累计额(均摊{share(s,c)}，救灾策默认加12)，"
            f"补=末两日额外上限(现{event['standby'].get(c,0)})，填偶数或0，募=求援国字母。"
            f"每2得1分。成功且两国各交≥6则达标国各回收6合金。失败损8晶5合金，{exposed}{sector}业停增产8天。"
        )
    return (
        f"{event['name']}至{event['end']}日，缺{event['need'] - total}合金。{requested}"
        f"已付{paid}，已授权{event['pledges'].get(c, 0)}，建议累计{share(s, c)}。"
        f'本次填"救"(认缴总额，救灾策缺省加12)、"补"(末2天额外上限，现{event.get("standby", {}).get(c, 0)})，'
        '均填偶数，0拒捐。可加"募"(向谁募捐填国字母)。末日每3矿可补1合金限2。'
        "每交2得1分，成功增繁荣，失败损8晶5合金。"
    )


def _appeals(s, orders):
    event = s["age"]["crisis"]
    for c in orders:
        d = s["nations"][c]["agent"].pop("solicit", None)
        if (
            not d
            or not event
            or c in event["appeals"]
            or not active(s, d)
            or not can_address(s, c, d)
        ):
            continue
        event["appeals"][c] = d
        emit(
            s,
            "relief",
            f"{c} 向 {d} 募捐 · {event['name']}",
            c,
            private=c + d,
            to=d,
            request=True,
        )


def relief_due(s, c, *, standby=None):
    event = s["age"]["crisis"]
    if not event or "pledges" not in event:
        return 0
    target = event["pledges"].get(c, 0)
    if standby is None:
        # Hold the last two days' authorized buffer before issuing ship orders.
        standby = s["turn"] + 1 >= event["end"] - 1
    if standby:
        available = event.get("standby", {}).get(c, 0) - event.get("topped", {}).get(
            c, 0
        )
        target = max(target, event["aid"].get(c, 0)) + max(0, available)
    return min(
        max(0, target - event["aid"].get(c, 0)),
        event["need"] - sum(event["aid"].values()),
    )


def _collect(s, event, live, *, standby=False):
    # Split the remaining bill in two-alloy lots. The rotating first donor
    # prevents the first seat from always paying for the final lot.
    if not live:
        return
    first = (s["seed"] + s["turn"]) % len(live)
    donors = live[first:] + live[:first]
    grants = {}
    while donors:
        eligible = []
        for c in donors:
            e = s["nations"][c]["economy"]
            if relief_due(s, c, standby=standby) < 2:
                continue
            if e["alloy"] < 2:
                if "standby" not in event or s["turn"] != event["end"]:
                    continue
                # Emergency smelting is charged only for a lot that is delivered.
                forged = event.setdefault("forged", {})
                gap = 2 - e["alloy"]
                bank = s["nations"][c]["bank"]
                if forged.get(c, 0) + gap > 2 or bank[0] < 3 * gap:
                    continue
                bank[0] -= 3 * gap
                forged[c] = forged.get(c, 0) + gap
                e["alloy"] += gap
                emit(
                    s,
                    "relief",
                    f"应急冶炼 · {3 * gap} 矿换 {gap} 合金",
                    c,
                    private=c,
                    forged=gap,
                )
            e["alloy"] -= 2
            e["relief"] += 1
            event["aid"][c] = event["aid"].get(c, 0) + 2
            if standby:
                event["topped"][c] = event["topped"].get(c, 0) + 2
            grants[c] = grants.get(c, 0) + 2
            eligible.append(c)
        donors = eligible
    for c, amount in grants.items():
        extra = amount if standby else 0
        action = "补缴" if extra else "交付"
        emit(
            s,
            "relief",
            f"{event['name']} · {action} {amount} 合金，本国累计 {event['aid'][c]}",
            c,
            private=c,
            amount=amount,
            **({"extra": extra} if extra else {}),
        )


def crisis(s):
    age, day = s["age"], s["turn"]
    live = [c for c in s["nations"] if active(s, c)]
    from .epochs import next_crisis
    opening=None
    if "nextCrisis" in age:
        opening=next_crisis(s,live,CRISES)
    elif day in (27,58,87) and live:
        opening=CRISES[(s["seed"]+(27,58,87).index(day)*5)%len(CRISES)],6*len(live)
    if opening:
        topic,need=opening
        at = (day * 13 + s["seed"]) % len(s["stars"])
        age["crisis"] = dict(
            name=topic, start=day, end=day + 9, at=at, aid={}, need=need
        )
        if s.get("ruleset", 1) >= 24:
            age["crisis"]["pledges"] = {}
        if s.get("ruleset", 1) >= 25:
            age["crisis"].update(appeals={}, standby={}, topped={})
        if s.get("ruleset", 1) >= 27:
            age["crisis"]["sector"] = industries.exposure(s, live)
        emit(
            s,
            "crisis",
            f"{topic} · {s['stars'][at]['name']} 发出警报，各国可联合救灾",
            at=at,
        )
    event = age["crisis"]
    if not event:
        return
    topic, at = event["name"], event["at"]
    x = s["stars"][at]
    if "pledges" in event:
        for c in live:
            if (
                s["nations"][c]["agent"]["policy"] == "救灾"
                and c not in event["pledges"]
            ):
                pledge(s, c, 12)
        _collect(s, event, live)
        if "standby" in event and day >= event["end"] - 1:
            _collect(s, event, live, standby=True)
    for c in live:
        n = s["nations"][c]
        e = n["economy"]
        if (
            "pledges" not in event
            and n["agent"]["policy"] == "救灾"
            and e["alloy"] >= 2
        ):
            e["alloy"] -= 2
            event["aid"][c] = event["aid"].get(c, 0) + 2
            e["relief"] += 1
        if "pledges" in event and sum(event["aid"].values()) >= event["need"]:
            continue
        if day == event["start"] or day % 3 or knows(n, "深空避难所"):
            continue
        planets = [s["stars"][i] for i in owned(s, c)]
        if not planets:
            continue
        col = max(planets, key=lambda y: y["population"])
        if topic == "星疫" and n["civil"]["kind"] != "机械":
            col["population"] = max(1, col["population"] - 1)
        elif topic == "智能叛乱":
            col.update(shutdown=day + 1, morale=max(0, col["morale"] - 12))
        elif topic == "恒星熄灭":
            n["bank"][1] = max(0, n["bank"][1] - 15)
            col["habitat"] = max(25, col["habitat"] - 4)
        elif topic == "裂隙入侵":
            for f in fleet(s, c):
                if not s["stars"][f["at"]]["linked"]:
                    f["hp"] = max(1, f["hp"] - 4)
        elif topic == "遗民觉醒":
            for i in col["links"]:
                if not s["stars"][i]["owner"]:
                    s["stars"][i]["guard"] += 5
            col["guard"] = max(0, col["guard"] - 5)
        elif topic == "巨构争夺" and x["owner"] == c:
            e["project"] = min(20, e["project"] + 2)
        elif topic not in CRISES:
            from .epochs import shock
            shock(s,topic,c,col)
    total = sum(event["aid"].values())
    if total < event["need"] and day < event["end"]:
        return
    success = total >= event["need"]
    for c in live:
        n = s["nations"][c]
        if success:
            n["economy"]["prosperity"] += 4 + int(event["aid"].get(c, 0) > 0) * 4
        elif not knows(n, "深空避难所"):
            n["bank"][2] = max(0, n["bank"][2] - 8)
            n["economy"]["alloy"] = max(0, n["economy"]["alloy"] - 5)
    if "pledges" in event:
        for c in event["aid"]:
            for d in event["aid"]:
                if c != d and can_address(s, c, d):
                    remember(s["nations"][c], d, 8 if success else 3, "共同救灾", day)
    event.update(resolved=day, success=success)
    if "sector" in event:
        industries.recovery(s, event, live)
    age["history"].append(event)
    if "nextCrisis" in age:del age["history"][:-12]
    age["crisis"] = None
    result = "联合干预成功" if success else "救援失败 · 损失晶体与合金"
    emit(s, "crisis", f"{topic} · {result} · 援助 {total}/{event['need']}", at=at)


def remember(n, d, change, text, day):
    rel = n["agent"]["relations"].setdefault(d, dict(trust=0, history=[]))
    rel["trust"] = max(-100, min(100, rel["trust"] + change))
    rel["history"] = (rel["history"] + [f"{day}日{text}"])[-5:]


def _accept(s, orders):
    """Bind assent to the exact offer seen yesterday, before processing new offers."""
    treaties = s["age"]["treaties"]
    actions = {c: s["nations"][c]["agent"].get("mandate") for c in orders}
    for c, action in actions.items():
        if not action or action[0] != "允":
            continue
        agent = s["nations"][c]["agent"]
        agent["mandate"] = None
        d = action[1]
        offer = treaties.get(d)
        if not offer or offer["to"] != c:
            continue
        op = offer["op"]
        other = actions.get(d)
        goods = offer.get("goods")
        if other and other[0] in (*ACCORDS, *statecraft.TRADE, "战", "独立", "解"):
            # A replacement offer or withdrawal cannot inherit a stale acceptance.
            signed = [op, c] + ([goods[d], goods[c]] if goods else [])
            if other != signed:
                continue
        if goods:
            agent["mandate"] = [op, d, goods[c], goods[d]]
        else:
            agent["mandate"] = [{"附庸": "保护", "保护": "附庸"}.get(op, op), d]


def diplomacy(s, orders):
    """Signed proposals remain valid for 12 days; silence never constitutes assent."""
    age = s["age"]
    day = s["turn"] + 1
    treaties = age["treaties"]
    for c, offer in list(treaties.items()):
        if (
            day > offer["until"]
            or not active(s, c)
            or not active(s, offer["to"])
            or (
                s["ruleset"] >= 32
                and offer["op"] == "盟"
                and not statecraft.can_federate(s, c, offer["to"])
            )
        ):
            del treaties[c]
    if s.get("ruleset", 1) >= 25:
        _appeals(s, orders)
        if s["ruleset"] >= 32:
            statecraft.replies(s, orders)
        _accept(s, orders)
    modern = s.get("ruleset", 1) >= 24
    declined = set()
    if modern:
        # Only reject offers that were visible at the beginning of this turn.
        for c in orders:
            mandate = s["nations"][c]["agent"].get("mandate")
            if not mandate or mandate[0] != "拒":
                continue
            d = mandate[1]
            if treaties.get(d, {}).get("to") == c:
                op = treaties.pop(d)["op"]
                declined.add((d, c, op))
                emit(
                    s,
                    "offer",
                    f"{c} → {d} · 拒绝{op}",
                    c,
                    private=c + d,
                    to=d,
                    declined=True,
                )
    for c, n in s["nations"].items():
        if c not in orders:
            continue
        mandate = n["agent"].pop("mandate", None)
        if not mandate:
            continue
        op, d, *target = mandate
        if not can_address(s, c, d) or not active(s, d):
            continue
        key = pair(c, d)
        if op == "盟" and s["ruleset"] >= 32 and not statecraft.can_federate(s, c, d):
            continue
        if op == "长贸" and s["ruleset"] < 32:
            continue
        if op in statecraft.TRADE and s.get("ruleset", 1) >= 25:
            from games.starorbit.simulation.frontier import valid_goods

            if len(target) != 2 or not valid_goods(*target) or (c, d, op) in declined:
                continue
            if (
                key in s.get("contracts", {})
                or age.get("embargo", {}).get(key, 0) >= day
            ):
                continue
            goods = {c: target[0], d: target[1]}
            if treaties.get(c, {}).get("goods") != goods or treaties[c]["op"] != op:
                treaties[c] = dict(op=op, to=d, goods=goods, until=day + 11)
                emit(
                    s,
                    "offer",
                    f"{c} → {d} · 提议{'十二' if op == '长贸' else '三'}日商约 · 每日{target[0]}换{target[1]}",
                    c,
                    private=key,
                    to=d,
                    goods=goods,
                )
            continue
        if modern:
            old = treaties.get(c, {})
            if op in ACCORDS:
                if (c, d, op) in declined or (old.get("to") == d and old["op"] == op):
                    continue
                if (
                    (key in s["truces"] and not (op == "盟" and can_upgrade_truce(s, key)))
                    or (op == "和" and key not in s["wars"])
                    or pact(s, c, d) == op
                ):
                    continue
            if op in ACCORDS or (op in ("战", "解", "独立") and old.get("to") == d):
                treaties.pop(c, None)
        else:
            treaties.pop(c, None)
        if op in ACCORDS:
            treaties[c] = dict(to=d, op=op, until=day + 11)
            emit(s, "offer", f"{c} → {d} · 提议{op}", c, private=c + d, to=d)
        elif op in ("战", "解") and key not in s["truces"]:
            orders[c].append(f"{op} {d}")
        elif op == "制裁":
            orders[c].append(f"议 制裁 {d}")
        elif op == "独立" and age["mandates"].get(c) == d:
            del age["mandates"][c]
            orders[c].append(f"战 {d}")
            emit(s, "war", f"{c} 发动独立战争", c, other=d)
        elif op in ("援", "代理") and n["bank"][0] >= 8:
            recipient = s["nations"][d]
            if op == "代理":
                if (
                    not target
                    or target[0] not in s["nations"]
                    or pair(d, target[0]) not in s["wars"]
                    or pact(s, c, target[0])
                ):
                    continue
                if n["economy"]["alloy"] < 3:
                    continue
                n["economy"]["alloy"] -= 3
            n["bank"][0] -= 8
            recipient["bank"][0] += 8
            remember(recipient, c, 12, "战时军援" if op == "代理" else "救助", day)
            if op == "代理":
                recipient["economy"]["alloy"] += 3
                recipient["agent"]["proxy"] = dict(
                    sponsor=c, enemy=target[0], end=day + 7
                )
            emit(
                s,
                "trade",
                f"{c} 向 {d} 提供{'秘密军援' if op == '代理' else '物资'}",
                c,
                private=key,
                other=d,
                offer="军援" if op == "代理" else "援助",
            )
    for c, proposal in list(treaties.items()):
        d, op = proposal["to"], proposal["op"]
        if (
            c >= d
            or d not in treaties
            or treaties[d]["to"] != c
            or (
                op not in statecraft.TRADE
                and pair(c, d) in s["truces"]
                and not (op == "盟" and can_upgrade_truce(s, pair(c, d)))
            )
        ):
            continue
        reply = treaties[d]["op"]
        if op in statecraft.TRADE:
            if op == reply and proposal["goods"] == treaties[d].get("goods"):
                statecraft.queue_contract(age, proposal["goods"], op)
                del treaties[c], treaties[d]
            continue
        if {op, reply} == {"保护", "附庸"}:
            subject, patron = (d, c) if op == "保护" else (c, d)
            if not any(
                k in age["mandates"] or k in age["mandates"].values() for k in (c, d)
            ):
                age["mandates"][subject] = patron
                emit(
                    s,
                    "pact",
                    f"{patron} 成为 {subject} 的保护国",
                    patron,
                    other=subject,
                )
                op = "通"
            else:
                continue
        elif op != reply:
            continue
        orders[c].append(f"{op} {d}")
        orders[d].append(f"{op} {c}")
        del treaties[c], treaties[d]


def ratify(s):
    from games.starorbit.simulation import frontier
    from games.starorbit.simulation.world import Invalid

    long_deals = s["age"].pop("longDeals", [])
    for goods in s["age"].pop("ratified", []):
        c, d = sorted(goods)
        try:
            frontier.subscribe(
                s,
                c,
                d,
                goods[c],
                goods[d],
                f"{s['turn']}{c}{d}",
                signed=True,
                term=12 if pair(c, d) in long_deals else 3,
            )
        except Invalid as exc:
            emit(
                s,
                "trade",
                f"{c} 与 {d} 未签约 · {exc}",
                c,
                private=c + d,
                other=d,
                relation="未签约",
            )


def performance(s):
    """Only the defaulting party loses credit. Termination by defeat is not default."""
    for e in s["events"]:
        if e["kind"] == "trade" and e.get("installment") == e.get("term", 3):
            c, d = e["c"], e["other"]
            for a, b in ((c, d), (d, c)):
                remember(s["nations"][a], b, 12, "商约履行", s["turn"])
                if s["ruleset"] >= 33:
                    s["nations"][a]["agent"]["relations"][b]["renewUntil"] = s["turn"] + 24
        if e.get("defaulters"):
            key = pair(e["c"], e["other"])
            s["age"].setdefault("embargo", {})[key] = s["turn"] + 8
            if s["ruleset"] >= 33:
                for a, b in (key, key[::-1]):
                    s["nations"][a]["agent"]["relations"].get(b, {}).pop("renewUntil", None)
            for c in e["defaulters"]:
                remember(
                    s["nations"][key.replace(c, "")], c, -25, "商约违约", s["turn"]
                )


def relations(s):
    day, age = s["turn"], s["age"]
    if s.get("ruleset", 1) >= 24:
        for c, offer in list(age["treaties"].items()):
            d = offer["to"]
            if (
                day >= offer["until"]
                or not active(s, c)
                or not active(s, d)
                or (offer["op"] == "和" and pair(c, d) not in s["wars"])
            ):
                del age["treaties"][c]
    for c, n in s["nations"].items():
        proxy = n["agent"].get("proxy")
        if proxy and (day >= proxy["end"] or pair(c, proxy["enemy"]) not in s["wars"]):
            n["agent"].pop("proxy")
    for c, d in list(age["mandates"].items()):
        if not active(s, c) or not active(s, d) or not pact(s, c, d):
            del age["mandates"][c]
            continue
        subject, patron = s["nations"][c], s["nations"][d]
        levy = min(subject["bank"][0], max(0, subject["income"][0] // 5))
        subject["bank"][0] -= levy
        patron["bank"][0] += levy
        for other in s["nations"]:
            if (
                other not in (c, d)
                and pair(c, other) in s["wars"]
                and not pact(s, d, other)
                and pair(d, other) not in s["truces"]
            ):
                war(s, d, other)
    for e in s["events"]:
        c = e["c"]
        if e["kind"] == "claim" and e.get("old"):
            victim = s["nations"][e["old"]]
            remember(victim, c, -15, "夺取" + s["stars"][e["at"]]["name"], day)
            victim["agent"]["claim"] = e["at"]
        if e["kind"] == "pact" and (d := e.get("other")):
            if s["ruleset"] >= 37 and e.get("relation") in ("退出", "毁约", "期满", "中止"):
                # Resolve responsibility once, after trade and combat are settled.
                continue
            breach = "毁约" in e["text"] or "退出" in e["text"]
            for who, peer in ((c, d), (d, c)):
                remember(
                    s["nations"][who],
                    peer,
                    -35 if breach else 8,
                    "毁约" if breach else e.get("relation", "签约"),
                    day,
                )
    law = s.get("council", {}).get("law", "")
    if law.startswith("制裁 "):
        age["sanctions"][law.split()[1]] = day + 2
