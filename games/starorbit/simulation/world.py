"""Symmetric world, fog of war and shared economic rules."""

from collections import Counter

from games.starorbit.simulation.founding import prepare, roster
from games.starorbit.simulation.sectors import layout

IDS = roster(4)
RULESET = 37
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
    civil=config.get("civilizations")
    if not civil and len(ids)>8:
        raise ValueError("经典战役最多 8 国")
    size=config.get("size") if civil else None
    shape=config.get("shape","盘状") if civil else "盘状"
    stars=layout(seed,len(ids),width,size=size,shape=shape)
    if size is not None:
        width=(size-1)//len(ids)
    s = {
        "seed": seed,
        "ruleset": RULESET if config.get("civilizations") else min(22, RULESET),
        "turn": 0,
        "serial": 0,
        "stars": stars,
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
    if s["ruleset"] == 16 and len(ids) > 2:
        # Persist the thresholds with the match. Older saves share the solo target.
        s["joint"] = {
            "target": (4 * len(s["stars"]) + 4) // 5,
            "wait": 5,
            "since": {},
            "ready": [],
        }
    from games.starorbit.simulation.frontier import seed_frontiers

    seed_frontiers(s, width)
    if s["ruleset"] >= 23:
        from games.starorbit.simulation.civilization import initialize
        initialize(s)
        if s["ruleset"]>=30:
            from .epochs import configure
            configure(s,config,width,shape)
        if s["ruleset"] >= 37:
            from . import politics

            politics.initialize(s)
    observe(s)
    return s


def reach(s, at, dist):
    v = {at}
    for _ in range(dist):
        v.update(j for i in list(v) for j in s["stars"][i]["links"])
    return v


def observe(s):
    garrisons={}
    for ship in s["ships"]:
        garrisons.setdefault(ship["at"],Counter())[ship["of"]]+=1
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
                **(
                    {"capital": True}
                    if s.get("ruleset", 1) >= 32
                    and x["owner"]
                    and s["nations"][x["owner"]]["home"] == i
                    else {}
                ),
                "ships": dict(garrisons.get(i, {})),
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
    shared = [k for k, v in s.get("pacts", {}).items() if v == "密"]
    if federation_rules(s):
        shared.extend(s["allies"])
    for key in shared:
        for src, dst in (key, key[::-1]):
            for i, info in s["nations"][src]["known"].items():
                other = s["nations"][dst]["known"]
                if (
                    info["turn"] == s["turn"]
                    and not info.get("source")
                    and other.get(i, {}).get("turn", -1) < s["turn"]
                ):
                    other[i] = dict(info, source=src)
    if s.get("ruleset", 1) >= 20:
        for seat, nation in s["nations"].items():
            record_contacts(s, seat, nation)


def record_contacts(s, seat, nation):
    """Commit sightings after simultaneous orders. The other side may still be unaware."""
    log = nation.setdefault("first_contacts", {})

    def meet(peer, via, at=None):
        if peer in s["nations"] and peer != seat and peer not in log:
            log[peer] = {"turn": s["turn"], "via": via, "at": at}

    for i, info in sorted(nation["known"].items(), key=lambda item: int(item[0])):
        # A traded report can be older than the day it reached this observer.
        shared = info.get("source")
        if info["turn"] != s["turn"] and not shared:
            continue
        meet(info["owner"], "共享情报" if shared else "星系侦察", int(i))
        for peer, count in info["ships"].items():
            if count:
                meet(peer, "共享情报" if shared else "发现舰队", int(i))
    for e in s["events"]:
        if e.get("private") and seat not in e["private"]:
            continue
        site = e.get("at")
        seen = nation["known"].get(str(site), {}).get("turn") == s["turn"]
        if e["kind"] == "battle" and (seen or seat in e["participants"]):
            for peer in e["participants"]:
                if e.get("lane"):
                    meet(peer, "航道遭遇")
                else:
                    meet(peer, "舰队交战", site)
        elif e["kind"] == "move" and seen:
            meet(e["c"], "发现舰队", site)
        elif e["kind"] == "claim" and seat in (e["c"], e.get("old")):
            meet(e["c"] if seat == e.get("old") else e.get("old"), "星系易主", site)
        elif e["kind"] == "broadcast" and seat in e["to"]:
            meet(e["c"], "收到广播")
        elif e["kind"] in ("mail", "offer") and seat in e["to"]:
            meet(e["c"], "外交通讯")
        elif e["kind"] in ("war", "pact", "trade", "tribute", "cede") and seat in (e["c"], e.get("other")):
            meet(e["c"] if seat == e.get("other") else e.get("other"), "外交通讯")


def can_address(s, c, d):
    return s.get("ruleset", 1) < 20 or d in s["nations"][c].get("first_contacts", {})


def diplomatic_peers(s, c):
    return [d for d in s["nations"] if d != c and active(s, d) and can_address(s, c, d)]


def address_book(s, c):
    if s.get("ruleset", 1) < 22:
        return ""
    names = [
        f"{d}={s['nations'][d]['nick']}" for d in [c, *diplomatic_peers(s, c)]
        if s["nations"][d].get("nick")
    ]
    if not names:
        return ""
    return "。信中称国名，指令用代号。" + "、".join(names) + "。"


def contact_brief(s, c):
    if s.get("ruleset", 1) < 20:
        return ""
    peers = "".join(diplomatic_peers(s, c)) or "无"
    if s.get("ruleset", 1) >= 22:
        return f"可广播，定向仅限已接触国（{peers}）" + (address_book(s, c) or "。")
    return f"定向外交仅限已接触国（{peers}）。可向全体广播，侦察或收到对方信号后次日可联络。"


def emit(s, kind, text, c="", at=None, private="", **info):
    s["events"].append(dict(kind=kind, text=text, c=c, at=at, private=private, **info))


def active(s, c):
    return c in s["nations"] and not s["nations"][c]["dead"]


def cost(n, price):
    require(all(a >= b for a, b in zip(n["bank"], price)), f"库存不足，需矿能晶{price}")
    n["bank"] = [a - b for a, b in zip(n["bank"], price)]


def numbers(args, lo=0, hi=999):
    require(
        all(x.isdecimal() and len(x) <= max(5, len(str(hi))) and lo <= int(x) <= hi for x in args),
        "数值超出范围",
    )
    return list(map(int, args))


def site(s, i, c=None):
    i = numbers([i], 0, len(s["stars"]) - 1)[0]
    require(not c or s["stars"][i]["owner"] == c, "星系不属于你")
    return i


def target(s, c, d):
    require(c != d and active(s, d), "目标国家无效")
    require(can_address(s, c, d), "尚未接触该国，不能定向外交")
    return pair(c, d)


def alliance(s, c):
    return next((v.replace(c, "") for v in s["allies"] if c in v), None)


def federation_rules(s):
    return s.get("ruleset", 1) >= 17


def can_upgrade_truce(s, key):
    """A joint federal charter can upgrade an unpaid armistice, never end its protection."""
    return s.get("ruleset", 1) >= 27 and key in s["truces"] and not s["truces"][key]["payer"]


def countries(s):
    """Formal pairs share sovereignty. Command seats remain independent."""
    live = {c for c in s["nations"] if active(s, c)}
    if len(s["nations"]) == 2:
        return sorted(live)
    pairs = {g for g in s["allies"] if len(g) == 2 and set(g) <= live}
    return sorted(pairs | (live - set("".join(pairs))))


def research_levels(s):
    return {g: max(len(s["nations"][c].get("branches", [])) for c in g) for g in countries(s)}


LEGACY_VICTORY = (
    "仅两种胜法：消灭所有外敌，或点满6项科技并连续3日领先最强对手至少2项。"
    "盟约须双方同意，联邦限两国，共享视野、分头指挥、共同获胜，科技取较高者。仅剩两国不能合并。到期未胜则平局。"
)
VICTORY = (
    "消灭所有外敌或科技胜。科技满6且连续3日领先最强对手≥2项，若对手达5项则改为连续3日维持银心阵列（连通0号星且运转≥2处晶脉）。"
    "换途径或成员重计。联邦须双方同意，限两国，共享视野同胜，科技取高，阵列合计。最后两国禁合并，到期未胜平局。"
)


def victory_rule(s):
    if "age" in s and s["age"].get("mode") in ("eternal","conquest","long"):
        from .epochs import GOALS
        return GOALS[s["age"]["mode"]]
    if "age" in s:
        return "统一银河，或第96日起满六项基础能力并维持银心阵列三天。第120日文明分最高胜，联邦取均值。"
    if s.get("ruleset", 1) >= 22:
        return VICTORY + "敌舰同日对向先在航道交战，未突破则返航。"
    return VICTORY if s.get("ruleset", 1) >= 21 else LEGACY_VICTORY


def array_unlocked(s, levels=None):
    if s.get("ruleset", 1) < 21:
        return False
    if "age" in s:
        return bool(s["age"]["arrayDay"]) and s["turn"] >= s["age"]["arrayDay"]
    if levels is None:
        levels = research_levels(s)
    return sum(v >= 5 for v in levels.values()) >= 2


def alliance_brief(s, c):
    """Public research and alliance alerts, never enemy holdings behind fog."""
    if federation_rules(s):
        scores = research_levels(s)
        levels = " ".join(f"{group}{v}" for group, v in scores.items())
        race = s.get("science", {})
        status = f"科技{levels}。" if s.get("ruleset", 1) >= 21 else f"科技进度（联邦合列）{levels}。"
        if race.get("mode") == "array":
            reply = "保持连通和供晶" if c in race["bloc"] else "可夺银心、断供或破坏晶脉"
            return status + f"{race['bloc']}银心阵列{race['days']}/3，{reply}。"
        if array_unlocked(s, scores):
            return status + "银心阵列已开放，满6项可争夺。"
        if race.get("days"):
            reply = "守住领地" if c in race["bloc"] else "速追至5项或消灭领先方"
            status += f"{race['bloc']}科技领先{race['days']}/3，{reply}。"
        elif s.get("ruleset", 1) < 21 and any(v >= 5 and c not in group for group, v in scores.items()):
            status += "对手已达5项，其存续时无法拉开两项差距，优先军事统一。"
        return status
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
    extra = 2 if "战时内阁" in s["nations"][c].get("research", {}).get("perks", []) else 0
    return min(16, 8 + len(owned(s, c)) // 3 + extra)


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
        # New campaigns keep yesterday's bloc until settlement to announce an interrupted array.
        if s.get("ruleset", 1) < 21 and s.get("science", {}).get("bloc") == block:
            s.pop("science")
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
        name = "联邦" if kind == "盟" and federation_rules(s) else TREATIES[kind]
        emit(
            s,
            "pact",
            f"{c} {label} · 与 {peer} 的{name}终止",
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
