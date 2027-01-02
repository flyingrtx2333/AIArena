import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { wildCalls, wildMoves } from '../public/games/moto/wild.js'
import { combat } from '../public/games/moto/combat.js'
import { contactVoices } from '../public/games/moto/contact-audio.js'
import { direct } from '../public/games/moto/director.js'
import {
  carDistance,
  carLane,
  damageLog,
  damageUpdates,
  dentBike,
  dentCar,
  forkBend,
  fragment,
} from '../public/games/moto/damage.js'
import { trajectory, wreck } from '../public/games/moto/wreck.js'
import { armSwing, gait, PUSH_STEP, RUN_STEP } from '../public/games/moto/gait.js'
import { attachment, flexMesh, shellAt } from '../public/games/moto/flex.js'
import { raceLife } from '../public/games/moto/story.js'
import { gearAt, relative, revs, soundscape } from '../public/games/moto/soundscape.js'

const path = (s, x, y) => ({ pos: { s, x, y } })
// Keep the recorded pileup, double restart and photo finish as legacy regressions.
const exhibition = new URL('./fixtures/moto-pre-handling.json.gz', import.meta.url)
const [frame, events] = JSON.parse(gunzipSync(readFileSync(exhibition)))
const play = combat(frame, events, path)

test('run and push cycles plant the supporting boot and keep joints in reach', () => {
  for (const walk of [true, false]) {
    const step = walk ? PUSH_STEP : RUN_STEP
    const at = (p) => gait(2 * Math.PI * p, 1, walk)
    for (let i = 0; i < 400; i++) {
      const p = i / 400
      const { feet, hip, cycle } = at(p)
      for (const d of [-1, 1]) {
        const { y, z, hipZ, pitch } = feet[d]
        assert.ok(Math.hypot(hip - y, z - hipZ) < 0.79)
        assert.ok(y - 0.095 * Math.cos(pitch) + 0.225 * Math.sin(pitch) >= 0)
        assert.ok(y - 0.095 * Math.cos(pitch) - 0.09 * Math.sin(pitch) >= 0)
        const { upper, fore } = armSwing(d, cycle)
        assert.ok(Math.abs(Math.hypot(...upper) - 0.3) < 1e-8)
        assert.ok(Math.abs(Math.hypot(...fore) - 0.32) < 1e-8)
        assert.ok(upper[1] * fore[2] - upper[2] * fore[1] > 0)
        const other = at(p + 0.5).feet[-d]
        assert.ok(Math.hypot(y - other.y, z - other.z) < 1e-8)
      }
    }
    assert.ok(at(0).feet[1].z < 0 && armSwing(1, at(0).cycle).upper[2] > 0)
    const travel = at(0.18).feet[1].z - at(0.1).feet[1].z
    assert.ok(Math.abs(travel - 0.08 * 2 * step) < 1e-8)
  }
})

test('queued traffic brakes, holds and accelerates without changing past frames', () => {
  const car = { s: 160, x: -1.64, v: -20, waits: [[1, -20, 3.4, 116, 9.6]] }
  const samples = [0, 1, 2.2, 3.4, 7, 9.6, 10.6].map((t) => carDistance(car, t))
  assert.deepEqual(samples, [160, 140, 122, 116, 116, 116, 113])
  assert.equal(carDistance(car, 2.2), 122)
  for (const e of events.filter((e) => e.kind === 'fall')) {
    const queue = frame.course.traffic.filter((car) => car.waits)
    for (let t = e.contact + e.rise; t < e.end; t += 1 / 60) {
      const w = wreck(e, t, queue)
      for (const c of frame.course.traffic) {
        const z = carDistance(c, t),
          x = carLane(c, t)
        assert.ok(Math.abs(z - w.rs) >= 2.7 || Math.abs(x - w.rx) >= 1.32)
        assert.ok(Math.abs(z - w.s) >= 3.3 || Math.abs(x - w.x) >= 1.5 || w.h > 1.8)
      }
    }
  }
})

test('a runner takes a consistent side around a car already stopped before a secondary impact', () => {
  const c = events.find((e) => e.cause === 'traffic')
  const t = c.contact + (c.run + c.lift) / 2
  const { rs, rx } = wreck(c, t)
  const parked = { s: rs + 20, x: rx - 0.25, v: -20, waits: [[0, -20, 2, rs, c.end]] }
  const around = (time) => wreck(c, time, [parked])
  const past = around(t)
  assert.ok(past.rx - parked.x >= 1.4)
  assert.deepEqual(around(c.end), wreck(c, c.end))
  assert.deepEqual(around(t), past)
})

test('director retains both seats, anticipates hits and returns identical cuts after a seek', () => {
  const original = JSON.stringify([frame, events])
  const desk = direct(frame, events)
  assert.equal(desk.clips.length, 3)
  const first = desk.clips[0]
  const start = desk.at(first.t - 0.7)
  assert.deepEqual(
    [start.follow, start.partner],
    [frame.seats.indexOf(first.a), frame.seats.indexOf(first.b)],
  )
  assert.equal(start.slow, false)
  assert.equal(desk.at(first.t).slow, true)
  const last = desk.clips.at(-1)
  assert.equal(last.kind, 'photo')
  assert.ok(last.end <= (frame.samples.length - 1) * frame.dt)
  assert.equal(desk.at(last.t).slow, true)
  assert.deepEqual(desk.at(first.t - 0.7), start)
  assert.equal(JSON.stringify([frame, events]), original)
})

test('rivalries separate simultaneous hits, counters, passes and blocks on a sparse grid', () => {
  const d = direct(
    {
      seats: ['C', 'H'],
      dt: 0.2,
      scores: [
        [
          { seat: 'C', time: 9 },
          { seat: 'H', time: 10 },
        ],
      ],
      samples: Array.from({ length: 51 }, (_, i) => [
        [i * 10],
        [i * 10 + (i < 5 ? -4 : i < 7 ? 1 : i < 9 ? -1 : 4)],
      ]),
    },
    [
      { kind: 'kick', seat: 'C', other: 'H', t: 1 },
      { kind: 'kick', seat: 'H', other: 'C', t: 1 },
      { kind: 'kick', seat: 'C', other: 'H', t: 2.2 },
      { kind: 'kick', seat: 'C', other: 'H', t: 3.6 },
      { kind: 'block', seat: 'H', other: 'C', t: 5 },
      { kind: 'kick', seat: 'H', other: 'C', t: 7 },
    ],
  )
  assert.deepEqual(d.rivals[0].C, { hits: 3, counters: 1, passes: 0 })
  assert.deepEqual(d.rivals[0].H, { hits: 2, counters: 0, passes: 1 })
  assert.equal(d.clips[0].kind, 'mutual')
  assert.equal(d.at(1).partner, 1)
})

