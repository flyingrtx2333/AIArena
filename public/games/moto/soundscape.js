import { carDistance, carLane } from './damage.js'

const { abs, sin, cos, min, max, hypot, PI, floor } = Math
const unit = (x) => min(1, max(0, x))
const impactSounds = {
  traffic: 'crash',
  pileup: 'crash',
  rail: 'rail',
  barrier: 'rail',
  kick: 'kick',
  block: 'block',
  land: 'fabric',
  bump: 'bump',
}
const weapon = {
  bat: 'bat', chain: 'chain', ram: 'dent', jab: 'fabric', counter: 'kick', grab: 'fabric',
  pan: 'clang', wrench: 'clang', cone: 'bump', mallet: 'squeak', glove: 'spring', fish: 'slap',
  plunger: 'pop', chair: 'dent', broom: 'fabric', fan: 'slap', elbow: 'block', heel: 'kick',
}
export const gearAt = (v) => max(1, min(6, floor(v / 11) + 1))

// Exhaust bank synthesized at 4,800 rpm. Use the same ratios as the HUD and
// let sixth gear run to the full speed of the bike, without a phantom 7th.
export function revs(speed, bike) {
  const gear = gearAt(speed)
  const base = [1250, 5150, 5950, 6480, 6910, 7450][gear - 1]
  const rpm = base + (10100 - base) * unit((speed - 11 * (gear - 1)) / (gear === 6 ? 24 : 11))
  return (rpm / 4800) * (bike === 'power' ? 0.805 : bike === 'light' ? 1.094 : 1)
}

// Metres in the local road frame. The radial component changes sign as a
// vehicle passes the listener, including oncoming traffic and the fixed phone.
export function relative(ds, dx, speed, listener, facing = 1) {
  const distance = hypot(ds, dx, 1.8)
  const ray = ds / distance
  return { pan: (facing * dx) / distance, shift: (343 + listener * ray) / (343 + speed * ray), distance }
}

function ambience(mix, course, s, x, t, v, phone, previous, drafting, facing) {
  const { world, phase = 0, length } = course
  const u = phase + t * 0.108
  const strength = 0.55 + 0.35 * sin(u) + 0.1 * cos(u * 2)
  const level = 0.82 + 0.52 * strength
  const stereo = (id, name, volume, rate, cutoff = 14500) => {
    // Separate playheads keep wind and precipitation wide, even in headphones.
    for (const d of [-1, 1])
      mix.loop(id + d, name, 'ambient', volume * 0.72, rate * (1 + d * 0.023), d * 0.76, cutoff)
  }
  const wind = level * (0.038 + v * 0.0038) * (drafting ? 0.61 : 1)
  stereo('rush', 'wind', wind, 0.72 + v * 0.005, 1150 + v * 49)
  if (world === 'pass' || world === 'city') {
    stereo('storm', 'rain', 0.126 * level, 1, world === 'city' ? 7800 : 10400)
    if (v > 6) stereo('wake', 'rain', 0.127 * unit(v / 47), 1.35, 6800)
    if (world === 'city') mix.loop('town', 'city', 'ambient', 0.135, 1, -0.32)
    // Flash timing matches world.js. Delay the report for a distant strike.
    const thunder = (time) => floor(((time - 0.76) * 0.89 + phase - PI / 2) / (2 * PI))
    if (world === 'pass' && previous != null && thunder(t) > thunder(previous))
      mix.shot('thunder', 0.72, -0.31, 1, 'ambient')
  } else if (world === 'coast') {
    stereo('sea', 'surf', 0.148 + 0.062 * sin(t * 1.05), 0.89)
    // Wind rhythm across the cable stays and the two faces of each pylon.
    const delta = s - 95 - 250 * Math.round((s - 95) / 250)
    if (abs(delta) < 67)
      mix.loop(
        'stays',
        'snow',
        'ambient',
        (0.12 + 0.068 * cos((delta * 2 * PI) / 7)) * unit(v / 58),
        1.18,
        0.4 * sin(delta * 0.13),
      )
  } else if (world === 'snow') {
    stereo('snow', 'snow', 0.126 * level, 0.78 + 0.12 * strength, 2750)
  } else {
    if (world === 'dunes') {
      const gust = 0.5 + 0.5 * sin(u * 2.25)
      mix.loop('dune', 'wind', 'ambient', 0.17 + 0.14 * gust, 1.45, cos(u * 2.25), 2100)
    }
    const forest = world === 'forest'
    stereo('verge', forest ? 'surf' : 'grit', forest ? 0.086 : 0.069 * level, 0.72, forest ? 4200 : 6700)
    if (forest && previous != null && floor(t / 6.8) > floor(previous / 6.8))
      mix.shot('birds', 0.21 * (1 - 0.75 * unit(v / 64)), sin(t), 0.93 + 0.15 * cos(t), 'ambient')
  }
  // Same alternating spectator groups as roadside.js.
  const group = Math.round((s - 182) / 437),
    at = 182 + group * 437,
    side = group % 2 ? 1 : -1
  if (phone) mix.loop('crowd', 'fans', 'ambient', 0.2, 0.97, -0.38)
  else if (group >= 0 && at < length - 86 && abs(at - s) < 53) {
    const p = relative(at - s, 8.28 * side - x, 0, v, facing)
    mix.loop('crowd', 'fans', 'ambient', 0.48 / (1 + p.distance ** 2 / 156), p.shift, p.pan)
  }
}

