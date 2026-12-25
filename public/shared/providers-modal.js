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
      .map((k) => ({ id: k, name: profiles[k]?.name || k, hint: '自定义网关' }))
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

/**
 * Reusable Model Picker modal for assigning models to seats.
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

  function open({ title = '选择参赛模型', models = {}, current = '', pick }) {
    onPick = pick
    const entries = [['local', '本地启发式引擎 (零延迟)'], ...Object.entries(models).filter(([k]) => k !== 'local')]
    root.innerHTML = `
      <div class="ar-modal-card">
        <div class="ar-modal-head">
          <h3>${escHtml(title)}</h3>
          <button class="ar-modal-close" data-mp="close" aria-label="关闭">×</button>
        </div>
        <div class="ar-modal-body">
          <div class="picker-grid">
            ${entries
              .map(([key, label]) => {
                const selected = key === current
                const isLocal = key === 'local'
                const vendor = key.includes('|') ? key.split('|')[0] : isLocal ? '本地引擎' : '环境模型'
                return `
                  <button class="picker-item ${selected ? 'selected' : ''}" data-mp="pick" data-key="${escHtml(key)}">
                    ${isLocal ? '⚡' : modelLogoSvg(label)}
                    <div class="picker-item-meta">
                      <strong>${escHtml(shortModelName(label))}</strong>
                      <span>${escHtml(vendor)}</span>
                    </div>
                  </button>`
              })
              .join('')}
          </div>
        </div>
      </div>
    `
    root.hidden = false
  }

  function close() {
    root.hidden = true
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) return close()
    const btn = e.target.closest('[data-mp]')
    if (!btn) return
    if (btn.dataset.mp === 'close') return close()
    if (btn.dataset.mp === 'pick') {
      const key = btn.dataset.key
      close()
      if (onPick) onPick(key)
    }
  })

  return { open, close }
}
