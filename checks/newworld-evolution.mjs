import assert from 'node:assert/strict'
import test from 'node:test'
import { local, weather } from '../public/games/newworld/climate.js'
import { metabolize, ingest, pace } from '../public/games/newworld/body.js'
import { visible, hear, fruitCount } from '../public/games/newworld/senses.js'
import { DEFAULT } from '../public/games/newworld/cosmos.js'
import { form, interpolate } from '../public/games/newworld/formation.js'
import {
  populate,
  stepCamp,
  terrain,
  validCamp,
  restoreCamp,
  DAY,
  TURN,
  collect,
  perception,
  beginTurn,
  models,
} from '../public/games/newworld/inhabitants.js'

function evolve(settings = DEFAULT, events = []) {
  const replay = form(settings, events)
  let v
  do {
    v = replay.next()
  } while (!v.done)
  return v.value
}
test('without primordial fluctuations or without gravity the mesh yields no galaxy', () => {
  assert.deepEqual(evolve({ ...DEFAULT, amplitude: 0 }), [])
  assert.deepEqual(evolve({ ...DEFAULT, gravity: 0 }), [])
})
test('host history depends on the original perturbations and conserves its accreted mass', () => {
  const hosts = evolve()
  assert.equal(hosts.length, 3)
  assert.equal(new Set(hosts.map((h) => h.seed)).size, 3)
  for (const h of hosts) {
    assert.ok(h.solar > 0 && h.earth)
    assert.ok(h.frames[h.solar].age >= 9.2)
    let total = 0,
      last = 0,
      stars = 0
    for (const f of h.frames) {
      assert.ok(f.age > last && f.stars >= stars && f.gas > 0)
      total = Math.max(total, f.mass)
      assert.ok(Math.abs(total - f.gas - f.stars) < 1e-8)
      stars = f.stars
      last = f.age
    }
    assert.equal(interpolate(h, h.frames.length - 1).p, 1)
  }
  const changed = evolve(DEFAULT, [{ tick: 58, sign: 1, at: [16, 16, 16] }])
  assert.notDeepEqual(
    hosts.map((h) => h.peak),
    changed.map((h) => h.peak),
  )
})

const action = (act, opts = {}) => ({ act, dx: 0, dz: 0, target: null, say: '', ...opts })
const reply = ({ seat, turn }, choice) => ({ seat, turn, model: models[seat], action: choice })
function execute(camp, land, choices) {
  camp.pending = choices
  assert.equal(beginTurn(camp, land), true)
  for (let t = 0; t < TURN; t++) stepCamp(camp, land)
}

test('senses at birth derive from the landing site, weather and elapsed rest', () => {
  const arrivals = new Set(),
    states = new Set()
  for (const zone of [0, 1, 2]) {
    const camp = populate(1234, zone),
      land = terrain(1234, zone)
    arrivals.add(camp.tick)
    assert.deepEqual(
      camp.people.map((a) => a.name),
      ['Kimi', 'DeepSeek'],
    )
    stepCamp(camp, land)
    assert.deepEqual(camp, populate(1234, zone))
    assert.notDeepEqual(camp.people[0].body, camp.people[1].body)
    const [a, b] = [0, 1].map((i) => perception(camp, land, i))
    states.add(a.body.join(''))
    assert.deepEqual(a.memory, [])
    assert.deepEqual(b.memory, [])
    assert.ok(!('time' in a))
    assert.ok(a.body.every((x) => typeof x === 'string'))
    assert.ok(a.sight.every((x) => x.every((v) => typeof v === 'string')))
    assert.ok(a.sight.length <= 14 && b.sight.length <= 14)
    assert.equal(a.sight.at(-1)[0], '另一个人')
    assert.notDeepEqual(a.sight, b.sight)
    camp.people[1].x = 20
    const wear = camp.people[1].body.wear
    execute(camp, land, [action('look', { say: '能听见吗' }), action('rest')])
    assert.ok(!perception(camp, land, 1).memory.join('').includes('能听见吗'))
    assert.ok(perception(camp, land, 0).sight.every((r) => r[0] !== '另一个人'))
    assert.ok(camp.people[1].body.wear < wear)
  }
  assert.equal(arrivals.size, 3)
  assert.ok(states.size > 1)
})

