const assert = require('node:assert/strict')
const { test } = require('node:test')
const { tankCue, councilCue } = require('../public/shared/seat-cues.js')
const { perform, dialogue } = require('../public/games/tetris/actors/performance.js')
const { createMotion } = require('../public/games/tetris/actors/dynamics.js')
const { gaze } = require('../public/games/tetris/actors/gaze.js')
const cast = require('../public/games/tetris/actors/cast.json')

test('studio arms keep rigid link lengths on both sides, including folded and unreachable targets', () => {
  const { solve, upperLength, foreLength } = require('../public/games/tetris/actors/studio/arms.js')
  const { v } = require('../public/games/tetris/actors/studio/mesh.js')
  for (const side of [-1, 1]) {
    const shoulder = v(side * 1.093, -1.875, 0.044)
    for (const target of [shoulder, v(9, 2, 0), shoulder.clone().add(v(0.53 * side, -1, -0.34)),
      v(side * 0.634, -3.791, 0.887), v(side * 1.592, -1.263, 1.211), v(side * 1.17, -1.462, 1.66)]) {
      const { elbow, wrist } = solve(shoulder, target, side)
      assert.ok(Math.abs(elbow.distanceTo(shoulder) - upperLength) < 1e-6)
      assert.ok(Math.abs(elbow.distanceTo(wrist) - foreLength) < 1e-6)
      const distance = shoulder.distanceTo(target)
      if (distance > Math.abs(upperLength - foreLength) && distance < upperLength + foreLength)
        assert.ok(wrist.distanceTo(target) < 1e-6)
    }
  }
})

test('all studio profiles support the same face and hand controls without pixel landmarks', () => {
  const { design } = require('../public/games/tetris/actors/studio/designs.js')
  const { sample } = require('../public/games/tetris/actors/studio/show.js')
  for (const { key } of cast) {
    const profile = design(key)
    assert.ok([profile.hair, profile.iris, profile.coat].every(Number.isFinite))
    assert.equal(profile.bind, undefined)
    for (const face of ['smile', 'wink', 'laugh', 'shock', 'angry', 'sad']) {
      const a = sample(key, 1, { auto: false, hand: 'v', face })
      assert.equal(a.view.hand, 'v')
      assert.ok(Object.values(a.view.face).flat().every(Number.isFinite))
    }
    const yaw = t => sample(key, t).view.yaw
    assert.ok(Math.abs(yaw(12) - yaw(0) - Math.PI * 2) < 1e-6)
  }
})

const pose = (cue, time) => perform(cue, time, 0, 1, 0, 1)

test('public lines select distinct manga expressions on all three shader variants', () => {
  const examples = {
    startle: '不会吧？', squeeze: '哼', fury: '可恶！', pout: '太过分了', sigh: '唉',
    cackle: '笑死我了', laugh: '哈哈', cry: '呜呜', sweat: '手滑了', doubt: '你认真的？',
    smug: '别急', wink: '嘻嘻', fierce: '接招！', star: '太精彩了', love: '爱了',
    dizzy: '看晕了', blank: '完蛋', bashful: '过奖了', grit: '顶住！',
  }
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: 0, rate: 1, power: 1 }
  assert.equal(dialogue('我先过').expression, undefined)
  for (const [name, text] of Object.entries(examples)) assert.equal(dialogue(text).expression, name)
  for (const [i, actor] of cast.entries()) {
    const render = expression => perform({ ...cue, expression }, 450, 0, i, 0, actor.energy, createMotion(actor.key))
    const rest = render()
    assert.deepEqual(render('unknown'), rest)
    assert.deepEqual(render({ name: 'fury', strength: 0 }), rest)
    const seen = new Set()
    for (const name of Object.keys(examples)) {
      const p = render(name)
      assert.ok(Object.values(p).flat().every(Number.isFinite))
      for (const key of ['waist', 'root', 'pivot', 'skull', 'shoulders', 'gesture']) {
        assert.deepEqual(p[key], rest[key], actor.key + ' ' + name + ' ' + key)
      }
      seen.add(JSON.stringify([p.lidFx, p.irisFx, p.cheekFx, p.lipFx]))
    }
    assert.equal(seen.size, Object.keys(examples).length, actor.key)
  }
})

