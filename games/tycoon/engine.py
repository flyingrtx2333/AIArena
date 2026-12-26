"""Deterministic, one move per frame. All money is in whole coins."""

from random import Random

# Clockwise from the marina. Two sites share each district and building.
_LAYOUT = (
    ("启航港", 10),
    ("椰林湾", 0),
    ("风铃巷", 0),
    ("奇遇", 12),
    ("拿铁街", 1),
    ("豆香坊", 1),
    ("蜜桃町", 2),
    ("糖霜巷", 2),
    ("藏宝岛", 11),
    ("风车丘", 3),
    ("麦浪坡", 3),
    ("分红", 13),
    ("灯塔岬", 4),
    ("星光港", 4),
    ("热气球", 14),
    ("浪花滩", 5),
    ("日落湾", 5),
    ("艺术馆", 6),
    ("海洋馆", 6),
    ("奇遇", 12),
    ("乐园街", 7),
    ("彩虹桥", 7),
    ("度假村", 15),
    ("玫瑰堡", 8),
    ("白金庭", 8),
    ("藏宝岛", 11),
    ("云顶阁", 9),
    ("金帆楼", 9),
)
OUTER = len(_LAYOUT)
_INNER = (
    ("珍珠港", 22),
    ("樱花町", 16),
    ("花见桥", 16),
    ("琉璃塔", 17),
    ("星愿池", 12),
    ("水晶街", 17),
    ("云端桥", 18),
    ("飞行社", 18),
    ("海豚礁", 15),
    ("柠檬园", 19),
    ("柑橘桥", 19),
    ("钟楼街", 20),
    ("海盗湾", 11),
    ("钟表铺", 20),
    ("珊瑚桥", 21),
    ("海螺馆", 21),
)
SIZE = OUTER + len(_INNER)
# One-way crossings replace a step. Junctions on a ring are at least 8 apart.
BRIDGES = {4: 30, 18: 38, 34: 11, 42: 25}
INNER_SALARY = 200
SALARY = 360
SPECIAL = {
    22: "经过领 200 和 1 张顺风券，正好停靠再领 80",
    10: "经过领 360 和 1 张顺风券，正好停靠再领 120",
    11: "开启宝箱，随机获得 100 到 300",
    12: "抽一张奇遇卡，可能有收入或支出",
    13: "领取 80，每处地产再加 40",
    14: "获得 2 张顺风券，最多持有 3 张",
    15: "获得一次免租保护，最多持有 1 次",
}
CARDS = (
    ("灯塔修缮", -120),
    ("风暴保险", -80),
    ("帆船夺冠", 220),
    ("花车巡游", 140),
    ("拾到珍珠", 90),
    ("码头维护", -60),
)


def _site(name, icon):
    price = (
        0
        if icon in SPECIAL
        else (180 + icon * 30 if icon < 10 else 300 + (icon - 16) * 40)
    )
    return {
        "name": name,
        "icon": icon,
        "price": price,
        "detail": SPECIAL.get(icon, ""),
        "owner": "",
        "level": 0,
        "rent": 0,
        "pair": False,
    }


def create(seed, seats, max_turns=80, *, human=False, classic=False):
    seats = list(seats)
    first = 0 if human else seed % len(seats)
    order = seats[first:] + seats[:first]
    players = {
        s: {
            "pos": 0,
            "cash": 1800,
            "tickets": 2,
            "shield": False,
            "alive": True,
            "score": 1800,
            "plots": 0,
            "income": 0,
            "ko_turn": None,
        }
        for s in seats
    }
    return {
        "seed": seed,
        "seats": seats,
        "turn": 0,
        "max_turns": max_turns,
        "round": 1,
        "rounds": max_turns // len(seats),
        "order": order,
        "active": order[0],
        "players": players,
        "board": [_site(*item) for item in (_LAYOUT if classic else _LAYOUT + _INNER)],
        "bridges": {} if classic else {str(k): v for k, v in BRIDGES.items()},
        "log": [],
        "winner": "",
        "result": "",
    }


