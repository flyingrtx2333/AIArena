import { dialogue } from '/shared/actors/performance.js'
import { voice } from '../../shared/voice.js'
import { BRAND_META, brandSvg } from '../../logos.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { avatarStyle } from '/shared/avatars.js'
import { english, t } from '/shared/locale.js'
import { portraitFor } from '/shared/portraits.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { defaults, hqReaction, idleCue, junqiCue } from './performance.js'
import { names } from './board.js'

const $ = (id) => document.getElementById(id)
const preference = 'junqi.cast'
const skins = { ...defaults }
const positions = { A: [1, 1], B: [-1, 0], C: [-1, -1], D: [1, 0] }
const hqLabels = english
  ? { near: 'Raid', gate: 'Danger', miss: 'Decoy', flag: 'Lost' }
  : { near: '遇袭', gate: '告急', miss: '扑空', flag: '失守' }
const deploymentLabels = english
  ? { ready: 'Ready', failed: 'Failed', retry: 'Retry', busy: 'Setup', paused: 'Paused', waiting: 'Waiting' }
  : { ready: '已就绪', failed: '待重试', retry: '重试中', busy: '布阵中', paused: '已暂停', waiting: '待布阵' }
const characters = Object.keys(BRAND_META).filter((id) => portraitFor(id) === id)
export const actorName = (id) => (id === 'openai' ? 'GPT' : BRAND_META[id].label)
try {
  const saved = JSON.parse(localStorage.getItem(preference))
  for (const seat of Object.keys(skins)) if (characters.includes(saved?.[seat])) skins[seat] = saved[seat]
} catch {}

export function identity(seat, model, label = '') {
  if (!model) return skins[seat]
  if (model === 'local') return defaults[seat]
  const route = model.split('|').at(-1)
  const brand = portraitFor(model, route.split(':').at(-1)) || (label && portraitFor(label))
  if (brand) return brand
  const text = route + ' ' + label
  if (/深度求索/.test(text)) return 'deepseek'
  if (/月之暗面/.test(text)) return 'kimi'
  if (/阶跃/.test(text)) return 'stepfun'
  if (/千问/.test(text)) return 'qwen'
  return characters.find((id) => /^[一-鿿]/.test(actorName(id)) && text.includes(actorName(id))) || ''
}

// Every canvas copies the same aspect ratio as the Tetris actor viewport.
export const portraitCanvas = (id, width = 320) =>
  id
    ? `<canvas width="${width}" height="${Math.round((width * 732) / 540)}" aria-hidden="true" data-actor="${id}"></canvas>`
    : '<span class="unknown" aria-hidden="true">AI</span>'

function seatPortrait(id, avatar) {
  if (/^custom-[0-9a-f]{32}$/.test(avatar))
    return `<span class="profile-photo" aria-hidden="true" style="${avatarStyle(avatar)}"></span>`
  return portraitCanvas(id)
}

function spotlight(st, people, setup) {
  const winners = st.winner?.split(',') || []
  const last = st.log[0]?.seat
  const seat = winners.includes(last)
    ? last
    : winners[0] || st.active || last || people.find((p) => p.corner === 'A')?.s || 'A'
  const { id, label, human: real, avatar } = people.find((p) => p.s === seat)
  const art = $('lead-art')
  $('spotlight').dataset.side = seat
  const identityKey = avatar || id
  if (art.dataset.id !== identityKey || $('lead-name').title !== label) {
    art.dataset.id = identityKey
    art.innerHTML = seatPortrait(id, avatar)
    $('lead-name').title = label
    $('lead-name').translate = !real
    $('lead-name').innerHTML =
      (real ? '' : brandSvg(id, 'brand', 'currentColor')) + '<strong>' + esc(label) + '</strong>'
  }
  art.dataset.seat = seat
  art.dataset.pose = st.winner ? 'win' : setup || st.result ? 'idle' : 'think'
  return seat
}

