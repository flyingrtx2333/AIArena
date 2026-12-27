import { BRAND_COLORS, BRAND_META, brandSvg } from '/logos.js'
import { createActorRenderer } from '/games/tetris/actors/renderer.js'
import { dialogue } from '/games/tetris/actors/performance.js'
import { avatars } from './avatars.js'
import { family } from './model-names.js'
import { portraitFor, reduced } from './portraits.js'
import { describeModel, escHtml as esc, providerIconSvg } from './providers-modal.js'
import { envelope, voicePreset } from './voice.js'
import { mountSample } from './owner-voice.js'
import { english } from './locale.js'

const label = key => key === 'openai' ? 'GPT' : key === 'mimo' ? '小米 MiMo' : BRAND_META[key].label
const count = (n, zh, en) => english ? n + ' ' + en + (n === 1 ? '' : 's') : n + ' ' + zh

// Collect saved IDs, including disabled ones with persisted options. A downloaded
// vendor catalog is not a binding. Never collapse distinct providers or ID suffixes.
const upstream = new Map([
  ['tencent_tokenhub', ['tencent', '腾讯云 TokenHub']],
  ['volcengine_ark', ['volcengine', '火山方舟']],
  ['dashscope', ['bailian', '阿里百炼']],
  ['deepseek_official', ['deepseek', 'DeepSeek 官方']],
  ['openai_official', ['openai', 'OpenAI']],
  ['workbuddy_4080', ['workbuddy', 'WorkBuddy 4080']],
  ['nvidia', ['nvidia', 'NVIDIA']],
  ['zhipu', ['zhipu', '智谱']],
])

function catalog(profiles, order) {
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
      const { source } = describeModel(full)
      const [logo, name] = upstream.get(source) || [source, source]
      row.models.push({ id, provider, full, label:profile.label || provider, enabled:enabled.has(id),
        alias:family(full), logo, name, order:order.get(full) })
    }
  }
  const all = [...rows.values()].sort((a,b) => b.models.length - a.models.length)
  if (missing.models.length) all.push(missing)
  // A save returns enabled IDs first. Keep switches in place while editing.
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
  return key ? `<div class="mc-stage" style="--tint:${BRAND_COLORS[key]}">
      <img alt="" src="/games/tetris/faces/${key}.webp">
      <canvas hidden width="544" height="737" aria-hidden="true"></canvas>
      <strong translate="no">${brandSvg(key,'mc-logo')}${esc(name)}</strong></div>
    <div class="mc-sample">
      <div><span>声线</span> <b translate="no">${voice[0].toUpperCase()+voice.slice(1)}</b><small>${esc(style)}</small></div>
      <button data-page="models" data-state="qwen-tts">千问 TTS</button>
      <button data-play>试听</button>
    </div>
    <div role="status"></div>` : `<strong>${name}</strong>`
}

function routes(models, pending) {
  return `<div class="mc-models">
    <div class="mc-subhead"><b>模型与提供商</b><span>${models.filter(m=>m.enabled).length} / ${models.length} ${english ? 'enabled' : '已启用'}</span></div>
    ${models.length ? models.map(m => `<div class="mc-route">
      <button data-page="models" data-state="${esc(m.full)}">
        <code translate="no">${esc(m.id)}</code>
        <span class="mc-vendors">
          ${m.name ? `<span>${providerIconSvg(m.logo)}${esc(m.name)}</span>` : ''}
          <span translate="no">${providerIconSvg(m.provider)}${esc(m.label)}</span>
        </span>
      </button>
      <button role="switch" aria-checked="${m.enabled}" aria-label="${esc(m.label + ' · ' + m.id)}"
        data-route="${esc(m.full)}" ${pending.has(m.full) ? 'aria-busy="true" disabled' : ''}>
        <small class="${m.enabled?'oc-green':''}">${m.enabled?'已启用':'未启用'}</small><i aria-hidden="true"></i>
      </button>
      <div role="alert"></div></div>`).join('')
      : '<button data-page="models">前往模型中心配置 ↗</button>'}
    </div>`
}

