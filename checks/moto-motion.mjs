import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { racingLine } from '../public/games/moto/trajectory.js'
import { combat } from '../public/games/moto/combat.js'
import { raceLife } from '../public/games/moto/story.js'
import { challenge } from '../public/games/moto/ghost.js'
import { carDistance } from '../public/games/moto/damage.js'

const load = (name) => JSON.parse(gunzipSync(readFileSync(new URL(name, import.meta.url))))
const [modern, events] = load('../games/moto/exhibition.json.gz')
const [legacy, oldEvents] = load('./fixtures/moto-pre-handling.json.gz')
const path = (s, x) => ({ pos: { s, x } })
const row = (s, x, v, vx) => [[s, x, v, 100, 30, 0, 0, vx]]
const close = (a, b, tol = 0.00001) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`)
test('a lateral reversal between equal positions retains its apex and endpoint velocities', () => {
  const line = racingLine(
    { samples: [row(0, 1, 30, 1), row(6, 1, 30, -1)], dt: 0.2, seats: ['A'], course: { handling: 1 } },
    [],
    0,
  )
  close(line(0.1).x, 1.05)
  close((line(0.0001).x - line(0).x) / 0.0001, 1, 0.001)
  close((line(0.2).x - line(0.1999).x) / 0.0001, -1, 0.001)
})

test('two contacts inside one tick preserve both impulses and do not brake early', () => {
  const course = {
    handling: 1,
    contacts: [
      [0.05, 'A', 2, 0.1, 40, 30, 2, -1],
      [0.15, 'A', 5, 0, 30, 10, -1, 3],
    ],
  }
  const line = racingLine(
    { samples: [row(0, 0, 40, 2), row(5.5, 0.15, 10, 3)], dt: 0.2, seats: ['A'], course },
    [],
    0,
  )
  for (const [t, , s, x, vin, vout, ix, ox] of course.contacts) {
    close(line(t).s, s)
    close(line(t).x, x)
    close(line(t - 0.0001).speed, vin)
    close(line(t + 0.0001).speed, vout)
    close((x - line(t - 0.0001).x) / 0.0001, ix)
    close((line(t + 0.0001).x - x) / 0.0001, ox)
  }
})

test('the live exhibition follows recorded tyres at every decision and every impact', () => {
  assert.equal(modern.course.handling, 1)
  const lines = modern.seats.map((_, i) => racingLine(modern, events, i))
  for (const [j, rows] of modern.samples.entries())
    for (const [i, r] of rows.entries()) {
      if (r[5] & 16) continue
      const p = lines[i](j * modern.dt)
      close(p.s, r[0], 0.003)
      close(p.x, r[1], 0.001)
    }
  for (const [t, id, s, x] of modern.course.contacts) {
    const p = lines[modern.seats.indexOf(id)](t)
    close(p.s, s, 0.004)
    close(p.x, x, 0.001)
  }
})

test('old and current races have continuous takeoff, collision, remount and finish positions', () => {
  for (const [frame, log] of [
    [legacy, oldEvents],
    [modern, events],
  ]) {
    const bytes = JSON.stringify([frame, log])
    const play = combat(frame, log, path)
    const life = raceLife(frame, log)
    const at = (t) =>
      play(t).poses.map(({ contact: p, wreck: w }, i) => {
        const r = [(w || p).s, (w || p).x, p.speed]
        life.pose(i, t, r)
        return { s: r[0], x: r[1], w: !!w }
      })
    let last = at(0)
    const times = new Set()
    for (let i = 1; i < frame.samples.length * frame.dt * 120; i++) times.add(i / 120)
    for (const e of log)
      for (const t of [e.contact, e.end, e.time])
        if (t > 0) {
          times.add(t - 0.00001)
          times.add(t)
          times.add(t + 0.00001)
        }
    let prev = 0
    for (const t of [...times].sort((a, b) => a - b)) {
      const riders = at(t)
      for (const [i, b] of riders.entries()) {
        const a = last[i]
        assert.ok(
          Math.abs(a.x - b.x) < (b.w || a.w ? 42 : 12) * (t - prev) + 0.001,
          `lateral jump at ${t} #${i}`,
        )
        assert.ok(Math.abs(a.s - b.s) < 100 * (t - prev) + 0.003, `forward jump at ${t} #${i}`)
      }
      prev = t
      last = riders
    }
    const expected = at(0.2)
    at(17.864)
    assert.deepEqual(at(0.2), expected)
    assert.equal(JSON.stringify([frame, log]), bytes)
  }
})

