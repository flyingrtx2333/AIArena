"""Deterministic, simultaneous resolution. No provider or database dependencies."""

import random
from copy import deepcopy

SEATS = "ABCD"
NAMES = dict(zip(SEATS, ("听澜", "明焰", "霁月", "星遥")))
REALMS = ("炼气", "筑基", "金丹", "元婴", "化神")
LEVELS = (0, 12, 28, 48, 72)
SITES = ("藏剑峰", "丹霞谷", "碧灵潭", "云中坊")
PALACE = "上古仙府"
DROUGHT = "灵气枯竭"
DEMONS = "魔修入侵"
RAIN = "天降灵雨"
CALM = "风平浪静"
OMENS = {
    CALM: "诸境安宁，宜寻宝问道",
    PALACE: "天门洞开，仙府现世，仅一份传承",
    DROUGHT: "闭关修为减半，灵丹不受影响",
    DEMONS: "无人伏魔则全员损失 4 修为",
    RAIN: "闭关额外获得 3 修为，两处秘境各添一宝",
}
GEAR = {
    "惊鸿剑": "斗法与夺宝时战力 +3",
    "太虚经": "每次闭关额外获得 2 修为",
    "青莲灯": "抵御秘境凶险，渡劫之力 +3",
    "山河印": "战力 +3，渡劫之力 +4",
}
TREASURES = {
    "藏剑峰": ("惊鸿剑", "太虚经", "剑意残卷", "寒铁"),
    "碧灵潭": ("青莲灯", "千年灵芝", "玉髓", "朱果"),
    "天门": ("山河印", "九转金丹", "仙人遗蜕"),
}


def omen(seed, turn):
    if turn < 4 or turn % 4 > 1:
        return CALM
    index = turn // 4 - 1
    deck = [PALACE, DROUGHT, DEMONS, RAIN]
    random.Random(f"sky:{seed}:{index // 4}").shuffle(deck)
    return deck[index % 4]


def forecast(state):
    turn = state["turn"] + 1
    start = (turn + 3) // 4 * 4
    state["sky"] = omen(state["seed"], turn)
    state["forecast"] = {"turn": start, "name": omen(state["seed"], start)}


def create(seed, seats=SEATS, max_turns=40):
    if list(seats) != list(SEATS):
        raise ValueError("天道争锋需要四位修士")
    players = {}
    for seat, site in zip(SEATS, SITES):
        players[seat] = {
            "name": NAMES[seat],
            "realm": REALMS[0],
            "score": 0,
            "stones": 6,
            "herbs": 1,
            "stock": 0,
            "gear": [],
            "location": site,
            "move": "入世",
            "ally": "",
            "invite": "",
            "alive": True,
            "failed": False,
            "tribulations": 0,
        }
    state = {
        "seed": seed,
        "seats": list(seats),
        "max_turns": max_turns,
        "turn": 0,
        "players": players,
        "sites": {"藏剑峰": 4, "碧灵潭": 4, "天门": 0},
        "weather": CALM,
        "winner": "",
        "result": "",
        "news": [],
    }
    forecast(state)
    return state


def level(p):
    return sum(p["score"] >= x for x in LEVELS) - 1


def power(p):
    return 4 + 2 * level(p) + 3 * len({"惊鸿剑", "山河印"}.intersection(p["gear"]))


def thunder(p):
    return (
        5
        + (p["score"] - LEVELS[-1]) // 3
        + 2 * p["tribulations"]
        + 3 * ("青莲灯" in p["gear"])
        + 4 * ("山河印" in p["gear"])
    )


def training(p, sky):
    gain = 8 + 2 * ("太虚经" in p["gear"])
    return gain // 2 if sky == DROUGHT else gain + 3 * (sky == RAIN)


def choices(state, seat):
    players = state["players"]
    p = players[seat]
    sky = state["sky"]
    options = {"采药": "采灵草1、灵石3，修为+2"}
    if p["stones"] >= 2:
        options["闭关"] = f"耗2石，修为+{training(p, sky)}"
        if p["score"] >= LEVELS[-1]:
            options["渡劫"] = f"耗2石，劫力{thunder(p)}+随机1~10，达到10飞升"
    if p["herbs"]:
        options["炼丹"] = "耗1草炼两丹，自用一颗修为+7，另一颗挂牌3石"
    for site, count in state["sites"].items():
        if site == "天门":
            count = int(sky == PALACE and (count > 0 or (state["turn"] + 1) % 4 == 0))
        elif sky == RAIN and (state["turn"] + 1) % 4 == 0:
            count += 1
        if count:
            options[site] = f"探秘，余{count}份，可能获得" + "、".join(TREASURES[site])
    if sky == DEMONS:
        options["伏魔"] = "击退魔修，得4石、8修为"
    for target, q in players.items():
        if target == seat:
            continue
        if q["stock"] and p["stones"] >= 3:
            options["买" + target] = f"付{target}三石，服丹修为+11"
        extra = "背盟突袭" if p["ally"] == target else "斗法"
        options["攻" + target] = f"{extra}，击伤{target}并夺灵石，可打断渡劫"
    return options


