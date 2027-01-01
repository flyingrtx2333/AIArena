"""Local warehouse teams. Every decision uses only the team's current observation.

The builders seal the storeroom and narrow the southern passage, then try to
escape over the south wall. One scout tries to bridge the storeroom wall while
the other sweeps the loading yard. A route is recomputed whenever cover moves.
"""

import heapq
import math


def _pos(item):
    return item["x"], item["z"]


def _walk(point, action="", target=""):
    return dict(x=round(point[0], 3), z=round(point[1], 3), action=action, target=target)


def _bounds(obj, margin=.52):
    angle = obj["yaw"]
    c, s = abs(math.cos(angle)), abs(math.sin(angle))
    dx = (c * obj["w"] + s * obj["d"]) / 2 + margin
    dz = (s * obj["w"] + c * obj["d"]) / 2 + margin
    x, z = _pos(obj)
    return x - dx, x + dx, z - dz, z + dz


def _inside(p, box):
    return box[0] < p[0] < box[1] and box[2] < p[1] < box[3]


def _clear(a, b, obstacles):
    """Segment versus expanded footprints. Allow stepping away from a touching wall."""
    x, z = a
    dx, dz = b[0] - x, b[1] - z
    for x0, x1, z0, z1 in obstacles:
        if max(x, b[0]) <= x0 or min(x, b[0]) >= x1 or max(z, b[1]) <= z0 or min(z, b[1]) >= z1:
            continue
        if x0 < x < x1 and z0 < z < z1:
            if ((x - x0 < .1 and dx <= 0) or (x1 - x < .1 and dx >= 0)
                    or (z - z0 < .1 and dz <= 0) or (z1 - z < .1 and dz >= 0)):
                continue
        if not dx or not dz:
            return False
        tx, ux = (x0 - x) / dx, (x1 - x) / dx
        tz, uz = (z0 - z) / dz, (z1 - z) / dz
        if max(min(tx, ux), min(tz, uz)) < min(max(tx, ux), max(tz, uz)):
            return False
    return True


def _route(start, goal, obstacles):
    """A* over visible obstacle corners, falling back to the nearest reachable point."""
    if _clear(start, goal, obstacles):
        return goal
    corners = [(x, z) for x0, x1, z0, z1 in obstacles
               for x in (x0 - .1, x1 + .1) for z in (z0 - .1, z1 + .1)
               if .5 < x < 31.5 and .5 < z < 23.5 and not any(_inside((x, z), r) for r in obstacles)]
    candidates = [(0, 0, start, None)]
    costs = {start: 0}
    best, waypoint = math.dist(start, goal), start
    while candidates:
        _, cost, pt, first = heapq.heappop(candidates)
        if cost > costs[pt]:
            continue
        if _clear(pt, goal, obstacles):
            return first or goal
        gap = math.dist(pt, goal)
        if gap < best:
            best, waypoint = gap, first
        for other in corners:
            length = cost + math.dist(pt, other)
            if length < costs.get(other, math.inf) and _clear(pt, other, obstacles):
                heapq.heappush(candidates, (length + math.dist(other, goal), length, other, first or other))
                costs[other] = length
    return waypoint


def _haul(u, item, goal, handle, obstacles):
    """Approach a free face, preserve the grasp offset and lock after placement."""
    if item["lock"]:
        return None
    p = _pos(u)
    x, z = _pos(item)
    if not u["grip"]:
        if math.dist(p, handle) > .28:
            return _walk(_route(p, handle, obstacles))
        action = "grab"
    elif u["grip"] == item["id"]:
        action = ""
    else:
        return _walk(p, "drop", u["grip"])
    if math.dist((x, z), goal) < .12:
        return _walk(p, "lock", item["id"])
    return _walk((p[0] + goal[0] - x, p[1] + goal[1] - z), action, item["id"] if action else "")


def _escape(p, enemies, obstacles):
    # Keep room to turn. Among otherwise safe directions prefer breaking sight.
    best, dest = -math.inf, p
    for i in range(16):
        angle = math.tau * i / 16
        for length in (3, 1.4):
            x = p[0] + length * math.cos(angle)
            z = p[1] + length * math.sin(angle)
            if not (.6 < x < 31.4 and .6 < z < 23.4 and _clear(p, (x, z), obstacles)):
                continue
            score = min(math.dist((x, z), e) + 1.6 * (not _clear((x, z), e, obstacles)) for e in enemies)
            score += .4 * min(2, x, z, 32 - x, 24 - z)
            if score > best:
                best, dest = score, (x, z)
            break
    return _walk(dest)


