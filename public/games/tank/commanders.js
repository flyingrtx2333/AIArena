import { voice } from '../../shared/voice.js'
import { english, t } from '/shared/locale.js'
import { thinkingBadge, thinkingLabel } from '/shared/thinking.js'
import { portraitDialogue, portraitModels, roster } from '/shared/model-names.js'
import { BRAND_COLORS, brandSvg, matchModelBrand } from '/logos.js'
import { escHtml, shortModelName } from '/shared/providers-modal.js'
import { portraitFor } from '/shared/portraits.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { tankCue } from '/shared/seat-cues.js'

export function programReceipt(row) {
  if (!row?.response) return null
  try {
    const info = JSON.parse(row.response)
    return typeof info?.program === 'boolean' ? info : null
  } catch {
    return null
  }
}

export function programEffort(policy) {
  if (!policy?.requested) return null
  const levels = policy.supported || []
  const label = key => t(thinkingLabel('', null, key) || key)
  const request = `${t('请求档位')} · ${label(policy.requested)}`
  const mismatch = levels.length && !levels.includes(policy.requested) && !['on','off'].includes(policy.requested)
  const warning = levels.length === 1 ? t('仅支持') + ' ' + label(levels[0]) : t('平台不支持此档位')
  const support = levels.length ? `${t('平台支持')} · ${levels.map(label).join(' / ')}` : t('平台未声明档位')
  return { request, support, warning: mismatch ? warning : '' }
}

function programBadge(seat, match, status, last, tokens) {
  const receipt = programReceipt(last)
  const current = status?.program_policy
  const policy = receipt?.requested ? receipt : current?.match === match.id ? current.seats?.[seat] : null
  const used = Number.isFinite(tokens) ? `${tokens} tok` : ''
  const effort = programEffort(policy)
  if (!effort) {
    return { cls: 'off', text: used || t('档位未记录'), title: t('档位未记录') }
  }
  const {request, support, warning} = effort
  const budget = policy.limit === 0 ? t('不设上限') : policy.limit >= 1024 ? policy.limit/1024+'K' : policy.limit
  return {
    cls: warning ? 'mismatch' : 'on',
    text: [request, warning || used].filter(Boolean).join(' · '),
    title: [request, support, `${t('输出上限')} · ${budget}`, used].filter(Boolean).join('\n'),
  }
}

export function seatThinkingMeta(seat, match, status, last, stream) {
  const key = match?.config?.models?.[seat] || 'local'
  if (key === 'local') {
    return { cls: 'off', text: '本地引擎', title: '本地启发式引擎' }
  }
  const tokens = stream?.reasoning_tokens ?? last?.reasoning_tokens
  if (match?.config?.decision_mode === 'program') return programBadge(seat, match, status, last, tokens)
  return thinkingBadge(key, status?.profiles, tokens)
}

export function cleanThought(raw, fallbackPlan = '') {
  const s = String(raw || '').trim()
  if (!s) return fallbackPlan
  const stripped = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  if (/^[01]\s*\|/.test(stripped)) {
    const parts = stripped.split('|').map((p) => p.trim())
    const plan = parts[3] && parts[3] !== '-' ? parts[3] : ''
    return plan || fallbackPlan || '生成指令中…'
  }
  if (stripped.startsWith('{')) {
    try {
      const obj = JSON.parse(stripped)
      if (obj && typeof obj.plan === 'string' && obj.plan.trim()) return obj.plan.trim()
      return fallbackPlan || ''
    } catch {
      const m = stripped.match(/"plan"\s*:\s*"((?:\\.|[^"\\])*)"/)
      if (m) {
        try {
          return JSON.parse(`"${m[1]}"`)
        } catch {
          return m[1]
        }
      }
      return fallbackPlan || '生成指令中…'
    }
  }
  return s
}

export function formatActionSummary(responseRaw) {
  const s = String(responseRaw || '').trim()
  if (!s) return ''
  const stripped = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  if (/^[01]\s*\|/.test(stripped)) {
    const parts = stripped.split('|').map((p) => p.trim())
    const fire = parts[0] === '1'
    const aim = parts[1] && parts[1] !== '-' ? parts[1] : null
    const move = parts[2] && parts[2] !== '-' ? parts[2] : null
    const out = []
    if (fire && aim != null) out.push(`开火 ${aim}°`)
    else if (!fire) out.push('停火')
    out.push(move != null ? `移动 ${move}°` : '原地不动')
    return out.join(' · ')
  }
  try {
    const obj = JSON.parse(stripped)
    if (!obj || typeof obj !== 'object') return ''
    if (obj.rejected) {
      const warning = obj.action_warning ?? obj.self_hit_warning
      return typeof warning === 'string' ? warning : ''
    }
    const parts = []
    const fire = obj.fire !== false
    if (fire && obj.aim != null) parts.push(`开火 ${obj.aim}°`)
    else if (!fire) parts.push(obj.aim == null ? '停火' : `停火，炮口 ${obj.aim}°`)
    // A strategy-generation receipt contains no movement order.
    if (!Object.hasOwn(obj, 'move')) return parts.join(' · ')
    if (obj.move == null || obj.move === -1 || obj.move === 'stay' || obj.move === 'hold') {
      parts.push('原地不动')
    } else {
      parts.push(`移动 ${obj.move}°`)
    }
    return parts.join(' · ')
  } catch {
    return ''
  }
}

