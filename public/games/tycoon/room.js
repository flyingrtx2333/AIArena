import { mountRoom } from '/shared/room-table.js'
import { cast, characterFor } from '../bubble/characters.js'

const $ = (id) => document.getElementById(id)

export function bayCast(people) {
  const ids = Object.keys(cast)
  const actors = {}
  const reserved = new Set()
  for (const [s, p] of Object.entries(people)) {
    const id = characterFor(p.art)
    if (id && cast[id]) {
      actors[s] = id
      reserved.add(id)
    }
  }
  for (const s of Object.keys(people)) {
    if (actors[s]) continue
    actors[s] = ids.find((id) => !reserved.has(id))
    reserved.add(actors[s])
  }
  return actors
}

export function joinBay({ show, ...options }) {
  return mountRoom({
    ...options,
    game: 'tycoon',
    update(next, old, table) {
      const lobby = !next.state
      for (const id of ['btn-new', 'practice', 'cast', 'btn-matches', 'transport', 'btn-speed', 'deal'])
        $(id).hidden = true
      for (const id of ['console', 'rank', 'ledger']) $(id).hidden = lobby
      const state = next.state || next.preview
      const labels = Object.fromEntries(
        Object.entries(table.people).map(([s, p]) => [s, s === next.me ? '我' : p.name]),
      )
      const advance = old?.state && state.turn === old.state.turn + 1
      show({ ...state, labels }, advance ? 850 : 0)
    },
  })
}

export function roomToolbar(r, moving, action, die) {
  if (!r.state) return
  const st = r.state
  let label,
    controls = ''
  if (r.paused) label = '已暂停 · 等待房主恢复'
  else if (moving) {
    label = r.seats[moving.seat].name + ' · ' + st.board[moving.pos].name
    controls = die(moving.die, true)
  } else if (st.result) label = st.result
  else if (r.prompt) {
    label = '你的回合 · ' + st.board[st.players[r.me].pos].name
    controls = action('roll', '掷骰子', 5)
  } else label = r.seats[st.active].name + ' 的回合'
  $('banner').textContent = label
  $('controls').innerHTML = controls
}
