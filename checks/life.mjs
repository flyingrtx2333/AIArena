import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actions,
  advance,
  buy,
  clock,
  command,
  dayOf,
  decide,
  restore,
  start,
  stop,
  walkable,
} from '../public/games/life/simulation.js'

test('all activity spots are reachable from one another without cutting through furniture', () => {
  for (const id of [0, 1]) {
    for (const from of Object.keys(actions)) {
      for (const to of Object.keys(actions)) {
        const s = start()
        const p = s.people[id],
          other = s.people[1 - id]
        for (const action of [from, to]) {
          stop(s, other.id)
          other.wait = 300
          assert.equal(command(s, id, action), '')
          for (let i = 0; i < 650 && p.job.route.length; i++) {
            advance(s, 0.1)
            assert.ok(walkable([p.x, p.z]), action)
          }
          assert.equal(p.job.route.length, 0, from + ' to ' + to)
        }
      }
    }
  }
})

test('mutual conversations complete once, and a cancellation releases both residents', () => {
  const s = start()
  advance(s, 36)
  assert.equal(s.bond, 32)
  assert.equal(s.log.length, 1)
  assert.equal(command(s, 1, 'joke'), '')
  stop(s, 0)
  assert.ok(s.people.every((p) => !p.job))
  assert.equal(command(s, 0, 'read'), '')
  assert.equal(command(s, 1, 'nap'), '正在使用')
  assert.equal(command(s, 1, 'chat'), '室友正在忙')
  assert.ok(command(s, 0, 'go', [-0.22, 1]))
  assert.equal(s.people[0].job.key, 'read')
})

test('activities consume time, earn money once and improve skills', () => {
  const s = start(),
    p = s.people[0]
  const orders = [true, true]
  command(s, 0, 'work')
  advance(s, 37, orders)
  assert.equal(s.money, 1280)
  const saved = restore(JSON.stringify(s))
  advance(saved, 140, orders)
  assert.equal(saved.money, 1390)
  assert.equal(saved.people[0].skills.writing, 1)
  assert.equal(saved.people[0].job, null)
  assert.equal(p.skills.writing, 0)
  assert.equal(saved.log.length, 1)
})

test('owned decor is free to reapply, with no debt when funds are low', () => {
  const s = start()
  assert.ok(buy(s, 2) && buy(s, 0) && buy(s, 2))
  assert.equal(s.money, 1040)
  s.money = 0
  assert.equal(buy(s, 1), false)
  assert.equal(command(s, 0, 'cook'), '余额不足')
  assert.equal(command(s, 0, 'snack'), '')
  assert.deepEqual(restore(JSON.stringify(s)), s)
  assert.deepEqual(restore('broken'), start())
})

test('needs and time change autonomous decisions and different residents can sleep together', () => {
  const s = start()
  stop(s, 0)
  const [p] = s.people
  p.needs = [1, 90, 90, 90, 90]
  assert.equal(decide(s, p), 'cook')
  p.needs = [90, 21, 90, 90, 90]
  s.time = 23 * 60
  assert.equal(decide(s, p), 'sleep')
  for (const id of [0, 1]) assert.equal(command(s, id, 'sleep'), '')
  advance(s, 120)
  assert.equal(dayOf(s.time), 2)
  assert.equal(clock(s.time), '01:00')
  assert.ok(p.needs[1] > 21)
  assert.ok(s.people.every((p) => p.job.key === 'sleep' && !p.job.route.length))
})

test('a week of autonomous activity and periodic save restores', () => {
  let s = start()
  const seen = new Set()
  for (let i = 0; i < 24 * 7; i++) {
    advance(s, 60)
    const snapshot = JSON.stringify(s)
    s = restore(snapshot)
    assert.equal(JSON.stringify(s), snapshot)
    s.log.forEach((e) => seen.add(e.key))
    assert.ok(s.money >= 0 && s.log.length <= 60)
    for (const p of s.people) {
      assert.ok(walkable([p.x, p.z]))
      assert.ok(p.needs.every((n) => n >= 0 && n <= 100))
    }
  }
  assert.equal(dayOf(s.time), 8)
  assert.ok(seen.size >= 8)
})

test('a cancelled meal cannot refill hunger for free and corrupt joint actions do not resume', () => {
  const s = start()
  command(s, 0, 'cook')
  advance(s, 21, [true, true])
  stop(s, 0)
  assert.equal(s.money, 1280)
  assert.ok(s.people[0].needs[0] < 51)
  command(s, 0, 'cook')
  advance(s, 60, [true, true])
  assert.equal(s.money, 1264)
  assert.ok(s.people[0].needs[0] > 90)
  const broken = start()
  broken.people[1].job = null
  assert.deepEqual(restore(JSON.stringify(broken)), start())
})
