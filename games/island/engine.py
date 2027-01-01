"""Deterministic survival on a network of beaches, forests and inland clearings."""

from collections import deque
from copy import deepcopy
from random import Random


RULES = [
    "八支三人小队从不同海滩登陆。每天全队执行一个指令，沿小径走一站，或留在原地采集、建营、交易、劫掠、警戒。",
    "渔滩、果林和绿洲产粮，椰林产木，沉船有两种物资。每人每天最多采 1 粮和 1 木。同地采集者轮流拿取。每天按地图种子抽签决定同一阶段的先后顺序。普通地点每 6 天补给，风暴会把补给冲上沉船。",
    "全岛可以挂单，用 3 粮换 2 木或反向交换，随后 3 天可被一队接单。劫掠同地小队可抢至多 3 粮、1 木。警戒或驻守自己的营地可阻止劫掠。",
    "5 木在空地建营，搬营会撤掉旧营。驻营每 3 天省 1 粮。每逢第 8 天风暴，营外小队必须花 2 木避险，否则损失 1 人。",
    "全队每天吃 1 粮，最后三分之一赛程的偶数日吃 2 粮。缺粮损失 1 人，归零淘汰。先走动和建营，再交易、劫掠、采集，最后结算饥饿、风暴与补给。",
    "仅剩一队或到期结算。存活者优先，淘汰越晚名次越高，再比积分。积分为生存天数，加每位生还者 5 分、营地 3 分、每粮 1 分、每两木 1 分，淘汰队只计生存天数。",
]

PROMPT = """AI荒岛求生。""" + "".join(RULES) + """
每日调用 function decide(g)，g.turn 是已结束天数，g.max_turns 是期限，g.stormIn 是距风暴的天数（1=今天）。
g.seat 是自己的字母，g.players 按 A-H 索引，含每队 {alive,at:地点编号,people:人数,camp:营地编号或null,offer:null或{give:"wood"或"food",until:含当日}}。
只有 g.players[g.seat] 有 food 和 wood 背包数量。g.nodes[编号] 为 {id,name,kind,food,wood,links:相邻编号数组}，
kind 为 beach 渔滩、grove 椰林、fruit 果林、spring 绿洲、wreck 沉船。一个地点可以有多队，只有一个营地。淘汰队的营地消失。
每 6 天结束时渔滩补 2 粮（最多 6）、椰林补 4 木（最多 9）、果林补 3 粮（最多 8）、绿洲补 3 粮（最多 9）。风暴后沉船补 8 粮和 5 木（最多 12 粮和 8 木）。
只能返回以下对象之一，非法操作或条件不满足时原地等待：
{kind:"move",to:相邻编号}，{kind:"gather"} 自动采两种物资，{kind:"camp"}，{kind:"guard"}，{kind:"wait"}，
{kind:"offer",give:"food"} 或 {kind:"offer",give:"wood"} 指自己付出的物资，替换旧单，不冻结库存，库存不足自动撤单，
{kind:"trade",target:"B"} 接其他队已有挂单，{kind:"raid",target:"B"} 劫掠移动后仍同地的敌队。目标为其他存活队字母。
例如 function decide(g){const p=g.players[g.seat],n=g.nodes[p.at];if(n.food)return {kind:'gather'};
const best=n.links.reduce((a,b)=>g.nodes[a].food>g.nodes[b].food?a:b);return {kind:'move',to:best}}
"""

_BUNDLE = {"food": 3, "wood": 2}
_DIRECTIONS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"]
_PLACES = {"beach": "渔滩", "grove": "椰林", "fruit": "果林", "spring": "绿洲", "wreck": "沉船"}
# Initial stock, six-day refill, maximum stock. Wrecks refill after storms.
_YIELD = {
    "beach": ("food", 4, 2, 6),
    "grove": ("wood", 6, 4, 9),
    "fruit": ("food", 6, 3, 8),
    "spring": ("food", 8, 3, 9),
}


