import { escHtml, shortModelName, upstreamSource, upstreamVendors } from './model-text.js'
import { characters, family, routeKey, standIn } from './model-names.js'
import { bindDialogKeys, confirmRemoveProvider } from './dialog.js'
import { english, t } from './locale.js'
import { offerLabel } from './credits.js'
import { BRAND_META, brandSvg, matchModelBrand } from '/logos.js'
import { routingControls, limitButton, editLimits, providerButton, editProviders } from './router-settings.js'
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

function hasCloudPricing(provider) {
  return Boolean(
    provider &&
    provider !== 'local' &&
    !/^lan(-|$)/.test(provider) &&
    provider !== 'qwen-tts' &&
    provider !== 'workbuddy'
  )
}

// Keep the public price sheet off the lobby's initial request path.
export async function showModelPrices(root, quotes, fallback = '') {
  const labels = root.querySelectorAll('[data-model-price]')
  if (!labels.length && !quotes) return
  try {
    const { rateFor, setRouterPrices, reviewed, unitPrice, specialPrice } = await import('./pricing.js')
    if (quotes) setRouterPrices(quotes)
    const now = Date.now() / 1000
    const en = document.documentElement.lang === 'en'
    for (const el of labels) {
      const key = el.dataset.modelPrice
      const isRouter = key.startsWith('openrouter|')
      const rate = isRouter ? rateFor(key) : rateFor(key, now, 0)
      if (!rate) {
        const sheet = /^(openai|gemini)\|/.test(key)
        el.textContent = isRouter ? '按回执计费' : sheet
          ? specialPrice(key, now, en) || (en ? 'Price unverified' : '单价待核实')
          : fallback
        el.hidden = !el.textContent
        el.removeAttribute('title')
        continue
      }
      const unit = rate.currency === 'CNY' ? '¥' : '$'
      const [input, read, output] = rate.rates.map(n => unitPrice(n, unit))
      const extra = rate.request ? ' + ' + unit + rate.request + (en ? '/request' : '/次') : ''
      const tier = en ? ({高峰:'peak', 空闲:'off-peak', 分时:'time-based', 限时五折:'50% off', 长上下文:'long context', 参考价:'estimate'})[rate.tier] : rate.tier
      const price = (en ? `In ${input} · Out ${output}` : `输入 ${input} · 输出 ${output}`) + ' / 1M Token'
      el.textContent = rate.rates.some(n => n > 0) || rate.request ? price + extra + (tier ? ' · ' + tier : '') : '免费'
      const stamp = rate.asOf ? new Date(rate.asOf * 1000).toISOString().slice(0, 10) : reviewed
      el.title = [
        isRouter ? '' : rate.name,
        rate.reference && (en ? 'Estimated from ' : '参考 ') + rate.reference,
        price,
        (en ? 'Cache read ' : '缓存读取 ') + read,
        rate.write != null && (en ? 'Cache write ' : '缓存写入 ') + unitPrice(rate.write, unit),
        rate.hour != null && (en ? '1h write ' : '1 小时写入 ') + unitPrice(rate.hour, unit),
        stamp,
      ].filter(Boolean).join(' · ')
      el.hidden = false
    }
  } catch {
    for (const el of labels) {
      if (fallback || el.dataset.modelPrice?.startsWith('openrouter|')) {
        el.textContent = '价格暂不可用'
        el.hidden = false
      }
    }
  }
}

function modelCaption(provider, model, cls, title = model, priceId = model) {
  const name = `<span class="${cls}" title="${escHtml(title)}">${escHtml(model)}</span>`
  if (!hasCloudPricing(provider)) return name
  const key = `${provider}|${priceId}`
  if (provider === 'openrouter') {
    return `<span class="router-caption">${name}<small data-model-price="${escHtml(key)}" data-router-price="${escHtml(priceId)}">单价加载中…</small></span>`
  }
  return `<span class="router-caption">${name}<small data-model-price="${escHtml(key)}" hidden></small></span>`
}

export { escHtml, shortModelName }

// The site's text connectivity test cannot verify image input. Keep catalog
// declarations scoped to the provider and its complete upstream model ID.
function cachedInputs(vendor) {
  try { return JSON.parse(localStorage.getItem('arena.pm.inputs.' + vendor)) || {} }
  catch { return {} }
}

