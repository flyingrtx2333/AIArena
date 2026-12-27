import { escHtml as esc } from '/shared/providers-modal.js'
import { mountRoom } from '/shared/room-table.js'
import { replayLink } from '/shared/replay.js'
import { customAvatarUrl } from '/shared/avatars.js'
import { playerName, portrait, logo } from '/shared/room-players.js'
import { defaultLineup, lineup, specialNames, winRules } from './lobby.js'
import { icon } from './icons.js'
const $ = (id) => document.getElementById(id)

function editLineup(table, size, initial) {
  const { ticket, seats } = table.data
  const choices = Object.keys(specialNames)
  const otherPlayers = Object.values(seats).some(p => p.human && !p.host && p.ready)
  let wolves = initial.wolves
  let selected = new Set(initial.specials)
  const villagers = () => size - wolves - selected.size
  const dialog = document.createElement('dialog')
  dialog.id = 'lineup-editor'
  dialog.setAttribute('aria-labelledby', 'lineup-title')
  const counter = (key, label, glyph) => `<div class="role-counter">
    <span>${icon(glyph)}${label}</span>
    <div><button data-less="${key}" aria-label="减少${label}">−</button>
    <output id="count-${key}" aria-label="${label}人数"></output>
    <button data-more="${key}" aria-label="增加${label}">+</button></div></div>`
  dialog.innerHTML = `<header><h3 id="lineup-title">调整阵容</h3><span>${size} 人局</span>
    <button class="ar-modal-close" aria-label="关闭">×</button></header>
    <div class="role-counts">${counter('wolves','狼人','wolf')}${counter('villagers','村民','people')}</div>
    <div class="specials-heading">神职 <output id="count-specials"></output></div>
    <div class="specials" role="group" aria-label="神职">
      ${choices.map(r => `<button data-special="${r}">${specialNames[r]}</button>`).join('')}
    </div>
    <p class="lineup-rule" aria-live="polite"></p>
    ${otherPlayers ? '<p>调整后，其他玩家需要重新准备。</p>' : ''}
    <footer><button id="lineup-reset">恢复默认</button>
      <button id="lineup-apply" class="gold">确定阵容</button></footer>`
  const find = selector => dialog.querySelector(selector)
  function render() {
    find('#count-wolves').value = wolves
    find('#count-villagers').value = villagers()
    find('#count-specials').value = selected.size + ' 人'
    find('[data-less=wolves]').disabled = wolves <= 1
    find('[data-more=wolves]').disabled = wolves + 1 >= size / 2 || villagers() <= 1
    find('[data-less=villagers]').disabled = villagers() <= 1 || selected.size === choices.length
    find('[data-more=villagers]').disabled = !selected.size
    for (const b of dialog.querySelectorAll('[data-special]')) {
      const on = selected.has(b.dataset.special)
      b.setAttribute('aria-pressed', String(on))
      b.disabled = !on && villagers() <= 1
    }
    find('.lineup-rule').textContent = selected.size
      ? '屠边 · 狼人淘汰全部村民或全部神职即胜'
      : '人数判胜 · 无神职，存活狼人达到好人人数即胜'
  }
  dialog.onclick = e => {
    const button = e.target.closest('button')
    if (!button || button.disabled) return
    const { special, more, less } = button.dataset
    if (button.id === 'lineup-apply') {
      const specials = choices.filter(r => selected.has(r))
      const config = { wolves, villagers: villagers(), specials }
      if (wolves !== initial.wolves || specials.join() !== initial.specials.join())
        table.configure('lineup', { lineup: config }, ticket)
      return dialog.close()
    }
    if (button.id === 'lineup-reset') {
      const defaults = defaultLineup(size)
      wolves = defaults.wolves
      selected = new Set(defaults.specials)
    } else if (special) {
      if (!selected.delete(special)) selected.add(special)
    } else if (more === 'wolves') wolves++
    else if (less === 'wolves') wolves--
    else if (more === 'villagers') selected.delete([...selected].at(-1))
    else if (less === 'villagers') selected.add(choices.find(r => !selected.has(r)))
    else return dialog.close()
    render()
  }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  render()
  dialog.showModal()
}

