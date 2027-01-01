import { clearCrossings } from '../public/games/moto/clearance.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cargoRoll,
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

test('an eccentric impulse moves the centre and yaws the body independently of the lane tangent', () => {
  const car = { s: 100, v: -26, x: -1.64, handling: 1, kicks: [[1, -0.9, 1.8]] }
  assert.equal(carLane(car, 1), car.x)
  assert.equal(pose(car, 1).heading, 0)
  const hit = pose(car, 1.2)
  assert.ok(hit.heading > 0.13 && hit.roll < 0)
  assert.ok(carLane(car, 1.2) < car.x)
  assert.ok(carLane(car, 1.8) > car.x)
  assert.ok(pose(car, 1.8).heading < 0)
  assert.equal(carLane(car, 6), car.x)
  car.kicks.push([1.4, 1.1, -1.6])
  assert.deepEqual(pose(car, 1.2), hit)
})

test('an archived secondary fall passes the door on one side and remains seekable', () => {
  const car = { s: 5.23, v: -12, x: -1.64, handling: 1, model: 1 }
  const course = { handling: 1, traffic: [car] }
  const frames = Array.from({ length: 46 }, (_, i) => {
    const row = Array(56).fill(0)
    row[0] = row[5] = i * 0.25
    row[1] = row[6] = -2.38 + i * 0.13
    row[14] = 1260
    row[12] = row[19] = row[23] = 10000
    return row
  })
  const fall = { cause: 'pileup', rest: 'left', frames, fps: 30, contact: 0 }
  const copy = structuredClone(fall)
  const result = clearCrossings(fall, course.traffic)
  for (let i = 5; i <= 11; i++) {
    const row = result.frames[i]
    assert.ok(Math.abs(row[1] - car.x) > 1.3)
    assert.ok(Math.abs(row[6] - car.x) > 1.2)
  }
  assert.deepEqual(result.frames[0], frames[0])
  assert.deepEqual(result.frames.at(-1), frames.at(-1))
  assert.deepEqual(fall, copy)
  assert.deepEqual(clearCrossings(fall, course.traffic), result)
})

test('overtaking truck brakes onto its side, and seeking restores its approach', () => {
  const truck = { s: 400, x: -4.84, v: -24, handling: 1, passing: 6, tip: 6,
    origin: -1.12, waits: [[6, -24, 8, 232, 1e6]] }
  assert.equal(carLane(truck, 1), -4.84)
  assert.ok(Math.abs(carLane(truck, 5) + 1.12) < 1e-6)
  assert.ok(Math.abs(cargoRoll(truck, 6.5) - Math.PI / 4) < 1e-6)
  assert.equal(cargoRoll(truck, 12), Math.PI / 2)
  assert.ok(Math.abs(carLane(truck, 12) - .77) < 1e-6)
  assert.equal(carDistance(truck, 90), 232)
  assert.equal(cargoRoll(truck, 1), 0)
  assert.equal(carDistance(truck, 1), 376)
})
