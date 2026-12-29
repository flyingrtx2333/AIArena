import { BRAND_META } from '/logos.js'
import { routeKey } from './model-names.js'
import { english, t } from './locale.js'
import { portraitFor } from './portraits.js'
import { describeModel, escHtml as esc, shortModelName } from './providers-modal.js'
import { thinkingLabel } from './thinking.js'

function seatEffort(key, profiles) {
  if (!key || key === 'local') return t('本地策略')
  const level = thinkingLabel(key, profiles)
  return level ? (english ? 'Reasoning · ' : '思考 · ') + t(level) : t('强度未记录')
}

// Keep the route key intact for selection and submission. Only the visible
// caption drops the provider and namespace, never the version or date.
export function seatModel(key, status, index) {
  const info = describeModel(key, status.models, status.profiles)
  const name = info.isLocal ? t('本地电脑') : shortModelName(info.model)
  const effort = seatEffort(key, status.profiles)
  const actor = portraitFor(key, info.model, index)
  const face = actor ? `<img class="lineup-face" alt="" src="/shared/actors/faces/${actor}.webp">` : info.icon
  const actorLabel = actor === 'mimo' ? '小米 MiMo' : BRAND_META[actor]?.label || 'AI 选手'
  const title = info.isLocal ? t('本地启发式引擎') : status.spectator ? t(actorLabel) : routeKey(key)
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

// Only mounted seats participate. A hidden C or D in two-player mode must
// neither block the match nor be silently reassigned after a provider edit.
export function validateLineup(draft, { models, profiles }, effortFor) {
  const modal = document.getElementById('new-modal')
  const submit = modal.querySelector('#btn-start-match, #launch')
  const error = modal.querySelector('#setup-error, #new-error')
  const missing = []
  for (const button of modal.querySelectorAll('[data-pick-seat], [data-pick]')) {
    const seat = button.dataset.pickSeat || button.dataset.pick
    const key = draft[seat]
    const unavailable = key !== 'local' && !Object.hasOwn(models, key)
    const detail = button.querySelector('small')
    const text = unavailable ? t('模型不可用') : effortFor?.(key) ?? seatEffort(key, profiles)
    if (detail.textContent !== text) detail.textContent = text
    if (unavailable) {
      missing.push(button.dataset.pickSeat || button.querySelector('strong').textContent)
      button.setAttribute('aria-invalid', 'true')
    } else button.removeAttribute('aria-invalid')
  }
  const seed = modal.querySelector('#nm-seed')
  const invalidSeed = seed && !Number.isSafeInteger(seed.valueAsNumber)
  if (seed) seed.setAttribute('aria-invalid', String(invalidSeed))
  const problem = missing.length
    ? (english ? `Choose a new model for ${missing.join(', ')}. The previous model is unavailable.`
      : missing.join('、') + (modal.querySelector('#launch') ? '' : ' 席') + '的模型已停用，请重新选择')
    : invalidSeed ? (english ? 'Enter an integer seed.' : '请输入整数种子') : ''
  if (problem || error.hasAttribute('data-validation')) {
    if (error.textContent !== problem) error.textContent = problem
    error.toggleAttribute('data-validation', !!problem)
    error.hidden = !problem
  }
  submit.disabled = !!problem || submit.hasAttribute('aria-busy')
  return !submit.disabled
}

export function clearLineupUndo() {
  document.querySelector('#new-modal .lineup-undo')?.remove()
}

// Only for local setup drafts. Live seats use the regular picker and their
// own server-side authorization, with no optimistic changes or undo.
export function openLineupPicker({ picker, title, seat, team, seats, draft, status, manage, render, assignments, localName }) {
  const modal = document.getElementById('new-modal')
  const returnFocus = () => modal.querySelector(team
    ? `[data-pick-team="${team.id}"]`
    : `[data-pick-seat="${seat}"], [data-pick="${seat}"]`)
  const count = seats.length
  function pickSeat(key) {
    if (draft[seat] !== key) clearLineupUndo()
    draft[seat] = key
    render([seat])
  }
  function pickAll(key) {
    const before = seats.map(s => draft[s])
    if (before.every(k => k === key)) return
    clearLineupUndo()
    for (const s of seats) draft[s] = key
    render(seats)
    const notice = document.createElement('div')
    notice.className = 'lineup-undo'
    notice.innerHTML = `<span role="status"></span><button type="button">${english ? 'Undo' : '撤销'}</button>`
    notice.firstChild.textContent = team
      ? (english ? `Updated ${team.label}` : `已更换${team.label} ${count} 席`)
      : (english ? `Updated all ${count} seats` : `已更换全部 ${count} 席`)
    notice.querySelector('button').onclick = () => {
      notice.remove()
      seats.forEach((s, i) => { draft[s] = before[i] })
      render([])
      returnFocus()?.focus({preventScroll:true})
    }
    modal.querySelector('.ar-modal-foot').before(notice)
  }

  // A mixed team has no selected model. An empty key would preselect the first option.
  const current = draft[team ? seats[0] : seat]
  const mixed = team && seats.some(s => draft[s] !== current)
  picker.open({
    title, localName, current: mixed ? Symbol('mixed') : current,
    models: status.models, profiles: status.profiles, returnFocus,
    owner: !status.spectator,
    assignments: assignments || seats.map(s => ({ key:draft[s], position:s, current:s === seat })),
    onManage: !status.spectator ? manage : null,
    applyAllLabel: english ? `Apply to all ${count} seats` : `全部 ${count} 席改用`,
    pick: team ? pickAll : pickSeat,
    pickAll: team ? null : pickAll,
  })
}
