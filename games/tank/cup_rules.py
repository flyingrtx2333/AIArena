"""Double round robin. Players are stable zero-based entry IDs, never seat letters."""


import math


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


def activity(summary, state):
    """Count reciprocal fire in rolling four-turn windows, not just shots fired."""
    tanks, turn = state["tanks"], state["turn"]
    for side in "AB":
        tank = tanks[side]
        row = summary.setdefault(side, dict(moved=0, passes=0, last=-4, idle=0))
        moved = math.hypot(tank["vx"], tank["vy"]) > .08
        row["moved"] += moved
        if tank["fired"]:
            row["last"] = turn
        miss = tank.get("near_miss")
        if miss and miss["owner"] != side:
            row["passes"] += 1
        row["idle"] = 0 if moved or tank["fired"] else row["idle"] + 1
        summary["stall"] = max(summary.get("stall", 0), row["idle"])
    if turn >= 4 and min(summary[s]["last"] for s in "AB") > turn - 4:
        summary["trades"] = summary.get("trades", 0) + 1
    if math.hypot(tanks["A"]["x"] - tanks["B"]["x"], tanks["A"]["y"] - tanks["B"]["y"]) <= 5:
        summary["close"] = summary.get("close", 0) + 1
    summary["turns"] = summary.get("turns", 0) + 1


def highlights(games, from_replay):
    """Rank only contested wins. Keep the strongest showing per matchup."""
    best = {}
    for game in games:
        stats, turns, winner = game["stats"], game["turn"], game["winner"]
        if not game["result"] or game["fault"] or not winner or not stats.get(winner, {}).get("kill"):
            continue
        shots = min(stats[s]["shots"] for s in "AB")
        if shots < max(4, turns / 4) or any(stats[s].get("self") for s in "AB"):
            continue
        summary = stats.get("activity", {})
        if summary.get("turns") != turns:
            summary = from_replay(game["number"])
        if summary.get("turns") != turns:
            continue
        moves = min(summary[s]["moved"] for s in "AB")
        passes = [summary[s]["passes"] for s in "AB"]
        trades = summary.get("trades", 0) / (turns - 3)
        if not min(passes) or moves < turns / 2 or trades < .5 or summary["stall"] >= 6:
            continue
        # Reward pressure on both vehicles and sustained movement. Duration
        # peaks at 20–30 turns and neither a long wait nor one bank shot wins.
        tempo = min(1, turns / 20, 30 / turns)
        pressure = min(1, min(passes) / 4, 8 * min(passes) / turns)
        score = (30 * trades + 20 * pressure + 15 * moves / turns + 15 * tempo
                 + 10 * summary.get("close", 0) / turns + 5 * shots / turns
                 + min(5, stats.get("bounces", 0)) - 2 * summary["stall"])
        pair = tuple(sorted((game["A"], game["B"])))
        if pair not in best or score > best[pair][0]:
            best[pair] = (score, dict(number=game["number"], passes=passes))
    return [pick for _, pick in sorted(best.values(), key=lambda item: (-item[0], item[1]["number"]))[:6]]


def accumulate(stats, state, elapsed):
    activity(stats.setdefault("activity", {}), state)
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


def standings(size, games, entrants=None):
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
    if entrants is not None:
        rows = [rows[i] for i in entrants]
    # Count only games within each tied group, even for a three-way tie.
    for row in rows:
        row["head"] = sum(head[row["id"]][r["id"]] for r in rows if r["points"] == row["points"])

    def key(row):
        return (-row["points"], -row["head"], -row["wins"], -row["kills"], row["self"])

    rows.sort(key=key)
    for index, row in enumerate(rows):
        row["rank"] = index + 1 if not index or key(row) != key(rows[index-1]) else rows[index-1]["rank"]
    return rows