def value(site):
    """Building costs half the purchase price per upgrade."""
    return site["price"] * (site["level"] + 1) // 2 if site["level"] else 0


def rent(price, level, pair):
    return price * (0, 40, 85, 145)[level] * (2 if pair else 1) // 100


def revalue(state):
    players = state["players"]
    for p in players.values():
        p.update(score=p["cash"], plots=0)
    for site in state["board"]:
        if not site["owner"]:
            continue
        p = players[site["owner"]]
        p["plots"] += 1
        p["score"] += value(site)
        site["pair"] = _paired(state, site, site["owner"])
        site["rent"] = rent(site["price"], site["level"], site["pair"])


def _paired(state, site, seat):
    return any(
        t is not site and t["icon"] == site["icon"] and t["owner"] == seat
        for t in state["board"]
    )


def roll(state):
    # Card draws and skipped seats never shift the next player's dice stream.
    return Random(f"{state['seed']}/{state['round']}/{state['active']}").randint(1, 6)


def routes(state, pos, steps):
    """Yield paths including the starting cell. Old single-ring frames stay playable."""
    bridges = state.get("bridges", {})
    path = [pos]
    for _ in range(steps):
        pos = (
            (pos + 1) % OUTER
            if pos < OUTER
            else OUTER + (pos + 1 - OUTER) % len(_INNER)
        )
        path.append(pos)
    yield path
    for i, start in enumerate(path[:-1]):
        if str(start) in bridges:
            pos = bridges[str(start)]
            # A bridge leads onto a different ring. No second crossing this turn.
            yield path[: i + 1] + next(routes({}, pos, steps - i - 1))
            break


def choices(state):
    """Resolve only publicly known effects. Draw cards *after* a route is chosen."""
    if state["result"]:
        return {}
    seat = state["active"]
    p = state["players"][seat]
    die = roll(state)
    menu = {}
    for boost in range(1 + int(p["tickets"] > 0)):
        steps = die + boost
        for cross, trail in enumerate(routes(state, p["pos"], steps)):
            pos = trail[-1]
            reward = (
                SALARY if 0 in trail[1:] else INNER_SALARY if OUTER in trail[1:] else 0
            )
            site = state["board"][pos]
            cost, owner = site["price"], site["owner"]
            rival = bool(owner and owner != seat)
            fee = site["rent"] if rival and not p["shield"] else 0
            cash = p["cash"] + reward - fee
            pair = bool(cost and _paired(state, site, seat))
            path = {
                "die": die,
                "steps": steps,
                "boost": boost,
                "pos": pos,
                "path": trail,
                "lap": int(0 in trail[1:]),
                "reward": reward,
                "cross": bool(cross),
                "fee": fee,
                "shield": rival and p["shield"],
            }
            key, alt = ("AB", "CD", "EF", "GH")[cross * 2 + boost]
            menu[key] = dict(
                **path,
                action="停靠" if not cost else "路过",
                cost=0,
                rent=0,
                pair=False,
            )
            if not cost:
                continue
            if not owner:
                action, level = "买入", 1
            elif not rival and site["level"] < 3:
                action, level, cost = "升级", site["level"] + 1, cost // 2
            elif rival and site["level"] == 1 and not site["pair"]:
                action, level, cost = "收购", 1, cost * 3 // 2
            else:
                continue
            if cash >= cost:
                menu[alt] = dict(
                    **path,
                    action=action,
                    cost=cost,
                    rent=rent(site["price"], level, pair),
                    pair=pair,
                )
    return menu


