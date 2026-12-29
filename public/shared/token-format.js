// Work in hundredths so e.g. 1,005 rounds to 1.01K and 999,995 carries to 1M.
export function formatTokens(n) {
  if (!Number.isFinite(n)) return '—'
  if (n < 1000) return String(n)
  for (const [step, unit] of [[10, 'K'], [10_000, 'M'], [10_000_000, 'B']]) {
    const hundredths = Math.round(n / step)
    if (hundredths < 100_000 || unit === 'B') return hundredths / 100 + unit
  }
}

// A separate overlay keeps the exact count visible in clipped cells and modal dialogs.
let tip, timeout
function showExact(event) {
  const cell = event.target
  if (!cell.hasAttribute?.('data-token-exact')) return
  if (event.type === 'keydown' && (!cell.hasAttribute('tabindex') || !['Enter', ' '].includes(event.key))) return
  event.preventDefault()
  event.stopPropagation()
  clearTimeout(timeout)
  tip?.remove()
  tip = document.createElement('div')
  tip.setAttribute('role', 'status')
  tip.setAttribute('popover', 'manual')
  tip.textContent = cell.title
  tip.style.cssText = 'position:fixed;inset:auto;margin:0;z-index:2147483647;padding:7px 11px;border:1px solid #ffffff26;border-radius:8px;background:#1b2330;color:#fff;font:500 14px/1.4 system-ui;box-shadow:0 4px 16px #0005;pointer-events:none'
  const parent = cell.closest('dialog[open]') || document.body
  parent.append(tip)
  tip.showPopover?.()
  const rect = cell.getBoundingClientRect()
  const x = rect.left + (rect.width - tip.offsetWidth) / 2
  tip.style.left = Math.max(6, Math.min(x, innerWidth - tip.offsetWidth - 6)) + 'px'
  tip.style.top = (rect.top > tip.offsetHeight + 8 ? rect.top - tip.offsetHeight - 6 : rect.bottom + 6) + 'px'
  timeout = setTimeout(() => {
    tip.remove()
    tip = null
  }, 2500)
}

let listening = false
export function tokenHTML(n, { inButton = false } = {}) {
  const text = formatTokens(n)
  if (!Number.isFinite(n) || n < 1000) return text
  if (!listening && typeof document !== 'undefined') {
    // Intercept just the number, before a containing row or chart can drill down.
    document.addEventListener('click', showExact, true)
    document.addEventListener('keydown', showExact, true)
    listening = true
  }
  const exact = n.toLocaleString('en-US') + ' Token'
  const control = inButton ? '' : ' role="button" tabindex="0"'
  return `<data value="${n}" data-token-exact title="${exact}" aria-label="${exact}"${control} style="cursor:help;white-space:nowrap">${text}</data>`
}
