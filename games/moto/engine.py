"""Fixed-step races. Every policy sees the same pre-tick grid, never pending orders."""

import math
import random
from dataclasses import dataclass, field

from aiarena.matches.strategy_sandbox import ScriptError
from games.moto import cargo, handling as dynamics, physics, rig, series, wild

DT = physics.DT
TIMEOUT = 120
SPRINT_TIMEOUT = 75
POINTS = (25, 18, 15, 12, 10, 8, 6, 4)
SEATS = "ABCDEFGH"
LENGTHS = (3200, 3600, 4000)
SPRINT_LENGTHS = (1850, 2110, 2360)
DRAFT, BOOST, BLOCK, SKID, FALL, HIT = 1, 2, 4, physics.SKID, physics.FALL, physics.HIT


def course(seed, stage, *, extended=True, rules=None):
    """A bend is a smooth half-sine curvature pulse, with positive curvature to the right."""
    rng = random.Random(seed * 101 + stage)
    kind = (stage - 1) % len(LENGTHS)
    length = SPRINT_LENGTHS[kind]
    bends = []
    start, sign = 75, rng.choice([-1, 1])

    def sections(limit):
        nonlocal start, sign
        while start < limit - 220:
            span = rng.randrange(125, 192)
            angle = sign * round(rng.uniform(.52, 1.09) + .07 * kind, 3)
            safe = round(65 - 21 * abs(angle) + .04 * (span - 155))
            bends.append(dict(start=start, end=start + span, angle=angle, safe=safe))
            start += span + rng.randrange(45, 145 - 20 * kind)
            sign = -sign

    # Preserve the original turns, traffic and sunlight for a given seed.
    sections(length)
    traffic = []
    s = rng.randrange(96, 126)

    def populate(limit):
        nonlocal s
        while s < limit + 320:
            inner = rng.random() < .39
            traffic.append(dict(s=s, x=-1.64 if inner else -4.84, v=-26 if inner else -20,
                                model=rng.randrange(3), paint=rng.randrange(8)))
            s += rng.randrange(99, 216)

    populate(length + 26 * SPRINT_TIMEOUT)
    sun = rng.randrange(10000)
    marathon = rules and rules["mode"] == "endurance"
    limit = 360 if marathon else TIMEOUT
    if extended:
        length = LENGTHS[kind]
        if marathon:
            length = (10000, 11200, 12400)[kind]
        sections(length)
        populate(length + 26 * limit)
    track = dict(kind=kind, length=length, bends=bends, traffic=traffic, sun=sun)
    if extended:
        track["timeLimit"] = limit
    if rules:
        series.decorate(track, rules, stage, seed)
    return track


def initial(seed, seats, stages, *, duels=True, collisions=True, ragdoll=True, reactions=True, soft=True,
            extended=True, rules=None, handling=True, impact=True):
    riders = {k: dict(points=0, wins=0, time=0, hits=0, alive=True) for k in seats}
    state = dict(turn=0, seed=seed, seats=seats, max_turns=stages, riders=riders,
                 course=course(seed, 1, extended=extended, rules=rules), standings=list(seats), scores=[])
    if rules:
        state.update(series=rules, teamStandings=series.standings(rules, riders))
    if extended:
        state["extended"] = True
    if duels:
        if collisions:
            state["collisions"] = True
            if handling:
                state["handling"] = state["course"]["handling"] = 1
                if impact:
                    state["impact"] = state["course"]["impact"] = 1
            if ragdoll:
                state["ragdoll"] = True
                if soft:
                    state["soft"] = True
            physics.add_rails(state["course"])
            if reactions:
                state["reactions"] = True
                physics.prepare_traffic(state["course"])
        state["rivals"] = {
            k: {o: dict(hits=0, taken=0, blocks=0, blocked=0) for o in seats if o != k}
            for k in seats
        }
    return state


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
    guard_until: int = 0
    slip_until: int = -1
    crash: dict | None = None
    recoil: float = 0.
    shake: float = 0.
    brace_until: int = 0
    spec: str = "sport"
    team: str | None = None
    mass: int = 285
    stamina: float = 100
    counter: float = 0
    move: str = "kick"
    wear: float = 0
    heat: float = 0
    service: float = 0
    serviced: int = 0
    out: float = 0
    bonus: int = 0
    vx: float = 0.
    pitting: int = 0
    reverse_until: float = 0
    spin_until: float = 0
    launched_until: float = 0
    pending: tuple | None = None
    lost: dict = field(default_factory=dict)
    tow: dict | None = None

    def sample(self, handling=False):
        row = [round(self.s, 3), round(self.x, 3), round(self.v, 2),
                self.hp, round(self.nitro), self.flags, self.kick]
        if self.team is not None:
            row.extend([round(self.stamina), round(100*self.wear), round(self.heat)])
        if handling:
            row.append(round(self.vx, 3))
        return row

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


