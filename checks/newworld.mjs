import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COUNT,
  DEFAULT,
  Expansion,
  N,
  REC,
  Samples,
  STEPS,
  Universe,
  YEAR,
} from '../public/games/newworld/cosmos.js'

function close(actual, expected, tolerance) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  )
}
function checkMass(u) {
  assert.equal(u.pos.length, COUNT * 3)
  assert.ok(u.pos.every((x) => x >= 0 && x <= N))
  assert.ok(u.vel.every(Number.isFinite))
  close(
    u.rho.reduce((sum, d) => sum + d, 0),
    COUNT,
    0.01,
  )
}

test('clock spans the hot phase to the present and is monotonic for every density preset', () => {
  for (const matter of [0.05, DEFAULT.matter, 0.85]) {
    const clock = new Expansion(matter)
    let last = clock.sample(0)
    assert.equal(last.age, 0)
    for (let i = 1; i <= 1000; i++) {
      const v = clock.sample(i / 1000)
      assert.ok(v.age > last.age && v.temperature < last.temperature && v.a > last.a && v.tick >= last.tick)
      last = v
    }
    close(clock.sample(0.18).age, 180, 1e-6)
    close(clock.sample(0.345).a, REC, 1e-12)
    assert.equal(clock.sample(0.345).tick, 0)
    close(clock.sample(0.535).age / YEAR, 1e8, 0.1)
    close(clock.sample(0.71).age / YEAR, 1e9, 0.1)
    close(last.temperature, 2.7255, 1e-6)
    assert.equal(last.tick, STEPS)
  }
  const clock = new Expansion(DEFAULT.matter)
  close(clock.sample(0.345).age / YEAR, 372000, 2000)
  close(clock.sample(1).age / YEAR, 13.79e9, 1e7)
  assert.ok(new Expansion(0.05).sample(1).age > new Expansion(0.85).sample(1).age)
})

test('a homogeneous universe stays homogeneous at maximum gravity', () => {
  const u = new Universe({ ...DEFAULT, amplitude: 0, gravity: 1.8 })
  const initial = u.pos.slice()
  u.seek(STEPS)
  assert.equal(u.contrast, 0)
  assert.equal(u.peak, 1)
  assert.ok(u.pos.every((v, i) => initial[i] === v))
  checkMass(u)
})

test('gravity amplifies seeded perturbations while the expansion is held fixed', () => {
  const u = new Universe(),
    control = new Universe({ ...DEFAULT, gravity: 0 })
  assert.ok(u.pos.every((v, i) => control.pos[i] === v))
  const other = new Universe({ ...DEFAULT, seed: DEFAULT.seed + 1 })
  assert.ok(u.pos.some((v, i) => v !== other.pos[i]))
  for (const sim of [u, control]) {
    assert.equal(sim.seek(STEPS, 3), false)
    assert.equal(sim.tick, 3)
    sim.seek(STEPS)
    checkMass(sim)
  }
  assert.equal(u.expansion.sample(1).age, control.expansion.sample(1).age)
  assert.ok(u.contrast > control.contrast * 10)
  assert.ok(control.peak < 2 && u.peak > 10)
  assert.equal(u.local(...u.peakPoint()), u.peak)
})

test('opposing impulses focus or disperse existing mass across the periodic boundary', () => {
  const params = { ...DEFAULT, amplitude: 0, gravity: 0 }
  for (const sign of [1, -1]) {
    const u = new Universe(params)
    u.kick({ sign, at: [0, 0, 0] })
    const sum = [0, 0, 0]
    u.vel.forEach((v, i) => (sum[i % 3] += v))
    for (const total of sum) close(total, 0, 1e-4)
    u.advance()
    assert.ok((u.local(0, 0, 0) - 1) * sign > 0)
    checkMass(u)
  }
})

test('replaying events after backward seeks and undo reproduces a clean run', () => {
  const early = { at: [14, 8, 4], sign: 1, tick: 0 },
    late = { at: [4, 21, 27], sign: -1, tick: 19 }
  const u = new Universe(DEFAULT, [early])
  u.seek(60)
  const baseline = u.pos.slice()
  u.setEvents([early, late], late.tick)
  u.seek(60)
  assert.ok(u.pos.some((v, i) => baseline[i] !== v))
  const fresh = new Universe(DEFAULT, JSON.parse(JSON.stringify([early, late])))
  fresh.seek(60)
  u.seek(11)
  u.seek(60)
  assert.ok(u.pos.every((v, i) => fresh.pos[i] === v))
  u.setEvents([early], late.tick)
  u.seek(60)
  assert.ok(u.pos.every((v, i) => baseline[i] === v))
  checkMass(u)
})

test('extreme density, gravity and initial fluctuations remain finite', () => {
  const u = new Universe({ ...DEFAULT, matter: 0.85, gravity: 1.8, amplitude: 2.5 })
  u.seek(STEPS)
  checkMass(u)
})

test('cancelling a long seek restores both interpolation frames and invalidates edits at the cursor', () => {
  const view = new Samples(new Universe())
  const at = [9, 11, 13]
  assert.equal(view.sample(2.25), true)
  const start = view.value(at)
  assert.equal(view.sample(STEPS), false)
  assert.equal(view.sample(2.25), true)
  assert.equal(view.value(at), start)
  view.setEvents([{ at, sign: 1, tick: 2 }], 2)
  assert.equal(view.sample(2.25), true)
  assert.ok(view.value(at) > start)
  view.setEvents([], 2)
  assert.equal(view.sample(2.25), true)
  assert.equal(view.value(at), start)
})
