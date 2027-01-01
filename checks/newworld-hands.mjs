import assert from 'node:assert/strict'
import test from 'node:test'
import {
  beginTurn,
  collect,
  models,
  populate,
  restoreCamp,
  stepCamp,
  terrain,
  TURN,
  validCamp,
} from '../public/games/newworld/inhabitants.js'
import { palm, ripe, resolveSteps, shoulder } from '../public/games/newworld/hands.js'

function scene() {
  const c = populate(1234),
    l = terrain(1234, 0),
    [a, b] = c.people
  Object.assign(l, { height: () => 1, rocks: [], trees: [], bushes: [], shore: () => -12 })
  Object.assign(a, { x: 0, z: 0, angle: 0 })
  Object.assign(b, { x: 4, z: 3, angle: 0 })
  c.things = []
  c.links = []
  const rock = (x = -0.24, mass = 0.3, z = 0.44) => {
    const b = { id: c.nextId++, material: 'rock', mass, radius: 0.06, x, y: 1.06, z, vx: 0, vy: 0, vz: 0 }
    c.things.push(b)
    return b
  }
  return { c, l, a, b, rock }
}
const plan = (...steps) => ({ say: '', steps })
function run({ c, l }, first, second = plan({ s: 1 })) {
  c.pending = [first, second]
  assert.ok(beginTurn(c, l))
  for (let i = 0; i < TURN; i++) stepCamp(c, l)
  assert.ok(validCamp(c, c.seed))
}
const grip = { bend: 1, right: [0.24, 0.44, 0.09, 1] }
const lift = { bend: 0, right: [0.24, 0.44, 1.25, 1] }

test('hands move independently, lift objects by contact and release into gravity', () => {
  const w = scene(),
    { a, l, rock } = w
  const right = rock(),
    left = rock(0.24)
  run(w, plan({ ...grip, left: [-0.24, 0.44, 0.09, 1] }))
  assert.equal(a.left.hold, left.id)
  assert.equal(a.right.hold, right.id)
  run(w, plan({ ...lift, left: [-0.24, 0.44, 1.15, 1] }))
  assert.ok(right.y > 2 && left.y > 2)
  run(w, plan({ right: [0.24, 0.44, 1.25, 0] }))
  assert.equal(a.right.hold, null)
  assert.equal(right.y, l.height(right.x, right.z) + right.radius)
  assert.equal(a.left.hold, left.id)
  assert.ok(left.y > 2)
})

test('the same gesture cannot lift an excessively heavy body or one out of reach', () => {
  const w = scene(),
    { a, l, rock } = w
  const far = rock(-0.24, 0.3, 3)
  const projected = resolveSteps(plan({ bend: 1, right: [0.6, 0.8, 1] }), (u, v) => {
    assert.deepEqual([u, v], [0.6, 0.8])
    return { x: far.x, y: far.y, z: far.z }
  })
  run(w, projected)
  assert.equal(a.right.hold, null)
  const p = palm(a, l, 'right')
  assert.ok(Math.hypot(p.x + 0.244, p.y - 1 - shoulder(a.bend), p.z) <= 0.730001)
  const heavy = rock(-0.24, 8)
  run(w, plan(grip))
  assert.match(a.right.sense, /滑落/)
  assert.equal(a.right.hold, null)
  assert.equal(heavy.y, 1.06)
  assert.equal(far.z, 3)
})

test('two residents cannot acquire separate copies of a shared object', () => {
  const w = scene(),
    { a, b, c, rock } = w
  const obj = rock()
  Object.assign(b, { x: -0.48, z: 0.88, angle: Math.PI })
  run(w, plan(grip), plan(grip))
  assert.equal(c.things.length, 1)
  assert.equal([a, b].filter((p) => p.right.hold === obj.id).length, 1)
})

test('fruit leaves its branch via contact and only enters an open mouth nearby', () => {
  const w = scene(),
    { a, l, c } = w
  const bush = { key: 'fruitTest', x: -0.61, z: 0.44, yield: 1, grams: 30, type: 'fruit' }
  l.bushes.push(bush)
  l.byKey[bush.key] = bush
  a.body.food = 0
  run(w, plan({ bend: 0.65, right: [0.24, 0.44, 0.71, 1] }))
  assert.deepEqual(ripe(c, bush), [])
  assert.equal(c.things.length, 1)
  assert.equal(a.right.hold, c.things[0].id)
  assert.equal(a.body.food, 0)
  run(w, plan({ bend: 0, right: [0, 0.19, 1.52, 1] }))
  assert.equal(c.things.length, 1)
  assert.equal(a.body.food, 0)
  run(w, plan({ mouth: 1 }))
  assert.equal(c.things.length, 0)
  assert.equal(a.right.hold, null)
  assert.ok(a.body.food > 29 && a.body.food <= 30)
})

test('an uninterrupted sequence and a mid-grasp reload end in the same state', () => {
  const { c, l, rock } = scene()
  rock()
  c.pending = [plan(grip, lift, { s: 1.36, turn: 45, move: [0.65, 0.1], pitch: 32 }), plan({ s: 0.55 })]
  assert.ok(beginTurn(c, l))
  for (let i = 0; i < 12; i++) stepCamp(c, l)
  assert.ok(c.people[0].right.hold)
  const copy = restoreCamp(JSON.parse(JSON.stringify(c)), c.seed)
  assert.ok(copy)
  for (const camp of [c, copy]) while (camp.remaining) stepCamp(camp, l)
  assert.deepEqual(c, copy)
  assert.ok(c.people[0].right.hold)
  assert.equal(c.people[0].pitch, 32)
  assert.ok(c.people[0].step > 0.5)
})