export function mountCast(panel, summary, dialog, setEnabled) {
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
  const pending = new Set(), order = new Map()
  let rows, visible, selected, stop
  function select(row) {
    for (const tile of grid.children) tile.setAttribute('aria-pressed', String(tile.dataset.actor === row?.key))
    if (row && row.key === selected) {
      const top = detail.scrollTop
      detail.querySelector('.mc-models').outerHTML = routes(row.models, pending)
      detail.scrollTop = top
    } else {
      stop?.()
      selected = row?.key
      detail.innerHTML = row ? heading(row) + routes(row.models, pending) : ''
      stop = row?.key ? mountPreview(detail, row.key) : null
      detail.scrollTop = 0
    }
  }
  function reveal() {
    const tile = grid.querySelector('[aria-pressed=true]')
    if (!tile) return
    const horizontal = grid.scrollWidth > grid.clientWidth
    const axis = horizontal ? 'scrollLeft' : 'scrollTop'
    const box = grid.getBoundingClientRect(), item = tile.getBoundingClientRect()
    const start = horizontal ? item.left - box.left : item.top - box.top
    const end = horizontal ? item.right - box.right : item.bottom - box.bottom
    grid[axis] += Math.min(0, start) + Math.max(0, end)
  }
  function filter() {
    const q = input.value.trim().toLowerCase()
    const matches = (...fields) => fields.some(s => s?.toLowerCase().includes(q))
    visible = []
    for (const row of rows) {
      const parent = matches(row.key, row.name, row.voice, row.style, BRAND_META[row.key]?.label, row.key && family(row.key))
      const models = row.models.filter(m => (!provider.value || provider.value === m.provider) &&
        (parent || matches(m.id, m.alias, m.label, m.provider, m.name)))
      if (models.length || (row.key && !provider.value && parent)) visible.push({...row, models})
    }
    const num = visible.filter(row => row.key).length
    const missing = visible.find(row => !row.key)?.models.length || 0
    const total = visible.reduce((sum, row) => sum + row.models.length, 0)
    get('.mc-summary').innerHTML = visible.length
      ? count(num, '个形象', 'character') + ' · ' + count(total, '个模型配置', 'configuration')
        + (missing ? `<button data-missing>${missing} ${english?'unmatched':'个未匹配'}</button>` : '')
      : '没有匹配的模型'
    grid.innerHTML = visible.map(({key,name}) => `<button data-actor="${key}" style="--tint:${BRAND_COLORS[key] || '#d4b180'}">
      ${key ? `<img src="/games/tetris/faces/${key}.webp" alt="">` : '<b>?</b>'}
      <span translate="no">${esc(name)}</span></button>`).join('')
    select(visible.find(row => row.key === selected) || visible[0])
    reveal()
  }
  function update() {
    rows = catalog(summary.profiles, order)
    const current = provider.value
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
  detail.onclick = async e => {
    const button = e.target.closest('[data-route]')
    if (!button) return
    const { route } = button.dataset
    if (pending.has(route)) return
    pending.add(route)
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    button.nextElementSibling.textContent = ''
    const [platform, model] = route.split('|')
    let error
    try {
      await setEnabled(platform, model, button.getAttribute('aria-checked') !== 'true')
    } catch (err) {
      error = err.message || '保存失败，请重试'
    } finally {
      pending.delete(route)
      // The models-updated event may have replaced the row while saving.
      const current = detail.querySelector(`[data-route="${CSS.escape(route)}"]`)
      if (current) {
        current.disabled = false
        current.removeAttribute('aria-busy')
        if (error) current.nextElementSibling.textContent = error
        if (document.activeElement === document.body) current.focus({preventScroll:true})
      }
    }
  }
  input.oninput = provider.onchange = filter
  const resize = new ResizeObserver(reveal)
  resize.observe(grid)
  dialog.addEventListener('models-updated', update)
  update()
  return () => {
    resize.disconnect()
    dialog.removeEventListener('models-updated', update)
    stop?.()
  }
}
