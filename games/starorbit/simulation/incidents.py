"""Local stories use the ordinary order book and are serialized with each turn."""

import random

from games.starorbit.simulation.world import emit, fleet, owned, pact

# Conditions in priority order. The final alternative always applies.
STORIES = {
    "meteor": (
        "陨石来袭", "铁镍小行星偏离碎石带，落点覆盖地表矿区。",
        [("fleet", "拦截成功，回收 10 矿"), ("民生", "疏散居民，基础产出暂停 1 天"),
         ("else", "矿区被毁，基础产出暂停 2 天，防御 −4")],
    ),
    "revolt": (
        "边境起义", "地方议会扣下了税船，民兵正向轨道港集结。",
        [("民生", "达成自治协议，民心 +25"), ("fleet", "保住港口，基础产出暂停 1 天"),
         ("else", "脱离帝国成为中立星系，有驻舰时改为基础产出暂停 2 天")],
    ),
    "signal": (
        "前超光速文明", "「{people}」刚把第一架望远镜送入轨道。它正对着我们的航标。",
        [("scan", "解读无线电，开启首次接触"), ("科研", "隐蔽观测，获得 5 晶"),
         ("else", "保持静默，文明独立发展")],
    ),
    "contact": (
        "来自地表的回信", "「{people}」反复发来同一张星图。他们在问，我们是不是也有故乡。",
        [("民生", "互设联络站，连通时每日 +1 晶"), ("scan", "交换星图，获得 6 晶"),
         ("else", "撤回信标，接触中止")],
    ),
    "ruins": (
        "冰下遗址", "裂隙下的人工甬道延伸到冰盖深处，尽头传来缓慢的敲击声。",
        [("scan", "定位密室，进入第二阶段"), ("工业", "开采外壁，获得 12 矿"),
         ("else", "冰层合拢，遗址封冻")],
    ),
    "vault": (
        "沉睡的方舟", "敲击来自一座即将断电的种子库。最后的电量只够开启一道舱门。",
        [("科研", "保存基因图谱，获得 8 晶"), ("民生", "播种远古作物，人口 +2，民心 +15"),
         ("else", "回收反应堆，获得 4 能")],
    ),
    "flare": (
        "恒星耀斑", "日冕抛射将扫过轨道电网，地面电站请求峰值预测。",
        [("scan", "错峰蓄能，获得 10 能"), ("贸易", "借用商船电池，电网幸存"),
         ("else", "电网过载，损失至多 8 能")],
    ),
    "refugees": (
        "流亡船团", "数十艘改装货船抵达锚地，舱内全是从战区撤离的家庭。",
        [("民生", "定居新家，人口 +2，民心 +10"), ("贸易", "商会接纳船员，获得 12 能"),
         ("else", "船团转向深空")],
    ),
    "yard": (
        "失联船坞", "漂流的自动船坞重新通电，仍在等待一支早已消失的舰队。",
        [("fleet", "修复当地所有己方舰船，获得 6 矿"), ("工业", "拆解龙骨，获得 14 矿"),
         ("else", "船坞解体，打捞 3 矿")],
    ),
    "market": (
        "巡游集市", "一支星际商队正在寻找安全的常驻港，同行的勘探师愿意出售矿样。",
        [("贸易", "开设商站，连通时每日 +2 能"), ("scan", "鉴定矿样，获得 4 晶"),
         ("else", "商队离港")],
    ),
}
NEXT = {"signal": "contact", "ruins": "vault"}
DECK = ("meteor", "signal", "revolt", "ruins", "flare", "refugees", "yard", "market")
LABEL = {"fleet": "结算时驻舰 ≥2", "scan": "侦察本星", "else": "否则"}