export function createCast(root, onPick) {
  const animate = createAnimatedSeats(document.body)
  const panel = $('cast-dialog')
  const gallery = $('cast-list')
  let picking, stamp, match, turn, updateBoard
  let voices = new Map()

  // The shared renderer has one WebGL surface. Switch it to the foreground
  // picker while a modal covers the board and restore the seats on close.
  function preview(parent) {
    const seats = [...parent.querySelectorAll('canvas[data-actor]')].map((canvas, i) => ({
      panel: canvas,
      name: canvas.dataset.actor,
      seat: parent.id + i,
      id: parent.id,
      side: 0,
      thinking: false,
    }))
    animate(seats, parent.id, idleCue)
  }

  function open(s) {
    picking = s
    $('cast-title').textContent = '更换' + names[s] + '军形象'
    gallery.innerHTML = characters
      .map(
        (id) =>
          `<button data-choose="${id}" aria-pressed="${skins[s] === id}">${portraitCanvas(id, 160)}${esc(actorName(id))}</button>`,
      )
      .join('')
    panel.showModal()
    preview(gallery)
  }
  gallery.onclick = (e) => {
    const id = e.target.closest('[data-choose]')?.dataset.choose
    if (!id) return
    skins[picking] = id
    try {
      localStorage.setItem(preference, JSON.stringify(skins))
    } catch {}
    panel.close()
    onPick()
  }
  $('cast-close').onclick = () => panel.close()
  panel.onclick = (e) => {
    if (e.target === panel) panel.close()
  }
  panel.onclose = () => updateBoard?.()

  function indicate(seat, mine = false, thinking = false) {
    $('spotlight').classList.toggle('my-turn', mine)
    for (const el of root.children) {
      if (el.dataset.side !== seat) {
        el.removeAttribute('aria-current')
        continue
      }
      el.setAttribute('aria-current', 'true')
      const label = el.querySelector('.turn-mark')
      const text = t(mine ? '你的回合' : thinking ? '思考中' : '行动中')
      if (label.textContent !== text) label.textContent = text
    }
  }

  let clock
  function tick() {
    const timers = root.querySelectorAll('time[data-start]')
    for (const timer of timers) {
      const seconds = Math.max(0, Math.floor(Date.now() / 1000 - Number(timer.dataset.start)))
      timer.textContent = seconds + 's'
    }
    if (timers.length) clock = setTimeout(tick, 500)
  }

  function render(st, people, setup, human, perspective, gameId, deployment, speak, messages) {
    const lead = human && spotlight(st, people, setup)
    const next = JSON.stringify([people, setup, human])
    if (next !== stamp) {
      stamp = next
      const focus = root.contains(document.activeElement)
        ? document.activeElement.closest('[data-side]')?.dataset.side
        : null

      root.innerHTML = people
        .map(({ s, id, label, role, local, corner, editable, human: real, detail, avatar }) => {
          const canChange = corner ? editable : setup
          const tag = canChange || !human ? 'button' : 'div'
          const hint =
            names[s] +
            '军 · ' +
            label +
            (role ? ' · ' + role : '') +
            (detail ? ' · ' + detail : local && human ? ' · 本地电脑' : '')
          return `<div class="player" data-side="${s}" data-corner="${corner || s}" title="${esc(hint)}">
          <${tag} class="portrait">${seatPortrait(id, avatar)}${canChange ? '<span class="change" aria-hidden="true">⇄</span>' : ''}<span class="turn-mark"></span>
            <i class="hq-emote" aria-hidden="true"></i>
          </${tag}>
          <div class="nameplate${label.length > 21 ? ' long' : ''}">${real ? '' : brandSvg(id, 'brand', 'currentColor')}<strong${real ? ' translate="no"' : ''}>${esc(label)}</strong></div>
          <div class="tally"><em>${names[s]}军</em>${role ? `<b>${role}</b>` : ''}<span></span><span></span>
            <div class="deploy-state" hidden><i aria-hidden="true"></i><strong role="status"></strong><time></time></div>
          </div>
          <small hidden></small><span class="quip" role="status" hidden></span></div>`
        })
        .join('')
      if (focus) root.querySelector(`[data-side="${focus}"] button`)?.focus({ preventScroll: true })
    }
    const facing = Object.fromEntries(people.map(({ s, corner }) => [s, positions[corner || s]]))
    // In human games a single response can contain three consecutive bot moves.
    const recent = !setup && st.log.slice(0, human ? 4 : 2).find(
      (e) => e.hq || e.report?.quip || e.replies?.some((r) => r.quip) || e.enemy,
    )
    const speech = new Map()
    if (recent) {
      const r = recent.report
      const parent = r?.reply_to && st.log.find((e) => e.turn === r.reply_to)
      if (parent) {
        const question = parent.seat === r.to ? parent.report : parent.replies?.find((q) => q.seat === r.to)
        if (question?.quip) speech.set(r.to, question.quip)
      }
      if (r?.quip) speech.set(recent.seat, r.quip)
      for (const answer of recent.replies || []) {
        if (answer.quip) speech.set(answer.seat, answer.quip)
      }
    }
    const live = new Map()
    for (const row of messages || []) {
      if (row.turn !== st.turn) continue
      if (row.id) live.set(row.seat, row)
      else live.delete(row.seat)
      if (row.quip) speech.set(row.seat, row.quip)
      else speech.delete(row.seat)
    }
    const event = st.log[0]
    const incoming = new Map()
    const reacting = new Set()
    const seats = people.map(({ s, id, editable, human: real, corner }, i) => {
      const el = root.children[i],
        p = st.players[s]
      const ready = deployment?.ready.includes(s)
      const failed = deployment?.failed.includes(s)
      const stream = deployment?.streams?.[s]
      const start = deployment?.started?.[s] ?? stream?.started
      const indicator = el.querySelector('.deploy-state')
      indicator.hidden = !deployment || (real && corner !== 'A')
      let active = !setup && st.active === s && !st.result
      if (deployment) {
        let phase = start || real || !human ? 'busy' : 'waiting'
        if (ready) phase = 'ready'
        else if (failed) phase = 'failed'
        else if (deployment.paused) phase = 'paused'
        else if (deployment.retrying?.includes(s)) phase = 'retry'
        active = !indicator.hidden && (phase === 'busy' || phase === 'retry')
        indicator.dataset.phase = phase
        const label = indicator.querySelector('strong')
        if (label.textContent !== deploymentLabels[phase]) label.textContent = deploymentLabels[phase]
        const seconds = deployment.seconds?.[s] ?? stream?.seconds
        const timer = indicator.querySelector('time')
        if (active && start) timer.dataset.start = start
        else {
          delete timer.dataset.start
          timer.textContent = seconds == null ? '' : Math.round(seconds) + 's'
        }
      } else delete indicator.querySelector('time').dataset.start
      el.classList.toggle('active', active)
      el.classList.toggle('out', !p.alive)
      const button = el.querySelector('button')
      if (button) {
        const chosen = !human && perspective === s
        button.title = editable
          ? '选择' + names[s] + '军模型'
          : setup
            ? '更换' + names[s] + '军形象'
            : chosen
              ? '恢复全局明棋'
              : '切换' + names[s] + '军视角'
        button.setAttribute('aria-label', button.title)
        button.setAttribute('aria-pressed', chosen)
      }
      const counters = el.querySelectorAll('.tally span')
      counters[0].textContent = st.phase === 'lobby' || deployment ? '' : '余子 ' + (p.count ?? '未知')
      counters[1].textContent = st.phase === 'lobby' || deployment ? '' : '战果 ' + p.score
      const badge = el.querySelector('small')
      const alarm = !setup && hqReaction(st, s)
      const signal = alarm && (alarm.kind === 'miss' ? !alarm.defending : alarm.defending) ? alarm.kind : ''
      badge.dataset.hq = signal
      el.querySelector('.hq-emote').dataset.kind = signal
      badge.textContent = hqLabels[signal] || (!p.alive ? '出局' : p.revealed ? '亮旗' : p.flags ? '夺旗 ×' + p.flags : '')
      badge.hidden = !badge.textContent
      const bubble = el.querySelector('.quip')
      const line = speech.get(s) || ''
      if (bubble.textContent !== line) bubble.textContent = line
      bubble.hidden = !line
      // Room dialogue can arrive after the move. Refresh just the speakers,
      // without replaying the hit or the human's already submitted line.
      const part = live.get(s) || (event?.seat === s ? event.report : event?.replies?.find(r => r.seat === s))
      const cueKey = JSON.stringify([gameId, st.turn, part?.id, part?.quip, part?.expression])
      incoming.set(s, cueKey)
      if (human && match === gameId && turn === st.turn && voices.get(s) !== cueKey && part) reacting.add(s)
      return {
        seat: s,
        cueKey,
        name: id,
        id: gameId,
        side: Number(facing[s][0] > 0),
        thinking: active && !setup,
        panel: el.querySelector('canvas'),
        closeup: human
          ? lead === s
            ? $('lead-art').querySelector('canvas')
            : null
          : $('rail-list').children[i].querySelector('canvas'),
      }
    })
    clearTimeout(clock)
    if (deployment) tick()
    const landed = match === gameId && (st.turn === turn + 1 || (human && st.turn > turn))
    match = gameId
    turn = st.turn
    voices = incoming
    updateBoard = () => {
      const key = gameId + ':' + st.turn
      const cast = animate(seats, key, (s, now) => {
        const cue = junqiCue(st, s, landed || reacting.has(s) ? now : null, facing)
        if (reacting.has(s)) Object.assign(cue, { effect: '', impact: 0, celebrate: false, reaction: '' })
        const msg = live.get(s)
        if (msg) {
          if (reacting.has(s) || landed) cue.start = now
          cue.line = dialogue(msg.quip, 2.6, msg)
          cue.expression = msg.expression ? { name: msg.expression, strength: msg.intensity } : null
        }
        return cue
      })
      if (landed && (human || speak)) voice.play(key, cast)
      else if (reacting.size) voice.play(key + ':reply', cast.filter(a => reacting.has(a.seat)))
    }
    if (!panel.open && $('new-modal').hidden) updateBoard()
  }
  return { open, render, preview, indicate, resume: () => updateBoard?.() }
}
