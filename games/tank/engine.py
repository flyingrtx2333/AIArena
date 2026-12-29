"""13x13 symmetric Battle City arena engine for 4 AI tanks."""

import copy
import random
import re

from aiarena.cast import expressions

SIZE = 13

EMPTY = 0
BRICK = 1
STEEL = 2
WATER = 3
BUSH = 4

SEAT_IDS = ("A", "B", "C", "D")
SEAT_COLORS = {
    "A": "#38bdf8",
    "B": "#f43f5e",
    "C": "#a855f7",
    "D": "#10b981",
}
SPAWNS = {
    "A": (1, 1, "E"),
    "B": (11, 1, "S"),
    "C": (1, 11, "N"),
    "D": (11, 11, "W"),
}
DIRS = {
    "N": (0, -1),
    "S": (0, 1),
    "E": (1, 0),
    "W": (-1, 0),
}
ACTIONS = (
    "move_n",
    "move_s",
    "move_e",
    "move_w",
    "fire_n",
    "fire_s",
    "fire_e",
    "fire_w",
    "hold",
)
POWERUP_TYPES = ("repair", "shield", "rapid")


def generate_map(seed):
    """Symmetric 13x13 tactical battlefield with bricks, steel, water, and bushes."""
    rng = random.Random(seed)
    grid = [[EMPTY] * SIZE for _ in range(SIZE)]

    # Outer soft border? Keep edges walkable but put symmetric steel cover pillars.
    for x, y in [(6, 6), (3, 3), (9, 3), (3, 9), (9, 9)]:
        grid[y][x] = STEEL

    # Place symmetric terrain in top-left quadrant and mirror across both axes.
    for y in range(1, SIZE // 2 + 1):
        for x in range(1, SIZE // 2 + 1):
            if (x, y) in ((1, 1), (2, 1), (1, 2), (6, 6), (3, 3)):
                continue
            r = rng.random()
            tile = EMPTY
            if r < 0.28:
                tile = BRICK
            elif r < 0.34 and (x, y) != (6, 1) and (x, y) != (1, 6):
                tile = WATER
            elif r < 0.44:
                tile = BUSH
            elif r < 0.47:
                tile = STEEL
            for mx, my in ((x, y), (SIZE - 1 - x, y), (x, SIZE - 1 - y), (SIZE - 1 - x, SIZE - 1 - y)):
                if grid[my][mx] == EMPTY:
                    grid[my][mx] = tile

    # Ensure corner spawns and immediate exits are clear.
    for sx, sy, _ in SPAWNS.values():
        grid[sy][sx] = EMPTY
        for dx, dy in DIRS.values():
            nx, ny = sx + dx, sy + dy
            if 0 <= nx < SIZE and 0 <= ny < SIZE and grid[ny][nx] in (STEEL, WATER):
                grid[ny][nx] = EMPTY

    # Ensure center cross is passable so combat converges cleanly.
    for i in range(4, 9):
        if grid[6][i] in (STEEL, WATER):
            grid[6][i] = EMPTY
        if grid[i][6] in (STEEL, WATER):
            grid[i][6] = EMPTY
    grid[6][6] = STEEL
    return grid


def new_state(seed, seats=None, max_turns=80):
    seats = list(seats or SEAT_IDS)
    grid = generate_map(seed)
    tanks = {}
    for s in seats:
        sx, sy, sdir = SPAWNS[s]
        tanks[s] = {
            "seat": s,
            "color": SEAT_COLORS.get(s, "#38bdf8"),
            "x": sx,
            "y": sy,
            "dir": sdir,
            "hp": 3,
            "max_hp": 3,
            "cd": 0,
            "shield": 0,
            "rapid": 0,
            "kills": 0,
            "damage_dealt": 0,
            "score": 0,
            "alive": True,
            "last_action": "hold",
            "plan": "",
            "radio": "",
        }
    return {
        "seed": seed,
        "size": SIZE,
        "turn": 0,
        "max_turns": max_turns,
        "seats": seats,
        "grid": grid,
        "tanks": tanks,
        "shells": [],
        "powerups": [],
        "storm_inset": 0,
        "winner": None,
        "result": "",
        "events": [],
    }


def _in_bounds(x, y):
    return 0 <= x < SIZE and 0 <= y < SIZE


def _tank_at(tanks, x, y):
    for s, t in tanks.items():
        if t["alive"] and t["x"] == x and t["y"] == y:
            return s
    return None


def storm_inset_for_turn(turn):
    if turn < 36:
        return 0
    return min(4, 1 + (turn - 36) // 6)


def in_safe_zone(x, y, inset):
    return inset <= x <= SIZE - 1 - inset and inset <= y <= SIZE - 1 - inset


def map_ascii(state):
    """Compact 13x13 ASCII battlefield map for LLM prompts."""
    chars = {EMPTY: ".", BRICK: "=", STEEL: "#", WATER: "~", BUSH: "%"}
    board = [[chars[c] for c in row] for row in state["grid"]]
    for p in state.get("powerups", []):
        if board[p["y"]][p["x"]] in (".", "%"):
            board[p["y"]][p["x"]] = "+"
    for sh in state.get("shells", []):
        board[sh["y"]][sh["x"]] = "*"
    for s, t in state["tanks"].items():
        if t["alive"]:
            board[t["y"]][t["x"]] = s
    header = "   " + "".join(f"{x % 10}" for x in range(SIZE))
    rows = [f"{y:02d} " + "".join(board[y]) for y in range(SIZE)]
    return "\n".join([header] + rows)


def _advance_shell(shell, nxt, events):
    """Move a shell 1 tile; return True if shell remains active."""
    dx, dy = DIRS[shell["dir"]]
    nx, ny = shell["x"] + dx, shell["y"] + dy
    if not _in_bounds(nx, ny):
        return False
    tile = nxt["grid"][ny][nx]
    if tile == STEEL:
        events.append({"type": "spark", "x": nx, "y": ny})
        return False
    if tile == BRICK:
        nxt["grid"][ny][nx] = EMPTY
        events.append({"type": "brick", "x": nx, "y": ny, "owner": shell["owner"]})
        if shell["owner"] in nxt["tanks"]:
            nxt["tanks"][shell["owner"]]["score"] += 10
        return False
    victim = _tank_at(nxt["tanks"], nx, ny)
    if victim and victim != shell["owner"]:
        _damage_tank(nxt, victim, shell["owner"], nx, ny, events, cause="shell")
        return False
    shell["x"] = nx
    shell["y"] = ny
    return True


def _damage_tank(nxt, victim_seat, attacker_seat, x, y, events, cause="shell"):
    vt = nxt["tanks"][victim_seat]
    if not vt["alive"]:
        return
    if vt["shield"] > 0 and cause == "shell":
        vt["shield"] -= 1
        events.append({"type": "shield_hit", "seat": victim_seat, "x": x, "y": y})
        return
    vt["hp"] -= 1
    events.append({"type": "hit", "seat": victim_seat, "owner": attacker_seat, "x": x, "y": y, "cause": cause})
    if attacker_seat and attacker_seat in nxt["tanks"]:
        at = nxt["tanks"][attacker_seat]
        at["damage_dealt"] += 1
        at["score"] += 35
    if vt["hp"] <= 0:
        vt["alive"] = False
        vt["hp"] = 0
        events.append({"type": "kill", "seat": victim_seat, "owner": attacker_seat, "x": x, "y": y, "cause": cause})
        if attacker_seat and attacker_seat in nxt["tanks"] and attacker_seat != victim_seat:
            nxt["tanks"][attacker_seat]["kills"] += 1
            nxt["tanks"][attacker_seat]["score"] += 100


def _cancel_colliding_shells(shells, events):
    by_pos = {}
    for sh in shells:
        by_pos.setdefault((sh["x"], sh["y"]), []).append(sh)
    survivors = []
    for pos, group in by_pos.items():
        if len(group) > 1:
            events.append({"type": "spark", "x": pos[0], "y": pos[1]})
        else:
            survivors.append(group[0])
    return survivors


def step_turn(state, actions):
    """Advance battlefield by one simultaneous tactical turn."""
    if state.get("winner") or state.get("result"):
        return copy.deepcopy(state), []

    nxt = copy.deepcopy(state)
    events = []
    turn_idx = nxt["turn"] + 1

    # Tick down tank cooldowns/buffs
    for t in nxt["tanks"].values():
        if not t["alive"]:
            continue
        if t["cd"] > 0:
            t["cd"] -= 1
        if t["rapid"] > 0:
            t["rapid"] -= 1

    # Phase 1: Advance existing shells up to 2 tiles
    active_shells = nxt["shells"]
    for _ in range(2):
        still = []
        for sh in active_shells:
            if _advance_shell(sh, nxt, events):
                still.append(sh)
        active_shells = _cancel_colliding_shells(still, events)
    nxt["shells"] = active_shells

    # Phase 2: Execute tank actions (movement & fire)
    rng = random.Random(nxt["seed"] * 7919 + turn_idx)
    order = list(nxt["seats"])
    rng.shuffle(order)

    # Movement first so two tanks don't overwrite each other
    for s in order:
        t = nxt["tanks"][s]
        expressions.refresh(t, actions.get(s) if t["alive"] else None)
        if not t["alive"]:
            t["radio"] = ""
            continue
        act_obj = actions.get(s) or {}
        if isinstance(act_obj, str):
            act_name = act_obj
            plan, radio = "", ""
        else:
            act_name = act_obj.get("action") or "hold"
            plan = str(act_obj.get("plan") or "")[:60]
            radio = str(act_obj.get("radio") or "")[:40]
        if act_name not in ACTIONS:
            act_name = "hold"
        t["last_action"] = act_name
        t["plan"] = plan
        t["radio"] = radio
        if radio:
            t["last_radio_turn"] = turn_idx

        if act_name.startswith("move_"):
            d = act_name[-1].upper()
            t["dir"] = d
            dx, dy = DIRS[d]
            nx, ny = t["x"] + dx, t["y"] + dy
            if (
                _in_bounds(nx, ny)
                and nxt["grid"][ny][nx] in (EMPTY, BUSH)
                and not _tank_at(nxt["tanks"], nx, ny)
            ):
                t["x"] = nx
                t["y"] = ny
                events.append({"type": "move", "seat": s, "x": nx, "y": ny, "dir": d})

    # Firing second
    new_shells = []
    for s in order:
        t = nxt["tanks"][s]
        if not t["alive"]:
            continue
        act_name = t["last_action"]
        if act_name.startswith("fire_"):
            d = act_name[-1].upper()
            t["dir"] = d
            if t["cd"] == 0:
                t["cd"] = 0 if t["rapid"] > 0 else 1
                dx, dy = DIRS[d]
                sx, sy = t["x"] + dx, t["y"] + dy
                events.append({"type": "fire", "seat": s, "x": t["x"], "y": t["y"], "dir": d})
                if _in_bounds(sx, sy):
                    tile = nxt["grid"][sy][sx]
                    if tile == STEEL:
                        events.append({"type": "spark", "x": sx, "y": sy})
                    elif tile == BRICK:
                        nxt["grid"][sy][sx] = EMPTY
                        t["score"] += 10
                        events.append({"type": "brick", "x": sx, "y": sy, "owner": s})
                    else:
                        victim = _tank_at(nxt["tanks"], sx, sy)
                        if victim and victim != s:
                            _damage_tank(nxt, victim, s, sx, sy, events, cause="shell")
                        else:
                            new_shells.append({"owner": s, "x": sx, "y": sy, "dir": d})

    nxt["shells"] = _cancel_colliding_shells(nxt["shells"] + new_shells, events)

    # Phase 3: Power-up pickups
    remaining_pu = []
    for pu in nxt["powerups"]:
        taker = _tank_at(nxt["tanks"], pu["x"], pu["y"])
        if taker:
            t = nxt["tanks"][taker]
            if pu["kind"] == "repair":
                t["hp"] = min(t["max_hp"], t["hp"] + 1)
            elif pu["kind"] == "shield":
                t["shield"] = min(2, t["shield"] + 1)
            elif pu["kind"] == "rapid":
                t["rapid"] = 4
            t["score"] += 25
            events.append({"type": "pickup", "seat": taker, "kind": pu["kind"], "x": pu["x"], "y": pu["y"]})
        else:
            remaining_pu.append(pu)
    nxt["powerups"] = remaining_pu

    # Spawn power-up every 10 turns
    if turn_idx % 10 == 0 and len(nxt["powerups"]) < 3:
        candidates = []
        for y in range(2, SIZE - 2):
            for x in range(2, SIZE - 2):
                if (
                    nxt["grid"][y][x] == EMPTY
                    and not _tank_at(nxt["tanks"], x, y)
                    and not any(p["x"] == x and p["y"] == y for p in nxt["powerups"])
                ):
                    candidates.append((x, y))
        if candidates:
            px, py = rng.choice(candidates)
            kind = rng.choice(POWERUP_TYPES)
            nxt["powerups"].append({"x": px, "y": py, "kind": kind})
            events.append({"type": "spawn_pu", "kind": kind, "x": px, "y": py})

    # Phase 4: Shrinking electromagnetic storm
    inset = storm_inset_for_turn(turn_idx)
    nxt["storm_inset"] = inset
    if inset > 0:
        for s, t in nxt["tanks"].items():
            if t["alive"] and not in_safe_zone(t["x"], t["y"], inset):
                _damage_tank(nxt, s, None, t["x"], t["y"], events, cause="storm")

    nxt["turn"] = turn_idx
    nxt["events"] = events

    alive = [s for s in nxt["seats"] if nxt["tanks"][s]["alive"]]
    if len(alive) == 1 and len(nxt["seats"]) > 1:
        w = alive[0]
        nxt["winner"] = w
        nxt["result"] = f"{w} 胜出（生存胜利）"
    elif len(alive) == 0:
        ranked = sorted(
            nxt["seats"],
            key=lambda s: (-nxt["tanks"][s]["score"], -nxt["tanks"][s]["kills"], s),
        )
        nxt["winner"] = ranked[0]
        nxt["result"] = f"{ranked[0]} 胜出（同归结算）"
    elif nxt["turn"] >= nxt["max_turns"]:
        ranked = sorted(
            alive,
            key=lambda s: (-nxt["tanks"][s]["score"], -nxt["tanks"][s]["hp"], -nxt["tanks"][s]["kills"], s),
        )
        nxt["winner"] = ranked[0]
        nxt["result"] = f"{ranked[0]} 胜出（积分胜利）"

    return nxt, events


def order_radio(text, shot):
    if (
        not text
        or text in ("开火", "停火", "无", "-")
        or re.match(r"^\d+\s*[°上下左右]", text)
    ):
        return ""
    if re.search(
        "停火|别开炮|不开火" if shot else "开火|开炮|发射|吃我一炮|火力全开", text
    ):
        return ""
    return text[:40]
