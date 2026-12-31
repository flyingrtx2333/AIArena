"""Versioned long campaigns. Events belong to the frame, not a growing history prompt."""

from math import isqrt
from random import Random

from .world import BASE, countries, emit, fleet, new_ship, owned, pair

GOALS = {
    "civil": "统一或96日起六基础+连通银心及2晶脉守3日胜，120日比文明分，联邦均分同胜",
    "long": "统一或288日起六基础+连通银心及2晶脉守3日胜，360日比文明分，联邦均分同胜",
    "conquest": "无期限，仅军事统一获胜，联邦同胜",
    "eternal": "永恒银河，无截止日。统一后继续治理，防分裂，发展文明",
}
ERAS = (
    "星际开拓",
    "星际工业",
    "银河战争",
    "超级工程",
    "恒星武器",
    "时空科技",
    "超维文明",
    "无限研究",
)
WONDERS = ("环世界", "戴森球", "空间封锁", "时空星门", "物质重构", "维度跃迁")
HAZARDS = ("虫群入侵", "银河经济危机", "恒星连锁坍缩", "超级武器失控", "河外文明入侵")


def configure(s, config, width, shape):
    mode = config.get("mode", "civil")
    if not isinstance(mode, str) or mode not in GOALS:
        raise ValueError("未知战役")
    s["deadline"] = {"civil": 120, "long": 360}.get(mode)
    age = s["age"]
    age.update(
        mode=mode, arrayDay={"civil": 96, "long": 288}.get(mode), shape=shape, epoch=0
    )
    if mode != "civil":
        age.update(nextCrisis=27, cycle=0)
    rng = Random(s["seed"] ^ 0x2930)
    count = len(s["nations"])
    if width >= 8:
        slots = list(range(2, width + 1))
        rng.shuffle(slots)
        for j, zone in enumerate(
            ("星云", "富矿带", "脉冲星", "失落遗迹", "危险禁区", "星门", "虫洞")
        ):
            for a in range(count):
                x = s["stars"][slots[j] + a * width]
                x["zone"] = zone
                if zone == "富矿带":
                    x["prod"][0] += 4
                if zone == "星云":
                    x["prod"][1] += 2
                if zone == "脉冲星":
                    x["prod"][2] += 2
                if zone == "危险禁区":
                    x["prod"] = [1, 1, 1]
                if zone == "虫洞":
                    y = s["stars"][
                        slots[j] + ((a + max(1, count // 2)) % count) * width
                    ]
                    for left, right in ((x, y), (y, x)):
                        if right["id"] not in left["links"]:
                            left["links"].append(right["id"])
                            left["links"].sort()
                        left.setdefault("portals", [])
                        if right["id"] not in left["portals"]:
                            left["portals"].append(right["id"])
    for n in s["nations"].values():
        n["research"].update(era=ERAS[0], cycles=0, wonders=[])
        n["agent"]["strategy"] = {
            "doctrine": "均衡",
            "since": 0,
            "name": "第一舰队",
            "admiral": "海军部",
        }


def next_crisis(s, live, original):
    age = s["age"]
    if not live or age.get("nextCrisis") != s["turn"] or age["crisis"]:
        return None
    if s["deadline"] and s["turn"] + 9 > s["deadline"]:
        return None
    cycle = age["cycle"]
    rng = Random(s["seed"] + cycle * 997)
    types = original + HAZARDS
    tech = sum(s["nations"][c]["research"]["count"] for c in live) // len(live)
    age.update(cycle=cycle + 1, nextCrisis=s["turn"] + rng.randint(28, 47) - tech // 6)
    return types[(s["seed"] + cycle * 7) % len(types)], (6 + 2 * (tech // 24)) * len(
        live
    )


def shock(s, topic, c, col):
    n = s["nations"][c]
    if topic == "虫群入侵":
        col["guard"] = max(0, col["guard"] - 8)
        col["population"] = max(1, col["population"] - 1)
    elif topic == "银河经济危机":
        n["economy"]["disruptedUntil"] = s["turn"] + 3
        n["bank"][1] //= 2
    elif topic == "恒星连锁坍缩":
        for i in [col["id"], *col["links"]]:
            x = s["stars"][i]
            if x["owner"] == c:
                x.update(shutdown=s["turn"] + 2, habitat=max(20, x["habitat"] - 3))
    elif topic in ("超级武器失控", "河外文明入侵"):
        for f in fleet(s, c):
            if topic == "河外文明入侵" or f["stats"][0] >= 8:
                f["hp"] = max(1, f["hp"] - 6)


def frontier_research(s, c):
    """One paid, progressively more expensive invention per day beyond the tree."""
    n = s["nations"][c]
    r = n["research"]
    if "cycles" not in r:
        return
    k = r["cycles"]
    cost, crystals = 80 + 20 * k, 12 + 2 * isqrt(k)
    r.update(next="前沿研究", price=cost)
    if r["points"] < cost or n["bank"][2] < crystals:
        return
    r["points"] -= cost
    n["bank"][2] -= crystals
    r["cycles"] += 1
    if k < len(WONDERS):
        name = WONDERS[k]
        r["wonders"].append(name)
    else:
        name = f"前沿研究 {k + 1 - len(WONDERS)}"
    r["last"] = name
    emit(s, "tech", f"{c} · {name}", c, private=c, discovery=name)


def develop(s, c, income):
    n = s["nations"][c]
    r = n["research"]
    if "cycles" not in r:
        return
    w = r["wonders"]
    k = r["count"]
    era = ERAS[
        7
        if len(w) == 6
        else 6
        if len(w) >= 5
        else 5
        if len(w) >= 3
        else 4
        if "天启" in r["projects"]
        else 3
        if k >= 32
        else 2
        if k >= 16
        else 1
        if k >= 6
        else 0
    ]
    if ERAS.index(era) > ERAS.index(r["era"]):
        r["era"] = era
        emit(s, "tech", f"{c} 进入{era}时代", c, private=c, era=era)
    if "环世界" in w:
        n["economy"]["food"] = min(80, n["economy"]["food"] + 6)
    if "戴森球" in w:
        income[1] += 16
    if "物质重构" in w and n["bank"][1] >= 6:
        n["bank"][1] -= 6
        n["economy"]["alloy"] += 4
        income[0] += 6
    if "时空星门" in w:
        gates = [
            s["stars"][i] for i in owned(s, c) if s["stars"][i].get("zone") == "星门"
        ]
        for x in gates:
            if x["id"] == n["home"] or n["home"] in x["links"]:
                continue
            x["links"].append(n["home"])
            s["stars"][n["home"]]["links"].append(x["id"])
            emit(s, "wonder", f"{c} 开通星门 · {x['name']}", c, x["id"])
    income[0] += isqrt(max(0, r["cycles"] - 6))


def succession(s):
    """A new government occupies an existing dormant seat. No new provider or billing route."""
    age = s["age"]
    if age["mode"] != "eternal":
        return
    day = s["turn"]
    for e in list(s["events"]):
        if e["kind"] == "fall":
            s["nations"][e["c"]]["exile"] = day
    groups = countries(s)
    if len(groups) == 1 and not age.get("unified"):
        age.update(unified=day, epoch=age["epoch"] + 1)
        emit(s, "council", f"第 {age['epoch']} 纪 · {groups[0]} 统一银河")
    elif len(groups) != 1:
        age.pop("unified", None)
    if groups and (day % 12 or age.get("crisis")):
        return
    seats = [
        c
        for c, n in s["nations"].items()
        if n["dead"] and (not groups or day - n.get("exile", 0) >= 18)
    ]
    if not seats:
        return
    candidates = [
        x
        for x in s["stars"][1:]
        if not x["owner"]
        and not fleet(s, at=x["id"])
        and x.get("enclave") in ("独立城邦", "原始文明", "远古遗民")
    ]
    domain = {c: owned(s, c) for c, n in s["nations"].items() if not n["dead"]}
    succession_due = age.get("unified") and day - age["unified"] >= 36
    if not candidates:
        candidates = [
            x
            for x in s["stars"][1:]
            if (c := x["owner"])
            and len(domain[c]) >= 3
            and x["id"] != s["nations"][c]["home"]
            and (succession_due or (x["morale"] < 38 and not x["linked"]))
            and not fleet(s, at=x["id"])
        ]
    if not candidates and (not groups or succession_due):
        candidates = [
            x for x in s["stars"] if not x["owner"] and not fleet(s, at=x["id"])
        ]
    if not candidates:
        return
    x = min(
        candidates, key=lambda y: (y.get("culture") not in seats, y["morale"], y["id"])
    )
    c = (
        x["culture"]
        if x["culture"] in seats
        else min(seats, key=lambda k: s["nations"][k].get("exile", 0))
    )
    old = x["owner"]
    i = x["id"]
    n = s["nations"][c]
    event = (
        "流亡政府复国"
        if x["culture"] == c
        else "继承战争"
        if old
        else "原始文明崛起"
        if x.get("enclave") == "原始文明"
        else "边疆独立"
    )
    if event != "流亡政府复国" or not n.get("nick"):
        n["nick"] = x["name"][:5] + "联邦"
        n["name"] = n.get("prefix", c) + "-" + n["nick"]
    for key in (
        "agents",
        "rumors",
        "petition",
        "progress",
        "first_contacts",
        "standing",
    ):
        n.pop(key, None)
    n.update(
        dead=False,
        home=i,
        known={},
        plan="",
        report=[],
        scans=[],
        bank=[80, 90, 24],
        income=[0] * 3,
        legitimacy=65,
    )
    e = n["economy"]
    e.clear()
    e.update(food=26, alloy=12, rare=4, trade=0, prosperity=0, project=0, relief=0)
    a = n["agent"]
    a.clear()
    a.update(
        policy="开拓",
        school="工业",
        target=None,
        since=day + 1,
        reviews=0,
        weapon="光束",
        plating="装甲",
        relations={},
        memories=[],
        diary=[],
        goal=event,
        review=event,
        last=-100,
        alert=event,
        interrupt="新政权",
        mandate=None,
        baseline=[1, 5, n["research"]["count"]],
        strategy=dict(doctrine="均衡", name="复兴舰队", admiral="海军部", since=day),
    )
    if s["ruleset"] >= 33:
        n["governmentSince"] = day
    for other in s["nations"].values():
        other.get("first_contacts", {}).pop(c, None)
        other["agent"]["relations"].pop(c, None)
        if s["ruleset"] >= 33:
            other["agent"].get("letters", {}).pop(c, None)
    for key in ("truces", "objectives", "contracts"):
        for k in list(s.get(key, {})):
            if c in k:
                s[key].pop(k)
    for k, v in list(age["treaties"].items()):
        if c in (k, v["to"]):
            age["treaties"].pop(k)
    x.update(
        owner=c,
        ruler=c,
        culture=c,
        linked=True,
        guard=24,
        population=5,
        morale=86,
        unrest=0,
        focus="工业",
        occupation=day,
    )
    actor = x.pop("enclave", None)
    if age["actors"].get(actor) == i:
        age["actors"].pop(actor)
    for _ in range(5):
        new_ship(s, c, i, "标准", BASE)
    if old:
        s["wars"].append(pair(old, c))
    emit(
        s,
        "council",
        f"{event} · {n['nick']} 定都{x['name']}",
        c,
        i,
        old=old,
        birth=event,
    )