# One opportunity per empire in a battle, never a multiplier on every ship.
FIELDS = {
    "cover": ("残骸掩体", "首艘中弹的舰船减伤 1，防御姿态减伤 2"),
    "sling": ("引力弹弓", "新抵达的舰队首次命中敌舰时伤害 +1，突击舰 +2"),
    "echo": ("导航回声", "当日侦察本星或带侦察舰，首次命中敌舰时伤害 +2"),
    "rescue": ("救援拖船", "首次能挽救的致命伤保留 1 点舰体，最多抵消 2 点伤害"),
}
LOCAL_FIELD = {
    "meteor": "cover", "revolt": "sling", "signal": "echo", "contact": "echo",
    "ruins": "cover", "vault": "rescue", "flare": "echo", "refugees": "rescue",
    "yard": "rescue", "market": "sling",
}


def field_spec(key):
    title, rule = FIELDS[key]
    return dict(key=key, title=title, rule=rule)


def fields(s):
    if s.get("ruleset", 1) < 19:
        return
    for e in s.get("incidents", ()):
        if e.get("field"):
            yield e
    if s.get("front_event"):
        yield s["front_event"]


def battle_brief(s, c):
    """Limit reports to currently seen places the commander can reach this turn."""
    lines = []
    for e in fields(s):
        i = e["at"]
        k = s["nations"][c]["known"].get(str(i))
        if not k or k["turn"] != s["turn"]:
            continue
        if k["owner"] != c and not any(
            f["at"] == i or f["at"] in s["stars"][i]["links"] for f in fleet(s, c)
        ):
            continue
        lines.append(f"{i}星{e['field']['title']}，各国一次，{e['field']['rule']}。")
    return "".join(lines)


def forecast(s):
    """Advertise a one-day opening at a live front before anyone chooses orders."""
    s.pop("front_event", None)
    day = s["turn"]
    if (day < s.get("next_front", 2) or day >= (s["deadline"] or float("inf")) or s["result"]
            or len(s.get("incidents", ())) >= 2):
        return
    occupied = {e["at"] for e in s.get("incidents", ())}
    occupied.update(e["at"] for e in s["events"] if e["kind"] == "anomaly")
    choices = []
    for battle in s["events"]:
        if battle["kind"] != "battle" or battle.get("lane") or battle["at"] in occupied:
            continue
        i = battle["at"]
        x = s["stars"][i]
        sides = {f["of"] for f in fleet(s, at=i)}
        if x["owner"]:
            sides.add(x["owner"])
        ongoing = any(not pact(s, a, b) for a in sides for b in sides if a != b)
        incoming = any(f["at"] in x["links"] and any(not pact(s, a, f["of"]) for a in sides)
                       for f in s["ships"])
        if ongoing or incoming:
            choices.append((ongoing, i))
    if not choices:
        return
    rng = random.Random(f"front:{s['seed']}:{day}")
    ongoing, i = max(choices, key=lambda pair: (pair[0], rng.random()))
    keys = [k for k in FIELDS if k != s.get("last_front") and (not ongoing or k != "sling")]
    key = rng.choice(keys)
    field = field_spec(key)
    e = dict(topic="front", c="", at=i, start=day, due=day + 1, field=field,
             title=field["title"], story=field["rule"], kind="anomaly", private="")
    s.update(front_event=e, next_front=day + rng.randint(3, 4), last_front=key)
    announce(s, e, "forecast", "明日交火 · " + field["rule"])


def pending(s, c):
    return next((e for e in s.get("incidents", ()) if e["c"] == c), None)


def brief(s, c):
    e = pending(s, c)
    if not e:
        return ""
    i = e["at"]
    options = []
    for key, result in STORIES[e["topic"]][2]:
        if key == "scan":
            action = "已侦察" if e.get("scanned") else f"探 {i}"
        elif key in LABEL:
            action = LABEL[key]
        else:
            action = f"已{key}" if s["stars"][i].get("focus") == key else f"治 {i} {key}"
        options.append(f"{action}→{result}")
    return f"{i}星{e['title']}第{e['due']}日战后按首项满足者结算，" + " / ".join(options) + "。"