def _barricade(objects):
    """Place the crate across the gap, or before it if the ramp narrows the lane."""
    east = _bounds(objects["W6"], 0)
    south = _bounds(objects["W7"], 0)
    ramp = _bounds(objects["R2"], 0)
    if south[2] - ramp[3] < 2.7:
        return ramp[0] - .94, objects["C2"]["z"]
    return (east[0] + south[1]) / 2, south[2] - 1.45


def _hide(g, u, second, objects, obstacles):
    p = _pos(u)
    threats = [_pos(e) for e in g["enemies"] if math.dist(p, _pos(e)) < 12]
    if g["turn"] < g["prep"]:
        item = objects["C2" if second else "C1"]
        goal = _barricade(objects) if second else (10, 6)
        order = _haul(u, item, goal, (item["x"] - item["w"] / 2 - .7, item["z"]), obstacles)
        if order:
            return order
        if second:
            ramp = objects["R2"]
            wall = _bounds(objects["W6"], 0)
            bridge = wall[0] - ramp["w"] / 2 - .04, wall[2] + .65
            side = 1 if item["z"] - bridge[1] > 3.55 else -1
            handle = ramp["x"], ramp["z"] + side * (ramp["d"] / 2 + .65)
            order = _haul(u, ramp, bridge, handle, obstacles)
            if order:
                return order
    if u["grip"]:
        return _walk(p, "lock", u["grip"])
    if second:
        ramp = objects["R2"]
        rx, rz = _pos(ramp)
        base = (rx - ramp["w"] / 2 - .65, rz)
        on_slope = abs(u["z"] - rz) < .8 and base[0] - .4 <= u["x"] < 18
        if ramp["lock"] and on_slope and (u["y"] > .12 or any(e[0] < 17 for e in threats)):
            return _walk((19, rz))
        if u["x"] < 16 and (not threats or min(math.dist(p, e) for e in threats) > 4):
            return _walk(_route(p, base, obstacles))
    if threats:
        return _escape(p, threats, obstacles)
    return _walk(p if second else _route(p, (3.45, 3.45), obstacles))


def _seek(g, u, second, objects, obstacles):
    p = _pos(u)
    if g["turn"] < g["prep"]:
        return _walk(p)
    room = (2.3, 9.5, 2.3, 9.6)
    # The yard scout reinforces its teammate only when no recent trail remains outside.
    outside = [e for e in g["lastSeen"] if not _inside(_pos(e), room)]
    sent_inside = not second or _inside(p, room) or (
        not outside and any(_inside(_pos(e), room) for e in g["enemies"])
    )
    if second and _inside(p, room) and u["y"] > .5:
        # Land clear of the occupied doorway before closing in from the side.
        return _walk((6, objects["W5"]["z"]))
    if sent_inside and not _inside(p, room):
        ramp = objects["R1"]
        rx, rz = _pos(ramp)
        handle = rx + ramp["w"] / 2 + .7, rz
        wall = objects["W5"]
        bridge = wall["x"] + (wall["w"] + ramp["w"]) / 2 + .04, wall["z"]
        order = _haul(u, ramp, bridge, handle, obstacles)
        if order:
            return order
        if abs(u["z"] - rz) > .65 or u["x"] > handle[0] + .5 or u["x"] < 9.2:
            return _walk(_route(p, handle, obstacles))
        return _walk((7, rz))
    for sightings in (g["enemies"], g["lastSeen"]):
        targets = [_pos(e) for e in sightings if _inside(_pos(e), room) == sent_inside
                   and math.dist(p, _pos(e)) > 1]
        if targets:
            goal = min(targets, key=lambda q: math.dist(p, q))
            if second and sent_inside:
                # Close the opposite route instead of following the lead scout.
                goal = (goal[0] * .55 + 2.7, goal[1] * .55 + 2.7)
            elif second and sightings is g["enemies"]:
                # In open space aim just beyond a runner, preserving the speed advantage.
                lead = tuple(q + .1 * (q - a) for a, q in zip(p, goal))
                if _clear(p, lead, obstacles):
                    goal = lead
            return _walk(_route(p, goal, obstacles))
    if second:
        # Sweep around the southern cover as the search progresses.
        angle = .21 * (g["turn"] - g["prep"])
        goal = (15 - 10 * math.cos(angle), 16 - 6 * math.sin(angle))
    else:
        goal = (3.5, 3.5)
    return _walk(_route(p, goal, obstacles))


def decide(g):
    objects = {o["id"]: o for o in g["objects"]}
    policy = _hide if g["role"] == "hide" else _seek
    moves = []
    for i, u in enumerate(g["team"]):
        if u["caught"]:
            moves.append(_walk(_pos(u)))
            continue
        obstacles = [_bounds(o) for o in objects.values() if o["y"] + o["h"] > u["y"] + .25]
        moves.append(policy(g, u, i, objects, obstacles))
    return {"moves": moves}
