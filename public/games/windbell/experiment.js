import { sites } from './world.js'

import cast from './cast.json' with { type: 'json' }
import campusCast from './campus-cast.json' with { type: 'json' }
export { cast, campusCast }
export const rounds = 28
export const timeAt = (t) => '第' + (1 + Math.floor(t / 14)) + '天 ' + (7 + (t % 14)) + ':00'
export function rebuild(seats, history, turn = history.length, scene) {
  const data = fresh(seats, scene)
  for (const actions of history.slice(0, turn)) {
    data.pending = actions
    settle(data)
  }
  return data
}
export function fresh(seats = cast.map((row) => row[0]), scene = 'harbor') {
  const roster = scene === 'campus' ? campusCast : cast
  return {
    scene,
    turn: 0,
    pending: [],
    history: [],
    people: seats
      .map((seat) => roster.find((row) => row[0] === seat))
      .map(([name, style, place]) => ({
        name,
        style,
        place,
        plan: '',
        memory: [],
      })),
  }
}

// Character overlap approximates relevance without an extra embedding request.
export function view(state, i) {
  const a = state.people[i]
  const nearby = state.people.filter((b) => b !== a && b.place === a.place).map((b) => b.name)
  const cues = new Set(a.place + a.plan + nearby.join(''))
  const rank = (m) =>
    m.importance / 10 +
    0.88 ** (state.turn - m.turn) +
    Math.min(1, [...new Set(m.text)].filter((ch) => cues.has(ch)).length / 12)
  const older = a.memory
    .slice(0, -3)
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 5)
  const recall = older.concat(a.memory.slice(-3)).sort((a, b) => a.turn - b.turn)
  return [
    a.name + '，' + a.style,
    timeAt(state.turn) + '，现在位于' + a.place,
    '在场：' + (nearby.join('、') || '没有其他人'),
    '上次计划：' + a.plan,
    ...recall.map((m) => timeAt(m.turn) + ' ' + m.text),
  ].join('\n')
}

// Everyone decides from the same start-of-hour snapshot. Speech precedes travel.
export function settle(state) {
  const { people, pending, turn } = state
  if (turn >= rounds || pending.length !== people.length) throw Error('时段尚未集齐或实验已结束')
  const actions = people.map((a, i) => ({
    ...pending[i],
    name: a.name,
    from: a.place,
    heardBy: pending[i].say ? people.filter((b) => b !== a && b.place === a.place).map((b) => b.name) : [],
  }))
  for (const [i, a] of people.entries()) {
    const choice = actions[i]
    for (const b of actions) {
      if (b.heardBy.includes(a.name))
        a.memory.push({ turn, text: b.from + '听到' + b.name + '说：' + b.say, importance: 5 })
    }
    a.memory.push({
      turn,
      importance: choice.importance,
      text:
        a.place +
        (choice.say ? '我说：' + choice.say : '') +
        ' → ' +
        choice.place +
        (choice.reflection ? '。认识：' + choice.reflection : ''),
    })
    a.plan = choice.plan
    a.place = choice.place
  }
  state.history.push({ turn, actions })
  state.turn++
  state.pending = []
}

export function report(state) {
  const heard = new Set(),
    lines = []
  for (const { turn, actions } of state.history) {
    for (const a of actions) {
      if (!a.say) continue
      const mentions = (state.scene === 'campus' ? /音乐会|演奏会|音乐节/ : /晚会|聚会|派对|风铃夜/).test(
        a.say
      )
      if (mentions) for (const name of a.heardBy) heard.add(name)
      lines.push({ turn, ...a, mentions })
    }
  }
  const present = state.history[25]?.actions
    .filter((a) => a.from === (state.scene === 'campus' ? '时间广场' : '旅舍'))
    .map((a) => a.name)
  return { heard: [...heard], present, lines }
}

// Spread people around each landmark on navigable ground.
export function positions(people, clear, locations = sites) {
  const taken = []
  return people.map((a) => {
    const [x, z] = locations[a.place]
    for (let r = 0; r < 10; r++)
      for (let k = 0; k <= 6 * r; k++) {
        const angle = (k * Math.PI) / (3 * r || 1) + (a.name.charCodeAt(0) % 31) * 0.29
        const p = [x + Math.cos(angle) * r * 1.53, z + Math.sin(angle) * r * 1.53]
        if (clear(...p) && taken.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 1.18)) {
          taken.push(p)
          return p
        }
      }
    return [x, z]
  })
}