def announce(s, e, phase, detail):
    x = s["stars"][e["at"]]
    emit(s, "anomaly", f"{x['name']} · {e['title']} · {detail}", e["c"], e["at"],
         topic=e["topic"], title=e["title"], phase=phase, detail=detail, start=e["start"],
         due=e["due"], story=e["story"], participants=[e["from"]] if "from" in e and phase == "transfer" else [])


def open_story(s, x, topic, people=""):
    title, story, options = STORIES[topic]
    e = dict(topic=topic, title=title, story=story.format(people=people), people=people,
             c=x["owner"], at=x["id"], start=s["turn"], due=s["turn"] + 2,
             options=[[LABEL.get(key, key + "政策"), effect] for key, effect in options])
    if s.get("ruleset", 1) >= 19:
        e["field"] = dict(field_spec(LOCAL_FIELD[topic]), source=title)
    s.setdefault("incidents", []).append(e)
    announce(s, e, "open", f"第 {e['due']} 日结算")


def eligible(s, x, topic):
    c = x["owner"]
    if not c or not x["id"] or pending(s, c) or x.get("rest_until", -1) >= s["turn"]:
        return False
    if topic == "revolt":
        return (x["id"] != s["nations"][c]["home"] and x.get("focus") != "民生"
                and (not x["linked"] or x.get("morale", 70) < 45
                     or (not fleet(s, c, x["id"]) and x.get("settled", -10) >= s["turn"] - 5)
                     or x.get("occupied", -5) >= s["turn"] - 2))
    if topic == "refugees":
        return any(c in pair for pair in s["wars"])
    if topic in ("signal", "ruins", "market"):
        return not x.get("landmark") and not x.get(topic)
    return True


def spawn(s):
    day = s["turn"]
    if day < s.get("next_story", 3) or day + 2 > (s["deadline"] or float("inf")) or len(s.get("incidents", ())) >= 2:
        return
    # A dedicated stream keeps combat rolls and archive playback independent.
    rng = random.Random(f"stories:{s['seed']}:{day}")
    deck = s.setdefault("story_deck", [])
    if not deck:
        deck.extend(DECK)
        rng.shuffle(deck)
        if day == 3:
            deck[:] = rng.sample(["meteor", "signal"], 2) + ["revolt"] + [
                t for t in deck if t not in ("meteor", "signal", "revolt")
            ]
    for topic in deck:
        if topic in NEXT and day + 4 > (s["deadline"] or float("inf")):
            continue
        sites = [x for x in s["stars"] if eligible(s, x, topic)]
        if not sites:
            continue
        # Rotate exposure across eligible nations before choosing a star.
        counts = s.setdefault("story_counts", {})
        owners = sorted({x["owner"] for x in sites})
        least = min(counts.get(c, 0) for c in owners)
        c = rng.choice([c for c in owners if counts.get(c, 0) == least])
        sites = [x for x in sites if x["owner"] == c]
        if topic == "revolt":
            sites.sort(key=lambda x: (x["linked"], x.get("morale", 70), rng.random()))
            x = sites[0]
        else:
            x = rng.choice(sites)
        people = rng.choice(("潮汐议会", "织光者", "栖雾族", "沉星部落")) if topic == "signal" else ""
        open_story(s, x, topic, people)
        counts[c] = counts.get(c, 0) + 1
        deck.remove(topic)
        s["next_story"] = day + rng.choice((2, 3))
        return
    # A peace-only map may never become eligible for a refugee convoy.
    deck.clear()


