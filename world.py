"""Symmetric world, fog of war and shared economic rules."""

from collections import Counter

from founding import prepare, roster
from sectors import layout

IDS = roster(4)
RES = "矿能晶"
BASE = [3, 3, 2, 1, 1]


class Invalid(Exception):
    pass


def require(ok, msg):
    if not ok:
        raise Invalid(msg)


def stardate(day):
    years, rest = divmod(day, 360)
    month, d = divmod(rest, 30)
    return f"{2200 + years}.{month + 1:02d}.{d + 1:02d}"


def pair(a, b):
    return "".join(sorted([a, b]))


def owned(s, c):
    return [x["id"] for x in s["stars"] if x["owner"] == c]


def fleet(s, c=None, at=None):
    return [
        f
        for f in s["ships"]
        if (not c or f["of"] == c) and (at is None or f["at"] == at)
    ]


def new_ship(s, c, at, name, stats):
    s["serial"] += 1
    s["ships"].append(
        {
            "id": s["serial"],
            "at": at,
            "of": c,
            "name": name,
            "stats": list(stats),
            "hp": 6 + 3 * stats[1],
        }
    )


def start(seed, config=None):
    if config is None:
        config = {"models": {c: "local" for c in IDS}}
    ids = roster(len(config["models"]))
    width = config.get("width", 6)
    s = {
        "seed": seed,
        "turn": 0,
        "serial": 0,
        "stars": layout(seed, len(ids), width),
        "ships": [],
        "nations": {},
        "allies": [],
        "wars": [],
        "streak": {},
        "events": [],
        "quiet": 0,
        "result": None,
    }
    for i, c in enumerate(ids):
        h = 1 + i * width
        s["nations"][c] = {
            "name": c + " 国",
            "home": h,
            "plan": "",
            "bank": [70, 65, 18],
            "tech": {"标准": BASE[:]},
            "known": {},
            "report": [],
            "dead": False,
            "income": [0, 0, 0],
            "scans": [],
        }
        for _ in range(5):
            new_ship(s, c, h, "标准", BASE)
    if config.get("mode") == "core":
        s["core"] = {"holder": "", "days": 0}
    prepare(s, config)
    observe(s)
    return s


def reach(s, at, dist):
    v = {at}
    for _ in range(dist):
        v.update(j for i in list(v) for j in s["stars"][i]["links"])
    return v


def observe(s):
    for c, n in s["nations"].items():
        seen = set(n["scans"])
        for i in owned(s, c):
            seen.update(reach(s, i, 1))
        for f in fleet(s, c):
            seen.update(reach(s, f["at"], 1 + (f["stats"][4] - 1) // 2))
        for i in seen:
            x = s["stars"][i]
            n["known"][str(i)] = {
                "turn": s["turn"],
                "owner": x["owner"],
                "guard": x["guard"],
                "ships": dict(Counter(f["of"] for f in fleet(s, at=i))),
                "works": len(x["works"]),
            }
        n["scans"] = []


def emit(s, kind, text, c="", at=None, private="", **info):
    s["events"].append(dict(kind=kind, text=text, c=c, at=at, private=private, **info))


def core_goal(s):
    if "core" not in s:
        return ""
    core = s["core"]
    return (
        f"另可派舰独占银心0号星连续3天单独获胜，任何他国舰队进入并存活即打断（含盟友）。"
        f"入口星系{s['stars'][0]['links']}，当前{core['holder'] or '无人'}守住{core['days']}/3天。"
    )


def active(s, c):
    return c in s["nations"] and not s["nations"][c]["dead"]


def cost(n, price):
    require(all(a >= b for a, b in zip(n["bank"], price)), f"库存不足，需矿能晶{price}")
    n["bank"] = [a - b for a, b in zip(n["bank"], price)]


def numbers(args, lo=0, hi=999):
    require(
        all(x.isdecimal() and len(x) <= 5 and lo <= int(x) <= hi for x in args),
        "数值超出范围",
    )
    return list(map(int, args))


def site(s, i, c=None):
    i = numbers([i], 0, len(s["stars"]) - 1)[0]
    require(not c or s["stars"][i]["owner"] == c, "星系不属于你")
    return i


def target(s, c, d):
    require(c != d and active(s, d), "目标国家无效")
    return pair(c, d)


def alliance(s, c):
    return next((v.replace(c, "") for v in s["allies"] if c in v), None)


def war(s, c, d):
    k = pair(c, d)
    if k in s["allies"]:
        s["allies"].remove(k)
        s["streak"].pop(k, None)
        emit(s, "pact", f"{c} 退出与 {d} 的联盟", c, other=d, relation="退出")
    if k not in s["wars"]:
        s["wars"].append(k)
        emit(s, "war", f"{c} 与 {d} 开战", c, other=d, relation="交战")
