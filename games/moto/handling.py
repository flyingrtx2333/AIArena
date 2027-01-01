"""Motorcycle motion in road coordinates. One 5 Hz steering order spans four tyre updates."""

import math
from dataclasses import dataclass
from typing import TYPE_CHECKING

from games.moto import physics, wild
from games.moto.physics import DT, SKID, clamp

if TYPE_CHECKING:
    from games.moto.engine import Bike

STEPS = 4
STEP = DT / STEPS


@dataclass
class Control:
    bike: "Bike"
    target: float
    accel: float
    ceiling: float
    lateral_limit: float
    grip: float
    shove: int
    steer: float | None = None


def motion(control, bends, wind):
    """Integrate bounded tyre forces and sweep the midpoint velocity up to any impact."""
    b, grip = control.bike, control.grip
    target = 6.45 if b.pitting else control.target
    error = target - b.x
    accel = control.accel
    if b.pitting:
        # Roll at walking speed until lined up, then stop. No sideways parking at rest.
        approach = min(6., 4. * abs(error)) if abs(error) > .06 else 0.
        accel = clamp((approach - b.v) / STEP, -13. * grip, 3.)

    curvature = slip = 0.
    for bend in bends:
        if bend["start"] <= b.s < bend["end"]:
            span = bend["end"] - bend["start"]
            pulse = math.sin(math.pi * (b.s - bend["start"]) / span)
            curvature = math.pi * bend["angle"] * pulse / (2 * span)
            safe = bend["safe"] * grip + 18 * (1 - pulse) - .25 * b.x * math.copysign(pulse, curvature)
            if b.v > safe:
                b.flags |= SKID
                # Excess centripetal demand pushes wide; scrub speed until grip returns.
                slip = -curvature * (b.v * b.v - safe * safe)
                accel -= 2.0 * (b.v - safe)
            break

    # A banked bike cannot use its entire traction budget for a lane change.
    # Scale down the steering envelope at walking speed and brake into the target
    # instead of reversing velocity on the next policy command.
    load = min(1., abs(curvature) * b.v * b.v / (17. * grip))
    lateral = 10.5 * grip * (1 - .53 * load)
    limit = min(control.lateral_limit, .38 * b.v)
    if not b.pitting and control.steer is not None:
        centering = abs(control.steer) < .05
        desired = clamp(control.steer, -1., 1.) * limit * 1.15
        gain = 16. if centering else 11.
        cap = min(14.4 * grip, lateral * (1.75 if centering else 1.35))
        steer = clamp((desired - b.vx) * gain, -cap, cap)
    else:
        desired = clamp(4. * error, -limit, limit)
        steer = clamp((desired - b.vx) * 7., -lateral, lateral)
    ax = steer + clamp(slip, -5.6, 5.6) + wind * b.v / 32
    vx = b.vx + ax * STEP
    mid_x = (b.vx + vx) * .5

    # Reserve longitudinal traction for braking under load. Speed above the
    # engine ceiling after a collision must decay, never clip the impact.
    available = math.sqrt((15. * grip) ** 2 - steer * steer)
    accel = clamp(accel, -available, available)
    if b.v >= control.ceiling:
        accel = min(accel, (control.ceiling - b.v) * 2)
    v = max(0., b.v + accel * STEP)
    mid_v = (b.v + v) * .5
    # The centreline runs further than the inside tyre path through a turn.
    vs = math.sqrt(max(0., mid_v * mid_v - mid_x * mid_x)) / max(.8, 1 - curvature * b.x)
    b.v, b.vx = v, vx
    return physics.Motion(b, vs, mid_x, control.shove)


def prepare_integrate(track, tick, controls, event):
    for k, control in controls.items():
        b = control.bike
        if track.get("reactions"):
            b.shake = max(0., b.shake - .2) + max(0., abs(b.vx) - 5.7) * .1
            if .5 < b.shake < 1.16 and tick >= b.brace_until and b.hp > 0:
                b.brace_until = tick + 6
                b.shake *= .36
                event("brace", k, side=1 if b.vx > 0 else -1)


def integrate_step(track, tick, step, controls, road, event, solver, wrecks):
    wind = road["wind"] if road else 0.
    if track.get("arsenal") == 2:
        wild.couple(controls, tick * DT + step * STEP, STEP)
    moving = {k: motion(c, track["bends"], wind) for k, c in controls.items()}
    physics.resolve(track, tick, moving, event, solver, wrecks, step=step, duration=STEP)
    for k in list(controls):
        c = controls[k]
        if k not in moving:
            del controls[k]
            continue
        c.shove = 0
        b = c.bike
        b.recoil = 0.


def finish_integrate(tick, controls, event):
    now = round((tick + 1) * DT, 1)
    for k, c in controls.items():
        b = c.bike
        if b.pitting and b.v == 0 and abs(b.vx) < .1 and abs(b.x - 6.45) <= .06:
            b.serviced, b.pitting, b.service = b.pitting, 0, round(now + 4, 1)
            b.wear = b.heat = b.shake = b.vx = 0.
            b.hp = b.stamina = b.nitro = 100
            event("pit", k, end=b.service)


def integrate(track, tick, controls, road, event, solver, wrecks):
    prepare_integrate(track, tick, controls, event)
    for step in range(STEPS):
        integrate_step(track, tick, step, controls, road, event, solver, wrecks)
    finish_integrate(tick, controls, event)