test('first contact follows wind-up, a block belongs to the defending seat', () => {
  const first = play(0.16)
  const parry = first.impacts.find((event) => event.kind === 'block')
  assert.deepEqual([parry.from, parry.to], [0, 1])
  assert.equal(play(0).impacts.length, 0)
  assert.ok(play(0).poses[0].strike.drive < 0.1)
  assert.equal(play(parry.t).poses[0].strike.drive, 1)
  assert.equal(first.poses[1].guard, 1)
  assert.ok(parry.power < first.impacts.find((event) => event.kind === 'kick').power)
  assert.ok(play(parry.t + 0.13).poses[0].strike.drive < 0.1)
})

test('simultaneous opening kicks take different lines and trigger opposite reactions', () => {
  const riders = ['A', 'B']
  const samples = Array.from({ length: 7 }, (_, k) =>
    [-1, 1].map((side) => [6 * k, side * (k ? 2 : 0.92), 30, 100, 65, k === 1 ? 32 : 0, k === 1 ? -side : 0]),
  )
  const pair = combat(
    { samples, seats: riders, dt: 0.2 },
    riders.map((seat, i) => ({ t: 0.2, kind: 'kick', seat, other: riders[1 - i] })),
    path,
  )
  const { impacts, poses } = pair(0.15)
  assert.equal(impacts.length, 2)
  assert.ok(Math.abs(poses[0].strike.y - poses[1].strike.y) > 0.3)
  const [left, right] = pair(impacts[0].t + 0.12).poses
  assert.ok(left.shock < 0 && right.shock > 0)
  assert.ok(pair(1).poses.every((p) => p.shock === 0 && !p.strike))
})

test('seeking across crashes preserves replay state and bounded rider positions', () => {
  const original = JSON.stringify(frame)
  const first = JSON.stringify(play(0.346))
  for (let tick = frame.samples.length * 12 - 1; tick >= 0; tick--) {
    const { poses } = play(tick / 60)
    for (const p of poses) {
      assert.ok(Number.isFinite(p.contact.x) && Number.isFinite(p.contact.s))
      assert.equal(p.surge, undefined)
      assert.equal(p.lunge, undefined)
      assert.ok(Math.abs(p.spill) <= 1)
      for (const n of Object.values(p)) if (typeof n === 'number') assert.ok(Number.isFinite(n))
    }
  }
  assert.equal(JSON.stringify(play(0.346)), first)
  assert.equal(JSON.stringify(frame), original)
  const fall = events.find((e) => e.kind === 'fall')
  const down = frame.seats.indexOf(fall.seat)
  assert.ok(Math.abs(play(fall.contact + 0.8).poses[down].wreck.bank) > 0.9)
  assert.equal(play(fall.end).poses[down].wreck, undefined)
  assert.equal(combat(frame, [], path)(0.15).impacts.length, 0)
})

test('flight, run and remount use recorded bodies, including at arbitrary seeks', () => {
  const desk = direct(frame, events)
  const crash = events.find((e) => e.cause === 'traffic')
  const seat = frame.seats.indexOf(crash.seat)
  const at = (age) => play(crash.contact + age).poses[seat].wreck
  const clip = desk.clips.find((c) => c.kind === 'eject')
  assert.ok(clip.start < crash.contact && clip.end > crash.end)
  assert.equal(desk.at(crash.end - 0.02).follow, seat)
  assert.equal(at(-0.001), undefined)
  const top = at(crash.land / 2)
  assert.ok(top.height > top.h + 2 && top.s < top.rs)
  const parked = at(crash.run)
  assert.equal(parked.height, 0)
  const returning = at((crash.run + crash.lift) / 2)
  assert.equal(returning.phase, 'run')
  assert.ok(returning.rs > parked.s && returning.rs < parked.rs)
  assert.equal(returning.s, parked.s)
  assert.ok(Math.abs(at(crash.lift).bank) > 1.3)
  assert.equal(Math.abs(at(crash.mount).bank), 0)
  const seated = at(crash.end - crash.contact - 0.001)
  assert.ok(seated.sit > 0.99 && seated.x === seated.rx && seated.s === seated.rs)
  assert.deepEqual(at(crash.land / 2), top)
  assert.deepEqual(at((crash.run + crash.lift) / 2), returning)
})

test('legacy falls stay attached, rail impacts emit at the beam and at the contact time', () => {
  const samples = Array.from({ length: 20 }, (_, k) => [[k * 3, 5.9, 14, 0, 50, k > 0 && k < 9 ? 16 : 0, 0]])
  const legacy = combat({ samples, seats: ['H'], dt: 0.2 }, [], path)
  assert.ok(Math.abs(legacy(1).poses[0].spill) > 0.9)
  assert.equal(legacy(2).poses[0].spill, 0)
  assert.equal(legacy(1).poses[0].wreck, undefined)
  const rail = { kind: 'rail', seat: 'H', contact: 0.12, s: 1.9, x: 6.86, side: -1, t: 0.2, strength: 7 }
  const hit = combat({ samples, seats: ['H'], dt: 0.2 }, [rail], path)
  assert.equal(hit(0.119).impacts.length, 0)
  assert.equal(hit(0.12).impacts[0].point.x, 7.28)
  assert.equal(hit(0.12).poses[0].contact.x, 6.86)
})

