import { privacyLabel } from './room-privacy.js'
import { escHtml as esc } from './providers-modal.js'
import { t, english } from './locale.js'
import { confirmAction } from './dialog.js'
import { avatarStyle } from './avatars.js'
import { roomCode } from './room-links.js'

const tr = (zh, en) => english ? en : zh
export const reportReasons = {
  abuse: tr('辱骂或骚扰', 'Abuse or harassment'), sexual: tr('色情低俗', 'Sexual content'),
  spam: tr('广告或诈骗', 'Spam or scams'), privacy: tr('泄露隐私', 'Sharing private information'),
  other: tr('其他', 'Other'),
}

// Presence and spectator approval run independently of private turn polling.
// A heartbeat must never repaint the game or clear a partially filled form.
export function roomSocial(request, get, notice, privacy) {
  const panel = document.createElement('dialog')
  panel.className = 'room-members'
  panel.setAttribute('aria-label', t('房间成员'))
  const pill = document.createElement('button')
  pill.id = 'room-members'
  pill.hidden = true
  pill.setAttribute('aria-label', t('房间成员'))
  pill.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 3a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v2"/></svg>'
  const icon = pill.innerHTML
  document.getElementById('room-reset').before(pill)
  panel.innerHTML = `<header>${pill.innerHTML}<strong>${t('房间成员')}</strong><span translate="no"></span>
      <button aria-label="${t('关闭')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
    </header>
    <div class="members-scroll">
      <div class="members-list"></div>
      <button class="ai-access" aria-haspopup="dialog" hidden></button>
      <div class="members-feedback" role="status"></div>
      <div class="members-viewers">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
        ${t('观战人数')}<span></span>
      </div>
      <div class="members-audience"></div>
    </div>`
  const access = panel.querySelector('.ai-access')
  access.onclick = privacy
  document.body.append(panel)
  panel.querySelector('button').onclick = () => panel.close()
  const members = panel.querySelector('.members-list')
  const feedback = panel.querySelector('.members-feedback')
  const form = document.createElement('dialog')
  form.className = 'room-members'
  form.innerHTML = `<form class="room-complaint">
    <strong></strong>
    <select aria-label="${tr('举报原因', 'Reason')}">${Object.entries(reportReasons).map(([id,label]) =>
      `<option value="${id}">${label}</option>`).join('')}</select>
    <textarea rows="3" maxlength="240" placeholder="${tr('描述问题或粘贴相关发言', 'Describe the issue or quote a message')}"></textarea>
    <small>${tr('仅站长可见，请勿填写个人敏感信息。','Only the site owner sees this report. Leave out sensitive personal details.')}</small>
    <span role="alert"></span>
    <div><button type="button">${t('取消')}</button><button type="submit">${tr('提交举报','Submit report')}</button></div>
  </form>`
  document.body.append(form)
  form.querySelector('button').onclick = () => form.close()
  form.onkeydown = e => e.stopPropagation()
  let complaint
  form.onsubmit = async e => {
    e.preventDefault()
    const current = complaint
    const submit = form.querySelector('[type=submit]')
    submit.disabled = true
    try {
      await request('report', { ...current, reason: form.querySelector('select').value, note: form.querySelector('textarea').value.replace(/[\r\n\t]/g, ' ') })
      if (current !== complaint) return
      form.close()
      feedback.textContent = tr('举报已提交','Report submitted')
    } catch (error) {
      if (current === complaint) form.querySelector('[role=alert]').textContent = error.message
    } finally { submit.disabled = false }
  }
  const visitors = panel.querySelector('.members-audience')
  let lastMembers, lastVisitors
  const labels = { online: '在线', away: '暂离', offline: '离线' }
  let info, timer, generation = 0, active, match
  function paint() {
    const data = get()
    if (!data?.me || data.invited) return
    const audience = data.owner ? info?.audience || [] : []
    const waiting = audience.filter(v => !v.approved).length
    access.hidden = !data.aiPrivacy
    if (!access.hidden) access.textContent = privacyLabel(data.aiPrivacy)
    pill.hidden = !data.state
    const needsConsent = data.aiPrivacy && !data.aiPrivacy.allowed
    if (needsConsent) pill.textContent = tr('AI 授权', 'AI access')
    else if (!pill.firstElementChild) pill.innerHTML = icon
    pill.setAttribute('aria-label', needsConsent ? privacyLabel(data.aiPrivacy) : t('房间成员'))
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
      const safety = data.safety?.[s]
      const detail = [p.position, s === data.me && t('我')].filter(Boolean).map(v => `<span>${esc(v)}</span>`).join(' · ')
      list.push(`<div class="member-row">
        <i aria-hidden="true" style="${avatarStyle(p.avatar || p.art)}"></i>
        <div class="member-id"><div><b translate="no">${esc(p.name)}</b>${p.host ? `<span>${t('房主')}</span>` : ''}</div>
          <small>${detail}</small></div>
        <span data-status="${state || ''}">${status}</span></div>
        ${safety ? `<div class="member-safety" data-seat="${esc(s)}" data-key="${esc(safety.key)}">
          <button data-safety="block">${safety.blocked ? tr('取消屏蔽','Unblock') : tr('屏蔽','Block')}</button>
          <button data-safety="report">${tr('举报','Report')}</button></div>` : ''}`)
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
  panel.onclick = async e => {
    const btn = e.target.closest('[data-decision]')
    if (btn) beat({ key: btn.parentNode.dataset.visitor, decision: btn.dataset.decision })
    const control = e.target.closest('[data-safety]')
    if (!control) return
    const {seat, key} = control.parentNode.dataset
    const room = get(), info = room.safety?.[seat]
    if (!info || info.key !== key) return
    const target = {id: active, seat, key}
    const title = control.textContent + ' · ' + room.seats[seat].name
    feedback.textContent = ''
    if (control.dataset.safety === 'report') {
      complaint = target
      form.querySelector('form').reset()
      form.querySelector('strong').textContent = title
      form.querySelector('[role=alert]').textContent = ''
      form.showModal()
      return
    }
    const message = info.blocked ? tr('重新显示对方的发言。','Show their messages again.')
      : info.guest ? tr('在这个房间隐藏对方的发言。','Hide their messages in this room.')
      : tr('隐藏对方的发言，阻止双方账号新加入同一房间。当前对局继续。','Hide their messages and prevent future joins. The current match continues.')
    if (!await confirmAction({title, message, action:control.textContent, danger:!info.blocked})) return
    try {
      await request('block', {...target, blocked:!info.blocked})
      if (active === target.id) feedback.textContent = info.blocked ? tr('已取消屏蔽','Unblocked') : tr('已屏蔽','Blocked')
    } catch (error) { feedback.textContent = error.message }
  }
  pill.onclick = () => { panel.showModal(); paint(); beat() }
  document.addEventListener('visibilitychange', () => beat())
  return {
    show: () => pill.onclick(),
    stop() {
      active = null
      ++generation
      clearTimeout(timer)
      complaint = null
      form.close()
      feedback.textContent = ''
      panel.close()
    },
    update(data) {
      if (data.invited || !data.id) return
      if (active !== data.id || match !== data.match) {
        complaint = null
        form.close()
        feedback.textContent = ''
        active = data.id
        match = data.match
        info = null
        beat()
      }
      paint()
    },
  }
}
