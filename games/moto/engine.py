"""Fixed-step races. Every policy sees the same pre-tick grid, never pending orders."""

import math
import random
from dataclasses import dataclass

from aiarena.matches.strategy_sandbox import ScriptError

DT = .2
TIMEOUT = 75
POINTS = (25, 18, 15, 12, 10, 8, 6, 4)
SEATS = "ABCDEFGH"
LENGTHS = (1850, 2110, 2360)
DRAFT, BOOST, BLOCK, SKID, FALL, HIT = 1, 2, 4, 8, 16, 32


def course(seed, stage):
    """A bend is a smooth half-sine curvature pulse, with positive curvature to the right."""
    rng = random.Random(seed * 101 + stage)
    kind = (stage - 1) % len(LENGTHS)
    length = LENGTHS[kind]
    bends = []
    start, sign = 75, rng.choice([-1, 1])
    while start < length - 220:
        span = rng.randrange(125, 192)
        # Signed total deflection in radians. Every view and the renderer share this geometry.
        angle = sign * round(rng.uniform(.52, 1.09) + .07 * kind, 3)
        safe = round(65 - 21 * abs(angle) + .04 * (span - 155))
        bends.append(dict(start=start, end=start + span, angle=angle, safe=safe))
        start += span + rng.randrange(45, 145 - 20 * kind)
        sign = -sign
    # Store the centre at t=0 and signed velocity. Each lane has one cruising
    # speed so cars never pass through each other, even in a 75-second replay.
    traffic = []
    s = rng.randrange(96, 126)
    while s < length + 26 * TIMEOUT + 320:
        inner = rng.random() < .39
        traffic.append(dict(s=s, x=-1.64 if inner else -4.84, v=-26 if inner else -20,
                            model=rng.randrange(3), paint=rng.randrange(8)))
        s += rng.randrange(99, 216)
    return dict(kind=kind, length=length, bends=bends, traffic=traffic, sun=rng.randrange(10000))


def initial(seed, seats, stages):
    riders = {k: dict(points=0, wins=0, time=0, hits=0, alive=True) for k in seats}
    return dict(turn=0, seed=seed, seats=seats, max_turns=stages, riders=riders,
                course=course(seed, 1), standings=list(seats), scores=[])


@dataclass
class Bike:
    seat: str
    x: float
    s: float = 0.
    v: float = 32.
    hp: int = 100
    nitro: float = 65.
    cooldown: int = 0
    fall: int = 0
    hits: int = 0
    finish: float | None = None
    fault: str = ""
    flags: int = 0
    kick: int = 0

    def sample(self):
        return [round(self.s, 3), round(self.x, 3), round(self.v, 2),
                self.hp, round(self.nitro), self.flags, self.kick]

    def view(self):
        return dict(seat=self.seat, s=round(self.s, 3), x=round(self.x, 3), v=round(self.v, 2),
                    hp=self.hp, nitro=round(self.nitro, 1), cooldown=round(self.cooldown * DT, 1),
                    down=round(self.fall * DT, 1))


def grid(seats, stage):
    # Rotate the lanes, then mirror the second trip through the stages.
    order = list(seats)
    shift = (stage - 1) % len(order)
    order = order[shift:] + order[:shift]
    if stage > 3:
        order.reverse()
    grid = {}
    for k in seats:
        row, col = divmod(order.index(k), 4)
        width = min(4, len(seats) - 4 * row)
        grid[k] = Bike(k, 3.2 + 1.58 * (col - (width - 1) / 2), s=-4.5 * row)
    return grid


def pack(bikes):
    return [b.sample() for b in bikes.values()]


