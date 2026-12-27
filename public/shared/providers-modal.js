import { confirmRemoveProvider } from './dialog.js'
import { brandSvg, matchModelBrand } from '/logos.js'
import { reasoningNote } from './thinking.js'
import { routingControls, limitButton, editLimits } from './router-settings.js'
import { providerSync, cachedModels, cacheModels } from './provider-sync.js'

const VENDORS = [
  { id: 'flyingrtx', name: 'FlyingRTX', hint: '统一聚合网关（推荐）' },
  { id: 'openai', name: 'OpenAI', hint: 'GPT / o 系列' },
  { id: 'anthropic', name: 'Anthropic', hint: 'Claude 系列' },
  { id: 'deepseek', name: 'DeepSeek', hint: 'DeepSeek V3 / R1' },
  { id: 'qwen', name: '通义千问', hint: 'DashScope' },
  { id: 'zhipu', name: '智谱 GLM', hint: 'BigModel' },
  { id: 'tencent', name: '腾讯混元', hint: 'TokenHub' },
  { id: 'gemini', name: 'Google Gemini', hint: 'Gemini API' },
  { id: 'siliconflow', name: '硅基流动', hint: 'SiliconFlow' },
  { id: 'openrouter', name: 'OpenRouter', hint: '多模型路由' },
]

// Keep the public price sheet off the lobby's initial request path.
async function showRouterPrices(root, quotes) {
  const labels = root.querySelectorAll('[data-router-price]')
  if (!labels.length && !quotes) return
  try {
    const { rateFor, setRouterPrices } = await import('./pricing.js')
    setRouterPrices(quotes)
    for (const el of labels) {
      const key = 'openrouter|' + el.dataset.routerPrice
      const rate = rateFor(key)
      if (!rate) {
        el.textContent = '按回执计费'
        continue
      }
      const [input, read, output] = rate.rates
      const extra = rate.request ? ' + $' + rate.request + '/次' : ''
      el.textContent = input || output || rate.request
        ? '输入 $' + input + ' · 输出 $' + output + ' / 百万' + extra
        : '免费'
      el.title = ['每百万 Token', '缓存读取 $' + read,
        rate.write != null && '缓存写入 $' + rate.write,
        rate.hour != null && '1 小时写入 $' + rate.hour,
        new Date(rate.asOf * 1000).toISOString().slice(0,10)].filter(Boolean).join(' · ')
    }
  } catch {
    for (const el of labels) el.textContent = '价格暂不可用'
  }
}

function modelCaption(provider, model, cls, title = model) {
  const name = `<span class="${cls}" title="${escHtml(title)}">${escHtml(model)}</span>`
  if (provider !== 'openrouter') return name
  return `<span class="router-caption">${name}<small data-router-price="${escHtml(model)}">单价加载中…</small></span>`
}

export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const MODEL_TAG_RE = /^(?:\d[\w.-]*|q\d[\w.-]*|fp\d+|bf\d+|int\d+|latest|free|beta|alpha|nitro|online|exacto|thinking|extended|floor|instruct|chat|base|it)$/i
const UPSTREAM_PREFIX_RE = /^[a-z]+(?:_[a-z0-9]+)*$/

export function shortModelName(label) {
  const s = String(label || '本地启发式').trim()
  const noPipe = s.includes('|') ? s.split('|').pop() : s
  const afterSlash = (noPipe.includes('/') ? noPipe.split('/').pop() : noPipe).trim()
  const colon = afterSlash.indexOf(':')
  if (colon <= 0) return afterSlash
  const left = afterSlash.slice(0, colon)
  const right = afterSlash.slice(colon + 1)
  if (UPSTREAM_PREFIX_RE.test(left) && right && !MODEL_TAG_RE.test(right)) {
    return right
  }
  return afterSlash
}

export function modelLogoSvg(label) {
  const key = matchModelBrand(label)
  return key ? brandSvg(key, `model-logo mark-${key}`) : providerIconSvg('other')
}

