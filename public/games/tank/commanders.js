import { BRAND_COLORS, brandSvg, matchModelBrand } from '/logos.js'
import { escHtml, shortModelName } from '/shared/providers-modal.js'
import { portraitFor } from '/shared/portraits.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { tankCue } from '/shared/seat-cues.js'

const names = {
  qwen: 'Qwen',
  deepseek: 'DeepSeek',
  openai: 'GPT',
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  doubao: '豆包',
  kimi: 'Kimi',
  zhipu: 'GLM',
  hunyuan: '混元',
  nvidia: 'NVIDIA',
  minimax: 'MiniMax',
  meta: 'Llama',
  mistral: 'Mistral',
  stepfun: '阶跃',
  baichuan: '百川',
  yi: 'Yi',
  cohere: 'Cohere',
}

export function seatThinkingMeta(seat, match, status, last, stream) {
  const key = match?.config?.models?.[seat] || 'local'
  if (key === 'local') {
    return { cls: 'off', text: '本地引擎', title: '本地启发式引擎，不调用大模型' }
  }
  const bar = key.indexOf('|')
  const provider = bar > 0 ? key.slice(0, bar) : ''
  const modelId = bar > 0 ? key.slice(bar + 1) : key
  const cfg = status?.profiles?.[provider]?.options?.[modelId] || { mode: 'auto', effort: 'low' }
  const mode = cfg.mode || 'auto'
  const effort = cfg.effort || 'low'
  const effortZh = { low: '低', medium: '中', high: '高', max: '极高' }[effort] || effort
  const modeZh = { auto: '自动', on: '开启', off: '关闭' }[mode] || mode
  const effMode = mode === 'auto' ? 'off' : mode
  const shortLower = modelId.toLowerCase().split(':').pop().split('/').pop()
  const isGemini = provider === 'gemini' || shortLower.startsWith('gemini-')
  const alwaysThinkLow =
    (isGemini && /^(gemini-4|gemini-2\.5-pro|gemini-3-pro)/.test(shortLower)) ||
    (provider === 'flyingrtx' && /^(glm-5|glm-4\.7)/.test(shortLower))

  let active = false
  let base = '思考 · 关'
  let policyTip = '关（坦克对决自动提速，发 reasoning_effort=none）'
  if (effMode === 'on') {
    active = true
    base = `思考 · ${effortZh}`
    policyTip = `开启（强度：${effortZh}）`
  } else if (alwaysThinkLow) {
    active = true
    base = '思考 · 低 (强制)'
    policyTip = '模型不支持关闭思考，已强制降为最低档 low 并提额保护'
  } else if (mode === 'off') {
    policyTip = '关闭'
  }

  const rt =
    typeof stream?.reasoning_tokens === 'number'
      ? stream.reasoning_tokens
      : last?.reasoning_tokens
  let cls = active ? 'on' : 'off'
  let text = base
  let measuredTip = '尚未返回思考 token 明细'
  if (typeof rt === 'number' && rt > 0) {
    cls = 'on'
    text = `${active ? base : '隐式思考'} · ${rt} tok`
    measuredTip = `最近回合实测思考 ${rt} tokens`
  } else if (typeof rt === 'number' && rt === 0) {
    cls = active ? 'on' : 'off'
    text = active ? `${base} · 0 tok` : '思考 · 关 · 0 tok'
    measuredTip = '最近回合实测思考 0 tokens'
  }

  const title = `模型中心配置：${modeZh}${mode === 'on' ? `（${effortZh}）` : ''}\n实际下发策略：${policyTip}\n${measuredTip}`
  return { cls, text, title }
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
    const parts = []
    const fire = obj.fire !== false
    if (fire && obj.aim != null) parts.push(`开火 ${obj.aim}°`)
    else if (!fire) parts.push('停火')
    if (obj.move === null || obj.move === undefined || obj.move === 'stay' || obj.move === 'hold') {
      parts.push('原地不动')
    } else {
      parts.push(`移动 ${obj.move}°`)
    }
    return parts.join(' · ')
  } catch {
    return ''
  }
}

