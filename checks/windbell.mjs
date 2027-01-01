import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  fresh,
  view,
  settle,
  report,
  positions,
  timeAt,
  rebuild,
} from '../public/games/windbell/experiment.js'
import { path, clear, sites, dist, cameraRange } from '../public/games/windbell/world.js'
import * as campus from '../public/games/windbell/campus-plan.js'

function campusWalk(start, goal) {
  const route = campus.path(start, goal)
  assert.deepEqual(route.at(-1), goal, `no campus route from ${start} to ${goal}`)
  let p = start
  for (const q of route) {
    const steps = Math.ceil(dist(p, q) * 3)
    for (let i = 1; i <= steps; i++) {
      const x = p[0] + ((q[0] - p[0]) * i) / steps
      const z = p[1] + ((q[1] - p[1]) * i) / steps
      assert.ok(campus.clear(x, z), `obstacle at ${x}, ${z}`)
      assert.ok(campus.bank(x, z) >= 0 || campus.bridge(x, z), `off bridge at ${x}, ${z}`)
    }
    p = q
  }
}

test('campus routes stay on land or on the two bridges and respect the main building passage', () => {
  const landmarks = Object.values(campus.sites)
  assert.equal(landmarks.length, 12)
  for (const start of landmarks) assert.ok(campus.clear(...start))
  for (const lake of ['东湖', '西湖']) {
    const point = campus.sites[lake]
    assert.ok(campus.bank(...point) < 0)
    assert.ok(campus.bridge(...point))
  }
  for (const target of [
    [71, 8],
    [-87, 10],
    [-110, 11],
    [-53, -16],
    [-35, -16],
    [8, 69],
  ]) {
    assert.equal(campus.clear(...target), false, String(target))
    assert.deepEqual(campus.path(campus.sites.时间广场, target), [])
  }
  assert.deepEqual(campus.path([0, 144], [0, 125]), [[0, 125]])
  assert.deepEqual(campus.path([0, 83], [0, 59]), [[0, 59]])
  for (const [i, start] of landmarks.entries()) {
    for (const goal of landmarks.slice(i + 1)) campusWalk(start, goal)
  }
})

test('the campus cast fits a crowded bridge and a concert without overlapping or leaving the deck', () => {
  const { people } = fresh(undefined, 'campus')
  assert.equal(people.length, 25)
  assert.equal(new Set(people.map((p) => p.name)).size, 25)
  assert.ok(people.every((p) => Object.hasOwn(campus.sites, p.place)))
  let origin = positions(people, campus.clear, campus.sites)
  for (const place of ['东湖', '西湖', '时间广场']) {
    const arrival = positions(
      people.map((a) => ({ ...a, place })),
      campus.clear,
      campus.sites
    )
    for (const [i, point] of arrival.entries()) {
      assert.ok(arrival.slice(0, i).every((q) => dist(q, point) > 1))
      campusWalk(origin[i], point)
    }
    origin = arrival
  }
})

test('campus concert spreads by speech only and counts arrivals before 18:00 departures in replay', () => {
  const state = fresh(undefined, 'campus')
  const names = state.people.map((p) => p.name)
  const informed = () => names.filter((name, i) => view(state, i).includes('音乐会'))
  assert.deepEqual(informed(), ['云姐'])
  assert.match(view(state, names.indexOf('云姐')), /第二天18:00在时间广场/)
  const history = []
  for (let t = 0; t < 28; t++) {
    const choices = state.people.map(({ name }) => ({
      place: (t === 24 && name === '小满') || (t === 25 && name === '云姐') ? '时间广场' : '银杏大道',
      say: name === '云姐' ? (t === 0 ? '来参加银杏音乐会' : t === 1 ? '风铃晚会' : '') : '',
      importance: 5,
      reflection: '',
      plan: '散步',
    }))
    history.push(choices)
    state.pending = choices
    settle(state)
    if (t === 0) assert.deepEqual(informed(), ['云姐', '春雨', '白露', '老陶'])
  }
  const result = report(state)
  assert.deepEqual(result.heard, ['春雨', '白露', '老陶'])
  assert.deepEqual(result.present, ['小满'])
  assert.deepEqual(report(rebuild(names, history, 28, 'campus')), result)
  assert.equal(report(rebuild(names, history, 25, 'campus')).present, undefined)
  assert.equal(rebuild(names, [], 0).people[0].place, '旅舍')
})

