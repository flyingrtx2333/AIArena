"""Offline exhibition match. No provider or model calls."""
from collections import Counter
from random import Random

import archive
from engine import resolve
from founding import adopt
from world import fleet, owned, start


def create(seed):
    if not 0 < seed < 2**31:
        raise ValueError("星图种子无效")
    config = dict(demo=True, mode="core", width=4, limit=72,
                  models={c: "电脑" for c in "ABCD"})
    s = start(seed, config)
    for c, name in zip("ABCD", ("赤霄", "逐光", "幽冥", "长夜")):
        n = s["nations"][c]
        menu = n["choices"]
        adopt(n, c, [name, menu["colors"][0], menu["marks"][0]])
    return archive.create(seed, config, s)


def step(s):
    stars = s["stars"]
    distance = {0: 0}
    queue = [0]
    for i in queue:
        for j in stars[i]["links"]:
            if j not in distance:
                distance[j] = distance[i] + 1
                queue.append(j)
    orders = {}
    for c, n in s["nations"].items():
        if n["dead"]:
            continue
        rng = Random(f"{s['seed']}:{c}:{s['turn']}")
        seq = orders[c] = []
        mineral, energy, _ = n["bank"]
        land = owned(s, c)
        at = min(land, key=lambda i: (distance[i], rng.random()))
        count = min(4, mineral // 10, energy // 4)
        if count:
            seq.append(f"造 {at} {count}")
            energy -= 2 * count
        groups = Counter(f["at"] for f in fleet(s, c))
        for i, size in groups.most_common():
            if not i or len(seq) >= 8:
                continue
            links = stars[i]["links"]
            target = min(links, key=lambda j: (distance[j], rng.random()))
            if not s["core"]["days"] and rng.random() < 0.35:
                targets = [j for j in links if stars[j]["owner"] != c]
                if targets:
                    target = rng.choice(targets)
            send = min(size, energy // 2)
            if send:
                seq.append(f"进 {i} {target} {send}")
                energy -= send * 2
    return resolve(s, orders), {c: {"orders": seq, "bad": []} for c, seq in orders.items()}