test('a frozen camera projection survives a peer failure, never revealing object labels or either peer state', async () => {
  const { c, l } = scene()
  const shots = []
  const capture = (i) => {
    shots.push(i)
    return { frame: 'image' + i, project: (x, y) => ({ x, y, z: 4 + i }) }
  }
  const reply = ({ seat: i, turn, frame, ...v }) => {
    assert.equal(frame, 'image' + i)
    assert.deepEqual(Object.keys(v).sort(), ['body', 'hands', 'memory', 'posture', 'surroundings'])
    return { seat: i, turn, model: models[i], action: plan({ left: [0.1, 0.4, 0.9] }) }
  }
  await assert.rejects(
    collect(
      c,
      l,
      (v) => {
        if (v.seat) throw Error('offline')
        return reply(v)
      },
      () => {},
      capture,
    ),
    /offline/,
  )
  assert.deepEqual(c.pending[0].steps[0].left, { x: 0.1, y: 0.4, z: 4, grip: 0.9 })
  const saved = restoreCamp(structuredClone(c), c.seed)
  await collect(saved, l, reply, () => {}, capture)
  assert.deepEqual(shots, [0, 1, 1])
  assert.equal(saved.pending[1].steps[0].left.z, 5)
  assert.deepEqual(saved.pending[0], c.pending[0])
})

test('a trunk between the shoulder and stone prevents contact', () => {
  const w = scene(),
    { a, l, rock } = w
  l.trees = [{ x: -0.24, z: 0.3, size: 0.76 }]
  rock(-0.24, 0.3, 0.53)
  run(w, plan({ ...grip, right: [0.24, 0.53, 0.09, 1] }))
  assert.ok(palm(a, l, 'right').z < 0.14)
  assert.match(a.right.sense, /推不动/)
  assert.equal(a.right.hold, null)
})

test('cupping water on a generated shore requires contact before it can reach the mouth', () => {
  const w = scene(),
    { a, l } = w,
    bank = terrain(1234, 0)
  l.height = bank.height
  l.shore = bank.shore
  Object.assign(a, { x: 0, z: l.shore(0) + 0.035, angle: Math.PI })
  run(w, plan({ mouth: 1 }))
  assert.equal(a.body.water, 0)
  run(w, plan({ bend: 1, mouth: 0, right: [0.24, 0.4, -0.08, 0.5] }, { s: 0.7 }))
  assert.ok(a.right.water >= 10)
  assert.equal(a.body.water, 0)
  run(w, plan({ right: [0, 0.19, 0.79, 0.5], mouth: 1 }))
  assert.ok(a.body.water > 10)
  assert.ok(a.right.water < 10)
})

test('invalid or duplicate grips, broken links and invalid controls cannot enter a save', () => {
  const { c, rock } = scene()
  const obj = rock()
  c.people[0].left.hold = c.people[0].right.hold = obj.id
  assert.equal(validCamp(c, c.seed), false)
  c.people[0].left.hold = null
  c.links.push([obj.id, 9999, 0.1])
  assert.equal(validCamp(c, c.seed), false)
  c.links.pop()
  c.pending[0] = plan({ right: [0, 1, Infinity, 1] })
  assert.equal(validCamp(c, c.seed), false)
  c.pending[0] = plan({ act: 'take', target: 1 })
  assert.equal(validCamp(c, c.seed), false)
})

test('only the observer remembers a self-reported visual detail, unlike speech', async () => {
  const w = scene(),
    { c, l } = w
  const capture = (i) => ({ frame: 'frame' + i })
  const collectViews = async (out) =>
    collect(
      c,
      l,
      (view) => {
        out.push(view)
        return {
          seat: view.seat,
          turn: view.turn,
          model: models[view.seat],
          action: { ...plan({ s: 0.25 }), note: view.seat ? '树枝' : '灰色圆点' },
        }
      },
      () => {},
      capture,
    )
  await collectViews([])
  run(w, ...c.pending)
  const next = []
  await collectViews(next)
  assert.ok(next[0].memory.join('').includes('灰色圆点'))
  assert.ok(!next[0].memory.join('').includes('树枝'))
  assert.ok(next[1].memory.join('').includes('树枝'))
  assert.ok(!next[1].memory.join('').includes('灰色圆点'))
})

test('a flower can be felt, detached once and moved without granting food by contact', () => {
  const w = scene(),
    { c, a, l } = w
  const plant = { x: -0.24, z: 0.44, y: 1.21, shade: 0xffc349, key: 'flower0' }
  l.flowers = [plant]
  a.body.food = 0
  run(w, plan({ bend: 1, right: [0.24, 0.44, 0.21, 0] }))
  assert.match(a.right.sense, /轻薄/)
  assert.equal(c.things.length, 0)
  run(w, plan({ right: [0.24, 0.44, 0.21, 0.6] }))
  assert.equal(c.things.length, 1)
  assert.equal(c.things[0].shade, plant.shade)
  assert.equal(c.things[0].id, a.right.hold)
  run(w, plan({ bend: 0, right: [0, 0.19, 1.52, 0.6], mouth: 1 }))
  assert.match(a.notes[0].text, /嘴唇.*轻薄/)
  assert.equal(a.body.food, 0)
  assert.equal(c.things.length, 1)
  assert.ok(restoreCamp(structuredClone(c), c.seed).plucked[plant.key])
})