def pack(bikes, handling=False):
    return [b.sample(handling) for b in bikes.values()]


def observation(track, stage, tick, views, seat, *, rivals=None, points=None, recent=(), wrecks=None):
    me = views[seat]
    traffic = []
    for car in track.get("traffic", ()):
        s, v = physics.traffic_at(car, tick * DT)
        if me["s"] <= s <= me["s"] + 320:
            traffic.append(dict(s=round(s, 3), x=round(physics.lane_at(car, tick * DT), 4), v=round(v, 3)))
            if track.get("impact"):
                now = tick * DT
                lane = physics.lane_at(car, now)
                traffic[-1].update(vx=round((physics.lane_at(car, now + .001) - lane) * 1000, 3),
                                   nextX=round(physics.lane_at(car, now + 1), 3),
                                   clearance=round(physics.clearance(car, now), 4))
            if "cargo" in car:
                traffic[-1].update(cargo=car["cargo"], passing="passing" in car, overturned="tip" in car)
            if "vehicle" in car:
                traffic[-1].update(vehicle=car["vehicle"], half=car["half"],
                                   nextX=round(physics.lane_at(car, tick * DT + 1), 3))
    view = dict(me=me, others=[v for k, v in views.items() if k != seat], stage=stage,
                t=round(tick * DT, 1), length=track["length"],
                bends=[p for p in track["bends"] if me["s"] <= p["end"] and p["start"] <= me["s"] + 320],
                traffic=sorted(traffic, key=lambda car: car["s"]), barriers=[])
    if "timeLimit" in track:
        view["timeLimit"] = track["timeLimit"]
    if track.get("handling"):
        view["handling"] = 1
    if track.get("impact"):
        view["impact"] = 1
    if track.get("reactions"):
        view["reactions"] = True
    if "rails" in track:
        view["rails"] = [r for r in track["rails"] if me["s"] <= r["end"] and r["start"] <= me["s"] + 320]
    if wrecks is not None:
        view["wrecks"] = [w for w in wrecks if me["s"] - 3 <= w["s"] <= me["s"] + 320]
    if rivals is not None:
        view.update(points=points, rivals={k: dict(v) for k, v in rivals[seat].items()},
                    recent=[e for e in recent if seat in (e["seat"], e["other"])][-8:])
    return view


def grid_views(bikes, tick, duels, handling=False):
    views = {k: b.view() for k, b in bikes.items()}
    if handling:
        for k, b in bikes.items():
            views[k]["vx"] = round(b.vx, 3)
    if duels:
        for k, b in bikes.items():
            views[k]["guardCooldown"] = round(max(0, b.guard_until - tick) * DT, 1)
    return views


def opening_view(state, seat):
    bikes = grid(state["seats"], 1)
    views = grid_views(bikes, 0, "rivals" in state, state.get("handling"))
    tour = series.Stage(state, state["course"], bikes) if state.get("series") else None
    if tour:
        tour.snapshot(views, bikes, 0)
    view = observation(state["course"], 1, 0, views, seat, rivals=state.get("rivals"),
                       points=dict.fromkeys(bikes, 0), wrecks=[] if state.get("ragdoll") else None)
    return tour.inform(view, seat) if tour else view


def clamp(value, low, high):
    return min(high, max(low, value))


