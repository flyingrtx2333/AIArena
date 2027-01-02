"""Road-coordinate collision solver. Distances in metres, velocities in m/s.

Decisions stay at 5 Hz. Solve moving contacts in time order between decisions,
then integrate the rider and chassis of a wreck at 120 Hz. Only the replay samples
and recovery schedule leave the engine, never browser-dependent physics state.
"""

import math
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING

from games.moto import cargo

if TYPE_CHECKING:
    from games.moto.engine import Bike

DT, SKID, FALL, HIT = .2, 8, 16, 32
G, STEP, FPS = 9.81, 1 / 120, 30
EDGE = 6.86  # Bike centre. The inside face of the W-beam is at 7.285 m.
STOP_MARGIN = 4  # Space between a waiting vehicle and the edge of the pickup area.
EPS = 1e-8


def clamp(x, lo, hi):
    return max(lo, min(hi, x))


def add_rails(track):
    """Exact four-metre sections used by road.js, leaving service entrances open."""
    rails = track["rails"] = []
    for side in (-1, 1):
        for s in range(-50, track["length"] + 260, 4):
            shop = round((s - 182) / 437)
            if shop >= 0 and (1 if shop % 2 else -1) == side and abs(s - 182 - shop * 437) <= 34:
                continue
            if s < 64 or s > track["length"] - 65 or any(
                p["start"] - 15 < s < p["end"] + 10 and p["angle"] * side < 0 for p in track["bends"]
            ):
                if rails and rails[-1]["side"] == side and rails[-1]["end"] == s:
                    rails[-1]["end"] += 4
                else:
                    rails.append(dict(start=s, end=s + 4, side=side))


def rail(track, s, side):
    return any(r["side"] == side and r["start"] <= s < r["end"] for r in track["rails"])


def prepare_traffic(track):
    track["reactions"] = True
    # Stagger a few pairs. Leave at least 67 metres before the next group.
    cars = []
    truck = cargo.truck_slot(track) if track.get("freight") else None
    for i, car in enumerate(track.get("traffic", ())):
        if track.get("handling"):
            car["handling"] = 1
        cars.append(car)
        if i % 4 == 2 and car["v"] < 0:
            cars.append(dict(car, s=car["s"] + 32, paint=(car["paint"] + 3) % 8))
            if i == truck:
                cargo.pair(track, car, cars[-1], i)
    track["traffic"] = cars


def manoeuvre_time(car, t, start):
    if not car.get("handling"):
        return t - start
    if t <= start or not car["v"]:
        return 0.
    return abs((traffic_at(car, t)[0] - traffic_at(car, start)[0]) / car["v"])


def recoil(car, when, offset, delta, lateral, arm):
    """Impulse in the car frame. Positive yaw turns the oncoming nose to road right."""
    # I_y / mass for a 4.7 x 1.95 m body, with a slightly nose-heavy load.
    omega = (clamp(offset, -.96, .96) * delta + arm * lateral) / 2.25
    if abs(omega) + abs(lateral) > .001:
        car.setdefault("kicks", []).append([when, round(lateral, 5), round(clamp(omega, -2, 2), 5)])


def deflection(car, t):
    """Damped lateral and yaw modes. Keep in sync with damage.js."""
    dx = yaw = 0.
    for at, vx, omega in car["kicks"]:
        age = t - at
        if age <= 0 or age >= 4:
            continue
        yaw += omega * math.exp(-2.8 * age) * math.sin(5 * age) / 5
        dx += (vx + 1.8 * omega * age) * age * math.exp(-2.5 * age)
    return 1.1 * math.tanh(dx / 1.1), .32 * math.tanh(yaw / .32)


def clearance(car, t):
    if car.get("cargo"):
        roll = cargo.tilt(car,t)*math.pi/2
        return 0.39 + math.cos(roll) + 1.45*math.sin(roll)
    if car["v"] > 0:
        return 1.39
    return 1.31 + 2.35 * abs(math.sin(deflection(car, t)[1])) if car.get("kicks") else 1.31


def lane_at(car, t):
    if car.get("cargo"):
        return cargo.lane(car,t)
    if "change" in car:
        u = clamp(manoeuvre_time(car, t, car["change"]) / 9, 0, 1)
        return car["x"] - 3.2 * math.sin(math.pi * u) ** 2
    x = car["x"]
    if car.get("swerve"):
        u = clamp(manoeuvre_time(car, t, car["brake"]) / 1.6, 0, 1)
        x += car["swerve"] * math.sin(math.pi * u) ** 2
    return x + deflection(car, t)[0] if car.get("kicks") else x


def recovery_zone(c):
    """Cover the resting chassis, the walk back and the 1.24 m pickup arc."""
    s, x, _, _, _, rs, rx = c["frames"][-1][:7]
    end = s + (2.25 * (c["cross"] - c["push"]) if "push" in c else 0)
    # The bike rotates as it is raised. Allow room for its wheels, the
    # rider's outstretched arms and the width of an approaching car.
    return (min(s, rs) - 4, max(end, rs) + 4 + STOP_MARGIN, min(x - 2.85, rx - 1.65),
            max(x + 2.85, rx + 1.65), c["contact"] + c["rise"] - .5, c["end"] + .6)


