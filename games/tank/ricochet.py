"""Continuous arena. A decision controls one burst of fixed-step simulation."""

import math
import random
from copy import deepcopy

from aiarena.cast import expressions
from games.tank.physics import (
    HIT_R,
    MAX_BOUNCES,
    MAX_SHELL_SPEED,
    MOVE_DIST,
    SHELL_SPEED,
    STEPS,
    advance,
    arena_obstacles,
    contact_time,
    drive,
    shell_speed,
    teammates,
    vector,
)

W, H = 12, 8
# Presentation only. A shell must pass the tank, not just approach it.
GRAZE_R = HIT_R + .16
NEW_RULES = {
    "shell_speed": SHELL_SPEED,
    "max_bounces": MAX_BOUNCES,
    "accelerate_after": 10,
    "speed_step": 0.2,
    "speed_cap": MAX_SHELL_SPEED,
    "subtick_hits": True,
}


LINEUPS = ("AB", "ABCD", "ABCDEFGH")
COLORS = ("#2485ee", "#f35155", "#995bf5", "#0eb978", "#f59e0b", "#06b6d4", "#e642ae", "#64748b")


def create(seed, seats, max_turns, *, team_mode=False):
    seats = list(seats)
    eight = len(seats) == 8
    if type(team_mode) is not bool or (team_mode and seats != list(LINEUPS[-1])):
        raise ValueError("4v4 需要 A 至 H 共 8 个席位")
    width, height = (18, 12) if eight else (W, H)
    rng = random.Random(seed)
    walls = [[0, 0, width, 0], [0, height, width, height], [0, 0, 0, height], [width, 0, width, height]]
    # Rotationally symmetric barriers leave a gap between adjacent blocks.
    for x in range(1, width // 2, 2):
        for y in range(1, height, 2):
            dx, dy = rng.choice([(1, 0), (0, 1), (0, -1)])
            walls.extend(
                [[x, y, x + dx, y + dy], [width - x, height - y, width - x - dx, height - y - dy]]
            )
    starts = [(1.5, 1.5), (10.5, 6.5), (10.5, 1.5), (1.5, 6.5)]
    teams = {}
    if team_mode:
        left = [(1.5, 1.5), (3.5, 4.5), (3.5, 7.5), (1.5, 10.5)]
        starts = left + [(width - x, y) for x, y in left]
        teams = {s: "blue" if i < 4 else "red" for i, s in enumerate(seats)}
    elif eight:
        starts = [(x, y) for y in (1.5, 10.5) for x in (1.5, 6.5, 11.5, 16.5)]
    # Preserve the serialized field order and neutral values used by replay clients.
    tanks = {}
    directions = {"A": "E", "B": "S", "C": "N", "D": "W"}
    for seat, (x, y), color in zip(seats, starts, COLORS):
        if teams:
            color = COLORS[0 if teams[seat] == "blue" else 1]
        facing = "E" if x < width / 2 else "W"
        tanks[seat] = {
            "seat": seat, "color": color, "x": x, "y": y,
            "dir": facing if eight else directions[seat],
            "hp": 1, "max_hp": 1, "cd": 0, "shield": 0, "rapid": 0,
            "kills": 0, "damage_dealt": 0, "score": 0, "alive": True,
            "last_action": "hold", "plan": "", "radio": "", "angle": 0 if facing == "E" else 180,
        }
    return {
        "seed": seed, "size": width + 1, "turn": 0, "max_turns": max_turns,
        "seats": seats, "tanks": tanks, "shells": [], "powerups": [], "storm_inset": 0,
        "winner": None, "result": "", "events": [], "mode": "ricochet",
        "walls": walls, "width": width, "height": height, "serial": 0, **NEW_RULES,
        **({"teams": teams} if teams else {}),
    }


def require_playable(state):
    if state.get("mode") != "ricochet":
        raise ValueError("旧版坦克对局仅支持回放，请新建对局")


def step(state, actions):
    require_playable(state)
    arena = arena_obstacles(state)
    st = deepcopy({k: v for k, v in state.items() if k not in ("motion", "impacts")})
    tanks = st["tanks"]
    tank_blocked, shell_blocked = arena.tank_blocked, arena.shell_blocked
    others = {s: [v for key, v in tanks.items() if key != s] for s in tanks}
    events, frames, moves = [], [], {}
    closest = {}
    speed = shell_speed(state)
    st.update(turn=st["turn"] + 1, events=events, motion=frames)
    if "accelerate_after" in state:
        st["muzzle_speed"] = speed
    limit = st.get("max_bounces")
    impacts = st["impacts"] = []
    prev_pos = {s: (t["x"], t["y"]) for s, t in tanks.items() if t["alive"]}
    for s, t in tanks.items():
        expressions.refresh(t, actions.get(s) if t["alive"] else None)
        t.pop("near_miss", None)
        if not t["alive"]:
            t["radio"] = ""
            continue
        act = actions.get(s)
        if not act or (act.get("fire", True) and act.get("aim") is None):
            raise ValueError(f"{s} 缺少完整坦克指令")
        fire = bool(act.get("fire", True))
        raw_aim = act.get("aim")
        raw_move = act.get("move")
        dx, dy = vector(raw_move, MOVE_DIST)
        moves[s] = (dx / STEPS, dy / STEPS)
        if raw_aim is not None:
            t["angle"] = raw_aim
        if fire:
            aim_angle = t["angle"] if raw_aim is None else raw_aim
            last_action = (
                f"原地射击 {aim_angle}°" if raw_move is None else f"射击 {aim_angle}°"
            )
        else:
            last_action = "原地警戒" if raw_move is None else f"移动 {raw_move}°"
        t.update(
            fired=fire,
            plan=act.get("plan", ""),
            radio=act.get("radio", ""),
            last_action=last_action,
        )
        if t["radio"]:
            t["last_radio_turn"] = st["turn"]
        if fire:
            vx, vy = vector(t["angle"], speed)
            st["serial"] += 1
            st["shells"].append(
                {
                    "id": st["serial"],
                    "owner": s,
                    "x": t["x"],
                    "y": t["y"],
                    "vx": vx,
                    "vy": vy,
                    "bounces": 0,
                }
            )
    teams = st.get("teams")
    alive = list(moves)
    for tick in range(STEPS + 1):
        if tick:
            precise = len(alive) == 2 and st.get("subtick_hits", False)
            starts = {}
            for s, (dx, dy) in moves.items():
                t = tanks[s]
                if not t["alive"]:
                    continue
                if precise:
                    starts[s] = t["x"], t["y"]
                t["x"], t["y"] = drive(t["x"], t["y"], dx, dy, tank_blocked, others[s])
            survivors, hits, contacts = [], {}, []
            for b in st["shells"]:
                previous = b["bounces"]
                if precise:
                    origin = b["x"], b["y"], previous
                live = advance(b, shell_blocked, limit)
                if not live or previous != b["bounces"]:
                    impacts.append(
                        {
                            "id": b["id"],
                            "tick": tick,
                            "expired": not live,
                            "x": round(b["x"], 3),
                            "y": round(b["y"], 3),
                        }
                    )
                if not live:
                    continue
                for s, t in tanks.items():
                    if not t["alive"] or (b["owner"] == s and not b["bounces"]):
                        continue
                    if teams and teammates(st, s, b["owner"]):
                        continue
                    distance = math.hypot(b["x"] - t["x"], b["y"] - t["y"])
                    if distance < HIT_R:
                        at = tick
                        if precise:
                            at = contact_time(
                                tick,
                                starts[s],
                                (t["x"], t["y"]),
                                origin,
                                (b["x"], b["y"], b["bounces"]),
                            )
                        contacts.append((at, s, b))
                        break
                    if distance < GRAZE_R:
                        key = s, b["id"]
                        if key not in closest or distance < closest[key][0]:
                            closest[key] = distance, tick, b["owner"], b["bounces"]
                else:
                    survivors.append(b)
            # With two tanks left the first impact ends play. Keep genuinely
            # simultaneous impacts and never use seat order as a tiebreaker.
            if contacts:
                if precise:
                    contacts.sort(key=lambda hit: hit[0])
                for at, s, b in contacts:
                    if at == contacts[0][0]:
                        hits.setdefault(s, b)
                    else:
                        survivors.append(b)
            st["shells"] = survivors
            for s, b in hits.items():
                t = tanks[s]
                t.update(alive=False, hp=0)
                if b["owner"] != s:
                    killer = tanks[b["owner"]]
                    killer["kills"] += 1
                    killer["score"] += 100
                events.append(
                    {
                        "type": "kill",
                        "seat": s,
                        "owner": b["owner"],
                        "x": t["x"],
                        "y": t["y"],
                        "shell_id": b["id"],
                        "bounces": b["bounces"],
                        "tick": tick,
                    }
                )
        alive = [s for s, t in tanks.items() if t["alive"]]
        finished = len({teams[s] for s in alive}) < 2 if teams else len(alive) < 2
        if (
            tick % 4 == 0
            or finished
            or (tick and hits)
            or (impacts and impacts[-1]["tick"] == tick)
        ):
            frames.append(
                [
                    tick,
                    {s: [round(tanks[s][k], 3) for k in ("x", "y")] for s in alive},
                    [
                        [b["id"], b["owner"], round(b["x"], 3), round(b["y"], 3)]
                        for b in st["shells"]
                    ],
                ]
            )
        if finished:
            break
    # Only an interior minimum establishes a pass. Ignore a shell receding
    # since the previous turn or still closing at the end of this one.
    for (s, shell_id), (_, at, owner, bounces) in sorted(closest.items(), key=lambda item: item[1]):
        if tanks[s]["alive"] and 1 < at < tick:
            tanks[s].setdefault("near_miss", {
                "tick": at, "shell_id": shell_id, "owner": owner, "bounces": bounces,
            })
    for s, (px, py) in prev_pos.items():
        t = tanks[s]
        t["vx"] = round(t["x"] - px, 3)
        t["vy"] = round(t["y"] - py, 3)
    if teams and alive and finished:
        side = teams[alive[0]]
        winners = ",".join(s for s in st["seats"] if teams[s] == side)
        st.update(winner=winners, result="蓝队胜出" if side == "blue" else "红队胜出")
    elif len(alive) == 1:
        st.update(winner=alive[0], result=alive[0] + " 胜出")
    elif not alive or st["turn"] >= st["max_turns"]:
        st["result"] = "平局"
    return st, events
