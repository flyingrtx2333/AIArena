import { BRAND_COLORS, BRAND_META, brandSvg } from '/logos.js'
import { createActorRenderer } from '/games/tetris/actors/renderer.js'
import { dialogue } from '/games/tetris/actors/performance.js'
import { avatars } from './avatars.js'
import { upstreamVendors } from './model-text.js'
import { family } from './model-names.js'
import { portraitFor, reduced } from './portraits.js'
import { describeModel, escHtml as esc, providerIconSvg, showModelPrices } from './providers-modal.js'
import { envelope, voicePreset } from './voice.js'
import { mountSample } from './owner-voice.js'
import { english } from './locale.js'

const label = key => key === 'openai' ? 'GPT' : key === 'mimo' ? '小米 MiMo' : BRAND_META[key].label
const count = (n, zh, en) => english ? n + ' ' + en + (n === 1 ? '' : 's') : n + ' ' + zh

// Collect saved IDs, including disabled ones with persisted options. A downloaded
// vendor catalog is not a binding. Never collapse distinct providers or ID suffixes.
function catalog({ profiles, models }, order) {
  // Resolve the primary in game order before applying either display filter.
  const rank = new Map(Object.keys(models).map((key, i) => [key, i]))
  const rows = new Map(avatars.map(key => [key, {
    key, name:label(key), ...voicePreset(key), models:[],
  }]))
  const missing = {key:'', name:english ? 'Unmatched' : '未匹配形象', models:[]}
  for (const [provider, profile] of Object.entries(profiles)) {
    const enabled = new Set(profile.models)
    for (const id of new Set([...enabled, ...Object.keys(profile.options || {})])) {
      const full = provider + '|' + id
      const row = rows.get(portraitFor(full)) || missing
      if (!order.has(full)) order.set(full, order.size)
      const { source, model } = describeModel(full)
      const [logo, name] = upstreamVendors.get(source) || [source, source]
      const route = { id, model, provider, full, label:profile.label || provider, enabled:enabled.has(id),
        alias:family(full), logo, name, order:rank.get(full) ?? rank.size + order.get(full) }
      row.models.push(route)
      if (row.key && route.enabled && rank.has(full) && (!row.primary || rank.get(full) < rank.get(row.primary.full))) {
        row.primary = route
      }
    }
  }
  const all = [...rows.values()].sort((a,b) => b.models.length - a.models.length)
  if (missing.models.length) all.push(missing)
  // Keep disabled entries below the ranked routes, in stable order.
  for (const row of all) row.models.sort((a,b) => a.order - b.order)
  return all
}

// Reuse one offscreen context across visits. Never evict the current game's seats.
let preview
function mountPreview(panel, key) {
  const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d')
  const still = panel.querySelector('img')
  const idle = {turn:0, start:null, rate:1, impact:0, power:.7, line:dialogue(), reply:dialogue()}
  const actor = {id:'owner', seat:'A', name:key, side:0, attention:0, current:idle}
  let frame, stopped = false
  function wake() {
    if (!stopped && !frame && !document.hidden) frame = requestAnimationFrame(paint)
  }
  function paint(now) {
    frame = 0
    if (document.hidden || stopped) return
    if (!reduced.matches) {
      preview ??= createActorRenderer()
      preview.prepareActors([key], wake)
      if (!preview.needsFallback(key)) {
        preview.renderActors([actor], now, canvas.width)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        if (preview.drawActor(ctx, actor, 0, 0, canvas.width, canvas.height)) {
          still.hidden = true
          canvas.hidden = false
          wake()
          return
        }
      }
    }
    still.hidden = false
    canvas.hidden = true
  }
  const dispose = mountSample(panel.querySelector('[data-play]'), panel.querySelector('[role=status]'),
    () => ({actor:key}), {
      onStart(ctx, buffer, signal) {
        const start = ctx.currentTime
        const line = dialogue('等一下，这一步我可不让你。轮到你啦！', buffer.duration, {expression:'smug'})
        line.duration = buffer.duration
        line.envelope = envelope(buffer.getChannelData(0))
        const own = {line, seconds:() => ctx.currentTime - start - (ctx.outputLatency || 0)}
        actor.current = {...idle, turn:1, start:performance.now(), line, audio:{own, signal}}
      },
      onStop() { actor.current = idle },
    })
  document.addEventListener('visibilitychange', wake)
  reduced.addEventListener('change', wake)
  wake()
  return () => {
    stopped = true
    dispose()
    document.removeEventListener('visibilitychange', wake)
    reduced.removeEventListener('change', wake)
    cancelAnimationFrame(frame)
    preview?.prepareActors([], null)
  }
}

