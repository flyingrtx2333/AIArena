"""Offline exhibition match. No provider or model calls."""
from collections import Counter
from random import Random

from games.starorbit.simulation import campaign, incidents
from games.starorbit.simulation.engine import resolve
from games.starorbit.simulation.founding import adopt
from games.starorbit.simulation.world import fleet, owned, start


def create(archive, seed):
    if not 0 < seed < 2**31:
        raise ValueError("星图种子无效")
    config = {"demo": True, "width": 4, "limit": 72,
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


def step(s):
    stars = s["stars"]
    orders = {}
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
            policy = {"contact": "民生", "vault": "科研", "market": "贸易",
                      "refugees": "民生", "revolt": "民生"}.get(topic)
            if policy and stars[i].get("focus") != policy and mineral >= 6 and energy >= 4:
                seq.append(f"治 {i} {policy}")
                mineral -= 6
                energy -= 4
        land = owned(s, c)
        # Route reinforcements toward the nearest frontier, including disconnected holdings.
        queue = [x["id"] for x in stars if x["owner"] != c]
        if not queue:
            continue
        distance = dict.fromkeys(queue, 0)
        for i in queue:
            for j in stars[i]["links"]:
                if j not in distance:
                    distance[j] = distance[i] + 1
                    queue.append(j)
        at = min(land, key=lambda i: (distance[i], not stars[i]["linked"], rng.random()))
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
            if i == hold:
                size = max(0, size - 2)
            links = sorted(stars[i]["links"], key=lambda j: (
                distance[j], j in assigned, stars[j]["owner"] is not None, rng.random()
            ))
            for j in links:
                if not size or len(seq) >= 8 or energy < 2:
                    break
                # Split off scouts for unclaimed systems. Concentrate forces in an attack.
                send = min(size, energy // 2)
                if stars[j]["owner"] is None and len(links) > 1:
                    send = min(send, 2)
                move = f"进 {i} {j} {send}"
                if s.get("ruleset", 1) >= 9:
                    move += " " + formation(s, c, j, send)
                seq.append(move)
                assigned.add(j)
                energy -= send * 2
                size -= send
    return resolve(s, orders), {c: {"orders": seq, "bad": []} for c, seq in orders.items()}