def observation(track, stage, tick, views, seat):
    me = views[seat]
    traffic = []
    for car in track.get("traffic", ()):
        s = car["s"] + tick * DT * car["v"]
        if me["s"] <= s <= me["s"] + 320:
            traffic.append(dict(s=round(s, 3), x=car["x"], v=car["v"]))
    return dict(me=me, others=[v for k, v in views.items() if k != seat], stage=stage,
                t=round(tick * DT, 1), length=track["length"],
                bends=[p for p in track["bends"] if me["s"] <= p["end"] and p["start"] <= me["s"] + 320],
                traffic=sorted(traffic, key=lambda car: car["s"]), barriers=[])  # older scripts read barriers


def clamp(value, low, high):
    return min(high, max(low, value))


def advance(track, tick, riders, actions, events):
    """Resolve reach, blocks, pushes and slipstreams first. Then integrate all the bikes."""
    now = round((tick + 1) * DT, 1)

    def event(kind, seat, **extra):
        events.append(dict(t=now, kind=kind, seat=seat, **extra))

    impacts = {k: [] for k in riders}
    for k, b in riders.items():
        b.kick = b.flags = 0
        if b.fall:
            b.flags = FALL
            continue
        a = actions[k]
        nearby = [o for o in riders.values() if o is not b and not o.fall]
        if any(2 < o.s - b.s < 18 and abs(o.x - b.x) < 1.3 for o in nearby):
            b.flags |= DRAFT
        if a["guard"]:
            b.flags |= BLOCK
        elif not b.cooldown and a["kick"]:
            b.kick = a["kick"]
            b.cooldown = 6
            close = [o for o in nearby if abs(o.s - b.s) <= 2.8 and 0 < (o.x - b.x) * b.kick <= 2.25]
            if close:
                victim = min(close, key=lambda o: (abs(o.s - b.s) + abs(o.x - b.x), o.seat))
                impacts[victim.seat].append(b)
        elif a["boost"] and b.nitro >= 4:
            b.flags |= BOOST

    for k, b in riders.items():
        old, old_x = b.s, b.x
        if b.fall:
            b.fall -= 1
            if not b.fall:
                b.hp = 100
            b.v = max(10, b.v - 2.2)
            b.s = min(track["length"], b.s + b.v * DT)
            if b.s >= track["length"]:
                b.finish = round(tick * DT + (b.s - old) / b.v, 4)
                event("finish", k, time=b.finish)
            continue
        a = actions[k]
        b.cooldown = max(0, b.cooldown - 1)
        movement = clamp(a["x"] - b.x, -1.1, 1.1)
        b.x += movement
        boost, draft = bool(b.flags & BOOST), bool(b.flags & DRAFT)
        b.nitro = min(100, b.nitro + (-4 if boost else 1.4 if draft else .38))
        accel = a["gas"] * (12 if a["gas"] >= 0 else 23) - 10 * (b.v / 60) ** 2
        accel += 11 * boost + 4 * draft - 5 * bool(b.flags & BLOCK) - 2.2 * abs(movement)
        b.v = clamp(b.v + accel * DT, 10, 78)
        for o in impacts[k]:
            if b.flags & BLOCK:
                event("block", k, other=o.seat)
                continue
            o.hits += 1
            b.hp -= 34
            b.v -= 6.5
            b.x += 1.25 * o.kick
            b.flags |= HIT
            event("kick", o.seat, other=k)
        inside = 0
        for bend in track["bends"]:
            if bend["start"] <= b.s < bend["end"]:
                u = (b.s - bend["start"]) / (bend["end"] - bend["start"])
                turn = math.copysign(math.sin(math.pi * u), bend["angle"])
                inside = b.x * turn
                excess = b.v - (bend["safe"] + 18 * (1 - abs(turn)) - .25 * inside)
                if excess > 0:
                    b.flags |= SKID
                    b.x -= turn * excess * .085
                    b.v -= excess * .24
                break
        if abs(b.x) > 6.25:
            b.flags |= HIT
            b.x = math.copysign(5.95, b.x)
            b.hp -= 20
            b.v *= .76
            event("rail", k)
        b.v = max(10, b.v)
        b.s += b.v * DT * (1 + .009 * inside)
        # The two vehicles may close by 20 m in one tick. Intersect the
        # moving front bumper once, interpolating the rider's lane at contact.
        for car in track.get("traffic", ()):
            gap = car["s"] + tick * DT * car["v"] - old - 3.15
            closing = b.s - old - DT * car["v"]
            if not 0 < gap <= closing:
                continue
            u = gap / closing
            x = old_x + (b.x - old_x) * u
            contact = old + (b.s - old) * u
            if abs(x - car["x"]) > 1.31 or contact > track["length"]:
                continue
            side = 1 if x >= car["x"] else -1
            b.flags |= HIT
            b.hp -= 48
            b.v = max(10, b.v * .46)
            b.s = contact + b.v * DT * (1 - u)
            b.x = clamp(car["x"] + side * 1.54, -6, 6)
            event("traffic", k, contact=round((tick + u) * DT, 4),
                  s=round(contact, 3), x=round(x, 3), side=side)
            break
        if b.hp <= 0:
            b.hp, b.fall = 0, 8
            b.flags |= FALL
            b.v = min(22, b.v)
            event("fall", k)
        if b.s >= track["length"]:
            b.finish = round(now - DT * (b.s - track["length"]) / (b.s - old), 4)
            b.s = track["length"]
            event("finish", k, time=b.finish)

    # Keep riders from occupying the same lateral line while side by side.
    ordered = sorted(riders.values(), key=lambda b: (b.x, b.seat))
    for i, left in enumerate(ordered):
        for right in ordered[i + 1:]:
            if abs(right.s - left.s) < 1.85 and right.x - left.x < .86:
                center = clamp((left.x + right.x) / 2, -5.8, 5.8)
                left.x, right.x = center - .43, center + .43