// A shared strategy is generated once, but each seat issues its own orders.
// Eliminated tanks keep their last plan in later frames.
export function programOrder(state, seat) {
  const tank = state?.tanks[seat]
  if (!tank || !state.turn || (!tank.alive && !state.motion?.[0]?.[1]?.[seat])) return ''
  return tank.plan || ''
}

const phases = { preparing: '准备中', writing: '正在编写策略', repairing: '正在修复策略', ready: '策略就绪', failed: '指令失败' }
let nextClockTick = 0

export function tickProgramClocks(now) {
  if (now < nextClockTick) return
  nextClockTick = now + 100
  for (const clock of document.querySelectorAll('[data-writing-since]')) {
    clock.textContent = Math.max(0, (now - Number(clock.dataset.writingSince)) / 1000).toFixed(1) + 's'
  }
}

function showProgress(el, progress) {
  const { phase, seconds } = progress
  if (el.dataset.phase !== phase) {
    el.dataset.phase = phase
    el.dataset.seat = el.closest('.pilot').dataset.seat
    el.className = 'pilot-stream program-clock'
    el.innerHTML = `<span>${escHtml(t(phases[phase]))}</span><time></time>`
    el._bodySig = ''
  }
  const clock = el.querySelector('time')
  if (phase === 'writing' || phase === 'repairing') {
    // Anchor to the reported elapsed time, independent of client clock skew.
    if (!clock.textContent) clock.textContent = seconds.toFixed(1) + 's'
    clock.dataset.writingSince = Math.min(Number(clock.dataset.writingSince ?? Infinity), performance.now() - seconds * 1000)
    return
  }
  clock.textContent = seconds == null ? '' : seconds.toFixed(phase === 'ready' ? 2 : 1) + 's'
}

