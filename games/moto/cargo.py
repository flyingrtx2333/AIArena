"""Seeded commercial traffic. Loose loads and the replay share the same 20 Hz knots."""
import math
import random

from games.moto import physics

STEP = .05
RADII = {"melon": .165, "orange": .105, "drum": .36, "coil": .94}


def truck_slot(track):
    """One oncoming heavy per three stages, with a seeded position in the pack."""
    # wildSeed advances by one per stage. Keep a two-stage gap even on longer tours.
    if track["wildSeed"] % 3:
        return None
    # Exclude the long tail of traffic generated for the time limit.
    candidates = [i for i, car in enumerate(track["traffic"])
                  if i % 4 == 2 and car["v"] < 0 and .26*track["length"] <= car["s"] < 1.36*track["length"]]
    return random.Random(f'{track["wildSeed"]}/trucks').choice(candidates) if candidates else None


def pair(track, car, other, index):
    """Time the pass by road distance, so it pauses while queued behind a wreck."""
    n = index // 4
    center = car["s"] / (20 + (49, 38, 52, 43)[n % 4])
    gain = min(7., 58 / center)
    car.update(x=-4.84, v=-20)
    other.update(x=-4.84, v=-20-gain, s=car["s"]+gain*center,
                 cargo="coil" if (n + track["wildSeed"]) % 3 != 2 else "drum",
                 vehicle="truck", half=4.1, passing=round(center, 4))


def ease(u):
    u = max(0., min(1., u))
    return u*u*(3-2*u)


def tilt(car, t):
    return ease((t-car["tip"]-.08)/.84) if "tip" in car else 0.


def lane(car, t):
    if "tip" in car and t >= car["tip"]:
        age = t-car["tip"]
        # Initially steer away. During roll the centre of the hull rotates
        # around the loaded side wheels. Keep this in sync with damage.js.
        roll = tilt(car, t) * math.pi / 2
        return car["origin"] - .56*ease(age/.42) + 1-math.cos(roll)+1.45*math.sin(roll)
    if "passing" in car:
        clock = physics.manoeuvre_time(car, t, 0.)
        return car["x"] + 3.72*ease((4.1-abs(clock-car["passing"]))/2.45)
    age = t-car.get("spill", math.inf)
    return car["x"] + (car["veer"]*.58*math.sin(age*4.8)*math.exp(-age*1.48) if age >= 0 else 0)


def load_position(item, t):
    frames = item["frames"]
    u = max(0., min((t-item["start"])/STEP, len(frames)-1))
    i = min(int(u), len(frames)-2)
    return tuple(x+(y-x)*(u-i) for x, y in zip(frames[i], frames[i+1]))


def roll(kind, start, s, x, h, vs, vx, vy, index, car=None):
    """Free flight, damped bounces and road friction. Steel can rebound off a rail."""
    r = RADII[kind]
    steel = kind == "coil"
    fruit = kind in ("orange", "melon")
    frames = []
    angle = 0.
    for _ in range(1 + (64 if fruit else 100)):
        frames.append([round(a, 4) for a in (s, x, h, angle)])
        vy -= 9.81*STEP
        h += (vy + 4.905*STEP)*STEP
        if h <= r:
            h = r
            vy = -vy*(.18 if steel else .41) if vy < -.97 else 0.
            vs *= .916 if fruit else .957
            vx *= .96 if fruit else .986
        x += STEP*vx
        s += STEP*vs
        angle -= STEP*(vx if not fruit else vs)/r
        if abs(x) >= 7.28-r:
            x = math.copysign(7.28-r, x)
            vx *= -.43
    return dict(kind=kind, index=index, car=car, start=round(start, 5), end=round(start+(len(frames)-1)*STEP, 5),
                radius=r, frames=frames)


