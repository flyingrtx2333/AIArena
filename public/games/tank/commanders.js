import { brandSvg, matchModelBrand } from '/logos.js'
import { escHtml, shortModelName } from '/shared/providers-modal.js'
import { duelCast, drawDuelist } from '../tetris/duel.js'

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

function poseFor(st, seat, stream, moving) {
  const t = st.tanks[seat]
  if (!t.alive) return moving && st.motion[0][1][seat] ? 4 : 5
  if (st.winner === seat && !moving) return 2
  if (st.shells.some((b) => (b.owner !== seat || b.bounces) && Math.hypot(b.x - t.x, b.y - t.y) < 1.4)) return 4
  if (stream) return 1
  if (!moving && st.events.some((e) => e.owner === seat)) return 2
  return t.radio ? 3 : 0
}

function paintPortrait(panel, actor, pose) {
  if (!panel.isConnected) return
  const c = panel.getContext('2d')
  c.setTransform(1.25, 0, 0, 1.25, 0, 5)
  drawDuelist(c, actor, pose, '', 172, 256, 348, 800, 0, 1)
}

// Keep each portrait in place across status polls and update just the changed seats.
export function renderCommanders(list, st, match, status, labelFor, latestCall, live, moving) {
  const models = match?.config.models || {}
  const actors = st.seats.flatMap((s, i) =>
    i % 2 ? [] : duelCast(st.seats.slice(i, i + 2), models, status.models),
  )
  list.classList.toggle('squad', st.seats.length > 2)
  while (list.childElementCount > st.seats.length) list.lastElementChild.remove()
  st.seats.forEach((seat, i) => {
    const t = st.tanks[seat]
    const label = shortModelName(labelFor(seat))
    const brand = matchModelBrand(models[seat]) || matchModelBrand(label)
    const title = models[seat] === 'local' ? '本地引擎' : names[brand] || label
    const stream = live && status.streams?.[seat]
    const last = latestCall(seat)
    const actor = actors[i]
    const alive = t.alive || Boolean(moving && st.motion[0][1][seat])
    const pose = poseFor(st, seat, stream, moving)
    const flag = !alive
      ? '已淘汰'
      : !moving && st.winner === seat
        ? '胜出'
        : last?.failed
          ? '降级'
          : stream
            ? '思考中'
            : ''
    const info = [label, t.last_action, t.plan, last && last.seconds + 's'].filter(Boolean).join(' · ')
    const key = JSON.stringify([seat, info, t.radio, flag, pose, actor?.image.src, t.kills, status.spectator])
    let card = list.children[i]
    if (card?._signature === key) return
    if (!card || !card.classList.contains('pilot')) {
      const item = document.createElement('section')
      if (card) card.replaceWith(item)
      else list.append(item)
      card = item
    }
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
      <div class="pilot-line">${t.radio ? `<span class="${t.radio.length > 20 ? 'long' : ''}" title="${escHtml(t.radio)}"><em>${escHtml(t.radio)}</em></span>` : ''}</div>
      <div class="pilot-art">${actor ? '<canvas width="430" height="625"></canvas>' : badge || seat}</div>
      <div class="pilot-actions">
        ${status.spectator ? '' : `<button data-act="switch" data-seat="${seat}">换模型</button>`}
        <button data-act="history" data-seat="${seat}">思考记录</button>
      </div>`
    if (actor) {
      const panel = card.querySelector('canvas')
      if (actor.image.complete) paintPortrait(panel, actor, pose)
      else actor.image.addEventListener('load', () => paintPortrait(panel, actor, pose), { once: true })
    }
  })
}
