"""Civilization campaigns. All durable state belongs to the snapshot, never to a model."""

from random import Random

from games.starorbit.simulation import campaign, frontier, industries
from games.starorbit.simulation.galaxy_age import relief_due
from games.starorbit.simulation.technology import TREE, advance, level, knows
from games.starorbit.simulation.world import (
    countries,
    emit,
    fleet,
    owned,
    pact,
    research_levels,
    array_unlocked,
)

SPECIES = {
    "机械": ("工业", "合成工厂", "免粮食，人口消耗能源，额外冶炼合金"),
    "蜂群": ("生态", "巢群母星", "繁殖更快，异族移民与贸易受限"),
    "商业": ("商贸", "自由商港", "商路增收，贸易伙伴带来科研"),
    "虚空": ("舰工", "流浪船团", "低宜居度适应，造舰节省合金，轨道设施增产"),
    "意识": ("电子", "共鸣遗址", "远射增伤，情报网扩大，共鸣安抚民心"),
}
POLICIES = ("开拓", "远征", "固守", "科研", "通商", "民生", "救灾", "巨构")
IDEALS = ("自治", "秩序", "共生", "自由", "集体")
DEADLINE = 120
ARRAY_DAY = 96


def initialize(s):
    rng = Random(s["seed"] ^ 0xC71)
    s.update(
        deadline=DEADLINE,
        age={
            "arrayDay": ARRAY_DAY,
            "charters": True,
            "tree": TREE,
            "crisis": None,
            "history": [],
            "missions": {},
            "mandates": {},
            "sanctions": {},
            "treaties": {},
        },
    )
    for x in s["stars"]:
        x.update(
            habitat=rng.randint(42, 92),
            culture=x["owner"],
            population=3 if x["owner"] else 0,
            morale=80,
            unrest=0,
            jobs=0,
            focus="工业" if x["owner"] else None,
        )
    for i, (c, n) in enumerate(s["nations"].items()):
        s["stars"][n["home"]]["guard"] = 24
        s["stars"][n["home"]]["habitat"] = 95
        n.update(
            economy=dict(
                food=26, alloy=10, rare=3, trade=0, prosperity=0, project=0, relief=0
            ),
            research=dict(tree={k: [] for k in TREE}, count=0, perks=[], points=0),
            agent=dict(
                policy="开拓",
                school="舰工",
                target=None,
                since=0,
                reviews=0,
                weapon="光束",
                plating="装甲",
                relations={},
                memories=[],
                diary=[],
                goal="建立补给网",
                last=-10,
                alert="",
                mandate=None,
            ),
            factions={"实业": 55, "军部": 55, "民众": 55},
            legitimacy=55,
        )
        if s["ruleset"] >= 29:
            n["research"]["projects"] = []
        found(n, list(SPECIES)[(s["seed"] + i) % len(SPECIES)], IDEALS[i % len(IDEALS)])
    from games.starorbit.simulation.galaxy_age import seed_galaxy

    seed_galaxy(s, rng)
    if s["ruleset"] >= 27:
        industries.initialize(s)


def found(n, kind, ideal):
    aptitude, origin, trait = SPECIES[kind]
    n["civil"] = dict(
        kind=kind, ideal=ideal, origin=origin, trait=trait, aptitude=aptitude
    )


def occupations(s):
    """Assimilation survives a change of flag. Rebellion can force a new capital."""
    for x in s["stars"]:
        c = x["owner"]
        if not c:
            continue
        i = x["id"]
        if not x["population"]:
            x.update(population=1, morale=68, culture=c, focus="工业")
        if x.get("ruler", c) != c:
            x["morale"] = max(20, x["morale"] - 22)
            x["unrest"] = 0
            x["occupation"] = s["turn"]
        x["ruler"] = c
        if x["unrest"] < 4:
            continue
        # A capital cannot soft-lock its last survivor. A garrison can prevent secession.
        if i == s["nations"][c]["home"] or len(fleet(s, c, i)) >= 2:
            x.update(morale=36, unrest=0, shutdown=s["turn"] + 2)
            emit(s, "society", f"{x['name']} 总罢工 · 停产三日", c, i)
        else:
            x.update(
                owner=None,
                linked=False,
                ruler=None,
                guard=12,
                morale=55,
                unrest=0,
                enclave="独立城邦",
            )
            emit(
                s,
                "society",
                f"{x['name']} 宣布独立 · 脱离 {c}",
                c,
                i,
                old=c,
                revolt=True,
            )