test('oncoming impact respects sub-tick contact and rewinds cleanly', () => {
  const event = { kind: 'traffic', seat: 'A', t: 0.2, contact: 0.075, s: 5.1, x: -1.64, side: 1 }
  const sample = (s) => [[s, -1.64, 68, 100, 55, 0, 0]]
  const replay = combat({ seats: ['A'], dt: 0.2, samples: [sample(0), sample(9)] }, [event], path)
  const hit = replay(0.075).impacts[0]
  assert.equal(hit.age, 0)
  assert.equal(hit.point.x, event.x)
  assert.ok(replay(0.125).poses[0].pitch > 0.5)
  assert.equal(replay(0.074).impacts.length, 0)
  assert.deepEqual(replay(0.075).impacts[0], hit)
})

test('pile-up clip, articulated joints, pose-dependent recovery and shortest-arc rotations', () => {
  const pileup = events.find((e) => e.kind === 'pileup')
  const clip = direct(frame, events).clips.find((c) => c.kind === 'pileup')
  assert.deepEqual([clip.a, clip.b, clip.t], [pileup.seat, pileup.other, pileup.contact])
  const falls = events.filter((e) => e.kind === 'fall')
  assert.ok(falls.some((c) => c.rest === 'back') && falls.some((c) => c.rest === 'front'))
  for (const c of falls) {
    const at = (age) => wreck(c, c.contact + age)
    const first = at(0.12)
    assert.equal(first.rig.blend, 0)
    assert.equal(first.rig.row.length, 56)
    assert.notDeepEqual(first.rig.row.slice(24), at(0.34).rig.row.slice(24))
    const rising = at(c.rise + 0.27)
    assert.ok(rising.rig.blend > 0 && rising.rig.blend < 1)
    assert.equal(at(c.run).rig.blend, 1)
    assert.deepEqual(at(0.12), first)
    for (let k = 0; k < c.frames.length - 1; k++) {
      const row = trajectory(c, (k + 0.5) / c.fps)
      for (const i of [9, 16, 20, 36, 52]) assert.ok(Math.hypot(...row.slice(i, i + 4)) > 7000)
    }
  }
})

test('deformation persists on the struck vehicle and resets during reverse seeks and pool reuse', () => {
  const log = damageLog(frame, events)
  const impact = events.find((e) => e.kind === 'traffic' && e.strength > 33)
  const list = log.cars[impact.car]
  let applied = []
  const update = damageUpdates((hits) => (applied = hits))
  update(list, impact.contact - 0.01)
  assert.deepEqual(applied, [])
  update(list, impact.contact)
  const damaged = applied
  assert.ok(damaged.length)
  update(list, 75)
  assert.equal(applied, damaged)
  update([], 75)
  assert.deepEqual(applied, [])
  update(list, impact.contact)
  assert.deepEqual(applied, damaged)
  update(list, impact.contact - 0.01)
  assert.deepEqual(applied, [])
  const hit = damaged.at(-1)
  const debris = fragment(hit, hit.t + 0.09, true)
  assert.ok(debris.h > 0.24)
  assert.ok(fragment(hit, hit.t + 5, true).h < 0.1)
  assert.deepEqual(fragment(hit, hit.t + 0.09, true), debris)
  assert.ok(forkBend(log.bikes[impact.seat]).bend > 0.07)
  assert.ok(damageLog({ ...frame, ragdoll: false }, events).bikes[impact.seat].length === 0)
  // Exercise the actual vertex routines without needing a browser or WebGL.
  const attribute = (...rows) => ({
    count: rows.length,
    getX: (i) => rows[i][0],
    getY: (i) => rows[i][1],
    getZ: (i) => rows[i][2],
    setXYZ: (i, ...p) => (rows[i] = p),
    setX: (i, x) => (rows[i][0] = x),
  })
  const p = attribute([hit.offset, 0.9, 2.28], [0, 0.85, -2.1])
  const color = attribute([1, 1, 1], [1, 1, 1])
  dentCar(p, color, damaged, false)
  assert.ok(p.getZ(0) < 2.13 && p.getY(0) > 0.9)
  assert.equal(p.getZ(1), -2.1)
  assert.ok(color.getX(0) < 1)
  const lamp = attribute([hit.side * 0.62, 0.71, 2.302])
  dentCar(lamp, color, damaged, true)
  assert.ok(color.getX(0) < 0.04)
  const fork = attribute([0.112, 0.328, -0.74], [0, 0.77, 0.84])
  const uv = attribute([0.25, 0], [0.75, 0])
  const nose = log.bikes[impact.seat].find((h) => h.t === impact.contact && h.nose)
  dentBike(fork, uv, [nose], ['lamp', 'housing'])
  assert.ok(fork.getZ(0) > -0.69)
  assert.equal(fork.getZ(1), 0.84)
  assert.equal(uv.getX(0), 0.75)
})

test('soft-body samples move attached parts, rebound and restore an untouched pooled vehicle', () => {
  const hit = events.find((e) => e.kind === 'traffic')
  const log = damageLog(frame, events)
  const field = log.cars[hit.car].field
  assert.equal(field.cells, 990)
  assert.equal(log.bikes[hit.seat].field.cells, 120)
  assert.equal(shellAt(field, hit.contact - 0.001), null)
  const delta = (pose) => attachment(pose, 0.64, 0.58, 2.35)[2]
  assert.equal(delta(shellAt(field, hit.contact)), 2.35)
  const peak = shellAt(field, hit.contact + 0.0333)
  const settled = shellAt(field, hit.contact + 2)
  assert.ok(delta(peak) < delta(settled) && delta(settled) < 2.2)
  assert.ok(attachment(settled, -0.64, 0.58, 2.35)[2] > 2.3)
  assert.equal(shellAt(field, hit.contact + 6), settled)
  const position = {
    array: new Float32Array([0.64, 0.58, 2.35, 0, 0.58, -2.35]),
    copyArray(a) {
      this.array.set(a)
    },
  }
  const geometry = { attributes: { position } }
  const original = position.array.slice()
  flexMesh(geometry, peak)
  const bent = position.array.slice()
  assert.ok(Math.abs(bent[2] - delta(peak)) < 0.00001)
  // The pressure wave reaches the rear briefly, without permanent collapse.
  assert.ok(Math.abs(bent[5] - original[5]) < 0.01)
  flexMesh(geometry, settled)
  assert.ok(Math.abs(position.array[5] - original[5]) < 0.003)
  assert.notDeepEqual(position.array, bent)
  flexMesh(geometry, null)
  assert.deepEqual(position.array, original)
  flexMesh(geometry, shellAt(field, hit.contact + 0.0333))
  assert.deepEqual(position.array, bent)
})

