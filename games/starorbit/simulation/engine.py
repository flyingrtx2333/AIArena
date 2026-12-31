"""Simultaneous fleet movement, salvos, territorial control and endgame."""

import math
import random
from collections import Counter, defaultdict
from copy import deepcopy
from itertools import combinations

from games.starorbit.simulation import campaign, civilization, frontier, galaxy_age, incidents, tactical
from games.starorbit.simulation.orders import diplomacy, issue
from games.starorbit.simulation.world import (
    Invalid,
    active,
    alliance,
    countries,
    diplomatic_peers,
    emit,
    federation_rules,
    fleet,
    observe,
    order_limit,
    owned,
    pact,
    pair,
    stardate,
    war,
)


def _legacy_salvos(s, x, present, hostile, group):
    """Exact pre-spatial resolution for saves through ruleset 7."""
    i, owner = x["id"], x["owner"]
    destroyed = Counter()
    branches = {c: s["nations"][c].get("branches", []) for c in present}
    # Determine every shot before applying damage, including return fire.
    for dist in [5, 4, 3, 2, 1]:
        units = fleet(s, at=i)
        power = Counter()
        priority = set()
        for f in units:
            c = f["of"]
            atk, _, _, rng, _ = f["stats"]
            tech = branches[c]
            if "导弹" in tech:
                rng += 1
            if "激光" in tech and dist <= 2:
                atk += 1
            if f.get("tactic") == "突击" and dist == 1:
                atk += 1
            power[c] += atk * (2 if dist == 1 else 1) if rng >= dist else 0
            if "航母" in tech and dist >= 4:
                power[c] += 1
            if f.get("tactic") == "集火":
                priority.add(c)
        if owner and x["guard"] > 0:
            power[owner] += math.ceil(x["guard"] / 3) if dist <= 3 else 0
        incoming = Counter()
        focused = set()
        for c, strength in power.items():
            enemies = {group(d) for d in power if hostile(c, d)}
            for g in enemies:
                candidates = tuple(d for d in g if d in power and hostile(c, d))
                incoming[candidates] += strength / len(enemies)
                if c in priority and strength:
                    focused.add(candidates)
        if not incoming:
            break
        for g in sorted(incoming):
            hit = int(incoming[g])
            if owner and owner in g:
                absorb = min(x["guard"], hit)
                x["guard"] -= absorb
                hit -= absorb
            targets = sorted(
                (
                    f
                    for f in units
                    if f["of"] in g
                    and f["hp"] > 0
                    and not (dist >= 4 and "隐身" in branches[f["of"]])
                ),
                key=lambda f: (
                    (-f["stats"][0], f["hp"])
                    if g in focused
                    else (f["hp"], -f["stats"][0])
                ),
            )
            for f in targets:
                if hit <= 0:
                    break
                shield = (
                    f["stats"][1] // 3
                    + int("护盾" in branches[f["of"]])
                    + int(f.get("tactic") == "防御")
                )
                damage = min(f["hp"], max(1, hit - shield))
                hit -= damage + shield
                f["hp"] -= damage
                if f["hp"] <= 0:
                    destroyed[f["of"]] += 1
        s["ships"] = [f for f in s["ships"] if f["hp"] > 0]
        for f in units:
            if (
                f.get("tactic") != "撤退"
                or not 0 < f["hp"] * 2 <= 6 + 3 * f["stats"][1]
            ):
                continue
            dest = next(
                (j for j in x["links"] if s.get("_rear", {}).get(j) == f["of"]),
                None,
            )
            if dest is not None:
                f["at"] = -1
                f["retreat"] = dest
                emit(
                    s,
                    "retreat",
                    f"{f['of']} 第{f['id']}舰撤往 {dest} 星",
                    f["of"],
                    i,
                )
    return destroyed


