"""Deterministic local manoeuvres. The replay consumes the same tracks and hits as settlement."""

from collections import Counter, defaultdict
from math import atan2, ceil, cos, dist, hypot, pi, sin

from games.starorbit.simulation.incidents import fields
from games.starorbit.simulation.technology import salvo, strike
from games.starorbit.simulation.world import emit, fleet, pact

STEPS = 64
PORT = (-1.2, 0.61, 11.52)
BRIEF = (
    "战术按舰逐步执行。突击高速夹击近射，集火锁定高攻舰，防御减伤守距，"
    "侦察侧绕拉开射程，撤退半血回安全邻星。可分批派不同战术。"
    "守 星号 战术 可改该星尚未出发的己舰战术。"
)


def entry(s, x, src):
    a, _, b = s["stars"][src]["p"]
    return atan2(b - x["p"][2], a - x["p"][0])


def deploy(s, x, units, sources, *, lane=False):
    """Arrivals enter from their lane. Ships still engaged resume at yesterday's coordinates."""
    groups = defaultdict(list)
    for f in units:
        groups[f["of"], sources.get(f["id"])].append(f)
    gates = [entry(s, x, src) for _, src in groups if src is not None]
    tracks = {}
    columns = Counter(src for c, src in groups)
    seen = Counter()
    for side, ((c, src), wing) in enumerate(
        sorted(groups.items(), key=lambda g: (g[0][0], str(g[0][1])))
    ):
        angle = (
            entry(s, x, src)
            if src is not None
            else (gates[0] + pi if gates else side * 2 * pi / len(groups))
        )
        if columns[src] > 1 and (src is not None or gates):
            angle += (seen[src] - (columns[src] - 1) / 2) * 0.55
            seen[src] += 1
        for j, f in enumerate(wing):
            row, col = divmod(j, 7)
            wing_pos = col - (min(7, len(wing) - row * 7) - 1) / 2
            radius = (
                (13.5 if lane else 7.8 if x["guard"] and src is None else 19.5)
                + row * 1.7
                + abs(wing_pos) * 0.6
            )
            lateral = wing_pos * 2.45
            point = [
                round(cos(angle) * radius - sin(angle) * lateral, 3),
                round(2.2 + 0.44 * (col % 3), 3),
                round(sin(angle) * radius + cos(angle) * lateral, 3),
            ]
            if src is None and f.get("orbit"):
                point = f["orbit"]
            if f.get("formation") and f["formation"]==f["id"] and "orbit" not in f:
                point=[point[0]*1.12,point[1],point[2]*1.12]
            tracks[f["id"]] = {
                "id": f["id"],
                "of": c,
                "stats": f["stats"],
                "ship": f["name"],
                **{k: f[k] for k in ("weapon", "plating", "jam","formation","jammedUntil") if k in f},
                "hp": f["hp"],
                "path": [point],
                "tactic": f.get("tactic", "巡航"),
                "src": src,
            }
    if x["owner"] and x["guard"]:
        tracks[0] = {
            "id": 0,
            "of": x["owner"],
            "stats": [ceil(x["guard"] / 3), 0, 0, 3, 1],
            "hp": x["guard"],
            "tactic": "星防",
            "path": [list(PORT)],
        }
    return tracks