test('a secondary impact redirects a running rider without teleporting or anticipating the hit', () => {
  const c = events.find((e) => e.cause === 'traffic')
  const hit = (c.run + c.lift) / 2
  const [s, x, , yaw] = c.frames.at(-1)
  const redirected = {
    ...c,
    redirects: [{ at: hit, lift: c.lift, side: c.side, s, x, yaw }],
    frames: [...c.frames, [s - 4, ...c.frames.at(-1).slice(1)]],
    lift: c.lift + 1,
    mount: c.mount + 1,
    ignition: c.ignition.map((t) => t + 1),
    end: c.end + 1,
  }
  const pos = (crash, age) => {
    const { rs, rx } = wreck(crash, c.contact + age)
    return [rs, rx]
  }
  assert.deepEqual(pos(redirected, hit - 0.1), pos(c, hit - 0.1))
  const [rs, rx] = pos(redirected, hit + 0.0001)
  const [a, b] = pos(c, hit)
  assert.ok(Math.hypot(rs - a, rx - b) < 0.002)
  const [newS, newX] = pos(redirected, redirected.lift)
  const [oldS, oldX] = pos(c, c.lift)
  assert.ok(Math.hypot(newS - oldS + 4, newX - oldX) < 1e-6)
})

test('suit abrasions begin at landing, follow the supporting side and rewind with the race', () => {
  const fall = events.find((e) => e.kind === 'fall' && e.frames && e.land > 0)
  const seat = frame.seats.indexOf(fall.seat)
  const land = fall.contact + fall.land
  for (const [rest, side, active] of [
    ['left', 1, 0],
    ['right', -1, 1],
    ['front', -1, 0],
    [undefined, 1, 1],
  ]) {
    const life = raceLife(frame, [{ ...fall, rest, side }])
    const at = (t) => life.pose(seat, t, [0, 0, 0, 100, 25, 0, 0]).scuffs
    assert.deepEqual(at(land - 0.01), [0, 0])
    const end = at(fall.end)
    assert.ok(end[active] > at(land + 0.14)[active] && at(land + 0.14)[active] > 0)
    assert.equal(end[1 - active], 0)
    assert.deepEqual(at(0), [0, 0])
    assert.deepEqual(at(fall.end), end)
  }
})

test('race cues follow contacts and retain per-side damage across an arbitrary seek', () => {
  const before = JSON.stringify([frame, events])
  const life = raceLife(frame, events)
  const end = (frame.samples.length - 1) * frame.dt
  const at = (i, t) => life.pose(i, t, [frame.course.length, 0, 35, 100, 25, 0, 0])
  const saw = new Set()
  for (let n = 0; n < (end + 10) * 20; n++) {
    for (let i = 0; i < frame.seats.length; i++) {
      const p = at(i, n / 20)
      for (const [key, value] of Object.entries(p)) {
        if (typeof value !== 'number') continue
        assert.ok(Number.isFinite(value), key)
        if (Math.abs(value) > 0.16) saw.add(key)
      }
    }
  }
  for (const key of [
    'look',
    'tuck',
    'wave',
    'flick',
    'parry',
    'wobble',
    'pitch',
    'foot',
    'wet',
    'wipe',
    'fist',
    'slap',
    'point',
  ]) {
    assert.ok(saw.has(key), 'missing cue ' + key)
  }
  const crash = events.find((e) => e.cause === 'traffic')
  const seat = frame.seats.indexOf(crash.seat)
  const damaged = at(seat, crash.end)
  assert.ok(damaged.damage.includes(1))
  assert.deepEqual(at(seat, 0).damage, [0, 0])
  assert.deepEqual(at(seat, crash.end), damaged)
  const strongest = events.filter((e) => e.kind === 'fall').sort((a, b) => b.strength - a.strength)[0]
  assert.equal(life.phone.t, strongest.contact)
  assert.equal(life.phone.a, strongest.seat)
  assert.equal(life.after(end - 0.01), undefined)
  assert.equal(life.after(end + 3).focus, frame.seats.indexOf(frame.scores[0][0].seat))
  assert.notEqual(life.after(end + 8).other, -1)
  for (const kind of ['start', 'cough', 'spray'])
    assert.ok(
      life.sounds.some((s) => s.kind === kind),
      kind,
    )
  assert.ok(life.water.some((p) => p.passes.length >= 2) && life.mud.length)
  assert.equal(JSON.stringify([frame, events]), before)
})

test('a disabled bike stays beside the runner, crosses once and rolls to a stop', () => {
  const c = events.find((e) => e.cause === 'traffic')
  const push = c.contact + c.mount + 0.46
  const disabled = { ...c, ignition: undefined, push, cross: push + 3, end: push + 3.1 }
  const start = wreck(disabled, push),
    line = wreck(disabled, disabled.cross)
  assert.equal(start.phase, 'push')
  assert.equal(start.sit, 0)
  assert.equal(Math.abs(line.bank), 0)
  assert.ok(Math.abs(line.s - start.s - 6.75) < 1e-6)
  assert.ok(Math.abs(line.rx - line.x) > 0.47)
  assert.equal(line.s, line.rs)
  const beyond = wreck(disabled, disabled.cross + 1)
  assert.ok(beyond.s > line.s && beyond.s - line.s < 2.25)
  assert.deepEqual(wreck(disabled, push), start)
  assert.equal(wreck(c, c.ignition[0] + 0.06).phase, 'start')
})

