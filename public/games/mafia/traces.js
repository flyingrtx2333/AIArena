// Separate, uncached owner route. No prompt or raw response travels with the replay.
import { escHtml as esc } from '/shared/providers-modal.js'
import { charge, emptyCost, addCost, costLabel, billingSource } from '/shared/pricing.js'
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

function usageLabel(rows) {
  const cost = emptyCost()
  for (const r of rows) {
    addCost(cost, charge({...r.usage, model:r.provider+'|'+r.model, created:r.started}).cost)
  }
  const parts = []
  for (const [key,label] of [['input','输入'],['output','输出'],['cached','缓存命中'],['reasoning','推理']]) {
    const counts = rows.map(r=>r.usage?.[key]).filter(Number.isFinite)
    if (counts.length) parts.push(label+' '+counts.reduce((a,b)=>a+b,0).toLocaleString('zh-CN'))
  }
  const missing = rows.filter(r=>r.usage?.input == null || r.usage?.output == null).length
  if (missing) parts.push(missing+' 次用量不全')
  if (cost.priced) parts.push((billingSource(cost) || '预估')+' '+costLabel(cost))
  if (cost.unpriced) parts.push(cost.unpriced+' 次缺单价')
  return parts.join(' · ')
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
  const calls = response.choices?.[0]?.message?.tool_calls || []
  const sections = calls.map(({function:fn}) => {
    let args = fn?.arguments
    if (typeof args === 'string') {
      try { args = JSON.parse(args) } catch { /* Preserve malformed output for debugging. */ }
    }
    return ['工具调用 · '+fn?.name, typeof args === 'string' ? args : json(args)]
  })
  return [...sections, ['完整回复',json(response)]]
}

export function traceBrowser(panel, syncTabs) {
  const tab = panel.querySelector('[data-report-tab=traces]')
  const pane = panel.querySelector('#report-traces')
  const viewer = traceViewer(pane)
  let session, match
  function clear() {
    session?.abort()
    viewer.clear()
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
      match = {query:'id='+id, faces, names:view.match.names}
      tab.hidden = false
      panel.classList.add('has-traces')
      syncTabs()
    } catch { /* Do not expose a diagnostic tab without server confirmation. */ }
  }
  return {prepare, open:()=>match && viewer.open(match)}
}

export function roomTraces() {
  const panel = document.getElementById('room-traces')
  const viewer = traceViewer(panel.querySelector('.trace-pane'))
  const button = document.createElement('button')
  button.id = 'room-usage'
  button.textContent = 'AI 用量'
  button.title = '查看完整请求，包含隐藏身份与夜间行动'
  button.hidden = true
  button.setAttribute('aria-haspopup','dialog')
  panel.querySelector('button').onclick = () => panel.close()
  panel.onclose = viewer.clear
  window.addEventListener('pagehide', () => { panel.close(); viewer.clear() })
  let current
  return room => {
    if (current !== room.match) {
      panel.close()
      current = room.match
      button.hidden = true
      if (current) get('access=1').then(({rooms})=>{
        if (current === room.match) button.hidden = !rooms
      }).catch(()=>{})
    }
    if (!room.state || !current) return
    document.querySelector('#room-role .my-role').append(button)
    button.onclick = () => {
      panel.showModal()
      viewer.open({
        query:new URLSearchParams({room:room.id,match:room.match}).toString(),
        names:Object.fromEntries(Object.entries(room.seats).map(([s,p])=>[s,p.name])),
        faces:{},
      })
    }
  }
}

function traceViewer(pane) {
  let listing, detail
  function clear() {
    listing?.abort()
    detail?.abort()
    pane.replaceChildren()
  }
  async function open(match) {
    const {query, faces, names} = match
    const previous = [...pane.querySelectorAll('select')].map(el=>el.value)
    listing?.abort()
    listing = new AbortController()
    const {signal} = listing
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
      pane.innerHTML = '<div>暂无已完成的请求 <button>刷新</button></div>'
      pane.querySelector('button').onclick = () => open(match)
      return
    }
    const options = (field, name) => [...new Set(calls.map(c => c[field]))].map(key =>
      '<option value="'+esc(key)+'">'+esc(name(key))+'</option>').join('')
    pane.innerHTML = `<div class="trace-filter">
      <select aria-label="按玩家筛选"><option value="">全部玩家</option>${options('seat',s=>names[s])}</select>
      <select aria-label="按阶段筛选"><option value="">全部阶段</option>${options('phase',phaseName)}</select>
      <small></small><button>刷新</button><div class="trace-total"></div></div>
      <div class="trace-list"></div>
      <div class="trace-view">
        <nav>${Object.entries(views).map(([key,t])=>'<button data-view="'+key+'">'+t+'</button>').join('')}</nav>
        <div class="trace-body" translate="no"></div>
      </div>`
    const [player, phase] = pane.querySelectorAll('select')
    if (previous.length) [player.value, phase.value] = previous
    const list = pane.querySelector('.trace-list'), body = pane.querySelector('.trace-body')
    const buttons = [...pane.querySelectorAll('nav button')]
    let active = 'prompt', selected, data
    function draw() {
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(active === b.dataset.view)))
      if (!data) return
      body.replaceChildren()
      const info = document.createElement('small')
      info.textContent = ['#'+selected.seq, names[selected.seat],selected.provider,selected.model,
        new Date(selected.started*1000).toLocaleTimeString('zh-CN'),selected.seconds+' 秒',
        '第 '+selected.attempt+' 次尝试 / 第 '+selected.send+' 次发送',usageLabel([selected])].join(' · ')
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
      pane.querySelector('.trace-total').textContent = usageLabel(filtered)
      list.replaceChildren()
      for (const c of filtered) {
        const button = document.createElement('button')
        button.innerHTML = (faces[c.seat] || '') + '<span>'+esc(names[c.seat] || c.seat)+' · '+esc(phaseName(c.phase))+'</span><small></small>'
        const note = c.error || c.seconds+'s'
        button.querySelector('small').textContent = '#'+c.seq+' · 第 '+c.day+' 天 · 回合 '+c.turn+
          (c.attempt>1 || c.send>1 ? ' · 重试' : '')+' · '+note
        if (c.error) button.className = 'trace-error'
        button.onclick = () => select(c,button)
        list.append(button)
      }
      list.scrollTo(0,0)
      select(filtered[0],list.firstElementChild)
    }
    player.onchange = phase.onchange = filter
    pane.querySelector('.trace-filter button').onclick = () => open(match)
    filter()
  }
  return {clear,open}
}