def industry(s, c, income):
    n = s["nations"][c]
    e, a = n["economy"], n["agent"]
    day, kind = s["turn"], n["civil"]["kind"]
    if s["ruleset"] >= 27:
        industries.produce(s, c, income)
    if s["ruleset"] >= 32:
        from .statecraft import mobilization

        mobilization(s, c, income)
    policy = a["policy"]
    colonies = [s["stars"][i] for i in owned(s, c)]
    machine = kind == "机械"
    eco, society = level(n, "生态"), level(n, "社会")
    forge, market = level(n, "工业"), level(n, "商贸")
    workers = labs = ports = population = meals = 0
    for x in colonies:
        local = x["culture"] == c
        foreign = not local and not knows(n, "多族共治")
        days = day - x.get("occupation", day)
        if not local and days >= max(8, 24 - 2 * society) and x["morale"] >= 58:
            x["culture"] = c
            emit(s, "society", f"{x['name']} 通过自治公投", c, x["id"])
        live = x["linked"] and x.get("shutdown", -1) < day
        habitat = min(100, x["habitat"] + eco * 4 + (30 if kind == "虚空" else 0))
        if knows(n, "人工摇篮"):
            habitat = 100
        if (
            day % (4 if kind == "蜂群" else 7) == 0
            and live
            and x["morale"] >= 48
            and e["food"] >= 0
        ):
            x["population"] = min(
                3 + habitat // 20 + int(kind == "蜂群"), x["population"] + 1
            )
        slots = 2 + habitat // 32 + len(x["works"]) + int(x["id"] == n["home"])
        x["jobs"] = min(slots, x["population"]) if live else 0
        population += x["population"]
        distress = (
            (not live) * 5
            + (foreign and days < 12) * 2
            + (x["population"] - x["jobs"]) // 2
        )
        distress += int(habitat < 55) + 3 * (
            e["food"] < 0 or (machine and not n["bank"][1])
        )
        support = (
            (policy == "民生") * 2 + 3 * (x["focus"] == "民生") + int(kind == "意识")
        )
        support += int(society > 1) + int(n["civil"]["ideal"] == "自治" and foreign)
        x["morale"] = max(0, min(100, x["morale"] + 1 + support - distress))
        x["unrest"] = x["unrest"] + 1 if x["morale"] < 25 else 0
        if not live or x["morale"] < 25:
            continue
        jobs = x["jobs"]
        meals += 2 + eco // 2 + jobs // 2 + (4 if x["focus"] == "民生" else 0)
        if x["focus"] == "工业":
            workers += jobs
        elif x["focus"] == "科研":
            labs += jobs
        elif x["focus"] == "贸易":
            ports += 1
        if kind == "虚空":
            income[1] += len(x["works"])
        if kind == "意识" and x["id"] == n["home"]:
            n["scans"].extend(
                k
                for j in x["links"]
                for k in s["stars"][j]["links"]
                if k not in n["scans"]
            )
    if machine:
        income[1] -= (population + 1) // 2
        e["food"] = 0
    else:
        grain = meals - population + 1 + (4 if policy == "民生" else 0)
        if n["civil"]["ideal"] == "共生":
            grain += 2
        e["food"] = max(-12, min(80, e["food"] + grain))
        if e["food"] < 0 and day % 4 == 0:
            x = max(colonies, key=lambda x: x["population"])
            x["population"] = max(1, x["population"] - 1)
    if len(colonies) > 1 and day % (3 if knows(n, "迁徙船团") else 8) == 0:
        src = min(colonies, key=lambda x: x["morale"] - x["population"] * 3)
        dst = max(
            colonies, key=lambda x: x["morale"] + x["habitat"] - x["population"] * 5
        )
        if (
            src != dst
            and src["population"] > 1
            and dst["population"] < 8
            and dst["linked"]
            and kind != "蜂群"
        ):
            src["population"] -= 1
            dst["population"] += 1
            emit(
                s,
                "society",
                f"{src['name']} 移民迁入{dst['name']}",
                c,
                dst["id"],
                c,
                migration=True,
            )
    paths = [
        d for d, b in s["nations"].items() if not b["dead"] and d != c and pact(s, c, d)
    ]
    routes = min(ports + int(kind == "商业"), len(paths))
    e["trade"] = routes * (2 + market + 2 * (kind == "商业") + 3 * knows(n, "星际银行"))
    if kind == "蜂群":
        e["trade"] //= 2
    if s["age"]["sanctions"].get(c, 0) >= day:
        e["trade"] = 0
    income[1] += e["trade"] + level(n, "动力") // 2 + 3 * knows(n, "喷流回收")
    income[0] += ports + int(n["civil"]["ideal"] == "自由" and routes > 0)
    planned = 1 + workers // 3 + forge // 2 + machine + 3 * knows(n, "星环铸造")
    alloy = min(planned, max(0, (income[0] + n["bank"][0]) // 2))
    income[0] -= alloy * 2
    e["alloy"] += alloy
    e["rare"] += len(frontier.mines(s, c)) + int(day % (3 if forge >= 4 else 6) == 0)
    if policy == "巨构" and e["alloy"] >= 4 + relief_due(s,c) and e["rare"] and e["project"] < 20:
        e["alloy"] -= 4
        e["rare"] -= 1
        e["project"] += 1
        if e["project"] in (1, 10, 20):
            emit(s, "wonder", f"{c} · 环日天梯 {e['project']}/20", c, n["home"])
    if knows(n, "恒星采集器"):
        income[1] += 6
    if e["project"] >= 20:
        income[1] += 12
        e["rare"] += 1
    factions = n["factions"]
    popular = sum(x["morale"] for x in colonies) // len(colonies)
    fighting = any(c in k for k in s["wars"])
    for key, approval in {
        "军部": 38
        + 16 * fighting
        + 22 * (policy in ("远征", "固守"))
        + 10 * (n["civil"]["ideal"] == "秩序"),
        "实业": 37 + min(26, workers + e["trade"]) + 20 * (policy in ("通商", "巨构")),
        "民众": popular - 14 * fighting + 8 * (policy == "民生"),
    }.items():
        factions[key] = max(0, min(100, (2 * factions[key] + approval) // 3))
    n["legitimacy"] = sum(factions.values()) // 3
    if n["legitimacy"] < 40:
        income[1] -= 4
    if n["legitimacy"] >= 60:
        e["prosperity"] += 1
    if e["trade"]:
        e["prosperity"] += 1
    if day % 10 == 0 and min(factions.values()) < 40:
        issue = min(factions, key=factions.get)
        n["petition"] = dict(faction=issue, day=day)
        emit(s, "society", f"{c} · {issue}要求改革", c, n["home"], c)
    bonus = (kind == "商业") * routes + knows(n, "恒星采集器") * 4
    points = 3 + min(6, labs) + (policy == "科研") * 4 + bonus + level(n, "遗产") // 2
    if n["civil"]["ideal"] == "集体" and not fighting:
        points += 1
    if e.get("jointLabs"):
        points += 2
    advance(s, c, points)
    e.update(
        population=population, workers=workers, labs=labs, routes=routes, science=points
    )


def score(s, c):
    n = s["nations"][c]
    e = n["economy"]
    land = sum(s["stars"][i]["linked"] for i in owned(s, c))
    return (
        4 * land
        + 2 * n["research"]["count"]
        + e["prosperity"] // 3
        + e["project"]
        + e["relief"]
    )


def finish(s):
    live = [c for c, n in s["nations"].items() if not n["dead"]]
    campaign.assembly(s, live)
    groups = countries(s)
    s["influence"] = {c: score(s, c) for c in live}
    if s["age"].get("mode")=="eternal":
        s["science"]={"levels":research_levels(s),"days":0}
        return "", ""
    if len(groups) <= 1:
        return (groups[0], "军事统一") if groups else ("", "平局")
    levels = research_levels(s)
    if array_unlocked(s, levels):
        winners, why = campaign.science_race(s)
        if winners:
            return winners, why
    else:
        s["science"] = {"levels": levels, "days": 0}
    if s["deadline"] and s["turn"] >= s["deadline"]:
        scores = {g: sum(s["influence"][c] for c in g) / len(g) for g in groups}
        top = [g for g in groups if scores[g] == max(scores.values())]
        return (top[0], "文明胜利") if len(top) == 1 else ("", "平局")
    return "", ""
