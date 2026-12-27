"""Five-seat hidden roles with a shared drum mark and rechargeable hero skills."""

import random
from copy import deepcopy

SEATS = "ABCDE"
ROUNDS = 14
GOALS = {
    "主公": "与忠臣一起消灭反贼和内奸",
    "忠臣": "保护主公，消灭反贼和内奸",
    "反贼": "击败主公，防止内奸独活",
    "内奸": "先除掉忠臣与反贼，最后击败主公",
}
SKILLS = {
    "赵云": "银骑", "曹操": "夺粮", "孙尚香": "穿云",
    "诸葛亮": "照影", "黄忠": "裂甲", "周瑜": "焚书",
}
CARDS = {
    "杀": "攻击一人，造成 1 点伤害",
    "闪": "抵消一次杀",
    "桃": "回复 1 点体力，或救回濒死的武将",
    "战鼓": "标记一人，下一张对其打出的杀伤害加倍",
    "蓄势": "换掉所有手牌，获得 1 点战意",
    "承受": "放弃出闪，承受伤害",
    "不救": "保留手中的桃",
    "银骑": "造成 1 点伤害，末张手牌变为闪",
    "夺粮": "造成 1 点伤害，自己回复 1 点体力",
    "穿云": "弃掉对方所有闪，造成 1 点伤害",
    "照影": "私下查看对方身份，造成 1 点伤害",
    "裂甲": "清空对方战意，造成 1 点伤害",
    "焚书": "弃掉对方一张桃，造成 1 点伤害",
}


def _refill(state, seat):
    hand = state["players"][seat]["hand"]
    while len(hand) < 4:
        hand.append(state["deck"].pop())


def create(seed, seats=SEATS, max_turns=None, *, hero=None, role=None, practice=False):
    seats = list(seats)
    if seats != list(SEATS) or (hero is not None and hero not in SKILLS):
        raise ValueError("无效武将或席位")
    if role is not None and role not in GOALS:
        raise ValueError("无效身份")
    rng = random.Random(seed)
    roles = [*GOALS, "反贼"]
    heroes = list(SKILLS)
    for pool, first in ((roles, role), (heroes, hero)):
        if first:
            pool.remove(first)
        rng.shuffle(pool)
        if first:
            pool.insert(0, first)
    # Enough even if every order replaces four cards.
    deck = ["杀"] * 12 + ["闪"] * 4 + ["桃"] * 2 + ["战鼓"] * 2
    deck *= ROUNDS + 1
    rng.shuffle(deck)
    state = dict(
        seats=seats, players={}, deck=deck, active="A", order="A", phase="order",
        round=1, turn=0, attack=None, rescuers=[], mark="", log=[], result="", winner="",
    )
    for seat, name, identity in zip(seats, heroes, roles):
        hp = 4 if identity == "主公" else 3
        state["players"][seat] = dict(
            name=name, skill=SKILLS[name], role=identity, hp=hp, max_hp=hp, alive=True,
            ko_turn=None, damage=0, spirit=0, known=[], hand=["杀", "闪"],
        )
        if practice and seat == "A":
            state["players"][seat]["hand"].append("桃")
        _refill(state, seat)
    return state


def view(state, seat, *, replay=False):
    """Private seats see their own hand and discoveries. Only public AI replays reveal all roles."""
    result = {k: v for k, v in state.items() if k not in ("deck", "rescuers", "players")}
    result["players"] = {}
    for s, p in state["players"].items():
        public = {k: v for k, v in p.items() if k not in ("known", "hand", "role")}
        public["count"] = len(p["hand"])
        if replay or s == seat:
            public["hand"] = p["hand"]
        if (replay or seat == s or state["result"] or not p["alive"]
                or p["role"] == "主公" or s in state["players"].get(seat, {}).get("known", ())):
            public["role"] = p["role"]
        result["players"][s] = public
    return result


def choices(state):
    seat = state["active"]
    players = state["players"]
    menu = {}

    def add(card, target=""):
        label = card + (" → " + players[target]["name"] if target else "")
        menu[card + target] = dict(card=card, target=target, label=label)

    if not seat or "hand" not in players[seat]:
        return menu
    me = players[seat]
    if state["phase"] == "defend":
        add("闪")
        add("承受")
    elif state["phase"] == "rescue":
        add("桃")
        add("不救")
    else:
        for other, p in players.items():
            if seat == other or not p["alive"]:
                continue
            if "杀" in me["hand"]:
                add("杀", other)
            if me["spirit"] == 2:
                add(me["skill"], other)
            if "战鼓" in me["hand"] and state["mark"] != other:
                add("战鼓", other)
        if "桃" in me["hand"] and me["hp"] < me["max_hp"]:
            add("桃")
        add("蓄势")
    return menu


