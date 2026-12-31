// Distances, impulses, and the remount tick come from the server. Sample by
// race time even when seeking backwards or jumping straight into a pickup.
const { PI, cos, sin, atan2, hypot } = Math
const mix = (a, b, u) => a + (b - a) * u
const unit = (x) => Math.max(0, Math.min(1, x))
const angle = (a, b, u) => a + atan2(sin(b - a), cos(b - a)) * u
function ease(t, a, b) {
  const u = unit((t - a) / (b - a))
  return u * u * (3 - 2 * u)
}

export function trajectory(c, age) {
  const index = Math.max(0, Math.min(age * c.fps, c.frames.length - 1))
  const k = Math.min(Math.floor(index), c.frames.length - 2)
  return c.frames[k].map((n, i) => mix(n, c.frames[k + 1][i], index - k))
}

export function wreck(c, t) {
  const { side, contact, land, lift, mount, run, frames, fps } = c
  const age = t - contact
  const end = c.end - contact
  const stop = (frames.length - 1) / fps
  const [s, x, h, spin, roll, bodyS, bodyX, height] = trajectory(c, age)
  const air = unit(age / land)
  const frontal = c.cause === 'traffic' && c.strength >= 33
  const brace = ease(age, stop + 0.07, run - 0.36)
  const stand = ease(age, run - 0.54, run + 0.03)
  const reach = ease(age, lift - 0.23, lift + 0.26)
  const pull = ease(age, lift + 0.23, mount - 0.04)
  const step = ease(age, mount, end - 0.12)
  const sit = ease(age, mount + 0.28, end)
  const yaw = spin * (1 - ease(age, lift + 0.43, mount + 0.39))
  const bank = -side * roll * (1 - pull)
  // Run along the actual separation vector. Keep a planted foot near
  // the fallen side as the frame rotates back onto its tyres.
  const [parkS, parkX, , parkedYaw, , restS, restX] = frames.at(-1)
  const ds = parkS + sin(parkedYaw) * side * 1.24 - restS
  const dx = parkX + cos(parkedYaw) * side * 1.24 - restX
  const metres = hypot(ds, dx)
  const u = unit((age - run) / (lift - run))
  // Short acceleration and braking ramps, constant speed between them.
  const ramp = Math.min(0.27, 0.26 / (lift - run))
  const travel =
    (u < ramp ? (u * u) / (2 * ramp) : u > 1 - ramp ? 1 - ramp - (1 - u) ** 2 / (2 * ramp) : u - ramp / 2) /
    (1 - ramp)
  const stride = (travel * metres * PI) / 1.36
  const running = ease(u, 0, ramp) * (1 - ease(u, 1 - ramp, 1)) * unit(metres / 1.1)
  const lateral = side * (mix(1.24, 0.54, pull) + 0.24 * sin(PI * pull)) * (1 - step)
  const rs = age < lift ? bodyS + ds * travel : s + sin(yaw) * lateral
  const rx = age < lift ? bodyX + dx * travel : x + cos(yaw) * lateral
  const heading = angle(
    angle(0, atan2(-dx, ds), ease(age, land + 0.05, run - 0.42)),
    yaw + side * (PI / 2) * (1 - step),
    ease(age, lift - 0.34, lift + 0.09),
  )
  const pitch = frontal ? -0.34 * sin(PI * unit(age / c.strikes[0])) : -0.09 * sin(PI * air)
  const phase =
    age < land
      ? 'air'
      : age < stop
        ? 'slide'
        : age < run
          ? 'rise'
          : age < lift
            ? 'run'
            : age < mount
              ? 'lift'
              : 'mount'
  const followRun = frontal && metres > 6 && age > land + 0.13 && age < lift - 0.49
  return {
    age,
    end,
    land,
    stop,
    frontal,
    followRun,
    phase,
    s,
    x,
    side,
    h,
    yaw,
    bank,
    pitch,
    rs,
    rx,
    height,
    heading,
    air,
    brace,
    stand,
    reach,
    pull,
    step,
    sit,
    stride,
    running,
  }
}