function showLineup(table, size, deck) {
  const { owner, invited } = table.data
  const bar = document.createElement('div')
  bar.className = 'room-lineup'
  bar.innerHTML = `<span>${deck.wolves} 狼</span><span>${deck.villagers} 民</span><span>${deck.specials.length} 神</span>`
  if (owner) {
    const edit = document.createElement('button')
    edit.id = 'edit-lineup'
    edit.setAttribute('aria-haspopup', 'dialog')
    edit.innerHTML = icon('models') + '调整阵容'
    edit.onclick = () => editLineup(table, size, deck)
    bar.append(edit)
  } else {
    const summary = document.createElement('small')
    summary.textContent = deck.specials.map(r => specialNames[r]).join(' · ') || '人数判胜'
    bar.append(summary)
  }
  $('room-panel').querySelector(invited ? '#take-seat label' : '.chairs').before(bar)
}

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
      : p.role === 'wolf' && st.win_rule === 'parity' ? '存活狼人达到好人人数即胜' : roles[p.role]
  return `<div class="my-role">${portrait(seats[me])}<div><h2 class="${p.team}">${esc(seats[me].name)} · ${p.role_name}</h2><small>${note}</small></div></div>`
}

function feed(r) {
  return r.state.log
    .map((row) => {
      const tag = row.interrupt ? '插话' : row.resume ? '续言' : row.type === 'whisper' ? '狼队密议' : row.reply_to ? '回应' : row.secret ? (row.type === 'wolf_chat' ? '狼队' : '私密') : ''
      return `<div class="entry ${row.secret ? 'secret' : ''} ${row.type}">
      ${row.seat ? portrait(r.seats[row.seat]) : ''}
      <div>${row.seat ? `<strong>${playerName(r.seats[row.seat])}</strong>` : ''}${tag ? `<em>${tag}</em>` : ''}
      ${esc(row.text)}</div></div>`
    })
    .join('')
}

function waiting({ state: st, seats, thinking, recovering }) {
  if (recovering) return '正在重新连接，已保留行动'
  if (thinking) return seats[thinking].name + ' 正在思考'
  if (st.duel) return seats[st.duel.seat].name + ' 正在回应 ' + seats[st.duel.source].name
  if (st.speaker) return seats[st.speaker].name + (seats[st.speaker].human ? ' 正在发言' : ' 准备发言')
  if (st.phase === 'night') return '天黑请闭眼，等待夜间行动'
  return '等待其他玩家行动'
}

function choice(key, label, player) {
  const face = player ? portrait(player) + logo(player) : ''
  return `<label><input type="radio" value="${esc(key)}" name="choice" required><span>${face}${esc(label)}</span></label>`
}

