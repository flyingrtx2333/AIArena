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
  return brandSvg(key, 16)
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
export function createProvidersModal({ onUpdate } = {}) {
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

  function vendorList() {
    const known = new Set(VENDORS.map((v) => v.id))
    const extra = Object.keys(profiles)
      .filter((k) => !known.has(k))
      .map((k) => ({ id: k, name: profiles[k]?.label || profiles[k]?.name || k, hint: profiles[k]?.hint === '免密' ? '局域网 · 免密' : '自定义网关' }))
    return [...VENDORS, ...extra]
  }

  function draftFor(v) {
    if (!drafts[v]) {
      const p = profiles[v] || {}
      drafts[v] = {
        key: '',
        models: [...(p.models || [])],
        options: structuredClone(p.options || {}),
        newModel: '',
      }
    }
    return drafts[v]
  }

  function render() {
    const list = vendorList()
    if (!list.some((v) => v.id === activeVendor)) activeVendor = list[0].id
    const curProf = profiles[activeVendor] || {}
    const d = draftFor(activeVendor)
    const savedCount = (v) => (profiles[v.id]?.models || []).length

    root.innerHTML = `
      <div class="ar-modal-card wide">
        <div class="ar-modal-head">
          <h3>模型中心 · 全平台共享提供商配置</h3>
          <button class="ar-modal-close" data-pm="close" aria-label="关闭">×</button>
        </div>
        <div class="pm-shell">
          <div class="pm-vendors">
            ${list
              .map(
                (v) => `
              <button class="pm-vendor-btn ${v.id === activeVendor ? 'active' : ''}" data-pm="vendor" data-key="${escHtml(v.id)}">
                ${brandSvg(matchModelBrand(v.id) || 'openai', 16)}
                <span>${escHtml(v.name)}</span>
                ${savedCount(v) ? `<span class="pm-vendor-count">${savedCount(v)}</span>` : ''}
              </button>`
              )
              .join('')}
          </div>
          <div class="pm-main">
            <div>
              <strong style="font-size:14px">${escHtml(list.find((v) => v.id === activeVendor)?.name || activeVendor)}</strong>
              <span style="font-size:11px;color:var(--muted);margin-left:8px">${curProf.saved ? `已配置密钥 ${escHtml(curProf.mask || '')}` : '尚未保存密钥'}</span>
            </div>
            <div class="pm-row">
              <input class="ar-input" id="sp-key" type="password" style="flex:1" placeholder="${curProf.saved ? '留空沿用已保存密钥' : '输入 API Key'}" value="${escHtml(d.key)}" />
              <button class="ar-btn" data-pm="catalog" ${busy ? 'disabled' : ''}>拉取模型列表</button>
            </div>
            <div class="pm-row">
              <input class="ar-input" id="sp-new" type="text" style="flex:1" placeholder="输入模型 ID（支持空格分隔批量添加）" value="${escHtml(d.newModel)}" />
              <button class="ar-btn" data-pm="add">添加</button>
            </div>
            <div style="overflow-x:auto;flex:1">
              <table class="pm-models-table">
                <thead>
                  <tr>
                    <th style="width:74px">状态</th>
                    <th>模型 ID</th>
                    <th style="width:120px">思考模式</th>
                    <th style="width:100px">思考强度</th>
                    <th style="width:110px">操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    d.models.length
                      ? d.models
                          .map((m, idx) => {
                            const opt = d.options[m] || {}
                            const enabled = opt.enabled !== false
                            const mode = opt.mode || 'auto'
                            const effort = opt.effort || 'low'
                            return `
                              <tr>
                                <td>
                                  <button class="pm-toggle ${enabled ? 'on' : 'off'}" data-pm="toggle" data-model="${escHtml(m)}">${enabled ? '启用' : '禁用'}</button>
                                </td>
                                <td style="font-family:var(--mono);font-size:11.5px;word-break:break-all">${escHtml(m)}</td>
                                <td>
                                  <select class="ar-select" style="height:26px;font-size:11px" data-pm-mode="${escHtml(m)}">
                                    <option value="auto" ${mode === 'auto' ? 'selected' : ''}>自动</option>
                                    <option value="on" ${mode === 'on' ? 'selected' : ''}>开启</option>
                                    <option value="off" ${mode === 'off' ? 'selected' : ''}>关闭</option>
                                  </select>
                                </td>
                                <td>
                                  <select class="ar-select" style="height:26px;font-size:11px" data-pm-effort="${escHtml(m)}">
                                    <option value="low" ${effort === 'low' ? 'selected' : ''}>低</option>
                                    <option value="medium" ${effort === 'medium' ? 'selected' : ''}>中</option>
                                    <option value="high" ${effort === 'high' ? 'selected' : ''}>高</option>
                                  </select>
                                </td>
                                <td>
                                  <button class="seat-mini-btn" data-pm="test" data-model="${escHtml(m)}" ${busy ? 'disabled' : ''}>测试</button>
                                  <button class="seat-mini-btn" data-pm="del" data-idx="${idx}">删除</button>
                                </td>
                              </tr>`
                          })
                          .join('')
                      : `<tr><td colspan="5" style="text-align:center;color:var(--dim);padding:28px 0">暂无模型，点击「拉取模型列表」或手动添加模型 ID</td></tr>`
                  }
                </tbody>
              </table>
            </div>
            ${msg ? `<div style="font-size:12px;color:${msg.startsWith('错误') ? '#fca5a5' : '#6ee7b7'}">${escHtml(msg)}</div>` : ''}
          </div>
        </div>
        <div class="ar-modal-foot">
          <button class="ar-btn danger" data-pm="remove" ${!curProf.saved || busy ? 'disabled' : ''}>移除此提供商</button>
          <button class="ar-btn" data-pm="close">关闭</button>
          <button class="ar-btn primary" data-pm="save" ${busy ? 'disabled' : ''}>保存配置</button>
        </div>
      </div>
    `

    const keyInput = root.querySelector('#sp-key')
    const newInput = root.querySelector('#sp-new')
    if (keyInput) keyInput.oninput = (e) => (d.key = e.target.value)
    if (newInput) {
      newInput.oninput = (e) => (d.newModel = e.target.value)
      newInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          addModels()
        }
      }
    }
    root.querySelectorAll('[data-pm-mode]').forEach((el) => {
      el.onchange = () => {
        const m = el.dataset.pmMode
        d.options[m] = { ...(d.options[m] || {}), mode: el.value }
      }
    })
    root.querySelectorAll('[data-pm-effort]').forEach((el) => {
      el.onchange = () => {
        const m = el.dataset.pmEffort
        d.options[m] = { ...(d.options[m] || {}), effort: el.value }
      }
    })
  }

  function addModels() {
    const d = draftFor(activeVendor)
    const parts = (d.newModel || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    if (!parts.length) return
    for (const p of parts) {
      if (!d.models.includes(p)) d.models.push(p)
    }
    d.newModel = ''
    msg = `已添加 ${parts.length} 个模型，点击保存生效`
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
      const cur = d.options[m]?.enabled !== false
      d.options[m] = { ...(d.options[m] || {}), enabled: !cur }
      render()
    } else if (act === 'del') {
      const idx = Number(btn.dataset.idx)
      const [removed] = d.models.splice(idx, 1)
      delete d.options[removed]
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
        for (const id of items) {
          if (!d.models.includes(id)) {
            d.models.push(id)
            d.options[id] = { ...(d.options[id] || {}), enabled: true }
          }
        }
        msg = `获取到 ${items.length} 个模型`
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
          options: d.options,
        })
        msg = `模型 ${m} 连通正常`
      } catch (err) {
        msg = `错误：${err.message}`
      } finally {
        busy = false
        render()
      }
    } else if (act === 'save') {
      busy = true
      msg = '正在保存…'
      render()
      try {
        const res = await postJson('/api/providers', {
          platform: activeVendor,
          action: 'save',
          key: d.key,
          models: d.models,
          options: d.options,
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

function providerIconSvg(id) {
  if (id === 'local') {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/></svg>'
  }
  if (id === 'lan' || String(id || '').startsWith('lan-')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r="1"/><circle cx="7" cy="17" r="1"/></svg>'
  }
  const key = matchModelBrand(id || '') || id
  return brandSvg(key, 16)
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
