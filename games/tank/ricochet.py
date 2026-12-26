"""Continuous arena. A decision controls one burst of fixed-step simulation."""
import math
import random
from copy import deepcopy

from games.tank import tactics
from games.tank.engine import new_state

W, H = 12, 8
STEPS = 80
MOVE_DIST = 0.85
SHELL_SPEED = 2.0


def create(seed, seats, max_turns):
    st = new_state(seed, seats, max_turns)
    del st["grid"]
    rng = random.Random(seed)
    walls = [[0, 0, W, 0], [0, H, W, H], [0, 0, 0, H], [W, 0, W, H]]
    # Rotationally symmetric barriers leave a gap between adjacent blocks.
    for x in range(1, W // 2, 2):
        for y in range(1, H, 2):
            dx, dy = rng.choice([(1, 0), (0, 1), (0, -1)])
            walls.extend([[x, y, x+dx, y+dy], [W-x, H-y, W-x-dx, H-y-dy]])
    st.update(mode="ricochet", walls=walls, width=W, height=H, serial=0)
    for s, (x, y), color in zip(seats, [(1.5, 1.5), (10.5, 6.5), (10.5, 1.5), (1.5, 6.5)],
                                ["#2485ee", "#f35155", "#995bf5", "#0eb978"]):
        st["tanks"][s].update(x=x, y=y, angle=0 if x < 6 else 180, hp=1, max_hp=1, color=color)
    return st


def bearing(x, y):
    return round(math.degrees(math.atan2(y, x))) % 360


def distance(a, b):
    return math.hypot(a["x"]-b["x"], a["y"]-b["y"])


def suggest(st, seat):
    t = st["tanks"][seat]
    enemy = min((v for v in st["tanks"].values() if v["alive"] and v != t),
                key=lambda v: distance(v, t))
    aim = bearing(enemy["x"]-t["x"], enemy["y"]-t["y"])
    return dict(fire=True, aim=aim, move=(aim + (55 if st["turn"] % 4 < 2 else -55)) % 360,
                plan="侧移追击", radio="")


def prompts(st, seat, shell_tracks=None):
    return tactics.build_prompts(st, seat, shell_tracks=shell_tracks)


def command(data):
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
    elif raw_aim is None or (isinstance(raw_aim, str) and raw_aim.strip().lower() in ("", "none", "null")):
        aim = None
    else:
        aim = int(raw_aim) % 360

    raw_move = data.get("move")
    if raw_move is None or raw_move is False:
        move = None
    elif isinstance(raw_move, str) and raw_move.strip().lower() in ("", "stay", "hold", "none", "null"):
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
    """Parse compact pipe format `fire|aim|move|plan|radio`, falling back to JSON."""
    raw = (text or "").strip()
    if not raw:
        return None
    # Strip optional markdown code fences
    cleaned = raw.strip("`").strip()
    if cleaned.lower().startswith("json"):
        cleaned = cleaned[4:].strip()
    for line in cleaned.splitlines():
        s = line.strip()
        if not s or s.startswith("{") or s.startswith("}"):
            continue
        if s.count("|") >= 2:
            parts = [p.strip() for p in s.split("|", 4)]
            f_raw = parts[0].lower()
            if f_raw in ("0", "1", "true", "false"):
                def _opt(v):
                    return None if (not v or v.lower() in ("-", "null", "none", "stay", "hold")) else v
                return command({
                    "fire": f_raw in ("1", "true"),
                    "aim": _opt(parts[1]),
                    "move": _opt(parts[2]),
                    "plan": "" if len(parts) < 4 or parts[3] == "-" else parts[3],
                    "radio": "" if len(parts) < 5 or parts[4] == "-" else parts[4],
                })
    # Fallback: extract JSON object
    import json, re
    m = re.search(r"\{.*\}", raw, re.S)
    if m:
        try:
            return command(json.loads(m.group(0)))
        except (ValueError, KeyError, TypeError):
            return None
    return None


def blocked(x, y, walls, radius):
    for a,b,c,d in walls:
        if min(a,c)-radius < x < max(a,c)+radius and min(b,d)-radius < y < max(b,d)+radius:
            return True
    return False


def step(state, actions):
    st = deepcopy({k:v for k,v in state.items() if k != "motion"})
    tanks, walls = st["tanks"], st["walls"]
    events, frames, moves = [], [], {}
    st.update(turn=st["turn"]+1, events=events, motion=frames)
    prev_pos = {s: (t["x"], t["y"]) for s, t in tanks.items() if t["alive"]}
    for s,t in tanks.items():
        if not t["alive"]:
            continue
        act = actions.get(s) or suggest(st,s)
        fire = bool(act.get("fire", True))
        raw_aim = act.get("aim")
        raw_move = act.get("move")
        if raw_move is None:
            moves[s] = (0.0, 0.0)
        else:
            move_rad = math.radians(raw_move)
            moves[s] = (math.cos(move_rad)*MOVE_DIST/STEPS, math.sin(move_rad)*MOVE_DIST/STEPS)
        if raw_aim is not None:
            t["angle"] = raw_aim
        if fire:
            aim_angle = t["angle"] if raw_aim is None else raw_aim
            last_action = f"原地射击 {aim_angle}°" if raw_move is None else f"射击 {aim_angle}°"
        else:
            last_action = "原地警戒" if raw_move is None else f"移动 {raw_move}°"
        t.update(fired=fire, plan=act.get("plan",""), radio=act.get("radio",""),
                 last_action=last_action)
        if fire:
            aim_rad = math.radians(t["angle"])
            st["serial"] += 1
            st["shells"].append(dict(id=st["serial"], owner=s, x=t["x"], y=t["y"],
                                     vx=SHELL_SPEED*math.cos(aim_rad), vy=SHELL_SPEED*math.sin(aim_rad), bounces=0))
    for tick in range(STEPS+1):
        if tick:
            for s,(dx,dy) in moves.items():
                t = tanks[s]
                if not t["alive"]:
                    continue
                for axis,delta in (("x",dx),("y",dy)):
                    t[axis] += delta
                    if blocked(t["x"],t["y"],walls,.23) or any(
                        v is not t and v["alive"] and distance(t,v)<.46 for v in tanks.values()
                    ):
                        t[axis] -= delta
            survivors, hits = [], {}
            for b in st["shells"]:
                for axis in ("x","y"):
                    speed = "v"+axis
                    delta = b[speed]/STEPS
                    b[axis] += delta
                    if blocked(b["x"],b["y"],walls,.055):
                        b[axis] -= delta
                        b[speed] *= -1
                        b["bounces"] += 1
                for s,t in tanks.items():
                    if not t["alive"] or (b["owner"] == s and not b["bounces"]):
                        continue
                    if distance(b,t) < .265:
                        hits.setdefault(s,b)
                        break
                else:
                    survivors.append(b)
            st["shells"] = survivors
            for s,b in hits.items():
                t = tanks[s]
                t.update(alive=False,hp=0)
                if b["owner"] != s:
                    killer = tanks[b["owner"]]
                    killer["kills"] += 1
                    killer["score"] += 100
                events.append(dict(type="kill",seat=s,owner=b["owner"],x=t["x"],y=t["y"],
                                   bounces=b["bounces"],tick=tick))
        alive = [s for s,t in tanks.items() if t["alive"]]
        if tick%4 == 0 or len(alive)<2 or (tick and hits):
            frames.append([tick, {s:[round(tanks[s][k],3) for k in ("x","y")] for s in alive},
                           [[b["id"],b["owner"],round(b["x"],3),round(b["y"],3)] for b in st["shells"]]])
        if len(alive)<2:
            break
    for s, (px, py) in prev_pos.items():
        t = tanks[s]
        t["vx"] = round(t["x"] - px, 3)
        t["vy"] = round(t["y"] - py, 3)
    if len(alive)==1:
        st.update(winner=alive[0], result=alive[0]+" 胜出")
    elif not alive or st["turn"]>=st["max_turns"]:
        st["result"] = "平局"
    return st, events
