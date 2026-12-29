// Load private content only when the owner expands a single send.
import { phases } from './notebooks.js'

const endpoint = '/api/games/mafia/traces?'
async function get(query, signal) {
  const res = await fetch(endpoint + query, {cache:'no-store', signal})
  if (!res.ok) throw new Error(res.status === 403 ? '仅站长可查看' : '读取调用记录失败，请检查对局是否已切换')
  return res.json()
}

function callRow(c) {
  const u = c.usage || {}
  return {
    seq:c.seq, seat:c.seat, turn:c.turn, day:c.day, created:c.started, seconds:c.seconds,
    phase:c.phase === 'debrief' ? '赛后讨论' : phases[c.phase] || c.phase,
    model:c.provider+'|'+c.model, attempt:c.attempt, send:c.send,
    failed:c.error === 'TimeoutError' ? '响应超时' : c.error,
    input_tokens:u.input, output_tokens:u.output, cached_tokens:u.cached,
    reasoning_tokens:u.reasoning, billing:u.billing,
  }
}

export function createTraceUsage(usage, notice) {
  let pending, current, replay, active = false
  const roomButton = document.createElement('button')
  roomButton.id = 'room-usage'
  roomButton.textContent = 'AI 用量'
  roomButton.title = '站长可查看全部阶段的调用详情'
  roomButton.hidden = true
  roomButton.setAttribute('aria-haspopup','dialog')

  function reset() {
    pending?.abort()
    if (active) usage.close()
  }
  window.addEventListener('pagehide', reset)

  async function open(query, names, panel, overview) {
    pending?.abort()
    pending = new AbortController()
    const session = pending
    const {signal} = session
    async function load() {
      const {calls} = await get(query, signal)
      // Old AI matches may have metering in calls but no provider traces.
      if (overview && !calls.length && overview.calls.length) return overview
      return {
        match:{id:query,names}, matches:[], models:{}, currentOnly:!overview, ...overview, diagnostics:true,
        calls:calls.map(callRow), refresh:load,
        loadDetail:(seq, abort) => get(query+'&seq='+seq,abort),
        onClose() { active = false; session.abort() },
      }
    }
    try {
      const data = await load()
      if (signal.aborted || (panel && !panel.open)) return
      panel?.close()
      active = data !== overview
      usage.open(data)
    } catch (err) {
      if (!signal.aborted) {
        panel?.close()
        notice(err.message)
      }
    }
  }

  function room(r) {
    if (current !== r.match) {
      reset()
      current = r.match
      roomButton.hidden = true
      if (current) get('access=1').then(({rooms})=>{
        if (current === r.match) roomButton.hidden = !rooms
      }).catch(()=>{})
    }
    if (!r.state || !current) return
    document.querySelector('#room-role .my-role').append(roomButton)
    roomButton.onclick = () => open(new URLSearchParams({room:r.id,match:r.match}).toString(),
      Object.fromEntries(Object.entries(r.seats).map(([s,p])=>[s,p.name])))
  }

  function toolbar(match, button) {
    if (replay === match.id) return
    reset()
    replay = match.id
    button.hidden = !!match.roomSeats
    if (match.roomSeats) get('access=1').then(({available})=>{
      if (replay === match.id) button.hidden = !available
    }).catch(()=>{})
  }

  function report(panel, syncTabs) {
    const button = panel.querySelector('[data-report-usage]')
    let session
    panel.addEventListener('close', () => session?.abort())
    return async view => {
      session?.abort()
      session = new AbortController()
      const {signal} = session
      button.hidden = true
      panel.classList.remove('has-traces')
      syncTabs()
      const id = view.replayId || view.match.id
      if (!Number.isSafeInteger(id) || !id) return
      try {
        if (!(await get('access=1',signal)).available || signal.aborted) return
        button.hidden = false
        panel.classList.add('has-traces')
        button.onclick = () => open('id='+id, view.match.names, panel)
        syncTabs()
      } catch { /* Only expose the entry after the server confirms access. */ }
    }
  }
  return {room, toolbar, report, open, get active() { return active }}
}