def treaties(players, moves, invites, order, emit):
    betrayed = set()
    for s, p in players.items():
        t = p["ally"]
        if t and moves[s] == "攻" + t:
            betrayed.add(s)
    for s in sorted(betrayed):
        t = moves[s][-1]
        players[s]["ally"] = players[t]["ally"] = ""
        emit("betray", s, f"{NAMES[s]}撕毁盟书，剑锋转向{NAMES[t]}", target=t)
    for s in order:
        t = invites.get(s)
        if (
            not t
            or s in betrayed
            or t in betrayed
            or players[s]["ally"]
            or players[t]["ally"]
        ):
            continue
        if moves[s] == "攻" + t or moves[t] == "攻" + s:
            continue
        if invites.get(t) == s or players[t]["invite"] == s:
            players[s]["ally"], players[t]["ally"] = t, s
            emit("ally", s, f"{NAMES[s]}与{NAMES[t]}歃血立盟，约定相互护法", target=t)
    for s, p in players.items():
        t = invites.get(s)
        p["invite"] = (
            t
            if t
            and not p["ally"]
            and not players[t]["ally"]
            and s not in betrayed
            and moves[s] != "攻" + t
            else ""
        )
    return betrayed


def explore(site, group, state, rng, emit):
    players = state["players"]
    # Contest one find per site per turn. A trap consumes it as well.
    seeker = max(group, key=lambda s: power(players[s]) + rng.randint(1, 10))
    for s in group:
        if s != seeker:
            players[s]["score"] += 2
            emit("contest", s, f"{NAMES[s]}在{site}慢了一步，退而悟道")
    p = players[seeker]
    state["sites"][site] -= 1
    if "青莲灯" not in p["gear"] and rng.random() < (0.24 if site == "天门" else 0.14):
        p["score"] = max(0, p["score"] - 3)
        emit("trap", seeker, f"{NAMES[seeker]}误入{site}杀阵，负伤而返")
        return
    loot = rng.choice([item for item in TREASURES[site] if item not in p["gear"]])
    if loot in GEAR:
        p["gear"].append(loot)
    p["herbs"] += int(loot == "千年灵芝")
    p["stones"] += 5 if loot in ("寒铁", "玉髓") else 1
    p["score"] += 16 if site == "天门" else 6 if loot in GEAR else 10
    emit("loot", seeker, f"{NAMES[seeker]}踏入{site}，得「{loot}」", item=loot)


def combat(players, moves, betrayed, rng, emit):
    # Resolve from a single snapshot so attacking first cannot cancel a reply.
    losses = dict.fromkeys(SEATS, 0)
    stones = dict.fromkeys(SEATS, 0)
    locations = {s: p["location"] for s, p in players.items()}
    for target, defender in players.items():
        group = [s for s in SEATS if moves[s] == "攻" + target]
        if not group:
            continue
        ally = defender["ally"]
        defense = power(defender) + 2 * bool(ally) + rng.randint(1, 8)
        joint = any(players[s]["ally"] in group for s in group)
        attack = max(power(players[s]) + 4 * (s in betrayed) for s in group)
        attack += 4 * (len(group) - 1) + 3 * joint + rng.randint(1, 8)
        success = attack > defense
        who = "、".join(NAMES[s] for s in group)
        if success:
            losses[target] += 6 + 2 * (len(group) - 1)
            loot = min(defender["stones"], len(group) * 2)
            stones[target] -= loot
            rng.shuffle(group)
            for i in range(loot):
                stones[group[i % len(group)]] += 1
        for s in group:
            players[s]["location"] = locations[target]
            losses[s] += -4 if success else 2
        verb = "联剑围攻" if len(group) > 1 else "挑战"
        result = "破其道心" if success else "被护体罡气震退"
        emit(
            "fight",
            group[0],
            f"{who}{verb}{NAMES[target]}，{result}",
            group=group,
            target=target,
            success=success,
        )
    for s, p in players.items():
        p["score"] = max(0, p["score"] - losses[s])
        p["stones"] += stones[s]


