"""Simultaneous fleet movement, salvos, territorial control and endgame."""

import math
import random
from collections import Counter
from copy import deepcopy
from itertools import combinations

from orders import diplomacy, issue
from world import (
    Invalid,
    active,
    alliance,
    emit,
    fleet,
    observe,
    owned,
    pair,
    stardate,
    war,
)


def combat(s, x):
    i = x["id"]
    owner = x["owner"]
    present = {f["of"] for f in fleet(s, at=i)}
    if owner:
        present.add(owner)
    for a, b in combinations(sorted(present), 2):
        if pair(a, b) not in s["allies"]:
            war(s, a, b)

    def group(c):
        return pair(c, alliance(s, c)) if alliance(s, c) else c

    armed = {group(f["of"]) for f in fleet(s, at=i)}
    if owner and x["guard"]:
        armed.add(group(owner))
    if len(armed) > 1:
        before = Counter(f["of"] for f in fleet(s, at=i))
        destroyed = Counter()
        # Simultaneous salvos. Each coalition splits fire across hostile groups.
        for dist in [5, 4, 3, 2, 1]:
            units = fleet(s, at=i)
            power = Counter()
            for f in units:
                atk, _armor, _speed, rng, _scan = f["stats"]
                power[group(f["of"])] += (
                    atk * (2 if dist == 1 else 1) if rng >= dist else 0
                )
            if owner and x["guard"] > 0:
                power[group(owner)] += math.ceil(x["guard"] / 3) if dist <= 3 else 0
            if len(power) < 2:
                break
            for g in sorted(power):
                hit = sum(power[h] for h in power if h != g) // (len(power) - 1)
                if owner and owner in g:
                    absorb = min(x["guard"], hit)
                    x["guard"] -= absorb
                    hit -= absorb
                targets = sorted(
                    (f for f in units if f["of"] in g),
                    key=lambda f: (f["hp"], -f["stats"][0]),
                )
                for f in targets:
                    if hit <= 0:
                        break
                    shield = f["stats"][1] // 3
                    damage = min(f["hp"], max(1, hit - shield))
                    hit -= damage + shield
                    f["hp"] -= damage
                    if f["hp"] <= 0:
                        destroyed[f["of"]] += 1
            s["ships"] = [f for f in s["ships"] if f["hp"] > 0]
        emit(
            s,
            "battle",
            x["name"]
            + " 交火 · "
            + " / ".join(
                f"{c} 损失 {destroyed[c]}/{v}" for c, v in sorted(before.items())
            ),
            min(before),
            i,
            participants=sorted(present),
            lost=dict(destroyed),
            forces=dict(before),
        )
    remaining = Counter(f["of"] for f in fleet(s, at=i))
    if len(set(map(group, remaining))) == 1 and remaining:
        winner = remaining.most_common()[0][0]
        if owner and (owner in group(winner) or x["guard"] > 0):
            return
        if len(remaining) > 1 and len(set(remaining.values())) == 1:
            winner = random.Random(s["seed"] + i * 100 + s["turn"]).choice(
                sorted(remaining)
            )
        x["owner"] = winner
        emit(
            s,
            "claim",
            f"{winner} " + ("攻占" if owner else "接管") + x["name"] + f" · {i}",
            winner,
            i,
            old=owner,
        )