def advance(ship, goal, points, reach, flank, falling_back=False, *, lane=False):
    """Steer in the orbital plane, bank above the star, separate nearby hulls."""
    x, y, z = points[ship["id"]]
    a, b, c = points[goal]
    dx, dz = a - x, c - z
    gap = max(0.001, hypot(dx, dz))
    ux, uz = dx / gap, dz / gap
    stance = ship["tactic"]
    speed = 0.42 + 0.121 * ship["stats"][2]
    # Desired separation and transverse velocity are different tactical orders.
    keep, turn = {
        "突击": (3.55, 0.45),
        "侦察": (reach * 0.94, 0.70),
        "集火": (reach * 0.65, 0.31),
        "防御": (reach * 0.81, 0.15),
        "撤退": (reach * 0.91, 0.25),
    }.get(stance, (reach * 0.58, 0.35))
    if ship.get("formation"):
        if ship["formation"]==ship["id"]:keep=reach*.87
        elif ship["stats"][2]>=4:keep=min(keep,4.8)
    if stance == "突击":
        speed *= 1.32
    if stance == "防御":
        speed *= 0.73
    if falling_back:
        keep, turn = reach + 3, 0.52
    radial = max(-0.93, min(1, (gap - keep) * 0.55))
    sideways = turn * flank * (0.52 if gap > reach * 1.4 else 1)
    vx, vz = ux * radial - uz * sideways, uz * radial + ux * sideways
    for px, py, pz in points.values():
        d = hypot(px - x, pz - z)
        if 0 < d < 3.25 and abs(y - py) < 1.7:
            repulse = (3.25 - d) * 0.64 / d
            vx += (x - px) * repulse
            vz += (z - pz) * repulse
    r = hypot(x, z)
    # Keep clear of the photosphere. Turn across the approach instead of
    # stalling on the boundary when the target is on the opposite side.
    if not lane and 0 < r < 7.5:
        approach = min(0, (vx * x + vz * z) / r)
        bend = min(1, (7.5 - r) / 2)
        across = bend * flank * abs(approach)
        out = bend * (max(0, 5 - r) - approach)
        vx += (out * x - across * z) / r
        vz += (out * z + across * x) / r
    if r > 21:
        vx -= (r - 21) * x / r
        vz -= (r - 21) * z / r
    height = 2.24 + flank * 0.48
    if not lane:
        height += max(0, 5.8 - r) * 0.60
    if gap < 6 and goal:
        height = max(height, b - 0.9)
    vy = max(-0.31, min(0.31, (height - y) * 0.3))
    dt = speed / max(1, hypot(vx, vy, vz))
    prior = ship["path"][-2] if len(ship["path"]) > 1 else (x, y, z)
    return [
        round(coord + (coord - prev) * 0.57 + v * dt * 0.43, 3)
        for coord, prev, v in zip((x, y, z), prior, (vx, vy, vz), strict=True)
    ]


def focus_key(target, hp):
    return (not target["id"], -target["stats"][0], hp[target["id"]], target["id"])


def field_hit(key, shooter, target, damage, hp, penetration, scouts, used):
    """Apply at impact, after armour. Do not consume a bonus on a miss or overkill."""
    if not damage or not target["id"]:
        return 0
    side = target["of"] if key in ("cover", "rescue") else shooter["of"]
    if side in used:
        return 0
    delta = 0
    if key == "cover":
        blocked = 2 if target["tactic"] == "防御" else 1
        delta = min(hp, max(0, penetration - blocked)) - damage
    elif key == "rescue" and damage == hp and penetration <= hp + 1:
        # The recorded damage is capped at current HP. A saved ship always has 1 left.
        delta = -1
    elif key == "sling" and shooter["src"] is not None:
        delta = min(hp - damage, 2 if shooter["tactic"] == "突击" else 1)
    elif key == "echo" and side in scouts:
        delta = min(hp - damage, 2)
    if delta:
        used.add(side)
    return delta