test('a failure freezes both actors and only the missing model is retried after restoring', async () => {
  let camp = populate(4216)
  const start = camp.tick
  const land = terrain(4216, 0),
    saved = [],
    requests = []
  const capture = (i) => ({ frame: 'view-' + i })
  const send = async (view) => {
    requests.push(view)
    if (view.seat === 1 && requests.length < 3) throw Error('中断')
    return reply(view, { steps: [{ pitch: 33 }], say: view.seat ? '' : '你好' })
  }
  await assert.rejects(
    collect(camp, land, send, () => saved.push(structuredClone(camp)), capture),
    /DeepSeek/,
  )
  assert.equal(saved.length, 1)
  camp = saved[0]
  assert.ok(validCamp(camp, 4216))
  assert.equal(beginTurn(camp, land), false)
  assert.equal(camp.tick, start)
  assert.equal(camp.people[1].notes.length, 0)
  await collect(camp, land, send, () => {}, capture)
  assert.deepEqual(
    requests.map((v) => v.seat),
    [0, 1, 1],
  )
  assert.deepEqual(requests[1], requests[2])
  assert.ok(beginTurn(camp, land))
  assert.match(perception(camp, land, 1).memory.join(''), /听见有人说「你好」/)
  await assert.rejects(
    collect(camp, land, send, () => {}, capture),
    /仍在行动/,
  )
  assert.equal(requests.length, 3)
})

function clearing() {
  const camp = populate(1234),
    land = terrain(1234, 0)
  const bush = { type: 'fruit', yield: 4, grams: 28, x: 0, z: 0, key: 'fruit0' }
  const bank = { type: 'water', x: -1, z: -1, key: 'water0' }
  const rock = { type: 'rock', size: 0.26, x: 1, z: -1, key: 'rock0' }
  const resources = [bush, bank, rock]
  Object.assign(land, {
    shore: () => -1.5,
    height: () => 0,
    trees: [],
    rocks: [rock],
    water: [bank],
    bushes: [bush],
    resources,
    byKey: Object.fromEntries(resources.map((p) => [p.key, p])),
  })
  for (const [i, a] of camp.people.entries()) Object.assign(a, { x: i ? 1 : -1, z: 0, angle: i ? -2.2 : 2.2 })
  return { camp, land, bush, rock }
}
function pick(camp, land, i, type) {
  const target = perception(camp, land, i).sight.findIndex((r) => r[0] === type)
  assert.ok(target >= 0, 'missing ' + type)
  return target
}
test('two people share one crop, with absorption delayed until after ingestion', () => {
  const { camp, land, bush } = clearing()
  const before = camp.people.map((a) => a.body.food)
  execute(
    camp,
    land,
    [0, 1].map((i) => action('eat', { target: pick(camp, land, i, '有果实的灌木') })),
  )
  assert.equal(camp.people.filter((a, i) => a.body.food > before[i]).length, 1)
  assert.equal(fruitCount(camp, bush), 0)
  assert.ok(camp.people.some((a) => a.notes[0].text.includes('没有果子')))
  const b = camp.people[0].body
  assert.ok(!perception(camp, land, 0).sight.some(([name]) => name === '水边'))
  execute(camp, land, [action('look'), action('look')])
  const dry = b.thirst
  execute(camp, land, [action('drink', { target: pick(camp, land, 0, '水边') }), action('look')])
  assert.ok(b.water > 0 && b.thirst >= dry)
  const swallowed = b.water
  execute(camp, land, [action('rest'), action('wait')])
  assert.ok(b.water < swallowed && b.thirst < dry)
  for (let i = 0; i < (DAY / 900) * 3; i++) execute(camp, land, [action('rest'), action('rest')])
  assert.ok(fruitCount(camp, bush) > 0)
  assert.ok(camp.people.every((a) => a.notes.length <= 12))
})

test('movement, memories, and action in progress persist without another request', () => {
  const camp = populate(4216, 1),
    land = terrain(4216, 1)
  camp.pending = [action('walk', { dx: -3, dz: 4 }), action('walk', { dz: -8 })]
  assert.ok(beginTurn(camp, land))
  for (let i = 0; i < 8; i++) stepCamp(camp, land)
  const restored = JSON.parse(JSON.stringify(camp))
  assert.ok(validCamp(restored, 4216))
  assert.ok(!validCamp(restored, 777))
  assert.ok(!validCamp({ ...restored, people: Array(6).fill({}) }, 4216))
  for (let i = 0; i < TURN; i++) {
    stepCamp(camp, land)
    stepCamp(restored, land)
  }
  assert.equal(camp.tick, populate(4216, 1).tick + camp.period)
  assert.deepEqual(camp, restored)
  assert.ok(camp.people.every((a) => a.z > land.shore(a.x)))
})