function heading({key, name, voice, style}) {
  return key ? `<div class="mc-preview">
    <div class="mc-stage" style="--tint:${BRAND_COLORS[key]}">
      <img alt="" src="/games/tetris/faces/${key}.webp">
      <canvas hidden width="544" height="737" aria-hidden="true"></canvas>
      <strong translate="no">${brandSvg(key,'mc-logo')}${esc(name)}</strong>
      <button class="mc-expand" aria-expanded="false" aria-label="${english ? 'Character preview' : '形象预览'}">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>
      </button>
    </div>
    <div class="mc-sample">
      <div><span>声线</span> <b translate="no">${voice[0].toUpperCase()+voice.slice(1)}</b><small>${esc(style)}</small></div>
      <button data-page="models" data-state="qwen-tts">千问 TTS</button>
      <button data-play>试听</button>
    </div>
    </div><div role="status"></div>` : `<strong>${name}</strong>`
}

function tile({ key, name, models, primary }) {
  const route = !key && models.length === 1 && models[0].enabled ? models[0] : primary
  const status = !key && models.length > 1 ? count(models.length, '个模型配置', 'configuration')
    : models.length ? '未启用' : '未配置'
  const info = route ? `<span class="mc-provider">
      ${providerIconSvg(route.logo || route.provider)}
      ${route.name ? `<span>${esc(route.name)}</span>` : ''}
      <span translate="no"${route.name ? ' class="mc-via"' : ''}>${esc(route.label)}</span>
    </span>
    <span class="mc-model" translate="no">${esc(route.model)}</span>`
    : `<span class="mc-inactive">${status}</span>`
  return `<button data-actor="${key}" style="--tint:${BRAND_COLORS[key] || '#ffbe86'}"
      ${route ? `title="${esc(route.label + ' · ' + route.id)}"` : ''}>
    ${key ? `<img src="/games/tetris/faces/${key}.webp" alt="">` : '<b aria-hidden="true">?</b>'}
    <span class="mc-info"><strong translate="no">${esc(name)}</strong>${info}</span></button>`
}