function passing(mix, frame, riders, seat, t, s, x, speed, facing, slow, last) {
  const { course, seats, series } = frame
  let pressure = 0
  for (const [i, r] of riders.entries()) {
    if (i === seat || r.wreck || r[5] & 16 || abs(r[0] - s) > 35 || r[2] < 2 || r[0] >= course.length)
      continue
    const p = relative(r[0] - s, r[1] - x, r[2], speed, facing)
    const bike = series?.bikes?.[seats[i]] || 'sport'
    const near = 1 / (1 + (p.distance / 6) ** 2)
    pressure = max(near, pressure)
    mix.loop(
      'rival' + i,
      bike,
      'engine',
      near * 0.167,
      revs(r[2], bike) * p.shift * slow * (0.97 + 0.009 * i),
      p.pan,
      950 + near * 2300,
    )
  }
  for (const [i, car] of (course.traffic || []).entries()) {
    const z = carDistance(car, t)
    if (abs(z - s) > 46) continue
    const velocity = max(-90, min(90, (carDistance(car, t + 0.03) - z) / 0.03))
    const offset = carLane(car, t) - x
    const p = relative(z - s, offset, velocity, speed, facing)
    const heavy = ['bus', 'truck', 'tanker'].includes(car.vehicle)
    const near = 1 / (1 + (p.distance / (heavy ? 11 : 8)) ** 2)
    const wake = unit(abs(velocity - speed) / 64)
    const rolling = unit(abs(velocity) / 18)
    // Track the horn continuously, including during a swerve, and restore
    // the correct phase when seeking into the middle of a warning.
    const age = t - (car.tip ?? car.spill ?? car.brake)
    if (car.horn && age >= 0 && age < 0.85)
      mix.loop(
        'horn' + i,
        'horn',
        'fx',
        0.37 / (1 + (p.distance / 20) ** 2),
        (heavy ? 0.74 : 1) * p.shift * slow,
        p.pan,
        6100,
        age,
      )
    if (last && wake > 0.28) {
      const before = carDistance(car, last.t) - last.s
      const now = z - s
      if ((before > 0 && now <= 0) || (before < 0 && now >= 0)) {
        const u = before / (before - now)
        const dx = carLane(car, last.t + (t - last.t) * u) - (last.x + (x - last.x) * u)
        const gap = abs(dx) - (heavy ? 1.74 : 1.34)
        if (gap > 0 && gap < 6)
          mix.shot(
            'passby',
            (heavy ? 0.58 : 0.44) * wake * (1 - gap / 6),
            facing * Math.sign(dx) * 0.86,
            (heavy ? 0.77 : 1.08) * slow,
            'ambient',
          )
      }
    }
    mix.loop(
      'tyres' + i,
      'rubber',
      'ambient',
      near * rolling * (0.115 + 0.33 * wake),
      (0.65 + 0.44 * rolling) * p.shift * slow,
      p.pan,
      1650 + near * 5700,
    )
    const tone = heavy ? 0.68 + abs(velocity) * 0.018 : 0.4 + abs(velocity) * 0.029 + (car.model || 0) * 0.046
    mix.loop(
      'car' + i,
      heavy ? 'diesel' : 'sedan',
      'engine',
      near * (heavy ? 0.31 : 0.205) * (0.5 + 0.5 * rolling),
      tone * p.shift * slow,
      p.pan,
      720 + near * 1400,
    )
  }
  return pressure
}

// The visual effects list already removes duplicate contacts. Keep the strongest
// local hit and the two closest audible impacts, even on a crowded grid.
function impactGain(sample, power) {
  const gain = { crash: 0.65, bump: 0.48, rail: 0.51, dent: 0.46, fabric: 0.48 }[sample] ?? 0.73
  return min(0.88, gain * max(0, power) ** 1.18)
}

