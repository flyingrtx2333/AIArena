"""Continuous arena. A decision controls one burst of fixed-step simulation."""

import math
import random
from copy import deepcopy

from aiarena.cast import expressions
from games.tank import radar
from games.tank.engine import new_state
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


def create(seed, seats, max_turns):
    st = new_state(seed, seats, max_turns)
    del st["grid"]
    rng = random.Random(seed)
    walls = [[0, 0, W, 0], [0, H, W, H], [0, 0, 0, H], [W, 0, W, H]]
    # Rotationally symmetric barriers leave a gap between adjacent blocks.
    for x in range(1, W // 2, 2):
        for y in range(1, H, 2):
            dx, dy = rng.choice([(1, 0), (0, 1), (0, -1)])
            walls.extend(
                [[x, y, x + dx, y + dy], [W - x, H - y, W - x - dx, H - y - dy]]
            )
    st.update(
        mode="ricochet",
        walls=walls,
        width=W,
        height=H,
        serial=0,
        **NEW_RULES,
    )
    for s, (x, y), color in zip(
        seats,
        [(1.5, 1.5), (10.5, 6.5), (10.5, 1.5), (1.5, 6.5)],
        ["#2485ee", "#f35155", "#995bf5", "#0eb978"],
    ):
        st["tanks"][s].update(
            x=x, y=y, angle=0 if x < 6 else 180, hp=1, max_hp=1, color=color
        )
    return st


def suggest(st, seat):
    """Legacy local-only entry point for replay tools."""
    from games.tank.bots import choose_local_action

    return choose_local_action(st, seat)[0]


def action_warning(state, seat, action, *, check_stall=True, arena=None):
    """Review exactly one proposed order. No opponent orders or candidate search."""
    if not action["fire"] and not state["shells"] and action["move"] is None:
        return ""
    orders = {s: {"fire": False} for s in state["seats"]}
    orders[seat] = action
    arena = arena or arena_obstacles(state)
    preview, events = _step(state, orders, arena)
    hit = next((e for e in events if e["seat"] == seat), None)
    prefix = f"{action['plan']}尚未执行。按其他车辆静止且不开火估算，"
    risk = preview
    if events and not hit:
        # A stationary target may absorb a shell or end the duel. Only
        # replay when that actually happened. Keep hulls as drive obstacles.
        risk, contacts = _step(state, orders, arena, only=seat)
        if contacts:
            hit = contacts[0]
            prefix = f"{action['plan']}尚未执行。若对局继续、炮弹未被拦截，按其他车体位置不变估算，"
    if hit:
        own = hit["owner"] == seat
        if not own and radar.forced_enemy_hit(state, seat, shell_id=hit["shell_id"], arena=arena):
            return ""
        fresh = hit["shell_id"] > state["serial"]
        source = "本次新发射的炮弹" if fresh else f"{hit['owner']}此前发射的{hit['shell_id']}号炮弹"
        bounce = next((p for p in reversed(risk["impacts"]) if p["id"] == hit["shell_id"]), None)
        where = f"在({bounce['x']:.2f},{bounce['y']:.2f})反弹后" if bounce else ""
        move = -1 if action["move"] is None else action["move"]
        if fresh:
            reason = radar.rebound_risk(state, seat, action["move"], action["aim"], arena=arena)
        else:
            reason = f"旧弹已在飞行，保持move={move}仍在弹道上，改aim无效。"
        label = "自伤" if own else "敌弹"
        return (f"{label}预警，{prefix}{source}{where}"
                f"会在本回合第{hit['tick']}/{STEPS}步击中自己。{reason}")
    # Warn while the model can still change this drive. Only extrapolate
    # rounds already in flight, never the opponent's pending order.
    trap = radar.forced_enemy_hit(state, seat, after=action, arena=arena)
    if trap:
        shell_id, tick = trap
        return (f"下回合敌弹预警，{action['plan']}尚未执行。若按此走位到达终点、对局继续且"
                f"{shell_id}号敌弹未被拦截，下一回合第{tick}步以内所有走位（含原地）"
                "都会与它相交。本回合仍可改招。")
    # An early win ends the simulated drive, and a useful slide is not a stall.
    if check_stall and action["move"] is not None and not preview.get("result"):
        t = preview["tanks"][seat]
        distance = math.hypot(t["vx"], t["vy"])
        if distance < MOVE_DIST * .1:
            return f"移动受阻，{prefix}受墙或车体阻挡，实际仅移动{distance:.2f}。"
    return ""


def command(data):
    """Deprecated legacy replay adapter. Live submissions use turn_tool.parse."""
    raw_fire = data.get("fire", True)
    if isinstance(raw_fire, bool):
        fire = raw_fire
    elif isinstance(raw_fire, (int, float)):
        fire = bool(raw_fire)
    elif isinstance(raw_fire, str):
        fire = raw_fire.strip().lower() not in ("false", "0", "no", "off", "")
    else:
        fire = bool(raw_fire)

    raw_aim = data.get("aim")
    if fire:
        aim = int(raw_aim) % 360
    elif raw_aim is None or (
        isinstance(raw_aim, str) and raw_aim.strip().lower() in ("", "none", "null")
    ):
        aim = None
    else:
        aim = int(raw_aim) % 360

    raw_move = data.get("move")
    if (
        raw_move is None
        or raw_move is False
        or raw_move == -1
        or isinstance(raw_move, str)
        and raw_move.strip().lower() in ("", "-1", "stay", "hold", "none", "null")
    ):
        move = None
    else:
        move = int(raw_move) % 360

    return {
        "fire": fire,
        "aim": aim,
        "move": move,
        "plan": str(data.get("plan", ""))[:60],
        "radio": str(data.get("radio", ""))[:40],
    }


def parse_reply(text):
    """Deprecated pipe/JSON replay adapter for historical orders."""
    raw = (text or "").strip()
    if not raw:
        return None
    # Strip optional markdown code fences
    cleaned = raw.strip("`").strip()
    if cleaned.lower().startswith("json"):
        cleaned = cleaned[4:].strip()
    for line in cleaned.splitlines():
        s = line.strip()
        if not s or s.startswith(("{", "}")):
            continue
        if s.count("|") >= 2:
            parts = [p.strip() for p in s.split("|", 4)]
            f_raw = parts[0].lower()
            if f_raw in ("0", "1", "true", "false"):

                def _opt(v):
                    return (
                        None
                        if (not v or v.lower() in ("-", "null", "none", "stay", "hold"))
                        else v
                    )

                return command(
                    {
                        "fire": f_raw in ("1", "true"),
                        "aim": _opt(parts[1]),
                        "move": _opt(parts[2]),
                        "plan": "" if len(parts) < 4 or parts[3] == "-" else parts[3],
                        "radio": "" if len(parts) < 5 or parts[4] == "-" else parts[4],
                    }
                )
    # Fallback: extract JSON object
    import json
    import re

    m = re.search(r"\{.*\}", raw, re.DOTALL)
    if m:
        try:
            return command(json.loads(m.group(0)))
        except (ValueError, KeyError, TypeError):
            return None
    return None


def step(state, actions):
    return _step(state, actions, arena_obstacles(state))


def _step(state, actions, arena, *, only=None):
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
                    if only is not None and s != only:
                        continue
                    if not t["alive"] or (b["owner"] == s and not b["bounces"]):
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
        if (
            tick % 4 == 0
            or len(alive) < 2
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
        if len(alive) < 2:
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
    if len(alive) == 1:
        st.update(winner=alive[0], result=alive[0] + " 胜出")
    elif not alive or st["turn"] >= st["max_turns"]:
        st["result"] = "平局"
    return st, events