function routes({ key, models, all, primary }) {
  const enabled = all.filter(m => m.enabled).length
  const sortable = key && models.filter(m => m.enabled).length > 1
  const hiddenPrimary = primary && !models.includes(primary)
  const hint = english ? 'Drag or use ↑ ↓ to reorder' : '拖动或按 ↑ ↓ 调整优先级'
  return `<div class="mc-models">
    <div class="mc-subhead"><b>模型与提供商</b><span>${enabled} / ${all.length} ${english ? 'enabled' : '已启用'}</span></div>
    ${models.length < all.length ? `<div class="mc-filtered">
      <span>${english ? 'Matches' : '匹配'} ${models.length}${hiddenPrimary ? (english ? ' · Primary hidden' : ' · 首选已隐藏') : ''}</span>
      <button data-clear-filters>${english ? 'Show all' : '查看全部'}</button></div>` : ''}
    ${models.length ? models.map(m => `<div class="mc-route">
      ${sortable && m.enabled ? `<button class="mc-grip" data-grip="${esc(m.full)}" title="${hint}"
        aria-label="${hint} · ${esc(m.label + ' · ' + m.id)}" aria-keyshortcuts="ArrowUp ArrowDown">
        <svg width="14" height="20" viewBox="0 0 14 20" aria-hidden="true"><path stroke="currentColor" stroke-width="3"
          stroke-linecap="round" d="M4 4h.01M10 4h.01M4 10h.01M10 10h.01M4 16h.01M10 16h.01"/></svg>
      </button>` : ''}
      <button data-page="models" data-state="${esc(m.full)}">
        <code translate="no">${esc(m.id)}</code>
        <span class="mc-vendors">
          ${m.name ? `<span>${providerIconSvg(m.logo)}${esc(m.name)}</span>` : ''}
          <span translate="no">${providerIconSvg(m.provider)}${esc(m.label)}</span>
        </span>
      </button>
      <button role="switch" aria-checked="${m.enabled}" aria-label="${esc(m.label + ' · ' + m.id)}"
        data-route="${esc(m.full)}">
        <small class="${m.enabled?'oc-green':''}">${m === primary ? (english ? 'Primary' : '首选') : m.enabled ? '已启用' : '未启用'}</small><i aria-hidden="true"></i>
      </button>
      <div class="mc-rate">
        <small data-model-price="${esc(m.full)}">单价加载中…</small>
        <output></output>
        <button data-test-model="${esc(m.full)}" aria-label="${english ? 'Test' : '测试'} ${esc(m.label + ' · ' + m.id)}"
          title="${english ? 'Send a test request. Charges may apply.' : '发送一次测试请求，可能产生费用'}">测试</button>
      </div>
      <div role="alert"></div></div>`).join('')
      : '<button data-page="models">前往模型中心配置 ↗</button>'}
    </div>`
}