test('a remembered shore stays private and remembered fruit only changes when observed', () => {
  const { camp, land, bush } = clearing(),
    wait = action('wait')
  camp.people[1].z = 18
  execute(camp, land, [wait, wait])
  assert.ok(camp.people[0].known.water0)
  assert.equal(camp.people[1].known.water0, undefined)
  camp.people[0].z = 16
  camp.crop[bush.key] = 0
  execute(camp, land, [wait, wait])
  const a = perception(camp, land, 0),
    b = perception(camp, land, 1)
  assert.ok(!a.sight.some(([name]) => name === '水边'))
  assert.ok(a.memory.some((text) => text.includes('见过水边')))
  assert.ok(!b.memory.some((text) => text.includes('水边')))
  assert.equal(camp.people[0].known[bush.key].type, '有果实的灌木')
  camp.people[0].z = 0
  execute(camp, land, [wait, wait])
  assert.equal(camp.people[0].known[bush.key].type, '空灌木')
  assert.equal(camp.people[0].trail.length, 3)
})

test('facing, trunk and slope occlusion, rain, and distance change what can be seen or heard', () => {
  const { camp, land } = clearing()
  const a = camp.people[0],
    other = camp.people[1]
  const w = { ...weather(land, camp.tick), rain: 0, light: 1, wind: 1 }
  other.x = 6
  const seen = () => visible(camp, land, 0, w).some((o) => o.p === other)
  assert.ok(seen() && hear(camp, land, 0, w))
  assert.ok(!hear(camp, land, 0, { ...w, rain: 1 }))
  a.angle = -1.5
  assert.ok(!seen())
  a.observing = true
  assert.ok(seen())
  assert.ok(!visible(camp, land, 0, { ...w, light: 0 }).some((o) => o.p === other))
  land.trees.push({ x: 1, z: 0, size: 1 })
  assert.ok(!seen())
  land.trees = []
  land.height = (x) => (Math.abs(x - 1) < 0.35 ? 4 : 0)
  assert.ok(!seen())
})

test('identical bodies given different exposure and effort have different outcomes', () => {
  const { camp, land } = clearing()
  const a = camp.people[0]
  const summer = {
    ...weather(land, camp.tick),
    temp: 33,
    beam: 1,
    wind: 1,
    rain: 0,
    sun: { x: 0, y: 1, z: 0 },
  }
  const sun = local(land, a, summer)
  land.trees.push({ x: a.x, z: a.z, size: 1 })
  const shade = local(land, a, summer)
  const [outside, inside, wet, uphill] = Array.from({ length: 4 }, () => structuredClone(a.body))
  for (const [b, env] of [
    [outside, sun],
    [inside, shade],
    [wet, { ...sun, rain: 1 }],
  ]) {
    metabolize(b, env, 3600, 0, 0, false)
  }
  metabolize(uphill, sun, 3600, 2000, 250, false)
  assert.ok(outside.thirst > inside.thirst && shade.beam < sun.beam)
  assert.ok(wet.wet > outside.wet && wet.heat < outside.heat)
  assert.ok(uphill.energy < outside.energy && pace(uphill) < pace(outside))
  ingest(inside, 'fruit', 2000)
  assert.equal(ingest(inside, 'fruit', 200), 0)
})

test('touch needs a reachable surface and advances less time than rest', () => {
  const { camp, land } = clearing(),
    wait = action('wait')
  const target = pick(camp, land, 1, '石块')
  execute(camp, land, [wait, action('touch', { target })])
  assert.match(camp.people[1].notes[0].text, /石头坚硬/)
  const elapsed = camp.period
  execute(camp, land, [action('rest'), wait])
  assert.ok(camp.period > elapsed)
})

test('v2 restore preserves the clock, lived history and completed choices', () => {
  const old = {
    version: 2,
    turn: 3,
    tick: 96,
    remaining: 0,
    seed: 1234,
    zone: 0,
    regrow: { fruit0: 250 },
    pending: [action('look'), null],
    people: ['Kimi', 'DeepSeek'].map((name, i) => ({
      name,
      x: i ? 2 : -2,
      z: -4,
      angle: 0,
      step: 1,
      water: 57,
      food: 84,
      energy: 65,
      notes: [{ tick: 96, text: '旧经历' }],
    })),
  }
  const restored = restoreCamp(old, old.seed)
  assert.ok(validCamp(restored, old.seed))
  assert.equal(restored.tick, 9 * 3600 + 24 * 60)
  assert.equal(restored.people[0].notes[0].text, '旧经历')
  assert.equal(restored.pending[0].act, 'look')
  assert.equal(restored.crop.fruit0, 0)
  assert.deepEqual(restoreCamp(restored, old.seed), restored)
})