def advance(track, tick, riders, actions, events, *, duels=False, collisions=False, solver=None,
            step_only=False, event_time=None):
    """Resolve reach, blocks, pushes and slipstreams first. Then integrate all the bikes."""
    now = round((tick + 1) * DT, 1)
    stamp = now if event_time is None else event_time

    def event(kind, seat, **extra):
        events.append(dict(t=stamp, kind=kind, seat=seat, **extra))
        return events[-1]

    wrecks = {k: b for k, b in riders.items() if b.crash}
    road = series.conditions(track, tick * DT) if "mode" in track else None
    dynamic = collisions and track.get("handling")
    stunts = track.get("arsenal") == 2
    start = len(events)
    if dynamic and track.get("freight"):
        cargo.react(track, riders, round(tick * DT, 1), event)
        if solver and wrecks and len(events) > start and track.get("impact"):
            solver.refresh(wrecks.values(), track["traffic"], tick * DT, tick * DT)
        wrecks_before = set(wrecks)
        down = [(b, b.crash) for b in wrecks.values()]
    if stunts:
        actions = {k: wild.prepare(riders[k], tick, a) for k, a in actions.items()}
        if track.get("traps"):
            track["traps"] = [e for e in track["traps"] if e["end"] > tick * DT]
    impacts = {k: [] for k in riders}
    following = {}
    reach, width = (40, 2.5) if duels else (18, 1.3)
    for k, b in riders.items():
        b.kick = b.flags = 0
        if road:
            b.stamina = min(100, b.stamina + 1.68)
            if b.service > tick * DT:
                continue
        if b.fall:
            b.flags = FALL
            continue
        if stunts and b.spin_until > tick * DT:
            b.flags |= SKID
        a = actions[k]
        nearby = [o for o in riders.values() if o is not b and not o.fall]
        if dynamic:
            nearby = [o for o in nearby if o.service <= tick * DT]
            following[k] = min((o.s - b.s for o in nearby if o.s > b.s and abs(o.x - b.x) < .78),
                               default=math.inf)
        if any(2 < o.s - b.s < reach and abs(o.x - b.x) < width for o in nearby):
            b.slip_until = tick + (5 if duels else 0)
        if tick <= b.slip_until or (stunts and b.tow and b.tow["seat"] == k and b.tow["end"] > tick * DT):
            b.flags |= DRAFT
        move = a.get("move", "kick") if road else "kick"
        if not series.allowed(move, track):
            raise ValueError("当前比赛不支持该动作")
        lateral, length, cost, rest, *_ = wild.stats(move) if stunts else series.MOVES[move]
        release = stunts and a.get("release")
        if a["guard"] and tick >= b.guard_until and (not road or b.stamina >= 3):
            b.flags |= BLOCK
            if road:
                b.stamina -= 3
        elif release or (not b.cooldown and a["kick"] and (not road or b.stamina >= cost)
              and (move != "counter" or b.counter > tick * DT)):
            b.move = move
            b.kick = a["kick"]
            if not release or a.get("stolen"):
                b.cooldown = rest
            if road:
                if not release:
                    b.stamina -= cost
                    if stunts and wild.start(track, tick, b, event):
                        continue
                event("attack", k, move=move, side=b.kick, **({"returned": True} if a.get("stolen") else {}))
            close = [o for o in nearby if abs(o.s - b.s) <= length and 0 < (o.x - b.x) * b.kick <= lateral]
            if move == "heel":
                close = [o for o in close if o.s < b.s]
            if a.get("stolen"):
                close = [o for o in close if o.seat == a["stolen"]]
            if close:
                victim = min(close, key=lambda o: (abs(o.s - b.s) + abs(o.x - b.x), o.seat))
                impacts[victim.seat].append(b)
            elif stunts and (move == "chair" or a.get("stolen")):
                if move == "chair":
                    before = b.v
                    b.v = max(0., b.v - 12)
                    if dynamic:
                        physics.contact(track, tick * DT, b, before, b.vx)
                event("miss", k, move=move, contact=round(tick * DT, 1), side=b.kick)
        elif a["boost"] and b.nitro >= 4:
            b.flags |= BOOST

    moving = {}
    for k, b in riders.items():
        old, old_x = b.s, b.x
        if road and b.service > tick * DT:
            continue
        if b.fall:
            if collisions:
                physics.recover(b, now)
                if b.finish is not None:
                    b.s = track["length"]
                    if dynamic:
                        physics.contact(track, b.finish, b, b.v, b.vx)
                    event("finish", k, time=b.finish)
                continue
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
        _, torque, ceiling, turn_rate = series.BIKES[b.spec]
        grip = 1
        if road:
            if a.get("pit") and track.get("pits") and b.x >= 3.5:
                bay = next((s for s in track["pits"] if s <= b.s <= s + 100 and s > b.serviced), None)
                if bay and dynamic:
                    b.pitting = bay
                elif bay:
                    b.serviced, b.service = bay, round(now + 4, 1)
                    b.x, b.v, b.recoil = 6.45, 0, 0
                    b.wear = b.heat = b.shake = 0
                    b.hp = b.stamina = b.nitro = 100
                    event("pit", k, end=b.service)
                    continue
            if track.get("pits"):
                b.wear = min(1, b.wear + b.v * DT / 9500 + .00075 * abs(a["x"] - old_x))
                b.heat = clamp(b.heat + DT * (6 if b.flags & BOOST else 1.2 * a["gas"] - .97), 0, 100)
                torque *= 1 - .003 * max(0, b.heat - 45)
            grip = road["grip"] * (1 - .13 * b.wear - .00065 * (100 - b.hp))
            turn_rate *= grip
        if dynamic:
            movement = b.vx * DT
            b.vx += b.recoil
            b.recoil = 0.
        else:
            movement = clamp(a["x"] - b.x, -turn_rate, turn_rate)
            b.x += movement
            if road:
                b.x += road["wind"] * DT * b.v / 60
        boost, draft = bool(b.flags & BOOST), bool(b.flags & DRAFT)
        b.nitro = min(100, b.nitro + (-4 if boost else 1.4 if draft else .38))
        accel = a["gas"] * (torque if a["gas"] >= 0 else 23 * grip) - 10 * (b.v / 60) ** 2
        if road:
            accel += {"light": -2, "power": 1.9, "sport": 0}[b.spec] * (b.v / 60) ** 2
            accel -= {"ram": 2, "grab": 6}.get(b.move, 0) if b.kick else 0
        tow = (8 if duels else 4) * draft
        if dynamic:
            # The wake reduces drag; ease off when directly against the rear wheel.
            clearance = clamp((following[k] - 2.25) / 1.5, 0., 1.)
            tow = draft * clearance * min(7., 6. * (b.v / 60) ** 2)
            if not boost and following[k] < 2.25:
                accel -= min(3., 10 * (2.25 - following[k]))
        accel += 11 * boost + tow - 5 * bool(b.flags & BLOCK) - 2.2 * abs(movement)
        if not dynamic:
            b.v = clamp(b.v + accel * DT, min(10, b.v + 1) if collisions else 10, ceiling)
        shove = 0
        knockout = 0
        for o in impacts[k]:
            if road and o.move == "feint":
                if b.flags & BLOCK:
                    b.guard_until = tick + 9
                    event("feint", o.seat, other=k)
                continue
            if b.flags & BLOCK:
                if duels:
                    b.guard_until = tick + 10
                if road:
                    b.counter = now + .8
                    b.cooldown = 0
                event("block", k, other=o.seat, **({"move": o.move} if track.get("arsenal") else {}))
                if stunts:
                    wild.steal(track, tick, o, b, event, actions[o.seat].get("stolen"))
                continue
            o.hits += 1
            stats = wild.stats(o.move) if stunts else series.MOVES[o.move]
            damage, loss, force = stats[4:] if duels else (34, 6.5, 1.25)
            if stunts and o.move == "chair":
                knockout = 2 * o.kick
                b.hp = 0
            b.hp -= damage
            push = force * o.kick * (o.mass / b.mass if road else 1)
            if dynamic:
                before, before_x = b.v, b.vx
                b.v = max(0., b.v - loss)
                b.vx += 4.5 * push
                physics.contact(track, tick * DT, b, before, before_x)
            else:
                b.v -= loss
                b.x += push
            if o.move == "wrench":
                b.nitro = max(0, b.nitro - 20)
            elif o.move == "fish":
                b.stamina = max(0, b.stamina - 16)
            if force:
                shove += o.kick if force >= 0 else -o.kick
            b.flags |= HIT
            event("kick", o.seat, other=k, **({"move": o.move} if road else {}))
            if stunts:
                wild.connect(round(tick*DT, 1), o, b, event)
        shove = knockout or shove
        if dynamic:
            moving[k] = dynamics.Control(b, a["x"], accel, ceiling, turn_rate / DT, grip, shove,
                                         steer=a.get("steer"))
            continue
        inside = 0
        for bend in track["bends"]:
            if bend["start"] <= b.s < bend["end"]:
                u = (b.s - bend["start"]) / (bend["end"] - bend["start"])
                turn = math.copysign(math.sin(math.pi * u), bend["angle"])
                inside = b.x * turn
                excess = b.v - (bend["safe"] * grip + 18 * (1 - abs(turn)) - .25 * inside)
                if excess > 0:
                    b.flags |= SKID
                    b.x -= turn * excess * .085
                    b.v -= excess * .24
                break
        if collisions:
            vx = (b.x - old_x) / DT + b.recoil
            if track.get("reactions"):
                slip = vx - movement / DT
                b.shake = max(0, b.shake - .2) + max(0, abs(slip) - 3.15) * .108
                if (abs(slip) > 3.8 and (b.flags & SKID or b.shake > .51)
                        and tick >= b.brace_until and b.hp > 0 and b.shake < 1.16):
                    b.brace_until = tick + 6
                    b.shake *= .36
                    vx -= .24 * slip
                    event("brace", k, side=1 if slip > 0 else -1)
            b.x, b.recoil = old_x, b.recoil * .24
            b.v = max(0, b.v)
            moving[k] = physics.Motion(b, b.v * (1 + .009 * inside), vx, shove)
            continue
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

    if dynamic:
        if step_only:
            dynamics.prepare_integrate(track, tick, moving, event)
            return moving, road, event, wrecks
        dynamics.integrate(track, tick, moving, road, event, solver, wrecks)
        if track.get("freight") and track.get("loads"):
            down.extend((b, b.crash) for b in riders.values() if b.crash and b.seat not in wrecks_before)
            cargo.check_wrecks(track, down, tick*DT, now, event)
        if stunts:
            wild.clear_links(riders, events, start)
        return
    if collisions:
        physics.resolve(track, tick, moving, event, solver, wrecks)
        return

    # Keep riders from occupying the same lateral line while side by side.
    ordered = sorted(riders.values(), key=lambda b: (b.x, b.seat))
    for i, left in enumerate(ordered):
        for right in ordered[i + 1:]:
            if abs(right.s - left.s) < 1.85 and right.x - left.x < .86:
                center = clamp((left.x + right.x) / 2, -5.8, 5.8)
                left.x, right.x = center - .43, center + .43


