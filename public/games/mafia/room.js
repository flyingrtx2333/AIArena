import { confirmAction } from '/shared/dialog.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { councilSeconds } from '../../shared/actors/pacing.js'
import { reduced } from '/shared/portraits.js'
import { t } from '/shared/locale.js'
import { mountRoom } from '/shared/room-table.js'
import { finished, nightDraft, privateControls } from './room-play.js'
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
    find('[data-more=villagers]').disabled = selected.size <= 1
    for (const b of dialog.querySelectorAll('[data-special]')) {
      const on = selected.has(b.dataset.special)
      b.setAttribute('aria-pressed', String(on))
      b.disabled = on ? selected.size <= 1 : villagers() <= 1
    }
    find('#lineup-apply').disabled = !selected.size
    find('.lineup-rule').textContent = '标准暗牌 · 屠边 · 至少保留 1 名神职'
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
    summary.textContent = (deck.specials.map(r => specialNames[r]).join(' · ') || '人数判胜') + ' · 标准暗牌'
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

function named(row, me) {
  return row?.type === 'speech' && row.seat !== me &&
    (row.mentions?.includes(me) || row.reply_to === me || row.target === me)
}

function feed(r) {
  return r.state.log
    .map((row) => {
      const personal = named(row, r.me)
      const action = row.type === 'farewell' ? '遗言' : row.interrupt ? '插话' : row.resume ? '续言' : row.type === 'whisper' ? '狼队密议' : row.secret ? (row.type === 'wolf_chat' ? '狼队' : '私密') : ''
      const reply = row.reply_to && r.seats[row.reply_to]
        ? '回应' + (row.reply_to === r.me ? '你' : ' ' + r.seats[row.reply_to].name)
        : personal ? '提到你' : ''
      const tag = [action, reply, row.assisted && t('备用代答')].filter(Boolean).join(' · ')
      return `<div class="entry ${row.secret ? 'secret' : ''} ${personal ? 'mentioned' : ''} ${row.type}">
      ${row.seat ? portrait(r.seats[row.seat]) : ''}
      <div>${row.seat ? `<strong>${playerName(r.seats[row.seat])}</strong>` : ''}${tag ? `<em>${esc(tag)}</em>` : ''}
      ${esc(row.text)}</div></div>`
    })
    .join('')
}

export function recoveryLabel(info) {
  const reason = {timeout:'响应超时', limit:'输出未完成', invalid:'回复无效', empty:'回复为空',
    rate:'请求受限', guard:'安全校验未通过', rule_echo:'发言照抄规则'}
  return t(reason[info?.cause] || '模型暂不可用') + ' · ' + t('正在重试')
}

function recoveryControls(r) {
  $('room-recovery')?.remove()
  if (!r.recovery || r.paused || r.state.result) return
  const actions = $('room-actions')
  actions.querySelector('.waiting')?.remove()
  const bar = document.createElement('div')
  bar.id = 'room-recovery'
  bar.className = 'recover'
  const seat = r.recovery.seat
  const name = seat ? r.seats[seat].name + ' · ' : ''
  bar.innerHTML = '<span role="status">' + esc(name + recoveryLabel(r.recovery)) + '</span>'
  if (r.owner && r.models) {
    const button = document.createElement('button')
    button.textContent = t('换模型')
    // There is no suggested seat during secret actions, even for the host.
    if (seat) button.onclick = () => r.choose(seat)
    else {
      const select = document.createElement('select')
      select.setAttribute('aria-label', t('选择要更换模型的座位'))
      select.add(new Option(t('选择座位'), ''))
      for (const s of Object.keys(r.models)) {
        select.add(new Option(r.seats[s].position + ' ' + r.seats[s].name, s))
      }
      button.disabled = true
      select.onchange = () => { button.disabled = !select.value }
      button.onclick = () => r.choose(select.value)
      bar.append(select)
    }
    bar.append(button)
  }
  actions.prepend(bar)
}

