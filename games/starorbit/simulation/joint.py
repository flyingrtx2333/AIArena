"""Reciprocal federation duty. Plan from yesterday's intel, commit after diplomacy."""

from collections import Counter

from . import technology
from .world import active, alliance, emit, fleet, owned, pact, pair

POWER = 5  # covers the outward jump and the survivors' return
TOUR = 4
INTERVAL = 8


def _front(s, c, ally):
    n = s["nations"][c]
    intel = {
        int(i): x
        for i, x in n["known"].items()
        if x["turn"] == s["turn"] and x.get("source") in (None, ally)
    }
    enemies = {key.replace(ally, "") for key in s["wars"] if ally in key}
    fronts = []
    for i, x in intel.items():
        if x["owner"] != ally:
            continue
        forces = Counter()
        for j in [i, *s["stars"][i]["links"]]:
            forces.update(intel.get(j, {}).get("ships", {}))
        for foe in sorted(enemies):
            if not forces[foe] or pact(s, c, foe) or pair(c, foe) in s["truces"]:
                continue
            # Prioritize an actual incursion, a threatened capital and joint lines.
            pressure = forces[foe] - x["ships"].get(ally, 0)
            score = (
                bool(x["ships"].get(foe)),
                bool(x.get("capital")),
                bool(forces[ally]),
                pressure,
                forces[foe],
                -i,
                foe,
            )
            fronts.append(score)
    if fronts:
        *_, strength, neg, foe = max(fronts)
        return -neg, foe, strength


def _detachment(s, c, strength):
    n = s["nations"][c]
    ships = fleet(s, c)
    stock = n["bank"][1]
    for goods in [deal["goods"] for deal in s.get("contracts", {}).values()] + s[
        "age"
    ].get("ratified", []):
        if goods.get(c, "").startswith("能"):
            stock -= int(goods[c][1:])
    limit = min(6, len(ships) // 3, strength + 1, (stock - 6) // POWER)
    if limit < 1:
        return []
    # Never strip the capital, a threatened position or a flagship's escorts.
    available = Counter(f["at"] for f in ships)
    land = set(owned(s, c))
    for i in land:
        available[i] -= 2 if i == n["home"] else 1
        for j in [i, *s["stars"][i]["links"]]:
            x = n["known"].get(str(j), {})
            if x.get("turn") == s["turn"]:
                available[i] -= sum(
                    k for d, k in x["ships"].items() if pair(c, d) in s["wars"]
                )
    units = []
    for f in sorted(ships, key=lambda f: (-f["stats"][2], -f["hp"], f["id"])):
        i = f["at"]
        if (
            i not in land
            or available[i] <= 0
            or f.get("formation")
            or f["name"] in technology.UNIQUE
            or f["hp"] * 2 < 6 + 3 * f["stats"][1]
        ):
            continue
        units.append(f["id"])
        available[i] -= 1
        if len(units) == limit:
            break
    return units


def plan(s):
    """Prepare one simultaneous, limited detachment per signatory."""
    age = s["age"]
    day = s["turn"] + 1
    for key in s["allies"]:
        for c, ally in (key, key[::-1]):
            if c in age.get("wings", {}) or age.get("nextGate", {}).get(c, 0) > day:
                continue
            front = _front(s, c, ally)
            if not front:
                continue
            at, foe, strength = front
            ids = _detachment(s, c, strength)
            if ids:
                s.setdefault("_joint", {})[c] = {
                    "ally": ally,
                    "at": at,
                    "foe": foe,
                    "ids": ids,
                    "until": day + TOUR,
                }


def duty(s, c):
    """Ships stay on the navy rolls but cannot also receive domestic move orders."""
    if c in s.get("_joint", {}):
        wing = s["_joint"][c]
        return set(wing["ids"]), len(wing["ids"]) * POWER
    return set(s["age"].get("wings", {}).get(c, {}).get("ids", [])), 0


def rendezvous(s, c):
    ally = alliance(s, c)
    wing = s.get("_joint", {}).get(ally) or s["age"].get("wings", {}).get(ally)
    if (
        wing
        and wing["ally"] == c
        and wing["until"] > s["turn"] + 1
        and s["stars"][wing["at"]]["owner"] == c
    ):
        return wing["at"]


def resolve(s):
    """Peace, withdrawal or a fallen partner cancels deployment before any shot."""
    age, day = s["age"], s["turn"]
    planned = s.pop("_joint", {})
    wings = age.get("wings", {})
    for c, wing in {**wings, **planned}.items():
        ally, foe, at = wing["ally"], wing["foe"], wing["at"]
        ships = [f for f in fleet(s, c) if f["id"] in wing["ids"]]
        valid = (
            active(s, c)
            and active(s, ally)
            and alliance(s, c) == ally
            and day < wing["until"]
            and s["stars"][at]["owner"] == ally
            and pair(ally, foe) in s["wars"]
            and not pact(s, c, foe)
            and pair(c, foe) not in s["truces"]
        )
        n = s["nations"][c]
        if c in planned:
            energy = POWER * len(ships)
            if not valid or not ships or n["bank"][1] < energy:
                continue
            n["bank"][1] -= energy
            age.setdefault("nextGate", {})[c] = day + INTERVAL
            age.setdefault("wings", {})[c] = wing
            dest, action = at, "增援"
        elif valid and ships and all(f["at"] == at for f in ships):
            wing["ids"] = [f["id"] for f in ships]
            continue
        else:
            del wings[c]
            if not ships or not active(s, c):
                continue
            dest, action, energy = n["home"], "撤回", 0
        for f in ships:
            f.pop("orbit", None)
            f.update(at=dest, tactic="防御")
        emit(
            s,
            "support",
            f"{c} 联防{action} · {len(ships)} 艘抵达 {dest} 星 · {energy} 能",
            c,
            dest,
            private=pair(c, ally),
            other=ally,
            relation=action,
            enemy=foe,
            energy=energy,
            units=[f["id"] for f in ships],
            until=wing["until"],
        )