test('a missed attack cannot taunt, a return kick interrupts the wave, and a solo crossing leaves the visor dry', () => {
  const f = {
    seats: ['B', 'H'],
    dt: 0.2,
    course: { sun: 0, length: 200 },
    samples: Array.from({ length: 53 }, (_, i) => [
      [4 * i, 2, 20, 100, 50, 0, 0],
      [4 * i, -3, 20, 100, 50, 0, 0],
    ]),
    scores: [
      [
        { seat: 'B', place: 1, time: 10 },
        { seat: 'H', place: 2, time: null },
      ],
    ],
  }
  const kick = { kind: 'kick', seat: 'B', other: 'H', t: 1 }
  const again = { ...kick, t: 2.4 }
  const reply = { ...kick, seat: 'H', other: 'B', t: 2.95 }
  const life = raceLife(f, [kick, again, reply])
  assert.equal(life.pose(0, 1.54, []).wave, 0)
  assert.ok(life.pose(0, 2.89, []).wave < -0.9)
  assert.equal(life.pose(0, 3.03, []).wave, 0)
  assert.equal(life.pose(0, 7.16, []).wet, 0)
  assert.equal(life.after(18).other, -1)
  assert.equal(raceLife(f, []).phone, null)
})

test('old single-seat rail events without a normal retain finite steering through rewind', () => {
  const life = raceLife(frame, [{ seat: 'A', kind: 'rail', t: 1 }])
  assert.ok(Number.isFinite(life.pose(0, 1.07, []).wobble))
  assert.deepEqual(life.pose(0, 0.93, []).damage, [0, 0])
})

test('outbound traffic changes lanes, stops and rejoins without moving backwards on rewind', () => {
  const car = { s: 120, x: 5, v: 24, change: 10, waits: [[2, 24, 4, 192, 6]] }
  assert.deepEqual(
    [0, 2, 3, 4, 5, 6, 7, 10, 11].map((t) => carDistance(car, t)),
    [120, 168, 186, 192, 192, 192, 195, 240, 264],
  )
  assert.equal(carDistance(car, 3), 186)
  assert.equal(carLane(car, 10), 5)
  assert.ok(Math.abs(carLane(car, 14.5) - 1.8) < 1e-6)
  assert.equal(carLane(car, 19), 5)
})

function audioStage(world, events = [], sounds = []) {
  const loops = new Map(),
    shots = [],
    hits = []
  const mixer = {
    has() {
      return true
    },
    begin() {
      loops.clear()
    },
    end() {},
    stop() {
      loops.clear()
    },
    loop(key, name, bus, level, pitch = 1, pan = 0, filter, position) {
      assert.ok([level, pitch, pan].every(Number.isFinite), key)
      assert.ok(level >= 0 && pitch > 0 && Math.abs(pan) <= 1)
      loops.set(key, { name, bus, level, pitch, pan, position })
    },
    shot(name, level, pan) {
      shots.push(name)
      hits.push({ name, level, pan })
    },
  }
  const frame = {
    seats: ['B', 'D'],
    dt: 0.2,
    course: { world, phase: 0, length: 3200, traffic: [{ s: 150, x: -3, v: -20 }] },
    series: { bikes: { B: 'light', D: 'power' } },
  }
  const player = soundscape(mixer, frame, events, { sounds })
  const primary = [100, 2, 55, 100, 50, 0]
  const rival = [105, 4, 46, 100, 60, 0]
  const draw = (t, state = {}) =>
    player.draw({ t, rider: primary, riders: [primary, rival], seat: 0, ...state })
  return { player, loops, shots, draw, primary, hits, rival, mixer, car: frame.course.traffic[0] }
}

test('RPM, direction and Doppler follow gear and relative motion', () => {
  assert.equal(gearAt(78), 6)
  assert.ok(revs(44, 'sport') < revs(43.9, 'sport'))
  assert.ok(revs(67, 'sport') > revs(65, 'sport'))
  assert.ok(revs(55, 'light') > revs(55, 'power'))
  assert.equal(relative(9, 2, 58, 58).shift, 1)
  assert.ok(relative(11, -5, -20, 55).shift > 1)
  assert.ok(relative(-11, -5, -20, 55).shift < 1)
  const { draw, loops } = audioStage('city')
  draw(1.8)
  assert.equal(loops.get('engine').name, 'light')
  assert.equal(loops.get('rival1').name, 'power')
  assert.ok(loops.get('car0').pan < 0)
  draw(1.9, { front: true })
  assert.ok(loops.get('car0').pan > 0)
})

test('each route layers its own ambience with the stage score and timed weather', () => {
  for (const [world, layer] of Object.entries({
    coast: 'sea1',
    city: 'town',
    pass: 'storm1',
    forest: 'verge1',
    snow: 'snow1',
    dunes: 'dune',
  })) {
    const { draw, loops, shots } = audioStage(world)
    draw(2.5)
    draw(2.55)
    assert.equal(loops.get(layer).bus, 'ambient')
    const tracks = {
      coast: 'breakwater',
      forest: 'breakwater',
      snow: 'midnight',
      city: 'midnight',
      pass: 'midnight',
      dunes: 'redline',
    }
    assert.equal(loops.get('backing').name, tracks[world])
    assert.equal(shots.includes('thunder'), world === 'pass')
    const base = loops.get('backing').level
    draw(2.6, { phone: { s: 98, x: 8, t: 2.4 } })
    assert.ok(loops.get('backing').level < base)
  }
})

test('seeking, camera changes and pauses never replay stale one-shots', () => {
  const { draw, shots, primary, player, loops } = audioStage(
    'pass',
    [],
    [
      { i: 0, t: 1, kind: 'spray' },
      { i: 1, t: 1, kind: 'cough' },
    ],
  )
  primary.impacts = [{ kind: 'traffic', t: 1, side: 1, power: 1, to: 0, from: 0 }]
  draw(0.9)
  draw(1.04)
  draw(1.04)
  draw(1.08, { seat: 1 })
  assert.deepEqual(shots, ['spray', 'crash'])
  player.pause()
  assert.equal(loops.size, 0)
  draw(0.95)
  draw(1.05, { seek: true })
  draw(1.06)
  assert.equal(shots.length, 2)
  draw(0.95)
  draw(1.01)
  assert.deepEqual(shots, ['spray', 'crash', 'spray', 'crash'])
})