// Only the published order is safe to show. A private reaction may still
// interrupt the round before the next player gets the microphone.
function speechWait(room, state, people) {
  if (state.phase !== 'day_speech' || state.result || room.paused || room.prompt) return
  const order = state.speech_order || []
  if (!order.length && !state.speaker) return
  const last = state.log.at(-1)
  const previous = last?.phase === 'day_speech' && !last.secret && ['speech','pass'].includes(last.type)
  const seat = state.speaker || (previous ? order[order.indexOf(last.seat) + 1] : order[0])
  if (state.speaker && people[seat]?.human) return
  const queued = !room.thinking && seat && !people[seat].human ? seat : null
  const label = room.thinking ? people[room.thinking].name + ' 正在思考'
    : state.speaker ? people[seat].name + ' 准备发言'
    : 'AI 正在思考' + (seat ? ' · ' + (seat === room.me ? '下一个是你' : '下一位 ' + people[seat].name) : '')
  return {queued, label}
}

function waiting({ state: st, seats, progress, recovering }) {
  if (recovering) return '模型正在重试，已保留行动'
  if (progress) return progress.label
  if (st.phase === 'farewell' && st.speaker) return seats[st.speaker].name + ' 正在留遗言'
  if (st.phase === 'direction') return '等待警长选择发言方向'
  if (st.speaker) return seats[st.speaker].name + (seats[st.speaker].human ? ' 正在发言' : ' 准备发言')
  if (st.phase === 'dawn') return '正在结算昨夜结果'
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

// Insert only a nickname. The server resolves names in all free text,
// including pasted speech, and only an explicit action selects a target.
function mentionPicker(form, r) {
  const input = form.elements.text
  const toggle = form.querySelector('.mention-toggle')
  const list = form.querySelector('.mention-choices')
  const submit = form.querySelector('.gold')
  const count = form.querySelector('.speech-count')
  const others = Object.entries(r.seats).filter(([s]) => s !== r.me)
  const updateLabel = () => {
    if (count) count.textContent = input.value.length + ' / ' + input.maxLength
    if (r.state.phase === 'day_speech') submit.textContent = input.value.trim() || input.required ? '发言' : '过麦'
    if (r.state.phase === 'farewell') submit.textContent = input.value.trim() ? '留遗言' : '跳过'
  }
  let start, end
  function close() {
    list.hidden = true
    toggle.setAttribute('aria-expanded','false')
  }
  function open(begin, finish, term = '') {
    start = begin
    end = finish
    const matches = others.filter(([,p]) => p.name.toLowerCase().includes(term.toLowerCase()))
    if (!matches.length) return close()
    const feed = $('feed-list')
    const pinned = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 45
    list.innerHTML = matches.map(([s,p]) =>
      `<button type="button" data-mention="${s}" translate="no">${portrait(p)}${esc(p.name)}</button>`
    ).join('')
    list.hidden = false
    toggle.setAttribute('aria-expanded','true')
    if (pinned) feed.scrollTop = feed.scrollHeight
  }
  toggle.onclick = () => list.hidden ? open(input.selectionStart, input.selectionEnd) : close()
  input.oninput = () => {
    updateLabel()
    const match = input.value.slice(0,input.selectionStart).match(/[@＠]([^@＠\s，。！？,!?]*)$/u)
    if (match) open(match.index, input.selectionStart, match[1])
    else close()
  }
  input.onclick = close
  form.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); close(); input.focus() }
    if (e.target === input && input.matches('textarea') && e.key === 'Enter' && !e.shiftKey &&
        (e.metaKey || e.ctrlKey || matchMedia('(pointer:fine)').matches)) {
      e.preventDefault()
      if (!e.repeat && input.value.trim()) form.requestSubmit(submit)
    }
  })
  list.onclick = e => {
    const item = e.target.closest('[data-mention]')
    if (!item) return
    const insert = '@' + r.seats[item.dataset.mention].name + ' '
    if (input.value.length - end + start + insert.length > input.maxLength) {
      input.setCustomValidity('字数不足，请先缩短发言')
      input.reportValidity()
      input.setCustomValidity('')
      return
    }
    input.setRangeText(insert, start, end, 'end')
    close()
    input.dispatchEvent(new Event('input', { bubbles:true }))
    input.focus()
  }
  updateLabel()
}

