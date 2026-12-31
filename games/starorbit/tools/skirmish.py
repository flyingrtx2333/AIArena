"""Offline exhibition match. No provider or model calls."""
from collections import Counter
from random import Random

from games.starorbit.simulation import campaign, incidents
from games.starorbit.simulation.engine import resolve
from games.starorbit.simulation.founding import adopt
from games.starorbit.simulation.world import array_unlocked, fleet, owned, start


def create(archive, seed, *, civilizations=False):
    if not 0 < seed < 2**31:
        raise ValueError("星图种子无效")
    config = {"demo": True, "civilizations": civilizations, "width": 4, "limit": 72,
                  "models": {c: "电脑" for c in "ABCD"}}
    s = start(seed, config)
    for c, name in zip("ABCD", ("赤霄", "逐光", "幽冥", "长夜")):
        n = s["nations"][c]
        menu = n["choices"]
        adopt(n, c, [name, menu["colors"][0], menu["marks"][0]])
    return archive.create(seed, config, s)


def formation(s, c, dest, count):
    """Give the offline fleets orders using their most recent local observation."""
    seen = s["nations"][c]["known"].get(str(dest), {})
    if seen.get("turn") != s["turn"]:
        return "侦察"
    owner = seen["owner"]
    defending = sum(size for side, size in seen["ships"].items() if side != c)
    if owner == c or defending > count:
        return "防御"
    if defending > 1 or seen["guard"]:
        return "集火"
    return "突击" if owner else "侦察"


def research(s, c, seq, mineral, energy, crystal):
    """Buy one branch or save toward it while leaving fuel for the front."""
    n = s["nations"][c]
    done = n.get("branches", ())
    options = [key for key, prev in campaign.BRANCHES.items()
               if key not in done and (not prev or prev in done)]
    if not options:
        return mineral, energy
    rng = Random(f"labs:{s['seed']}:{c}:{s['turn']}")
    branch = min(options, key=lambda key: (bool(campaign.BRANCHES[key]), rng.random()))
    ore, fuel, gems = campaign.research_price(s, n, branch)
    if mineral >= ore and energy >= fuel + 4 and crystal >= gems:
        seq.append(f"科 {branch}")
        return mineral - ore, energy - fuel
    return max(0, mineral - ore), max(energy // 2, energy - fuel)


def disrupt(s, c):
    """A second espionage order needs a spy already in place on the visible mine."""
    race = s.get("science", {})
    if race.get("mode") != "array" or c in race["bloc"]:
        return ""
    n = s["nations"][c]
    scan = ""
    for key, k in n["known"].items():
        if (k["turn"] != s["turn"] or not k["owner"] or k["owner"] not in race["bloc"]
                or not s["stars"][int(key)].get("vein") or k.get("offline", -1) >= s["turn"]):
            continue
        if n.get("agents", {}).get(key) == k["owner"]:
            return f"谍 {key} 破坏"
        if race["days"] == 1:
            scan = f"谍 {key} 渗透"
    return scan


def step(s):
    if "age" in s:
        from games.starorbit.ai.sovereign import simulate
        return simulate(s)
    stars = s["stars"]
    orders = {}
    modern = s.get("ruleset", 1) >= 21
    objectives = {x["id"] for x in stars if x["id"] == 0 or x.get("vein")} if array_unlocked(s) else set()
    for c, n in s["nations"].items():
        if n["dead"]:
            continue
        rng = Random(f"{s['seed']}:{c}:{s['turn']}")
        seq = orders[c] = []
        mineral, energy, crystal = n["bank"]
        # Exhibition captains only. Live commanders decide through their own orders.
        story = incidents.pending(s, c)
        hold = None
        if story:
            i, topic = story["at"], story["topic"]
            if topic in ("meteor", "yard"):
                hold = i
            if topic in ("signal", "ruins", "flare") and not story.get("scanned") and energy >= 3 and crystal:
                seq.append(f"探 {i}")
                energy -= 3
                crystal -= 1
            policy = {"contact": "民生", "vault": "科研", "market": "贸易",
                      "refugees": "民生", "revolt": "民生"}.get(topic)
            if policy and stars[i].get("focus") != policy and mineral >= 6 and energy >= 4:
                seq.append(f"治 {i} {policy}")
                mineral -= 6
                energy -= 4
        if objectives and energy >= 5 and crystal >= 2 and (mission := disrupt(s, c)):
            seq.append(mission)
            energy -= 5
            crystal -= 2
        # Mobilise first. Keep two ships ready and four fuel beyond the first lab's cost.
        if modern and s["turn"] >= 4 and energy >= 10 and len(fleet(s, c)) >= 2:
            mineral, energy = research(s, c, seq, mineral, energy, crystal)
        land = owned(s, c)

        def occupied(j):
            if modern:
                return n["known"].get(str(j), {}).get("owner") is not None
            return stars[j]["owner"] is not None

        # Route reinforcements toward the nearest frontier, including disconnected holdings.
        queue = [x["id"] for x in stars if x["id"] not in land]
        if not queue:
            continue
        distance = dict.fromkeys(queue, 0)
        for i in queue:
            for j in stars[i]["links"]:
                if j not in distance:
                    distance[j] = distance[i] + 1
                    queue.append(j)
        at = min(land, key=lambda i: (
            distance[i], not stars[i]["linked"], i not in objectives, rng.random()
        ))
        count = min(4, mineral // 10, energy // 4)
        if s.get("ruleset", 1) >= 8:
            count = min(count, campaign.navy(s, c)["room"])
        if count:
            seq.append(f"造 {at} {count}")
            energy -= 2 * count
        groups = Counter(f["at"] for f in fleet(s, c))
        groups[at] += count
        assigned = set()
        for i, size in groups.most_common():
            if i == hold or (i in objectives and i in land):
                size = max(0, size - 2)
            links = sorted(stars[i]["links"], key=lambda j: (
                distance[j], j not in objectives, j in assigned, occupied(j), rng.random()
            ))
            for j in links:
                if not size or len(seq) >= 8 or energy < 2:
                    break
                # Split off scouts for unclaimed systems. Concentrate forces in an attack.
                send = min(size, energy // 2)
                if not occupied(j) and len(links) > 1:
                    send = min(send, 2)
                move = f"进 {i} {j} {send}"
                if s.get("ruleset", 1) >= 9:
                    move += " " + formation(s, c, j, send)
                seq.append(move)
                assigned.add(j)
                energy -= send * 2
                size -= send
    return resolve(s, orders), {c: {"orders": seq, "bad": []} for c, seq in orders.items()}
