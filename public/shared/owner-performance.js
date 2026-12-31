import { english } from './locale.js'

const tr = (zh, en) => english ? en : zh
const ranges = [[300, tr('近 5 分钟','5 min')], [3600, tr('1 小时','1 hour')], [86400, tr('24 小时','24 hours')]]
const stamp = at => new Date(at * 1000).toTimeString().slice(0, 8)
function size(n) {
  const k = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10))
  return (n / 1024 ** k).toFixed(k ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][k]
}
function chart(data, key, label, color) {
  const format = n => {
    if (n == null) return '—'
    if (key === 'down' || key === 'up') return size(n) + '/s'
    if (key === 'memory' || key === 'rss') return size(n)
    return n.toFixed(1) + '%'
  }
  const rows = data.history.filter(r => r[key] != null)
  const peak = rows.length ? Math.max(...rows.map(r => r[key])) : null
  const max = Math.max(1, peak, key === 'cpu' ? 100 : key === 'memory' ? data.total : 0)
  const end = data.history.at(-1).at
  const span = Math.max(data.step, end - data.history[0].at)
  let prev, line = '', point = ''
  for (const row of rows) {
    const x = (297 - (end - row.at) / span * 294).toFixed(1)
    const y = (54 - row[key] / max * 49).toFixed(1)
    line += (row.at - prev === data.step ? 'L' : 'M') + x + ' ' + y
    point = '<circle cx="' + x + '" cy="' + y + '" r="2.6" fill="currentColor"/>'
    prev = row.at
  }
  return `<section style="--line-color:${color}">
    <div>${label}</div><strong>${format(data.current[key])}</strong>
    <svg aria-hidden="true" viewBox="0 0 300 59" preserveAspectRatio="none">
      <path stroke="currentColor" opacity=".14" stroke-dasharray="3 4" d="M0 5H300 M0 30H300 M0 54H300"/>
      <path stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" fill="none" d="${line}"/>${point}
    </svg><small>${tr('采样峰值','Sample peak')} ${format(peak)}</small></section>`
}
function render(data) {
  const p = data.policy
  const up = Math.floor((data.at - data.started) / 60)
  const duration = Math.floor(up / 60) + 'h ' + (up % 60) + 'm'
  const stat = (name, value) => `<div><small>${name}</small><b>${value}</b></div>`
  const ms = n => n == null ? '—' : n + ' ms'
  const label = !p.enabled ? tr('未启用','Off') : p.loaded ? tr('已加载','Loaded') : tr('待加载','Not loaded')
  return `<div class="perf-meta">${data.cores} ${tr('逻辑核','logical cores')} · ${size(data.total)} · ${data.threads} ${tr('服务线程','service threads')} · ${tr('已运行','Uptime')} ${duration}</div>
    <div class="perf-charts">
      ${chart(data, 'service', tr('主服务 CPU · 单核 100%','Service CPU · 100% per core'), '#75e3c5')}
      ${chart(data, 'rss', tr('主服务常驻内存','Service RSS'), '#82baff')}
      ${chart(data, 'cpu', tr('整机 CPU','Host CPU'), '#75e3c5')}
      ${chart(data, 'memory', tr('整机内存 · 总量减可用','Host RAM · total − available'), '#82baff')}
      ${chart(data, 'down', tr('整机网络接收','Host network in'), '#c1a2ff')}
      ${chart(data, 'up', tr('整机网络发送','Host network out'), '#ffba83')}
    </div>
    <div class="perf-axis"><span>${stamp(data.since)}</span>${tr('峰值间隔','Peak interval')} ${data.step}s<span>${stamp(data.at)}</span></div>
    <div class="perf-policy">
      ${stat(tr('四国军棋','Junqi'), p.label + ' · ' + label)}
      ${stat(tr('近期选招','Recent moves'), p.samples ? p.samples + ' / ' + p.limit : tr('暂无数据','No data'))}
      ${stat(tr('中位耗时','Median'),ms(p.median))}${stat('P95',ms(p.p95))}
    </div>
    ${data.volumes.map(d => `<div class="perf-disk">
      <span>${d.name === 'system' ? tr('系统卷','System') : tr('数据卷','Data')}</span>
      <meter value="${d.used}" max="${d.total}" aria-label="${tr('已用空间','Used space')}"></meter>
      <small>${tr('可用','Free')} ${size(d.free)} / ${size(d.total)}</small></div>`).join('')}`
}

export function mountPerformance(panel, signal, view) {
  view.span ??= 300
  panel.innerHTML = `<div class="perf-controls">${ranges.map(([s,label]) =>
    `<button data-span="${s}">${label}</button>`).join('')}<small role="status"></small></div><div class="perf-data"></div>`
  const status = panel.querySelector('[role=status]')
  const body = panel.querySelector('.perf-data')
  let timer, active
  function stop() {
    clearTimeout(timer)
    active?.abort()
  }
  async function update() {
    stop()
    if (document.hidden || signal.aborted) return
    const controller = active = new AbortController()
    for (const b of panel.querySelectorAll('[data-span]')) b.setAttribute('aria-pressed', +b.dataset.span === view.span)
    try {
      const res = await fetch('/api/hub/performance?span=' + view.span, {
        cache:'no-store', signal:AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (controller.signal.aborted) return
      body.innerHTML = render(data)
      status.textContent = (data.stale ? tr('采样延迟 ','Delayed ') : tr('更新 ','Updated ')) + stamp(data.at)
    } catch {
      if (controller.signal.aborted) return
      body.replaceChildren()
      status.textContent = tr('暂不可用，正在重试','Unavailable, retrying')
    } finally {
      if (!controller.signal.aborted) timer = setTimeout(update, 5000)
    }
  }
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-span]')
    if (b) { view.span = Number(b.dataset.span); update() }
  }, {signal})
  document.addEventListener('visibilitychange', update, {signal})
  signal.addEventListener('abort', stop, {once:true})
  update()
}