def engage(s, x, *, crossing=None):
    """Resolve a system or a lane. Already launched rounds survive their shooter."""
    at = x["id"]
    ships = fleet(s, at=at) if crossing is None else (f for f in s["ships"] if f["id"] in crossing)
    units = sorted(ships, key=lambda f: f["id"])
    sources = crossing if crossing is not None else {
        fid: e["src"]
        for e in s["events"]
        if e["kind"] == "move" and e["at"] == at
        for fid in e["ship_ids"]
    }
    tracks = deploy(s, x, units, sources, lane=crossing is not None)
    field = None
    if crossing is None:
        field = next((e["field"] for e in fields(s)
                      if e["at"] == at and e["start"] < s["turn"] <= e["due"]), None)
    used, assists = set(), []
    scouts = {c for c, n in s["nations"].items() if at in n.get("scans", ())}
    scouts.update(a["of"] for a in tracks.values() if a["tactic"] == "侦察")
    # A nation can send ships both ways. Only opposing columns intercept each other.
    side = {k: (a["of"], a["src"] if crossing is not None else None) for k, a in tracks.items()}
    foes = {
        (c, src): {
            k for k, a in tracks.items()
            if (src is None or src != a["src"]) and not pact(s, c, a["of"])
        }
        for c, src in set(side.values())
    }
    tech = {
        k: s["nations"][a["of"]].get("branches", []) if k else []
        for k, a in tracks.items()
    }
    reach = {
        k: 5.8
        + (a["stats"][3] - 1 + ("导弹" in tech[k])) * 2.65
        + 2.0 * ("航母" in tech[k])
        for k, a in tracks.items()
    }
    hp = {k: a["hp"] for k, a in tracks.items()}
    adaptive = s.get("ruleset", 1) >= 9
    armour = {
        k: a["stats"][1] // 3 + int("护盾" in tech[k]) + int(a["tactic"] == "防御")
        for k, a in tracks.items()
    }
    modern=s.get("ruleset",1)>=30
    if modern:
        for k,a in tracks.items():
            if a.get("jammedUntil",0)>=s["turn"] and "jammedUntil" in a:reach[k]=0
            if a.get("formation")==k:armour[k]+=min(2,sum(b.get("formation")==k and i!=k for i,b in tracks.items()))
            if k and a["of"]==x["owner"] and "空间封锁" in s["nations"][a["of"]]["research"].get("wonders",[]):armour[k]+=1
            if x.get("zone")=="星云":reach[k]*=.8
    # Only a nation's own rounds in flight count towards its fire plan.
    pending = Counter()
    falling_back = {}
    cues = []
    alive = set(tracks)
    flanks = Counter()
    flank = {}
    for k, a in tracks.items():
        flank[k] = 1 if flanks[a["of"]] % 2 else -1
        flanks[a["of"]] += 1
    impacts, shots = defaultdict(list), []
    ready = Counter()
    lost = Counter()
    for tick in range(1, STEPS + 1):
        points = {k: a["path"][-1] for k, a in tracks.items() if k in alive}
        choices = {c: sorted(enemies & alive) for c, enemies in foes.items()}
        if not any(choices[side[k]] for k in alive) and not impacts:
            break
        aims = {}
        for k, point in points.items():
            ship = tracks[k]
            enemies = choices[side[k]]
            if not enemies:
                continue

            def priority(j, point=point, points=points, k=k, ship=ship):
                gap = dist(point, points[j])
                hidden = gap > 9 and "隐身" in tech[j]
                if ship["tactic"] == "集火":
                    return (
                        hidden,
                        gap > reach[k],
                        *focus_key(tracks[j], hp),
                    )
                return (hidden, gap, hp[j], j)

            aims[k] = min(enemies, key=priority)
        for k, point in points.items():
            if k:
                a = tracks[k]
                # A damaged defender breaks behind a nearby, healthier screen once.
                if (
                    adaptive
                    and a["tactic"] == "防御"
                    and k in aims
                    and k not in falling_back
                    and hp[k] <= 2 + a["stats"][1]
                ):
                    escorts = [
                        i
                        for i in points
                        if i
                        and tracks[i]["of"] == a["of"]
                        and hp[i] > hp[k]
                        and dist(point, points[i]) <= 7
                        and dist(points[i], points[aims[k]])
                        <= dist(point, points[aims[k]]) + 1
                    ]
                    if escorts:
                        escort = min(escorts, key=lambda i: (dist(point, points[i]), i))
                        falling_back[k] = tick + 6
                        cues.append([tick, k, "后撤", escort])
                pos = (
                    advance(
                        a,
                        aims[k],
                        points,
                        min(reach[k], 8.8) if "隐身" in tech[aims[k]] else reach[k],
                        flank[k],
                        tick < falling_back.get(k, 0),
                        lane=crossing is not None,
                    )
                    if k in aims
                    else point
                )
                a["path"].append(pos)
        for k, j in aims.items():
            if tick < ready[k] or not reach[k]:
                continue
            ship = tracks[k]
            distance = dist(ship["path"][-1], tracks[j]["path"][-1])
            if distance > reach[k] or (distance > 9 and "隐身" in tech[j]):
                continue
            original = j
            c = ship["of"]
            if adaptive and ship["tactic"] == "集火" and pending[c, j] >= hp[j]:
                # Switch at launch, including salvos fired by other ships this tick.
                alternatives = []
                for i in choices[side[k]]:
                    if pending[c, i] >= hp[i]:
                        continue
                    gap = dist(ship["path"][-1], tracks[i]["path"][-1])
                    if gap <= reach[k] and (gap <= 9 or "隐身" not in tech[i]):
                        alternatives.append((focus_key(tracks[i], hp), i, gap))
                if not alternatives:
                    continue
                _, j, distance = min(alternatives)
            travel = max(1, ceil(distance / 4.5))
            if tick + travel > STEPS:
                continue
            power = 1 + ship["stats"][0] if k else ceil(hp[k] / 3)
            power += int(distance < 5.5 and "激光" in tech[k])
            power += int(distance < 4.6 and ship["tactic"] == "突击")
            power += int(distance > 8.45 and "航母" in tech[k])
            if "age" in s and k and j:
                power += strike(ship, tracks[j], s["nations"][c], distance)
            if s.get("ruleset", 1) >= 29:
                penetration, reload_ticks = salvo(ship, tracks[j], distance, power, armour[j])
            else:
                penetration, reload_ticks = max(1, power - armour[j]), 8
            if modern and k:
                if ship.get("formation") in alive and tracks[ship["formation"]]["ship"]=="泰坦":penetration+=1
                if ship["ship"]=="航母":reload_ticks=6
                if ship.get("weapon") in ("焚天光矛","天启脉冲炮"):
                    secondary=[]
                    for other in choices[side[k]]:
                        if other==j or not other:continue
                        src,end,p=(tracks[h]["path"][-1] for h in (k,j,other))
                        if ship["weapon"]=="天启脉冲炮":
                            if tracks[other].get("plating")=="力场" and dist(end,p)<5:secondary.append((dist(end,p),other,4))
                        elif distance>6:
                            gap=dist(src,p)
                            if distance<gap<=reach[k] and dist(end,p)+distance-gap<.65:secondary.append((gap,other,max(1,penetration//2)))
                    for _,other,hit in sorted(secondary)[:2]:
                        impacts[tick+travel].append((tick,k,other,hit))
                        pending[c,other]+=hit
            if adaptive:
                pending[c, j] += penetration
                if original != j:
                    cues.append([tick, k, "转火", j])
            impacts[tick + travel].append((tick, k, j, penetration))
            ready[k] = tick + reload_ticks
        # Resolve the entire impact batch before a damaged unit can escape.
        for launch, k, j, penetration in impacts.pop(tick, []):
            target = tracks[j]
            if adaptive:
                pending[tracks[k]["of"], j] -= penetration
            damage = min(hp[j], penetration) if j in alive else 0
            if field and damage and (k or field["key"] in ("cover", "rescue")):
                delta = field_hit(field["key"], tracks[k], target, damage, hp[j], penetration, scouts, used)
                if delta:
                    damage += delta
                    assists.append(dict(tick=tick, src=k, dst=j, delta=delta))
            shots.append([launch, tick, k, j, damage])
            hp[j] -= damage
            if damage and hp[j] == 0:
                alive.remove(j)
                target["death"] = tick
                if j:
                    lost[target["of"]] += 1
        for k in sorted(alive):
            ship = tracks[k]
            if (ship["tactic"] != "撤退" and ship.get("formation")!=k) or hp[k] * 2 > 6 + 3 * ship["stats"][1]:
                continue
            c = ship["of"]
            rear = sources[k] if crossing is not None else next((i for i in x["links"] if s["_rear"].get(i) == c), None)
            if rear is not None:
                ship.update(exit=tick, rear=rear)
                alive.remove(k)
                if crossing is None:
                    emit(s, "retreat", f"{c} 第{k}舰撤往 {rear} 星", c, at)
    for f in units:
        k = f["id"]
        f["hp"] = hp[k]
        if crossing is not None:
            if hp[k] > 0:
                tracks[k]["returned"] = k not in alive or bool(foes[side[k]] & alive)
            f.pop("orbit", None)
        elif "exit" in tracks[k]:
            f.update(at=-1, retreat=tracks[k]["rear"])
            f.pop("orbit", None)
        elif foes[side[k]] & alive:
            f["orbit"] = tracks[k]["path"][-1]
        else:
            f.pop("orbit", None)
    x["guard"] = hp.get(0, 0)
    s["ships"] = [f for f in s["ships"] if f["hp"] > 0]
    return lost, {
        "tracks": list(tracks.values()),
        "shots": shots,
        **({"field": dict(field, hits=assists)} if field else {}),
        **({"cues": cues} if cues else {}),
        "steps": max(
            max(len(a["path"]) for a in tracks.values()) - 1,
            shots[-1][1] if shots else 0,
        ),
    }
