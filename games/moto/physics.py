"""Road-coordinate collision solver. Distances in metres, velocities in m/s.

Decisions stay at 5 Hz. Solve moving contacts in time order between decisions,
then integrate the rider and chassis of a wreck at 120 Hz. Only the replay samples
and recovery schedule leave the engine, never browser-dependent physics state.
"""

import math
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from games.moto.engine import Bike

DT, SKID, FALL, HIT = .2, 8, 16, 32
G, STEP, FPS = 9.81, 1 / 120, 30
EDGE = 6.86  # Bike centre. The inside face of the W-beam is at 7.285 m.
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
    for i, car in enumerate(track.get("traffic", ())):
        cars.append(car)
        if i % 4 == 2:
            cars.append(dict(car, s=car["s"] + 32, paint=(car["paint"] + 3) % 8))
    track["traffic"] = cars


def lane_at(car, t):
    if not car.get("swerve"):
        return car["x"]
    u = clamp((t - car["brake"]) / 1.6, 0, 1)
    return car["x"] + car["swerve"] * math.sin(math.pi * u) ** 2


def avoid(track, riders, t):
    """One emergency manoeuvre per driver. React only to the public pre-tick snapshot."""
    leaders = {}
    for car in track["traffic"]:
        x = car["x"]
        lead = leaders.get(x)
        leaders[x] = car
        if "brake" in car:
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
    if "brake" in car:
        u = clamp(t - car["brake"], 0, 2.2)
        a, r = min(u, .6), max(0, u - .6)
        s += 4 * a * a + 4.8 * r - 1.5 * r * r
        v += 8 * a - 3 * r
    for start, delta in car.get("impulses", ()):
        if start <= t:
            age = min(2, t - start)
            s += delta * age * (1 - age * .25)
            v += delta * (1 - age * .5)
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


def resolve(track, tick, moving, event, solver=None, wrecks=None):
    """Advance up to the next contact, apply its impulses, re-sweep the remaining time."""
    start, now = tick * DT, round((tick + 1) * DT, 1)
    elapsed = 0.
    touched = set()
    deformable = solver and solver.soft

    def fall(m, cause, side, strength, car=None):
        b = m.bike
        if solver:
            crash = solver.launch(track, m, cause, side, strength, start + elapsed, car, wrecks.values())
            wrecks[b.seat] = b
        else:
            crash = tumble(track, m, cause, side, strength, start + elapsed)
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

    while moving and elapsed < DT - EPS:
        left = DT - elapsed
        choices = []
        for k, m in moving.items():
            b = m.bike
            if b.s + m.vs * left >= track["length"]:
                choices.append((max(0, (track["length"] - b.s) / max(m.vs, EPS)), "finish", k))
            if abs(m.vx) > EPS:
                side = 1 if m.vx > 0 else -1
                time = max(0, (side * EDGE - b.x) / m.vx)
                if time <= left and (k, side) not in touched:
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
                gap = position - b.s - 3.15
                crushed = deformable and i in solver.noses
                if crushed and -.65 <= gap <= left * (m.vs - car["v"]) + .08:
                    gap -= solver.front_delta(i, start + elapsed, b.x - lane_at(car, start + elapsed))
                if gap < -EPS or gap > left * (m.vs - car["v"]):
                    continue
                time = max(0, gap) / (m.vs - velocity)
                if "impulses" in car or "brake" in car:
                    # Re-solve against the recovering car if another rider follows.
                    for _ in range(3):
                        pos, v = traffic_at(car, start + elapsed + time)
                        separation = pos - b.s - time * m.vs - 3.15
                        if crushed:
                            at = start + elapsed + time
                            separation -= solver.front_delta(i, at, b.x + time * m.vx - lane_at(car, at))
                        time = max(0, time + separation / (m.vs - v))
                lane = lane_at(car, start + elapsed + time)
                if time <= left and abs(b.x + time * m.vx - lane) <= 1.31 and (k, "car", i) not in touched:
                    choices.append((time, "traffic", k, i))
        for a, b in combinations(sorted(moving), 2):
            if (a, b) not in touched:
                hit = touch(moving[a], moving[b], left)
                if hit:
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
        when = round(start + elapsed, 5)
        point = dict(contact=when, s=round(b.s, 4), x=round(b.x, 4))
        if kind == "finish":
            b.finish, b.s = round(when, 4), track["length"]
            event("finish", k, time=b.finish)
            del moving[k]
        elif kind == "edge":
            side = args[0]
            touched.add((k, side))
            hard = rail(track, b.s, side)
            cause = "rail" if hard else "shoulder"
            normal = abs(m.vx)
            force = normal * (1 + .005 * b.v)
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
            solver.hit(down, when, impulse, ns, nx)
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
            closing = m.vs - velocity
            force = closing * clamp((1.42 - abs(offset)) / .74, .14, 1)
            # 285 kg loaded motorcycle, 1.6–2 t car. Bound repeated impulses
            # from the same pile-up so a car cannot reverse into the next one.
            model = car.get("model", 0)
            bounce = solver.car_contact(index, model, when, offset, force) if solver and solver.soft else .13
            delta = min(-velocity * .68, (1 + bounce) * 285 / (1885 + 200 * model) * force)
            car.setdefault("impulses", []).append([when, round(delta, 5)])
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
            # Equal mass, coefficient of restitution .24 along the contact normal.
            impulse = .62 * closing
            side = 1 if nx >= 0 else -1
            if closing > 5:
                if solver and solver.soft:
                    point["normal"] = [ns, nx]
                event(kind, k, **point, other=other, side=side, strength=round(closing, 3))
            for obj, direction in ((m, -1), (n, 1)):
                bike = obj.bike
                obj.vs = max(0, obj.vs + direction * impulse * ns)
                bike.v = clamp(bike.v + direction * impulse * ns, 0, 78)
                obj.vx += direction * impulse * nx
                if closing > 5:
                    if track.get("reactions"):
                        bike.shake += .065 * (closing - 4)
                    bike.flags |= HIT
                    bike.hp -= round((closing - 4) * .86)
                    bike.recoil = direction * impulse * nx * .26
                    if bike.hp <= 0 or closing >= 14.5 + 6 * abs(ns):
                        fall(obj, kind, direction * side, closing)
