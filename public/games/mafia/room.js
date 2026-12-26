import { escHtml as esc } from '/shared/providers-modal.js'
import { mountRoom } from '/shared/room-table.js'
import { playerName, portrait, logo } from '/shared/room-players.js'
const $ = (id) => document.getElementById(id)

const lineup = { 6: '2 狼 · 预言家 · 女巫 · 2 民', 8: '2 狼 · 预巫猎 · 3 民', 12: '4 狼 · 预巫猎愚 · 4 民' }
const roles = {
  wolf: '与狼队密议，淘汰全部神职或村民',
  seer: '每晚查验一人的阵营',
  witch: '每晚最多使用一种药',
  villager: '从发言和票型中找出狼人',
  hunter: '被刀或放逐时可开枪，中毒除外',
  fool: '首次被放逐可免死，失去投票权',
}

function target(r, key) {
  return r.seats[key === 'save' ? r.prompt.saveTarget : key]
}

function heading({ state: st, me, seats }) {
  const p = st.players[me],
    pot = st.potions
  const note = !p.alive
    ? '已出局 · ' + p.cause
    : pot
      ? (pot.heal ? '解药可用' : '解药已用') + ' · ' + (pot.poison ? '毒药可用' : '毒药已用')
      : roles[p.role]
  return `<div class="my-role">${portrait(seats[me])}<div><h2 class="${p.team}">${esc(seats[me].name)} · ${p.role_name}</h2><small>${note}</small></div></div>`
}

function feed(r) {
  return r.state.log
    .map((row) => {
      const tag = row.secret ? (row.type === 'wolf_chat' ? '狼队' : '私密') : ''
      return `<div class="entry ${row.secret ? 'secret' : ''} ${row.type}">
      ${row.seat ? portrait(r.seats[row.seat]) : ''}
      <div>${row.seat ? `<strong>${playerName(r.seats[row.seat])}</strong>` : ''}${tag ? `<em>${tag}</em>` : ''}
      ${esc(row.text)}</div></div>`
    })
    .join('')
}

function waiting({ state: st, seats }) {
  if (st.speaker) return seats[st.speaker].name + ' 正在发言'
  if (st.phase === 'night') return '天黑请闭眼，等待夜间行动'
  return '等待其他玩家行动'
}

function choice(key, label, player) {
  const face = player ? portrait(player) + logo(player) : ''
  return `<label><input type="radio" value="${esc(key)}" name="choice" required><span>${face}${esc(label)}</span></label>`
}

function matchPanel(r) {
  const st = r.state,
    prompt = r.prompt
  const list = $('feed-list')
  const pinned = list.scrollTop + list.clientHeight >= list.scrollHeight - 45
  $('room-role').innerHTML = heading(r)
  list.innerHTML = feed(r)
  if (pinned) list.scrollTop = list.scrollHeight
  if (r.paused) {
    $('room-actions').innerHTML = '<p>对局暂停，请房主检查模型或恢复对局。</p>'
  } else if (st.result) {
    $('room-actions').innerHTML = `<h3>${esc(st.result)}</h3>`
  } else if (!prompt) {
    $('room-actions').innerHTML = `<div class="waiting">${esc(waiting(r))}</div>`
  } else {
    const choices = Object.entries(prompt.choices)
    $('room-actions').innerHTML = `<form id="move">
      <h3>${esc(prompt.title)}</h3>
      ${prompt.hint ? `<small>${esc(prompt.hint)}</small>` : ''}
      ${
        choices.length
          ? `<div class="choices">${choices
              .map(([key, label]) => choice(key, label, target(r, key)))
              .join('')}</div>`
          : ''
      }
      ${
        prompt.text
          ? `<input type="text" name="text" placeholder="${esc(prompt.text)}" aria-label="${esc(prompt.text)}"
        autocomplete="off" maxlength="${prompt.limit}" ${prompt.required ? 'required' : ''}>`
          : ''
      }
      <button class="gold">${prompt.required ? '发言' : '确认行动'}</button>
    </form>`
  }
}

// Only the server's projection is passed into the same stage used by spectators.
// Lobby chairs have no assigned roles yet.
export function joinCouncil({ show, ...options }) {
  const room = mountRoom({
    ...options,
    game: 'mafia',
    update(next, old, table) {
      const people = table.people
      const seats = Object.keys(people)
      const map = (fn) => Object.fromEntries(seats.map((s) => [s, fn(people[s])]))
      const lobby = !next.state
      const state = lobby
        ? {
            day: 1,
            turn: 0,
            phase: 'night',
            win_rule: 'edge',
            max_days: 8,
            double_save: seats.length === 6,
            players: map(() => ({ alive: true })),
            seats,
            log: [],
          }
        : { ...next.state, seats, win_reason: next.state.reason }
      const last = state.log.at(-1)
      const speech =
        last?.type === 'speech' && state.phase === 'day_speech' && !state.result
          ? { seat: last.seat, text: last.text, suspect: last.target }
          : null
      const match = { id: table.id, names: map((p) => p.name), config: { models: map((p) => p.model || 'human') } }
      $('room-role').hidden = $('room-actions').hidden = $('feed-list').hidden = lobby
      $('match-id').textContent = lobby ? '' : '真人 VS AI'
      $('err-bar').hidden = true
      $('btn-godview').hidden =
        $('btn-rooms').hidden =
        $('btn-new').hidden =
        $('btn-usage').hidden =
        $('btn-matches').hidden =
        $('btn-providers').hidden =
          true
      $('guest').hidden =
        $('jump').hidden =
          true
      show({
        state,
        match,
        people,
        speech,
        me: next.me,
        lobby,
        owner: next.owner,
        choose: table.choose,
        duration: 2,
        reveal: !!state.result,
      })
      if (lobby) {
        $('phase-pill').textContent = seats.length + ' 人局 · 屠边'
        $('core-day').textContent = '暗影议会'
        $('core-phase').textContent = next.invited
          ? '邀请入座'
          : Object.values(people).every((p) => !p.human || p.ready)
            ? '准备就绪'
            : '等待准备'
        $('core-potions').textContent = lineup[seats.length]
        $('core-stats').textContent = Object.values(people).filter((p) => p.human && !p.reserved).length + ' 位真人'
      } else {
        matchPanel({ ...next, seats: people })
        if (!old?.state) $('feed-list').scrollTop = $('feed-list').scrollHeight
      }
    },
  })
  $('room-actions').onsubmit = async (e) => {
    e.preventDefault()
    const form = e.target
    const button = form.querySelector('button')
    if (button.disabled) return
    button.disabled = true
    const fields = new FormData(form)
    await room.act(fields.get('choice') || '', fields.get('text') || '')
    button.disabled = false
  }
  return room
}