def blocked_intervals(zones, lane):
    """A stop line inside another recovery corridor is not a safe place to wait."""
    intervals = []
    for near, far, left, right, begin, end in sorted(zones):
        if not left <= lane <= right:
            continue
        if intervals and near <= intervals[-1][1] + 7:
            near, last, first, leave = intervals.pop()
            far, begin, end = max(last, far), min(first, begin), max(leave, end)
        intervals.append((near, far, begin, end))
    return intervals


def give_way(car, lead, zones, t):
    """Brake to rest upstream of the recovery area, including the queue.

    Every stop records its initial speed and two phase boundaries. A second
    incident can extend a hold without changing any earlier position.
    """
    waits = car.get("waits")
    leader = lead and lead.get("waits")
    if not zones and not leader:
        return False
    s, v = traffic_at(car, t)
    sign = -1 if car["v"] > 0 else 1
    s, v = s * sign, v * sign
    speed = -v
    target = -math.inf
    release = t
    stopping = speed * speed / 16 + speed * DT
    for near, far, begin, end in zones:
        if not near < s <= far + stopping:
            continue
        # A car already through the site before the rider gets up must
        # continue out, not stop in the runner's path.
        if speed > EPS and (s - near < speed * (begin - t) or s - far + STOP_MARGIN > speed * (end - t)):
            continue
        target = max(target, far)
        release = max(release, end)
    if leader:
        _, _, _, parked, leave = leader[-1]
        parked *= sign
        # Both cars accelerate at the same rate in a lane. If a following
        # car would catch its leader after launch, give it a later departure.
        gap = s - parked - speed * (leave + speed / 12 - t)
        if parked < s <= parked + 7 + stopping and (gap < 7 or (speed <= EPS and t < leave)):
            target = max(target, parked + 7)
            release = max(release, leave + .6)
    if not math.isfinite(target):
        return False
    if waits and t <= waits[-1][4]:
        waits[-1][4] = max(waits[-1][4], release)
        return True
    if speed <= EPS or s <= target - 5:
        return False
    # The first available reaction may be less than a normal stopping
    # distance away. Spend the buffer before shortening the brake ramp.
    distance = max(s - target, min(5., speed * speed / 20, s - target + 5))
    stop = t + 2 * distance / speed
    car.setdefault("waits", []).append([t, v * sign, stop, (s - distance) * sign, max(stop, release)])
    return True


def hold_queue(track, s, x, when):
    """Keep a queue from driving through a fresh crash before its pose is known.

    The ragdoll solver snapshots traffic and runs up to nine seconds ahead
    of the race clock. Reserve that interval before the snapshot, then let
    avoid() extend it for the rider's actual walk back and pickup.
    """
    for car in track.get("traffic", ()):
        if not car.get("waits"):
            continue
        wait = car["waits"][-1]
        if wait[0] <= when <= wait[4] and abs(wait[3] - s) <= 24 and abs(lane_at(car, when) - x) <= 3.6:
            wait[4] = max(wait[4], when + 9.)


def avoid(track, riders, t):
    """One emergency manoeuvre per driver. React only to the public pre-tick snapshot."""
    leaders = {}
    zones = [recovery_zone(b.crash) for b in riders.values() if b.crash and "rise" in b.crash]
    if track.get("freight"):
        for truck in track["traffic"]:
            if "tip" in truck:
                stop = truck["waits"][-1][3]
                center = cargo.lane(truck, truck["tip"] + 1)
                zones.append((stop-5, stop+9, center-2.5, center+2.5, truck["tip"], 1e6))
    if track.get("mode"):
        # In the outbound lanes read the road in reverse. Leave extra space
        # for coach overhang and reserve both lanes during an overtake.
        forward = [(-b, -a + 7, lo-3.2, hi+3.2, at, end) for a,b,lo,hi,at,end in zones]
        lead = None
        for car in reversed(track["traffic"]):
            if car["v"] <= 0:
                break
            s, v = traffic_at(car, t)
            blocked = blocked_intervals(forward, car["x"])
            for rider in riders.values():
                if (not rider.crash and rider.v < v and abs(rider.x - lane_at(car, t)) < 1.65
                        and s <= rider.s <= s + 44):
                    blocked.append((-rider.s - 4, -rider.s + 8, t, t + 2))
            give_way(car, lead, blocked, t)
            lead = car
    blocked = {}
    for car in track["traffic"]:
        if car["v"] > 0:
            continue
        x = car["x"]
        lead = leaders.get(x)
        if "tip" in car:
            continue
        leaders[x] = car
        if "timeLimit" in track:
            if x not in blocked:
                blocked[x] = blocked_intervals(zones, x)
            if give_way(car, lead, blocked[x], t):
                continue
        if car.get("waits") and t < car["waits"][-1][4] - car["v"] / 6:
            continue
        if "brake" in car or "cargo" in car:
            continue
        if lead and "brake" in lead and t >= lead["brake"] + .35 and car["s"] - lead["s"] < 44:
            car.update(brake=round(t, 1), swerve=0)
            continue
        s, v = traffic_at(car, t)
        threats = [(s - b.s, b.seat, b.x) for b in riders.values()
                   if abs(x - b.x) < 1.53 and 3.15 < s - b.s <= 3.15 + .78 * (b.v - v)]
        if threats:
            _, seat, lane = min(threats)
            car.update(brake=round(t, 1), swerve=-.54 if lane >= x else .54, horn=seat)


