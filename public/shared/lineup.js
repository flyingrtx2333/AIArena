import { english, t } from './locale.js'
import { portraitFor } from './portraits.js'
import { describeModel, escHtml as esc, shortModelName } from './providers-modal.js'
import { thinkingLabel } from './thinking.js'

// Keep the route key intact for selection and submission. Only the visible
// caption drops the provider and namespace, never the version or date.
export function seatModel(key, status, index) {
  const info = describeModel(key, status.models, status.profiles)
  const level = !info.isLocal && thinkingLabel(key, status.profiles)
  const name = info.isLocal ? t('本地电脑') : shortModelName(info.model)
  const effort = info.isLocal ? t('本地策略') : level ? (english ? 'Reasoning · ' : '思考 · ') + t(level) : t('强度未记录')
  const actor = portraitFor(key, info.model, index)
  const face = actor ? `<img class="lineup-face" alt="" src="/games/tetris/faces/${actor}.webp">` : info.icon
  const title = info.isLocal ? t('本地启发式引擎') : key
  return { name: esc(name), effort: esc(effort), title: esc(title), face }
}

export function lineupRows(seats, draft, status, colors) {
  return seats.map((s, index) => {
    const model = seatModel(draft[s], status, index)
    return `<button type="button" class="setup-pick-btn" data-pick-seat="${s}" title="${model.title}"
      style="--seat-color:${colors[s]}" aria-haspopup="dialog">
      ${model.face}
      <b>${s}</b>
      <span class="setup-pick-meta"><strong>${model.name}</strong><small>${model.effort}</small></span>
      <span aria-hidden="true">›</span>
    </button>`
  }).join('')
}

export function clearLineupUndo() {
  document.querySelector('#new-modal .lineup-undo')?.remove()
}

// Only for local setup drafts. Live seats use the regular picker and their
// own server-side authorization, with no optimistic changes or undo.
export function openLineupPicker({ picker, title, seat, seats, draft, status, manage, render, assignments }) {
  const modal = document.getElementById('new-modal')
  const returnFocus = () => modal.querySelector(`[data-pick-seat="${seat}"], [data-pick="${seat}"]`)
  const count = seats.length
  picker.open({
    title, current: draft[seat], models: status.models, profiles: status.profiles, returnFocus,
    assignments: assignments || seats.map(s => ({ key:draft[s], position:s, current:s === seat })),
    onManage: manage,
    applyAllLabel: english ? `Apply to all ${count} seats` : `全部 ${count} 席改用`,
    pick(key) {
      draft[seat] = key
      render([seat])
    },
    pickAll(key) {
      const before = seats.map(s => draft[s])
      if (before.every(k => k === key)) return
      for (const s of seats) draft[s] = key
      render(seats)
      const notice = document.createElement('div')
      notice.className = 'lineup-undo'
      notice.innerHTML = `<span role="status"></span><button type="button">${english ? 'Undo' : '撤销'}</button>`
      notice.firstChild.textContent = english ? `Updated all ${count} seats` : `已更换全部 ${count} 席`
      notice.querySelector('button').onclick = () => {
        seats.forEach((s, i) => { draft[s] = before[i] })
        render([])
        returnFocus()?.focus({preventScroll:true})
      }
      modal.querySelector('.ar-modal-foot').before(notice)
    },
  })
}
