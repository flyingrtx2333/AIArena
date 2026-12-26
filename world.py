"""Symmetric world, fog of war and shared economic rules."""

from collections import Counter

from founding import prepare, roster
from sectors import layout

IDS = roster(4)
RULESET = 16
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
        "ruleset": RULESET,
        "turn": 0,
        "serial": 0,
        "stars": layout(seed, len(ids), width),
        "ships": [],
        "nations": {},
        "allies": [],
        "wars": [],
        "pacts": {},
        "council": {},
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
    prepare(s, config)
    if len(ids) > 2:
        # Persist the thresholds with the match. Older saves share the solo target.
        s["joint"] = {
            "target": (4 * len(s["stars"]) + 4) // 5,
            "wait": 5,
            "since": {},
            "ready": [],
        }
    from frontier import seed_frontiers

    seed_frontiers(s, width)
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
            seen.update(
                reach(
                    s,
                    f["at"],
                    1 + (f["stats"][4] - 1) // 2 + (f.get("tactic") == "侦察"),
                )
            )
        for i in seen:
            x = s["stars"][i]
            n["known"][str(i)] = {
                "turn": s["turn"],
                "owner": x["owner"],
                "guard": x["guard"],
                "ships": dict(Counter(f["of"] for f in fleet(s, at=i))),
                "works": len(x["works"]),
                **(
                    {"port": x.get("population", 1)}
                    if s.get("ruleset", 1) >= 6 and x.get("focus") == "贸易"
                    else {}
                ),
                **(
                    {"offline": x.get("offline", -1)}
                    if s.get("ruleset", 1) >= 3 and x.get("vein")
                    else {}
                ),
            }
        n["scans"] = []
    # Exchange fresh observations only, never relay a third party's intelligence.
    for key, kind in s.get("pacts", {}).items():
        if kind != "密":
            continue
        for src, dst in (key, key[::-1]):
            for i, info in s["nations"][src]["known"].items():
                other = s["nations"][dst]["known"]
                if (
                    info["turn"] == s["turn"]
                    and not info.get("source")
                    and other.get(i, {}).get("turn", -1) < s["turn"]
                ):
                    other[i] = dict(info, source=src)


def emit(s, kind, text, c="", at=None, private="", **info):
    s["events"].append(dict(kind=kind, text=text, c=c, at=at, private=private, **info))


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


def alliance_brief(s, c):
    """Public treaty ages and alerts only, never enemy holdings behind fog."""
    rule = s.get("joint")
    if not rule:
        return ""
    wait = rule["wait"]
    lines = [f"正式联盟同成员满{wait}天后合占{rule['target']}星连续3天同胜。"]
    for group, since in rule["since"].items():
        age = s["turn"] - since + 1
        days = s["streak"].get(group, 0)
        if days or group in rule["ready"]:
            intent = "守住领地" if c in group else "可联合他国夺其领地阻胜"
            lines.append(f"{group}已达标{days}/3，剩{3-days}次行动，{intent}。")
        elif age <= wait:
            lines.append(f"{group}盟龄{age}/{wait}天。")
    return "".join(lines)


def order_limit(s, c):
    return min(16, 8 + len(owned(s, c)) // 3)


TREATIES = {
    "盟": "正式联盟",
    "互": "互不侵犯",
    "通": "军事通行",
    "密": "秘密同盟",
    "和": "停战",
}


def pact(s, a, b):
    if a == b or b in (alliance(s, a) or ""):
        return "盟"
    return s.get("pacts", {}).get(pair(a, b))


def withdraw(s, c, d, breach=False):
    k = pair(c, d)
    kind = pact(s, c, d)
    if not kind:
        return
    if kind == "盟":
        block = next(g for g in s["allies"] if c in g and d in g)
        s["allies"].remove(block)
        s["streak"].pop(block, None)
        if rule := s.get("joint"):
            rule["since"].pop(block, None)
        peers = block.replace(c, "")
        if len(peers) > 1:
            s["allies"].append(peers)
    else:
        del s["pacts"][k]
        peers = d
    for peer in peers:
        s.get("exchanges", {}).pop(pair(c, peer), None)
        label = "毁约" if breach else "退出"
        emit(
            s,
            "pact",
            f"{c} {label} · 与 {peer} 的{TREATIES[kind]}终止",
            c,
            private=k if kind == "密" else "",
            other=peer,
            relation=label,
        )


def war(s, c, d):
    k = pair(c, d)
    withdraw(s, c, d, breach=True)
    if k not in s["wars"]:
        s["wars"].append(k)
        emit(s, "war", f"{c} 与 {d} 开战", c, other=d, relation="交战")
