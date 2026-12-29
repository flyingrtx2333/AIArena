"""Double round robin. Players are stable zero-based entry IDs, never seat letters."""


def schedule(size, seeds):
    ring = list(range(size))
    if size % 2:
        ring.append(None)
    rounds = []
    for index in range(len(ring) - 1):
        pairs = []
        for a, b in zip(ring[:len(ring) // 2], reversed(ring)):
            if None not in (a, b):
                pairs.append((b, a) if index % 2 else (a, b))
        rounds.append(pairs)
        ring = [ring[0], ring[-1], *ring[1:-1]]
    number = 0
    for seed in seeds:
        for swap in (False, True):
            for pairs in rounds:
                number += 1
                for a, b in pairs:
                    yield (number, seed, b, a) if swap else (number, seed, a, b)


def accumulate(stats, state, elapsed):
    for side, tank in state["tanks"].items():
        row = stats.setdefault(side, dict(shots=0, grazes=0, ms=0))
        row["shots"] += int(tank["fired"])
        row["grazes"] += int("near_miss" in tank)
        row["ms"] += elapsed[side]
    for hit in state["events"]:
        if hit["owner"] == hit["seat"]:
            stats[hit["seat"]]["self"] = True
        else:
            stats[hit["owner"]]["kill"] = True
            stats["bounces"] = hit["bounces"]


def standings(size, games):
    rows = [
        dict(id=i, points=0, head=0, played=0, wins=0, draws=0, losses=0, kills=0,
             self=0, shots=0, turns=0, grazes=0, ms=0, faults=0, winTurns=0, combatWins=0)
        for i in range(size)
    ]
    completed = [g for g in games if g["result"]]
    head = [[0] * size for _ in rows]
    for game in completed:
        stats = game["stats"]
        for side, other in (("A", "B"), ("B", "A")):
            i, j = game[side], game[other]
            row = rows[i]
            win = game["winner"] == side
            draw = not game["winner"] and not game["fault"]
            points = 3 if win else int(draw)
            head[i][j] += points
            row["played"] += 1
            row["points"] += points
            row["wins" if win else "draws" if draw else "losses"] += 1
            row["faults"] += int(side in game["fault"])
            row["turns"] += game["turn"]
            if win and not game["fault"]:
                row["combatWins"] += 1
                row["winTurns"] += game["turn"]
            values = stats.get(side, {})
            row["kills"] += int(values.get("kill", False))
            for key in ("self", "shots", "grazes", "ms"):
                row[key] += values.get(key, 0)
    # Count only games within each tied group, even for a three-way tie.
    for row in rows:
        row["head"] = sum(head[row["id"]][r["id"]] for r in rows if r["points"] == row["points"])

    def key(row):
        return (-row["points"], -row["head"], -row["wins"], -row["kills"], row["self"])

    rows.sort(key=key)
    for index, row in enumerate(rows):
        row["rank"] = index + 1 if not index or key(row) != key(rows[index-1]) else rows[index-1]["rank"]
    return rows