def traffic_at(car, t):
    """A velocity impulse decays linearly as the driver regains speed over 2 s."""
    s, v = car["s"] + t * car["v"], car["v"]
    wait = next((r for r in reversed(car["waits"]) if r[0] <= t), None) if "waits" in car else None
    since = -math.inf
    if wait:
        since, approach, stop, parked, leave = wait
        if t < stop:
            v = approach * (stop - t) / (stop - since)
            s = parked - .5 * v * (stop - t)
        else:
            age = max(0., t - leave)
            ramp = min(age, abs(car["v"]) / 6)
            v = math.copysign(6 * ramp, car["v"])
            s = parked + v * (age - .5 * ramp)
    if "brake" in car and car["brake"] > since:
        u = clamp(t - car["brake"], 0, 2.2)
        a, r = min(u, .6), max(0, u - .6)
        s += 4 * a * a + 4.8 * r - 1.5 * r * r
        v += 8 * a - 3 * r
    for start, delta in car.get("impulses", ()):
        if since <= start <= t:
            duration = min(2, wait[2] - start) if wait and start < wait[2] else 2
            age = min(duration, t - start)
            s += delta * age * (1 - age / (2 * duration))
            v += delta * (1 - age / duration)
    return s, v


@dataclass
class Motion:
    bike: "Bike"
    vs: float
    vx: float
    shove: int = 0


@dataclass
class Body:
    s: float
    x: float
    h: float
    vs: float
    vx: float
    up: float
    friction: float
    bounce: float

    def step(self, track, radius):
        ground = self.h <= 0 and self.up <= 0
        self.s += self.vs * STEP
        self.x += self.vx * STEP
        side = 1 if self.x > 0 else -1
        if abs(self.x) > 7.27 - radius:
            self.x = side * (7.27 - radius)
            if self.vx * side > 0:
                self.vx *= -.32 if rail(track, self.s, side) else -.07
                self.vs *= .86
        if not ground:
            self.h += (self.up - .5 * G * STEP) * STEP
            self.up -= G * STEP
            if self.h > 0:
                return False
            self.h = 0
            self.up = -self.up * self.bounce if self.up < -1.6 else 0
            # Tangential impulse at the first ground strike.
            self.vs *= .83
            self.vx *= .83
        speed = math.hypot(self.vs, self.vx)
        drag = self.friction * G * (1.36 if abs(self.x) > 6.32 else 1)
        scale = max(0, 1 - drag * STEP / max(speed, EPS))
        self.vs *= scale
        self.vx *= scale
        return not ground


def launch(m, cause, side, strength):
    """Launch a motorcycle and rider with distinct momentum, restitution and drag."""
    b = m.bike
    frontal = cause == "traffic" and strength >= 33
    energy = clamp(strength / (95 if frontal else 16), .14, 1)
    if frontal:
        # The front wheel is caught by a much heavier vehicle. The fork
        # rebounds, while the rider keeps forward momentum over the bonnet.
        speed, drift, lift = m.vs, side * (4.1 + energy), .9 + 1.55 * energy
        launch = 4.3 + 3.6 * energy
        forward, across = 2.4 + 2.5 * energy, side * (2.4 + 1.45 * energy)
    else:
        speed = min(23, b.v * (.31 + .062 * energy))
        drift = side * (1.15 + 2.4 * energy)
        lift = .28 + .96 * energy
        launch = .85 + 2.5 * energy
        forward = speed * .82
        across = side * (2.55 + 2.36 * energy)
    return dict(frontal=frontal, energy=energy, speed=speed, drift=drift, lift=lift,
                launch=launch, forward=forward, across=across)