function updateThinkAndStream(card, seat, st, match, status, last, stream, live, moving) {
  const thinkEl = card.querySelector('.pilot-think')
  if (thinkEl) {
    const meta = seatThinkingMeta(seat, match, status, last, stream)
    const sig = `${meta.cls}|${meta.text}|${meta.title}`
    if (thinkEl._sig !== sig) {
      thinkEl._sig = sig
      thinkEl.innerHTML = `<span class="pilot-pill ${meta.cls}" title="${escHtml(meta.title)}">${escHtml(meta.text)}</span>`
    }
  }

  const streamEl = card.querySelector('.pilot-stream')
  if (!streamEl) return
  if (live && match?.config?.decision_mode === 'program') {
    const progress = status.program_progress?.[seat]
    if (progress) return showProgress(streamEl, progress)
    if (!st.turn && status.running) return showProgress(streamEl, { phase: 'preparing' })
  }
  if (streamEl.dataset.phase) {
    delete streamEl.dataset.phase
    streamEl.replaceChildren()
  }
  const isLiveStream = Boolean(live && stream && !stream.done)
  const isDoneStream = Boolean(live && stream && stream.done)
  let cls = 'pilot-stream'
  let headHtml = ''
  let bodyText = ''
  const coding = match?.config?.decision_mode === 'program'
  if (coding && !stream?.failed && !last?.failed) {
    const label = st.turn ? '策略指令' : isDoneStream ? '策略就绪' : '策略运行中'
    // The last writer can finish between polls. Keep its final time visible
    // alongside the first order even after the server has cleared the streams.
    const completed = live && st.turn === 1 && last?.turn === 1 && Number.isFinite(last.seconds)
    if (completed) cls += ' done'
    else if (isLiveStream) cls += ' live'
    if (st.turn || stream) {
      const title = completed ? `✓ ${t('策略就绪')} · ${last.seconds.toFixed(2)}s` : t(label)
      headHtml = `<span class="pilot-stream-head">${title}</span>`
      bodyText = programOrder(st, seat)
    }
  } else if (isLiveStream) {
    cls += ' live'
    const elapsed = stream.started ? Math.max(0, Math.round((Date.now() / 1000 - stream.started) * 10) / 10).toFixed(1) : ''
    headHtml = `<span class="pilot-stream-head"><i class="live-dot"></i>实时思考中${elapsed ? ` · ${elapsed}s` : ''}</span>`
    bodyText = cleanThought(stream.thought, '等待模型响应…') || '等待模型响应…'
  } else if (isDoneStream) {
    if (stream.failed) {
      cls += ' err'
      headHtml = `<span class="pilot-stream-head">! 指令失败${stream.seconds != null ? ` · ${stream.seconds}s` : ''}</span>`
      bodyText = stream.failed
    } else {
      cls += ' done'
      headHtml = `<span class="pilot-stream-head">✓ 已决策${stream.seconds != null ? ` · ${stream.seconds}s` : ''}</span>`
      bodyText = cleanThought(stream.thought, st.tanks?.[seat]?.plan || '')
    }
  } else if (last?.failed) {
    cls += ' err'
    headHtml = `<span class="pilot-stream-head">! 指令失败 · ${last.seconds}s</span>`
    bodyText = last.failed
  } else if (last?.turn > st.turn) {
    headHtml = '<span class="pilot-stream-head">✓ 已提交，等待结算</span>'
    bodyText = cleanThought(last.thought, formatActionSummary(last.response))
  } else if (!moving && st.result && st.tanks[seat].plan && (st.tanks[seat].alive || st.motion?.[0]?.[1]?.[seat])) {
    const elapsed = last?.turn === st.turn && Number.isFinite(last.seconds) ? ` · ${last.seconds}s` : ''
    headHtml = `<span class="pilot-stream-head">${english ? 'Final move' : '终局动作'}${elapsed}</span>`
    bodyText = st.tanks[seat].plan
  } else if (last?.thought) {
    headHtml = `<span class="pilot-stream-head">上回合思考 · ${last.seconds}s</span>`
    bodyText = cleanThought(last.thought, st.tanks?.[seat]?.plan || formatActionSummary(last.response))
  }

  if (!cls.includes(' err') && bodyText) bodyText = portraitDialogue(match)(bodyText)
  if (!headHtml && !bodyText) {
    streamEl.className = 'pilot-stream'
    if (streamEl.innerHTML) streamEl.innerHTML = ''
    streamEl._bodySig = ''
    return
  }

  streamEl.className = cls
  let headNode = streamEl.querySelector('.pilot-stream-head')
  let bodyNode = streamEl.querySelector('.pilot-stream-body')
  if (!headNode || !bodyNode) {
    streamEl.innerHTML = `${headHtml}<div class="pilot-stream-body"></div>`
    bodyNode = streamEl.querySelector('.pilot-stream-body')
    streamEl._bodySig = ''
  } else {
    headNode.outerHTML = headHtml
  }
  const bodySig = `${isLiveStream}|${bodyText}`
  if (streamEl._bodySig !== bodySig) {
    streamEl._bodySig = bodySig
    bodyNode.textContent = bodyText
  }
  if (isLiveStream) {
    bodyNode.scrollTop = bodyNode.scrollHeight
  }
}

const animate = createAnimatedSeats(document.getElementById('rail-list'))

// Keep DOM indices tied to seats for close-ups and controls. The four spawn
// corners in ricochet.create read A C / D B across the two rows.
function pilotSlot(st, i) {
  if (st.teams) return (i % 4) * 2 + Math.floor(i / 4)
  return st.seats.length === 4 ? [0, 3, 1, 2][i] : i
}

export function animateCommanders(list, st, match, status, live, motion, speak = !!motion) {
  const models = match?.config.models || {}
  const closeup = document.querySelector('#cutin-overlay:not([hidden]) canvas')
  const seats = st.seats.map((seat, i) => ({
    seat,
    id: match?.id,
    name: portraitFor(models[seat], status.models[models[seat]], i),
    side: pilotSlot(st, i) % 2,
    thinking: Boolean(live && st.tanks[seat].alive && status.streams?.[seat] && !status.streams[seat].done),
    panel: list.children[i].querySelector('canvas'),
    closeup: closeup?.dataset.seat === seat ? closeup : null,
  }))
  const names = roster(portraitModels(st.seats, models))
  const cast = animate(seats, match?.id + ':' + st.turn,
    (seat, now) => tankCue(st, seat, speak ? now : null, motion, names))
  if (speak) voice.play(match?.id + ':' + st.turn, cast)
}

