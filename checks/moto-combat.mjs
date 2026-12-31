import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { combat } from '../public/games/moto/combat.js'

const path = (s, x, y) => ({ pos: { s, x, y } })
const exhibition = new URL('../games/moto/exhibition.json.gz', import.meta.url)
const [frame, events] = JSON.parse(gunzipSync(readFileSync(exhibition)))
const play = combat(frame, events, path)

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
      assert.ok(Math.abs(p.surge) <= 0.42)
      assert.ok(Math.abs(p.spill) <= 1)
      for (const n of Object.values(p)) if (typeof n === 'number') assert.ok(Number.isFinite(n))
    }
  }
  assert.equal(JSON.stringify(play(0.346)), first)
  assert.equal(JSON.stringify(frame), original)
  assert.ok(Math.abs(play(6.4).poses[3].spill) > 0.9)
  assert.equal(play(8.4).poses[3].spill, 0)
  assert.equal(combat(frame, [], path)(0.15).impacts.length, 0)
})
