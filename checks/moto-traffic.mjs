import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  carDirection,
  carDistance,
  carLane,
  carMotion,
  damageLog,
  dentCar,
} from '../public/games/moto/damage.js'

const road = { turn: 0, yaw: 0 }
const pose = (car, t) => carMotion(car, t, carDistance(car, t), carLane(car, t), road)
const outbound = { s: 100, v: 24, x: 5, change: 1, handling: 1, waits: [[2, 24, 5, 184, 9]] }

test('a queue mid-pass holds lane, heading and wheels until the vehicle moves again', () => {
  const parked = pose(outbound, 6)
  assert.ok(parked.heading > 0.02)
  assert.equal(parked.travel, 84)
  assert.equal(parked.pitch, 0)
  assert.equal(parked.braking, true)
  for (let t = 5; t <= 9; t += 0.125) {
    assert.equal(carLane(outbound, t), carLane(outbound, 5))
    assert.equal(pose(outbound, t).heading, parked.heading)
    assert.equal(pose(outbound, t).travel, parked.travel)
  }
  assert.ok(pose(outbound, 3).pitch > 0)
  assert.ok(pose(outbound, 10).pitch < 0)
  assert.ok(carLane(outbound, 10) < carLane(outbound, 9))
  assert.deepEqual(pose(outbound, 6), parked)
  assert.ok(Math.abs(carLane({ ...outbound, handling: 0 }, 5.5) - 1.8) < 1e-8)
})

test('both directions track the tangent while braking, swerving, coasting and resuming', () => {
  const inbound = { s: 250, v: -26, x: -1.64, brake: 1, swerve: -0.54, handling: 1, impulses: [[1.64, 9]] }
  for (const car of [inbound, outbound]) {
    for (let t = 0.02; t < 17; t += 0.013) {
      const ds = carDistance(car, t + 1e-5) - carDistance(car, t - 1e-5)
      if (Math.abs(ds) < 1e-7) continue
      const dx = carLane(car, t + 1e-5) - carLane(car, t - 1e-5)
      assert.ok(Math.abs(Math.tan(carDirection(car, t).heading) + dx / ds) < 1e-6)
    }
  }
  assert.ok(Math.abs(pose(inbound, 0.99).pitch) < 1e-9)
  assert.ok(pose(inbound, 1.3).pitch > 0)
  assert.ok(pose(inbound, 1.4).heading < 0)
  assert.ok(pose(inbound, 2.4).heading > 0)
  assert.ok(carDirection(outbound, 0, 0.01).curvature < 0)
  assert.ok(carDirection(inbound, 0, 0.01).curvature > 0)
})

test('a rear-end strike on outbound traffic dents the tail on the correct side', () => {
  const frame = { seats: ['A'], ragdoll: true, course: { traffic: [outbound] } }
  const event = { kind: 'traffic', contact: 0, car: 0, seat: 'A', side: 1, strength: 56, s: 97, x: 5.5 }
  const hits = damageLog(frame, [event]).cars[0]
  assert.equal(hits[0].offset, -0.5)
  const z = [2.31, -2.31, -2.31]
  const position = {
    count: z.length,
    getX: (i) => (i === 2 ? 0.5 : -0.5),
    getY: () => 0.6,
    getZ: (i) => z[i],
    setXYZ: (i, x, y, value) => (z[i] = value),
  }
  dentCar(position, { setXYZ() {} }, hits, true)
  assert.equal(z[0], 2.31)
  assert.ok(z[1] > -2.1 && z[2] < -2.26)
})
