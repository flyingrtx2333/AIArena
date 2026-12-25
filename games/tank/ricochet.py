"""Continuous arena. A decision controls one burst of fixed-step simulation."""
import math
import random
from copy import deepcopy

from games.tank.engine import new_state

W, H = 12, 8
STEPS = 80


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
    return dict(aim=aim, move=(aim + (55 if st["turn"] % 4 < 2 else -55)) % 360,
                plan="侧移追击", radio="")


def prompts(st, seat):
    system = ("极简坦克对战。每轮自动发射一枚炮弹并移动，碰墙无限反射，反弹能杀自己，一击淘汰。"
              "右0度下90左180上270。只输出JSON："
              '{"aim":射击角度整数,"move":移动角度整数,"plan":"简短战术","radio":"短喊话"}')
    tanks = {k: [round(t["x"], 2), round(t["y"], 2)] for k,t in st["tanks"].items() if t["alive"]}
    shells = [[round(b[k], 2) for k in ("x","y","vx","vy")] for b in st["shells"]]
    return system, (f"你是{seat}。坐标{tanks}。最近敌人方位{suggest(st,seat)['aim']}度。"
                    f"墙段[x1,y1,x2,y2]{st['walls']}。炮弹[x,y,每轮dx,dy]{shells}。每轮移动0.85。")


def command(data):
    return {**{k: int(data[k]) % 360 for k in ("aim","move")},
            "plan": str(data.get("plan",""))[:60], "radio": str(data.get("radio",""))[:40]}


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
    for s,t in tanks.items():
        if not t["alive"]:
            continue
        act = actions.get(s) or suggest(st,s)
        angle, move = map(math.radians, (act["aim"],act["move"]))
        moves[s] = (math.cos(move)*.85/STEPS, math.sin(move)*.85/STEPS)
        t.update(angle=act["aim"], plan=act.get("plan",""), radio=act.get("radio",""),
                 last_action=f"射击 {act['aim']}°")
        st["serial"] += 1
        st["shells"].append(dict(id=st["serial"], owner=s, x=t["x"], y=t["y"],
                                 vx=4*math.cos(angle), vy=4*math.sin(angle), bounces=0))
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
    if len(alive)==1:
        st.update(winner=alive[0], result=alive[0]+" 胜出")
    elif not alive or st["turn"]>=st["max_turns"]:
        st["result"] = "平局"
    return st, events