export function describeModel(key, models = {}, profiles = {}) {
  if (!key || key === 'local') {
    return {
      isLocal: true,
      provider: 'local',
      providerLabel: '本地引擎',
      source: '',
      model: '本地启发式引擎',
      icon: '⚡',
    }
  }
  const fullLabel = models?.[key] || key
  const bar = key.indexOf('|')
  const provider = bar > 0 ? key.slice(0, bar) : 'other'
  const rawModel = bar > 0 ? key.slice(bar + 1) : key
  const sep = provider === 'flyingrtx' ? rawModel.indexOf(':') : -1
  const source = sep > 0 ? rawModel.slice(0, sep) : ''
  const model = sep > 0 ? rawModel.slice(sep + 1) : rawModel
  const providerLabel =
    profiles?.[provider]?.label ||
    (String(fullLabel || '').includes(' / ') ? String(fullLabel).split(' / ')[0] : provider)
  return {
    isLocal: false,
    provider,
    providerLabel,
    source,
    model,
    icon: modelLogoSvg(model),
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

/**
 * Reusable Provider Settings modal shared by Hub, Tetris, and Tank.
 */
export function createProvidersModal({ onUpdate, gameLimit, limitNote, embedded = false, voicePanel } = {}) {
  const pageSize = 20
  let root = embedded ? document.createElement('section') : document.getElementById('shared-providers-modal')
  if (embedded) root.className = 'pm-embedded'
  if (!root) {
    root = document.createElement('div')
    root.id = 'shared-providers-modal'
    root.className = 'ar-modal'
    root.hidden = true
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-modal', 'true')
    root.setAttribute('aria-label', '模型中心')
    document.body.appendChild(root)
  }

  let profiles = {}
  let activeVendor = 'flyingrtx'
  let disposeVoice
  const drafts = Object.create(null)
  let catalogPrices

  function isLanVendor(id) {
    return id === 'lan' || String(id || '').startsWith('lan-')
  }

  function vendorList() {
    const keys = Object.keys(profiles || {})
    if (keys.length > 0) {
      return keys.map((id) => {
        const p = profiles[id] || {}
        return {
          id,
          name: p.label || p.name || id,
          url: p.url || '',
          hint: p.hint || '',
        }
      })
    }
    return VENDORS
  }

  function draftFor(v) {
    if (!drafts[v]) {
      const p = profiles[v] || {}
      const savedModels = [...(p.models || [])]
      const catalog = [...new Set([...savedModels, ...cachedModels(v), ...Object.keys(p.options || {})])]
      drafts[v] = {
        key: '',
        catalog,
        enabled: new Set(savedModels),
        options: Object.assign(Object.create(null), structuredClone(p.options || {})),
        routing: p.routing ?? 'price',
        newModel: '',
        filter: '',
        page: 1,
        enabledOnly: false,
        pending: '',
        message: '',
      }
    }
    return drafts[v]
  }

  const writes = providerSync((vendor, result, key) => {
    const d = drafts[vendor]
    if (result) {
      profiles = result.profiles
      if (!writes.saving(vendor)) {
        cacheModels(vendor, d.catalog)
        if (d.key === key) d.key = ''
        if (!d.pending) d.message = '已保存'
      }
    }
    const count = root.querySelector(`.pm-vendor-btn[data-key="${CSS.escape(vendor)}"] .pm-vendor-count`)
    if (count) count.textContent = writes.error(vendor) ? '!' : d.enabled.size || ''
    if (!root.hidden && activeVendor === vendor) {
      if (result && !writes.saving(vendor)) {
        // Keep the filter, paging, focus and scroll position during rapid edits.
        const input = root.querySelector('#sp-key')
        const hint = profiles[vendor]?.hint
        if (input && hint) {
          if (input.value === key) input.value = ''
          input.placeholder = `已保存 ${hint}，留空沿用`
          const pill = root.querySelector('.pm-pill')
          pill.classList.add('ok')
          pill.textContent = '已配置 ' + hint
        }
        for (const span of root.querySelectorAll('.pm-reasoning')) {
          const model = span.closest('tr').querySelector('[data-pm-mode]').dataset.pmMode
          const { mode, effort } = modelOptions(d, model)
          span.textContent = reasoningNote(profiles[vendor], model, mode, effort)
          span.hidden = !span.textContent
        }
      }
      updateStatus(d)
    }
    if (result) onUpdate?.(result.models, profiles)
  })

  function save() {
    const d = draftFor(activeVendor)
    const models = d.catalog.filter(m => d.enabled.has(m))
    const configured = new Set([...models, ...Object.keys(d.options)])
    writes.save({
      platform: activeVendor, key: d.key, models,
      options: Object.fromEntries([...configured].map(m => [m, modelOptions(d, m)])),
      ...(activeVendor === 'openrouter' ? { routing: d.routing } : {}),
    })
  }

  // The budget limits completion tokens, not the model's context window.
  // Match connections.options for new cloud entries, without migrating saved values.
  function modelOptions(d, model) {
    const lan = isLanVendor(activeVendor)
    const saved = d.options[model] || {}
    return {
      budget: Number(saved.budget ?? (lan ? 1024 : 4096)),
      mode: saved.mode || (lan ? 'off' : 'auto'),
      effort: saved.effort || 'low',
      ...(activeVendor === 'openrouter' ? { max_price: saved.max_price ?? {} } : {}),
    }
  }

  function updateCounts(d) {
    root.querySelector('#sp-filter').placeholder = `筛选全部 ${d.catalog.length} 个模型…`
    const button = root.querySelector('[data-pm=enabled]')
    button.textContent = `已启用 ${d.enabled.size}`
    button.setAttribute('aria-pressed', String(d.enabledOnly))
    const count = root.querySelector('.pm-vendor-btn.active .pm-vendor-count')
    count.textContent = writes.error(activeVendor) ? '!' : d.enabled.size || ''
  }

  function renderTableBody(resetScroll = true) {
    const tbody = root.querySelector('#sp-tbody')
    if (!tbody) return
    const d = draftFor(activeVendor)
    const isLan = isLanVendor(activeVendor)
    const q = (d.filter || '').trim().toLowerCase()
    // Saved models are first in the catalog. Keep the order stable while editing
    // so toggling one row never moves another model across a page boundary.
    const matches = d.catalog.filter((m) => (!d.enabledOnly || d.enabled.has(m)) && (!q || m.toLowerCase().includes(q)))
    const pages = Math.max(1, Math.ceil(matches.length / pageSize))
    d.page = Math.max(1, Math.min(pages, d.page))
    const start = (d.page - 1) * pageSize
    const rows = matches.slice(start, start + pageSize)
    updateCounts(d)
    root.querySelector('.pm-results').textContent = matches.length ? `${start + 1}–${start + rows.length} / ${matches.length}` : '0 / 0'
    const picker = root.querySelector('.pm-page')
    if (picker.options.length !== pages) {
      picker.replaceChildren(...Array.from({ length: pages }, (_, i) => new Option(`${i + 1} / ${pages}`, i + 1)))
    }
    picker.value = d.page
    picker.disabled = pages === 1
    root.querySelector('[data-pm=prev]').disabled = d.page === 1
    root.querySelector('[data-pm=next]').disabled = d.page === pages
    if (resetScroll) tbody.closest('.pm-table-scroll').scrollTop = 0
    const budgets = [256, 512, 1024, 2048, 4096, 8192, 16384].filter((x) => !isLan || x <= 4096)

    tbody.innerHTML = rows.length
      ? rows
          .map((m) => {
            const on = d.enabled.has(m)
            const { budget, mode, effort } = modelOptions(d, m)
            const note = isLan ? '' : reasoningNote(profiles[activeVendor], m, mode, effort)
            return `
              <tr class="${on ? 'pm-row-on' : 'pm-row-off'}">
                <td>
                  <button class="pm-toggle ${on ? 'on' : 'off'}" data-pm="toggle" data-model="${escHtml(m)}">${on ? '✓ 已启用' : '未启用'}</button>
                </td>
                <td>
                  <div class="pm-model-cell">
                    <span class="pm-model-logo">${modelLogoSvg(m)}</span>
                    ${modelCaption(activeVendor, m, 'pm-model-id')}
                    ${isLan ? '' : `<small class="pm-reasoning" style="flex:none;color:var(--gold,#f3c77c)" ${note ? '' : 'hidden'}>${escHtml(note)}</small>`}
                  </div>
                </td>
                <td>
                  <select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 单次输出上限（Token）" data-pm-budget="${escHtml(m)}">
                    ${budgets.map((b) => `<option value="${b}" ${budget === b ? 'selected' : ''}>${b}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 思考" data-pm-mode="${escHtml(m)}">
                    <option value="auto" ${mode === 'auto' ? 'selected' : ''}>自动</option>
                    <option value="on" ${mode === 'on' ? 'selected' : ''}>开启</option>
                    <option value="off" ${mode === 'off' ? 'selected' : ''}>关闭</option>
                  </select>
                </td>
                <td>
                  ${
                    isLan
                      ? '<span style="color:var(--dim);font-size:11px">—</span>'
                      : `<select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 思考强度" data-pm-effort="${escHtml(m)}">
                          <option value="low" ${effort === 'low' ? 'selected' : ''}>低</option>
                          <option value="medium" ${effort === 'medium' ? 'selected' : ''}>中</option>
                          <option value="high" ${effort === 'high' ? 'selected' : ''}>高</option>
                          ${effort === 'max' ? '<option value="max" selected>最高</option>' : ''}
                        </select>`
                  }
                </td>
                <td>
                  ${activeVendor === 'openrouter' ? limitButton(escHtml(m), d.options[m]?.max_price) : ''}
                  <button class="seat-mini-btn" data-pm="test" data-model="${escHtml(m)}" ${d.pending ? 'disabled' : ''}>测试</button>
                  <button class="seat-mini-btn" data-pm="del" data-model="${escHtml(m)}">删除</button>
                </td>
              </tr>`
          })
          .join('')
      : `<tr><td colspan="6" style="text-align:center;color:var(--dim);padding:28px 0">${d.catalog.length ? '无匹配模型' : '暂无模型，点击「拉取模型列表」或手动添加模型 ID'}</td></tr>`
    if (activeVendor === 'openrouter') {
      showRouterPrices(tbody, profiles.openrouter?.prices)
      // One local read on opening the catalog, never on polling or pagination.
      if (!catalogPrices) {
        catalogPrices = postJson('/api/providers', { platform: 'openrouter', action: 'prices' })
          .then(({ prices }) => showRouterPrices(root, prices))
          .catch(() => { catalogPrices = null })
      }
    }
  }

  root.addEventListener('change', ({ target }) => {
    const d = draftFor(activeVendor)
    if (target.matches('[data-router-strategy]')) {
      d.routing = target.value
      return save()
    }
    if (target.matches('.pm-page')) {
      d.page = Number(target.value)
      return renderTableBody()
    }
    const { pmBudget, pmMode, pmEffort } = target.dataset
    const model = pmBudget || pmMode || pmEffort
    if (!model) return
    const key = pmBudget ? 'budget' : pmMode ? 'mode' : 'effort'
    d.options[model] = { ...d.options[model], [key]: pmBudget ? Number(target.value) : target.value }
    const note = target.closest('tr')?.querySelector('.pm-reasoning')
    if (note) {
      const { mode, effort } = modelOptions(d, model)
      note.hidden = !reasoningNote(profiles[activeVendor], model, mode, effort)
    }
    save()
  })

  function updateStatus(d) {
    const status = root.querySelector('.pm-message')
    if (!status) return
    const saving = writes.saving(activeVendor)
    const error = writes.error(activeVendor)
    status.textContent = error ? '未保存 · ' + error : saving ? '正在保存…' : d.message
    if (saving || d.pending) status.insertAdjacentHTML('afterbegin', '<i class="ar-spinner" aria-hidden="true"></i>')
    status.classList.toggle('error', !!error || status.textContent.startsWith('错误'))
    root.querySelector('[data-pm=retry]').hidden = !error
    root.querySelectorAll('[data-pm=test]').forEach(b => b.disabled = saving || !!d.pending)
    root.querySelector('[data-pm=catalog]').disabled = !!d.pending
    root.querySelector('[data-pm=remove]').disabled = saving || !!d.pending || isLanVendor(activeVendor) || !profiles[activeVendor]?.hint
    root.querySelector('.pm-main').inert = d.pending === 'remove'
  }

  function render() {
    disposeVoice?.()
    disposeVoice = null
    const list = [...vendorList()]
    if (voicePanel) list.splice(1, 0, {id:'qwen-tts', name:'千问 TTS'})
    if (!list.some((v) => v.id === activeVendor)) activeVendor = list[0].id
    const sidebar = `<div class="pm-vendors">${list.map(v => `
      <button class="pm-vendor-btn ${v.id === activeVendor ? 'active' : ''}" data-pm="vendor" data-key="${escHtml(v.id)}">
        ${providerIconSvg(v.id)}
        <span>${escHtml(v.name)}</span>
        <span class="pm-vendor-count">${v.id === 'qwen-tts' ? '语音' : writes.error(v.id) ? '!' : (drafts[v.id]?.enabled.size ?? profiles[v.id]?.models?.length) || ''}</span>
      </button>`).join('')}</div>`
    if (activeVendor === 'qwen-tts' && voicePanel) {
      root.innerHTML = `<div class="ar-modal-card wide"><div class="pm-shell">${sidebar}
        <section class="pm-main oc-voice" aria-label="千问 TTS"></section></div></div>`
      disposeVoice = voicePanel(root.querySelector('.oc-voice'))
      revealVendor()
      return
    }
    const curProf = profiles[activeVendor] || {}
    const d = draftFor(activeVendor)
    const router = activeVendor === 'openrouter'
    const isLan = isLanVendor(activeVendor)
    const hasSaved = isLan || Boolean(curProf.hint)

    root.innerHTML = `
      <div class="ar-modal-card wide">
        ${embedded ? '' : `<div class="ar-modal-head">
          <h3>模型中心</h3>
          <button class="ar-modal-close" data-pm="close" aria-label="关闭">×</button>
        </div>`}
        <div class="pm-shell">
          ${sidebar}
          <div class="pm-main">
            <div>
              <strong style="font-size:14px">${escHtml(list.find((v) => v.id === activeVendor)?.name || activeVendor)}</strong>
              <span class="pm-pill ${hasSaved ? 'ok' : ''}">${isLan ? '局域网 · 免密' : curProf.hint ? `已配置 ${escHtml(curProf.hint)}` : '未配置'}</span>
              ${curProf.url ? `<div class="pm-url">${escHtml(curProf.url)}</div>` : ''}
            </div>
            <div class="pm-row">
              ${
                isLan
                  ? ''
                  : `<input class="ar-input" id="sp-key" type="password" style="flex:1" aria-label="API Key" autocomplete="new-password" placeholder="${curProf.hint ? `已保存 ${escHtml(curProf.hint)}，留空沿用` : '输入 API Key'}" />`
              }
              <button class="ar-btn" data-pm="catalog">${d.catalog.length ? '重新拉取' : '拉取模型列表'}</button>
            </div>
            ${router ? routingControls(d.routing) : ''}
            <div class="pm-row">
              <input class="ar-input" id="sp-filter" type="search" style="flex:1" aria-label="筛选模型" value="${escHtml(d.filter)}" />
              <input class="ar-input" id="sp-new" type="text" style="flex:1" placeholder="手动添加模型 ID（空格分隔）" value="${escHtml(d.newModel)}" />
              <button class="ar-btn" data-pm="add">添加</button>
            </div>
            <div class="pm-limit-note">自动优先使用所选强度，单次输出上限含推理 Token。${limitNote ? escHtml(limitNote) : ''}${gameLimit ? `自动或关闭思考时，默认上限 ${gameLimit} Token。` : ''}</div>
            <div class="pm-table-scroll">
              <table class="pm-models-table">
                <thead>
                  <tr>
                    <th style="width:${router ? 74 : 84}px">状态</th>
                    <th>模型 ID</th>
                    <th style="width:${router ? 82 : 86}px" title="单次请求允许生成的最大 Token 数，含推理">输出上限</th>
                    <th style="width:${router ? 70 : 76}px">思考</th>
                    <th style="width:68px">强度</th>
                    <th style="width:${router ? 138 : 98}px">操作</th>
                  </tr>
                </thead>
                <tbody id="sp-tbody"></tbody>
              </table>
            </div>
            <div class="pm-pager">
              <button data-pm="enabled" title="只看已启用模型"></button>
              <span class="pm-results" aria-live="polite"></span>
              <button data-pm="prev" aria-label="上一页">‹</button>
              <select class="pm-page" aria-label="模型页码"></select>
              <button data-pm="next" aria-label="下一页">›</button>
            </div>
          </div>
        </div>
        <div class="ar-modal-foot">
          <div class="pm-message" role="status"></div>
          <button class="ar-btn" data-pm="retry" hidden>重试</button>
          <button class="ar-btn danger" data-pm="remove">移除此提供商</button>
          ${embedded ? '' : '<button class="ar-btn" data-pm="close">关闭</button>'}
        </div>
      </div>
    `

    const keyInput = root.querySelector('#sp-key')
    const filterInput = root.querySelector('#sp-filter')
    const newInput = root.querySelector('#sp-new')
    if (keyInput) {
      keyInput.value = d.key
      keyInput.oninput = (e) => (d.key = e.target.value)
      keyInput.onchange = () => { if (d.key.trim()) save() }
      keyInput.onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); keyInput.blur() }
      }
    }
    if (filterInput) {
      filterInput.oninput = (e) => {
        d.filter = e.target.value
        d.page = 1
        renderTableBody()
      }
    }
    if (newInput) {
      newInput.oninput = (e) => (d.newModel = e.target.value)
      newInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          addModels()
        }
      }
    }
    renderTableBody()
    updateStatus(d)
    revealVendor()
  }

  // Only scroll the provider strip, never the page behind the dialog.
  function revealVendor() {
    const strip = root.querySelector('.pm-vendors')
    if (!strip) return
    const active = strip.querySelector('.active')
    const box = strip.getBoundingClientRect()
    const row = active.getBoundingClientRect()
    strip.scrollLeft += Math.min(0, row.left - box.left) + Math.max(0, row.right - box.right)
    strip.scrollTop += Math.min(0, row.top - box.top) + Math.max(0, row.bottom - box.bottom)
  }
  const resize = new ResizeObserver(revealVendor)

  function addModels() {
    const d = draftFor(activeVendor)
    const parts = [...new Set((d.newModel || '').split(/[\s,]+/).filter(Boolean))]
    if (!parts.length) return
    d.catalog = [...new Set([...parts, ...d.catalog])]
    for (const p of parts) d.enabled.add(p)
    d.newModel = ''
    d.page = 1
    d.filter = ''
    render()
    save()
  }

  async function request(action, model) {
    // A provider can still be loading after the user switches to another tab.
    const vendor = activeVendor
    const d = draftFor(vendor)
    if (d.pending) return
    if (action === 'remove' && !(await confirmRemoveProvider(profiles[vendor]?.label || vendor))) return
    const payload = { platform: vendor, action }
    if (action !== 'remove') payload.key = d.key
    if (vendor === 'openrouter' && action === 'test') payload.routing = d.routing
    if (action === 'test') {
      payload.model = model
      payload.options = { [model]: modelOptions(d, model) }
    }
    d.pending = action
    d.message = { catalog: '正在拉取模型列表…', test: `正在测试 ${model}…`, remove: '正在移除…' }[action]
    updateStatus(d)
    let refresh = false
    try {
      const send = () => postJson('/api/providers', payload)
      const res = await (action === 'remove' ? writes.enqueue(send) : send())
      if (action === 'test') {
        d.message = `模型 ${model} 连通正常`
      } else if (action === 'catalog') {
        const items = res.items || []
        if (vendor === 'openrouter' && res.prices) {
          profiles = { ...profiles, openrouter: { ...profiles.openrouter, prices: res.prices } }
          await showRouterPrices(root, res.prices)
        }
        d.catalog = [...new Set([...d.catalog, ...items])]
        cacheModels(vendor, d.catalog)
        d.message = `已获取 ${items.length} 个模型`
        refresh = true
      } else {
        profiles = res.profiles || profiles
        delete drafts[vendor]
        writes.clearError(vendor)
        draftFor(vendor).message = '已移除该提供商'
        refresh = true
        onUpdate?.(res.models || {}, profiles)
      }
    } catch (err) {
      d.message = `错误：${err.message}`
    } finally {
      d.pending = ''
      if (activeVendor === vendor && !root.hidden) {
        if (refresh) render()
        else updateStatus(d)
      }
    }
  }

  root.addEventListener('click', (e) => {
    if (e.target === root && !embedded) return close()
    const model = e.target.closest('[data-router-limit]')?.dataset.routerLimit
    if (model && activeVendor === 'openrouter') {
      const draft = draftFor(activeVendor)
      return editLimits(model, draft.options[model]?.max_price, limits => {
        draft.options[model] = { ...draft.options[model], max_price: limits }
        renderTableBody(false)
        save()
      })
    }
    const btn = e.target.closest('[data-pm]')
    if (!btn) return
    const act = btn.dataset.pm
    const d = draftFor(activeVendor)
    const m = btn.dataset.model
    if (act === 'close') {
      close()
    } else if (act === 'retry') {
      save()
    } else if (act === 'vendor') {
      if (activeVendor === btn.dataset.key) return
      activeVendor = btn.dataset.key
      render()
    } else if (act === 'prev' || act === 'next') {
      d.page += act === 'next' ? 1 : -1
      renderTableBody()
    } else if (act === 'enabled') {
      d.enabledOnly = !d.enabledOnly
      d.page = 1
      renderTableBody()
    } else if (act === 'add') {
      addModels()
    } else if (act === 'toggle') {
      const enabled = !d.enabled.has(m)
      if (enabled) d.enabled.add(m)
      else d.enabled.delete(m)
      save()
      if (d.enabledOnly) return renderTableBody(false)
      btn.textContent = enabled ? '✓ 已启用' : '未启用'
      btn.className = 'pm-toggle ' + (enabled ? 'on' : 'off')
      btn.closest('tr').className = enabled ? 'pm-row-on' : 'pm-row-off'
      updateCounts(d)
    } else if (act === 'del') {
      d.catalog = d.catalog.filter(x => x !== m)
      d.enabled.delete(m)
      delete d.options[m]
      renderTableBody(false)
      save()
    } else {
      request(act, m)
    }
  })

  function open(nextProfiles, vendor, parent) {
    catalogPrices = null
    if (nextProfiles) profiles = nextProfiles
    if (vendor) activeVendor = vendor
    if (embedded) parent.replaceChildren(root)
    root.hidden = false
    resize.observe(root)
    render()
  }

  function close() {
    root.querySelector('#sp-key')?.blur()
    for (const d of Object.values(drafts)) d.key = ''
    disposeVoice?.()
    disposeVoice = null
    resize.disconnect()
    root.hidden = true
    root.replaceChildren()
  }

  return { open, close, setProfiles(p) {
    profiles = p || {}
    if (p?.openrouter?.prices && Object.keys(p.openrouter.prices).length)
      showRouterPrices(root, p.openrouter.prices)
  } }
}

export function providerIconSvg(id) {
  const icons = {
    'qwen-tts': '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#72dec5" stroke-linecap="round" stroke-width="1.6" aria-hidden="true"><path d="M2 6v4m3-7v10M8 1v14m3-11v8m3-6v4"/></svg>',
    local:
      '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#9aa6b8" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.4"/><path d="M6.5 1.8V4M9.5 1.8V4M6.5 12v2.2M9.5 12v2.2M1.8 6.5H4M1.8 9.5H4M12 6.5h2.2M12 9.5h2.2" stroke-linecap="round"/></svg>',
    lan:
      '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#34d399" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.6" width="11.6" height="4.2" rx="1"/><rect x="2.2" y="9.2" width="11.6" height="4.2" rx="1"/><circle cx="5" cy="4.7" r=".7" fill="#34d399" stroke="none"/><circle cx="5" cy="11.3" r=".7" fill="#34d399" stroke="none"/></svg>',
    flyingrtx:
      '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#7cb7d9" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="8" cy="8" rx="6.2" ry="2.7" transform="rotate(-28 8 8)"/><path d="M8 2.2l1.2 4.1L13.3 8l-4.1 1.7L8 13.8 6.8 9.7 2.7 8l4.1-1.7Z" fill="#7cb7d9" fill-opacity=".28"/></svg>',
    tencent: brandSvg('tencentcloud', 'model-logo', '#38bdf8'),
    'tencent-intl': brandSvg('tencentcloud', 'model-logo', '#38bdf8'),
    tokenhub:
      '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#60a5fa" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.8l5.2 3v6.4L8 14.2l-5.2-3V4.8Z" fill="#60a5fa" fill-opacity=".2"/><circle cx="8" cy="8" r="1.9" fill="#93c5fd" stroke="none"/></svg>',
    bailian: brandSvg('alibabacloud', 'model-logo', '#fb923c'),
    'bailian-intl': brandSvg('alibabacloud', 'model-logo', '#fb923c'),
    openai: brandSvg('openai', 'model-logo', '#e5e7eb'),
    deepseek: brandSvg('deepseek', 'model-logo', '#60a5fa'),
    gemini: brandSvg('gemini', 'model-logo', '#60a5fa'),
    openrouter: brandSvg('openrouter', 'model-logo', '#a78bfa'),
  }
  if (icons[id]) return icons[id]
  if (String(id || '').startsWith('lan-')) return icons.lan
  const key = matchModelBrand(id || '') || id
  const svg = brandSvg(key, 'model-logo')
  if (svg) return svg
  return '<svg class="model-logo" viewBox="0 0 16 16" fill="none" stroke="#9aa6b8" stroke-width="1.35" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M2.6 8h10.8M8 2.4c1.6 1.6 2.4 3.5 2.4 5.6S9.6 12 8 13.6C6.4 12 5.6 10.1 5.6 8S6.4 4 8 2.4Z"/></svg>'
}

function groupModels(models, profiles) {
  const groups = [
    {
      id: 'local',
      label: '本地启发式',
      items: [
        {
          key: 'local',
          model: '本地启发式引擎',
          source: '',
          provider: 'local',
          providerLabel: '本地启发式',
        },
      ],
    },
  ]
  const byId = new Map([['local', groups[0]]])
  for (const [key, fullLabel] of Object.entries(models || {})) {
    if (key === 'local') continue
    const bar = key.indexOf('|')
    const provider = bar > 0 ? key.slice(0, bar) : 'other'
    const rawModel = bar > 0 ? key.slice(bar + 1) : key
    const sep = provider === 'flyingrtx' ? rawModel.indexOf(':') : -1
    const source = sep > 0 ? rawModel.slice(0, sep) : ''
    const model = sep > 0 ? rawModel.slice(sep + 1) : rawModel
    const providerLabel =
      profiles?.[provider]?.label ||
      (String(fullLabel || '').includes(' / ') ? String(fullLabel).split(' / ')[0] : provider)
    if (!byId.has(provider)) {
      const g = { id: provider, label: providerLabel, items: [] }
      byId.set(provider, g)
      groups.push(g)
    }
    byId.get(provider).items.push({ key, model, source, provider, providerLabel })
  }
  return groups
}

/**
 * Unified two-column Model Picker modal matching StarOrbit's design.
 */
export function createModelPicker() {
  let root = document.getElementById('shared-model-picker')
  if (!root) {
    root = document.createElement('div')
    root.id = 'shared-model-picker'
    root.className = 'ar-modal'
    root.hidden = true
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-modal', 'true')
    root.setAttribute('aria-label', '选择模型')
    document.body.appendChild(root)
  }

  let onPick = null
  let onPickAll = null
  let seatActions = []
  let onManage = null
  let groups = []
  let routerQuotes
  let activeProvider = 'local'
  let query = ''
  let selectedKey = ''
  let assignments = []
  let applyAllLabel = '应用到全部席位'
  let modalTitle = '选择模型'

  function filteredItems() {
    const group = groups.find((g) => g.id === activeProvider) || groups[0]
    const q = query.trim().toLowerCase()
    return (group?.items || []).filter(
      (x) =>
        !q ||
        `${x.source}:${x.model}`.toLowerCase().includes(q) ||
        x.providerLabel.toLowerCase().includes(q),
    )
  }

  function renderList() {
    const box = root.querySelector('.mp-list')
    if (!box) return
    const items = filteredItems()
    box.innerHTML = items.length
      ? items
          .map((x) => {
            const full = (x.source ? `${x.source}:` : '') + x.model
            const active = x.key === selectedKey
            const seats = assignments.filter(({ key }) => key === x.key)
            const check = '<span class="mp-check" aria-hidden="true">✓</span>'
            return `
              <button type="button" class="mp-m-btn${active ? ' active' : ''}${seats.length ? ' in-use' : ''}" data-mp="pick" data-key="${escHtml(x.key)}">
                <span class="mp-m-main">
                  ${x.provider === 'local' ? providerIconSvg('local') : modelLogoSvg(x.model)}
                  ${modelCaption(x.provider, x.model, 'mp-m-name', full)}
                  ${x.source ? `<span class="mp-source">${escHtml(x.source)}</span>` : ''}
                </span>
                ${seats.length ? `<span class="mp-seats">${seats.map(({ position, name, current }) =>
                  `<span class="mp-seat"${current ? ' aria-current="true"' : ''}>
                    ${current ? check : ''}<b>${escHtml(position)}</b> ${escHtml(name)}
                  </span>`
                ).join('')}</span>` : active ? check : ''}
              </button>`
          })
          .join('')
      : '<div class="mp-empty">无匹配模型</div>'
    if (activeProvider === 'openrouter') showRouterPrices(box, routerQuotes)
  }

  function render() {
    if (!groups.some((g) => g.id === activeProvider)) {
      activeProvider = groups[0]?.id || 'local'
    }
    root.innerHTML = `
      <div class="ar-modal-card mp-card" role="document">
        <div class="ar-modal-head">
          <h3>${escHtml(modalTitle)}</h3>
          <button type="button" class="ar-modal-close" data-mp="close" aria-label="关闭">×</button>
        </div>
        ${seatActions.length ? `<div class="mp-seat-actions">${seatActions.map(({ label }, i) =>
          `<button type="button" class="ar-btn" data-mp="seat" data-index="${i}">${escHtml(label)}</button>`
        ).join('')}</div>` : ''}
        <div class="mp-grid">
          <div class="mp-providers">
            ${groups
              .map(
                (g) => `
                <button type="button" class="mp-p-btn ${g.id === activeProvider ? 'active' : ''}" data-mp="provider" data-id="${escHtml(g.id)}">
                  ${providerIconSvg(g.id)}
                  <span class="mp-p-name">${escHtml(g.label)}</span>
                  <span class="mp-p-count">${g.items.length}</span>
                </button>`,
              )
              .join('')}
          </div>
          <div class="mp-models">
            <input class="ar-input mp-search" type="search" placeholder="筛选模型…" value="${escHtml(query)}" autocomplete="off" />
            <div class="mp-list"></div>
          </div>
        </div>
        ${
          onManage || onPickAll
            ? `
          <div class="mp-foot">
            <div>${onManage ? '<button type="button" class="mp-link" data-mp="manage">模型设置 · 添加更多 ›</button>' : ''}</div>
            <div>${onPickAll ? `<button type="button" class="ar-btn" data-mp="applyAll">${escHtml(applyAllLabel)}</button>` : ''}</div>
          </div>`
            : ''
        }
      </div>
    `
    const input = root.querySelector('.mp-search')
    if (input) {
      input.oninput = (e) => {
        query = e.target.value
        renderList()
      }
    }
    renderList()
  }

  function open({
    title = '选择参赛模型',
    models = {},
    profiles = {},
    current = '',
    assignments: nextAssignments = [],
    pick,
    pickAll = null,
    applyAllLabel: nextApplyLabel = '应用到全部席位',
    onManage: nextManage = null,
    seatActions: actions = [],
  }) {
    modalTitle = title
    onPick = pick
    onPickAll = pickAll
    seatActions = actions
    onManage = nextManage
    applyAllLabel = nextApplyLabel
    selectedKey = current || 'local'
    assignments = nextAssignments
    query = ''
    routerQuotes = profiles.openrouter?.prices
    groups = groupModels(models, profiles)
    const found = groups.find((g) => g.items.some((x) => x.key === selectedKey))
    activeProvider = found ? found.id : groups[0]?.id || 'local'
    render()
    root.hidden = false
    // Keep the current provider and model visible even in a horizontal mobile strip.
    root.querySelectorAll('.mp-p-btn.active, .mp-m-btn.active').forEach((item) => {
      item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }

  function close() {
    root.hidden = true
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) return close()
    const btn = e.target.closest('[data-mp]')
    if (!btn) return
    const act = btn.dataset.mp
    if (act === 'close') return close()
    if (act === 'seat') {
      close()
      return seatActions[Number(btn.dataset.index)]?.run()
    }
    if (act === 'provider') {
      activeProvider = btn.dataset.id
      root.querySelectorAll('.mp-p-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.id === activeProvider)
      })
      renderList()
      return
    }
    if (act === 'pick') {
      const key = btn.dataset.key
      selectedKey = key
      close()
      if (onPick) onPick(key)
      return
    }
    if (act === 'manage') {
      close()
      if (onManage) onManage()
      return
    }
    if (act === 'applyAll') {
      const key = selectedKey || filteredItems()[0]?.key || 'local'
      close()
      if (onPickAll) onPickAll(key)
    }
  })

  return { open, close }
}
