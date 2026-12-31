import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wreck } from '../public/games/moto/wreck.js'

function parked(yaw = 0, side = 1) {
  const row = Array(56).fill(0)
  row.splice(0, 9, 22, -1.24, 0, yaw, 1.48, 0, 0, 0, 0.23)
  row.splice(16, 4, -7071, 0, 0, 7071)
  for (const q of [9, 20, 36, 52]) row[q + 3] = 10000
  return {
    contact: 3,
    rest: 'front',
    side,
    fps: 1,
    frames: [row, row],
    land: 0.5,
    rise: 1,
    run: 2.25,
    lift: 6.57,
    mount: 7.65,
    ignition: [11.54],
    end: 11.94,
  }
}

test('repeated impacts preserve the running velocity, facing and stride on the hit frame', () => {
  const c = parked()
  const target = (at) => {
    const [s, x, , yaw] = c.frames.at(-1)
    return { at, s, x, yaw, lift: c.lift, side: c.side }
  }
  const at = (t) => wreck(c, c.contact + t)
  const dt = 1e-5
  for (const hit of [4.51, 4.63]) {
    const before = at(hit - dt)
    const expected = at(hit)
    c.redirects ??= []
    c.redirects.push(target(hit))
    c.frames = c.frames.map((row) => [row[0] + 0.64, row[1] - 2.13, 0, 2.56, ...row.slice(4)])
    c.side *= -1
    c.lift += 0.4
    c.mount += 0.4
    c.ignition[0] += 0.4
    c.end += 0.4
    const after = at(hit + dt)
    const now = at(hit)
    for (const field of ['rs', 'rx', 'stride', 'heading', 'running']) {
      assert.equal(at(hit - dt)[field], before[field])
      assert.ok(Math.abs(now[field] - expected[field]) < 1e-9)
      assert.ok(Math.abs(after[field] - now[field]) < 0.0002)
    }
    for (const field of ['rs', 'rx', 'stride']) {
      assert.ok(Math.abs(after[field] + before[field] - 2 * now[field]) / dt < 0.001)
    }
  }
})

test('turning the bike alternates planted boots without crossing or sliding', () => {
  for (const yaw of [0, 0.56, -1.87, Math.PI - 0.01, -Math.PI + 0.01]) {
    for (const side of [-1, 1]) {
      const c = parked(yaw, side)
      const sample = (age) => wreck(c, c.contact + age)
      let previous = {}
      const planted = new Set()
      for (let age = c.lift + 0.261; age < c.mount; age += 1 / 240) {
        const w = sample(age)
        assert.ok(w.pickupFeet[-1].x < w.pickupFeet[1].x)
        const cos = Math.cos(w.heading),
          sin = Math.sin(w.heading)
        const next = {}
        for (const d of [-1, 1]) {
          const f = w.pickupFeet[d]
          if (f.y > 0.101) continue
          const x = w.rx + f.x * cos + f.z * sin
          const s = w.rs + f.x * sin - f.z * cos
          if (previous[d]) {
            assert.ok(Math.hypot(x - previous[d].x, s - previous[d].s) < 1e-8)
            planted.add(d)
          }
          next[d] = { x, s }
        }
        assert.ok(next[1] || next[-1])
        previous = next
      }
      assert.equal(planted.size, 2)
      const end = sample(c.end - c.contact)
      assert.equal(Math.abs(end.yaw), 0)
      assert.equal(end.sit, 1)
      assert.ok(Math.abs(Math.sin(end.heading)) < 1e-8)
    }
  }
})

test('preparing to push leaves the wheels stopped and finish rollout speed follows actual travel', () => {
  const c = parked(-1.34, -1)
  c.push = c.contact + c.mount + 0.46
  c.cross = c.push + 3
  c.ignition = undefined
  c.end = c.cross + 0.1
  const before = wreck(c, c.push - 0.17)
  assert.ok(before.walking > 0)
  assert.equal(before.pushDistance, 0)
  assert.equal(before.pushSpeed, 0)
  for (const t of [c.push + 1, c.cross + 0.4, c.cross + 3]) {
    const w = wreck(c, t)
    const speed = (wreck(c, t + 1e-5).s - wreck(c, t - 1e-5).s) / 2e-5
    assert.ok(Math.abs(speed - w.pushSpeed) < 1e-6)
    assert.ok(Math.abs(w.s - w.pushDistance - before.s) < 1e-8)
  }
})
