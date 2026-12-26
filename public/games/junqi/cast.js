import { BRAND_META, brandSvg } from '../../logos.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { portraitFor } from '/shared/portraits.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { defaults, idleCue, junqiCue } from './performance.js'
import { names } from './board.js'

const $ = (id) => document.getElementById(id)
const preference = 'junqi.cast'
const skins = { ...defaults }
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
  const brand = portraitFor(route.split(':').at(-1), route) || (label && portraitFor(label))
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

function spotlight(st, people, setup) {
  const winners = st.winner?.split(',') || []
  const last = st.log[0]?.seat
  const seat = winners.includes(last) ? last : winners[0] || st.active || last || 'A'
  const { id, label } = people.find((p) => p.s === seat)
  const art = $('lead-art')
  $('spotlight').dataset.side = seat
  if (art.dataset.id !== id) {
    art.dataset.id = id
    art.innerHTML = portraitCanvas(id)
    $('lead-name').title = label
    $('lead-name').innerHTML = brandSvg(id, 'brand', 'currentColor') + '<strong>' + esc(label) + '</strong>'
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

  function render(st, people, setup, human, perspective, gameId, deployment) {
    const lead = human && spotlight(st, people, setup)
    const next = JSON.stringify([people, setup, human])
    if (next !== stamp) {
      stamp = next
      const focus = root.contains(document.activeElement)
        ? document.activeElement.closest('[data-side]')?.dataset.side
        : null
      const tag = setup || !human ? 'button' : 'div'
      root.innerHTML = people
        .map(({ s, id, label, role, local }) => {
          const hint = names[s] + '军 · ' + label + (role ? ' · ' + role : '') + (local && human ? ' · 本地电脑' : '')
          return `<div class="player" data-side="${s}" title="${esc(hint)}">
          <${tag} class="portrait">${portraitCanvas(id)}${setup ? '<span class="change" aria-hidden="true">⇄</span>' : ''}</${tag}>
          <div class="nameplate">${brandSvg(id, 'brand', 'currentColor')}<strong>${esc(label)}</strong></div>
          <div class="tally"><em>${names[s]}军${role ? ' · ' + role : ''}</em><span></span><span></span></div>
          <small hidden></small></div>`
        })
        .join('')
      if (focus) root.querySelector(`[data-side="${focus}"] button`)?.focus({ preventScroll: true })
    }
    const seats = people.map(({ s, id }, i) => {
      const el = root.children[i],
        p = st.players[s]
      const ready = deployment?.ready.includes(s)
      const failed = deployment?.failed.includes(s)
      const active = deployment ? !ready && !failed : st.active === s && !st.result
      el.classList.toggle('active', active)
      el.classList.toggle('out', !p.alive)
      const button = el.querySelector('button')
      if (button) {
        const chosen = !human && perspective === s
        button.title = setup ? '更换' + names[s] + '军形象' : chosen ? '恢复全局明棋' : '切换' + names[s] + '军视角'
        button.setAttribute('aria-label', button.title)
        button.setAttribute('aria-pressed', chosen)
      }
      const counters = el.querySelectorAll('.tally span')
      counters[0].textContent = deployment ? (ready ? '已就绪' : failed ? '待重试' : '布阵中') : '余子 ' + p.count
      counters[1].textContent = deployment ? '' : '战果 ' + p.score
      const badge = el.querySelector('small')
      badge.textContent = !p.alive ? '出局' : p.revealed ? '亮旗' : p.flags ? '夺旗 ×' + p.flags : ''
      badge.hidden = !badge.textContent
      return {
        seat: s,
        name: id,
        id: gameId,
        side: Number(s === 'C' || s === 'D'),
        thinking: active && !setup,
        panel: el.querySelector('canvas'),
        closeup: human
          ? lead === s
            ? $('lead-art').querySelector('canvas')
            : null
          : $('rail-list').children[i].querySelector('canvas'),
      }
    })
    const landed = match === gameId && st.turn === turn + 1
    match = gameId
    turn = st.turn
    updateBoard = () => animate(seats, gameId + ':' + st.turn, (s, now) => junqiCue(st, s, landed ? now : null))
    if (!panel.open && $('new-modal').hidden) updateBoard()
  }
  return { open, render, preview, resume: () => updateBoard?.() }
}