def step(prev, actions):
    if prev["result"]:
        raise ValueError("本局已结束")
    state = deepcopy(prev)
    state["turn"] += 1
    turn, sky, players = state["turn"], state["sky"], state["players"]
    state["weather"] = sky
    rng = random.Random(f"resolution:{state['seed']}:{turn}")
    order = list(SEATS)
    rng.shuffle(order)
    events = []

    def emit(kind, seat, text, **extra):
        events.append(dict(type=kind, seat=seat, text=text, turn=turn, **extra))

    if turn % 4 == 0:
        emit("world", "", sky + " · " + OMENS[sky])
        if sky == PALACE:
            state["sites"]["天门"] = 1
        if sky == RAIN:
            for site in ("藏剑峰", "碧灵潭"):
                state["sites"][site] += 1
    moves, invites = {}, {}
    for s, p in players.items():
        cmd = actions[s]
        move, invite = cmd["move"], cmd.get("invite", "")
        if move not in choices(prev, s) or (
            invite and (invite not in players or invite == s)
        ):
            raise ValueError("无效修仙指令")
        p["move"] = moves[s] = move
        p["failed"] = bool(cmd.get("failed"))
        if invite:
            invites[s] = invite
    betrayed = treaties(players, moves, invites, order, emit)

    # Only pills on sale at the start of the turn may change hands.
    for s in order:
        move, p = moves[s], players[s]
        if move.startswith("买"):
            seller = players[move[-1]]
            p["location"] = "云中坊"
            if seller["stock"]:
                seller["stock"] -= 1
                seller["stones"] += 3
                p["stones"] -= 3
                p["score"] += 11
                emit(
                    "trade",
                    s,
                    f"{NAMES[s]}以三枚灵石购得{seller['name']}的灵丹",
                    target=move[-1],
                )
            else:
                p["score"] += 2
                emit("empty", s, f"{NAMES[s]}赶到云中坊时，灵丹已售罄")
    for s, p in players.items():
        move = moves[s]
        if move == "采药":
            p["location"] = "丹霞谷"
            p["herbs"] += 1
            p["stones"] += 3
            p["score"] += 2
            emit("gather", s, f"{NAMES[s]}采得灵草，寻获三枚灵石")
        elif move == "闭关":
            p["stones"] -= 2
            p["score"] += training(p, sky)
            emit(
                "train",
                s,
                f"{NAMES[s]}封洞静修，{('运转太虚经' if '太虚经' in p['gear'] else '凝气入丹田')}",
            )
        elif move == "炼丹":
            p["location"] = "丹霞谷"
            p["herbs"] -= 1
            p["stock"] += 1
            p["score"] += 7
            emit("brew", s, f"{NAMES[s]}一炉双丹，服下一颗，另一颗送往云中坊")
        elif move == "伏魔":
            p["location"] = "天门"
            p["score"] += 8
            p["stones"] += 4
            emit("slay", s, f"{NAMES[s]}迎击魔修，护住天下灵脉")
        elif move in state["sites"] or move == "渡劫":
            p["location"] = "天门" if move == "渡劫" else move
    for site in state["sites"]:
        group = [s for s in order if moves[s] == site]
        if group:
            explore(site, group, state, rng, emit)
    if sky == DEMONS and "伏魔" not in moves.values():
        for p in players.values():
            p["score"] = max(0, p["score"] - 4)
        emit("invasion", "", "无人迎战，魔修血祭天下，众修皆损四点修为")
    combat(players, moves, betrayed, rng, emit)
    passed = []
    for s in order:
        p = players[s]
        if moves[s] != "渡劫":
            continue
        if p["score"] < LEVELS[-1] or p["stones"] < 2:
            emit("interrupt", s, f"{NAMES[s]}阵基不稳，渡劫被迫中断")
            continue
        p["stones"] -= 2
        strength = thunder(p) + rng.randint(1, 10)
        if strength >= 10:
            passed.append((strength, s))
        else:
            p["score"] -= 5
            p["tribulations"] += 1
            emit("thunder", s, f"{NAMES[s]}未扛住九霄雷霆，劫灰中悟得一线生机")
    for s, p in players.items():
        old = prev["players"][s]
        p["realm"] = REALMS[level(p)]
        if level(p) > level(old):
            emit("realm", s, f"{NAMES[s]}破境，踏入{p['realm']}期")
        elif level(p) < level(old):
            emit("fall", s, f"{NAMES[s]}根基受损，跌回{p['realm']}期")
    if passed:
        # Order was shuffled before adjudication, including exact ties.
        best, winner = max(passed, key=lambda row: row[0])
        for value, s in passed:
            if s != winner:
                emit("near", s, f"{NAMES[s]}同渡天劫，劫力{value}，与仙位失之交臂")
        state["winner"] = winner
        state["result"] = f"{NAMES[winner]}飞升"
        emit("ascend", winner, f"{NAMES[winner]}以{best}点劫力叩开天门，独得仙位")
    elif turn >= state["max_turns"]:
        state["result"] = "天门已闭 · 无人飞升"
        emit("end", "", state["result"])
    if sky == PALACE and turn % 4 == 1:
        state["sites"]["天门"] = 0
    state["news"] = (prev["news"] + events)[-16:]
    forecast(state)
    return state, events
