import { games } from './game-icons.js'
import { brandSvg, matchModelBrand } from '/logos.js'

const dialogs = document.getElementById('history-dialogs')
if (dialogs) dialogs.media = 'all'
// The search form, timestamps and model logos do not depend on the account.
import('./navigation.js').then(({ startNavigation }) => startNavigation()).catch(() => {
  const account = document.getElementById('account')
  account.removeAttribute('aria-busy')
  account.hidden = false
  account.querySelector('span').textContent = document.documentElement.lang === 'en' ? 'Reload' : '重新加载'
  account.onclick = () => location.reload()
})
const form = document.querySelector('.hub-search')
const submit = form.querySelector('button')
const search = document.getElementById('search')
// On small screens keep the compact navigation unchanged, with the same
// live search field next to the page title. Preserve focus and query on resize.
const compact = matchMedia('(max-width: 1020px)')
function positionSearch() {
  const focused = document.activeElement === search
  if (compact.matches) document.querySelector('.tools').append(form)
  else document.querySelector('.hub-nav').before(form)
  if (focused) search.focus({ preventScroll: true })
}
positionSearch()
compact.addEventListener('change', positionSearch)
const lang = document.documentElement.lang
const fullDate = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' })
const year = new Date().getFullYear()
const two = n => String(n).padStart(2, '0')
const icons = new Map()

function mark(el, key, svg) {
  if (!icons.has(key)) {
    el.insertAdjacentHTML('afterbegin', svg())
    icons.set(key, el.firstElementChild.cloneNode(true))
  } else el.prepend(icons.get(key).cloneNode(true))
}

function decorate(results) {
  for (const el of results.querySelectorAll('[data-icon]')) {
    const icon = games[el.dataset.icon]
    if (icon) mark(el, 'game-' + el.dataset.icon, () => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>')
  }
  for (const el of results.querySelectorAll('[data-model]')) {
    const brand = matchModelBrand(el.dataset.model)
    // Each gradient has a unique SVG id.
    if (brand === 'gemini') el.insertAdjacentHTML('afterbegin', brandSvg(brand, 'mark'))
    else if (brand) mark(el, brand, () => brandSvg(brand, 'mark'))
    else el.classList.add('unbranded')
  }
  formatTimes(results)
  const tabs = results.querySelector('.filters')
  const current = tabs.querySelector('[aria-current]')
  tabs.scrollLeft = current.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2
}

function formatTimes(results) {
  for (const el of results.querySelectorAll('time')) {
    const date = new Date(el.dateTime)
    const day = two(date.getMonth() + 1) + '-' + two(date.getDate())
    const clock = two(date.getHours()) + ':' + two(date.getMinutes())
    el.textContent = year === date.getFullYear()
      ? day + ' ' + clock + ':' + two(date.getSeconds())
      : String(date.getFullYear()).slice(-2) + '-' + day + ' ' + clock
    el.title = fullDate.format(date)
  }
}

decorate(document.getElementById('results'))

// Search also works as a plain GET form. Keep the same input while typing, in
// particular while a Chinese input method is composing a model name.
let pending, timer, liveTimer
function followLive() {
  clearTimeout(liveTimer)
  if (!document.hidden && document.querySelector('.record [data-status="live"]')) {
    liveTimer = setTimeout(() => {
      if (!pending && document.activeElement !== search) refresh(new URL(location.href), 'live')
      else followLive()
    }, 20000)
  }
}
followLive()
document.addEventListener('visibilitychange', followLive)
function cancel() {
  clearTimeout(timer)
  pending?.abort()
  const results = document.getElementById('results')
  results.removeAttribute('aria-busy')
  results.classList.remove('search-pending')
  submit.removeAttribute('aria-busy')
}
function urlForSearch() {
  const url = new URL(form.action)
  for (const [name, value] of new FormData(form)) {
    if (value.trim()) url.searchParams.set(name, value.trim())
  }
  return url
}
function setFilter(game) {
  let field = form.elements.namedItem('game')
  if (!game) return field?.remove()
  if (!field) {
    field = document.createElement('input')
    field.type = 'hidden'
    field.name = 'game'
    form.prepend(field)
  }
  field.value = game
}
async function refresh(url = urlForSearch(), mode = 'replace') {
  cancel()
  const request = new AbortController()
  pending = request
  const list = document.getElementById('results')
  const quiet = mode === 'live'
  if (!quiet) {
    list.setAttribute('aria-busy', 'true')
    submit.setAttribute('aria-busy', 'true')
  }
  // Short searches finish with only the button spinner. Preserve the previous
  // row heights on longer waits, including when the user changes the query.
  const placeholder = quiet ? null : setTimeout(() => {
    if (!request.signal.aborted) list.classList.add('search-pending')
  }, 180)
  try {
    const response = await fetch(url, {
      headers: { 'X-Arena-Fragment': 'results' },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    })
    if (!response.ok) throw Error(response.status)
    const html = await response.text()
    if (request.signal.aborted) return
    const page = document.createElement('template')
    page.innerHTML = html
    const results = page.content.querySelector('#results')
    if (!results) throw Error('Missing results')
    if (quiet) {
      // Refresh just the live rows, keeping keyboard focus and tab scroll intact.
      for (const state of list.querySelectorAll('[data-status="live"]')) {
        const row = state.closest('.record')
        const updated = results.querySelector(`[data-match="${CSS.escape(state.dataset.match)}"]`)?.closest('.record')
        if (!updated) continue
        row.href = updated.getAttribute('href')
        for (const key of ['.turns', '.end', '.state', '.watch']) {
          row.querySelector(key).replaceWith(updated.querySelector(key))
        }
        formatTimes(row)
      }
      return
    }
    list.replaceWith(results)
    decorate(results)
    setFilter(results.querySelector('[data-filter][aria-current]').dataset.filter)
    if (mode === 'push') {
      history.pushState(null, '', url)
      window.scrollTo(0, 0)
      const current = results.querySelector('[data-filter][aria-current]')
      current.focus({ preventScroll: true })
    } else if (mode === 'replace') history.replaceState(null, '', url)
  } catch (error) {
    if (!request.signal.aborted && !quiet) {
      list.removeAttribute('aria-busy')
      list.classList.remove('search-pending')
      // Preserve pagination and the game filter on a full-page retry.
      if (mode === 'pop') location.reload()
      else location.assign(url)
    }
  } finally {
    clearTimeout(placeholder)
    if (pending === request) {
      pending = null
      submit.removeAttribute('aria-busy')
      followLive()
    }
  }
}
search.addEventListener('input', e => {
  cancel()
  if (!e.isComposing) timer = setTimeout(refresh, search.value ? 140 : 0)
})
form.addEventListener('submit', event => {
  event.preventDefault()
  refresh()
})
document.addEventListener('click', e => {
  const link = e.target.closest('#results :is([data-filter], .pager a, .empty a)')
  if (!link) return
  const url = link.hasAttribute('data-filter') ? urlForSearch() : new URL(link.href)
  if (link.hasAttribute('data-filter')) {
    if (link.dataset.filter) url.searchParams.set('game', link.dataset.filter)
    else url.searchParams.delete('game')
    link.href = url.href
  }
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  e.preventDefault()
  search.value = url.searchParams.get('q') || ''
  if (url.href === location.href) return cancel()
  refresh(url, 'push')
})
window.addEventListener('popstate', () => {
  const url = new URL(location.href)
  search.value = url.searchParams.get('q') || ''
  setFilter(url.searchParams.get('game'))
  refresh(url, 'pop')
})