def _special(st, p, icon):
    rng = Random(f"card/{st['seed']}/{st['round']}/{st['active']}")
    if icon == 14:
        p["tickets"] = min(3, p["tickets"] + 2)
        return "顺风券补给"
    if icon == 15:
        p["shield"] = True
        return "获得免租保护"
    name, change = {
        10: ("归港奖", 120),
        22: ("归港奖", 80),
        11: ("宝藏", rng.randrange(100, 301, 20)),
        12: rng.choice(CARDS),
        13: ("分红", 80 + 40 * p["plots"]),
    }[icon]
    p["cash"] += change
    return f"{name} {change:+}"


def _settle(st, seat, notes):
    """Sell the least valuable deeds first. Creditors receive only recovered cash."""
    p = st["players"][seat]
    deeds = sorted((t for t in st["board"] if t["owner"] == seat), key=value)
    for site in deeds:
        if p["cash"] >= 0:
            break
        amount = value(site) * 3 // 5
        p["cash"] += amount
        notes.append(f"变卖{site['name']} +{amount}")
        site.update(owner="", level=0, pair=False, rent=0)
    short = max(0, -p["cash"])
    if short:
        p.update(alive=False, cash=0, ko_turn=st["turn"])
        notes.append("破产")
    return short


def remaining(st):
    order = st["order"]
    return [
        s for s in order[order.index(st["active"]) + 1 :] if st["players"][s]["alive"]
    ]


def _advance(st):
    alive = [s for s in st["order"] if st["players"][s]["alive"]]
    upcoming = remaining(st)
    if len(alive) == 1 or (not upcoming and st["round"] >= st["rounds"]):
        top = max(st["players"][s]["score"] for s in alive)
        winners = [s for s in alive if st["players"][s]["score"] == top]
        winner = winners[0] if len(winners) == 1 else ""
        st.update(
            active="",
            winner=winner,
            result=f"{winner} 胜 · 总资产 {top}" if winner else "平局",
        )
    else:
        st["active"] = (upcoming or alive)[0]
        st["round"] += int(not upcoming)


def step(state, actions):
    seat = state["active"]
    opt = choices(state).get(actions.get(seat))
    if not opt:
        raise ValueError("无效的航线或交易")
    st = dict(
        state,
        turn=state["turn"] + 1,
        board=[t.copy() for t in state["board"]],
        players={s: p.copy() for s, p in state["players"].items()},
    )
    p = st["players"][seat]
    dest = st["board"][opt["pos"]]
    owner = dest["owner"]
    p["pos"] = opt["pos"]
    p["tickets"] -= opt["boost"]
    notes = []
    if opt["cross"]:
        notes.append("驶入内圈" if opt["pos"] >= OUTER else "驶出外圈")
    if opt["reward"]:
        p["cash"] += opt["reward"]
        p["tickets"] = min(3, p["tickets"] + 1)
        notes.append(f"过港 +{opt['reward']}")
    if not dest["price"]:
        notes.append(_special(st, p, dest["icon"]))
        if p["cash"] < 0:
            _settle(st, seat, notes)
    elif owner and owner != seat:
        landlord = st["players"][owner]
        if opt["shield"]:
            p["shield"] = False
            notes.append("免租")
        else:
            p["cash"] -= opt["fee"]
            paid = opt["fee"] - (_settle(st, seat, notes) if p["cash"] < 0 else 0)
            landlord["cash"] += paid
            landlord["income"] += paid
            notes.insert(0, f"付租给 {owner} −{paid}")
    if opt["cost"]:
        p["cash"] -= opt["cost"]
        if opt["action"] == "收购":
            st["players"][owner]["cash"] += opt["cost"]
        dest.update(owner=seat, level=dest["level"] + 1 if owner == seat else 1)
        notes.append(f"{opt['action']} −{opt['cost']}")
        if opt["pair"] and owner != seat:
            notes.append("连街双租")
    revalue(st)
    event = dict(
        type="move",
        seat=seat,
        turn=st["turn"],
        **opt,
        delta=p["cash"] - state["players"][seat]["cash"],
        text=" · ".join(notes) or "路过",
    )
    st["log"] = [event, *state["log"][:5]]
    _advance(st)
    return st, [event]