test('boost, landing, running and restart respond to the recorded rider; ghost hits stay local', () => {
  const { draw, loops, shots, primary } = audioStage('forest', [], [{ i: 0, t: 0.48, kind: 'start' }])
  draw(0.05)
  primary[5] = 2
  draw(0.1)
  primary[5] = 16
  primary.wreck = { phase: 'slide', stride: 0, h: 0, bank: 1.3, stop: 2, age: 0.5, side: -1 }
  draw(0.2)
  assert.equal(loops.has('engine'), false)
  assert.equal(loops.get('slide').name, 'steel')
  Object.assign(primary.wreck, { phase: 'run', stride: 3.4, running: 1, age: 2.5 })
  draw(0.3)
  assert.equal(loops.has('slide'), false)
  draw(0.5)
  assert.deepEqual(shots, ['boost', 'boot', 'start'])
  const ghost = [110, 4, 32, 100, 65, 0]
  const driver = { rider: ghost, seat: -1, driver: true }
  Object.assign(ghost, { hit: 0, steer: 0.13 })
  draw(0.4, driver)
  Object.assign(ghost, { hit: 1, impact: 'rail' })
  draw(0.5, driver)
  assert.deepEqual(shots, ['boost', 'boot', 'start', 'rail'])
})

test('nearby pileups use the impact point, retain the local strike and cap simultaneous hits', () => {
  const { draw, shots, hits, primary, rival, loops } = audioStage('city')
  primary.point = { pos: { x: 7, z: 1 }, yaw: 0 }
  const hit = { t: 3.1, side: 1, power: 1, to: 1, from: 1, point: { x: 4, z: 1 } }
  primary.impacts = [
    { ...hit, kind: 'kick', move: 'chain', from: 0 },
    { ...hit, kind: 'block', to: 0, power: 0.42 },
    { ...hit, kind: 'traffic' },
    { ...hit, kind: 'scrape' },
    { ...hit, kind: 'rail', point: { x: 14, z: 1 } },
    { ...hit, kind: 'bump', point: { x: 28, z: 1 } },
  ]
  draw(3)
  const before = loops.get('backing').level
  draw(3.15)
  assert.deepEqual(shots, ['chain', 'crash', 'rail'])
  assert.ok(hits[1].pan < 0 && hits[2].pan > 0 && hits[1].level < hits[0].level)
  assert.ok(loops.get('backing').level < before)
  rival[0] = 160
  primary.impacts = [{ ...hit, t: 3.61, kind: 'traffic', point: null }]
  draw(3.62)
  assert.equal(shots.length, 3)
  primary.impacts = [{ ...hit, t: 3.65, kind: 'rail' }]
  draw(3.7, { front: true })
  assert.equal(shots.length, 4)
  assert.ok(hits[3].pan > 0)
  assert.equal(loops.get('backing').level, before)
})

test('podium music starts at the sought offset, falls back on decode failure and ends on rewind', () => {
  const { draw, loops, mixer } = audioStage('snow')
  draw(85, { outro: 4.25 })
  assert.equal(loops.get('podium').position, 4.25)
  assert.equal(loops.get('stands').name, 'fans')
  assert.equal(loops.has('lead'), false)
  draw(19)
  assert.equal(loops.has('podium'), false)
  assert.equal(loops.get('backing').name, 'midnight')
  mixer.has = () => false
  draw(81, { outro: 0.25 })
  assert.equal(loops.has('podium'), false)
  assert.ok(loops.get('backing').level > 0)
})

test('oncoming cars throw a single stereo bow wave, without false passes on cuts or impacts', () => {
  const { draw, loops, hits, primary, car } = audioStage('coast')
  draw(2.47)
  assert.equal(loops.get('car0').name, 'sedan')
  draw(2.54)
  draw(2.57)
  assert.equal(hits.filter((h) => h.name === 'passby').length, 1)
  assert.ok(hits[0].pan < 0)
  car.vehicle = 'tanker'
  draw(2.46, { front: true })
  assert.equal(loops.get('car0').name, 'diesel')
  draw(2.53, { front: true })
  assert.ok(hits[1].pan > 0 && hits[1].level > hits[0].level)
  draw(2.43)
  draw(2.58, { seek: true })
  draw(2.46)
  draw(2.53, { seat: 1 })
  primary[1] = car.x
  draw(2.46)
  draw(2.53)
  assert.equal(hits.length, 2)
})

test('a braking horn stays with the car, including a reversed camera and a seek into the warning', () => {
  const { draw, loops, car } = audioStage('city')
  Object.assign(car, { horn: 'D', brake: 2, x: 5, swerve: -0.54 })
  draw(1.95)
  assert.ok(!loops.has('horn0'))
  Object.assign(car, { tip: 2.9, origin: car.x }) // A later crash must neither erase nor restart the warning.
  draw(2.15)
  assert.ok(loops.get('horn0').pan > 0)
  draw(2.4, { front: true, seek: true })
  assert.ok(loops.get('horn0').pan < 0)
  assert.ok(Math.abs(loops.get('horn0').position - 0.4) < 0.00001)
  draw(3)
  assert.ok(!loops.has('horn0'))
  car.waits = [[2.65, -15, 3, 95, 5]]
  draw(3.1)
  assert.equal(loops.get('tyres0').level, 0)
})

test('corner load, throttle lift and secondary impacts follow motion without retriggering', () => {
  const { draw, primary, loops, hits } = audioStage('forest')
  primary.point = { turn: 0 }
  draw(0.02)
  assert.ok(!loops.has('contact'))
  primary.point.turn = 0.004
  primary[5] = 2
  draw(0.1)
  assert.ok(loops.get('contact').pan < 0)
  assert.equal(loops.get('induction').name, 'plenum')
  primary.ax = -12
  primary[5] = 0
  draw(0.2)
  assert.ok(!loops.has('contact'))
  primary[2] -= 2
  draw(0.3)
  draw(0.35)
  assert.equal(hits.filter((h) => h.name === 'overrun').length, 1)
  primary.impacts = [
    { kind: 'fall', t: 0.43, from: 0, to: 0, power: 0.94 },
    { kind: 'fall', t: 0.54, from: 0, to: 0, power: 0.44 },
    { kind: 'land', t: 0.68, from: 0, to: 0, power: 0.78 },
  ]
  draw(0.46)
  draw(0.59)
  draw(0.72)
  assert.deepEqual(
    hits.slice(-3).map((h) => h.name),
    ['dent', 'dent', 'fabric'],
  )
  assert.ok(hits.at(-2).level < hits.at(-3).level / 2)
})

