"""A local admiral coordinates a single front using yesterday's observations."""

from collections import deque

from games.starorbit.simulation import joint
from games.starorbit.simulation.world import alliance, owned, pact, pair


def distances(s, goals):
    # Geography is public. Traversability is checked separately with fresh intelligence.
    result = {i: 0 for i in goals}
    queue = deque(result)
    while queue:
        i = queue.popleft()
        for j in s["stars"][i]["links"]:
            if j not in result:
                queue.append(j)
                result[j] = result[i] + 1
    return result


def objective(s, c, default, seq):
    n = s["nations"][c]
    a = n["agent"]
    day = s["turn"]
    previous = a.pop("front", {})
    a.pop("relieve", None)
    intel = {int(i): v for i, v in n["known"].items() if v["turn"] == day}
    land = set(owned(s, c))
    home = n["home"]
    ally = alliance(s, c)
    # Respect peace signed today, even though ratification happens after orders.
    safe = {
        line.split()[1]
        for line in seq
        if line.split()[0] in ("互", "通", "盟", "密", "和")
    }
    for goods in s["age"].get("ratified", []):
        if c in goods:
            safe.update(set(goods) - {c})
    if s["ruleset"] >= 37:
        from games.starorbit.simulation import covert, intrigue

        safe.update(intrigue.protected(s, c, seq))
    wars = {k.replace(c, "") for k in s["wars"] if c in k} - safe

    def threat(i):
        return sum(v for d, v in intel[i]["ships"].items() if d in wars)

    def danger(i):
        return sum(threat(j) for j in [i, *s["stars"][i]["links"]] if j in intel)

    garrison = intel.get(home, {}).get("ships", {}).get(c, 0)
    if home in intel and (threat(home) or danger(home) >= max(3, garrison + 1)):
        a["relieve"] = home
        return home
    if s["ruleset"] >= 33 and wars and not danger(home):
        # Meet an advancing fleet on the capital's approaches. Never follow a
        # stale sighting or abandon the capital to chase a distant raider.
        screens = []
        for i in s["stars"][home]["links"]:
            if i not in land or i not in intel:
                continue
            force = max(
                (threat(j) for j in s["stars"][i]["links"] if j in intel),
                default=0,
            )
            here = intel[i]["ships"].get(c, 0)
            if force >= 4 and force > here:
                screens.append((force - here, intel[i]["guard"], -i))
        if screens:
            a["relieve"] = -max(screens)[2]
            return a["relieve"]
    if s["ruleset"] >= 34 and (point := joint.rendezvous(s, c)) is not None:
        a["relieve"] = point
        return point
    if s["ruleset"] >= 37 and (point := covert.objective(s, c, safe)) is not None:
        return point
    if a["policy"] == "固守":
        return (
            home
            if danger(home) or intel.get(default, {}).get("owner") not in (None, "", c)
            else default
        )
    if ally and s["ruleset"] < 34:
        for i, v in intel.items():
            if (
                v.get("capital")
                and v["owner"] == ally
                and danger(i) >= 3
                and danger(home) < 3
            ):
                a["relieve"] = i
                return i
    designated = a.get("target")
    target_owner = intel.get(designated, {}).get("owner")
    if designated in intel and not target_owner:
        return designated
    if (
        target_owner in safe
        or target_owner == c
        or (target_owner and pact(s, c, target_owner))
    ):
        designated = target_owner = None
    if not wars and not target_owner:
        return home if intel.get(default, {}).get("owner") in safe else default
    candidates = {}
    for i in land:
        for j in s["stars"][i]["links"]:
            k = intel.get(j)
            if not k or not (enemy := k["owner"]):
                continue
            if enemy not in wars and enemy != target_owner:
                continue
            if enemy in safe or pact(s, c, enemy):
                continue
            candidates.setdefault(enemy, set()).add(j)
    if not candidates:
        if default not in intel or intel[default]["owner"] in safe:
            return home
        return default
    # Open a peaceful frontier first. Do not abandon an ongoing push for a distant enclave.
    if (
        not target_owner
        and day < 16
        and default in intel
        and not intel[default]["owner"]
    ):
        return default
    # Both admiralties can derive the same reachable objective from shared
    # observations. Each still must muster locally and travel real lanes.
    if s["ruleset"] >= 34 and ally and not target_owner and f"解 {ally}" not in seq:
        joint_targets = []
        for enemy, border in candidates.items():
            if pair(ally, enemy) not in s["wars"]:
                continue
            for j in border:
                adjacent = [intel[i] for i in s["stars"][j]["links"] if i in intel]
                if any(x["owner"] == ally for x in adjacent):
                    strength = sum(
                        x["ships"].get(x["owner"], 0)
                        for x in adjacent
                        if x["owner"] in (c, ally)
                    )
                    joint_targets.append(
                        (bool(intel[j].get("capital")), strength - threat(j), -j, enemy)
                    )
        if joint_targets:
            _, _, neg, foe = max(joint_targets)
            a["front"] = {
                "enemy": foe,
                "star": -neg,
                "ally": ally,
                "until": day + 12,
                "hold": day + 4,
            }
            return -neg
    capitals = {k["owner"]: i for i, k in intel.items() if k.get("capital")}

    def rank(d):
        history = s["age"].get("fronts", {}).get(pair(c, d), {})
        exhausted = history.get("fatigue", {}).get(c, 0)
        return (
            d == target_owner,
            capitals.get(d) in candidates[d],
            d == previous.get("enemy") and day < previous["until"],
            d in capitals,
            bool(ally and pair(ally, d) in s["wars"]),
            a.get("proxy", {}).get("enemy") == d,
            a.get("claim") in candidates[d],
            -exhausted,
            len(candidates[d]),
            d,
        )

    foe = max(candidates, key=rank)
    goals = (
        [designated]
        if target_owner == foe
        else [capitals[foe]]
        if foe in capitals
        else []
    )
    dist = distances(s, goals)

    def priority(j):
        k = intel[j]
        support = sum(
            intel[i]["ships"].get(c, 0)
            for i in s["stars"][j]["links"]
            if i in land and i in intel
        )
        return (
            j in goals,
            -dist.get(j, 0),
            previous.get("star") == j and day < previous.get("hold", 0),
            previous.get("star") in s["stars"][j]["links"],
            support - 2 * threat(j) - k["guard"] // 5,
            j == a.get("claim"),
            -j,
        )

    goal = max(candidates[foe], key=priority)
    a["front"] = dict(
        enemy=foe,
        star=goal,
        until=previous["until"]
        if previous.get("enemy") == foe and day < previous["until"]
        else day + 12,
        hold=previous["hold"] if previous.get("star") == goal else day + 4,
    )
    return goal


