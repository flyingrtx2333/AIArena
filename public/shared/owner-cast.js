import { BRAND_COLORS, BRAND_META, brandSvg } from '/logos.js'
import { createActorRenderer } from '/shared/actors/renderer.js'
import { dialogue } from '/shared/actors/performance.js'
import { avatars } from './avatars.js'
import { upstreamVendors } from './model-text.js'
import { characters, family, publicCast } from './model-names.js'
import { portraitFor, reduced } from './portraits.js'
import { describeModel, escHtml as esc, providerIconSvg, showModelPrices } from './providers-modal.js'
import { envelope, voicePreset } from './voice.js'
import { mountSample } from './owner-voice.js'
import { expressionControls, mountExpressions } from './owner-expressions.js'
import { english } from './locale.js'

const color = key => characters[key]?.color || BRAND_COLORS[key] || '#ffbe86'
const label = key => key === 'openai' ? 'GPT' : key === 'mimo' ? '小米 MiMo' : BRAND_META[key].label
const count = (n, zh, en) => english ? n + ' ' + en + (n === 1 ? '' : 's') : n + ' ' + zh

// Collect saved IDs, including disabled ones with persisted options. A downloaded
// vendor catalog is not a binding. Never collapse distinct providers or ID suffixes.
function catalog({ profiles, models }, order, bindings, external, traits) {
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
  const enabled = new Map([...rows.values(), missing].flatMap(row =>
    row.models.filter(m => m.enabled && rank.has(m.full)).map(m => [m.full, m])))
  if (external) {
    return publicCast.map(key => {
      const config = traits.publicCast?.[key]
      const binding = config?.route || ''
      const standin = enabled.get(binding)
      const tier = standin && traits.tiers?.[binding]
      return {key, name:characters[key].publicName, ...voicePreset(key), external:true,
        binding, standin, tier, opened:!!config?.open, options:[...enabled.values()], models:[]}
    })
  }
  for (const row of rows.values()) {
    row.binding = bindings[row.key] || ''
    row.standin = enabled.get(row.binding)
    row.options = [...enabled.values()].filter(m => !row.models.includes(m))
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
  const idle = {preview:true, turn:0, start:null, rate:1, impact:0, power:.7, line:dialogue(), reply:dialogue()}
  const actor = {id:'owner', seat:'A', name:key, side:0, attention:0, current:idle}
  let frame, stopped = false
  function wake() {
    if (!stopped && !frame && !document.hidden) frame = requestAnimationFrame(paint)
  }
  const expressions = mountExpressions(panel, actor, idle, wake)
  const expand = panel.querySelector('.mc-expand')
  expand.addEventListener('click', () => {
    if (expand.getAttribute('aria-expanded') === 'false') expressions.collapse()
  })
  function paint(now) {
    frame = 0
    if (document.hidden || stopped) return
    if (!reduced.matches || expressions.playing) {
      preview ??= createActorRenderer()
      preview.prepareActors([key], wake)
      if (!preview.needsFallback(key)) {
        if (actor.viewport) expressions.advance(now)
        preview.renderActors([actor], now, canvas.width)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        if (preview.drawActor(ctx, actor, 0, 0, canvas.width, canvas.height)) {
          still.hidden = true
          canvas.hidden = false
          wake()
          return
        }
      } else expressions.fallback()
    }
    still.hidden = false
    canvas.hidden = true
  }
  const dispose = mountSample(panel.querySelector('[data-play]'), panel.querySelector('[role=status]'),
    () => ({actor:key}), {
      onStart(ctx, buffer, signal) {
        expressions.reset()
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
  const voiceName = key === 'doubao' ? 'Vivi' : voice?.replace(/^./, c => c.toUpperCase())
  return key ? `<div class="mc-preview">
    <div class="mc-stage" style="--tint:${color(key)}">
      <img alt="" src="/shared/actors/faces/${key}.webp">
      <canvas hidden width="544" height="737" aria-hidden="true"></canvas>
      <strong translate="no">${brandSvg(key,'mc-logo')}${esc(name)}</strong>
      <button class="mc-expand" aria-expanded="false" aria-label="${english ? 'Character preview' : '形象预览'}">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>
      </button>
    </div>
    ${expressionControls()}
    <div class="mc-sample">
      <div><span>声线</span> <b translate="no">${esc(voiceName)}</b><small>${esc(style)}</small></div>
      <button data-page="models" data-state="qwen-tts">VoxCPM2</button>
      <button data-play>试听</button>
    </div>
    </div><div role="status"></div>
    <div class="mc-trait">
      <label for="mc-personality">${english ? 'Personality' : '性格'}</label>
      <input id="mc-personality" autocomplete="off" translate="no" placeholder="${english ? 'No preset' : '留空自由发挥'}">
      <label for="mc-setting">${english ? 'Backstory' : '设定'}</label>
      <textarea id="mc-setting" rows="2" translate="no" placeholder="${english ? 'Background, habits…' : '角色背景、经历、习惯等'}"></textarea>
      <button type="button" data-reset aria-label="${english ? 'Reset both fields' : '恢复默认性格和设定'}"
        title="${english ? 'Reset both fields' : '恢复默认性格和设定'}">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
          stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2v4h4M2 6a6 6 0 1 1 .4 5"/></svg>
      </button>
      <button type="button" data-save-trait></button>
      <div role="alert"></div>
    </div>` : `<strong>${name}</strong>`
}

function tile({ key, name, models, primary, standin, binding, external, opened }) {
  const route = !key && models.length === 1 && models[0].enabled ? models[0] : standin || primary
  const status = external ? (binding ? (english ? 'Model disabled' : '模型已停用') : (english ? 'Choose a model' : '待选模型'))
    : !key && models.length > 1 ? count(models.length, '个模型配置', 'configuration')
    : models.length ? '未启用' : '未配置'
  const info = route ? `<span class="mc-provider">
      ${providerIconSvg(route.logo || route.provider)}
      ${route.name ? `<span>${esc(route.name)}</span>` : ''}
      <span translate="no"${route.name ? ' class="mc-via"' : ''}>${esc(route.label)}</span>
    </span>
    <span class="mc-model" translate="no">${esc(route.model)}</span>`
    : `<span class="mc-inactive">${status}</span>`
  const live = opened && standin
  const badge = external
    ? `<small class="mc-badge ${live ? 'mc-live' : 'mc-closed'}">${live ? (english ? 'Open' : '已开放') : (english ? 'Closed' : '未开放')}</small>`
    : binding ? `<small class="mc-badge">${standin
      ? (english ? 'Via' : '代演') : (english ? 'Offline' : '代演已停用')}</small>` : ''
  return `<button data-actor="${key}" style="--tint:${color(key)}"
      ${route ? `title="${esc(route.label + ' · ' + route.id)}"` : ''}>
    ${key ? `<img src="/shared/actors/faces/${key}.webp" alt="">` : '<b aria-hidden="true">?</b>'}
    <span class="mc-info"><strong translate="no">${esc(name)}${badge}</strong>${info}</span></button>`
}

function standinPicker({ key, binding, standin, options, external }) {
  if (!key) return ''
  const caption = m => esc(m.label + ' · ' + m.id)
  const groups = new Map()
  for (const m of options) {
    if (!groups.has(m.provider)) groups.set(m.provider, [])
    groups.get(m.provider).push(m)
  }
  const none = external ? (english ? 'No model' : '未绑定模型') : english ? 'None' : '不使用代演'
  const offline = (english ? 'Disabled' : '已停用') + ' · ' + esc(binding)
  return `<div class="mc-standin">
    <label for="mc-standin">${external ? (english ? 'Model' : '模型') : (english ? 'Stand-in' : '代演')}</label>
    <div class="mc-picker">
      <div aria-hidden="true" translate="no">${standin ? `
        <span class="mc-source">${providerIconSvg(standin.provider)}${esc(standin.label)}
          ${standin.name ? `<span>${providerIconSvg(standin.logo)}${esc(standin.name)}</span>` : ''}
        </span>
        <code>${esc(standin.model)}</code>` : binding ? `<code class="mc-offline">${offline}</code>` : none}
      </div>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <select id="mc-standin" data-actor-key="${key}" translate="no">
        <option value="">${none}</option>
        ${binding && !standin ? `<option selected disabled value="${esc(binding)}">${offline}</option>` : ''}
        ${[...groups.values()].map(group => `<optgroup label="${esc(group[0].label)}">
          ${group.map(m => `<option value="${esc(m.full)}" ${m === standin ? 'selected' : ''}>${esc(m.id)}</option>`).join('')}
        </optgroup>`).join('')}
      </select>
    </div>
    ${standin ? `<div class="mc-rate">
      <small data-model-price="${esc(binding)}"></small><output></output>
      <button data-test-model="${esc(binding)}" aria-label="${english ? 'Test' : '测试'} ${caption(standin)}">测试</button>
    </div>` : ''}
    <div role="alert"></div>
  </div>`
}

function routes(row) {
  if (row.external) {
    const { tier, opened, standin } = row
    const hint = !standin ? (english ? 'Choose an enabled model' : '请选择已启用的模型')
      : !tier ? (english ? 'No credit charge' : '暂不扣积分')
      : tier === 'pro' ? 'Pro' : (english ? 'Basic' : '普通')
    return `<div class="mc-models mc-public">
      ${standinPicker(row)}
      <div class="mc-route">
        <b>${english ? 'Available to players' : '向玩家开放'}</b>
        <button type="button" role="switch" data-publish="${row.key}" aria-label="${english ? 'Available to players' : '向玩家开放'}"
          aria-checked="${opened}" ${!standin && !opened ? 'disabled' : ''}>
          <small class="${standin && opened ? 'oc-green' : ''}">${hint}</small><i aria-hidden="true"></i>
        </button>
      </div>
    </div>`
  }
  const { key, models, all, primary } = row
  const enabled = all.filter(m => m.enabled).length
  const sortable = key && models.filter(m => m.enabled).length > 1
  const hiddenPrimary = primary && !models.includes(primary)
  const hint = english ? 'Drag or use ↑ ↓ to reorder' : '拖动或按 ↑ ↓ 调整优先级'
  return `<div class="mc-models">
    ${standinPicker(row)}
    <div class="mc-subhead"><b>${row.standin ? (english ? 'Native models' : '原生模型') : '模型与提供商'}</b><span>${enabled} / ${all.length} ${english ? 'enabled' : '已启用'}</span></div>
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

export function mountCast(panel, summary, dialog, providers, view, traits, api) {
  panel.innerHTML = `<div class="mc-library">
    <div class="mc-tools">
      <div class="mc-scope" role="group" aria-label="${english ? 'Audience' : '形象范围'}">
        <button data-scope="internal">${english ? 'Internal' : '对内'}</button>
        <button data-scope="external">${english ? 'Public' : '对外'}</button>
      </div>
      <input type="search" aria-label="搜索形象或模型" placeholder="搜索形象或模型" autocomplete="off">
      <select aria-label="提供商"></select>
      <button type="button" class="mc-enabled"></button>
    </div>
    <div class="mc-summary" aria-live="polite"></div>
    <div class="mc-grid"></div>
  </div><section class="mc-detail" aria-label="形象预览"></section>`
  const get = selector => panel.querySelector(selector)
  const input = get('input'), provider = get('select'), grid = get('.mc-grid'), detail = get('.mc-detail')
  const order = new Map()
  const bindings = traits.standins || {}
  input.value = view.search || ''
  let rows, visible, selected, stop, saving = null
  let external = !!view.external
  const remembered = view.remembered ??= {}
  get('.mc-scope').onclick = e => {
    const scope = e.target.closest('[data-scope]')?.dataset.scope
    if (!scope || (scope === 'external') === external) return
    remembered[external] = {actor:selected, search:input.value, provider:provider.value}
    external = view.external = scope === 'external'
    const prior = remembered[external]
    input.value = prior?.search || ''
    provider.value = prior?.provider || ''
    view.actor = prior?.actor
    selected = undefined
    update()
  }
  const edits = view.edits ??= new Map()
  function editCharacter(actor) {
    const preset = {personality:characters[actor].personality, setting:characters[actor].setting || ''}
    const box = detail.querySelector('.mc-trait')
    const fields = {personality:box.querySelector('input'), setting:box.querySelector('textarea')}
    const reset = box.querySelector('[data-reset]'), save = box.querySelector('[data-save-trait]')
    const before = traits.overrides[actor] ?? preset
    const edit = edits.get(actor) || {profile:{...before}, before}
    const same = other => Object.keys(fields).every(k => edit.profile[k].trim() === other[k])
    function refresh() {
      const busy = !!edit.pending
      if (edit.saved) traits.overrides[actor] = edit.before
      for (const [key, field] of Object.entries(fields)) {
        field.disabled = busy
        if (field.value !== edit.profile[key]) field.value = edit.profile[key]
      }
      reset.disabled = busy || same(preset)
      save.disabled = busy || same(edit.before)
      save.textContent = busy ? '…' : edit.saved ? (english ? 'Saved' : '已保存') : (english ? 'Save' : '保存')
      box.querySelector('[role=alert]').textContent = edit.error || ''
    }
    edit.refresh = refresh
    function change() {
      edit.saved = false
      edit.error = ''
      edits.set(actor, edit)
      refresh()
    }
    for (const [key, field] of Object.entries(fields)) {
      field.maxLength = traits.limits[key]
      field.oninput = () => { edit.profile[key] = field.value; change() }
      field.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing && (key === 'personality' || e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          save.click()
        }
      }
    }
    reset.onclick = () => { edit.profile = {...preset}; change(); fields.personality.focus() }
    save.onclick = async () => {
      edit.pending = true
      edit.error = ''
      refresh()
      try {
        const {profile} = await api('providers', {action:'set-character', actor, profile:edit.profile, before:edit.before})
        traits.overrides[actor] = profile
        edits.delete(actor)
        Object.assign(edit, {profile:{...profile}, before:profile, saved:true})
      } catch (err) {
        edit.error = err.message
      } finally {
        edit.pending = false
        edit.refresh()
      }
    }
    refresh()
  }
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
      if (row?.key) editCharacter(row.key)
      detail.scrollTop = 0
    }
    lockControls()
    for (const button of detail.querySelectorAll('[data-test-model]')) showTest(button)
    showModelPrices(detail, summary.profiles.openrouter?.prices, '暂无单价')
  }
  function reveal() {
    const tile = grid.querySelector('[aria-pressed=true]')
    if (!tile) return
    const box = grid.getBoundingClientRect(), item = tile.getBoundingClientRect()
    grid.scrollTop += Math.min(0, item.top - box.top) + Math.max(0, item.bottom - box.bottom)
  }
  const enabledOnly = get('.mc-enabled')
  const filterKey = () => rows.some(row => row.external) ? 'opened' : 'enabled'
  enabledOnly.onclick = () => {
    const key = filterKey()
    view[key] = !view[key]
    filter()
  }
  function filter() {
    const flag = filterKey()
    const only = !!view[flag]
    enabledOnly.textContent = flag === 'opened' ? (english ? 'Open' : '已开放') : (english ? 'Enabled' : '已启用')
    enabledOnly.setAttribute('aria-pressed', String(only))
    const q = input.value.trim().toLowerCase()
    const matches = (...fields) => fields.some(s => s?.toLowerCase().includes(q))
    visible = []
    for (const row of rows) {
      if (only && row.external && !(row.standin && row.opened)) continue
      const parent = matches(row.key, row.name, row.voice, row.style, BRAND_META[row.key]?.label, row.key && family(row.key))
      const models = row.models.filter(m => (!only || m.enabled) && (!provider.value || provider.value === m.provider) &&
        (parent || matches(m.id, m.alias, m.label, m.provider, m.name)))
      const sub = row.standin
      const via = sub && (!provider.value || provider.value === sub.provider) &&
        (parent || matches(sub.id, sub.label, sub.provider, sub.name, sub.alias, external ? '' : english ? 'stand-in' : '代演'))
      if (models.length || via || ((row.external || !only) && row.key && !provider.value && parent)) visible.push({...row, all:row.models, models})
    }
    const num = visible.filter(row => row.key).length
    const missing = visible.find(row => !row.key)?.models.length || 0
    const total = visible.reduce((sum, row) => sum + row.models.length, 0)
    const open = visible.filter(row => row.standin && row.opened).length
    get('.mc-summary').innerHTML = external
      ? count(num, '个形象', 'character') + ' · ' + open + (english ? ' open' : ' 个已开放')
      : visible.length
      ? count(num, '个形象', 'character') + ' · ' + count(total, '个模型配置', 'configuration')
        + (missing ? `<button data-missing>${missing} ${english?'unmatched':'个未匹配'}</button>` : '')
      : '没有匹配的模型'
    grid.innerHTML = visible.map(tile).join('')
    select(visible.find(row => row.key === (selected ?? view.actor)) || visible[0])
    reveal()
  }
  function update() {
    const current = rows ? provider.value : view.provider
    rows = catalog(summary, order, bindings, external, traits)
    for (const tab of panel.querySelectorAll('[data-scope]')) {
      tab.setAttribute('aria-pressed', String((tab.dataset.scope === 'external') === external))
    }
    const routes = external ? rows[0].options : rows.flatMap(row => row.models)
    const vendors = new Map(routes.map(m => [m.provider, m.label]))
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
    const select = detail.querySelector('#mc-standin')
    if (select) select.disabled = !!saving || select.options.length === 1
    const publish = detail.querySelector('[data-publish]')
    if (publish) {
      const row = rows.find(r => r.key === selected)
      publish.disabled = !!saving || !row?.standin && !row?.opened
    }
    for (const button of detail.querySelectorAll('[data-route],[data-grip]')) {
      button.disabled = !!saving
      if (button.dataset.route === saving || button.dataset.grip === saving) button.setAttribute('aria-busy','true')
      else button.removeAttribute('aria-busy')
    }
  }
  async function publish(actor, route, open, focus) {
    if (saving) return
    saving = actor
    lockControls()
    try {
      const result = await api('providers', {action:'set-public-character', actor, route, open,
        before:traits.publicCast?.[actor] ?? null})
      traits.publicCast = result.publicCast
      traits.tiers = result.tiers
      if (panel.isConnected) update()
    } catch (error) {
      if (selected === actor) {
        detail.querySelector('#mc-standin').value = traits.publicCast?.[actor]?.route || ''
        detail.querySelector('.mc-standin [role=alert]').textContent = error.message || '保存失败，请重试'
      }
    } finally {
      saving = null
      lockControls()
      if (selected === actor && document.activeElement === document.body) detail.querySelector(focus)?.focus({preventScroll:true})
    }
  }
  detail.onchange = async e => {
    const select = e.target
    if (select.id !== 'mc-standin' || saving) return
    const actor = select.dataset.actorKey
    if (external) return publish(actor, select.value, !!(traits.publicCast?.[actor]?.open && select.value), '#mc-standin')
    const before = bindings[actor] || ''
    saving = actor
    lockControls()
    try {
      await providers.setStandin(actor, select.value, before, bindings)
    } catch (err) {
      const current = detail.querySelector('#mc-standin')
      if (current?.dataset.actorKey === actor) {
        current.value = before
        current.closest('.mc-standin').querySelector('[role=alert]').textContent = err.message || '保存失败，请重试'
      }
    } finally {
      saving = null
      lockControls()
      if (actor === selected && document.activeElement === document.body) detail.querySelector('#mc-standin')?.focus({preventScroll:true})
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
    const toggle = e.target.closest('[data-publish]')
    if (toggle) {
      const actor = toggle.dataset.publish, entry = traits.publicCast[actor]
      return publish(actor, entry.route, !entry.open, '[data-publish]')
    }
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
