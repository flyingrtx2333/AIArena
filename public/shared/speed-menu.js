import { t } from './locale.js'

export const replayRates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4, 6, 8]
// Only these values can be sent to a running match's control endpoint.
export const liveRates = [0.5, 1, 2, 4]

export function bindSpeedMenu(button, current, select, rates = () => replayRates) {
  let dismiss
  const title = t(button.title || '播放速度')
  button.title = title
  button.classList.add('ar-speed-trigger')
  button.setAttribute('aria-haspopup', 'menu')
  button.setAttribute('aria-expanded', 'false')
  button.addEventListener('keydown', (event) => {
    if (['Enter', ' '].includes(event.key)) event.stopPropagation()
    if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.stopPropagation()
      event.preventDefault()
      button.click()
    }
  })
  button.addEventListener('click', () => {
    if (dismiss) return dismiss(true)
    const menu = document.createElement('div')
    menu.className = 'ar-speed-menu'
    menu.setAttribute('popover', 'manual')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-label', title)
    const heading = document.createElement('strong')
    heading.textContent = title
    menu.append(heading)
    const selected = current()
    const choices = rates().map((rate) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.dataset.rate = rate
      item.textContent = rate + '×'
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('aria-checked', String(rate === selected))
      item.tabIndex = -1
      item.onclick = (event) => {
        close(event.detail === 0)
        if (rate !== current() && rates().includes(rate)) select(rate)
      }
      menu.append(item)
      return item
    })
    const listeners = new AbortController()
    const { signal } = listeners
    function close(restore = false) {
      listeners.abort()
      dismiss = null
      menu.remove()
      button.setAttribute('aria-expanded', 'false')
      if (restore) button.focus({ preventScroll: true })
    }
    function place() {
      const box = button.getBoundingClientRect()
      if (!box.width || !box.height) return close()
      const { offsetLeft: left, offsetTop: top, width, height } = window.visualViewport
      const { offsetWidth: w, offsetHeight: h } = menu
      const x = box.left + (box.width - w) / 2
      const y = box.top - top >= h + 16 ? box.top - h - 8 : box.bottom + 8
      menu.style.left = Math.max(left + 8, Math.min(x, left + width - w - 8)) + 'px'
      menu.style.top = Math.max(top + 8, Math.min(y, top + height - h - 8)) + 'px'
    }
    menu.onkeydown = (event) => {
      event.stopPropagation() // Keep game shortcuts from stepping or pausing the replay.
      if (event.key === 'Tab' || event.key === 'Escape') return close(true)
      const i = choices.indexOf(event.target)
      const n = choices.length
      const row = Math.min(n, 4)
      const index = {
        ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - row, ArrowDown: i + row,
        Home: 0, End: n - 1,
      }[event.key]
      if (index !== undefined) {
        event.preventDefault()
        choices[(index + n) % n].focus()
      }
    }
    dismiss = close
    button.setAttribute('aria-expanded', 'true')
    document.body.append(menu)
    menu.showPopover?.()
    place()
    choices.find((item) => item.getAttribute('aria-checked') === 'true')?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', (event) => {
      if (!menu.contains(event.target) && !button.contains(event.target)) close()
    }, { signal, capture: true })
    window.addEventListener('resize', place, { signal })
    window.addEventListener('scroll', place, { signal, capture: true })
    window.visualViewport.addEventListener('resize', place, { signal })
    window.visualViewport.addEventListener('scroll', place, { signal })
  })
}