test('landmarks, both job slots and crowded arrivals remain connected on the new quay', () => {
  const people = fresh().people
  let previous = positions(people, clear)
  for (const [place, [x, z]] of Object.entries(sites)) {
    for (const start of Object.values(sites))
      for (const offset of [-0.46, 0, 0.46]) assert.ok(path(start, [x + offset, z]).length, place)
    const end = positions(
      people.map((a) => ({ ...a, place })),
      clear
    )
    end.forEach((goal, i) => {
      for (let j = 0; j < i; j++) assert.ok(dist(end[j], goal) > 1, place)
      let from = previous[i]
      const route = path(from, goal)
      assert.deepEqual(route.at(-1), goal)
      for (const to of route) {
        const count = Math.ceil(dist(from, to) * 4)
        for (let j = 1; j <= count; j++) {
          const k = j / count
          assert.ok(clear(from[0] * (1 - k) + to[0] * k, from[1] * (1 - k) + to[1] * k), place)
        }
        from = to
      }
    })
    previous = end
  }
  assert.equal(clear(0, 40), false)
  assert.deepEqual(path(sites.栈桥, [0, 40]), [])
})

test('a low follow camera stops at the inn but a high orbit clears its roof', () => {
  const point = { x: -3, y: 1.2, z: -5 }
  assert.ok(cameraRange(point, { x: 0, y: 0, z: -1 }, 15) < 7)
  assert.equal(cameraRange(point, { x: 0, y: 0.96, z: -0.28 }, 30), 30)
})

test('only host knows, speech reaches previous location, never the destination', () => {
  const s = fresh()
  assert.equal(s.people.length, 25)
  assert.deepEqual(
    s.people.filter((a, i) => view(s, i).includes('晚会')).map((a) => a.name),
    ['云姐']
  )
  s.pending.push({ place: '广场', say: '风铃晚会', reflection: '私人认识', importance: 9, plan: '私人安排' })
  assert.throws(() => settle(s))
  assert.doesNotMatch(view(s, 3), /晚会/)
  s.pending.push(...s.people.slice(1).map((a) => ({ place: a.place, say: '', importance: 1, plan: '原地' })))
  settle(s)
  assert.match(view(s, 3), /风铃晚会/)
  assert.doesNotMatch(view(s, 3), /私人/)
  assert.doesNotMatch(view(s, 7), /晚会/)
  assert.deepEqual(report(s).heard, ['春雨', '白露', '老陶'])
  assert.equal(report(s).present, undefined)
})

test('two full days, reachable positions and attendance before 18:00 departure', () => {
  const s = fresh()
  const start = positions(s.people, clear)
  for (let t = 0; t < 28; t++) {
    s.pending = s.people.map((a, i) => ({
      place: t === 24 && i === 1 ? '旅舍' : '广场',
      say: '',
      plan: '看海',
      importance: 4,
    }))
    settle(s)
    if (t === 0) positions(s.people, clear).forEach((p, i) => assert.ok(path(start[i], p).length))
  }
  assert.equal(timeAt(25), '第2天 18:00')
  assert.equal(s.history.flatMap((h) => h.actions).length, 700)
  assert.deepEqual(report(s).present, ['阿岚'])
  assert.throws(() => settle(s))
})

test('each campus resident has two compatible, independently textured skinned meshes', () => {
  const read = (name) =>
    JSON.parse(readFileSync(new URL('../public/games/windbell/' + name + '.json', import.meta.url)))
  const cast = read('student-cast')
  const names = read('campus-cast').map(([name]) => name)
  assert.deepEqual(Object.keys(cast).sort(), names.sort())
  assert.equal(new Set(Object.values(cast).map((a) => a.id)).size, names.length)
  const maps = new Set()
  for (const name of names) {
    const low = cast[name]
    assert.equal(low.rest.length, 13, name)
    const high = read('student-' + low.id)
    assert.ok(high.triangles.length > low.triangles.length, name)
    assert.ok(high.normalMap && high.roughness, name)
    maps.add(low.color)
    for (const body of [low, high]) {
      const decode = (k) => Buffer.from(body[k], 'base64')
      const count = decode('position').length / 6
      assert.equal(decode('normal').length, 3 * count, name)
      assert.equal(decode('uv').length, 4 * count, name)
      assert.equal(decode('color').toString('ascii', 8, 12), 'WEBP', name)
      const joints = decode('joints'),
        weights = decode('weights'),
        faces = decode('triangles')
      assert.equal(joints.length, 4 * count, name)
      assert.equal(weights.length, 4 * count, name)
      assert.equal(faces.length % 6, 0)
      for (let k = 0; k < weights.length; k += 4) {
        assert.equal(weights[k] + weights[k + 1] + weights[k + 2] + weights[k + 3], 255, name)
        assert.ok(Math.max(joints[k], joints[k + 1], joints[k + 2], joints[k + 3]) < low.rest.length, name)
      }
      for (let k = 0; k < faces.length; k += 2) assert.ok(faces.readUInt16LE(k) < count, name)
    }
  }
  assert.equal(maps.size, names.length)
})
