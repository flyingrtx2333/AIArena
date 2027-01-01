"""Version 2 Wild actions. All deadlines use the race clock, never wall time."""

import random

from games.moto.physics import DT, clamp

TRAPS = ("oil", "banana")
GRABBABLE = {"bat", "chain", "chair", "pan", "wrench", "fish", "fan", "mallet", "broom", "plunger", "cone"}
# Horizontal and longitudinal ranges, energy, cooldown, damage, braking and lateral impulse.
EXTRA = {
    "flykick": ("飞踢借力", (2.5, 2.6, 28, 10, 10, 3., 1.95)),
    "oil": ("机油桶", (0., 0., 32, 18, 0, 0., 0.)),
    "banana": ("香蕉皮", (0., 0., 18, 10, 0, 0., 0.)),
}
OVERRIDES = {
    "cone": (2., 2.4, 22, 10, 0, 0., 0.),
    "chair": (1.9, 1.8, 34, 12, 0, 0., 1.65),
    "pan": (1.85, 1.65, 27, 10, 0, 0., 2.28),
    "plunger": (2.45, 2.1, 24, 12, 0, 0., -.42),
}


def stats(move):
    from games.moto.series import MOVES
    if move in EXTRA:
        return EXTRA[move][1]
    return OVERRIDES.get(move, MOVES[move])


def observe(b, t):
    data = dict(reverse=round(max(0, b.reverse_until-t), 2), spin=round(max(0, b.spin_until-t), 2))
    if b.pending:
        move, side, due, target = b.pending
        data["swing"] = dict(move=move, side=side, remaining=round(due*DT-t, 2), target=target)
    missing = [move for move, until in b.lost.items() if until > t]
    if missing:
        data["lost"] = missing
    if b.tow and b.tow["end"] > t:
        data["tow"] = b.tow["other"] if b.seat == b.tow["seat"] else b.tow["seat"]
    return data


def prepare(b, tick, a):
    """Resolve compulsory follow-through before reading a fresh weapon command."""
    t = round(tick*DT, 1)
    if b.spin_until > t:
        b.pending = None
        return dict(a, x=b.x, gas=0, kick=0, guard=False, boost=False)
    if b.reverse_until > t:
        a = dict(a, x=clamp(2*b.x-a["x"], -6., 6.))
    if b.pending:
        move, side, due, target = b.pending
        if due > tick:
            return dict(a, kick=0, guard=False, boost=False)
        b.pending = None
        return dict(a, move=move, kick=side, guard=False, boost=False, release=True, stolen=target)
    if b.lost.get(a.get("move"), 0) > t:
        return dict(a, kick=0)
    return a


def start(track, tick, b, event):
    """Pay once on windup. Traps stay on the track, independent of their owner's fate."""
    move = b.move
    t = round(tick*DT, 1)
    if move == "chair":
        b.pending = (move, b.kick, tick + 4, None)
        event("windup", b.seat, move=move, side=b.kick, contact=t, end=round(t+.8, 1))
        b.kick = 0
        return True
    if move in TRAPS:
        oil = move == "oil"
        trap = event("drop", b.seat, move=move, side=b.kick, contact=t, s=round(b.s-1.6, 3),
                     x=round(b.x + b.kick*.28, 3), end=round(t+(6 if oil else 10), 1),
                     radius=1.05 if oil else .52)
        track.setdefault("traps", []).append(trap)
        return True
    return False


def steal(track, tick, attacker, defender, event, returned):
    if returned or defender.pending or attacker.move not in GRABBABLE:
        return
    # A given block rolls exactly once. Traversing other pairs cannot change this roll.
    roll = random.Random(f'{track["wildSeed"]}:{tick}:{attacker.seat}:{defender.seat}').random()
    if roll >= .4:
        return
    t = round(tick*DT, 1)
    attacker.lost[attacker.move] = round(t+3, 1)
    defender.pending = (attacker.move, -attacker.kick, tick + 2, attacker.seat)
    event("steal", defender.seat, other=attacker.seat, move=attacker.move, side=-attacker.kick,
          contact=t, end=round(t+.4, 1))


def connect(t, attacker, victim, event):
    if attacker.move in ("pan", "flykick"):
        victim.launched_until = t + .6
    elif attacker.move == "cone":
        victim.reverse_until = round(t+3, 1)
        event("blind", victim.seat, other=attacker.seat, contact=t, end=victim.reverse_until)
    elif attacker.move == "plunger":
        for b in (attacker, victim):
            if b.tow:
                b.tow["end"] = min(t, b.tow["end"])
        attacker.tow = victim.tow = event("tow", attacker.seat, other=victim.seat, contact=t, end=round(t+3, 1))


def couple(controls, t, dt):
    # A damped tow line links the bikes at each 50 ms tyre update. Keep enough
    # slack for the collision solver to separate the tyres instead of teleporting.
    for c in controls.values():
        a = c.bike
        link = a.tow
        if not link or link["seat"] != a.seat or t >= link["end"]:
            continue
        other = controls.get(link["other"])
        if not other:
            link["end"] = round(t, 5)
            continue
        b = other.bike
        dv = (b.v-a.v)*.5 + clamp((b.s-a.s-1.7)*1.8, -6, 6)
        pull = clamp(dv, -35*dt, 35*dt)
        a.v, b.v = max(0, a.v+pull+5*dt), max(0, b.v-pull)
        dx = b.x-a.x
        tension = dx - clamp(dx, -1.12, 1.12)
        force = clamp(22*tension + 4*(b.vx-a.vx), -32, 32) * dt
        a.vx += force
        b.vx -= force


def clear_links(riders, events, start):
    for e in events[start:]:
        if e["kind"] not in ("fall", "finish", "out"):
            continue
        b = riders[e["seat"]]
        b.pending = None
        if b.tow:
            b.tow["end"] = min(b.tow["end"], e.get("contact", e.get("time", e["t"])))