def run(state, decide):
    """One frame per stage. Replay never re-executes JS or contacts a provider."""
    with rig.Solver(soft=bool(state.get("soft"))) as solver:
        return _run(state, decide, solver if state.get("ragdoll") else None)


def _run(state, decide, solver):
    stages = stage_steps(state, decide, solver)
    try:
        while True:
            next(stages)
    except StopIteration as result:
        return result.value


def stage_steps(state, decide, solver, *, substeps=False, on_substep=None):
    """Expose the same simultaneous decisions and contacts to interactive and batch races."""
    stage = state["turn"] + 1
    extended = bool(state.get("extended"))
    timeout = TIMEOUT if extended else SPRINT_TIMEOUT
    track = course(state["seed"], stage, extended=extended, rules=state.get("series"))
    timeout = track.get("timeLimit", timeout)
    bikes = grid(state["seats"], stage)
    tour = series.Stage(state, track, bikes) if state.get("series") else None
    samples, events = [pack(bikes, state.get("handling"))], []
    # Absence of the ledger pins old championships to their original physics and JS input.
    duels = "rivals" in state
    collisions = bool(state.get("collisions"))
    if collisions:
        if state.get("handling"):
            track.update(handling=1, contacts=[])
            if state.get("impact"):
                track["impact"] = 1
        physics.add_rails(track)
        if state.get("reactions"):
            physics.prepare_traffic(track)
    rivals = {k: {o: dict(v) for o, v in row.items()} for k, row in state.get("rivals", {}).items()}
    points = {k: row["points"] for k, row in state["riders"].items()}
    recent = []
    yield track, bikes, samples, events
    for tick in range(round(timeout / DT)):
        active = {k: b for k, b in bikes.items() if b.finish is None and not b.fault and not b.out}
        if not active:
            break
        if track.get("reactions"):
            physics.avoid(track, active, tick * DT)
            if solver and track.get("impact"):
                solver.refresh(active.values(), track["traffic"], tick * DT, tick * DT)
        views = grid_views(active, tick, duels, state.get("handling"))
        if tour:
            tour.snapshot(views, active, tick * DT)
        wrecks = None
        if solver:
            wrecks = [dict(seat=k, s=views[k]["s"], x=views[k]["x"],
                           remaining=round(b.crash["contact"] + b.crash["lift"] - tick * DT, 3))
                      for k, b in active.items()
                      if b.crash and b.crash["contact"] + b.crash["lift"] > tick * DT]
        actions = {}
        for k, b in list(active.items()):
            if b.fall or b.service > tick * DT:
                continue
            try:
                view = observation(track, stage, tick, views, k, rivals=rivals if duels else None,
                                   points=points, recent=recent, wrecks=wrecks)
                actions[k] = decide(k, tour.inform(view, k) if tour else view)
            except ScriptError as exc:
                b.fault = str(exc)
                b.v = 0
                del active[k]
                events.append(dict(t=round(tick * DT, 1), kind="fault", seat=k, reason=b.fault))
        before = len(events)
        if substeps and collisions and track.get("handling"):
            sub_stamp = round((tick * dynamics.STEPS + 1) * dynamics.STEP, 2)
            moving, road, event, wrecks = advance(
                track, tick, active, actions, events, duels=duels, collisions=collisions,
                solver=solver, step_only=True, event_time=sub_stamp,
            )
            for step in range(dynamics.STEPS):
                if step > 0:
                    for b in bikes.values():
                        b.kick = 0
                    if on_substep:
                        on_substep(track, bikes, moving, road, tick, step)
                dynamics.integrate_step(track, tick, step, moving, road, event, solver, wrecks)
                if step == dynamics.STEPS - 1:
                    dynamics.finish_integrate(tick, moving, event)
                    if tour:
                        tour.update(round((tick + 1) * DT, 1), bikes, actions, events, before)
                    if duels:
                        recent = [e for e in recent if tick + 1 - round(e["t"] / DT) <= 30]
                        for e in events[before:]:
                            if e["kind"] not in ("kick", "block"):
                                continue
                            a, b = e["seat"], e["other"]
                            active_key, passive_key = ("hits", "taken") if e["kind"] == "kick" else ("blocks", "blocked")
                            rivals[a][b][active_key] += 1
                            rivals[b][a][passive_key] += 1
                            recent.append(e)
                samples.append(pack(bikes, state.get("handling")))
                yield track, bikes, samples, events
            continue
        advance(track, tick, active, actions, events, duels=duels, collisions=collisions, solver=solver)
        if tour:
            tour.update(round((tick+1)*DT, 1), bikes, actions, events, before)
        if duels:
            # Update only after the entire tick. A block names the defender first.
            recent = [e for e in recent if tick + 1 - round(e["t"] / DT) <= 30]
            for e in events[before:]:
                if e["kind"] not in ("kick", "block"):
                    continue
                a, b = e["seat"], e["other"]
                active_key, passive_key = ("hits", "taken") if e["kind"] == "kick" else ("blocks", "blocked")
                rivals[a][b][active_key] += 1
                rivals[b][a][passive_key] += 1
                recent.append(e)
        samples.append(pack(bikes, state.get("handling")))
        yield track, bikes, samples, events

    # Let the last impact play out without advancing strategies or race clocks.
    if track.get("freight"):
        last = max((b.out for b in bikes.values()), default=0)
        while last and (len(samples)-1) * DT < last + 2:
            samples.append(pack(bikes, state.get("handling")))

    def rank(b):
        return (b.finish is None, b.finish or timeout, bool(b.fault), bool(b.out), -b.out, -b.s)

    results = []
    total = {k: dict(row) for k, row in state["riders"].items()}
    place = 1
    previous = None
    for i, b in enumerate(sorted(bikes.values(), key=rank)):
        if rank(b) != previous:
            place = i + 1
        previous = rank(b)
        points = POINTS[place - 1] + b.bonus if b.finish else 0
        row = total[b.seat]
        row["points"] += points
        row["wins"] += int(place == 1 and bool(b.finish))
        row["time"] = round(row["time"] + (b.finish or timeout), 4)
        row["hits"] += b.hits
        results.append(dict(seat=b.seat, place=place, points=points, time=b.finish, hits=b.hits, fault=b.fault))
        if tour:
            results[-1].update(out=b.out, bonus=b.bonus if b.finish else 0)
            if b.out and track.get("freight"):
                results[-1]["cause"] = "coil"

    def score(k):
        r = total[k]
        return -r["points"], -r["wins"], r["time"]

    standings = sorted(total, key=score)
    winner = standings[0] if score(standings[0]) != score(standings[1]) else ""
    done = stage == state["max_turns"]
    result = ("总积分冠军" if stage > 1 else "率先冲线") if winner else "并列"
    if tour and tour.teams:
        teams = series.standings(tour.rules, total)
        state = dict(state, teamStandings=teams)
        winner = teams[0]["seat"] if teams[1]["place"] > 1 else ""
        result = "车队冠军" if winner else "车队并列"
    if duels:
        state = dict(state, rivals=rivals)
    if solver and solver.soft:
        state = dict(state, deformation=solver.deformation(events))
    return dict(state, turn=stage, course=track, samples=samples, dt=DT, riders=total,
                standings=standings, scores=state["scores"] + [results],
                winner=winner if done else "", result=result if done else ""), events