function matchPanel(r, room) {
  const st = r.state,
    prompt = r.prompt
  const list = $('feed-list')
  const pinned = list.scrollTop + list.clientHeight >= list.scrollHeight - 45
  $('room-role').innerHTML = heading(r)
  if (r.withdrawTicket) {
    const withdraw = document.createElement('button')
    withdraw.type = 'button'
    withdraw.textContent = t('退水')
    withdraw.onclick = async () => {
      if (await confirmAction({
        title: '退出警长竞选？', message: '退水后不能参加首轮警长投票。', action: '退水',
      })) {
        room.change('withdraw', { match: r.match, ticket: r.withdrawTicket })
      }
    }
    $('room-role').querySelector('.my-role').append(withdraw)
  }
  if (r.explodeTicket) {
    const explode = document.createElement('button')
    explode.type = 'button'
    explode.textContent = t('自爆')
    explode.onclick = async () => {
      if (await confirmAction({
        title: '确认自爆？', message: '公开狼人身份并立即出局，结束本轮发言。', action: '自爆',
      })) {
        room.change('explode', { match: r.match, ticket: r.explodeTicket })
      }
    }
    $('room-role').querySelector('.my-role').append(explode)
  }
  list.innerHTML = feed(r)
  if (pinned) list.scrollTop = list.scrollHeight
  if (r.paused) {
    const actions = $('room-actions')
    if (!st.dark) {
      $('room-resume').hidden = true
      actions.textContent = r.pause_reason || '旧版狼人杀对局仅供回看'
      return
    }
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
    finished(r, room)
  } else if (!prompt && st.phase === 'night' && st.players[r.me].alive) {
    nightDraft(r)
    const sight = st.log.findLast(row => row.type === 'witch_sight' && row.seat === r.me && row.day === st.day)
    if (sight && !$('room-actions').querySelector('.waiting')) {
      const detail = document.createElement('div')
      detail.className = 'waiting'
      detail.textContent = sight.text + ' · ' + t('等待天亮')
      $('room-actions').prepend(detail)
    }
  } else if (!prompt) {
    $('room-actions').innerHTML = `<div class="waiting" role="status">${esc(waiting(r))}</div>`
  } else {
    // An unrelated poll (e.g. a profile photo refresh) must not erase a draft.
    if ($('move')?.dataset.ticket === prompt.ticket && prompt.ticket) return
    const choices = Object.entries(prompt.choices)
    const canMention = prompt.text && Object.hasOwn(prompt.choices, 'done')
    const speaking = canMention && (st.phase === 'day_speech' || st.phase === 'farewell')
    const autoDone = speaking && choices.length === 1 && choices[0][0] === 'done'
    const textAttrs = prompt.text ? `name="text" placeholder="${esc(prompt.text)}" aria-label="${esc(prompt.text)}"
      autocomplete="off" maxlength="${prompt.limit}" ${prompt.required ? 'required' : ''}` : ''
    const mentionButton = canMention ? `<button type="button" class="mention-toggle" aria-label="点名玩家" aria-controls="mention-choices" aria-expanded="false">@${speaking ? ' 点名' : ''}</button>` : ''
    const submitButton = `<button class="gold" type="submit">${prompt.required ? '发言' : '确认行动'}</button>`
    $('room-actions').innerHTML = `<form id="move" class="${speaking ? 'speech-form' : ''}">
      <h3>${esc(prompt.title)}${speaking ? '<span class="speech-count"></span>' : ''}</h3>
      ${prompt.hint ? `<small>${esc(prompt.hint)}</small>` : ''}
      ${autoDone ? '<input type="hidden" name="choice" value="done">' :
        choices.length
          ? `<div class="choices">${choices
              .map(([key, label]) => choice(key, label, target(r, key)))
              .join('')}</div>`
          : ''
      }
      ${canMention ? '<div class="mention-choices" id="mention-choices" hidden></div>' : ''}
      ${speaking
        ? `<div class="speech-editor"><textarea rows="3" ${textAttrs}></textarea>${mentionButton}${submitButton}</div>`
        : `${mentionButton}${prompt.text ? `<input type="text" ${textAttrs}>` : ''}${submitButton}`}
    </form>`
    const form = $('move')
    form.dataset.ticket = prompt.ticket
    if (canMention) {
      const done = form.querySelector('input[type=radio][value="done"]')
      if (done) done.checked = true
      mentionPicker(form, r)
    }
  }
}