def _record(state, card, target="", effect=""):
    seat = state["active"]
    name = state["players"][seat]["name"]
    text = name + " · " + card
    if target and target != seat:
        text += " → " + state["players"][target]["name"]
    if effect:
        text += " · " + effect
    state["log"].insert(0, dict(turn=state["turn"], round=state["round"], seat=seat,
                                card=card, target=target, text=text))


def _end(state, result, roles=()):
    state.update(result=result, active="", phase="over", attack=None, rescuers=[])
    state["winner"] = ",".join(s for s, p in state["players"].items() if p["role"] in roles)


def _advance(state):
    state.update(phase="order", attack=None, rescuers=[])
    seats = state["seats"]
    i = seats.index(state["order"])
    while True:
        i = (i + 1) % len(seats)
        if i == 0:
            if state["round"] == ROUNDS:
                return _end(state, "平局")
            state["round"] += 1
        seat = seats[i]
        if state["players"][seat]["alive"]:
            state.update(active=seat, order=seat)
            _refill(state, seat)
            return


def _rescue(state):
    if state["rescuers"]:
        state.update(active=state["rescuers"].pop(0), phase="rescue")
        return
    target = state["attack"]["target"]
    p = state["players"][target]
    p.update(alive=False, ko_turn=state["turn"], hand=[], spirit=0)
    if state["mark"] == target:
        state["mark"] = ""
    state["log"][0]["text"] += f' · {p["name"]}出局（{p["role"]}）'
    alive = [p["role"] for p in state["players"].values() if p["alive"]]
    if alive == ["内奸"]:
        return _end(state, "内奸独胜", ("内奸",))
    if "主公" not in alive:
        return _end(state, "反贼胜利", ("反贼",))
    if "反贼" not in alive and "内奸" not in alive:
        return _end(state, "主忠胜利", ("主公", "忠臣"))
    _advance(state)


def _hit(state):
    attack = state["attack"]
    seat = attack["target"]
    p = state["players"][seat]
    damage = min(attack["damage"], p["hp"])
    p["hp"] -= damage
    state["players"][state["order"]]["damage"] += damage
    state["log"][0]["text"] += f' · {p["name"]} −{damage}'
    if p["hp"]:
        return _advance(state)
    seats = state["seats"]
    i = seats.index(seat)
    state["rescuers"] = [s for s in seats[i:] + seats[:i] if "桃" in state["players"][s]["hand"]]
    _rescue(state)


def _skill(me, other, target, card):
    me["spirit"] = 0
    if card == "银骑":
        me["hand"] = me["hand"][:3] + ["闪"]
    elif card == "夺粮":
        me["hp"] = min(me["max_hp"], me["hp"] + 1)
    elif card == "穿云":
        other["hand"] = [c for c in other["hand"] if c != "闪"]
    elif card == "照影":
        if target not in me["known"]:
            me["known"].append(target)
    elif card == "裂甲":
        other["spirit"] = 0
    elif card == "焚书" and "桃" in other["hand"]:
        other["hand"].remove("桃")


def step(previous, actions):
    seat = previous["active"]
    key = actions.get(seat)
    move = choices(previous).get(key) if isinstance(key, str) else None
    if not move or len(actions) != 1:
        raise ValueError("无效出牌")
    state = deepcopy(previous)
    state["turn"] += 1
    me = state["players"][seat]
    card, target = move["card"], move["target"]
    phase = state["phase"]
    if card in ("杀", "闪", "桃", "战鼓"):
        me["hand"].remove(card)
    if card in ("杀", "闪", "桃", "战鼓", "蓄势"):
        me["spirit"] = min(2, me["spirit"] + 1)

    if phase == "rescue":
        victim = state["attack"]["target"]
        _record(state, card, victim, "+1" if card == "桃" else "")
        if card == "桃":
            state["players"][victim]["hp"] = 1
            _advance(state)
        else:
            _rescue(state)
    elif phase == "defend":
        _record(state, card)
        if card == "闪":
            _advance(state)
        else:
            _hit(state)
    elif card == "桃":
        me["hp"] += 1
        _record(state, card, seat, "+1")
        _advance(state)
    elif card == "蓄势":
        me["hand"].clear()
        _refill(state, seat)
        _record(state, card)
        _advance(state)
    elif card == "战鼓":
        state["mark"] = target
        _record(state, card, target)
        _advance(state)
    else:
        other = state["players"][target]
        boosted = card == "杀" and state["mark"] == target
        if boosted:
            state["mark"] = ""
        state["attack"] = dict(source=seat, target=target, card=card, damage=2 if boosted else 1)
        _record(state, card, target, "战鼓 ×2" if boosted else "")
        if card == "杀" and "闪" in other["hand"]:
            state.update(active=target, phase="defend")
        else:
            if card == me["skill"]:
                _skill(me, other, target, card)
            _hit(state)
    return state, [state["log"][0]]