test('the same fall has a heavy first contact, quieter rebounds and stable framing on rewind', () => {
  const [race, log] = JSON.parse(
    gunzipSync(readFileSync(new URL('../games/moto/exhibition.json.gz', import.meta.url))),
  )
  const fall = log.find((e) => e.kind === 'fall' && e.strikes?.length >= 3)
  const at = combat(race, log, path)
  const seat = race.seats.indexOf(fall.seat)
  const impact = (age) =>
    at(fall.contact + age).impacts.find((h) => h.to === seat && h.kind === 'fall' && h.age < 0.001)
  const [first, second, third] = fall.strikes.map(impact)
  assert.ok(first.power > 2 * second.power && second.power > third.power)
  const time = fall.contact + fall.land
  const view = at(time).poses[seat].wreck.view
  assert.ok(Object.values(view).every(Number.isFinite))
  at(fall.end)
  assert.deepEqual(at(time).poses[seat].wreck.view, view)
  // Camera smoothing must not move the actual bike or the ragdoll.
  const normal = trajectory(fall, fall.land)
  const w = at(time).poses[seat].wreck
  assert.ok(Math.abs(w.s - normal[0]) < 1e-5 && Math.abs(w.rs - normal[5]) < 1e-5)
})

test('landings attenuate with separation and slide noise follows real ground speed', () => {
  const { draw, primary, hits, loops } = audioStage('city')
  const w = (primary.wreck = {
    rs: 100,
    rx: 2,
    phase: 'slide',
    age: 0.2,
    stop: 2,
    h: 0,
    bank: 1,
    slideSpeed: 12,
    side: 1,
  })
  const impact = { kind: 'land', t: 0.1, from: 0, to: 0, power: 0.7, side: 1 }
  primary.impacts = [impact]
  draw(0)
  draw(0.12)
  const loud = loops.get('slide').level
  Object.assign(w, { rs: 124, rx: 4, slideSpeed: 1.4 })
  primary.impacts = [{ ...impact, t: 0.3 }]
  draw(0.32)
  assert.ok(hits[1].level < hits[0].level * 0.12)
  assert.ok(hits[1].pan > 0)
  assert.ok(loops.get('slide').level < loud * 0.2)
})

test('impact voices have smooth onsets, decaying tails and a continuous starter', () => {
  const bank = contactVoices({
    createBuffer(_, n) {
      const pcm = new Float32Array(n)
      return { getChannelData: () => pcm }
    },
  })
  const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length)
  for (const name of ['crash', 'rail', 'bump', 'dent', 'fabric', 'boot', 'lift', 'cough', 'clang', 'pop', 'spring', 'slap', 'squeak']) {
    const pcm = bank.get(name).getChannelData(0)
    assert.ok(
      pcm.every((x) => Number.isFinite(x) && Math.abs(x) <= 1),
      name,
    )
    const body = rms(pcm.subarray(360, 1800))
    assert.ok(body > 0.01 && rms(pcm.subarray(0, 60)) < body * 0.15, name)
    assert.ok(rms(pcm.subarray(-100)) < body * 0.12, name)
  }
  const crank = bank.get('cough').getChannelData(0)
  for (let i = 1200; i < 8400; i += 600) assert.ok(rms(crank.subarray(i, i + 600)) > 0.04)
})

const cast = Object.fromEntries(['GPT', '豆包', '智谱', 'Kimi', '蓝色大肥鱼'].map((name, i) =>
  ['ABCDE'[i], { name, family: name }],
))
function sprint() {
  const board = [...'ADEBC'].map((seat, i) => ({
    seat, time: 70 + i * 4, place: i + 1, points: [25, 18, 15, 12, 10][i],
  }))
  const riders = Object.fromEntries(board.map((r) => [r.seat, { points: r.points }]))
  riders.A.points = 61
  riders.C.points = 60
  return { scores: [board], riders, winner: 'A', turn: 3, dt: 0.2, course: { handling: 1 } }
}
const hit = (t, seat, other, move) => ({ t, seat, other, move, kind: 'kick' })

test('Wild calls distinguish landed actions, blocks, simultaneous hits and an actual title swing', () => {
  const race = sprint()
  const log = [
    { t: 1, kind: 'attack', seat: 'A', move: 'chair' },
    { t: 5, kind: 'block', seat: 'C', other: 'B', move: 'wrench' },
    hit(10, 'C', 'D', 'bat'), hit(10, 'D', 'C', 'kick'),
    { t: 45.2, kind: 'block', seat: 'B', other: 'C' },
    hit(45.4, 'B', 'C', 'kick'),
    { t: 45.4, kind: 'fall', seat: 'C', cause: 'kick' },
  ]
  const calls = wildCalls(race, log, cast)
  assert.deepEqual(wildCalls(race, log, cast), calls)
  assert.doesNotMatch(calls.map((c) => c.text).join(''), /折叠椅|扳手/)
  assert.match(calls.find((c) => c.t === 9.8).text, /闷棍.*侧踢.*同时/)
  assert.match(calls.find((c) => c.t === 45.2).text, /豆包挡住智谱.*0.2 秒.*侧踢.*智谱摔了/)
  assert.match(calls.find((c) => c.t === 70).text, /61 分.*智谱进前 4/)
  assert.match(calls.find((c) => c.t === 82).text, /第 4 名还是豆包/)
  race.riders.C.points--
  assert.ok(!wildCalls(race, log, cast).some((c) => c.key === 'denied'))
  log.push(hit(45.4, 'E', 'C', 'jab'))
  assert.ok(!wildCalls(race, log, cast).some((c) => c.key === 'parryFall'))
})