test('expressions respect impact, turn cuts, replay seeks and seats', () => {
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: .3, rate: 1, power: .8, effect: 'hit' }
  assert.equal(pose(cue, 290).lidFx[0], 0)
  assert.equal(pose(cue, 440).lidFx[0], 1)
  assert.equal(pose(cue, 960).lidFx[0], 0)
  const m = createMotion('deepseek')
  const frame = (c, t) => perform(c, t, 0, 2, 0, 1, m)
  frame(cue, 440)
  const idle = { ...cue, effect: 'lock', turn: 2, start: 470 }
  m.advance(.03)
  const tail = frame(idle, 470).lidFx[0]
  assert.ok(tail > 0 && tail < 1)
  assert.equal(pose(idle, 470).lidFx[0], 0)
  for (let i = 1; i <= 18; i++) frame(idle, 470 + i * 30)
  assert.ok(frame(idle, 1040).lidFx[0] < .001)
})

test('laughing tears close the eyes, while an angry shout keeps full irises and an open mouth', () => {
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: 0, rate: 1, power: 1 }
  const laugh = pose({ ...cue, expression: 'cackle' }, 350)
  assert.equal(laugh.eye[0], 1)
  assert.equal(laugh.mood[1], 1)
  assert.equal(laugh.cheekFx[1], 1)
  assert.equal(laugh.lidFx[2], 0)
  assert.ok(laugh.lip[0] > .5 && laugh.lip[3] > .8)
  const angry = pose({ ...cue, expression: 'fury' }, 350)
  assert.ok(angry.lidFx[1] > .8 && angry.lidFx[2] > -.3)
  assert.ok(angry.lip[0] > .5 && angry.lip[3] < 0)
  assert.equal(angry.lipFx[2], 0)
  assert.equal(laugh.lipFx[2], 0)
  assert.equal(pose({ ...cue, expression: 'grit' }, 350).lipFx[2], 1)
})

test('an expression preserves voiced jaw timing through silent gaps and release', () => {
  const line = { ...dialogue('可恶！'), duration: .7, envelope: Array(35).fill(0) }
  line.envelope[10] = 1
  const cue = { turn: 1, start: 0, line, reply: dialogue(), impact: 0, rate: 1, speechStart: 400, power: 1 }
  assert.equal(pose(cue, 390).lidFx[2], 0)
  const voiced = pose(cue, 600)
  assert.ok(voiced.lidFx[1] > .8 && voiced.lipFx[1] > .7)
  assert.equal(voiced.lip[0], .83)
  assert.equal(pose(cue, 650).lip[0], 0)
  assert.equal(pose(cue, 1100).lip[0], 0)
  assert.equal(pose(cue, 1600).lipFx[1], 0)
})

test('a ricochet triggers recoil on impact, not when the turn loads', () => {
  const state = {
    turn: 5, seats: ['A', 'B', 'C'],
    tanks: {
      A: { alive: false, fired: true, radio: '好险！' },
      B: { alive: true, fired: true, radio: '接招！' },
      C: { alive: false, fired: true, radio: '上回合的旧台词' },
    },
    events: [{ type: 'kill', seat: 'A', owner: 'B', tick: 40 }],
    motion: [[0, { A: [], B: [] }], [80, { B: [] }]],
    winner: 'B',
  }
  const cue = seat => tankCue(state, seat, 1050, { start: 1000, duration: 800, replay: true })
  const victim = cue('A')
  assert.equal(victim.impact, 0.4)
  assert.equal(victim.line.tone, 'worry')
  assert.equal(victim.reply.tone, 'challenge')
  assert.equal(pose(victim, 1399).eye[3], 0)
  assert.ok(pose(victim, 1510).eye[3] > 0.98)
  assert.equal(pose(victim, 2080).mood[2], 1)
  assert.equal(cue('B').celebrate, true)
  assert.equal(cue('B').outcome, 'win')
  assert.equal(cue('C').line.text, '')
  assert.equal(cue('C').fire, false)
})