function contacts(mix, rider, riders, seat, previous, t, s, x, facing, close, phone, aerial, timeScale) {
  let local
  const nearby = []
  for (const hit of rider.impacts || []) {
    if (hit.t <= previous || hit.t > t || hit.kind === 'scrape') continue
    const bounce = hit.kind === 'fall'
    const sample = bounce
      ? 'dent'
      : (hit.kind === 'kick' && weapon[hit.move]) || impactSounds[hit.kind] || 'bump'
    const pitch = (1.08 - 0.18 * unit(hit.power) + 0.09 * sin(hit.t * 41 + hit.to)) * timeScale
    const level = impactGain(sample, hit.power)
    if (hit.from === seat || hit.to === seat) {
      // The camera can follow the rider while the bike skids away independently.
      const body = hit.kind === 'land'
      const w = rider.wreck
      const offset =
        w && (body || bounce)
          ? relative(
              (body ? (w.rs ?? rider[0]) : rider[0]) - s,
              (body ? (w.rx ?? rider[1]) : rider[1]) - x,
              0,
              0,
              facing,
            )
          : null
      const pan = offset?.pan ?? (hit.side || 0) * (hit.to === seat ? -0.4 : 0.4) * facing
      const volume = offset ? (level * (aerial ? 0.4 : 1)) / (1 + (offset.distance / 8) ** 2) : level * close
      if (!local || local.args[1] < volume) local = { args: [sample, volume, pan, pitch] }
      continue
    }
    const other = riders[hit.to] || riders[hit.from]
    if (!other) continue
    let ds = other[0] - s,
      dx = other[1] - x
    if (!phone && hit.point && rider.point) {
      const { pos, yaw } = rider.point
      const a = hit.point.x - pos.x,
        b = hit.point.z - pos.z
      ds = a * sin(yaw) - b * cos(yaw)
      dx = a * cos(yaw) + b * sin(yaw)
    }
    const { distance, pan } = relative(ds, dx, 0, 0, facing)
    if (distance > 28) continue
    const gain = (level * (aerial ? 0.25 : 0.58)) / (1 + (distance / 8) ** 2)
    nearby.push([sample, gain, pan, pitch])
  }
  if (local) mix.shot(...local.args)
  nearby.sort((a, b) => b[1] - a[1])
  for (const args of nearby.slice(0, 2)) mix.shot(...args)
  return (local?.args[1] || 0) > 0.22
}

function buildCues(frame, events, life) {
  const retired = new Map(events.filter(e => e.cause === 'coil').map(e => [frame.seats.indexOf(e.seat), e.contact]))
  const cues = life.sounds.filter(e => !(e.t >= retired.get(e.i)))
  for (const event of events) {
    const i = frame.seats.indexOf(event.seat)
    if (event.kind === 'attack')
      cues.push({ i, t: event.t - frame.dt - 0.092, kind: 'air', side: event.side })
    if (event.kind === 'drop') cues.push({i,t:event.contact-.12,kind:'air',side:event.side})
    if (event.kind === 'steal') cues.push({i,t:event.contact+.045,kind:'chain',side:event.side})
    if (event.kind === 'spin') cues.push({i,t:event.contact,kind:event.move==='banana'?'squeak':'spray'})
    if (event.kind === 'tip') cues.push({i,t:event.contact+.9,kind:'crash'})
    if (event.kind === 'spill') cues.push({i,t:event.contact+.3,kind:'bump'})
    if (event.kind === 'scatter') cues.push({i,t:event.contact,kind:event.cargo==='drum'?'dent':'pop'})
    if (event.cause === 'coil') {
      cues.push({i,t:event.contact,kind:'clang'})
      cues.push({i,t:event.contact+.14,kind:'squeak'})
    }
    if (event.kind === 'pit') cues.push({ i, t: event.t, kind: 'shift' })
    if (event.kind === 'finish') cues.push({ i, t: event.time ?? event.t, kind: 'fans' })
  }
  return cues.sort((a, b) => a.t - b.t)
}

