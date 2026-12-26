"""Simultaneous island skirmish. The browser practice mode mirrors these rules."""

from collections import Counter, deque
from copy import deepcopy

W, H = 13, 11
SIZE = W * H
DIRECTIONS = {"U": -W, "R": 1, "D": W, "L": -1, "S": 0}
SPAWNS = (0, SIZE - 1, W - 1, SIZE - W)
FUSE = 4


def edge(i):
    x, y = i % W, i // W
    return min(x, y, W - 1 - x, H - 1 - y)


def depth(turn, limit):
    return max(0, min(4, (turn * 8) // limit - 3))


def tile(seed, i):
    # Mirrored supplies, clear corners, and an open channel at mid-island.
    x = min(i % W, W - 1 - i % W)
    y = min(i // W, H - 1 - i // W)
    if x % 2 and y % 2:
        return "#"
    if x + y <= 1 or (x == 2 and y <= 1) or (x == 6 and y >= 4):
        return "."
    n = ((seed + y * W + x) * 2654435761) & 0xFFFFFFFF
    n = ((n ^ (n >> 16)) * 2246822519) & 0xFFFFFFFF
    return "+" if x + y == 2 or n % 100 < 51 else "."


def create(seed, seats, max_turns=80):
    return {
        "seed": seed,
        "turn": 0,
        "max_turns": max_turns,
        "seats": list(seats),
        "grid": [tile(seed, i) for i in range(SIZE)],
        "players": {
            s: {
                "pos": i,
                "alive": True,
                "reach": 2,
                "capacity": 1,
                "shield": False,
                "kills": 0,
                "crates": 0,
                "score": 0,
                "move": "S",
                "dropped": False,
                "trail": [],
            }
            for s, i in zip(seats, SPAWNS)
        },
        "bombs": [],
        "items": {},
        "winner": "",
        "result": "",
    }


def neighbor(i, move):
    j = i + DIRECTIONS[move]
    if 0 <= j < SIZE and abs(i % W - j % W) <= 1:
        return j
    return -1


def footprint(grid, pos, reach):
    yield pos
    for move in "URDL":
        i = pos
        for _ in range(reach):
            i = neighbor(i, move)
            if i < 0 or grid[i] in "#~":
                break
            yield i
            if grid[i] == "+":
                break


def possible(state, seat):
    p = state["players"][seat]
    occupied = {b["pos"] for b in state["bombs"]}
    moves = ["S"]
    for move in "URDL":
        target = neighbor(p["pos"], move)
        if target >= 0 and state["grid"][target] == "." and target not in occupied:
            moves.append(move)
    if (
        p["pos"] not in occupied
        and sum(b["owner"] == seat for b in state["bombs"]) < p["capacity"]
    ):
        moves += [m + "!" for m in moves]
    return moves


def _move(st, actions, events):
    live = {s: p for s, p in st["players"].items() if p["alive"]}
    targets = {}
    for s, p in live.items():
        move = actions.get(s, "S")
        if move not in possible(st, s):
            move = "S"
        p.update(move=move[0], dropped=move.endswith("!"))
        targets[s] = neighbor(p["pos"], p["move"])

    # Drops happen before movement. Resolve conflicts to a fixed point, allowing swaps.
    for s, p in live.items():
        if p["dropped"]:
            st["bombs"].append(
                {"pos": p["pos"], "owner": s, "reach": p["reach"], "fuse": FUSE + 1}
            )
            events.append({"type": "plant", "pos": p["pos"], "seat": s})
    blocked = {b["pos"] for b in st["bombs"]}
    while True:
        counts = Counter(targets.values())
        stuck = [
            s
            for s, t in targets.items()
            if t != live[s]["pos"] and (t in blocked or counts[t] > 1)
        ]
        if not stuck:
            break
        for s in stuck:
            targets[s] = live[s]["pos"]
    for s, p in live.items():
        # Keep actual positions, including failed moves. Older saves lack this field.
        p["trail"] = [*p.get("trail", [])[-7:], p["pos"]]
        p["pos"] = targets[s]
        item = st["items"].pop(str(p["pos"]), None)
        if item:
            if item == "shield":
                p["shield"] = True
            else:
                p[item] = min(p[item] + 1, 5 if item == "reach" else 3)
            p["score"] += 2
            events.append({"type": "pickup", "pos": p["pos"], "seat": s, "item": item})


def detonate(grid, active, events):
    # Freeze cover until every simultaneous chain has resolved.
    bombs = {b["pos"]: b for b in active}
    queue = deque()
    for b in active:
        b["fuse"] -= 1
        if not b["fuse"]:
            queue.append(b["pos"])
    hits = {}
    while queue:
        b = bombs.pop(queue.popleft(), None)
        if not b:
            continue
        cells = list(footprint(grid, b["pos"], b["reach"]))
        events.append(
            {
                "type": "burst",
                "seat": b["owner"],
                "pos": b["pos"],
                "cells": cells,
                "chain": b["fuse"] > 0,
            }
        )
        for i in cells:
            hits.setdefault(i, b["owner"])
            if i in bombs:
                queue.append(i)
    return list(bombs.values()), hits


def _burst(st, events):
    st["bombs"], hits = detonate(st["grid"], st["bombs"], events)
    for i, owner in hits.items():
        st["items"].pop(str(i), None)
        if st["grid"][i] != "+":
            continue
        st["grid"][i] = "."
        p = st["players"][owner]
        p["crates"] += 1
        p["score"] += 1
        events.append({"type": "break", "pos": i, "seat": owner})
        x, y = min(i % W, W - 1 - i % W), min(i // W, H - 1 - i // W)
        item = ("reach", "capacity", "shield", "reach", None, None, None)[
            (st["seed"] + x * 5 + y * 3) % 7
        ]
        if item:
            st["items"][str(i)] = item
    return hits


def step(state, actions):
    if state["result"]:
        raise ValueError("对局已结束")
    st, events = deepcopy(state), []
    st["turn"] += 1
    _move(st, actions, events)
    hits = _burst(st, events)
    tide = depth(st["turn"], st["max_turns"])
    if tide > depth(state["turn"], st["max_turns"]):
        events.append({"type": "tide", "depth": tide})
        for i in range(SIZE):
            if edge(i) < tide:
                st["grid"][i] = "~"
                st["items"].pop(str(i), None)
        st["bombs"] = [b for b in st["bombs"] if edge(b["pos"]) >= tide]
    for s, p in st["players"].items():
        if not p["alive"]:
            continue
        i = p["pos"]
        flood = edge(i) < tide
        if not flood and i not in hits:
            continue
        if p["shield"] and not flood:
            p["shield"] = False
            events.append({"type": "guard", "seat": s, "pos": i})
            continue
        owner = "" if flood else hits[i]
        p.update(alive=False, ko_turn=st["turn"])
        events.append({"type": "ko", "pos": i, "seat": s, "owner": owner})
        if owner and owner != s:
            st["players"][owner]["kills"] += 1
            st["players"][owner]["score"] += 20
    alive = [s for s, p in st["players"].items() if p["alive"]]
    if len(alive) <= 1 or st["turn"] >= st["max_turns"]:
        best = max((st["players"][s]["score"] for s in alive), default=-1)
        winners = [s for s in alive if st["players"][s]["score"] == best]
        if len(winners) == 1:
            st["winner"] = winners[0]
            st["result"] = winners[0] + (
                " 生存获胜" if len(alive) == 1 else " 积分获胜"
            )
        else:
            st["result"] = "平局"
    return st, events
