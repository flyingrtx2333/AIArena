import { createRoomTable } from '/shared/room-table.js'
import { names } from './board.js'

const sides = Object.keys(names)
const wing = (s) => names[s] + '军'
const relative = (s, me) => sides[(sides.indexOf(s) - sides.indexOf(me) + 4) % 4]
const relation = (s, me) => ({ A: '我', B: '对手', C: '盟友', D: '对手' })[relative(s, me)]

export function orient(map, me) {
  const points = map.points.map(([x, y]) => {
    for (let i = 0; i < sides.indexOf(me); i++) [x, y] = [y, -x]
    return [x, y]
  })
  return { ...map, points, slots: map.slots.map((i) => i + sides.indexOf(me) * 30) }
}

export function waitingBoard(map) {
  const board = map.points.map(() => '')
  const players = {}
  sides.forEach((s, j) => {
    players[s] = { alive: true, count: 25, score: 0 }
    for (const i of map.slots) board[30 * j + (i % 30)] = s + '?'
  })
  return { board, players, phase: 'lobby', turn: 0, max_turns: 200, log: [], active: '', quiet: 0, result: '' }
}

export function createTable(options) {
  const table = createRoomTable({
    ...options,
    game: 'junqi',
    relation,
    startLabel: '开始布阵',
    costLabel: '布阵和行军',
    invitationText: (next, people) => {
      const host = sides.find((s) => people[s].host)
      return (relative(host, next.seat) === 'C' ? '并肩作战' : '对战') + ' · 南北对东西'
    },
  })
  function player(s) {
    const p = table.people[s],
      me = table.data.me
    return {
      s,
      id: p.art,
      label: p.name,
      role: relation(s, me),
      corner: relative(s, me),
      human: p.human,
      editable: table.data.owner && !table.data.state && !p.human,
      local: p.model === 'local',
      detail: p.detail,
    }
  }
  return Object.assign(table, { player })
}