test('classic tank controls and self-inflicted hits', () => {
  const state = { turn: 2, seats: ['A'], tanks: { A: { alive: true } } }
  for (const [type, effect] of [['fire','attack'], ['shield_hit','block'], ['pickup','clear'], ['kill','hit']]) {
    state.events = [{ type, seat: 'A', owner: 'A' }]
    const cue = tankCue(state, 'A', 1500)
    assert.equal(cue.effect, effect)
    assert.equal(cue.celebrate, false)
  }
})

const players = {
  A: { team: 'wolf', alive: true },
  B: { team: 'good', alive: true },
  C: { team: 'good', alive: true },
}

test('only the speaker talks and the named suspect reacts after the accusation', () => {
  const speech = { seat: 'A', suspect: 'B', text: '你敢保证吗？' }
  const cue = seat => councilCue({ turn: 2, players }, seat, 1000, speech, 2)
  assert.equal(cue('A').line.tone, 'question')
  assert.equal(cue('A').effect, 'attack')
  assert.equal(cue('B').line.text, '')
  assert.equal(cue('B').effect, 'hit')
  assert.ok(pose(cue('B'), 1000 + 1000 * cue('B').impact + 109).eye[3] > 0.99)
  assert.equal(cue('C').effect, '')
  assert.equal(cue('C').reply.text, speech.text)
})

test('public council reactions and timed changes stay on their own seat', () => {
  const state = { turn: 2, players }
  const speech = { autonomous: true, seat: 'A', text: '我想先听听你的解释。', expression: 'love', beats: [{ at: .5, expression: 'dizzy' }],
    reactions: { B: { expression: 'star', intensity: .45 } } }
  const cue = seat => councilCue(state, seat, 0, speech, 2)
  assert.equal(pose(cue('A'), 340).irisFx[1], 1)
  assert.equal(pose(cue('A'), 1360).irisFx[2], 1)
  assert.equal(pose(cue('B'), 340).irisFx[0], .45)
  assert.equal(pose(cue('C'), 340).irisFx[0], 0)
  assert.equal(pose(cue('B'), 2400).irisFx[0], 0)
  assert.deepEqual(councilCue(state, 'B', 0, { ...speech, secret: true }), councilCue(state, 'B', 0))
})

test('a timed face uses its own window and keeps the directed gaze', () => {
  const state = { turn: 2, players, seats: ['A', 'B', 'C'] }
  const speech = { autonomous: true, seat: 'A', text: '我想先听听你的解释。', look_at: 'C' }
  const sample = (expression, duration, at, t) => {
    const beats = [{ at, expression, intensity: .8, look_at: 'B' }]
    return pose(councilCue(state, 'A', 0, { ...speech, beats }, duration), t)
  }
  assert.deepEqual(sample('sigh', 4, .5, 3000).eye[0], sample('sigh', 2, 0, 1000).eye[0])
  const gaze = expression => sample(expression, 4, .5, 3000).eye.slice(1, 3)
  assert.deepEqual(gaze('bashful'), gaze('neutral'))
  assert.deepEqual(gaze('doubt'), gaze('neutral'))
})

test('private data is silent and cannot change a night pose', () => {
  const state = { phase: 'night', turn: 3, players }
  const before = councilCue(state, 'A', 0)
  const after = councilCue({
    ...state, players: { ...players, A: players.B },
    wolf_history: [{ seat: 'A' }], seer_checks: [{ target: 'A' }], log: [{ secret: true, text: '秘密', reactions: { A: { expression: 'sweat' } } }],
  }, 'A', 0)
  assert.deepEqual(before, after)
  assert.equal(after.line.text, '')
  assert.equal(after.start, null)
})