def upkeep(s):
    for c, n in s["nations"].items():
        if n["dead"]:
            continue
        land = owned(s, c)
        if not land:
            n["dead"] = True
            s["ships"] = [f for f in s["ships"] if f["of"] != c]
            for name in ["allies", "wars"]:
                s[name] = [k for k in s[name] if c not in k]
            emit(s, "fall", f"{c} 失去最后一颗星，帝国覆灭", c)
            continue
        if n["home"] not in land:
            n["home"] = max(
                land, key=lambda i: (len(fleet(s, c, i)), sum(s["stars"][i]["prod"]))
            )
        open_lanes = {
            i
            for i in land
            if not any(pair(c, f["of"]) in s["wars"] for f in fleet(s, at=i))
        }
        supplied = {n["home"]} & open_lanes
        while True:
            new = {
                j for i in supplied for j in s["stars"][i]["links"] if j in open_lanes
            }
            if new <= supplied:
                break
            supplied |= new
        income = [0, 0, 0]
        for i in land:
            x = s["stars"][i]
            x["linked"] = i in supplied
            if not x["linked"]:
                continue
            for j in range(3):
                income[j] += x["prod"][j]
            cap = 7 if i == n["home"] else 0
            for w in x["works"]:
                mine, power, fort = w["stats"]
                income[0] += mine
                income[1] += power
                cap += fort * 4
            x["guard"] = min(cap, x["guard"] + 2)
        ships = fleet(s, c)
        income[1] -= math.ceil(len(ships) / 3)
        n["income"] = income
        n["bank"] = [max(0, v + inc) for v, inc in zip(n["bank"], income)]
        for f in ships:
            if f["at"] in supplied and n["bank"][1]:
                f["hp"] = min(f["hp"] + 2, 6 + 3 * f["stats"][1])
            elif not n["bank"][1]:
                f["hp"] = max(1, f["hp"] - 2)


def finish(s):
    live = [c for c in s["nations"] if active(s, c)]
    counters = {}
    joint = s["allies"] if len(s["nations"]) > 2 else []
    for k in joint + live:
        if sum(len(owned(s, c)) for c in k) >= s.get("target", 17):
            counters[k] = s["streak"].get(k, 0) + 1
    s["streak"] = counters
    winners = next((k for k, v in counters.items() if v >= 3), "")
    why = "联合称霸" if len(winners) > 1 else "独立称霸"
    if "core" in s:
        previous = s["core"]
        forces = {f["of"] for f in fleet(s, at=0)}
        owner = s["stars"][0]["owner"]
        holder = owner if owner and forces == {owner} else ""
        days = (previous["days"] if previous["holder"] == holder else 0) + 1 if holder else 0
        s["core"] = {"holder": holder, "days": days}
        if previous["holder"] and previous["holder"] != holder:
            emit(s, "core", f"{previous['holder']} 的银心控制被打断", previous["holder"], 0)
        if holder:
            emit(s, "core", f"{holder} 独占银心 · {days}/3 天", holder, 0)
            if days >= 3 and not winners:
                winners, why = holder, "银心霸主"
    if len(live) == 1:
        winners, why = live[0], "唯一幸存帝国"
    if s["turn"] > 30:
        changes = any(
            e["kind"] in ("battle", "claim", "fall", "cede", "core")
            or (e["kind"] == "pact" and "联盟" in e["text"])
            for e in s["events"]
        )
        s["quiet"] = 0 if counters or changes else s["quiet"] + 1
        if not winners and s["quiet"] >= 10:
            why = "加时僵局"
    if winners or why == "加时僵局":
        s["result"] = {"winners": winners, "reason": why}
        emit(s, "end", ("、".join(winners) or "平局") + " · " + why)
    elif s["turn"] == 30:
        emit(s, "extra", "常规赛结束，进入加时")


def visible(s, c, e):
    if e["private"]:
        return c in e["private"]
    if e["kind"] in ["war", "fall", "pact", "extra", "end", "broadcast", "core"]:
        return True
    if c in [e["c"], e.get("old")] or c in e.get("participants", []):
        return True
    k = s["nations"][c]["known"].get(str(e["at"]), {})
    return k.get("turn") == s["turn"]


def resolve(snapshot, orders, offers=None, messages=None):
    s = deepcopy(snapshot)
    s["turn"] += 1
    s["events"] = list(messages or [])
    orders = {c: orders.get(c, [])[:8] for c in s["nations"] if active(s, c)}
    diplomacy(s, orders, offers or {})
    moving = {}
    for c, seq in orders.items():
        for line in seq:
            try:
                issue(s, c, line, moving)
            except Invalid as e:
                emit(s, "invalid", f"{line} · {e}", c, private=c)
    for f in s["ships"]:
        f["at"] = moving.get(f["id"], f["at"])
    for x in s["stars"]:
        combat(s, x)
    upkeep(s)
    observe(s)
    finish(s)
    for c, n in s["nations"].items():
        notes = [e["text"] for e in s["events"] if visible(s, c, e)]
        n["report"] = (n["report"] + [f"{stardate(s['turn'])} " + x for x in notes])[
            -32:
        ]
    return s