def tumble(track, m, cause, side, strength, contact):
    """Keep the original two-point solver for races created before articulated wrecks."""
    b = m.bike
    motion = launch(m, cause, side, strength)
    energy = motion["energy"]
    speed, drift, lift = motion["speed"], motion["drift"], motion["lift"]
    forward, across, up = motion["forward"], motion["across"], motion["launch"]
    machine = Body(b.s, b.x, 0., speed, drift, lift, .86, .27)
    rider = Body(b.s - .19, b.x, .71, forward, across, up, .72, .19)
    yaw, spin = 0., side * (.52 + energy * .78)
    roll, rate = 0., 2.1 + 3.4 * energy
    frames = []
    strikes = []
    land = None
    # Record 30 Hz samples. The four substeps resolve the short second bounce.
    for step in range(721):
        if step % 4 == 0:
            frames.append([round(x, 4) for x in (
                machine.s, machine.x, machine.h, yaw, roll, rider.s, rider.x, rider.h,
            )])
            if land and not any((machine.vs, machine.vx, rider.vs, rider.vx, machine.up, rider.up, rate)):
                break
        age = (step + 1) * STEP
        if machine.step(track, .41 + abs(math.sin(yaw)) * .55):
            spin *= .71
            strikes.append(round(age, 4))
        if rider.step(track, .37) and land is None:
            land = round(age, 4)
        yaw += spin * STEP
        spin *= math.exp(-STEP * (.56 if machine.h else 3.7))
        if rate:
            rate += (G / .58) * math.sin(roll) * STEP
            roll += rate * STEP
            if roll >= 1.49:
                roll = 1.49
                rate = -rate * .23 if rate > 1.3 else 0.
    # Park on the side with room for the rider to get to the bars.
    toward = (rider.s - machine.s) * math.sin(yaw) + (rider.x - machine.x) * math.cos(yaw)
    lean = 1 if toward > 0 else -1
    if abs(machine.x + lean * 1.32) > 6.84:
        lean *= -1
    stop = (len(frames) - 1) / FPS
    approach_s = machine.s + math.sin(yaw) * lean * 1.24
    approach_x = machine.x + math.cos(yaw) * lean * 1.24
    distance = math.hypot(rider.s - approach_s, rider.x - approach_x)
    run = stop + .97 + .22 * energy
    extra = {}
    if track.get("reactions"):
        run += .59 * energy ** 2 - .22
        extra["severity"] = round(energy, 3)
    lift_at = run + max(.4, distance / 5.5 + .32)
    mount = lift_at + 1.08
    extra.update(restart(track["length"] if track.get("reactions") else None,
                         machine.s, contact, mount, motion["frontal"], energy))
    return dict(**extra, cause=cause, contact=round(contact, 5), side=lean, strength=round(strength, 3),
                fps=FPS, frames=frames, strikes=strikes, land=land, run=round(run, 4),
                lift=round(lift_at, 4), mount=round(mount, 4))


def restart(length, distance, contact, mount, frontal, energy):
    extra = {}
    end = math.ceil((contact + mount + .84) / DT) * DT
    if length is not None:
        severe = frontal or energy > .78
        remaining = length - distance
        if severe and 0 < remaining <= 12:
            extra["push"] = round(contact + mount + .46, 4)
            extra["cross"] = round(extra["push"] + remaining / 2.25, 4)
            end = math.ceil(extra["cross"] / DT) * DT
        else:
            extra["ignition"] = [round(end, 4)]
            if severe:
                extra["ignition"].append(round(end + .6, 4))
                end += .6
            end += .4
    return dict(**extra, end=round(end, 1))


def recover(b, now):
    """Use the same trajectory as the spectator. A disabled bike near the line can be pushed across."""
    c = b.crash
    rows = c["frames"]
    pos = clamp((now - c["contact"]) * c["fps"], 0, len(rows) - 1)
    i = min(int(pos), len(rows) - 2)
    a, z = rows[i], rows[i + 1]
    b.s, b.x = (a[j] + (z[j] - a[j]) * (pos - i) for j in (0, 1))
    b.v = abs(z[0] - a[0]) * c["fps"] if pos < len(rows) - 1 else 0
    b.vx = (z[1] - a[1]) * c["fps"] if pos < len(rows) - 1 else 0.
    b.fall = round((c["end"] - now) / DT)
    if "push" in c and now >= c["push"]:
        b.s += (min(now, c["cross"]) - c["push"]) * 2.25
        b.v = 2.25
        if now >= c["cross"]:
            b.finish = c["cross"]
    if b.fall == 0:
        b.hp, b.flags, b.crash = (0 if "push" in c else 100), 0, None


def touch(a, b, left):
    return sweep(b.bike.s - a.bike.s, b.bike.x - a.bike.x, b.vs - a.vs, b.vx - a.vx, left, 1.93, .86)


def sweep(ds, dx, vs, vx, left, length, width):
    """Sweep an elliptical footprint. Return the impact time and separation normal."""
    ds, dx = ds / length, dx / width
    vs, vx = vs / length, vx / width
    gap, approach, speed2 = ds * ds + dx * dx - 1, ds * vs + dx * vx, vs * vs + vx * vx
    if gap > 0:
        disc = approach * approach - speed2 * gap
        if approach >= 0 or disc < 0:
            return
        t = gap / (-approach + math.sqrt(disc))
        if t > left:
            return
    else:
        t = 0.
    ns, nx = (ds + vs * t) / length, (dx + vx * t) / width
    length = math.hypot(ns, nx)
    return (t, ns / length, nx / length) if length else (t, 0., 1.)