def _map(rng):
    # Each pair of adjacent beaches shares a grove, a fruit orchard and a spring.
    kinds = ["beach"] * 8
    for _ in range(4):
        kinds.extend(rng.sample(["grove", "fruit"], 2))
    kinds += ["spring"] * 4 + ["wreck"]
    nodes = []
    directions = _DIRECTIONS * 2 + _DIRECTIONS[1::2] + [""]
    for i, kind in enumerate(kinds):
        node = dict(id=i, name=directions[i] + _PLACES[kind], kind=kind, links=[], food=0, wood=0)
        if kind == "wreck":
            node.update(food=8, wood=5)
        else:
            resource, supply, _, _ = _YIELD[kind]
            node[resource] = supply
        nodes.append(node)

    def link(a, b):
        nodes[a]["links"].append(b)
        nodes[b]["links"].append(a)

    for i in range(8):
        link(i, (i + 1) % 8)
        link(i, i + 8)
        link(i + 8, 8 + (i + 1) % 8)
        link(i + 8, 16 + i // 2)
    for j in range(4):
        link(16 + j, 16 + (j + 1) % 4)
        link(16 + j, 20)
    return nodes


def terrain(seed):
    return tuple(n["kind"] for n in _map(Random(seed)))


def _stats(p, day):
    p["score"] = p["out"] or day + 5 * p["people"] + 3 * (p["camp"] is not None) + p["food"] + p["wood"] // 2
    if p["alive"]:
        p["stat"] = f'{p["people"]} 人 · 粮 {p["food"]} · 木 {p["wood"]}' + (" · 营" if p["camp"] is not None else "")
    else:
        p["stat"] = f'第 {p["out"]} 天淘汰'


def create(seed: int, seats: list[str], max_turns: int) -> dict:
    if sorted(seats) != list("ABCDEFGH"):
        raise ValueError("荒岛求生须有八支小队")
    players = {}
    for i, seat in enumerate(seats):
        p = players[seat] = dict(
            at=i, people=3, food=6, wood=1, alive=True, camp=None, offer=None, out=0,
            harvested=0, trades=0, stolen=0, lost=0, hunger=0, storm=0,
        )
        _stats(p, 0)
    return dict(
        turn=0, max_turns=max_turns, seed=seed, seats=list(seats),
        nodes=_map(Random(seed)), players=players, activity={}, swaps=[], result="", winner="", ranking=[],
    )


def view(state, seat):
    players = {
        s: {key: p[key] for key in ("alive", "at", "people", "camp", "offer")}
        for s, p in state["players"].items()
    }
    me = state["players"][seat]
    players[seat].update(food=me["food"], wood=me["wood"])
    return deepcopy(dict(
        seat=seat, turn=state["turn"], max_turns=state["max_turns"],
        stormIn=8 - state["turn"] % 8, nodes=state["nodes"], players=players,
    ))


def validate(action):
    if not isinstance(action, dict):
        return False
    kind = action.get("kind")
    if kind in ("wait", "camp", "guard", "gather"):
        return len(action) == 1
    if len(action) != 2:
        return False
    if kind == "move":
        return type(action.get("to")) is int and 0 <= action["to"] <= 20
    if kind in ("trade", "raid"):
        seat = action.get("target")
        return isinstance(seat, str) and len(seat) == 1 and seat in "ABCDEFGH"
    return kind == "offer" and action.get("give") in ("wood", "food")


def _exchange(state, seat, target, log):
    players = state["players"]
    buyer, seller = players[seat], players[target]
    if not seller["offer"]:
        return False
    give = seller["offer"]["give"]
    want = "food" if give == "wood" else "wood"
    if seller[give] < _BUNDLE[give] or buyer[want] < _BUNDLE[want]:
        return False
    seller["offer"] = None
    seller[give] -= _BUNDLE[give]
    seller[want] += _BUNDLE[want]
    buyer[give] += _BUNDLE[give]
    buyer[want] -= _BUNDLE[want]
    buyer["trades"] += 1
    seller["trades"] += 1
    food, wood = (seat, target) if give == "food" else (target, seat)
    state["swaps"].append([food, wood])
    log.append(f"{food} 用 2 木向 {wood} 换了 3 粮")
    return True


def _collect(nodes, players, groups):
    for i, group in groups.items():
        node = nodes[i]
        for hand in range(3):
            for seat in group:
                p = players[seat]
                if p["people"] <= hand:
                    continue
                for resource in ("food", "wood"):
                    if node[resource]:
                        node[resource] -= 1
                        p[resource] += 1
                        p["harvested"] += 1


def _night(p, seat, day, limit, log):
    shelter = p["camp"] == p["at"]
    ration = 1 + (day * 3 > limit * 2 and day % 2 == 0) - (shelter and day % 3 == 0)
    if p["food"] < ration:
        p["hunger"] += 1
        p["people"] -= 1
        log.append(f"{seat} 断粮，损失 1 人")
    p["food"] = max(0, p["food"] - ration)
    if day % 8 == 0 and not shelter and p["people"]:
        if p["wood"] >= 2:
            p["wood"] -= 2
        else:
            p["storm"] += 1
            p["people"] -= 1
            log.append(f"{seat} 未能避开风暴，损失 1 人")
    if not p["people"]:
        p.update(alive=False, out=day, offer=None, camp=None)
        log.append(f"{seat} 队第 {day} 天淘汰")
    offer = p["offer"]
    if offer and (offer["until"] <= day or p[offer["give"]] < _BUNDLE[offer["give"]]):
        p["offer"] = None
    _stats(p, day)


def _finish(state):
    players = state["players"]

    def standing(seat):
        p = players[seat]
        return p["alive"], p["out"], p["score"]

    ranking = state["ranking"] = sorted(state["seats"], key=standing, reverse=True)
    first = ranking[0]
    if standing(first) == standing(ranking[1]):
        state["result"] = "无人幸存" if not players[first]["alive"] else "积分并列，平局"
    else:
        state["winner"] = first
        survivors = sum(p["alive"] for p in players.values())
        state["result"] = f"{first} 队" + ("成为唯一幸存者" if survivors == 1 else "以积分优势获救")


def step(state, actions):
    if state["result"]:
        raise ValueError("本轮已经结束")
    state = deepcopy(state)
    day = state["turn"] = state["turn"] + 1
    nodes, players = state["nodes"], state["players"]
    order = [s for s in state["seats"] if players[s]["alive"]]
    Random(f'{state["seed"]}/{day}').shuffle(order)
    orders = {s: actions[s] if validate(actions.get(s)) else {"kind": "wait"} for s in order}
    activity = state["activity"] = {}
    state["swaps"] = []
    log, groups = [], {}
    # Settle positions and competing claims before resolving attacks.
    for s in order:
        p, a = players[s], orders[s]
        here, kind = p["at"], a["kind"]
        if kind == "move" and a["to"] in nodes[here]["links"]:
            p["at"] = a["to"]
        elif kind == "camp" and p["wood"] >= 5 and all(q["camp"] != here for q in players.values()):
            p["camp"] = here
            p["wood"] -= 5
            log.append(f'{s} 在{nodes[here]["name"]}扎营')
        elif kind == "gather":
            groups.setdefault(here, []).append(s)
        elif kind != "guard":
            continue
        activity[s] = kind
    # Only offers visible when planning may be accepted today.
    for s in order:
        a = orders[s]
        if a["kind"] == "trade" and a["target"] != s and _exchange(state, s, a["target"], log):
            activity[s] = "trade"
    for s in order:
        p, a = players[s], orders[s]
        if a["kind"] == "offer" and p[a["give"]] >= _BUNDLE[a["give"]]:
            p["offer"] = dict(give=a["give"], until=day + 3)
            activity[s] = "offer"
            log.append(f"{s} 挂单" + ("用 2 木换 3 粮" if a["give"] == "wood" else "用 3 粮换 2 木"))
        if a["kind"] != "raid" or a["target"] == s:
            continue
        target = a["target"]
        other = players[target]
        if not other["alive"] or other["at"] != p["at"]:
            continue
        activity[s] = "raid"
        if other["camp"] == other["at"] or orders[target]["kind"] == "guard":
            log.append(f"{target} 守住了 {s} 的袭击")
            continue
        food, wood = min(3, other["food"]), min(1, other["wood"])
        other["food"] -= food
        other["wood"] -= wood
        other["lost"] += food + wood
        p["food"] += food
        p["wood"] += wood
        p["stolen"] += food + wood
        log.append(f"{s} 从 {target} 抢走 {food} 粮、{wood} 木")
    _collect(nodes, players, groups)
    for i, group in groups.items():
        if len(group) > 1:
            log.append(f'{"、".join(group)} 在{nodes[i]["name"]}争采')
    for s in order:
        _night(players[s], s, day, state["max_turns"], log)
    if day % 6 == 0:
        for node in nodes[:-1]:
            resource, _, amount, cap = _YIELD[node["kind"]]
            node[resource] = min(cap, node[resource] + amount)
    if day % 8 == 0:
        wreck = nodes[-1]
        wreck.update(food=min(12, wreck["food"] + 8), wood=min(8, wreck["wood"] + 5))
        log.append("风暴过境，沉船补给刷新")
    if day >= state["max_turns"] or sum(p["alive"] for p in players.values()) <= 1:
        _finish(state)
    return state, log


def report(state, seat):
    p = state["players"][seat]
    return (
        f'{p["stat"]}。共采集 {p["harvested"]} 份，成交 {p["trades"]} 次，'
        f'抢到 {p["stolen"]} 份，被掠 {p["lost"]} 份。'
        f'饥饿损失 {p["hunger"]} 人，风暴损失 {p["storm"]} 人。'
    )


def _routes(nodes, start):
    # Breadth first. Each entry records both distance and the first step.
    routes = {start: (0, start)}
    queue = deque([start])
    while queue:
        at = queue.popleft()
        distance, first = routes[at]
        for to in nodes[at]["links"]:
            if to not in routes:
                routes[to] = distance + 1, first if distance else to
                queue.append(to)
    return routes


def bot(state, seat):
    """Local expeditions use the same public observation as strategy programs."""
    g = view(state, seat)
    players, nodes = g["players"], g["nodes"]
    p = players[seat]
    here, food, wood, camp = p["at"], p["food"], p["wood"], p["camp"]
    rivals = {s: q for s, q in players.items() if s != seat and q["alive"]}
    style = ord(seat) - ord("A")
    routes = _routes(nodes, here)
    if camp is not None and wood < 2 and routes[camp][0] == g["stormIn"] and food >= g["stormIn"]:
        return dict(kind="move", to=routes[camp][1])
    if wood >= 5 and camp is None and food > 1 and nodes[here]["kind"] != "grove":
        if not any(q["camp"] == here for q in rivals.values()):
            return dict(kind="camp")
    for s, q in rivals.items():
        if q["offer"]:
            sell = q["offer"]["give"]
            if (sell == "food" and food <= 4 and wood >= 2) or (sell == "wood" and food >= 5 and wood < 2):
                return dict(kind="trade", target=s)
        if (q["at"] == here and q["camp"] != here and g["turn"] % 3 == style % 3
                and (food < 2 or style % 3 == 1)):
            return dict(kind="raid", target=s)
    if not p["offer"]:
        if food >= 7 and wood < 2 and g["stormIn"] >= 3 and style % 3:
            return dict(kind="offer", give="food")
        if food in (2, 3) and wood >= 4 and not nodes[here]["food"]:
            return dict(kind="offer", give="wood")
    if here == camp and g["stormIn"] == 1 and not nodes[here]["food"] and food >= 2:
        return dict(kind="guard")
    need_wood = wood < 2 and (camp is None or g["stormIn"] <= 3) and food >= 3 and (g["stormIn"] <= 4 or food >= 7)
    build = style % 2 == 0 and wood < 5 and camp is None and food >= 5

    def value(i):
        node = nodes[i]
        distance, _ = routes[i]
        gain = min(3, node["food"])
        if need_wood or build:
            gain = max(gain, min(3, node["wood"]) * 1.5)
        crowd = sum(q["at"] == i for q in rivals.values())
        return gain - distance * 1.05 - crowd * 0.7 + (i == camp) * 0.55 + ((i + style) % 5) * 0.09

    best = max(routes, key=value)
    if best == here:
        return dict(kind="gather")
    return dict(kind="move", to=routes[best][1])
