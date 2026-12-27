import { escHtml as esc } from './providers-modal.js'
import { t } from './locale.js'

// Presence and spectator approval run independently of private turn polling.
// A heartbeat must never repaint the game or clear a partially filled form.
export function roomSocial(request, get, notice) {
  const panel = document.createElement('dialog')
  panel.className = 'room-members'
  panel.setAttribute('aria-label', t('房间成员'))
  panel.innerHTML = `<header><strong></strong><button aria-label="关闭">×</button></header>
    <section></section><div></div>`
  document.body.append(panel)
  panel.querySelector('button').onclick = () => panel.close()
  const pill = document.createElement('button')
  pill.id = 'room-members'
  pill.hidden = true
  pill.setAttribute('aria-label', t('房间成员'))
  pill.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 3a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v2"/></svg>'
  document.getElementById('room-reset').before(pill)
  const labels = { online: '在线', away: '暂离', offline: '离线' }
  let info, timer, generation = 0, active, match
  function paint() {
    const data = get()
    if (!data?.me || data.invited) return
    const audience = data.owner ? info?.audience || [] : []
    const waiting = audience.filter(v => !v.approved).length
    pill.hidden = !data.state
    if (data.phase === 'finished' && info?.messages) {
      document.dispatchEvent(new CustomEvent('room-discussion', { detail: { match:data.match, count:info.messages } }))
    }
    for (const b of [pill, ...document.querySelectorAll('[data-room="members"]')]) {
      b.classList.toggle('has-applications', !!waiting)
      b.title = waiting ? t('有新的观战申请') : t('房间成员')
    }
    panel.querySelector('strong').textContent = t('房间成员') + ' · #' + data.code
    const list = []
    for (const [s, p] of Object.entries(data.seats)) {
      if (!p.human || p.reserved) continue
      const state = s === data.me ? 'online' : info?.presence?.[s]
      const status = state ? t(labels[state]) : '…'
      const spot = document.querySelector('[data-side="'+s+'"] .presence')
      if (spot) {
        spot.dataset.status = state || ''
        spot.textContent = status
      }
      list.push(`<div><b translate="no">${esc(p.name)}</b>${p.host ? t('房主') : ''}
        <span data-status="${state || ''}">${status}</span></div>`)
    }
    panel.querySelector('section').innerHTML = list.join('')
    const html = audience.map(v => `<div data-visitor="${v.key}"><b translate="no">${esc(v.name)}</b>
        ${v.approved ? t('观战中') : '<button data-decision="allow">'+t('允许观战')+'</button>'}
        <button data-decision="remove">${t(v.approved ? '移出' : '拒绝')}</button></div>`).join('')
    const visitors = panel.querySelector(':scope > div')
    const content = html || t('观战人数') + ' ' + (info?.viewers || 0)
    if (visitors.dataset.content !== content) {
      visitors.dataset.content = content
      visitors.innerHTML = content
    }
  }
  async function beat(fields = {}) {
    if (!active) return
    clearTimeout(timer)
    const seq = ++generation
    try {
      const current = get().match
      const data = await request('social', { id: active, away: document.hidden, ...fields })
      if (current !== get().match) return
      if (seq !== generation) return
      info = data
      paint()
    } catch (e) {
      if (fields.decision) notice(e.message)
    } finally {
      if (seq === generation && !document.hidden) timer = setTimeout(beat, 4500)
    }
  }
  panel.onclick = e => {
    const btn = e.target.closest('[data-decision]')
    if (btn) beat({ key: btn.parentNode.dataset.visitor, decision: btn.dataset.decision })
  }
  pill.onclick = () => { paint(); panel.showModal(); beat() }
  document.addEventListener('visibilitychange', () => beat())
  return {
    show: () => pill.onclick(),
    stop() {
      active = null
      ++generation
      clearTimeout(timer)
      panel.close()
    },
    update(data) {
      if (data.invited || !data.id) return
      if (active !== data.id || match !== data.match) {
        active = data.id
        match = data.match
        info = null
        beat()
      }
      paint()
    },
  }
}