export function councilPlayers(people) {
  return Object.fromEntries(Object.entries(people).map(([s,p]) =>
    [s, {...p, photo:p.human ? customAvatarUrl(p.avatar) : ''}]))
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
    const actions = $('room-actions')
    if (!r.owner) {
      actions.innerHTML = '<p>对局暂停，等待房主恢复。</p>'
      return
    }
    const bots = Object.keys(r.models || {})
    // The current speaker is public. Never infer a night actor or a secret ballot.
    const speaker = st.phase === 'day_speech' && bots.includes(st.speaker) ? st.speaker : ''
    const title = speaker ? esc(r.seats[speaker].name) + ' · 发言暂停' : '对局已暂停'
    actions.innerHTML = `<h3>${title}</h3>
      <p>${esc(r.pause_reason || '进度已保留，可以从当前行动继续。')}</p>
      <div class="recover">${bots.length ? `<select aria-label="选择要更换模型的座位">
        ${speaker ? '' : '<option value="" disabled selected>选择座位</option>'}
        ${bots.map(s=>`<option value="${s}" ${s === speaker ? 'selected' : ''}>${esc(r.seats[s].name)}</option>`).join('')}
        </select><button id="room-replace" ${speaker ? '' : 'disabled'}>换模型</button>` : ''}
        <button class="gold" id="room-continue">恢复对局</button></div>`
    $('room-continue').onclick = () => $('room-resume').click()
    if (bots.length) {
      const select = actions.querySelector('select')
      select.onchange = () => { $('room-replace').disabled = !select.value }
      $('room-replace').onclick = () => r.choose(select.value)
    }
  } else if (st.result) {
    $('room-actions').innerHTML = `<h3>${esc(st.result)}</h3>
      <div class="room-finished">
        <button id="room-report">终局复盘</button>
        ${r.replay_id ? '<button id="room-replay">回放本局</button>' : ''}
        ${r.owner ? '<button id="room-again" class="gold">再来一局</button>' : ''}
      </div>`
    $('room-report').onclick = () => $('report-open').click()
    if (r.replay_id) $('room-replay').onclick = () => location.assign(replayLink('mafia',r.replay_id))
    if (r.owner) $('room-again').onclick = () => $('room-reset').click()
  } else if (!prompt) {
    $('room-actions').innerHTML = `<div class="waiting" role="status">${esc(waiting(r))}</div>`
  } else if (prompt.listenMs != null) {
    $('room-actions').innerHTML = '<form id="move" class="listen-window">' +
      '<button value="skip">继续旁听</button><button class="gold" value="bid">申请接话</button></form>'
    const form = $('move')
    const remaining = Math.max(0, prompt.listenMs - (performance.now() - r.receivedAt))
    form.style.setProperty('--window', remaining + 'ms')
    setTimeout(() => {
      if (form.isConnected) form.replaceWith('正在旁听')
    }, remaining)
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
      const receivedAt = performance.now()
      const seats = Object.keys(table.people)
      const map = (fn) => Object.fromEntries(seats.map((s) => [s, fn(table.people[s])]))
      const people = councilPlayers(table.people)
      const lobby = !next.state
      const deck = next.lineup || defaultLineup(seats.length)
      const state = lobby
        ? {
            day: 1,
            turn: 0,
            phase: 'night',
            win_rule: deck.specials.length ? 'edge' : 'parity',
            max_days: 8,
            double_save: seats.length === 6 && deck.specials.includes('witch'),
            players: map(() => ({ alive: true })),
            seats,
            log: [],
          }
        : { ...next.state, seats, win_reason: next.state.reason }
      state.lineup = deck
      const last = state.log.at(-1)
      const speech =
        last?.type === 'speech' && !last.secret && !next.paused && !state.result && !next.thinking
          ? { ...last, suspect: last.target }
          : null
      const match = { id: table.id, names: map((p) => p.name), config: { models: map((p) => p.model || 'human') } }
      $('room-role').hidden = $('room-actions').hidden = $('feed-list').hidden = lobby
      $('match-id').textContent = lobby ? '' : '真人 VS AI'
      $('err-bar').hidden = true
      $('btn-godview').hidden =
        $('btn-rooms').hidden =
        $('btn-new').hidden =
        $('btn-usage').hidden =
        $('btn-providers').hidden =
          true
      $('btn-matches').hidden = !state.result
      $('guest').hidden =
        $('win-odds').hidden =
        $('jump').hidden =
          true
      if (!$('btn-sound').closest('nav')) {
        $('rules').before($('btn-director'), $('btn-sound'), $('mixer'))
      }
      $('btn-director').hidden = lobby
      show({
        state,
        match,
        people,
        speech,
        me: next.me,
        lobby,
        owner: next.owner,
        replayId: next.replay_id,
        choose: table.choose,
        duration: Math.min(5.2, 1.4 + (speech?.text.length || 0) * .068),
        turn: state.turn, speed: 1, paused: next.paused, prompt: !!next.prompt,
        playing: !lobby && !next.paused && !state.result,
        data: { spectator:true, thinking:next.thinking }, calls: [],
        reveal: !!state.result,
      }, () => {
        if (lobby) return
        matchPanel({ ...next, seats: people, choose: table.choose, receivedAt })
        if (!old?.state) $('feed-list').scrollTop = $('feed-list').scrollHeight
      })
      if (lobby) {
        showLineup(table, seats.length, deck)
        $('phase-pill').textContent = seats.length + ' 人局 · ' + winRules[state.win_rule].name
        $('core-day').textContent = '暗影议会'
        $('core-phase').textContent = next.invited
          ? '邀请入座'
          : Object.values(people).every((p) => !p.human || p.ready)
            ? '准备就绪'
            : '等待准备'
        $('core-potions').textContent = lineup(seats.length, deck)
        $('core-stats').textContent = Object.values(people).filter((p) => p.human && !p.reserved).length + ' 位真人'
      }
    },
  })
  $('room-actions').onsubmit = async (e) => {
    e.preventDefault()
    const form = e.target
    const buttons = form.querySelectorAll('button')
    if (buttons[0].disabled) return
    buttons.forEach(button => button.disabled = true)
    const fields = new FormData(form)
    await room.act(e.submitter?.value || fields.get('choice') || '', fields.get('text') || '')
    buttons.forEach(button => button.disabled = false)
  }
  return room
}