function updateThinkAndStream(card, seat, st, match, status, last, stream, live) {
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
  const isLiveStream = Boolean(live && stream && !stream.done)
  const isDoneStream = Boolean(live && stream && stream.done)
  let cls = 'pilot-stream'
  let headHtml = ''
  let bodyText = ''
  if (isLiveStream) {
    cls += ' live'
    const elapsed = stream.started ? Math.max(0, Math.round((Date.now() / 1000 - stream.started) * 10) / 10).toFixed(1) : ''
    headHtml = `<span class="pilot-stream-head"><i class="live-dot"></i>实时思考中${elapsed ? ` · ${elapsed}s` : ''}</span>`
    bodyText = cleanThought(stream.thought, '等待模型响应…') || '等待模型响应…'
  } else if (isDoneStream) {
    if (stream.failed) {
      cls += ' err'
      headHtml = `<span class="pilot-stream-head">! 已降级${stream.seconds != null ? ` · ${stream.seconds}s` : ''}</span>`
      bodyText = stream.failed
    } else {
      cls += ' done'
      headHtml = `<span class="pilot-stream-head">✓ 已决策${stream.seconds != null ? ` · ${stream.seconds}s` : ''}</span>`
      bodyText = cleanThought(stream.thought, st.tanks?.[seat]?.plan || '')
    }
  } else if (last?.failed) {
    cls += ' err'
    headHtml = `<span class="pilot-stream-head">! 上回合降级 · ${last.seconds}s</span>`
    bodyText = last.failed
  } else if (last?.thought) {
    headHtml = `<span class="pilot-stream-head">上回合思考 · ${last.seconds}s</span>`
    bodyText = cleanThought(last.thought, st.tanks?.[seat]?.plan || formatActionSummary(last.response))
  }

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

export function animateCommanders(list, st, match, status, live, motion) {
  const models = match?.config.models || {}
  const seats = st.seats.map((seat, i) => ({
    seat,
    id: match?.id,
    name: portraitFor(models[seat], status.models[models[seat]], i),
    side: i % 2,
    thinking: Boolean(live && st.tanks[seat].alive && status.streams?.[seat] && !status.streams[seat].done),
    panel: list.children[i].querySelector('canvas'),
  }))
  animate(seats, match?.id + ':' + st.turn, (seat, now) => tankCue(st, seat, now, motion))
}

export function portraitInfoFor(seat, match, status) {
  const models = match?.config?.models || {}
  const key = models[seat] || 'local'
  const label = key === 'local' ? '本地引擎' : shortModelName(status?.models?.[key] || key)
  const brand = matchModelBrand(key) || matchModelBrand(label)
  const title = key === 'local' ? '本地引擎' : names[brand] || label
  const seatIdx = Math.max(0, Object.keys(models).indexOf(seat))
  const name = portraitFor(key, status?.models?.[key], seatIdx) || brand || 'deepseek'
  const src = name ? new URL('../tetris/' + name + '.webp', import.meta.url).href : ''
  const color = BRAND_COLORS?.[brand] || BRAND_COLORS?.[name] || '#38bdf8'
  return { seat, key, label, brand, title, color, src }
}

// Keep each portrait in place across status polls and update just the changed seats.
export function renderCommanders(list, st, match, status, labelFor, latestCall, live, motion) {
  const models = match?.config.models || {}
  const moving = !!motion
  list.classList.toggle('squad', st.seats.length > 2)
  while (list.childElementCount > st.seats.length) list.lastElementChild.remove()
  st.seats.forEach((seat, i) => {
    const t = st.tanks[seat]
    const label = shortModelName(labelFor(seat))
    const brand = matchModelBrand(models[seat]) || matchModelBrand(label)
    const title = models[seat] === 'local' ? '本地引擎' : names[brand] || label
    const stream = live && status.streams?.[seat]
    const isThinking = Boolean(stream && !stream.done)
    const last = latestCall(seat)
    const actor = portraitFor(models[seat], status.models[models[seat]], i)
    const alive = t.alive || Boolean(moving && st.motion?.[0]?.[1]?.[seat])
    const flag = !alive
      ? '已淘汰'
      : !moving && st.winner === seat
        ? '胜出'
        : (stream?.done ? stream.failed : last?.failed)
          ? '降级'
          : isThinking
            ? '思考中'
            : ''
    const info = [label, t.last_action, t.plan, last && last.seconds + 's'].filter(Boolean).join(' · ')
    const key = JSON.stringify([seat, label, title, t.radio, flag, actor, t.kills, status.spectator])
    let card = list.children[i]
    if (card?._signature === key) {
      updateThinkAndStream(card, seat, st, match, status, last, stream, live)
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
      <div class="pilot-line">${t.radio ? `<span class="${t.radio.length > 20 ? 'long' : ''}" title="${escHtml(t.radio)}"><em>${escHtml(t.radio)}</em></span>` : ''}</div>
      <div class="pilot-art">${actor ? '<canvas width="432" height="586" aria-hidden="true"></canvas>' : badge || seat}</div>
      <div class="pilot-stream" data-act="history" data-seat="${seat}" title="点击查看完整思考记录"></div>
      <div class="pilot-actions">
        <button data-act="cutin" data-seat="${seat}" title="触发角色特写（快捷键 1-4）">特写</button>
        ${status.spectator ? '' : `<button data-act="switch" data-seat="${seat}">换模型</button>`}
        <button data-act="history" data-seat="${seat}">思考记录</button>
      </div>`
    updateThinkAndStream(card, seat, st, match, status, last, stream, live)
    if (actor && portrait) card.querySelector('canvas').replaceWith(portrait)
  })
  animateCommanders(list, st, match, status, live, motion)
}