def resolve_story(s, e, x, ships):
    c, topic, day = e["c"], e["topic"], s["turn"]
    n = s["nations"][c]
    bank = n["bank"]
    conditions = {"else", x.get("focus")}
    if len(ships) >= 2:
        conditions.add("fleet")
    if e.get("scanned"):
        conditions.add("scan")
    key, result = next((k, r) for k, r in STORIES[topic][2] if k in conditions)
    if topic in NEXT:
        x[topic] = True
        if key == "scan":
            announce(s, e, "next", result)
            open_story(s, x, NEXT[topic], e["people"])
            return
    if topic == "meteor":
        if key == "fleet":
            bank[0] += 10
        else:
            x["shutdown"] = day + int(key == "else")
            if key == "else":
                damage = min(x["guard"], 4)
                x["guard"] -= damage
                result = "陨石撞击，基础产出暂停 2 天" + (f"，防御 −{damage}" if damage else "")
    elif topic == "revolt":
        if key == "民生":
            gain = min(100 - x["morale"], 25)
            x["morale"] += gain
            result = f"达成自治协议，民心 +{gain}" if gain else "达成自治协议，民心已满"
        elif key == "fleet":
            x["shutdown"] = day
        elif (not fleet(s, at=x["id"]) and x["id"] != n["home"] and len(owned(s, c)) > 1):
            x.update(owner=None, linked=False, guard=0)
            result = "起义军占领港口，星系脱离帝国，转为中立"
        else:
            x["shutdown"] = day + 1
            result = "港区罢工，基础产出暂停 2 天"
    elif topic == "signal" and key == "科研":
        bank[2] += 5
    elif topic == "contact":
        if key == "民生":
            x["landmark"] = dict(name=e["people"] + "联络站", bonus=[0, 0, 1])
        elif key == "scan":
            bank[2] += 6
    elif topic == "ruins" and key == "工业":
        bank[0] += 12
    elif topic in ("vault", "refugees"):
        if key == "民生":
            people = max(0, min(6 - x["population"], 2))
            morale = min(100 - x["morale"], 15 if topic == "vault" else 10)
            x["population"] += people
            x["morale"] += morale
            result = result.split("，")[0] + f"，人口 +{people}，民心 +{morale}"
        elif key == "科研":
            bank[2] += 8
        elif key == "贸易":
            bank[1] += 12
        elif topic == "vault":
            bank[1] += 4
    elif topic == "flare":
        if key == "scan":
            bank[1] += 10
        elif key == "else":
            lost = min(8, bank[1])
            bank[1] -= lost
            result = f"电网过载，损失 {lost} 能"
    elif topic == "yard":
        if key == "fleet":
            for f in ships:
                f["hp"] = 6 + 3 * f["stats"][1]
            bank[0] += 6
        else:
            bank[0] += 14 if key == "工业" else 3
    elif topic == "market":
        if key == "贸易":
            x["landmark"] = dict(name="巡游商站", bonus=[0, 2, 0])
        elif key == "scan":
            bank[2] += 4
    announce(s, e, "resolved", result)


def advance(s):
    """Orders have executed and fleets have fought. Apply control changes before supply."""
    for event in s["events"]:
        if event["kind"] == "claim":
            x = s["stars"][event["at"]]
            x["settled"] = s["turn"]
            if event.get("old"):
                x["occupied"] = s["turn"]
    current = s.get("incidents", [])
    if not current:
        return
    busy = {event["c"] for event in current}
    s["incidents"] = []
    for e in current:
        x = s["stars"][e["at"]]
        if x["owner"] != e["c"]:
            # A captured observatory, unlike a revolt against the old government,
            # can change hands. Allow at least one fresh order before resolution.
            owner = x["owner"]
            due = max(e["due"], s["turn"] + 1)
            last_day = due + (2 if e["topic"] in NEXT else 0)
            if (owner and owner not in busy and "from" not in e and e["topic"] != "revolt"
                    and last_day <= (s["deadline"] or float("inf"))):
                busy.add(owner)
                e["from"] = e["c"]
                e.update(c=owner, start=s["turn"], due=due)
                e.pop("scanned", None)
                s["incidents"].append(e)
                announce(s, e, "transfer", f"新领主接手，第 {e['due']} 日结算")
                continue
            announce(s, e, "closed", "星系易主，原行动中止")
            x["rest_until"] = s["turn"] + 3
            continue
        if e["at"] in s["nations"][e["c"]]["scans"]:
            e["scanned"] = True
        if s["turn"] < e["due"]:
            s["incidents"].append(e)
            continue
        resolve_story(s, e, x, fleet(s, e["c"], e["at"]))
        x["rest_until"] = s["turn"] + 5