test('Wild presenter rotates model jokes, uses the real photo margin and follows the chosen rider', () => {
  const race = sprint()
  race.turn = 1
  race.scores[0][1].time = 70.6288
  const log = [hit(1, 'A', 'C', 'chain'), hit(1, 'B', 'C', 'kick'), hit(4, 'A', 'C', 'chain'),
    hit(8, 'E', 'C', 'fish'), hit(13, 'D', 'A', 'bat')]
  const lines = wildCalls(race, log, cast).map((c) => c.text)
  assert.equal(lines.filter((line) => line.includes('和平沟通')).length, 1)
  assert.match(lines.join(''), /蓝色大肥鱼.*咸鱼/)
  assert.match(lines.at(-1), /Kimi 1 下.*0.63 秒/)
  assert.match(wildCalls(race, log, cast, 'B')[0].text, /豆包.*鞋底/)
  const next = wildCalls({ ...race, turn: 2 }, log, cast)
  assert.match(next[0].text, /思维链/)
})

test('all Wild moves have contact poses and mirrored, seekable impact cues', () => {
  for (const move of Object.keys(wildMoves)) {
    for (const side of [-1, 1]) {
      const row = (s, d) => [[s, 0, 20, 100, 60, 0, d], [s - 1, side * 1.1, 20, 100, 60, 0, 0]]
      const race = { seats: ['A', 'B'], samples: [row(0, 0), row(4, 0), row(8, side)], dt: 0.2 }
      const log = [{ t: 0.4, kind: 'attack', seat: 'A', move, side }, hit(0.4, 'A', 'B', move)]
      const play = combat(race, log, path)
      const { poses, impacts } = play(0.2)
      assert.equal(poses[0].strike.move, move)
      assert.equal(impacts[0].move, move)
      assert.equal(impacts[0].side, side)
      assert.ok(poses[0].strike.range > 0)
      play(0.4)
      assert.deepEqual(play(0.2).impacts, impacts)
    }
  }
})

test('Wild snatches distinguish a return hit from an empty swing in a busy duel', () => {
  const theft = { t: 2.6, contact: 2.4, end: 2.8, kind: 'steal', move: 'chair', seat: 'B', other: 'A' }
  const log = [
    hit(2.4,'B','A','flykick'),
    { t:2.4, contact:2.26, kind:'bump', seat:'A', other:'E' },
    { t:2.6, kind:'block', seat:'B', other:'A', move:'chair' },
    theft,
    hit(3,'B','A','chair'),
  ]
  const race = sprint()
  race.course.arsenal=2
  const line = wildCalls(race,log,cast,'B')[0]
  assert.equal(line.t, 2.8)
  assert.match(line.text, /接话快.*GPT.*折叠椅.*豆包.*反手/)
  log[log.length-1] = { t:3, contact:2.8, seat:'B', move:'chair', kind:'miss' }
  const miss = wildCalls(race,log,cast,'B')[0]
  assert.match(miss.text,/打了个寂寞/)
  assert.doesNotMatch(miss.text,/反手就给/)
})

test('Wild chair windup, disarm, spin and cone are time-based across seeks', () => {
  const samples = Array.from({length:26},(_,k)=>[
    [k*6,0,30,100,50,0,k===5?1:0],
    [k*6,1.5,30,100,50,0,k===7?-1:0],
  ])
  const frame = {course:{arsenal:2,handling:1,contacts:[],traffic:[]},dt:.2,seats:['A','B'],samples}
  const log = [
    {t:.2,kind:'windup',seat:'A',move:'chair',side:1,contact:0,end:.8},
    {t:1,kind:'attack',seat:'A',move:'chair',side:1},
    {t:1,kind:'block',seat:'B',other:'A',move:'chair'},
    {t:1,kind:'steal',seat:'B',other:'A',move:'chair',side:-1,contact:.8,end:1.2},
    {t:1.4,kind:'attack',seat:'B',move:'chair',side:-1,returned:true},
    {t:1.4,kind:'miss',seat:'B',move:'chair',contact:1.2},
    {t:1.6,kind:'blind',seat:'A',contact:1.4,end:4.4},
    {t:2,kind:'drop',seat:'A',move:'banana',contact:1.8,side:1,end:2.3},
    {t:2.4,kind:'spin',seat:'B',other:'A',contact:2.3,side:-1,end:3.2,move:'banana'},
  ]
  const play = combat(frame, log, path)
  assert.equal(play(.3).poses[0].strike.move, 'chair')
  assert.equal(play(.81).poses[0].strike.taken,true)
  assert.equal(play(.86).poses[1].strike.returned,true)
  assert.equal(play(1.2).poses[1].strike.miss,true)
  assert.equal(play(1.8).poses[0].strike.move,'banana')
  const mid = play(2.75).poses
  assert.ok(Math.abs(mid[1].yaw+Math.PI)<.0001)
  assert.ok(mid[0].cone>1)
  assert.equal(play(3.2).poses[1].yaw,0)
  assert.equal(play(4.4).poses[0].cone,undefined)
  assert.deepEqual(play(2.75).poses,mid)
})

test('steel commentary and highlights follow the crushed rider back to the right truck', () => {
  const frame = sprint()
  frame.course.loads = [{ car: 7 }]
  frame.seats = ['A', 'B']
  frame.samples = Array.from({ length: 51 }, (_, k) => [[k * 6], [k * 6 + 1]])
  const events = [
    { kind: 'tip', t: 1, contact: .8, car: 4, seat: 'B', cargo: 'drum' },
    { kind: 'tip', t: 3, contact: 2.8, car: 7, seat: 'A', cargo: 'coil', cause: 'traffic' },
    { kind: 'out', t: 4.2, contact: 4.12, item: 0, cause: 'coil', seat: 'B', part: 'both' },
  ]
  const line = wildCalls(frame, events, cast, 'B').find(e => e.key === 'coilB')
  assert.match(line.text, /GPT撞翻.*豆包.*钢卷.*豆饼.*退赛/)
  const tip = wildCalls(frame, events, cast, 'A').find(e => e.key === 'tipcoil')
  assert.match(tip.text, /GPT.*迎面撞.*钢卷/)
  const director = direct(frame, events)
  const clip = director.clips.find(c => c.kind === 'flatten')
  assert.ok(Math.abs(clip.start - 2) < 1e-6)
  assert.equal(director.at(4.12).follow, 1)
  assert.ok(director.at(4.12).slow)
  assert.equal(director.at(5.7).follow, 1)
})