function inputBadges(types, configured, check) {
  const labels = english
    ? { text:'Text', image:'Vision', audio:'Audio', video:'Video', file:'File' }
    : { text:'文本', image:'视觉', audio:'音频', video:'视频', file:'文件' }
  const tested = check && check.status !== 'catalog'
  if (tested || !types) types = check?.inputs
  if (check?.status === 'verified') labels.image = english ? 'Vision verified' : '视觉已实测'
  const known = Object.keys(labels).filter(k => Array.isArray(types) && types.includes(k))
  const title = tested
    ? check.date + (english ? ' · Image reading test' : ' · 随机数字读图测试')
    : known.length
    ? (english ? 'Inputs listed by this provider' : '该平台模型目录声明的输入能力')
    : (english ? 'No input details from this provider' : '暂无该平台的输入能力声明')
  let tags = known.map(k => `<span data-input="${k}">${labels[k]}</span>`).join('')
  const failure = {
    image_error: english ? 'Image failed · 503' : '图片请求失败 · 503',
    offline: english ? 'Offline' : '连接失败',
    rate: english ? 'Rate limited · 429' : '限流 · 429',
    unavailable: english ? 'Unavailable · 503' : '通道不可用 · 503',
  }[check?.status]
  if (failure) {
    tags += `<span data-input="failed">${escHtml(failure)}</span>`
  } else if (!tags) {
    tags = configured
      ? `<span>${english ? 'Text API' : '文本接入'}</span><span data-input="unknown">${english ? 'Vision unconfirmed' : '视觉待确认'}</span>`
      : `<span data-input="unknown">${english ? 'Inputs unknown' : '输入待确认'}</span>`
  }
  return `<span class="pm-inputs" title="${escHtml(title)}">${tags}</span>`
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
  key = routeKey(key)
  const bar = key.indexOf('|')
  const provider = bar > 0 ? key.slice(0, bar) : 'other'
  const rawModel = bar > 0 ? key.slice(bar + 1) : key
  const source = provider === 'flyingrtx' ? upstreamSource(rawModel) : ''
  const model = source ? rawModel.slice(source.length + 1) : rawModel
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

async function postJson(url, body, signal) {
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

export async function probeProvider(payload) {
  const start = performance.now()
  const elapsed = () => ((performance.now() - start) / 1000).toFixed(2)
  try {
    const res = await postJson('/api/providers', payload, AbortSignal.timeout(90000))
    if (!res.ok) throw Error('模型测试失败')
    return { result: `✓ ${elapsed()} s` }
  } catch (err) {
    return { error: err.message || '模型测试失败', elapsed: elapsed() }
  }
}

export async function probeBatch(models, probe, update) {
  let done = 0, failed = 0
  const progress = () => update(english
    ? `Tested ${done}/${models.length} · Passed ${done - failed} · Failed ${failed}`
    : `已测 ${done}/${models.length} · 成功 ${done - failed} · 失败 ${failed}`)
  progress()
  await Promise.all(models.map(async model => {
    const receipt = await probe(model)
    done++
    if (receipt.error) failed++
    progress()
  }))
}

// Keep keyboard shortcuts and tab navigation in the topmost dialog, including
// when the picker hands off to provider settings above an open match draft.
function isolateDialog(root, close) {
  root.classList.add('mp-overlay')
  root.addEventListener('cancel', e => { e.preventDefault(); close() })
  bindDialogKeys(root, close)
}

export function createProvidersModal({ onUpdate, gameLimit, limitNote, embedded = false, voicePanel } = {}) {
  const pageSize = 20
  let root = embedded ? document.createElement('section') : document.getElementById('shared-providers-modal')
  if (embedded) root.className = 'pm-embedded'
  if (!root) {
    root = document.createElement('dialog')
    root.id = 'shared-providers-modal'
    root.className = 'ar-modal'
    root.hidden = true
    root.setAttribute('aria-label', '模型中心')
    document.body.appendChild(root)
  }
  if (!embedded) isolateDialog(root, close)

  let trigger
  let profiles = {}
  let activeVendor = 'flyingrtx'
  let disposeVoice
  const drafts = Object.create(null)
  const tests = new Map()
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
        inputs: embedded ? cachedInputs(v) : {},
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

  function sortEnabledFirst(d) {
    const enabled = []
    const disabled = []
    for (const m of d.catalog) {
      if (d.enabled.has(m)) enabled.push(m)
      else disabled.push(m)
    }
    d.catalog = [...enabled, ...disabled]
  }

  function modelInputs(d, model) {
    return inputBadges(d.inputs[model], d.enabled.has(model) || Object.hasOwn(d.options, model),
      profiles[activeVendor]?.inputChecks?.[model])
  }

  const writes = providerSync((vendor, result, key) => {
    const d = drafts[vendor]
    if (result) {
      profiles = result.profiles
      if (!writes.saving(vendor)) {
        cacheModels(vendor, [...d.catalog.filter(m => d.enabled.has(m)), ...d.catalog.filter(m => !d.enabled.has(m))])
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
      budget: Number(saved.budget ?? (lan ? 1024 : 0)),
      mode: saved.mode || (lan ? 'off' : 'on'),
      effort: saved.effort || 'low',
      ...(activeVendor === 'openrouter' ? { max_price: saved.max_price ?? {}, provider: saved.provider ?? {} } : {}),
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
    const budgets = [0, 256, 512, 1024, 2048, 4096, 8192, 16384].filter(x => !isLan || (x > 0 && x <= 4096))

    tbody.innerHTML = rows.length
      ? rows
          .map((m) => {
            const on = d.enabled.has(m)
            const { budget, mode, effort } = modelOptions(d, m)
            return `
              <tr class="${on ? 'pm-row-on' : 'pm-row-off'}">
                <td>
                  <button class="pm-toggle ${on ? 'on' : 'off'}" data-pm="toggle" data-model="${escHtml(m)}">${on ? '✓ 已启用' : '未启用'}</button>
                </td>
                <td>
                  <div class="pm-model-cell">
                    <span class="pm-model-logo">${modelLogoSvg(m)}</span>
                    ${modelCaption(activeVendor, m, 'pm-model-id')}
                    ${activeVendor === 'openrouter' ? providerButton(escHtml(m), d.options[m]?.provider) : ''}
                    ${embedded ? modelInputs(d, m) : ''}
                    <small class="pm-probe" role="status" hidden></small>
                  </div>
                </td>
                <td>
                  <select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 单次输出上限（Token）" data-pm-budget="${escHtml(m)}">
                    ${budgets.map((b) => `<option value="${b}" ${budget === b ? 'selected' : ''}>${b || (english ? 'Provider' : '平台默认')}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 思考" data-pm-mode="${escHtml(m)}">
                    <option value="on" ${mode === 'on' ? 'selected' : ''}>开启</option>
                    <option value="off" ${mode === 'off' ? 'selected' : ''}>关闭</option>
                  </select>
                </td>
                <td>
                  ${
                    isLan
                      ? '<span style="color:var(--dim);font-size:11px">—</span>'
                      : `<select class="ar-select" style="height:26px;font-size:11px" aria-label="${escHtml(m)} 思考强度" data-pm-effort="${escHtml(m)}" ${mode === 'off' ? 'disabled hidden' : ''}>
                          <option value="low" ${effort === 'low' ? 'selected' : ''}>低</option>
                          <option value="medium" ${effort === 'medium' ? 'selected' : ''}>中</option>
                          <option value="high" ${effort === 'high' ? 'selected' : ''}>高</option>
                          <option value="max" ${effort === 'max' ? 'selected' : ''}>最高</option>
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
    updateTestButtons(d)
    if (hasCloudPricing(activeVendor)) {
      showModelPrices(tbody, activeVendor === 'openrouter' ? profiles.openrouter?.prices : undefined)
      // One local read on opening the catalog, never on polling or pagination.
      if (activeVendor === 'openrouter' && !catalogPrices) {
        catalogPrices = postJson('/api/providers', { platform: 'openrouter', action: 'prices' })
          .then(({ prices }) => showModelPrices(root, prices))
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
    if (pmMode) {
      const effort = target.closest('tr').querySelector('[data-pm-effort]')
      if (effort) effort.disabled = effort.hidden = target.value === 'off'
    }
    save()
  })

  function updateTestButtons(d) {
    const locked = writes.saving(activeVendor) || !!d.pending
    const batch = root.querySelector('[data-pm=test-enabled]')
    if (!batch) return
    const retry = root.querySelector('[data-pm=test-failed]')
    const failures = failedModels(activeVendor, d).length
    batch.textContent = (english ? 'Test enabled' : '测试已启用') + ' (' + d.enabled.size + ')'
    batch.disabled = locked || !!writes.error(activeVendor) || !d.enabled.size
    retry.hidden = !failures || d.pending === 'batch'
    retry.disabled = batch.disabled
    retry.textContent = (english ? 'Retry failed' : '重试失败项') + ' (' + failures + ')'
    for (const button of root.querySelectorAll('[data-pm=test]')) {
      const receipt = tests.get(activeVendor + '|' + button.dataset.model)
      const pending = receipt?.pending
      const note = button.closest('tr').querySelector('.pm-probe')
      note.hidden = !receipt || !!pending
      note.classList.toggle('oc-red', !!receipt?.error)
      note.textContent = receipt?.error ? `${receipt.error} · ${receipt.elapsed} s` : receipt?.result || ''
      button.disabled = locked || !!pending
      button.textContent = pending ? (english ? 'Testing…' : '测试中…') : t('测试')
    }
  }

  function updateStatus(d) {
    const status = root.querySelector('.pm-message')
    if (!status) return
    const saving = writes.saving(activeVendor)
    const error = writes.error(activeVendor)
    status.textContent = error ? '未保存 · ' + error : saving ? '正在保存…' : d.message
    if (saving || d.pending) status.insertAdjacentHTML('afterbegin', '<i class="ar-spinner" aria-hidden="true"></i>')
    status.classList.toggle('error', !!error || status.textContent.startsWith('错误'))
    root.querySelector('[data-pm=retry]').hidden = !error
    updateTestButtons(d)
    root.querySelector('[data-pm=catalog]').disabled = !!d.pending
    root.querySelector('[data-pm=remove]').disabled = saving || !!d.pending || isLanVendor(activeVendor) || !profiles[activeVendor]?.hint
    root.querySelector('.pm-main').inert = d.pending === 'remove'
  }

  function render() {
    disposeVoice?.()
    disposeVoice = null
    const list = [...vendorList()]
    if (voicePanel) list.splice(1, 0, {id:'qwen-tts', name:'VoxCPM2'})
    if (!list.some((v) => v.id === activeVendor)) activeVendor = list[0].id
    const sidebar = `<div class="pm-vendors">${list.map(v => `
      <button class="pm-vendor-btn ${v.id === activeVendor ? 'active' : ''}" data-pm="vendor" data-key="${escHtml(v.id)}">
        ${providerIconSvg(v.id)}
        <span>${escHtml(v.name)}</span>
        <span class="pm-vendor-count">${v.id === 'qwen-tts' ? '语音' : writes.error(v.id) ? '!' : (drafts[v.id]?.enabled.size ?? profiles[v.id]?.models?.length) || ''}</span>
      </button>`).join('')}</div>`
    if (activeVendor === 'qwen-tts' && voicePanel) {
      root.innerHTML = `<div class="ar-modal-card wide"><div class="pm-shell">${sidebar}
        <section class="pm-main oc-voice" aria-label="VoxCPM2"></section></div></div>`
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
            ${embedded ? `<details class="pm-connection" ${d.connectionOpen ?? !hasSaved ? 'open' : ''}><summary>` : '<div>'}
              <strong style="font-size:14px">${escHtml(list.find((v) => v.id === activeVendor)?.name || activeVendor)}</strong>
              <span class="pm-pill ${hasSaved ? 'ok' : ''}">${isLan ? '局域网 · 免密' : curProf.hint ? `已配置 ${escHtml(curProf.hint)}` : '未配置'}</span>
              ${embedded ? `<span>${english ? 'Channel settings' : '渠道配置'}</span></summary>` : ''}
              ${curProf.url ? `<div class="pm-url">${escHtml(curProf.url)}</div>` : ''}
            ${embedded ? '' : '</div>'}
            <div class="pm-row">
              ${
                isLan
                  ? ''
                  : `<input class="ar-input" id="sp-key" type="password" style="flex:1" aria-label="API Key" autocomplete="new-password" placeholder="${curProf.hint ? `已保存 ${escHtml(curProf.hint)}，留空沿用` : '输入 API Key'}" />`
              }
              <button class="ar-btn" data-pm="catalog">${d.catalog.length ? '重新拉取' : '拉取模型列表'}</button>
            </div>
            ${router ? routingControls(d.routing) : ''}
            ${embedded ? '</details>' : ''}
            <div class="pm-row">
              <input class="ar-input" id="sp-filter" type="search" style="flex:1" aria-label="筛选模型" value="${escHtml(d.filter)}" />
              <input class="ar-input" id="sp-new" type="text" style="flex:1" placeholder="手动添加模型 ID（空格分隔）" value="${escHtml(d.newModel)}" />
              <button class="ar-btn" data-pm="add">添加</button>
            </div>
            <div class="pm-probes">
              <button type="button" class="ar-btn" data-pm="test-enabled" title="${english ? 'Tests every enabled model for this provider. Usage may be billed.' : '测试当前提供商全部已启用模型，可能产生费用'}"></button>
              <button type="button" class="ar-btn" data-pm="test-failed" hidden></button>
              <div class="pm-limit-note">单次输出上限含推理 Token。${limitNote ? escHtml(limitNote) : ''}${gameLimit ? `关闭思考时，默认上限 ${gameLimit} Token。` : ''}</div>
            </div>
            <div class="pm-table-scroll">
              <table class="pm-models-table">
                <thead>
                  <tr>
                    <th style="width:${router ? 74 : 84}px">状态</th>
                    <th>${embedded ? (english ? 'Model ID · Inputs' : '模型 ID · 输入能力') : '模型 ID'}</th>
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

    if (embedded) {
      const connection = root.querySelector('.pm-connection')
      connection.ontoggle = () => { d.connectionOpen = connection.open }
    }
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
        sortEnabledFirst(d)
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
    if (!embedded && root.open && !root.contains(document.activeElement)) {
      root.querySelector('.pm-vendor-btn.active')?.focus({preventScroll:true})
    }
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
    sortEnabledFirst(d)
    d.newModel = ''
    d.page = 1
    d.filter = ''
    render()
    save()
  }

  function failedModels(vendor, d) {
    return [...d.enabled].filter(model => tests.get(vendor + '|' + model)?.error)
  }

  function probe(vendor, d, model) {
    return testModel(vendor, model, {
      action: 'test', platform: vendor, key: d.key, model, options: { [model]: modelOptions(d, model) },
      ...(vendor === 'openrouter' ? { routing: d.routing } : {}),
    })
  }

  async function testEnabled(retry) {
    const vendor = activeVendor
    const d = draftFor(vendor)
    if (d.pending || writes.saving(vendor) || writes.error(vendor)) return
    // Snapshot the whole provider, independent of filters, pagination and later edits.
    const models = retry ? failedModels(vendor, d) : [...d.enabled]
    if (!models.length) return
    d.pending = 'batch'
    try {
      await probeBatch(models, model => probe(vendor, d, model), message => {
        d.message = message
        if (!root.hidden && activeVendor === vendor) updateStatus(d)
      })
    } finally {
      d.pending = ''
      if (!root.hidden && activeVendor === vendor) updateStatus(d)
    }
  }

  async function request(action, model) {
    // A provider can still be loading after the user switches to another tab.
    const vendor = activeVendor
    const d = draftFor(vendor)
    if (d.pending) return
    if (action === 'remove' && !(await confirmRemoveProvider(profiles[vendor]?.label || vendor))) return
    const payload = { platform: vendor, action }
    if (action !== 'remove') payload.key = d.key
    d.pending = action
    d.message = { catalog: '正在拉取模型列表…', test: `正在测试 ${model}…`, remove: '正在移除…' }[action]
    updateStatus(d)
    let refresh = false
    try {
      const send = () => action === 'test' ? probe(vendor, d, model) : postJson('/api/providers', payload)
      const res = await (action === 'remove' ? writes.enqueue(send) : send())
      if (action === 'test') {
        if (res.error) throw Error(res.error)
        d.message = `模型 ${model} 连通正常`
      } else if (action === 'catalog') {
        const items = res.items || []
        if (embedded) {
          d.inputs = res.inputs || {}
          try { localStorage.setItem('arena.pm.inputs.' + vendor, JSON.stringify(d.inputs)) }
          catch { /* The current view still has the catalog. */ }
        }
        if (vendor === 'openrouter' && res.prices) {
          profiles = { ...profiles, openrouter: { ...profiles.openrouter, prices: res.prices } }
          await showModelPrices(root, res.prices)
        }
        d.catalog = [...new Set([...d.catalog, ...items])]
        sortEnabledFirst(d)
        d.page = 1
        cacheModels(vendor, d.catalog)
        d.message = `已获取 ${items.length} 个模型`
        refresh = true
      } else {
        profiles = res.profiles || profiles
        try { localStorage.removeItem('arena.pm.inputs.' + vendor) } catch {}
        for (const m of d.catalog) tests.delete(vendor + '|' + m)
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
    const routed = e.target.closest('[data-router-provider]')?.dataset.routerProvider
    if (routed && activeVendor === 'openrouter') {
      const draft = draftFor(activeVendor)
      return editProviders(routed, draft.options[routed]?.provider, provider => {
        draft.options[routed] = { ...draft.options[routed], provider }
        renderTableBody(false)
        save()
      })
    }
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
    } else if (act === 'test-enabled' || act === 'test-failed') {
      testEnabled(act === 'test-failed')
    } else if (act === 'retry') {
      save()
    } else if (act === 'vendor') {
      if (activeVendor === btn.dataset.key) return
      activeVendor = btn.dataset.key
      const next = draftFor(activeVendor)
      sortEnabledFirst(next)
      next.page = 1
      render()
    } else if (act === 'prev' || act === 'next') {
      d.page += act === 'next' ? 1 : -1
      renderTableBody()
    } else if (act === 'enabled') {
      d.enabledOnly = !d.enabledOnly
      sortEnabledFirst(d)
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
      const row = btn.closest('tr')
      row.className = enabled ? 'pm-row-on' : 'pm-row-off'
      if (embedded) row.querySelector('.pm-inputs').outerHTML = modelInputs(d, m)
      updateCounts(d)
    } else if (act === 'del') {
      d.catalog = d.catalog.filter(x => x !== m)
      d.enabled.delete(m)
      delete d.options[m]
      tests.delete(activeVendor + '|' + m)
      renderTableBody(false)
      save()
    } else {
      request(act, m)
    }
  })

  function open(nextProfiles, vendor, parent, model) {
    catalogPrices = null
    if (nextProfiles) profiles = nextProfiles
    if (vendor) activeVendor = vendor
    if (model) Object.assign(draftFor(activeVendor), {filter:model, enabledOnly:false, page:1})
    const current = draftFor(activeVendor)
    sortEnabledFirst(current)
    if (vendor || !embedded) current.page = 1
    if (embedded) parent.replaceChildren(root)
    else if (!root.open) trigger = document.activeElement
    root.hidden = false
    resize.observe(root)
    render()
    if (!embedded && !root.open) root.showModal()
  }

  function close() {
    root.querySelector('#sp-key')?.blur()
    for (const d of Object.values(drafts)) d.key = ''
    disposeVoice?.()
    disposeVoice = null
    resize.disconnect()
    if (!embedded) {
      root.close()
      // A saved configuration may have replaced the original seat element.
      const seat = trigger?.dataset.pickSeat || trigger?.dataset.pick
      if (seat && !trigger.isConnected) {
        const id = CSS.escape(seat)
        document.querySelector(`#new-modal [data-pick-seat="${id}"], #new-modal [data-pick="${id}"]`)?.focus({preventScroll:true})
      }
      trigger = null
    }
    root.hidden = true
    root.replaceChildren()
  }

  // Use the same queue as the provider editor. Its cached draft can survive
  // switching between tabs, so refresh the saved fields before opening it again.
  function setEnabled(platform, model, enabled) {
    return writes.enqueue(async () => {
      const res = await postJson('/api/providers', { action:'set-enabled', platform, model, enabled }, AbortSignal.timeout(15000))
      const saved = res.profiles?.[platform]
      if (!res.models || !saved || saved.models.includes(model) !== enabled) throw Error('未能确认配置已保存')
      profiles = res.profiles
      delete drafts[platform]
      writes.clearError(platform)
      onUpdate?.(res.models, profiles)
    })
  }

  function setPriority(before, ordered) {
    return writes.enqueue(async () => {
      const res = await postJson('/api/providers', {action:'set-priority', before, ordered}, AbortSignal.timeout(15000))
      const saved = Object.keys(res.models || {}).filter(key => ordered.includes(key))
      if (!res.profiles || ordered.some((key, i) => key !== saved[i])) throw Error('未能确认配置已保存')
      profiles = res.profiles
      onUpdate?.(res.models, profiles)
    })
  }

  function setStandin(actor, route, before, bindings) {
    return writes.enqueue(async () => {
      const res = await postJson('/api/providers', {action:'set-standin', actor, route, before}, AbortSignal.timeout(15000))
      if (!res.profiles || !res.models || (route && !Object.hasOwn(res.models, actor + '@' + route))) {
        throw Error('未能确认配置已保存')
      }
      bindings[actor] = route
      profiles = res.profiles
      onUpdate?.(res.models, profiles)
    })
  }

  // The editor and character panel share one in-flight request per route.
  // Only explicit editor tests supply draft settings. Store receipts, never payloads.
  function testModel(platform, model, payload = {action:'test', platform, model}) {
    const route = platform + '|' + model
    const current = tests.get(route)
    if (current?.pending) return current.pending
    const pending = writes.settled().then(() => probeProvider(payload)).then(receipt => {
      tests.set(route, receipt)
      if (!root.hidden && activeVendor === platform) updateTestButtons(draftFor(platform))
      return receipt
    })
    tests.set(route, {pending})
    if (!root.hidden && activeVendor === platform) updateTestButtons(draftFor(platform))
    return pending
  }

  return { open, close, setEnabled, setPriority, setStandin, testModel, testState: route => tests.get(route), settled: writes.settled, setProfiles(p) {
    profiles = p || {}
    if (p?.openrouter?.prices && Object.keys(p.openrouter.prices).length)
      showModelPrices(root, p.openrouter.prices)
  } }
}

export function providerIconSvg(id) {
  if (id === 'workbuddy') return '<img class="model-logo" src="/logos/workbuddy.svg" alt="">'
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

// Only strip known catalog namespaces. Versions, :free, quantization and
// arbitrary organization names are part of the model's identity.
const namespaces = /^(?:models|openai|anthropic|deepseek|google|xiaomi|tencent|qwen|nvidia|z-ai|moonshotai|minimax|bytedance-seed)\/(?=[^/]+$)/
const searchKey = value => value.toLowerCase().replace(/[\s._:/-]/g, '')
export { searchKey as pickerSearchKey }

export function pickerIdentity(key, model, localName) {
  const local = key === 'local'
  const name = local ? localName : model.replace(namespaces, '')
  const actor = standIn(key)
  const brand = local ? '' : actor || matchModelBrand(name)
  const label = local ? '本地' : brand === 'mimo' ? '小米 MiMo' : characters[brand]?.publicName || BRAND_META[brand]?.label || '其他'
  return { name, brand, label, actor }
}

// Both pickers share the portrait rows. The caller decides which routes are
// distinct choices and whether a version is a button or a checkbox.
export function pickerSeries(items, option) {
  const groups = new Map()
  for (const item of items) {
    const group = item.brand || item.label
    if (!groups.has(group)) groups.set(group, [])
    if (standIn(item.key)) groups.get(group).unshift(item)
    else groups.get(group).push(item)
  }
  return [...groups.values()].map(group => {
    const {brand, label, provider} = group[0]
    const icon = brand ? brandSvg(brand, 'model-logo') : providerIconSvg(provider)
    return `<section class="mp-series" aria-label="${escHtml(label)}">
      <div class="mp-identity">
        <span class="mp-face">${brand ? `<img alt="" src="/shared/actors/faces/${brand}.webp">` : icon}</span>
        <strong>${brand ? icon : ''}${escHtml(label)}</strong>
      </div>
      <div class="mp-versions">${group.map(option).join('')}</div>
    </section>`
  }).join('')
}

function pickerChoices(models, profiles, current, localName, assignments, owner = false, offers, pro) {
  const choices = new Map()
  const counts = new Map()
  const keys = Object.keys(models).filter(key => key !== 'local')
  if (owner && localName) keys.unshift('local')
  for (const key of keys) {
    const local = key === 'local'
    if (!owner) {
      // Only server-issued public actor IDs may become selectable. A route
      // visible in an old replay or cached game status isn't an offer.
      const offer = offers?.[key]
      if (!offer || !characters[key]?.publicName || offer.brand !== key) continue
      const label = characters[key].publicName
      const caption = offerLabel(offer)
      choices.set(key, { key, locked: offer.pro && !pro, provider: 'other',
        name:label, caption, brand:key, label, keys:[key],
        applyLabel: label,
        search:[key, label, ...assignments.filter(s => s.key === key).flatMap(s => [s.name,s.position])] })
      continue
    }
    const { provider, providerLabel, source, model } = describeModel(key, models, profiles)
    const route = { key, provider, providerLabel, source, model }
    const { name, brand, label, actor } = pickerIdentity(key, model, localName)
    const id = local || actor ? key : 'model:' + name
    if (!choices.has(id)) {
      const caption = local ? t(name) : name.split('/').pop() || name
      if (!actor) counts.set(caption, (counts.get(caption) || 0) + 1)
      choices.set(id, {...route, name, caption, brand, label, keys:[], search:[label, brand, name, t(label)]})
    }
    const item = choices.get(id)
    item.keys.push(key)
    item.search.push(key, providerLabel, upstreamVendors.get(source)?.[1], actor && (english ? 'stand-in' : '代演'))
    if (!local) item.search.push(family(key))
    for (const seat of assignments) {
      if (seat.key === key) item.search.push(seat.name, seat.position)
    }
    // Keep an existing seat on its exact route. New picks follow the server's
    // enabled order, independent of client sorting and the search term.
    if (key === current) Object.assign(item, route)
  }
  // Keep the namespace visible when two distinct choices share a short ID.
  for (const item of choices.values()) {
    if (owner && counts.get(item.caption) > 1) item.caption = item.name
    item.search = item.search.filter(Boolean).map(searchKey).join('\n')
  }
  return [...choices.values()]
}

function pickerProvider({ provider, providerLabel, source }) {
  if (provider === 'local') return ''
  const [logo, upstream] = upstreamVendors.get(source) || []
  const route = [t(providerLabel), t(upstream || source)].filter(Boolean).join(' → ')
  const label = escHtml(t('提供商') + ' · ' + route)
  return `<span class="mp-provider" role="img" aria-label="${label}" title="${label}">
    ${providerIconSvg(provider)}${logo ? providerIconSvg(logo) : ''}
  </span>`
}

export function createModelPicker(rootId = 'shared-model-picker') {
  let root = document.getElementById(rootId)
  if (!root) {
    root = document.createElement('dialog')
    root.id = rootId
    root.className = 'ar-modal'
    root.hidden = true
    document.body.appendChild(root)
  }
  isolateDialog(root, close)

  let onPick, onPickAll, seatActions, onManage, items, selectedKey, assignments, routerQuotes, restoreFocus, isOwner = false

  function option(x) {
    const active = x.key === selectedKey
    const seats = assignments.filter(({key}) => x.keys.includes(key))
    const check = '<span class="mp-check" aria-hidden="true">✓</span>'
    const bar = x.key.indexOf('|')
    const priceId = bar > 0 ? x.key.slice(bar + 1) : x.model
    const main = isOwner
      ? `${pickerProvider(x)}
        ${modelCaption(x.provider, standIn(x.key) ? (english ? 'Via ' : '代演 · ') + x.caption : x.caption, 'mp-m-name', routeKey(x.key), priceId)}`
      : `<span class="mp-identity">
          <span class="mp-face"><img alt="" src="/shared/actors/faces/${x.brand}.webp"></span>
          <span class="mp-actor-label">
            <strong>${escHtml(x.label)}</strong>
            ${x.caption ? `<span class="mp-m-name">${escHtml(x.caption)}</span>` : ''}
          </span>
        </span>`
    return `<button type="button" class="mp-m-btn${active ? ' active' : ''}${seats.length ? ' in-use' : ''}"
        data-mp="pick" ${x.locked ? 'disabled' : ''} data-key="${escHtml(x.key)}" aria-pressed="${active}">
      <span class="mp-m-main">
        ${main}
        ${active && !seats.some(s => s.current) ? check : ''}
      </span>
      ${seats.length ? `<span class="mp-seats">${seats.map(({ position, name = '', current }) =>
        `<span class="mp-seat"${current ? ' aria-current="true"' : ''}>
          ${current ? check : ''}<b>${escHtml(position)}</b> ${escHtml(name)}
        </span>`
      ).join('')}</span>` : ''}
    </button>`
  }

  function renderList(query = '') {
    const box = root.querySelector('.mp-list')
    const q = searchKey(query)
    const visible = /^\d+号$/.test(q)
      ? items.filter(item => assignments.some(s => item.keys.includes(s.key) && searchKey(String(s.position)) === q))
      : items.filter(item => !q || item.search.includes(q))
    root.querySelector('.mp-count').textContent = q ? visible.length + ' / ' + items.length : items.length
    const empty = !isOwner && !items.length ? (english ? 'No AI characters available' : '暂无开放的 AI 形象') : '无匹配模型'
    box.classList.toggle('mp-actors', !isOwner)
    box.innerHTML = !visible.length ? `<div class="mp-empty">${empty}</div>`
      : isOwner ? pickerSeries(visible, option) : visible.map(option).join('')
    const applyAll = root.querySelector('[data-mp=applyAll]')
    if (applyAll) {
      // Never apply an invisible seat's old choice after a search.
      const target = visible.length === 1 ? visible[0] : visible.find(item => item.key === selectedKey)
      applyAll.disabled = !target || Boolean(target.locked)
      applyAll.dataset.choice = target?.key || ''
      applyAll.textContent = target ? applyAll.dataset.label + ' · ' + (target.applyLabel || target.caption) : applyAll.dataset.label
    }
    box.scrollTop = 0
    if (isOwner && visible.some(x => hasCloudPricing(x.provider))) {
      return showModelPrices(box, routerQuotes)
    }
  }

  function open({
    title = '选择参赛模型',
    models = {},
    profiles = {},
    current = '',
    localName = '本地启发式引擎',
    offers = null, pro = false,
    assignments: nextAssignments = [],
    pick,
    pickAll = null,
    applyAllLabel = '应用到全部席位',
    returnFocus = null,
    onManage: nextManage = null,
    seatActions: actions = [],
    owner = false,
  }) {
    const trigger = document.activeElement
    restoreFocus = returnFocus || (() => trigger)
    isOwner = Boolean(owner)
    onPick = pick
    onPickAll = pickAll
    seatActions = actions
    onManage = isOwner ? nextManage : null
    assignments = nextAssignments
    routerQuotes = isOwner ? profiles?.openrouter?.prices : null
    items = pickerChoices(models, isOwner ? profiles : {}, current, localName, assignments, isOwner, offers, pro)
    const searchLabel = escHtml(t(isOwner ? '搜索形象或模型' : '搜索形象'))
    selectedKey = items.find(x => x.key === current)?.key || (!current ? items.find(x => !x.locked)?.key : '')
    root.setAttribute('aria-label', title)
    root.innerHTML = `
      <div class="ar-modal-card mp-card${isOwner ? '' : ' mp-player'}" role="document">
        <div class="ar-modal-head">
          <h3>${escHtml(title)}</h3>
          <button type="button" class="ar-modal-close" data-mp="close" aria-label="关闭">×</button>
        </div>
        ${seatActions.length ? `<div class="mp-seat-actions">${seatActions.map(({ label }, i) =>
          `<button type="button" class="ar-btn" data-mp="seat" data-index="${i}">${escHtml(label)}</button>`
        ).join('')}</div>` : ''}
        <div class="mp-models">
          <label class="mp-filter">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
            <input class="mp-search" type="search" placeholder="${searchLabel}" aria-label="${searchLabel}" autocomplete="off">
            <span class="mp-count" aria-live="polite"></span>
          </label>
          <div class="mp-list"></div>
        </div>
        ${onManage || onPickAll ? `<div class="mp-foot">
          ${onManage ? '<button type="button" class="mp-link" data-mp="manage">模型设置 ›</button>' : ''}
          ${onPickAll ? `<button type="button" class="ar-btn" data-mp="applyAll" data-label="${escHtml(t(applyAllLabel))}"></button>` : ''}
        </div>` : ''}
      </div>`
    const input = root.querySelector('.mp-search')
    const list = root.querySelector('.mp-list')
    let interacted = false
    const stopPositioning = () => { interacted = true }
    input.oninput = () => { stopPositioning(); renderList(input.value) }
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      list.closest('.mp-card').addEventListener(type, stopPositioning, { once:true, passive:true })
    }
    const pricingReady = renderList()
    const selected = root.querySelector('.mp-m-btn.active')
    const initial = matchMedia('(pointer:fine)').matches ? input : selected || root.querySelector('[data-mp=close]')
    initial.autofocus = true
    root.hidden = false
    root.showModal()
    // Reserve the initial list height while filtering. Prices can change row
    // heights after opening, but must never pull a browsing user back.
    function position() {
      if (interacted || !list.isConnected || !root.open) return
      list.style.height = ''
      list.style.height = list.scrollHeight + 'px'
      selected?.scrollIntoView({block:'center'})
    }
    position()
    pricingReady?.then(position)
  }

  function close() {
    if (root.hidden) return
    root.close()
    root.hidden = true
    restoreFocus()?.focus({preventScroll:true})
  }

  root.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented) return
    if (e.target.matches('.mp-search')) {
      if (e.key === 'ArrowDown') root.querySelector('.mp-m-btn')?.focus()
      if (e.key === 'Enter' && root.querySelectorAll('.mp-m-btn').length === 1) {
        e.preventDefault()
        root.querySelector('.mp-m-btn').click()
      }
    }
  })
  root.addEventListener('click', async e => {
    if (e.target === root) return close()
    const btn = e.target.closest('[data-mp]')
    if (!btn) return
    if (btn.dataset.mp === 'pick') {
      const list = btn.closest('.mp-list')
      list.inert = true
      try {
        const result = await onPick?.(btn.dataset.key)
        if (list.isConnected && result !== false) close()
      } finally {
        list.inert = false
      }
      return
    }
    if (btn.dataset.mp === 'applyAll') {
      if (!btn.disabled && btn.dataset.choice) {
        onPickAll(btn.dataset.choice)
        close()
      }
      return
    }
    close()
    switch (btn.dataset.mp) {
      case 'seat': return seatActions[Number(btn.dataset.index)]?.run()
      case 'manage': return onManage?.()
    }
  })

  return { open, close }
}
