// The director needs no DOM, network, archive or WebGL context.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const moduleText = readFileSync(join(__dirname, '../public/games/starorbit/director.js')).toString('base64')
const director = import('data:text/javascript;base64,' + moduleText)
test('new games take the engine contact log including fleet discoveries without a land claim', async () => {
  const { firstContacts } = await director
  const first_contacts = {
    B: { turn: 4, via: '收到广播', at: null },
    C: { turn: 2, via: '发现舰队', at: 0 },
    D: { turn: 5, via: '星系侦察', at: 13 },
  }
  const state = { turn: 4, ruleset: 20, nations: { A: { first_contacts } } }
  const log = firstContacts([{ state }], 0, 'A')
  assert.deepEqual([...log.keys()], ['C', 'B'])
  assert.equal(log.get('C').at, 0)
  assert.equal(log.get('C').seat, 'A')
})

test('first contact is directional, survives loss of sight and rewinds without future information', async () => {
  const { firstContacts } = await director
  const frame = (turn, a, b) => ({ state: {
    turn, events: [], nations: { A: { known: a }, B: { known: b } },
  } })
  const frames = [
    frame(0, {}, {}), frame(1, { 19: { owner: 'B', turn: 1 } }, {}),
    frame(2, {}, {}), frame(3, {}, { 3: { owner: 'A', turn: 3 } }),
  ]
  const original = JSON.stringify(frames)
  assert.deepEqual(firstContacts(frames, 3, 'A').get('B'),
    { seat: 'A', other: 'B', turn: 1, via: '星系侦察', at: 19 })
  assert.equal(firstContacts(frames, 3, 'B').get('A').turn, 3)
  assert.equal(firstContacts(frames, 2, 'B').size, 0)
  assert.equal(firstContacts(frames, 0, 'A').size, 0)
  assert.equal(JSON.stringify(frames), original)
})

test('only witnessed fleets, direct diplomacy and received signals identify peers', async () => {
  const { firstContacts } = await director
  const state = { turn: 2, nations: {
    A: { known: { 0: { turn: 2, owner: null }, 1: { turn: 1, owner: 'E' } } },
    B: {}, C: {}, D: {}, E: {}, F: {}, G: {},
  }, events: [
    { kind: 'move', c: 'B', at: 0 },
    { kind: 'mail', c: 'A', to: 'C', private: 'AC' },
    { kind: 'broadcast', c: 'D', to: 'ABC' },
    { kind: 'battle', at: 1, participants: ['E', 'F'] },
    { kind: 'mail', c: 'E', to: 'F', private: 'EF' },
    { kind: 'war', c: 'F', other: 'B' },
    { kind: 'battle', at: 8, participants: ['G', 'A'] },
  ] }
  const contacts = firstContacts([{ state }], 0, 'A')
  assert.deepEqual([...contacts.keys()], ['B', 'C', 'D', 'G'])
  assert.equal(contacts.get('B').at, 0)
  assert.equal(contacts.get('G').at, 8)
})

test('only the final frame announces the recorded result, including draws and both types of allies', async () => {
  const { finalOutcome } = await director
  const names = { A: '风行', B: '长弓国', C: '玄垒' }
  const name = (c, map = names) => map[c]
  const s = { ruleset: 19, turn: 36, result: null }
  assert.equal(finalOutcome(s, name), null)
  s.result = { winners: '', reason: '平局' }
  assert.equal(finalOutcome(s, name).title, '平局')
  assert.match(finalOutcome(s, name).detail, /第 36 日.*未|第 36 日.*无人/)
  assert.equal(finalOutcome(s, name, true).title, 'Draw')
  s.result = { winners: 'A', reason: '科技胜利' }
  assert.equal(finalOutcome(s, name).title, '风行 获胜')
  assert.match(finalOutcome(s, name).detail, /科技胜利/)
  s.result = { winners: 'BC', reason: '军事统一' }
  assert.equal(finalOutcome(s, name).title, '长弓玄垒联邦 获胜')
  s.ruleset = 14
  s.result.reason = '联合称霸'
  assert.equal(finalOutcome(s, name).title, '长弓国 × 玄垒 获胜')
  s.result = { winners: '', reason: '影响力平局' }
  assert.equal(finalOutcome(s, name).title, '平局')
})

