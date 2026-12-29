import { english, t } from './locale.js'

// Keep game shortcuts and Tab navigation inside the topmost panel. Recheck
// controls on each Tab as model selection and history filtering rebuild them.
export function bindDialogKeys(root, close) {
  root.addEventListener('keyup', e => e.stopPropagation())
  root.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.isComposing || e.defaultPrevented) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab') {
      const controls = [...root.querySelectorAll('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], summary, [tabindex]')]
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length)
      const first = controls[0], last = controls.at(-1)
      if (e.target === root || e.target === (e.shiftKey ? first : last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next?.focus()
      }
    }
  })
}

// The original game panels toggle hidden instead of using showModal().
export function bindGameDialogs() {
  const panels = document.querySelectorAll('body > .ar-modal:is(#matches-modal, #new-modal, #rules-modal, #thought-modal)')
  for (const panel of panels) {
    const close = panel.querySelector('.ar-modal-close')
    if (!close) continue
    if (!close.hasAttribute('aria-label')) close.setAttribute('aria-label', t('关闭'))
    panel.tabIndex = -1
    bindDialogKeys(panel, () => close.click())
    let opener, background
    new MutationObserver(() => {
      if (panel.hidden) {
        if (!background) return
        for (const node of background) node.inert = false
        background = null
        if (panel.contains(document.activeElement) || document.activeElement === document.body)
          opener?.focus({ preventScroll: true })
        return
      }
      if (background) return
      const focus = document.activeElement
      opener = document.getElementById('btn-' + panel.id.replace('-modal', '')) || focus
      background = document.querySelectorAll('body > :is(#shell, header, main, footer):not([inert])')
      for (const node of background) node.inert = true
      if (!panel.contains(focus)) close.focus({ preventScroll: true })
    }).observe(panel, { attributes: true, attributeFilter: ['hidden'] })
  }
}

const symbols = {
  stop: 'M5 21V4m0 1c5-5 9 4 15-1v10c-6 5-10-4-15 1',
  warning: 'M12 8v5m0 3v.1 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  question: 'M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1.1-2 2.3m0 3v.1 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
}

// The top layer also works over an existing modal, including the Tycoon rule book.
export function confirmAction({ title, message, action, danger = true, symbol, notice = false }) {
  if (document.querySelector('dialog.ar-decision[open]')) return Promise.resolve(false)
  const dialog = document.createElement('dialog')
  dialog.className = 'ar-decision'
  dialog.dataset.tone = danger ? 'danger' : 'normal'
  dialog.setAttribute('role', 'alertdialog')
  dialog.setAttribute('aria-labelledby', 'ar-decision-title')
  dialog.setAttribute('aria-describedby', 'ar-decision-message')
  dialog.innerHTML = `<div class="ar-decision-body">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[symbol || (danger ? 'warning' : 'question')]}"/></svg>
    <h2 id="ar-decision-title"></h2>
    <p id="ar-decision-message"></p>
    <div class="ar-decision-actions">
      <button type="button" data-cancel></button>
      <button type="button" data-accept></button>
    </div>
  </div>`
  dialog.querySelector('h2').textContent = t(title)
  dialog.querySelector('p').textContent = t(message)
  const cancel = dialog.querySelector('[data-cancel]')
  const accept = dialog.querySelector('[data-accept]')
  cancel.textContent = t('取消')
  cancel.hidden = notice
  accept.textContent = t(action)
  const initial = notice ? accept : cancel
  initial.autofocus = true
  return new Promise(resolve => {
    const dismiss = () => dialog.close()
    cancel.onclick = dismiss
    accept.onclick = () => dialog.close('yes')
    dialog.onclick = event => {
      if (event.target === dialog) dismiss()
    }
    dialog.onkeydown = event => {
      // Game shortcuts, including Escape on a parent panel, must not run.
      event.stopPropagation()
      if (event.key === 'Tab') {
        event.preventDefault()
        const next = !notice && document.activeElement === cancel ? accept : initial
        next.focus()
      }
    }
    dialog.onkeyup = event => event.stopPropagation()
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue === 'yes')
    }
    document.body.append(dialog)
    dialog.showModal()
  })
}

export function confirmRemoveProvider(name) {
  return confirmAction({
    title: english ? `Remove ${name} settings?` : `移除 ${name} 配置？`,
    message: '本机将移除该平台的密钥与模型。使用它们的存档需重新配置才能继续。',
    action: '移除配置',
  })
}

export function confirmReset(room) {
  const refund = room?.refundPoints ?? room?.heldPoints
  return confirmAction({
    symbol: 'stop',
    title: '中止本局？',
    message: room?.usageCredit ? (english ? 'Credits already used will not be refunded.' : '本局按实际用量结算，已消耗积分不退回。') : room?.heldPoints ? (room.refundable
      ? (english ? 'Refund ' + refund + ' credits and return to the lobby.' : '故障中止将退回 ' + refund + ' 积分，全员返回选人。')
      : (english ? 'Ending now costs ' + room.heldPoints + ' credits.' : '主动中止将扣除 ' + room.heldPoints + ' 积分，全员返回选人。'))
      : '本局进度将清除，所有人返回选人界面。',
    action: '中止并返回',
  })
}

export function showError(message) {
  return confirmAction({ title: '操作失败', message, action: '知道了', notice: true, danger: false, symbol: 'warning' })
}