def react(track, riders, t, event):
    for i, car in enumerate(track["traffic"]):
        if "cargo" not in car or car.get("warned") or "tip" in car or "spill" in car:
            continue
        s, v = physics.traffic_at(car, t)
        fruit = car["cargo"] == "fruit"
        if abs(v) < 12 or not -10 < s < track["length"]+76:
            continue
        x = lane(car, t)
        if not fruit and x < -2.45:
            continue
        threats = []
        for b in riders.values():
            if b.fall or b.service > t or b.v-v < 8:
                continue
            delay = (s-b.s-car["half"])/(b.v-v)
            dx = b.x-x + b.vx*min(.34, max(0., delay))
            if -.1 < delay <= (1.28 if fruit else .75) and abs(dx) < (2.65 if fruit else 1.8):
                threats.append((abs(dx)+.45*delay, b.seat, dx))
        if not threats:
            continue
        _, seat, dx = min(threats)
        car["horn"] = seat
        if not fruit:
            car.update(brake=t, warned=True)
            event("warning", seat, car=i, contact=t, cargo=car["cargo"])
            continue
        rng = random.Random(f'{track["wildSeed"]}/load/{i}')
        items = track.setdefault("loads", [])
        car.update(spill=t, veer=-1 if dx >= 0 else 1)
        car.setdefault("impulses", []).append([t, -3.6])
        event("spill", seat, car=i, contact=t, s=s, x=x, cargo="fruit")
        for j in range(12):
            start = t+.15+.05*(j//2)
            kind = "melon" if j % 3 == 0 else "orange"
            rear = physics.traffic_at(car, start)[0]-3.96
            offset = (j%4-1.5)*.45
            items.append(roll(kind, start, rear, lane(car, start)+offset, 1.87,
                              v-rng.uniform(7, 16), rng.uniform(-6, 2), rng.uniform(.3, 2.6), j, i))


def impact(track, i, seat, t, force, offset, event):
    """Only a hard, substantial front impact during an overtake can shed the load."""
    car = track["traffic"][i]
    if "passing" not in car or "tip" in car or force < 50 or abs(offset) > 1.:
        return False
    s, v = physics.traffic_at(car, t)
    x = lane(car, t)
    if v > -12 or x < -2.45:
        return False
    car.update(tip=t, origin=x)
    duration = abs(v)/10.8
    car.setdefault("waits", []).append([t, v, t+duration, s+v*duration/2, 1e6])
    event("tip", seat, car=i, contact=t, s=s, x=x, cargo=car["cargo"], cause="traffic")
    steel = car["cargo"] == "coil"
    rng = random.Random(f'{track["wildSeed"]}/load/{i}')
    items = track.setdefault("loads", [])
    for j in range(2 if steel else 6):
        start = t+.5+.05*(j if steel else j//2)
        pos, speed = physics.traffic_at(car, start)
        z = -.35+2.85*j if steel else -1.15+.88*j
        items.append(roll(car["cargo"], start, pos+z, lane(car, start)+(.65 if steel else .8),
                          2.12 if steel else 1.65, speed*.84, rng.uniform(4.6, 7.4),
                          .75 if steel else rng.uniform(1, 3), j, i))
    return True


def crossing(item, start, end, s, x, vs, vx, length, width, height, base=0., climb=0.):
    """Sweep each moving footprint, clipping the interval to the time below the rider."""
    a, b = max(start, item["start"]), min(end, item["end"])
    if a >= b-1e-8:
        return
    p, q = load_position(item, a), load_position(item, b)
    r = item["radius"]
    speed, lateral, vertical = ((y-z)/(b-a) for z, y in zip(p[:3], q[:3]))
    # Relative height must overlap even if the rider is tumbling above the load.
    gap = p[2] - base - climb*(a-start)
    rate = vertical - climb
    if abs(rate) < 1e-8:
        if not -r <= gap <= height+r:
            return
    else:
        enter, leave = sorted(((height+r-gap)/rate, (-r-gap)/rate))
        b = min(b, a+leave)
        a = max(a, a+enter)
    if a >= b-1e-8:
        return
    ds = p[0]+speed*(a-max(start,item["start"]))-s-vs*(a-start)
    dx = p[1]+lateral*(a-max(start,item["start"]))-x-vx*(a-start)
    depth = {"coil": .70, "drum": .41}.get(item["kind"], r)
    hit = physics.sweep(ds, dx, speed-vs, lateral-vx, b-a, length+depth, width+r)
    if hit:
        return a+hit[0], -1 if hit[2] > 0 else 1


def retire(b, when, item, part, s, x, event):
    b.s, b.x = s, x
    b.v = b.vx = b.hp = b.fall = b.flags = b.kick = 0
    b.crash = b.pending = None
    b.out = max(.00001, round(when, 5))
    event("out", b.seat, cause="coil", part=part, contact=b.out, s=round(s, 4), x=round(x, 4), item=item)


def check_wrecks(track, wrecks, start, end, event):
    """Separated bike and rider are independent targets, even when no one is riding."""
    for bike, crash in wrecks:
        if bike.out or not crash:
            continue
        hits = []
        for n, item in enumerate(track.get("loads", ())):
            if item["kind"] != "coil" or item["start"] >= end or item["end"] <= start:
                continue
            at = max(start, crash["contact"], item["start"])
            until = min(end, crash["end"], item["end"], bike.finish or end)
            fps, frames = crash["fps"], crash["frames"]
            while at < until-1e-8:
                u = (at-crash["contact"])*fps
                k = min(int(u+1e-7), len(frames)-1)
                a, b = frames[k], frames[min(k+1, len(frames)-1)]
                stop = min(until, at+STEP, crash["contact"]+(k+1)/fps if k+1<len(frames) else until)
                for j, part, length, width in ((0, "bike", .94, .53), (5, "rider", .44, .37)):
                    ds, dx, h = ((b[m]-a[m])*fps for m in range(j, j+3))
                    s, x = a[j]+ds*(u-k)/fps, a[j+1]+dx*(u-k)/fps
                    base = a[j+2]+h*(u-k)/fps
                    hit = crossing(item, at, stop, s, x, ds, dx, length, width,
                                   .88 if j == 0 else .66, base-.2, h)
                    if hit:
                        hits.append((hit[0], n, part, s+ds*(hit[0]-at), x+dx*(hit[0]-at)))
                at = stop
        if hits:
            when, n, part, s, x = min(hits)
            retire(bike, when, n, part, s, x, event)


def hazards(track, t, s):
    for n, item in enumerate(track.get("loads", ())):
        if item["start"] <= t < item["end"]:
            z, x, h, _ = load_position(item, t)
            if -15 <= z-s < 140 and (item["kind"]=="coil" or not item.get("used")):
                future = load_position(item, t+.2)
                yield dict(kind=item["kind"], s=round(z,2), x=round(x,2), h=round(h,2),
                           nextX=round(future[1],2), nextS=round(future[0],2), radius=item["radius"])