test('ghost steering and bumper response are independent of render rate', () => {
  const car = { s: 19, v: 12, x: 1.65, half: 2.35 }
  const frame = { course: { traffic: [car], bends: [], length: 500 }, scores: [[]] }
  const stub = {
    classList: { add() {}, remove() {} },
    querySelector() {
      return {}
    },
    querySelectorAll() {
      return []
    },
    append() {},
    remove() {},
  }
  globalThis.document = Object.assign(new EventTarget(), { createElement: () => stub })
  globalThis.window = new EventTarget()
  function drive(hz) {
    const game = challenge(frame, stub, (s) => s)
    let last = game.sample()
    let hit = false
    for (let j = 0; j < hz * 3; j++) {
      if (j === 2 * hz) window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyA' }))
      game.advance(1 / hz)
      const r = game.sample()
      if (r.hit) hit = true
      assert.ok(Math.abs(r[1] - last[1]) <= 6 / hz)
      assert.ok(
        Math.abs(r[0] - carDistance(car, game.time)) >= 3.16 - 0.001 ||
          Math.abs(r[1] - car.x) >= 1.39 - 0.001,
      )
      last = r
    }
    assert.ok(hit)
    game.dispose()
    return last
  }
  try {
    assert.deepEqual(drive(30), drive(120))
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})

test('remount on the shoulder starts at the resting tyre, outside the riding corridor', () => {
  const frame = {
    samples: [row(10, -7.27, 0, 0), row(10.2, -7.25, 2, 0.2), row(10.8, -7.19, 4, 0.4)],
    dt: 0.2,
    seats: ['A'],
    course: { handling: 1 },
  }
  const line = racingLine(frame, [], 0)
  close(line(0).x, -7.27)
  close(line(0.001).x, -7.27)
  close(line(0.4).x, -7.19)
})

test('live heading and lean at the latest sample do not depend on the next command', () => {
  const frame = {
    samples: [row(0, 0, 30, 2), row(6, 0.4, 30, 2), row(12, 0.8, 30, 2)],
    dt: 0.2, seats: ['A'], course: { handling: 1 }, live: true,
  }
  const position = racingLine(frame, [], 0)(0.4)
  close(position.vx, 2)
  close(position.ax, 0)
  frame.samples.push(row(18, 1, 30, 0))
  assert.deepEqual(racingLine(frame, [], 0)(0.4), position)
})

test('a loose chassis cannot steer the approach to a fall', () => {
  const line = (side) => {
    const samples = Array.from({ length: 9 }, (_, k) =>
      row(k * 8, k <= 4 ? k * 0.2 : side * 3, 40, k <= 4 ? 1 : 0),
    )
    const crash = { kind: 'fall', seat: 'A', contact: 0.8, end: 1.6, frames: [[32, 0.8], [64, side * 3]] }
    return racingLine({ samples, dt: 0.2, seats: ['A'], course: { handling: 1 } }, [crash], 0)
  }
  const left = line(-1), right = line(1)
  for (const t of [0.4, 0.65, 0.79, 0.8]) {
    assert.deepEqual(left(t), right(t))
    close(left(t).vx, 1)
    if (t >= 0.42) close(left(t).ax, 0)
  }
  assert.notEqual(left(1.6).x, right(1.6).x)
})

test('seeking directly into a ragdoll carries the last mounted pose and releases it once', () => {
  const falls = events.filter((e) => e.kind === 'fall' && e.rest)
  assert.ok(falls.length)
  for (const { seat, contact } of falls) {
    const i = modern.seats.indexOf(seat)
    const play = combat(modern, events, path)
    const pose = (t) => play(t).poses[i]
    const start = pose(contact)
    const { weight, at, ...mounted } = start.entry
    close(weight, 1)
    assert.ok(at < contact)
    const { wheelOffset, ...before } = pose(at)
    assert.deepEqual(mounted, before)
    close(mounted.contact.s, start.wreck.s, 0.001)
    close(mounted.contact.x, start.wreck.x, 0.001)
    close(pose(contact + 0.09).entry.weight, 0.5)
    assert.equal(pose(contact + 0.181).entry, undefined)
    assert.deepEqual(pose(contact), start)
  }
})
