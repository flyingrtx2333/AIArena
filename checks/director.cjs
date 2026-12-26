// The director needs no DOM, network, archive or WebGL context.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const moduleText = readFileSync(join(__dirname, '../public/director.js')).toString('base64')
const director = import('data:text/javascript;base64,' + moduleText)
const fight = {
  kind: 'battle',
  at: 3,
  participants: ['A', 'B'],
  forces: { A: 1, B: 20 },
  lost: { A: 1, B: 0 },
}
test('joint alerts use the archived threshold without divulging opponents’ holdings', async () => {
  const { campaignAt, headline, territoryTarget } = await director
  const frames = [snapshot(0), snapshot(1)]
  const s = frames[1].state
  s.target = 15
  s.joint = { wait: 5, target: 18, ready: ['AB'] }
  const report = () => headline(campaignAt(frames, 1, show, 'A'), s, c => c === 'A' ? '星澜' : '苍穹盟')
  assert.equal(territoryTarget(s, 'A'), 15)
  assert.match(report().detail, /满 5 天.*18 星系/)
  s.joint.ready = []
  s.streak.AB = 2
  assert.match(report().title, /星澜 × 苍穹盟.*联合称霸 2\/3/)
  assert.match(report().detail, /18 个星系，还需 1 天/)
  delete s.joint
  assert.match(report().detail, /15 个星系/)
})
const capture = { kind: 'claim', at: 2, c: 'A', old: 'B' }
const snapshot = (turn, events = []) => ({
  state: {
    turn,
    events,
    streak: {},
    wars: ['AB'],
    stars: [0, 1, 2, 3].map((i) => ({
      id: i,
      name: '星' + i,
      owner: i === 3 ? 'B' : 'A',
      links: [i - 1, i + 1].filter((j) => j >= 0 && j < 4),
      linked: true,
      vein: i === 1 || i === 2,
    })),
    nations: { A: { home: 0 }, B: { home: 3 } },
  },
})
const show = () => true
test('a decisive capture keeps the camera on the supply lines', async () => {
  const { campaignAt, headline } = await director
  const frames = [snapshot(0), snapshot(1, [fight, capture])]
  frames[1].state.nations.A.progress = { 科技胜利: 1 }
  const shot = campaignAt(frames, 1, show, '')
  assert.equal(shot.main.at, 2)
  assert.equal(shot.second.at, 3)
  assert.equal(shot.cut, false)
  assert.deepEqual(shot.supply, [
    [0, 1],
    [1, 2],
  ])
  assert.match(headline(shot, frames[1].state, () => '云海').title, /云海 · 科技胜利 1\/3/)
  frames[1].state.stars[2].offline = 1
  assert.deepEqual(campaignAt(frames, 1, show, '').critical, [1])
})
test('scouting hides remote supply, routes, transfers and future losses', async () => {
  const { campaignAt } = await director
  const frames = [snapshot(0), snapshot(1, [fight, capture]), snapshot(2, [fight, capture])]
  frames[1].state.nations.A.progress = { 科技胜利: 2 }
  const shot = campaignAt(frames, 1, (_s, e) => e.at === 3, 'B')
  assert.equal(shot.actions.has(2), false)
  assert.equal(shot.actions.get(3).lost, 1)
  assert.deepEqual([shot.critical, shot.supply, shot.fronts], [[], [], []])
  assert.equal(shot.second, undefined)
  assert.deepEqual(campaignAt(frames, 2, show, '').actions.get(2).dates, [1, 2])
})
test('first encounter and major battles cut, final and routine days stay wide', async () => {
  const { campaignAt } = await director
  const frames = [
    snapshot(0),
    snapshot(1, [fight]),
    snapshot(2, [fight]),
    snapshot(3, [{ ...fight, forces: { A: 7, B: 5 } }]),
  ]
  assert.deepEqual(
    frames.map((_, i) => campaignAt(frames, i, show, '').cut),
    [false, true, false, true],
  )
  frames[3].state.result = { winners: 'A', reason: '独立称霸' }
  assert.equal(campaignAt(frames, 3, show, '').cut, false)
})