def run(state, decide):
    """One frame per stage. Replay never re-executes JS or contacts a provider."""
    stage = state["turn"] + 1
    track = course(state["seed"], stage)
    bikes = grid(state["seats"], stage)
    samples, events = [pack(bikes)], []
    for tick in range(round(TIMEOUT / DT)):
        active = {k: b for k, b in bikes.items() if b.finish is None and not b.fault}
        if not active:
            break
        views = {k: b.view() for k, b in active.items()}
        actions = {}
        for k, b in list(active.items()):
            if b.fall:
                continue
            try:
                actions[k] = decide(k, observation(track, stage, tick, views, k))
            except ScriptError as exc:
                b.fault = str(exc)
                b.v = 0
                del active[k]
                events.append(dict(t=round(tick * DT, 1), kind="fault", seat=k, reason=b.fault))
        advance(track, tick, active, actions, events)
        samples.append(pack(bikes))

    def rank(b):
        return (b.finish is None, b.finish or TIMEOUT, bool(b.fault), -b.s)

    results = []
    total = {k: dict(row) for k, row in state["riders"].items()}
    place = 1
    previous = None
    for i, b in enumerate(sorted(bikes.values(), key=rank)):
        if rank(b) != previous:
            place = i + 1
        previous = rank(b)
        points = POINTS[place - 1] if b.finish else 0
        row = total[b.seat]
        row["points"] += points
        row["wins"] += int(place == 1 and bool(b.finish))
        row["time"] = round(row["time"] + (b.finish or TIMEOUT), 4)
        row["hits"] += b.hits
        results.append(dict(seat=b.seat, place=place, points=points, time=b.finish, hits=b.hits, fault=b.fault))

    def score(k):
        r = total[k]
        return -r["points"], -r["wins"], r["time"]

    standings = sorted(total, key=score)
    winner = standings[0] if score(standings[0]) != score(standings[1]) else ""
    done = stage == state["max_turns"]
    result = ("总积分冠军" if stage > 1 else "率先冲线") if winner else "并列"
    return dict(state, turn=stage, course=track, samples=samples, dt=DT, riders=total,
                standings=standings, scores=state["scores"] + [results],
                winner=winner if done else "", result=result if done else ""), events