test('replay colours distinguish neighbours without changing the archive or following roster order', async () => {
  const { realmColors } = await import('../public/games/starorbit/realm-colors.js')
  const s = { ruleset: 19, allies: [], nations: {
    A: { color: '#92bafb' }, B: { color: '#ff993e' },
    C: { color: '#d8e6f4' }, D: { color: '#558cff' },
  } }
  const original = JSON.stringify(s)
  const colors = realmColors(s)
  assert.equal(JSON.stringify(s), original)
  assert.equal(colors.A, s.nations.A.color)
  assert.equal(colors.B, s.nations.B.color)
  assert.notEqual(colors.C, s.nations.C.color)
  assert.notEqual(colors.D, s.nations.D.color)
  assert.equal(new Set(Object.values(colors)).size, 4)
  s.nations.D.dead = true
  s.nations = Object.fromEntries(Object.entries(s.nations).reverse())
  assert.deepEqual(realmColors(s), colors)
  s.allies = ['AB']
  const joint = realmColors(s)
  assert.equal(joint.A, joint.B)
  assert.notEqual(joint.A, joint.C)
  s.ruleset = 16
  assert.deepEqual(realmColors(s), colors)
  const crowd = Object.fromEntries([...'ABCDEFGH'].map(c => [c, { color: '#558cff' }]))
  assert.equal(new Set(Object.values(realmColors({ nations: crowd }))).size, 8)
})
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
test('the array links both members’ sites only under omniscient viewing', async () => {
  const { campaignAt, headline, finalOutcome, arraySites } = await director
  const frames = [snapshot(0), snapshot(1)]
  const s = frames[1].state
  s.ruleset = 21
  s.allies = ['AB']
  s.stars[2].owner = 'B'
  s.nations.C = { home: 4 }
  s.nations.B.progress = { 科技胜利: 2 }
  s.science = { levels: { AB: 6, C: 6 }, days: 2, bloc: 'AB', mode: 'array' }
  const view = fog => campaignAt(frames, 1, show, fog)
  const name = c => ({ A: '星澜', B: '苍穹' })[c]
  assert.deepEqual(view('').critical, [0, 1, 2])
  assert.deepEqual(view('').supply, [[0, 1], [3, 2]])
  assert.deepEqual(view('A').critical, [0, 1])
  assert.deepEqual(view('B').supply, [[3, 2]])
  assert.deepEqual([view('C').critical, view('C').supply], [[], []])
  const news = headline(view('C'), s, name)
  assert.match(news.title, /星澜苍穹联邦 · 银心阵列 2\/3/)
  assert.match(news.detail, /银心.*晶脉.*1 天/)
  assert.doesNotMatch(news.detail, /星[012]|领先|6 比 6/)
  s.result = { winners: 'AB', reason: '科技胜利' }
  assert.match(finalOutcome(s, name).detail, /科技胜利 · 银心阵列/)
  s.stars[1].offline = 1
  s.stars[0].linked = false
  assert.deepEqual(arraySites(s, 'AB', '').map(x => x.id), [2])
  assert.deepEqual(arraySites(s, 'AB', 'A'), [])
})
test('public array news covers unlocking, contested battles and interrupted supply', async () => {
  const { campaignAt, headline, arrayUnlocked } = await director
  const frames = [snapshot(0), snapshot(1)]
  const s = frames[1].state
  s.science = { levels: { A: 5, B: 6 }, days: 0 }
  s.ruleset = 20
  assert.equal(arrayUnlocked(s), false)
  s.ruleset = 21
  assert.equal(arrayUnlocked(s), true)
  const view = () => campaignAt(frames, 1, show, '')
  const news = () => headline(view(), s, c => c)
  s.events = [{ kind: 'race', mode: 'array', phase: 'unlocked' }]
  assert.equal(news().title, '银心阵列解锁')
  s.events = [fight, { ...capture, at: 0 }]
  assert.equal(view().main.at, 0)
  assert.equal(news().tag, '银心争夺')
  s.events = [{ kind: 'race', mode: 'array', phase: 'broken', c: 'B', bloc: 'B' }]
  assert.equal(news().title, 'B · 银心阵列中断')
  assert.equal(view().moment, true)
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

test('a lane clash is distinct from its endpoints and hidden when out of sight', async () => {
  const { campaignAt, headline } = await director
  const lane = { ...fight, at: -6, lane: [1, 2], forces: { A: 6, B: 6 }, lost: { A: 4, B: 4 } }
  const frames = [snapshot(0), snapshot(1, [
    lane, { kind: 'move', c: 'A', src: 1, at: 2, num: 6, encounter: -6, arrived: 0 },
    { ...fight, at: 1 },
  ])]
  const shot = campaignAt(frames, 1, show, '')
  assert.equal(shot.main.at, -6)
  assert.equal(shot.main.star.name, '星1 ↔ 星2')
  assert.equal(shot.second.at, 1)
  assert.equal(shot.actions.get(-6).lost, 8)
  assert.equal(headline(shot, frames[1].state, c => c).tag, '航道遭遇')
  const filtered = campaignAt(frames, 1, (_, e) => !e.lane, 'A')
  assert.equal(filtered.actions.has(-6), false)
  assert.equal(filtered.second, undefined)
})

test('private talks keep agreements in order and separate successor governments', async () => {
  const text = readFileSync(join(__dirname, '../public/games/starorbit/conversations.js')).toString('base64')
  const { conversations } = await import('data:text/javascript;base64,' + text)
  const events = [
    {turn:8, kind:'pact', c:'A', other:'B', relation:'结盟'},
    {turn:8, kind:'mail', c:'A', to:'B', body:'同意', replyTo:7},
    {turn:7, kind:'offer', c:'B', to:'A'},
    {turn:7, kind:'mail', c:'B', to:'A', body:'共同防御'},
    {turn:6, kind:'council', c:'B', birth:'边疆独立'},
    {turn:5, kind:'mail', c:'A', to:'B', body:'旧国密信'},
    {turn:4, kind:'mail', c:'C', to:'D', body:'第三方'},
  ]
  const chats = conversations(events)
  assert.deepEqual(chats.map(t => t.key), ['AB-6', 'AB-0', 'CD-0'])
  assert.deepEqual(chats[0].messages.map(m => m.kind), ['mail', 'offer', 'mail', 'pact'])
  assert.equal(chats[0].count, 2)
  assert.deepEqual(conversations(events, 'B').map(t => t.key), ['AB-6'])
  assert.deepEqual(conversations(events.slice(3), 'A').map(t => t.last.turn), [7, 5])
})

test('diplomatic battle links require visible aid and both fleets inside the tour', async () => {
  const text = readFileSync(join(__dirname, '../public/games/starorbit/conversations.js')).toString('base64')
  const { conversations, letterText } = await import('data:text/javascript;base64,' + text)
  const battle = { kind: 'battle', turn: 4, at: 1, forces: { A: 2, B: 3, C: 4 } }
  const aid = { kind: 'support', turn: 3, until: 7, c: 'B', other: 'A', at: 1, relation: '增援' }
  const note = { turn: 1, kind: 'mail', c: 'A', to: 'B', body: '请支援，交' }
  const events = [{ ...battle, turn: 7 }, battle, { ...battle, lane: true },
    { ...battle, at: 2 }, { ...battle, forces: { B: 3, C: 4 } }, aid, note]
  assert.deepEqual(conversations(events, 'A')[0].messages, [note, aid, battle])
  assert.deepEqual(conversations(events, 'C'), [])
  assert.deepEqual(conversations([battle, { ...aid, relation: '撤回' }, aid, note])[0].messages.map(e => e.kind), ['mail', 'support', 'support'])
  assert.equal(letterText(note.body), '请支援')
  assert.equal(letterText('同意。交长贸云海', '云海'), '同意。')
  assert.equal(letterText('守约，复=允赤霄', '赤霄'), '守约')
  assert.equal(letterText('守约，交战在即', '云海'), '守约，交战在即')
  assert.equal(letterText('互补，交割如期'), '互补，交割如期')
  assert.equal(letterText('结盟吧，谋=佯和'), '结盟吧')
  assert.equal(letterText('希望共享商路，谋求互利'), '希望共享商路，谋求互利')
  assert.equal(note.body, '请支援，交')
})

test('cabinet secrets are scoped to the viewer, government and replay day', async () => {
  const text = readFileSync(join(__dirname, '../public/games/starorbit/conversations.js')).toString('base64')
  const { politicalRecord } = await import('data:text/javascript;base64,' + text)
  const memory = [1, 3, 5, 7].map(day => ({day, peer:'B', text:'援助'}))
  const cabinet = {trait:'守信', goal:'守护盟友', memory}
  const s = {ruleset:37, turn:6, nations:{A:{governmentSince:3, agent:{politics:cabinet}}}}
  assert.equal(politicalRecord(s, 'A', 'B'), null)
  assert.equal(politicalRecord({...s, ruleset:36}, 'A'), null)
  assert.deepEqual(politicalRecord(s, 'A', 'A'), {...cabinet, memory:[memory[2],memory[1]]})
  assert.deepEqual(politicalRecord(s, 'A'), politicalRecord(s, 'A', 'A'))
  assert.deepEqual(memory.map(x => x.day), [1,3,5,7])
})

test('a recipient sees only intelligence, not the scheme or an unrelated plot', async () => {
  const text = readFileSync(join(__dirname, '../public/games/starorbit/conversations.js')).toString('base64')
  const { conversations, politicalLabel } = await import('data:text/javascript;base64,' + text)
  const mail = {turn:1, kind:'mail', c:'A', to:'B', private:'AB', body:'停战可否'}
  const scheme = {turn:2, kind:'politics', c:'B', other:'A', tag:'smear', private:'B'}
  const report = {...scheme, tag:'intel', private:'A'}
  const events = [{...scheme, c:'D', private:'D', tag:'plot'}, scheme, report, mail]
  for (const [viewer, event, label] of [['A',report,'待核情报'],['B',scheme,'离间']]) {
    const [thread] = conversations(events, viewer)
    assert.deepEqual(thread.messages, [mail,event])
    assert.equal(politicalLabel(event), label)
  }
  assert.deepEqual(conversations(events, 'C'), [])
  assert.equal(politicalLabel({kind:'pact', relation:'退出'}), '')
  assert.equal(politicalLabel({kind:'pact', relation:'毁约'}), '毁约')
})