export function soundscape(mix, frame, events, life) {
  const { course, series, seats } = frame
  let cues = buildCues(frame, events, life)
  let revision = life.sounds
  const track = ['city', 'pass', 'snow'].includes(course.world)
    ? 'midnight'
    : ['forest', 'coast'].includes(course.world)
      ? 'breakwater'
      : 'redline'
  const room =
    { city: 0.22, pass: 0.19, forest: 0.074, snow: 0.17, dunes: 0.034, coast: 0.054 }[course.world] ?? 0.17
  let cueIndex = 0,
    last,
    duck = -1,
    gearTime = -1,
    pop = -1
  function pause() {
    last = null
    mix.stop()
  }
  function draw({ t, rider, riders, seat, phone, after, outro, aerial, front, slow, seek, driver }) {
    if (revision !== life.sounds) {
      revision = life.sounds
      cues = buildCues(frame, events, life)
      cueIndex = 0
      while (last && cueIndex < cues.length && cues[cueIndex].t <= last.t) cueIndex++
    }
    const [distance, lane, velocity, , , flags] = rider
    const w = rider.wreck
    const stopped = !!(flags & 16) || !!w || (distance >= course.length && !after)
    const speed = stopped || after ? 0 : max(0, velocity)
    const s = phone?.s ?? (w?.followRun ? w.rs : distance)
    const x = phone?.x ?? (w?.followRun ? w.rx : lane)
    const listener = phone ? 0 : speed
    const gear = gearAt(speed)
    const boost = !!(flags & 2) && !stopped && !after
    const timeScale = slow ? 0.76 : 1
    const cut = !last || seek || t < last.t || t - last.t > 0.7 || last.driver !== driver
    const previous = cut ? null : last.t
    const same = !cut && last.seat === seat
    if (cut) {
      cueIndex = 0
      while (cueIndex < cues.length && cues[cueIndex].t <= t) cueIndex++
      duck = -1
      gearTime = -1
      pop = -1
    }
    mix.begin(t, cut, phone, aerial, room)
    const focus = phone ? relative(distance - s, lane - x, speed, 0) : { shift: 1, pan: 0, distance: 0 }
    const close = aerial ? 0.4 : phone ? min(0.72, 6 / focus.distance) : 1
    const accel = same && t > previous ? (speed - last.speed) / (t - previous) : 0
    const load = unit(0.56 + accel * 0.044)
    const bike = series?.bikes?.[seats[seat]] || 'sport'
    const facing = front ? -1 : 1
    const continuous = same && last.phone === phone && !last.stopped && !stopped && t > previous
    const pressure = after
      ? 0
      : passing(mix, frame, riders, seat, t, s, x, listener, facing, timeScale, continuous ? last : null)
    ambience(mix, course, s, x, t, listener, phone, previous, flags & 1, facing)
    if (same && t > previous) {
      if (gear !== last.gear && t - gearTime > 0.19 && !stopped && !last.stopped && !after) {
        gearTime = t
        mix.shot('shift', 0.27 * close, 0, gear > last.gear ? 1 : 0.79, 'engine')
      }
      if (
        continuous &&
        !after &&
        speed > 27 &&
        t - pop > 0.62 &&
        !(flags & 32) &&
        !(rider.hit > last.hit) &&
        ((last.boost && !boost) || (accel < -5 && last.load > 0.49))
      ) {
        pop = t
        mix.shot(
          'overrun',
          (bike === 'power' ? 0.29 : 0.21) * close,
          focus.pan,
          timeScale * (0.82 + speed * 0.005),
          'engine',
        )
      }
      if (boost && !last.boost) mix.shot('boost', 0.38 * close, 0, timeScale, 'engine')
      if (w?.running > 0.14 && floor(w.stride / PI) !== last.stride)
        mix.shot(
          'boot',
          (phone || aerial ? close : 1) * w.running * (0.145 + 0.035 * sin(w.stride * 0.61)),
          sin(w.stride) * 0.23,
          0.88 + 0.12 * cos(w.stride),
        )
      if (w?.phase === 'lift' && last.phase !== 'lift') mix.shot('lift', 0.15 * close, w.side * 0.34, 0.68)
      if (driver && rider.hit > last.hit) {
        const sample = rider.impact || 'bump'
        const power = rider.impactPower ?? 1
        const level = impactGain(sample, power) * close
        mix.shot(sample, level, -Math.sign(rider.steer) * 0.5, timeScale * (1.09 - 0.19 * unit(power)))
        if (level > 0.22) duck = t + 0.37
      }
    }
    if (!driver && previous != null && t > previous) {
      // One-shot cursor is advanced even on a silent seek. A director cut can
      // follow a different rider without repeating their earlier contact.
      while (cueIndex < cues.length && cues[cueIndex].t <= t) {
        const cue = cues[cueIndex++]
        if (cue.i !== seat) continue
        const pan = (cue.side || 0) * 0.52 * facing
        mix.shot(
          cue.kind,
          ({ air: 0.22, spray: 0.51, fans: 0.53, cough: 0.22, start: 0.32 }[cue.kind] ?? 0.38) * close,
          pan,
          timeScale,
        )
      }
      if (phone && previous < phone.t + 0.13 && t >= phone.t + 0.13)
        mix.shot('fans', 0.67, 0.45, 1.21, 'ambient')
      if (contacts(mix, rider, riders, seat, previous, t, s, x, facing, close, phone, aerial, timeScale))
        duck = t + 0.38
    }
    if (!stopped && !(after && after.age > 2)) {
      const rpm = revs(speed, bike) * focus.shift * timeScale * (boost ? 1.035 : 1)
      const dip = t - gearTime < 0.086 ? 0.6 : 1
      mix.loop(
        'engine',
        bike,
        'engine',
        (0.33 + 0.17 * load + (boost ? 0.085 : 0)) * dip * close,
        rpm,
        focus.pan,
        1750 + load * 3550 + speed * 33,
      )
      mix.loop(
        'road',
        'rubber',
        'engine',
        0.188 * unit(speed / 44) * close,
        (0.5 + speed * 0.012) * timeScale,
        focus.pan,
        course.world === 'snow' ? 1200 : 4400,
      )
      // Intake growl follows engine load. Lateral tyre force combines road
      // curvature with the bike's own acceleration in the road frame.
      const induction = unit((speed - 8) / 27) * (boost ? 1 : load)
      if (induction > 0.04)
        mix.loop(
          'induction',
          'plenum',
          'engine',
          0.165 * induction * close * dip,
          rpm,
          focus.pan,
          900 + 3300 * induction,
        )
      const lateral = (rider.ax || 0) + (rider.point?.turn || 0) * speed ** 2
      const friction = unit((abs(lateral) - 4) / 13) * unit((speed - 7) / 24)
      if (friction > 0.02 && !(flags & 8) && abs(lane) < 5.68) {
        const soft = ['snow', 'city', 'pass'].includes(course.world)
        mix.loop(
          'contact',
          'scrub',
          'fx',
          friction * (soft ? 0.115 : 0.195) * close,
          (0.69 + speed * 0.006) * timeScale,
          focus.pan - Math.sign(lateral) * (phone ? 0 : 0.22) * facing,
          soft ? 1480 : 3800,
        )
      }
      if (boost) mix.loop('intake', 'wind', 'engine', 0.29 * close, 1.62, focus.pan)
      if (flags & 8 && speed > 2)
        mix.loop('skid', 'skid', 'fx', 0.246 * close, 0.82 + speed * 0.004, focus.pan)
      if (abs(lane) > 5.68)
        mix.loop(
          'shoulder',
          'grit',
          'fx',
          0.31 * unit(speed / 25),
          0.77 + speed * 0.006,
          Math.sign(lane) * 0.64,
        )
    }
    const sliding = w && w.h < 0.067 && w.age < w.stop && abs(w.bank) > 0.85
    if (sliding || rider.scraping) {
      const motion = sliding
        ? unit(w.slideSpeed == null ? 1 - w.age / w.stop : w.slideSpeed / 13)
        : unit(speed / 40)
      const offset = relative(distance - s, lane - x, 0, 0, facing)
      const gain = (aerial ? 0.37 : 1) / (1 + (offset.distance / 7) ** 2)
      mix.loop(
        'slide',
        'steel',
        'fx',
        (sliding ? 0.37 : 0.22) * motion * gain,
        (0.63 + 0.39 * motion) * timeScale,
        offset.pan || w?.side * 0.26 || 0,
        970 + 3200 * motion,
      )
    }
    const finale = unit((distance / course.length - 0.82) * 7)
    const intensity = max(finale, pressure * 0.85, boost ? 0.84 : 0)
    const score = (phone ? 0.16 : w ? 0.62 : after ? 0.88 : 1) * (t < duck ? 0.61 : 1)
    const celebration = outro != null && outro < 10
    if (celebration) {
      mix.loop('stands', 'fans', 'ambient', (0.24 + 0.16 * cos(outro * 2.7)) * unit(10 - outro), 1.08, 0.27)
    }
    if (celebration && mix.has('podium')) {
      mix.loop('podium', 'podium', 'music', 0.44 * unit((10 - outro) * 2), 1, 0, 15000, outro)
    } else {
      mix.loop('backing', track, 'music', score * (track === 'breakwater' ? 0.36 : 0.405))
      mix.loop('lead', 'overdrive', 'music', score * intensity * 0.248)
    }
    mix.end()
    last = {
      t,
      seat,
      s,
      x,
      phone,
      load,
      speed,
      stopped,
      driver,
      gear,
      boost,
      hit: rider.hit,
      phase: w?.phase,
      stride: w ? floor(w.stride / PI) : 0,
    }
  }
  return { draw, pause, track, world: course.world }
}