export function portraitInfoFor(seat, match, status) {
  const models = match?.config?.models || {}
  const key = models[seat] || 'local'
  const label = key === 'local' ? '本地引擎' : shortModelName(status?.models?.[key] || key)
  const brand = matchModelBrand(key) || matchModelBrand(label)
  const title = portraitDialogue(match)(seat)
  const name = portraitFor(key, status?.models?.[key], Object.keys(models).indexOf(seat))
  const color = BRAND_COLORS?.[brand] || BRAND_COLORS?.[name] || '#38bdf8'
  return { seat, key, label, brand, title, color }
}

// Keep each portrait in place across status polls and update just the changed seats.
export function renderCommanders(list, st, match, status, labelFor, latestCall, live, motion) {
  const models = match?.config.models || {}
  const speak = portraitDialogue(match)
  const moving = !!motion
  list.classList.toggle('eight', st.seats.length === 8)
  list.classList.toggle('squad', st.seats.length > 2)
  while (list.childElementCount > st.seats.length) list.lastElementChild.remove()
  st.seats.forEach((seat, i) => {
    const t = st.tanks[seat]
    const label = shortModelName(labelFor(seat))
    const brand = matchModelBrand(models[seat]) || matchModelBrand(label)
    const title = st.seats.length === 8 ? seat + ' · ' + speak(seat) : speak(seat)
    const stream = live && status.streams?.[seat]
    const isThinking = Boolean(stream && !stream.done && match.config.decision_mode !== 'program')
    const last = latestCall(seat)
    const actor = portraitFor(models[seat], status.models[models[seat]], i)
    const alive = t.alive || Boolean(moving && st.motion?.[0]?.[1]?.[seat])
    const radio = alive && (moving || !st.result) ? t.radio : ''
    const flag = !moving && st.winner?.split(',').includes(seat)
      ? '胜出'
      : !alive
        ? '已淘汰'
        : (stream?.done ? stream.failed : last?.failed)
          ? '指令失败'
          : isThinking
            ? '思考中'
            : ''
    const action = match.config.decision_mode === 'program' ? programOrder(st, seat) : t.plan || t.last_action
    const info = [label, speak(action), last && last.seconds + 's'].filter(Boolean).join(' · ')
    const slot = pilotSlot(st, i)
    const key = JSON.stringify([seat, slot, t.color, st.seats.length, label, title, radio, flag, actor, t.kills, status.spectator])
    let card = list.children[i]
    if (card?._signature === key) {
      for (const el of card.querySelectorAll('.pilot-title > [title]')) {
        if (el.title !== info) el.title = info
      }
      updateThinkAndStream(card, seat, st, match, status, last, stream, live, moving)
      return
    }
    if (!card || !card.classList.contains('pilot')) {
      const item = document.createElement('section')
      if (card) card.replaceWith(item)
      else list.append(item)
      card = item
    }
    const portrait = card.querySelector('canvas')
    card._signature = key
    card.className = 'seat-card pilot' + (alive ? '' : ' out')
    card.style.setProperty('--slot', slot)
    card.classList.toggle('pilot-right', slot % 2 === 1)
    card.dataset.seat = seat
    card.style.setProperty('--pilot', t.color)
    const badge = brand ? brandSvg(brand, 'pilot-mark') : ''
    card.innerHTML = `
      <div class="pilot-title">
        <button title="${escHtml(info)}" data-act="history" data-seat="${seat}">
          ${badge}<b>${escHtml(title)}</b>
        </button>
        <small title="${escHtml(info)}">${flag || escHtml(label)}${st.seats.length > 2 ? ' · 击杀 ' + t.kills : ''}</small>
      </div>
      <div class="pilot-think"></div>
      <div class="pilot-line">${radio ? `<span class="${radio.length > 20 ? 'long' : ''}" title="${escHtml(radio)}"><em>${escHtml(radio)}</em></span>` : ''}</div>
      <div class="pilot-art">${actor ? '<canvas width="432" height="586" aria-hidden="true"></canvas>' : badge || seat}</div>
      <div class="pilot-stream" data-act="history" data-seat="${seat}" title="点击查看完整思考记录"></div>
      <div class="pilot-actions">
        <button data-act="cutin" data-seat="${seat}" title="触发角色特写（快捷键 1-8）">特写</button>
        ${status.spectator ? '' : `<button data-act="switch" data-seat="${seat}">换模型</button>`}
        <button data-act="history" data-seat="${seat}">思考记录</button>
      </div>`
    updateThinkAndStream(card, seat, st, match, status, last, stream, live, moving)
    if (actor && portrait) card.querySelector('canvas').replaceWith(portrait)
  })
  animateCommanders(list, st, match, status, live, motion)
}