def combat(s, x):
    i = x["id"]
    owner = x["owner"]
    present = {f["of"] for f in fleet(s, at=i)}
    if owner:
        present.add(owner)

    def hostile(a, b):
        return not pact(s, a, b)

    for a, b in combinations(sorted(present), 2):
        if hostile(a, b):
            war(s, a, b)

    def group(c):
        return "".join(sorted(c + (alliance(s, c) or "")))

    armed = {f["of"] for f in fleet(s, at=i)}
    if owner and x["guard"]:
        armed.add(owner)
    if any(hostile(a, b) for a, b in combinations(armed, 2)):
        before = Counter(f["of"] for f in fleet(s, at=i))
        record = {}
        if s.get("ruleset", 1) >= 8:
            destroyed, record["action"] = tactical.engage(s, x)
        else:
            destroyed = _legacy_salvos(s, x, present, hostile, group)
        for c, losses in destroyed.items():
            if "age" in s and losses and "逆向工程" in s["nations"][c]["research"]["perks"]:
                s["nations"][c]["research"]["points"] += 2 * losses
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
            **record,
        )
    else:
        for ship in fleet(s, at=i):
            ship.pop("orbit", None)
    remaining = Counter(f["of"] for f in fleet(s, at=i))
    if len(set(map(group, remaining))) == 1 and remaining:
        winner = remaining.most_common()[0][0]
        if owner and (pact(s, owner, winner) or x["guard"] > 0):
            return
        if len(remaining) > 1 and len(set(remaining.values())) == 1:
            winner = random.Random(s["seed"] + i * 100 + s["turn"]).choice(
                sorted(remaining)
            )
        x["owner"] = winner
        if "age" in s and owner != winner:
            x["ruler"] = owner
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
            s["wars"] = [k for k in s["wars"] if c not in k]
            s["allies"] = [
                k.replace(c, "") for k in s["allies"] if len(k.replace(c, "")) >= 2
            ]
            s["pacts"] = {k: v for k, v in s.get("pacts", {}).items() if c not in k}
            emit(s, "fall", f"{c} 失去最后一颗星，帝国覆灭", c)
            continue
        if n["home"] not in land:
            if s.get("ruleset", 1) >= 32:
                # Move the government to a defensible core, not an advancing spearhead.
                domain = set(land)

                def refuge(i):
                    x = s["stars"][i]
                    interior = sum(j in domain for j in x["links"])
                    defenders = min(6, len(fleet(s, c, i)))
                    return (
                        x.get("culture") == c,
                        2 * interior + defenders,
                        x["guard"],
                        sum(x["prod"]),
                    )

                n["home"] = max(land, key=refuge)
            else:
                n["home"] = max(
                    land,
                    key=lambda i: (len(fleet(s, c, i)), sum(s["stars"][i]["prod"])),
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
            if "age" not in s:
                campaign.colony(x, income, s["turn"])
            if not x["linked"]:
                continue
            if x.get("zone") == "失落遗迹" and not x.get("excavated"):
                x["excavated"] = c
                n["research"]["points"] += 24
                emit(s, "tech", f"{c} 发掘{x['name']}失落遗迹 · 研究点 +24", c, i, private=c)
            if x.get("shutdown", -1) < s["turn"]:
                for j in range(3):
                    income[j] += x["prod"][j]
            if x.get("landmark"):
                for j, bonus in enumerate(x["landmark"]["bonus"]):
                    income[j] += bonus
            if frontier.enabled(s) and frontier.running(x, s["turn"]):
                income[2] += 3
            cap = 7 if i == n["home"] else 0
            if "age" in s:
                cap += (15 if i == n["home"] else 2) + n["legitimacy"] // 25
            for w in x["works"]:
                mine, power, fort = w["stats"]
                income[0] += mine
                income[1] += power
                cap += fort * 4
            x["guard"] = min(cap, x["guard"] + (4 if "age" in s and i == n["home"] else 2))
        if "age" in s:
            civilization.industry(s, c, income)
            if s["ruleset"]>=30:
                from .epochs import develop
                develop(s,c,income)
        ships = fleet(s, c)
        if campaign.modern(s):
            campaign.maintain(s, c, income)
            ships = fleet(s, c)
        else:
            income[1] -= math.ceil(len(ships) / 3)
        if s.get("ruleset",1)>=30:
            for f in ships:
                if f['name']=='焚天神兵':
                    income[1]-=12
                    if n["bank"][1]+income[1]<0:f["jammedUntil"]=s["turn"]+1
                if s["stars"][f["at"]].get("zone")=="危险禁区":f["hp"]=max(1,f["hp"]-3)
        n["income"] = income
        n["bank"] = [max(0, v + inc) for v, inc in zip(n["bank"], income)]
        for f in ships:
            if f["at"] in supplied and n["bank"][1]:
                repair = 2 + 2 * ("纳米复原" in n.get("research", {}).get("perks", []))
                f["hp"] = min(f["hp"] + repair, 6 + 3 * f["stats"][1])
            elif not n["bank"][1]:
                f["hp"] = max(1, f["hp"] - 2)


def finish(s):
    live = [c for c in s["nations"] if active(s, c)]
    if "age" in s:
        winners, why = civilization.finish(s)
        if why:
            s["result"] = {"winners": winners, "reason": why}
            emit(s, "end", "、".join(winners) + " · " + why if winners else why)
        return
    if federation_rules(s):
        s["streak"] = {}
        winners, why = campaign.races(s, live)
        frontier.standings(s, live)
        blocs = countries(s)
        if len(blocs) == 1:
            winners, why = blocs[0], "军事统一"
        elif not winners and (not blocs or s["turn"] >= s["deadline"]):
            why = "平局"
        if winners or why:
            s["result"] = {"winners": winners, "reason": why}
            emit(s, "end", "、".join(winners) + " · " + why if winners else why)
        return
    counters = {}
    joint = s["allies"] if len(s["nations"]) > 2 else []
    rule = s.get("joint")
    if rule:
        # The signing day is day one. A different set of signatories starts over.
        rule["since"] = {k: rule["since"].get(k, s["turn"]) for k in joint}
        rule["ready"] = []
    for k in joint + live:
        shared = rule and len(k) > 1
        target = rule["target"] if shared else s.get("target", 17)
        if sum(len(owned(s, c)) for c in k) < target:
            continue
        if shared:
            age = s["turn"] - rule["since"][k] + 1
            if age == rule["wait"]:
                rule["ready"].append(k)
                emit(s, "race", f"{k} 盟龄已满，明日可开始联合称霸倒计时", k[0])
            if age <= rule["wait"]:
                continue
        counters[k] = s["streak"].get(k, 0) + 1
        if shared and counters[k] < 3:
            emit(s, "race", f"{k} 联合称霸倒计时 · {counters[k]}/3", k[0])
    s["streak"] = counters
    winners = next((k for k, v in counters.items() if v >= 3), "")
    why = "联合称霸" if len(winners) > 1 else "独立称霸"
    alt, reason = campaign.races(s, live)
    if not winners and alt:
        winners, why = alt, reason
    if len(live) == 1:
        winners, why = live[0], "唯一幸存帝国"
    if frontier.enabled(s):
        frontier.standings(s, live)
        if not winners and s["turn"] >= s["deadline"]:
            score = s["influence"]
            leaders = [c for c in live if score[c] == max(score.values())]
            if len(leaders) == 1:
                winners, why = leaders[0], "影响力胜利"
            else:
                why = "影响力平局"
    elif s["turn"] > 30:
        changes = any(
            e["kind"] in ("battle", "claim", "fall", "cede")
            or (e["kind"] == "pact" and "联盟" in e["text"])
            for e in s["events"]
        )
        s["quiet"] = 0 if counters or changes else s["quiet"] + 1
        if (
            not winners
            and s["quiet"] >= 10
            and not any(s["nations"][c].get("progress") for c in live)
        ):
            why = "加时僵局"
    if winners or why in ("加时僵局", "影响力平局"):
        s["result"] = {"winners": winners, "reason": why}
        emit(s, "end", ("、".join(winners) or "平局") + " · " + why)
    elif s["turn"] == 30 and (s.get("ruleset", 1) < 11 or not s.get("deadline")):
        emit(s, "extra", "常规赛结束，进入加时")


def visible(s, c, e):
    if e["private"]:
        return c in e["private"]
    if e["kind"] in [
        "war",
        "fall",
        "pact",
        "extra",
        "end",
        "broadcast",
        "politics",
        "council",
        "crisis",
        "wonder",
        "race",
    ]:
        return True
    if c in [e["c"], e.get("old")] or c in e.get("participants", []):
        return True
    k = s["nations"][c]["known"].get(str(e["at"]), {})
    return k.get("turn") == s["turn"]


def intercept(s, moving):
    """Fight once per undirected lane, before landing or firing system defences."""
    lanes = defaultdict(list)
    for f in s["ships"]:
        if f["id"] in moving:
            lane = tuple(sorted((f["at"], moving[f["id"]])))
            lanes[lane].append(f)
    for (lo, hi), ships in sorted(lanes.items()):
        columns = {(f["at"], f["of"]) for f in ships}
        enemies = [
            (a, b) for a, b in combinations(sorted(columns), 2)
            if a[0] != b[0] and not pact(s, a[1], b[1])
        ]
        if not enemies:
            continue
        engaged = {column for opposing in enemies for column in opposing}
        ships = [f for f in ships if (f["at"], f["of"]) in engaged]
        sources = {f["id"]: f["at"] for f in ships}
        forces = Counter(f["of"] for f in ships)
        participants = "".join(sorted(forces))
        # Negative replay locations never alias a star or another lane in this galaxy.
        at = -(lo * len(s["stars"]) + hi)
        a, b = s["stars"][lo], s["stars"][hi]
        midpoint = [(u + v) / 2 for u, v in zip(a["p"], b["p"])]
        site = dict(id=at, p=midpoint, owner=None, guard=0)
        lost, action = tactical.engage(s, site, crossing=sources)
        through = set()
        for track in action["tracks"]:
            if track.get("returned") or "death" in track:
                del moving[track["id"]]
            else:
                through.add(track["id"])
        for move in s["events"]:
            if move["kind"] == "move" and move["ship_ids"][0] in sources:
                count = sum(k in through for k in move["ship_ids"])
                move.update(encounter=at, arrived=count, private=participants)
                move["text"] += f" · {count} 艘通过"
        report = " / ".join(f"{c} 损失 {lost[c]}/{v}" for c, v in sorted(forces.items()))
        emit(
            s, "battle", f"{lo}↔{hi} 航道遭遇 · {report}", min(forces), at,
            private=participants, lane=[lo, hi], participants=list(participants),
            lost=dict(lost), forces=dict(forces), action=action,
        )
        for (_, attacker), (_, defender) in enemies:
            war(s, attacker, defender)


def resolve(snapshot, orders, offers=None, messages=None):
    s = deepcopy(snapshot)
    s.pop(
        "core", None
    )  # Retire the old objective on resume, without rewriting archived turns.
    s["turn"] += 1
    s["events"] = []
    for event in messages or []:
        if s.get("ruleset", 1) >= 20 and event["kind"] in ("mail", "offer"):
            sender = event["c"]
            recipients = event.get("to", "")
            if not recipients or not set(recipients) <= set(diplomatic_peers(snapshot, sender)):
                emit(s, "invalid", "尚未接触该国，不能定向外交", sender, private=sender)
                continue
        s["events"].append(event)
    orders = {
        c: orders.get(c, [])[: order_limit(s, c)] for c in s["nations"] if active(s, c)
    }
    diplomacy(s, orders, offers or {})
    if s.get("ruleset", 1) >= 25 and "age" in s:
        galaxy_age.ratify(s)
        if s["ruleset"] >= 34:
            from . import joint, statecraft

            statecraft.attach_terms(s)
            joint.resolve(s)
    moving = {}
    for c, seq in orders.items():
        for line in seq:
            try:
                issue(s, c, line, moving)
            except Invalid as e:
                emit(s, "invalid", f"{line} · {e}", c, private=c)
    campaign.intelligence(s)
    if s.get("ruleset", 1) >= 22:
        intercept(s, moving)
    for f in s["ships"]:
        if f["id"] in moving:
            f.pop("orbit", None)
            f["at"] = moving[f["id"]]
    # Withdrawing vessels rejoin only after every system has fired.
    s["_rear"] = {
        x["id"]: x["owner"]
        for x in s["stars"]
        if x["owner"]
        and all(pact(s, x["owner"], f["of"]) for f in fleet(s, at=x["id"]))
    }
    for x in s["stars"]:
        combat(s, x)
    del s["_rear"]
    for f in s["ships"]:
        if "retreat" in f:
            f["at"] = f.pop("retreat")
    if s.get("ruleset", 1) >= 18:
        incidents.advance(s)
    if frontier.enabled(s):
        frontier.after_battles(s)
    if "age" in s:
        civilization.occupations(s)
    upkeep(s)
    if "age" in s:
        galaxy_age.encounters(s)
        galaxy_age.crisis(s)
        galaxy_age.relations(s)
    if frontier.enabled(s):
        frontier.tribute(s)
    if s.get("ruleset", 1) < 18:
        campaign.events(s)
    if frontier.commerce(s):
        frontier.deliveries(s,campaign.record_exchange)
        if s.get("ruleset", 1) >= 25 and "age" in s:
            galaxy_age.performance(s)
    if s.get("ruleset", 1) >= 32:
        from .statecraft import war_report

        war_report(s)
    if s.get("ruleset", 1) >= 35 and s.get("age", {}).get("wings"):
        # Keep casualties, retreats, lost territory and post-battle peace in
        # sync before publishing shared intel or handing over a dormant seat.
        joint.resolve(s, after_battles=True)
    if s.get("ruleset",1)>=30:
        from .epochs import succession
        succession(s)
    observe(s)
    if s.get("ruleset", 1) >= 37 and "age" in s:
        from . import covert, intrigue, politics

        intrigue.resolve(s)
        covert.resolve(s)
        politics.resolve(s)
    finish(s)
    if s.get("ruleset", 1) >= 18 and not s["result"]:
        incidents.spawn(s)
    if s.get("ruleset", 1) >= 19:
        incidents.forecast(s)
    for c, n in s["nations"].items():
        notes = [e["text"] for e in s["events"] if visible(s, c, e)]
        n["report"] = (n["report"] + [f"{stardate(s['turn'])} " + x for x in notes])[
            -32:
        ]
    return s
