import { escHtml as esc } from './providers-modal.js'
import { t } from './locale.js'
import { avatarStyle } from './avatars.js'
import { roomCode } from './room-links.js'

// Presence and spectator approval run independently of private turn polling.
// A heartbeat must never repaint the game or clear a partially filled form.
export function roomSocial(request, get, notice) {
  const panel = document.createElement('dialog')
  panel.className = 'room-members'
  panel.setAttribute('aria-label', t('房间成员'))
  const pill = document.createElement('button')
  pill.id = 'room-members'
  pill.hidden = true
  pill.setAttribute('aria-label', t('房间成员'))
  pill.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 3a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v2"/></svg>'
  document.getElementById('room-reset').before(pill)
  panel.innerHTML = `<header>${pill.innerHTML}<strong>${t('房间成员')}</strong><span translate="no"></span>
      <button aria-label="${t('关闭')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
    </header>
    <div class="members-scroll">
      <div class="members-list"></div>
      <div class="members-viewers">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        ${t('观战人数')}<span></span>
      </div>
      <div class="members-audience"></div>
    </div>`
  document.body.append(panel)
  panel.querySelector('button').onclick = () => panel.close()
  const members = panel.querySelector('.members-list')
  const visitors = panel.querySelector('.members-audience')
  let lastMembers, lastVisitors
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
      if (!panel.open) continue
      const detail = [p.position, s === data.me && t('我')].filter(Boolean).map(v => `<span>${esc(v)}</span>`).join(' · ')
      list.push(`<div class="member-row">
        <i aria-hidden="true" style="${avatarStyle(p.avatar || p.art)}"></i>
        <div class="member-id"><div><b translate="no">${esc(p.name)}</b>${p.host ? `<span>${t('房主')}</span>` : ''}</div>
          <small>${detail}</small></div>
        <span data-status="${state || ''}">${status}</span></div>`)
    }
    if (!panel.open) return
    panel.querySelector('header span').textContent = roomCode(data)
    panel.querySelector('.members-viewers span').textContent = info?.viewers ?? '…'
    const rows = list.join('')
    if (rows !== lastMembers) members.innerHTML = lastMembers = rows
    const html = audience.map(v => `<div data-visitor="${esc(v.key)}"><b translate="no">${esc(v.name)}</b>
        ${v.approved ? `<span>${t('观战中')}</span>` : '<button data-decision="allow">'+t('允许观战')+'</button>'}
        <button data-decision="remove">${t(v.approved ? '移出' : '拒绝')}</button></div>`).join('')
    if (html !== lastVisitors) visitors.innerHTML = lastVisitors = html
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
  pill.onclick = () => { panel.showModal(); paint(); beat() }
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