// Only the server's projection is passed into the same stage used by spectators.
// Lobby chairs have no assigned roles yet.
export function joinCouncil({ show, traces, ...options }) {
  const room = mountRoom({
    ...options,
    game: 'mafia',
    update(next, old, table) {
      if (next.match !== old?.match || !next.state) privateControls(null)
      if (next.match !== old?.match && old?.state) $('room-actions').replaceChildren()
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
            win_rule: 'edge',
            dark: true,
            rules_version: 2,
            pack_vote: true,
            max_days: 0,
            free_interruption: false,
            double_save: seats.length === 6 && deck.specials.includes('witch'),
            players: map(() => ({ alive: true })),
            seats,
            log: [],
          }
        : { ...next.state, seats, win_reason: next.state.reason }
      state.lineup = deck
      const progress = speechWait(next, state, people)
      const last = state.log.at(-1)
      const speech =
        state.phase === 'day_speech' && last?.type === 'speech' && !last.secret && !next.paused && !state.result && !next.thinking &&
          !(next.prompt && state.speaker === next.me)
          ? { ...last, suspect: last.target, personal:named(last,next.me), look_at:last.look_at || (named(last,next.me) ? next.me : undefined) }
          : null
      const match = { id: next.match || table.id, names: map((p) => p.name), config: { models: map((p) => p.model || 'human'), free_interruption: state.free_interruption } }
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
        // Voice may have installed before the room hid the spectator footer.
        if ($('btn-voice')) $('btn-sound').before($('btn-voice'))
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
        canReplace: !!next.models,
        replayId: next.replay_id,
        choose: table.choose,
        duration: councilSeconds(speech, 1, reduced.matches),
        turn: state.turn, speed: 1, paused: next.paused, prompt: !!next.prompt,
        nightStage: next.nightStage, promptTitle: next.prompt?.title,
        playing: !lobby && !next.paused && !state.result,
        data: { spectator:true, thinking:next.thinking, recovery:next.recovery, progress }, calls: [],
        reveal: !!state.result,
      }, () => {
        if (lobby) return traces(next)
        const view = { ...next, seats: people, choose: table.choose, progress }
        matchPanel(view, room)
        privateControls(view, room)
        traces(view)
        recoveryControls(view)
        if (!old?.state) $('feed-list').scrollTop = $('feed-list').scrollHeight
      })
      if (lobby) {
        showLineup(table, seats.length, deck)
        $('phase-pill').textContent = seats.length + ' 人局 · ' + winRules[state.win_rule].name
        $('core-day').textContent = '狼人杀'
        $('core-phase').textContent = next.invited
          ? '邀请入座'
          : Object.values(people).every((p) => !p.human || p.ready)
            ? '准备就绪'
            : '等待准备'
        $('core-potions').textContent = lineup(seats.length, deck)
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
    if (form.dataset.ticket && room.data.prompt?.ticket !== form.dataset.ticket) {
      buttons.forEach(button => button.disabled = false)
      return room.refresh()
    }
    // The room accepts printable speech only. Preserve word boundaries on paste and Shift+Enter.
    const text = fields.get('text') || ''
    const message = form.classList.contains('speech-form') ? text.replace(/[\r\n\t]+/g,' ') : text
    await room.act(e.submitter?.value || fields.get('choice') || '', message)
    buttons.forEach(button => button.disabled = false)
  }
  return room
}