def wreck_contact(m, c, t, left):
    """Sweep each recorded segment. A bike on its side blocks a wider strip."""
    age = max(0., t - c["contact"])
    limit = min(left, c["lift"] - age)
    dt = 0.
    rows = c["frames"]
    while dt < limit - EPS:
        frame = (age + dt) * FPS
        i = min(int(frame + EPS), len(rows) - 1)
        a, b = rows[i], rows[min(i + 1, len(rows) - 1)]
        u = min(1., frame - i)
        span = min(limit - dt, (1 - u) / FPS) if i < len(rows) - 1 else limit - dt
        if min(a[2], b[2]) < 1.14:
            s, x = (a[j] + (b[j] - a[j]) * u for j in (0, 1))
            vs, vx = (b[0] - a[0]) * FPS, (b[1] - a[1]) * FPS
            ds, dx = s - m.bike.s - m.vs * dt, x - m.bike.x - m.vx * dt
            cross = abs(math.sin(a[3]))
            hit = sweep(ds, dx, vs - m.vs, vx - m.vx, span, 1.99 - .51 * cross,
                        .79 + .52 * cross + .17 * abs(math.sin(a[4])))
            if hit:
                delay, ns, nx = hit
                closing = (m.vs - vs) * ns + (m.vx - vx) * nx
                if closing > 1.2:
                    return dt + delay, ns, nx, closing
        dt += span


def contact(track, when, bike, before, before_x):
    """Sparse knots preserve sub-tick changes of velocity without changing sample rows."""
    row = [round(when, 5), bike.seat, round(bike.s, 4), round(bike.x, 4), round(before, 3), round(bike.v, 3),
           round(before_x, 3), round(bike.vx, 3)]
    rows = track.setdefault("contacts", [])
    # Multiple simultaneous constraints can act on the same rider.
    for previous in reversed(rows):
        if previous[0] < row[0]:
            break
        if previous[1] == bike.seat:
            previous[5], previous[7] = row[5], row[7]
            return
    rows.append(row)


