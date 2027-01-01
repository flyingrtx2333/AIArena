import { createRoomTable } from '/shared/room-table.js'
import { names } from './board.js'
import { english } from '/shared/locale.js'

const sides = Object.keys(names)
const wing = (s) => names[s] + '军'
export const relative = (s, me) => sides[(sides.indexOf(s) - sides.indexOf(me) + 4) % 4]
export const position = s => english ? ['South', 'West', 'North', 'East'][sides.indexOf(s)] : wing(s)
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
  return { board, players, phase: 'lobby', turn: 0, max_turns: 400, log: [], active: '', quiet: 0, result: '' }
}

export function createTable(options) {
  let choosing = false

  function seatControls(next, old) {
    const { me, owner, ticket, seats, seatRequests = [] } = next
    if (me !== old?.me || old?.phase !== 'lobby') choosing = false
    const bar = document.createElement('div')
    bar.className = 'seat-bar'
    const toggle = document.createElement('button')
    toggle.textContent = english ? 'Switch seat' : '换座'
    toggle.setAttribute('aria-controls', 'seat-choices')
    bar.append(document.getElementById('room-go'), toggle)
    const choices = document.createElement('div')
    choices.id = 'seat-choices'
    const swap = (seat, decision) => table.configure('junqi_swap', { seat, decision }, ticket)
    for (const side of sides) {
      const p = seats[side]
      if (side === me || p.reserved) continue
      const button = document.createElement('button')
      button.dataset.swap = side
      button.textContent = position(side)
      const name = document.createElement('small')
      name.textContent = p.human ? p.name : 'AI'
      name.translate = false
      button.append(name)
      button.onclick = () => {
        choosing = false
        if (owner && !p.human) table.configure('swap', { seat: side }, ticket)
        else swap(side, 'request')
      }
      choices.append(button)
    }
    toggle.disabled = !choices.childElementCount
    function expand(open) {
      choosing = open && !toggle.disabled
      choices.hidden = !choosing
      toggle.setAttribute('aria-expanded', choosing)
    }
    toggle.onclick = () => expand(!choosing)
    expand(choosing)
    document.querySelector('#room-panel .room-top').after(bar, choices)
    for (const { source, target, approver } of seatRequests) {
      const row = document.createElement('div')
      row.className = 'seat-request'
      row.setAttribute('role', 'status')
      const label = document.createElement('span')
      const mine = source === me
      label.textContent = mine
        ? english ? `Move to ${position(target)} · Waiting for ${seats[approver].name}`
          : `换至${position(target)}，等待${seats[approver].name}同意`
        : english ? `${seats[source].name} requests ${position(target)}`
          : seats[source].name + (target === me ? ' 想与你换座' : ' 想换到' + position(target))
      row.append(label)
      const actions = mine ? { cancel: english ? 'Cancel' : '取消' }
        : { decline: english ? 'Decline' : '拒绝', accept: english ? 'Accept' : '同意' }
      for (const [decision, text] of Object.entries(actions)) {
        const button = document.createElement('button')
        button.dataset.swapReply = decision
        button.textContent = text
        button.onclick = () => swap(mine ? target : source, decision)
        row.append(button)
      }
      choices.after(row)
    }
  }

  const table = createRoomTable({
    ...options,
    update(next, old) {
      if (next.phase === 'lobby' && !next.invited) {
        seatControls(next, old)
        const panel = document.getElementById('room-panel')
        const privacy = panel.querySelector('.ai-access')
        if (privacy) panel.querySelector('.room-friends')?.append(privacy)
        const row = document.createElement('div')
        row.className = 'room-sizes first-army'
        row.setAttribute('role', 'group')
        const title = english ? 'First move' : '先手'
        row.setAttribute('aria-label', title)
        row.textContent = title
        for (const side of ['random', ...sides]) {
          const button = document.createElement('button')
          button.textContent = side === 'random' ? (english ? 'Random' : '随机')
            : english ? 'SWNE'[sides.indexOf(side)] : names[side]
          button.dataset.first = side
          button.disabled = !next.owner
          button.setAttribute('aria-pressed', next.first === side)
          button.onclick = () => {
            if (next.first !== side) table.configure('junqi_first', { seat: side }, next.ticket)
          }
          row.append(button)
        }
        panel.querySelector('.chairs').before(row)
      }
      return options.update(next, old)
    },
    game: 'junqi',
    relation,
    startLabel: '开始布阵',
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
      avatar: p.avatar,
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
