// Separate, uncached owner route. No prompt or raw response travels with the replay.
import { escHtml as esc } from '/shared/providers-modal.js'
import { phases } from './notebooks.js'

const endpoint = '/api/games/mafia/traces?'
const json = value => JSON.stringify(value,null,2)
const phaseName = key => key === 'debrief' ? '赛后讨论' : phases[key] || key
const views = {prompt:'提示词',reasoning:'推理',reply:'返回结果',request:'请求体'}

async function get(query, signal) {
  const res = await fetch(endpoint + query,{cache:'no-store', signal})
  if (!res.ok) throw new Error(res.status === 403 ? '仅站长可查看' : '读取调用记录失败')
  return res.json()
}

function content({request, response}, tab, row) {
  if (tab === 'prompt') {
    const {messages,...options} = request
    return [...messages.map(m => [m.role.toUpperCase(), typeof m.content === 'string' ? m.content : json(m)]),
      ['工具与请求参数',json(options)]]
  }
  if (tab === 'request') return [['请求体',json(request)]]
  if (!response) return [['未收到有效回复',row.error || '没有响应内容']]
  if (tab === 'reasoning') {
    const m = response.choices?.[0]?.message || {}
    const details = Array.isArray(m.reasoning_details) ? m.reasoning_details : []
    const text = m.reasoning_content || m.reasoning || m.thinking ||
      details.map(d=>d?.text || d?.summary).filter(Boolean).join('\n')
    const tokens = response.usage?.completion_tokens_details?.reasoning_tokens
    return [['模型返回的推理'+(tokens != null ? ' · '+tokens+' tokens' : ''),
      text ? typeof text === 'string' ? text : json(text) : '本次接口未返回可读的推理内容']]
  }
  return [['返回结果',json(response)]]
}

export function traceBrowser(panel, syncTabs) {
  const tab = panel.querySelector('[data-report-tab=traces]')
  const pane = panel.querySelector('#report-traces')
  let session, listing, detail, match
  function clear() {
    session?.abort()
    listing?.abort()
    detail?.abort()
    pane.replaceChildren()
    tab.hidden = true
    panel.classList.remove('has-traces')
    match = null
    syncTabs()
  }
  panel.addEventListener('close',clear)
  window.addEventListener('pagehide',clear)
  async function prepare(view, faces) {
    clear()
    const id = view.replayId || view.match.id
    if (!Number.isSafeInteger(id) || !id) return
    session = new AbortController()
    const {signal} = session
    try {
      if (!(await get('access=1',signal)).available || signal.aborted) return
      match = {id, faces, names:view.match.names}
      tab.hidden = false
      panel.classList.add('has-traces')
      syncTabs()
    } catch { /* Do not expose a diagnostic tab without server confirmation. */ }
  }
  async function open() {
    if (!match) return
    const {id, faces, names} = match
    listing?.abort()
    listing = new AbortController()
    const {signal} = listing
    const query = 'id='+id
    detail?.abort()
    pane.textContent = '读取中…'
    let calls
    try {
      calls = (await get(query,signal)).calls
    } catch (err) {
      if (!signal.aborted) pane.textContent = err.message
      return
    }
    if (signal.aborted) return
    if (!calls.length) {
      pane.textContent = '本局没有保存 API 调用详情'
      return
    }
    const options = (field, name) => [...new Set(calls.map(c => c[field]))].map(key =>
      '<option value="'+esc(key)+'">'+esc(name(key))+'</option>').join('')
    pane.innerHTML = `<div class="trace-filter">
      <select aria-label="按玩家筛选"><option value="">全部玩家</option>${options('seat',s=>names[s])}</select>
      <select aria-label="按阶段筛选"><option value="">全部阶段</option>${options('phase',phaseName)}</select>
      <small></small><button>刷新</button></div>
      <div class="trace-list"></div>
      <div class="trace-view">
        <nav>${Object.entries(views).map(([key,t])=>'<button data-view="'+key+'">'+t+'</button>').join('')}</nav>
        <div class="trace-body" translate="no"></div>
      </div>`
    const [player, phase] = pane.querySelectorAll('select')
    const list = pane.querySelector('.trace-list'), body = pane.querySelector('.trace-body')
    const buttons = [...pane.querySelectorAll('nav button')]
    let active = 'prompt', selected, data
    function draw() {
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(active === b.dataset.view)))
      if (!data) return
      body.replaceChildren()
      const info = document.createElement('small')
      info.textContent = [names[selected.seat],selected.provider,selected.model,
        new Date(selected.started*1000).toLocaleTimeString('zh-CN'),selected.seconds+' 秒'].join(' · ')
      body.append(info)
      for (const [label,text] of content(data, active, selected)) {
        const title = document.createElement('h4'), pre = document.createElement('pre')
        title.textContent = label
        pre.textContent = text
        body.append(title, pre)
      }
      body.scrollTop = 0
    }
    buttons.forEach(b=>b.onclick=()=>{ active = b.dataset.view; draw() })
    async function select(row, button) {
      detail?.abort()
      data = null
      selected = row
      if (!row) { body.textContent = '没有符合条件的调用'; return }
      list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false')
      button.setAttribute('aria-pressed','true')
      detail = new AbortController()
      const {signal} = detail
      body.textContent = '读取中…'
      try {
        const item = await get(query+'&seq='+row.seq,signal)
        if (!signal.aborted) { data = item; draw() }
      } catch (err) {
        if (!signal.aborted) body.textContent = err.message
      }
    }
    function filter() {
      const filtered = calls.filter(c => (!player.value || player.value === c.seat) && (!phase.value || phase.value === c.phase))
      pane.querySelector('.trace-filter small').textContent = filtered.length+' 次'
      list.replaceChildren()
      for (const c of filtered) {
        const button = document.createElement('button')
        button.innerHTML = faces[c.seat] + '<span>'+esc(names[c.seat])+' · '+esc(phaseName(c.phase))+'</span><small></small>'
        const note = c.error || c.seconds+'s'
        button.querySelector('small').textContent = '第 '+c.day+' 天 · 回合 '+c.turn+
          (c.attempt>1 || c.send>1 ? ' · 重试' : '')+' · '+note
        if (c.error) button.className = 'trace-error'
        button.onclick = () => select(c,button)
        list.append(button)
      }
      list.scrollTo(0,0)
      select(filtered[0],list.firstElementChild)
    }
    player.onchange = phase.onchange = filter
    pane.querySelector('.trace-filter button').onclick = open
    filter()
  }
  return {prepare,open}
}
