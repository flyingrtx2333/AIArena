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
test('a federation has one research lead, unrelated to supply, and a single outcome', async () => {
  const { campaignAt, headline } = await director
  const frames = [snapshot(0), snapshot(1)]
  const s = frames[1].state
  const name = c => ({ A: '星澜', B: '星海天枢', C: '苍穹盟' })[c]
  s.ruleset = 17
  s.allies = ['BC']
  s.nations.C = { progress: { 科技胜利: 2 } }
  s.science = { levels: { A: 4, BC: 6 }, days: 2, bloc: 'BC' }
  const shot = campaignAt(frames, 1, show, '')
  assert.deepEqual([shot.critical, shot.supply], [[], []])
  assert.equal(headline(shot, s, name).title, '星海苍穹联邦 · 科技领先 2/3')
  assert.match(headline(shot, s, name).detail, /6 比 4.*1 天/)
  s.result = { winners: 'BC', reason: '军事统一' }
  assert.equal(headline(shot, s, name).title, '星海苍穹联邦 · 军事统一')
  s.result = { winners: '', reason: '平局' }
  assert.equal(headline(shot, s, name).title, '平局')
})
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

test('local warnings expire, stay behind fog and cannot replace a battle at the same site', async () => {
  const { campaignAt, headline } = await director
  const e = { c: 'A', at: 3, title: '陨石来袭', topic: 'meteor', due: 3, start: 1 }
  const frames = [snapshot(0), snapshot(1), snapshot(2, [fight]),
    snapshot(3, [{...e, kind: 'anomaly', phase: 'resolved', detail: '拦截成功'}])]
  frames[1].state.incidents = [e]
  frames[2].state.incidents = [e]
  const hidden = campaignAt(frames, 1, () => false, 'B')
  assert.deepEqual(hidden.incidents, [])
  assert.equal(hidden.main, undefined)
  const news = day => headline(campaignAt(frames, day, show, ''), frames[day].state, () => '星澜')
  assert.equal(news(1).title, '星3 · 陨石来袭')
  assert.match(news(1).detail, /剩 2 天/)
  assert.notEqual(news(2).tag, '星系事件')
  assert.equal(news(3).detail, '拦截成功')
})

test('front forecasts stay local, and combat highlights use recorded effects only', async () => {
  const { campaignAt, headline } = await director
  const field = { title: '救援拖船', rule: '保留 1 点舰体' }
  const frames = [snapshot(0), snapshot(1), snapshot(2, [
    {...fight, action: {field: {...field, hits: [{tick: 30, src: 23, dst: 31, delta: -1}]}}}
  ])]
  frames[1].state.front_event = {topic: 'front', at: 3, title: field.title, start: 1, due: 2, field}
  const view = (day, visible = show) => campaignAt(frames, day, visible, 'A')
  assert.equal(view(1, () => false).main, undefined)
  assert.equal(headline(view(1), frames[1].state, () => '逐光').detail, '明日 · 保留 1 点舰体')
  assert.deepEqual(view(2).incidents, [])
  assert.equal(headline(view(2), frames[2].state, () => '逐光').tag, '救援拖船')
  frames[2].state.events[0].action.field.hits = []
  assert.notEqual(headline(view(2), frames[2].state, () => '逐光').tag, '救援拖船')
})