def rally(s, c, groups, goal, fuel):
    """Concentrate before crossing the border. No orders on behalf of an ally."""
    n = s["nations"][c]
    a = n["agent"]
    last = a.pop("rally", {})
    k = n["known"].get(str(goal))
    if (
        not k
        or k["turn"] != s["turn"]
        or not (enemy := k["owner"])
        or pact(s, c, enemy)
    ):
        return None
    borders = [i for i in s["stars"][goal]["links"] if s["stars"][i]["owner"] == c]
    if not borders:
        return None

    def strength(i):
        return max(0, groups.get(i, 0) - reserve(s, c, i))

    stage = max(
        borders,
        key=lambda i: (s["stars"][i]["linked"], strength(i), i == last.get("at"), -i),
    )
    ready = min(max(0, fuel) // 3, sum(strength(i) for i in borders))
    start = last["since"] if last.get("goal") == goal else s["turn"]
    defenders = sum(v for d, v in k["ships"].items() if not pact(s, c, d))
    need = max(4, defenders + 2 + k["guard"] // 7)
    # Loss of supply, a smaller navy, or a prolonged siege lowers the force we can muster.
    capacity = sum(strength(i) for i in groups)
    need = min(need, max(3, capacity * 2 // 3))
    if s["turn"] - start >= 4:
        need = min(need, max(2, defenders + 1))
    phase = "突击" if ready >= need else "集结"
    a["rally"] = dict(
        at=stage,
        goal=goal,
        enemy=enemy,
        ready=ready,
        need=need,
        since=start,
        phase=phase,
    )
    return a["rally"]


def reserve(s, c, i):
    x = s["stars"][i]
    if x["owner"] != c:
        return 0
    if i == s["nations"][c]["home"]:
        return 2
    return int(bool(x.get("vein")) or i == 0)