test('votes, elimination and team outcomes are seat-specific', () => {
  const state = {
    turn: 3, players: { ...players, A: { ...players.A, alive: false, death_turn: 3 } },
    last_votes: { B: 'A', C: 'A' }, phase: 'done', winner_team: 'good',
  }
  const exit = councilCue(state, 'A', 0)
  assert.equal(exit.effect, 'hit')
  assert.equal(exit.outcome, 'loss')
  assert.equal(councilCue(state, 'B', 0).outcome, 'win')
  assert.equal(councilCue({ ...state, phase: 'night', winner_team: '' }, 'C', 0).effect, 'attack')
})

test('a speaker and the suspect look at each other across the mirrored council table', () => {
  const seats = [...'ABCDEFGH']
  const state = { seats, players: Object.fromEntries(seats.map(s => [s, { alive: true }])) }
  const speech = { seat: 'A', suspect: 'B', text: '我怀疑你。' }
  const cue = seat => councilCue(state, seat, 0, speech, 2)
  assert.ok(cue('A').sight[0] > 0.8 && cue('B').sight[0] > 0.8)
  assert.ok(cue('E').sight[1] < -0.4)
  assert.equal(councilCue(state, 'B', 0).sight, undefined)
})

test('both eyes hold gaze between saccades and seats blink independently', () => {
  const track = id => Array.from({ length: 360 }, (_, n) => gaze(n / 30, id, 0, 0, 0, 0, 0))
  const a = track(0)
  assert.deepEqual(a, track(0))
  assert.ok(a.some(p => p.x < -0.2) && a.some(p => p.x > 0.6))
  assert.ok(a.some(p => p.blink > 0.94))
  assert.notDeepEqual(a.map(p => p.blink), track(79).map(p => p.blink))
  assert.ok(gaze(1, 0, 1, 0, 0, 0, 0).y > 0.4)
})

test('hair and sleeves trail a shoulder impulse and settle independently at different frame rates', () => {
  const sample = (fps, key) => {
    const m = createMotion(key)
    const body = { pivot: [0, 0], skull: [1, 0, 0, 0, 1, 0, 0], root: [0, 0], chest: [1, 0], waist: [0, 360], shoulders: [0, 0] }
    const rest = m.sample(body, 0, 0)
    body.pivot[0] += 25
    body.shoulders[0] += 12
    m.advance(1 / fps)
    const kick = m.sample(body, 0, 0)
    assert.ok(kick.locks[0] < -4 && kick.folds[0] > 1)
    assert.equal(kick.folds[1], rest.folds[1])
    let last
    for (let i = 1; i <= 3 * fps; i++) last = m.sample(body, 0, 0)
    assert.ok(Math.abs(last.locks[2] - rest.locks[2]) < 0.01)
    assert.ok(Math.abs(last.folds[0] - rest.folds[0]) < 0.01)
    return kick.folds[2]
  }
  for (const fps of [15, 30, 60]) assert.ok(sample(fps, 'hunyuan') > sample(fps, 'stepfun'))
})

test('every rig keeps rigid neck links and bounded secondary motion under rapid cue changes', () => {
  for (const [index, meta] of cast.entries()) {
    const m = createMotion(meta.key)
    const cue = { line: dialogue('哈哈，接招！'), reply: dialogue('你确定？'), impact: 0.14, power: 1, rate: 1.8 }
    for (let i = 0; i < 90; i++) {
      const turn = Math.floor(i / 10)
      m.advance(1 / 30)
      const event = { ...cue, turn, start: turn * 1000 / 3, effect: turn % 2 ? 'attack' : 'hit' }
      const p = perform(event, i * 1000 / 30, 0, index, index % 2, meta.energy, m)
      assert.ok(Object.values(p).flat().every(Number.isFinite), meta.key)
      assert.ok(Math.abs(Math.hypot(...p.pivot.map((v, j) => v - p.root[j])) - 74) < 1e-6)
      assert.ok(p.locks.every(x => Math.abs(x) <= 29) && p.folds.every(x => Math.abs(x) <= 16))
    }
  }
})
