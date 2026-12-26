import { brandSvg, matchModelBrand } from '/logos.js'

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

export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function shortModelName(label) {
  const s = String(label || '本地启发式')
  const noPrefix = s.includes('/') ? s.split('/').pop() : s
  return noPrefix.includes(':') ? noPrefix.split(':').pop() : noPrefix
}

export function modelLogoSvg(label) {
  const key = matchModelBrand(label || '') || 'openai'
  return brandSvg(key, 'model-logo')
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
  const sep = rawModel.indexOf(':')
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
export function createProvidersModal({ onUpdate, gameLimit, autoLimit, limitNote } = {}) {
  let root = document.getElementById('shared-providers-modal')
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
  let drafts = {}
  let msg = ''
  let busy = false

  function isLanVendor(id) {
    return id === 'lan' || String(id || '').startsWith('lan-')
  }

  function loadCachedCatalog(v) {
    try {
      const raw = localStorage.getItem(`arena.pm.catalog.${v}`)
      const arr = raw ? JSON.parse(raw) : []
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : []
    } catch (e) {
      return []
    }
  }

  function saveCachedCatalog(v, items) {
    try {
      const unique = [...new Set((items || []).filter((x) => typeof x === 'string' && x.trim()))]
      localStorage.setItem(`arena.pm.catalog.${v}`, JSON.stringify(unique))
    } catch (e) {
      // ignore storage quota errors
    }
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
      const cached = loadCachedCatalog(v)
      const catalog = [...new Set([...savedModels, ...cached])]
      drafts[v] = {
        key: '',
        catalog,
        enabled: new Set(savedModels),
        options: structuredClone(p.options || {}),
        newModel: '',
        filter: '',
      }
    }
    return drafts[v]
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
    }
  }

  function renderTableBody() {
    const tbody = root.querySelector('#sp-tbody')
    if (!tbody) return
    const d = draftFor(activeVendor)
    const isLan = isLanVendor(activeVendor)
    const q = (d.filter || '').trim().toLowerCase()
    const rows = d.catalog
      .filter((m) => !q || m.toLowerCase().includes(q))
      .sort((a, b) => Number(d.enabled.has(b)) - Number(d.enabled.has(a)))
    const budgets = [256, 512, 1024, 2048, 4096, 8192, 16384].filter((x) => !isLan || x <= 4096)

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
                    <span class="pm-model-id">${escHtml(m)}</span>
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
                        </select>`
                  }
                </td>
                <td>
                  <button class="seat-mini-btn" data-pm="test" data-model="${escHtml(m)}" ${busy ? 'disabled' : ''}>测试</button>
                  <button class="seat-mini-btn" data-pm="del" data-model="${escHtml(m)}">删除</button>
                </td>
              </tr>`
          })
          .join('')
      : `<tr><td colspan="6" style="text-align:center;color:var(--dim);padding:28px 0">${d.catalog.length ? '无匹配模型' : '暂无模型，点击「拉取模型列表」或手动添加模型 ID'}</td></tr>`

    tbody.querySelectorAll('[data-pm-budget]').forEach((el) => {
      el.onchange = () => {
        const m = el.dataset.pmBudget
        d.options[m] = { ...(d.options[m] || {}), budget: Number(el.value) }
      }
    })
    tbody.querySelectorAll('[data-pm-mode]').forEach((el) => {
      el.onchange = () => {
        const m = el.dataset.pmMode
        d.options[m] = { ...(d.options[m] || {}), mode: el.value }
      }
    })
    tbody.querySelectorAll('[data-pm-effort]').forEach((el) => {
      el.onchange = () => {
        const m = el.dataset.pmEffort
        d.options[m] = { ...(d.options[m] || {}), effort: el.value }
      }
    })
  }

  function render() {
    const list = vendorList()
    if (!list.some((v) => v.id === activeVendor)) activeVendor = list[0].id
    const curProf = profiles[activeVendor] || {}
    const d = draftFor(activeVendor)
    const isLan = isLanVendor(activeVendor)
    const hasSaved = isLan || Boolean(curProf.hint)
    const savedCount = (v) => (profiles[v.id]?.models || []).length

    root.innerHTML = `
      <div class="ar-modal-card wide">
        <div class="ar-modal-head">
          <h3>模型中心</h3>
          <button class="ar-modal-close" data-pm="close" aria-label="关闭">×</button>
        </div>
        <div class="pm-shell">
          <div class="pm-vendors">
            ${list
              .map(
                (v) => `
              <button class="pm-vendor-btn ${v.id === activeVendor ? 'active' : ''}" data-pm="vendor" data-key="${escHtml(v.id)}">
                ${providerIconSvg(v.id)}
                <span>${escHtml(v.name)}</span>
                ${savedCount(v) ? `<span class="pm-vendor-count">${savedCount(v)}</span>` : ''}
              </button>`
              )
              .join('')}
          </div>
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
                  : `<input class="ar-input" id="sp-key" type="password" style="flex:1" placeholder="${curProf.hint ? `已保存 ${curProf.hint}，留空沿用` : '输入 API Key'}" value="${escHtml(d.key)}" />`
              }
              <button class="ar-btn" data-pm="catalog" ${busy ? 'disabled' : ''}>${d.catalog.length ? '重新拉取' : '拉取模型列表'}</button>
            </div>
            <div class="pm-row">
              <input class="ar-input" id="sp-filter" type="search" style="flex:1" placeholder="筛选模型（共 ${d.catalog.length} 个 / 已启用 ${d.enabled.size} 个）…" value="${escHtml(d.filter)}" />
              <input class="ar-input" id="sp-new" type="text" style="flex:1" placeholder="手动添加模型 ID（空格分隔）" value="${escHtml(d.newModel)}" />
              <button class="ar-btn" data-pm="add">添加</button>
            </div>
            <div class="pm-limit-note">单次输出上限含推理 Token。${limitNote ? escHtml(limitNote) : ''}${gameLimit ? `自动或关闭思考时，默认上限 ${gameLimit} Token。` : ''}${autoLimit ? `自动模式下，推理占满额度后下一回合上限为 ${autoLimit} Token。` : ''}</div>
            <div class="pm-table-scroll">
              <table class="pm-models-table">
                <thead>
                  <tr>
                    <th style="width:92px">状态</th>
                    <th>模型 ID</th>
                    <th style="width:94px" title="单次请求允许生成的最大 Token 数，含推理">输出上限</th>
                    <th style="width:84px">思考</th>
                    <th style="width:74px">强度</th>
                    <th style="width:104px">操作</th>
                  </tr>
                </thead>
                <tbody id="sp-tbody"></tbody>
              </table>
            </div>
            ${msg ? `<div style="font-size:12px;color:${msg.startsWith('错误') ? '#fca5a5' : '#6ee7b7'}">${escHtml(msg)}</div>` : ''}
          </div>
        </div>
        <div class="ar-modal-foot">
          <button class="ar-btn danger" data-pm="remove" ${isLan || !curProf.hint || busy ? 'disabled' : ''}>移除此提供商</button>
          <button class="ar-btn" data-pm="close">关闭</button>
          <button class="ar-btn primary" data-pm="save" ${busy ? 'disabled' : ''}>保存配置</button>
        </div>
      </div>
    `

    const keyInput = root.querySelector('#sp-key')
    const filterInput = root.querySelector('#sp-filter')
    const newInput = root.querySelector('#sp-new')
    if (keyInput) keyInput.oninput = (e) => (d.key = e.target.value)
    if (filterInput) {
      filterInput.oninput = (e) => {
        d.filter = e.target.value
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
  }

  function addModels() {
    const d = draftFor(activeVendor)
    const parts = (d.newModel || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    if (!parts.length) return
    for (const p of parts) {
      if (!d.catalog.includes(p)) d.catalog.unshift(p)
      d.enabled.add(p)
    }
    saveCachedCatalog(activeVendor, d.catalog)
    d.newModel = ''
    msg = `已添加并启用 ${parts.length} 个模型，点击保存生效`
    render()
  }

  root.addEventListener('click', async (e) => {
    if (e.target === root) {
      close()
      return
    }
    const btn = e.target.closest('[data-pm]')
    if (!btn) return
    const act = btn.dataset.pm
    const d = draftFor(activeVendor)
    if (act === 'close') {
      close()
    } else if (act === 'vendor') {
      activeVendor = btn.dataset.key
      msg = ''
      render()
    } else if (act === 'add') {
      addModels()
    } else if (act === 'toggle') {
      const m = btn.dataset.model
      if (d.enabled.has(m)) d.enabled.delete(m)
      else d.enabled.add(m)
      render()
    } else if (act === 'del') {
      const m = btn.dataset.model
      d.catalog = d.catalog.filter((x) => x !== m)
      d.enabled.delete(m)
      delete d.options[m]
      saveCachedCatalog(activeVendor, d.catalog)
      render()
    } else if (act === 'catalog') {
      busy = true
      msg = '正在拉取模型列表…'
      render()
      try {
        const res = await postJson('/api/providers', {
          platform: activeVendor,
          action: 'catalog',
          key: d.key,
        })
        const items = res.items || []
        const merged = [...new Set([...d.catalog, ...items])]
        d.catalog = merged
        saveCachedCatalog(activeVendor, merged)
        msg = `获取到 ${items.length} 个模型（已缓存，勾选启用后保存）`
      } catch (err) {
        msg = `错误：${err.message}`
      } finally {
        busy = false
        render()
      }
    } else if (act === 'test') {
      const m = btn.dataset.model
      busy = true
      msg = `正在测试 ${m}…`
      render()
      try {
        await postJson('/api/providers', {
          platform: activeVendor,
          action: 'test',
          key: d.key,
          model: m,
          options: { [m]: modelOptions(d, m) },
        })
        msg = `模型 ${m} 连通正常`
      } catch (err) {
        msg = `错误：${err.message}`
      } finally {
        busy = false
        render()
      }
    } else if (act === 'save') {
      const enabledModels = d.catalog.filter((m) => d.enabled.has(m))
      const cleanOpts = Object.fromEntries(enabledModels.map((m) => [m, modelOptions(d, m)]))
      busy = true
      msg = '正在保存…'
      render()
      try {
        const res = await postJson('/api/providers', {
          platform: activeVendor,
          action: 'save',
          key: d.key,
          models: enabledModels,
          options: cleanOpts,
        })
        profiles = res.profiles || profiles
        drafts[activeVendor] = null
        msg = '已保存，所有游戏即时同步'
        if (onUpdate) onUpdate(res.models || {}, profiles)
      } catch (err) {
        msg = `错误：${err.message}`
      } finally {
        busy = false
        render()
      }
    } else if (act === 'remove') {
      if (!confirm(`确定移除 ${activeVendor} 的配置吗？`)) return
      busy = true
      render()
      try {
        const res = await postJson('/api/providers', {
          platform: activeVendor,
          action: 'remove',
        })
        profiles = res.profiles || {}
        drafts[activeVendor] = null
        msg = '已移除该提供商'
        if (onUpdate) onUpdate(res.models || {}, profiles)
      } catch (err) {
        msg = `错误：${err.message}`
      } finally {
        busy = false
        render()
      }
    }
  })

  function open(nextProfiles, vendor) {
    if (nextProfiles) profiles = nextProfiles
    if (vendor) activeVendor = vendor
    msg = ''
    root.hidden = false
    render()
  }

  function close() {
    root.hidden = true
  }

  return { open, close, setProfiles: (p) => (profiles = p || {}) }
}

export function providerIconSvg(id) {
  const icons = {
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
          model: '本地启发式引擎（零延迟）',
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
    const sep = rawModel.indexOf(':')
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
  let onManage = null
  let groups = []
  let activeProvider = 'local'
  let query = ''
  let selectedKey = ''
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
            return `
              <button type="button" class="mp-m-btn ${active ? 'active' : ''}" data-mp="pick" data-key="${escHtml(x.key)}">
                <span class="mp-m-main">
                  ${x.provider === 'local' ? providerIconSvg('local') : modelLogoSvg(x.model)}
                  <span class="mp-m-name" title="${escHtml(full)}">${escHtml(x.model)}</span>
                  ${x.source ? `<span class="mp-source">${escHtml(x.source)}</span>` : ''}
                </span>
                ${active ? '<span class="mp-check" aria-hidden="true">✓</span>' : ''}
              </button>`
          })
          .join('')
      : '<div class="mp-empty">无匹配模型</div>'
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
    pick,
    pickAll = null,
    applyAllLabel: nextApplyLabel = '应用到全部席位',
    onManage: nextManage = null,
  }) {
    modalTitle = title
    onPick = pick
    onPickAll = pickAll
    onManage = nextManage
    applyAllLabel = nextApplyLabel
    selectedKey = current || 'local'
    query = ''
    groups = groupModels(models, profiles)
    const found = groups.find((g) => g.items.some((x) => x.key === selectedKey))
    activeProvider = found ? found.id : groups[0]?.id || 'local'
    render()
    root.hidden = false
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