// Capture only the grip so scrolling, model links and switches remain independent.
function priorityControls(detail, move) {
  let drag, frame
  const grips = () => [...detail.querySelectorAll('[data-grip]')]
  function cancel() {
    if (!drag) return
    cancelAnimationFrame(frame)
    drag.items[drag.from].classList.remove('mc-dragging')
    drag.items[drag.to].removeAttribute('data-drop')
    drag = null
  }
  function target() {
    const {items, from, y, scroller} = drag
    items[drag.to].removeAttribute('data-drop')
    const i = items.findIndex(row => row.getBoundingClientRect().bottom > y)
    drag.to = i < 0 ? items.length - 1 : i
    if (drag.to !== from) items[drag.to].dataset.drop = drag.to < from ? 'before' : 'after'
    const box = scroller.getBoundingClientRect()
    const delta = y < box.top + 32 ? -8 : y > box.bottom - 32 ? 8 : 0
    const top = scroller.scrollTop
    scroller.scrollTop += delta
    if (scroller.scrollTop !== top) frame = requestAnimationFrame(target)
  }
  detail.onpointerdown = e => {
    const handle = e.target.closest('[data-grip]:enabled')
    if (!handle || !e.isPrimary || e.button !== 0 || drag) return
    const handles = grips(), from = handles.indexOf(handle)
    const scroller = getComputedStyle(detail).overflowY === 'visible' ? detail.parentElement : detail
    drag = {id:e.pointerId, start:e.clientY, items:handles.map(h => h.closest('.mc-route')), from, to:from, scroller}
    handle.setPointerCapture(e.pointerId)
  }
  detail.onpointermove = e => {
    if (drag?.id !== e.pointerId || (drag.y == null && Math.abs(e.clientY - drag.start) < 4)) return
    drag.items[drag.from].classList.add('mc-dragging')
    drag.y = e.clientY
    cancelAnimationFrame(frame)
    target()
  }
  detail.onpointerup = e => {
    if (drag?.id !== e.pointerId) return
    const {from, to, scroller} = drag
    const box = scroller.getBoundingClientRect()
    cancel()
    if (from !== to && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom)
      move(from, to)
  }
  detail.onlostpointercapture = detail.onpointercancel = cancel
  detail.onkeydown = e => {
    if (e.key === 'Escape' && drag) {
      e.preventDefault()
      cancel()
      return
    }
    if (!e.target.matches('[data-grip]') || !['ArrowUp','ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const handles = grips(), from = handles.indexOf(e.target)
    const to = from + (e.key === 'ArrowUp' ? -1 : 1)
    if (handles[to]) move(from, to)
  }
  return cancel
}

export function mountCast(panel, summary, dialog, providers, view) {
  panel.innerHTML = `<div class="mc-library">
    <div class="mc-tools">
      <input type="search" aria-label="搜索形象或模型" placeholder="搜索形象或模型" autocomplete="off">
      <select aria-label="提供商"></select>
    </div>
    <div class="mc-summary" aria-live="polite"></div>
    <div class="mc-grid"></div>
  </div><section class="mc-detail" aria-label="形象预览"></section>`
  const get = selector => panel.querySelector(selector)
  const input = get('input'), provider = get('select'), grid = get('.mc-grid'), detail = get('.mc-detail')
  const order = new Map()
  input.value = view.search || ''
  let rows, visible, selected, stop, saving = null
  function select(row) {
    cancelDrag()
    for (const tile of grid.children) tile.setAttribute('aria-pressed', String(tile.dataset.actor === row?.key))
    if (row && row.key === selected) {
      const top = detail.scrollTop
      detail.querySelector('.mc-models').outerHTML = routes(row)
      detail.scrollTop = top
    } else {
      stop?.()
      selected = row?.key
      detail.innerHTML = row ? heading(row) + routes(row) : ''
      const expand = detail.querySelector('.mc-expand')
      if (expand) {
        expand.setAttribute('aria-expanded', String(!!view.expanded))
        expand.onclick = () => {
          view.expanded = !view.expanded
          expand.setAttribute('aria-expanded', String(view.expanded))
        }
      }
      stop = row?.key ? mountPreview(detail, row.key) : null
      detail.scrollTop = 0
    }
    if (saving) lockControls()
    for (const button of detail.querySelectorAll('[data-test-model]')) showTest(button)
    showModelPrices(detail, summary.profiles.openrouter?.prices, '暂无单价')
  }
  function reveal() {
    const tile = grid.querySelector('[aria-pressed=true]')
    if (!tile) return
    const box = grid.getBoundingClientRect(), item = tile.getBoundingClientRect()
    grid.scrollTop += Math.min(0, item.top - box.top) + Math.max(0, item.bottom - box.bottom)
  }
  function filter() {
    const q = input.value.trim().toLowerCase()
    const matches = (...fields) => fields.some(s => s?.toLowerCase().includes(q))
    visible = []
    for (const row of rows) {
      const parent = matches(row.key, row.name, row.voice, row.style, BRAND_META[row.key]?.label, row.key && family(row.key))
      const models = row.models.filter(m => (!provider.value || provider.value === m.provider) &&
        (parent || matches(m.id, m.alias, m.label, m.provider, m.name)))
      if (models.length || (row.key && !provider.value && parent)) visible.push({...row, all:row.models, models})
    }
    const num = visible.filter(row => row.key).length
    const missing = visible.find(row => !row.key)?.models.length || 0
    const total = visible.reduce((sum, row) => sum + row.models.length, 0)
    get('.mc-summary').innerHTML = visible.length
      ? count(num, '个形象', 'character') + ' · ' + count(total, '个模型配置', 'configuration')
        + (missing ? `<button data-missing>${missing} ${english?'unmatched':'个未匹配'}</button>` : '')
      : '没有匹配的模型'
    grid.innerHTML = visible.map(tile).join('')
    select(visible.find(row => row.key === (selected ?? view.actor)) || visible[0])
    reveal()
  }
  function update() {
    const current = rows ? provider.value : view.provider
    rows = catalog(summary, order)
    const vendors = new Map(rows.flatMap(row => row.models.map(m => [m.provider, m.label])))
    provider.innerHTML = '<option value="">全部提供商</option>' + [...vendors].map(([id, name]) =>
      `<option value="${esc(id)}">${esc(name)}</option>`).join('')
    if (vendors.has(current)) provider.value = current
    filter()
  }
  get('.mc-summary').onclick = e => {
    if (!e.target.closest('[data-missing]')) return
    const tile = grid.querySelector('[data-actor=""]')
    tile.click()
    reveal()
  }
  grid.onclick = e => {
    const tile = e.target.closest('[data-actor]')
    if (tile && tile.dataset.actor !== selected) select(visible.find(row => row.key === tile.dataset.actor))
  }
  function showTest(button) {
    const state = providers.testState(button.dataset.testModel)
    if (!state) return
    const receipt = button.previousElementSibling
    button.disabled = !!state.pending
    button.textContent = state.pending ? (english ? 'Testing…' : '测试中…') : '测试'
    receipt.classList.toggle('mc-failed', !!state.error)
    receipt.textContent = state.error || state.result || ''
    state.pending?.then(() => { if (button.isConnected) showTest(button) })
  }
  function lockControls() {
    for (const button of detail.querySelectorAll('[data-route],[data-grip]')) {
      button.disabled = !!saving
      if (button.dataset.route === saving || button.dataset.grip === saving) button.setAttribute('aria-busy','true')
      else button.removeAttribute('aria-busy')
    }
  }
  async function save(button, write) {
    if (saving) return
    const field = button.hasAttribute('data-grip') ? 'grip' : 'route'
    saving = button.dataset[field]
    const selector = `[data-${field}="${CSS.escape(saving)}"]`
    const alert = button.closest('.mc-route').querySelector('[role=alert]')
    alert.textContent = ''
    lockControls()
    try {
      await write()
    } catch (err) {
      const current = detail.querySelector(selector)
      if (current) current.closest('.mc-route').querySelector('[role=alert]').textContent = err.message || '保存失败，请重试'
    } finally {
      saving = null
      lockControls()
      // The models-updated event replaces the rows but keeps the live preview.
      const current = detail.querySelector(selector)
      if (current && detail.isConnected && document.activeElement === document.body) {
        current.focus({preventScroll:true})
        if (field === 'grip') current.scrollIntoView({block:'nearest'})
      }
    }
  }
  const cancelDrag = priorityControls(detail, (from, to) => {
    const handles = [...detail.querySelectorAll('[data-grip]')]
    const before = rows.find(row => row.key === selected).models.filter(m => m.enabled).map(m => m.full)
    // A filter may hide some enabled routes. Leave their slots untouched.
    const shown = handles.map(h => h.dataset.grip)
    shown.splice(to, 0, ...shown.splice(from, 1))
    let i = 0
    const ordered = before.map(key => shown.includes(key) ? shown[i++] : key)
    save(handles[from], () => providers.setPriority(before, ordered))
  })
  detail.onclick = e => {
    if (e.target.closest('[data-clear-filters]')) {
      input.value = provider.value = ''
      filter()
      detail.scrollTop = 0
      detail.querySelector('.mc-route [data-page]')?.focus({preventScroll:true})
      return
    }
    const button = e.target.closest('[data-route],[data-test-model]')
    if (!button) return
    if (button.hasAttribute('data-test-model')) {
      providers.testModel(...button.dataset.testModel.split('|'))
      return showTest(button)
    }
    const [platform, model] = button.dataset.route.split('|')
    const enabled = button.getAttribute('aria-checked') !== 'true'
    save(button, () => providers.setEnabled(platform, model, enabled))
  }
  input.oninput = provider.onchange = () => {
    filter()
    detail.scrollTop = 0
  }
  const resize = new ResizeObserver(reveal)
  resize.observe(grid)
  dialog.addEventListener('models-updated', update)
  update()
  if (selected === view.actor && view.provider === provider.value) {
    grid.scrollTop = view.gridTop
    reveal()
    detail.scrollTop = view.detailTop
    panel.scrollTop = view.panelTop
  }
  return () => {
    Object.assign(view, {actor:selected, search:input.value, provider:provider.value,
      gridTop:grid.scrollTop, detailTop:detail.scrollTop, panelTop:panel.scrollTop})
    cancelDrag()
    resize.disconnect()
    dialog.removeEventListener('models-updated', update)
    stop?.()
  }
}