def resolve(track, tick, moving, event, solver=None, wrecks=None, *, step=0, duration=DT):
    """Advance up to the next contact, apply its impulses, re-sweep the remaining time."""
    start, now = tick * DT + step * duration, round((tick + 1) * DT, 1)
    dynamic = track.get("handling")
    end = start + duration if dynamic else now
    elapsed = 0.
    touched = set()
    deformable = solver and solver.soft

    def fall(m, cause, side, strength, car=None):
        b = m.bike
        if solver:
            if dynamic:
                hold_queue(track, b.s, b.x, start + elapsed)
            crash = solver.launch(track, m, cause, side, strength, start + elapsed, car, wrecks.values())
            wrecks[b.seat] = b
        else:
            crash = tumble(track, m, cause, side, strength, start + elapsed)
        if dynamic:
            b.pitting = 0
            # The first two wreck knots encode the outgoing chassis speed.
            a, z = crash["frames"][:2]
            before, b.v = b.v, (z[0] - a[0]) * crash["fps"]
            b.vx = (z[1] - a[1]) * crash["fps"]
            contact(track, start + elapsed, b, before, m.vx)
        b.shake = 0.
        b.flags, b.hp, b.recoil = FALL | HIT, 0, 0.
        b.crash = event("fall", b.seat, **crash)
        del moving[b.seat]
        recover(b, now)

    for k in sorted(moving):
        m = moving[k]
        if m.bike.hp <= 0 or abs(m.shove) >= 2:
            fall(m, "kick", 1 if m.shove >= 0 else -1, max(4.5, abs(m.vx), abs(m.shove) * 4.5))
        elif track.get("reactions") and m.bike.shake > 1.15:
            fall(m, "wobble", 1 if m.vx >= 0 else -1, 9 + m.bike.shake)

    while moving and elapsed < duration - EPS:
        left = duration - elapsed
        choices = []
        for k, m in moving.items():
            b = m.bike
            # Use the same swept interval as vehicles and rails, including secondary
            # collisions in the remainder of the step after losing traction.
            for index, trap in enumerate(track.get("traps", ())):
                if trap["seat"] == k or b.spin_until > start + elapsed or k in trap.get("used", ()):
                    continue
                span = min(left, trap["end"] - start - elapsed)
                if span <= 0 or abs(trap["s"] - b.s) > 2 + m.vs * span:
                    continue
                hit = sweep(trap["s"]-b.s, trap["x"]-b.x, -m.vs, -m.vx, span, 1.12, trap["radius"])
                if hit:
                    choices.append((hit[0], "spin", k, index))
            for n, item in enumerate(track.get("loads", ())):
                if item.get("used") or item["end"] <= start+elapsed or item["start"] >= end:
                    continue
                fruit = item["kind"] in ("melon", "orange")
                if fruit and b.spin_until > start+elapsed:
                    continue
                hit = cargo.crossing(item, start+elapsed, end, b.s, b.x, m.vs, m.vx,
                                     .94, .38, .58 if fruit else 1.55)
                if hit:
                    choices.append((max(0., hit[0]-start-elapsed), "load", k, n, hit[1]))
            if b.s + m.vs * left >= track["length"]:
                choices.append((max(0, (track["length"] - b.s) / max(m.vs, EPS)), "finish", k))
            if abs(m.vx) > EPS:
                side = 1 if m.vx > 0 else -1
                time = max(0, (side * EDGE - b.x) / m.vx)
                if time <= left and (dynamic or (k, side) not in touched):
                    choices.append((time, "edge", k, side))
            if solver:
                for other, down in wrecks.items():
                    if (k, other) in touched or (other, k) in touched or not down.crash:
                        continue
                    hit = wreck_contact(m, down.crash, start + elapsed, left)
                    if hit:
                        choices.append((hit[0], "pileup", k, other, *hit[1:]))
            for i, car in enumerate(track.get("traffic", ())):
                position, velocity = traffic_at(car, start + elapsed)
                if car["v"] > 0 or car.get("cargo"):
                    if (k, "car", i) in touched or abs(position-b.s) > 28:
                        continue
                    # Sweep the expanded footprint. Include lateral entries
                    # beside long vehicles, not just bumper contact.
                    lane = lane_at(car, start+elapsed)
                    end_lane = lane_at(car, end)
                    end_s = traffic_at(car, end)[0]
                    lo, hi = 0., 1.
                    for offset, change, radius in (
                            (position-b.s, end_s-position-left*m.vs, car["half"]+.81),
                            (lane-b.x, end_lane-lane-left*m.vx, max(clearance(car, start+elapsed), clearance(car, end)))):
                        if abs(change) < EPS:
                            if abs(offset) > radius:
                                lo = 2
                            continue
                        a, z = sorted(((-radius-offset)/change, (radius-offset)/change))
                        lo, hi = max(lo, a), min(hi, z)
                    if lo <= hi and (not dynamic or hi > EPS):
                        choices.append((lo * left, "traffic", k, i))
                    continue
                if (dynamic and (k, "car", i) not in touched
                        and -3.15 <= position - b.s <= 3.15 + left * (m.vs - car["v"])):
                    # A rider can miss the front bumper and still turn into the flank
                    # of an approaching or stopped car before its tail clears.
                    lane = lane_at(car, start + elapsed)
                    offset = b.x - lane
                    side = 1 if offset >= 0 else -1
                    width = clearance(car, start + elapsed)
                    approach = side * ((lane_at(car, end) - lane) / left - m.vx)
                    approach += (clearance(car, end) - width) / left
                    if approach > EPS and (abs(offset) >= width - EPS or car.get("kicks")):
                        delay = max(0., abs(offset) - width) / approach
                        if delay <= left:
                            centre = traffic_at(car, start + elapsed + delay)[0]
                            if abs(centre - b.s - delay * m.vs) < 3.15:
                                choices.append((delay, "traffic", k, i, "flank"))
                gap = position - b.s - 3.15
                crushed = deformable and i in solver.noses
                if crushed and -.65 <= gap <= left * (m.vs - car["v"]) + .08:
                    gap -= solver.front_delta(i, start + elapsed, b.x - lane_at(car, start + elapsed))
                if gap < -EPS or gap > left * (m.vs - car["v"]):
                    continue
                if "waits" in car:
                    # The car can be stationary, braking or pulling away
                    # during this very tick. Never divide by a zero speed.
                    lo, hi = 0., left

                    def distance_after(delay):
                        at = start + elapsed + delay
                        pos, _ = traffic_at(car, at)
                        offset = b.x + delay * m.vx - lane_at(car, at)
                        depth = solver.front_delta(i, at, offset) if crushed else 0.
                        return pos - b.s - delay * m.vs - 3.15 - depth

                    if distance_after(hi) >= min(gap, 0):
                        continue
                    for _ in range(18):
                        mid = (lo + hi) * .5
                        if distance_after(mid) > 0:
                            lo = mid
                        else:
                            hi = mid
                    time = hi
                elif "impulses" in car or "brake" in car:
                    time = max(0, gap) / (m.vs - velocity)
                    # Re-solve against the recovering car if another rider follows.
                    for _ in range(3):
                        pos, v = traffic_at(car, start + elapsed + time)
                        separation = pos - b.s - time * m.vs - 3.15
                        if crushed:
                            at = start + elapsed + time
                            separation -= solver.front_delta(i, at, b.x + time * m.vx - lane_at(car, at))
                        time = max(0, time + separation / (m.vs - v))
                else:
                    time = max(0, gap) / (m.vs - velocity)
                lane = lane_at(car, start + elapsed + time)
                if (time <= left and abs(b.x + time * m.vx - lane) <= clearance(car, start + elapsed + time)
                        and (k, "car", i) not in touched):
                    choices.append((time, "traffic", k, i))
        for a, b in combinations(sorted(moving), 2):
            if dynamic or (a, b) not in touched:
                first, second = moving[a], moving[b]
                hit = touch(first, second, left)
                if hit:
                    if dynamic and (first.vs - second.vs) * hit[1] + (first.vx - second.vx) * hit[2] < 1e-4:
                        continue
                    choices.append((hit[0], "bump", a, b, *hit[1:]))
        time, kind, k, *args = min(choices) if choices else (left, "", "")
        for m in moving.values():
            m.bike.s += m.vs * time
            m.bike.x += m.vx * time
        elapsed += time
        if not kind:
            break
        m = moving[k]
        b = m.bike
        before, before_x = b.v, m.vx
        when = round(start + elapsed, 5)
        point = dict(contact=when, s=round(b.s, 4), x=round(b.x, 4))
        if kind == "finish":
            b.finish, b.s = round(when, 4), track["length"]
            if dynamic:
                b.vx = m.vx
                contact(track, when, b, before, before_x)
            event("finish", k, time=b.finish)
            del moving[k]
        elif kind == "load":
            index, side = args
            item = track["loads"][index]
            if item["kind"] == "coil":
                cargo.retire(b, when, index, "both", b.s, b.x, event)
                contact(track, when, b, before, before_x)
                del moving[k]
                continue
            item.update(used=k, end=when)
            heavy = item["kind"] == "drum"
            b.flags |= HIT | SKID
            b.v = m.vs = max(0., b.v * (.52 if heavy else .83))
            m.vx += side * (6.6 if heavy else 3.4)
            b.pending = None
            b.spin_until = when + (.48 if heavy else .28)
            event("scatter", k, **point, cargo=item["kind"], item=index, side=side)
        elif kind == "spin":
            trap = track["traps"][args[0]]
            trap.setdefault("used", []).append(k)
            oil = trap["move"] == "oil"
            if not oil:
                trap["end"] = when
            side = 1 if b.x > trap["x"] else -1
            b.spin_until = round(when + (1.25 if oil else .9), 5)
            b.pending = None
            b.flags |= SKID | HIT
            b.v = m.vs = min(b.v * .18, 6.)
            m.vx = side * (3.2 if oil else 2.4)
            event("spin", k, **point, move=trap["move"], other=trap["seat"], side=side, end=b.spin_until)
        elif kind == "edge":
            side = args[0]
            touched.add((k, side))
            hard = rail(track, b.s, side)
            cause = "rail" if hard else "shoulder"
            normal = abs(m.vx)
            force = normal * (1 + .005 * b.v)
            if not dynamic or force > .5:
                event(cause, k, **point, side=-side, strength=round(force, 3))
                b.hp -= round((3 + force * 2.3) if hard else force * .85)
            b.flags |= HIT if hard else SKID
            if b.hp <= 0 or force >= (7.1 if hard else 12.5):
                fall(m, cause, -side, force)
                continue
            m.vx *= -.44 if hard else -.12
            b.recoil = m.vx * .6
            b.v = m.vs = max(0, b.v - normal * (.82 if hard else .46))
        elif kind == "pileup":
            other, ns, nx, closing = args
            touched.add((k, other))
            side = -1 if nx > 0 else 1
            down = wrecks[other]
            if solver.soft:
                point["normal"] = [ns, nx]
            event(kind, k, **point, other=other, side=side, strength=round(closing, 3))
            # Loaded bike versus a loose 205 kg chassis, restitution .16.
            impulse = min(3800., 1.16 * closing / (1 / 285 + 1 / 205))
            if dynamic:
                hold_queue(track, b.s, b.x, when)
            solver.hit(down, when, impulse, ns, nx, track.get("traffic", ()))
            recover(down, now)
            b.v = m.vs = clamp(m.vs - impulse * ns / 285, 0, 78)
            m.vx -= impulse * nx / 285
            b.recoil = m.vx * .42
            b.flags |= HIT
            b.hp -= round(closing * 1.32)
            if closing >= 12 or b.hp <= 0:
                fall(m, kind, side, closing)
        elif kind == "traffic":
            index = args[0]
            touched.add((k, "car", index))
            car = track["traffic"][index]
            offset = b.x - lane_at(car, when)
            side = 1 if offset >= 0 else -1
            _, velocity = traffic_at(car, when)
            if dynamic and (car["v"] > 0 or car.get("cargo") or len(args) > 1):
                # A bumper hit exchanges longitudinal momentum; a sideswipe
                # deflects with the moving flank. Do not jump to its edge.
                position = traffic_at(car, when)[0]
                lane_speed = (lane_at(car, when + .001) - lane_at(car, when)) * 1000
                bumper = (car["v"] > 0 or car.get("cargo")) and abs(position - b.s) >= car["half"] + .80
                force = abs(m.vs - velocity) if bumper else abs(m.vx - lane_speed)
                if bumper:
                    b.v = m.vs = max(0., velocity - .16 * (m.vs - velocity))
                if force > .5:
                    event(kind, k, **point, side=side, strength=round(force, 3), car=index)
                    b.hp -= round(2 + force * .8)
                    b.flags |= HIT
                m.vx = lane_speed + side * min(5., 1.2 + .12 * force)
                if bumper and position > b.s and cargo.impact(track, index, k, when, force, offset, event):
                    if solver and track.get("impact"):
                        solver.refresh(wrecks.values(), track["traffic"], when, now)
                if track.get("impact") and car["v"] < 0 and not car.get("cargo") and force > .5:
                    recoil(car, when, offset, 0., (before_x - m.vx) * 285 / (1600 + 200 * car.get("model", 0)),
                           clamp(position - b.s, -2.3, 2.3))
                    if solver:
                        solver.refresh(wrecks.values(), track["traffic"], when, now)
                b.vx = m.vx
                contact(track, when, b, before, before_x)
                if force >= 31 or b.hp <= 0:
                    if deformable and car["v"] <= 0 and not car.get("cargo"):
                        solver.car_contact(index, car.get("model", 0), when, offset, force)
                    fall(m, kind, side, force, car)
                continue
            if car["v"] > 0:
                force = max(3., abs(m.vs-velocity) * clamp((1.65-abs(offset))/.8, .25, 1), abs(m.vx))
                event(kind, k, **point, side=side, strength=round(force, 3), car=index)
                b.hp -= round(4 + force * .8)
                b.flags |= HIT
                b.v = m.vs = max(0, velocity*.78)
                m.vx = b.recoil = side * min(5., 1.8 + .12*force)
                if force >= 31 or b.hp <= 0:
                    fall(m, kind, side, force, car)
                else:
                    b.x = clamp(lane_at(car, when) + 1.42 * side, -EDGE, EDGE)
                continue
            closing = m.vs - velocity
            force = closing * clamp((1.42 - abs(offset)) / .74, .14, 1)
            # 285 kg loaded motorcycle, 1.6–2 t car. Bound repeated impulses
            # from the same pile-up so a car cannot reverse into the next one.
            model = car.get("model", 0)
            bounce = solver.car_contact(index, model, when, offset, force) if solver and solver.soft else .13
            delta = min(-velocity * .68, (1 + bounce) * 285 / (1885 + 200 * model) * force)
            car.setdefault("impulses", []).append([when, round(delta, 5)])
            if track.get("impact") and car["v"] < 0:
                # Tyre deflection and the glancing component oppose the bike's kick out.
                lateral = .14 * m.vx - .13 * delta * clamp(offset, -1, 1)
                recoil(car, when, offset, delta, clamp(lateral, -2.8, 2.8), 2.25)
                if solver:
                    solver.refresh(wrecks.values(), track["traffic"], when, now)
            event(kind, k, **point, side=side, strength=round(force, 3), car=index)
            b.flags |= HIT
            b.hp -= round(9 + force * .86)
            if b.hp <= 0 or force >= 33:
                direct = clamp((1.13 - abs(offset)) / .92, 0, 1)
                m.vs = min(-2.5, velocity + delta - 1.8) * direct - 3 * (1 - direct)
                fall(m, kind, side, force, car)
                continue
            b.v = m.vs = max(0, b.v - force * .52)
            b.recoil = side * min(3.4, force * .13)
            m.vx = 2 * b.recoil
        else:
            other, ns, nx = args
            n = moving[other]
            touched.add((k, other))
            closing = (m.vs - n.vs) * ns + (m.vx - n.vx) * nx
            if closing <= 0:
                continue
            # Coefficient of restitution .24 along the contact normal.
            impulse = .62 * closing
            side = 1 if nx >= 0 else -1
            if closing > 5:
                if solver and solver.soft:
                    point["normal"] = [ns, nx]
                event(kind, k, **point, other=other, side=side, strength=round(closing, 3))
            for obj, direction in ((m, -1), (n, 1)):
                bike = obj.bike
                old_v, old_vx = bike.v, obj.vx
                if m.bike.mass != n.bike.mass:
                    impulse = 1.24 * closing / (1 + bike.mass / (n.bike if obj is m else m.bike).mass)
                obj.vs = max(0, obj.vs + direction * impulse * ns)
                bike.v = clamp(bike.v + direction * impulse * ns, 0, math.inf if dynamic else 78)
                obj.vx += direction * impulse * nx
                if dynamic:
                    bike.vx = obj.vx
                    contact(track, when, bike, old_v, old_vx)
                if closing > 5:
                    if track.get("reactions"):
                        bike.shake += .065 * (closing - 4)
                    bike.flags |= HIT
                    bike.hp -= round((closing - 4) * .86)
                    bike.recoil = direction * impulse * nx * .26
                    # Only a bike launched by a weapon can sweep a neighbour
                    # off the road at a lower, predominantly sideways speed.
                    swept = (track.get("arsenal") == 2 and abs(nx) > .8 and closing >= 7.5
                             and when < max(b.launched_until, n.bike.launched_until))
                    if bike.hp <= 0 or swept or closing >= 14.5 + 6 * abs(ns):
                        fall(obj, kind, direction * side, closing)
            continue
        if dynamic and k in moving:
            b.vx = m.vx
            contact(track, when, b, before, before_x)
