import { setupResults } from "./history-results.js"
import { cupIcon, games } from './game-icons.js'
import { brandSvg, matchModelBrand } from '/logos.js'

// The search form, timestamps and model logos do not depend on the account.
import('./navigation.js').then(({ startNavigation, restoreList }) => {
  restoreList(async signal => {
    cancel()
    requested = null
    const href = location.href
    const response = await fetch(href, {
      headers: { 'X-Arena-Fragment': 'restore' }, cache: 'no-store', signal,
    })
    if (!response.ok) throw Error(response.status)
    return { ...await response.json(), href }
  }, data => {
    // A newer filter or search takes precedence over a background restore.
    if (pending || location.href !== data.href) return
    replaceResults(parseResults(data.results))
    followLive()
  })
  return startNavigation()
}).catch(() => {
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

function modelIcons(results) {
  for (const el of results.querySelectorAll('[data-model]')) {
    const brand = matchModelBrand(el.dataset.model)
    // Each gradient has a unique SVG id.
    if (brand === 'gemini') el.insertAdjacentHTML('afterbegin', brandSvg(brand, 'mark'))
    else if (brand) mark(el, brand, () => brandSvg(brand, 'mark'))
    else el.classList.add('unbranded')
  }
}

function decorate(results) {
  for (const el of results.querySelectorAll('[data-icon]')) {
    const icon = el.dataset.icon === 'cup' ? cupIcon : games[el.dataset.icon]
    if (icon) mark(el, 'game-' + el.dataset.icon, () => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>')
  }
  for (const lineup of results.querySelectorAll('.lineup')) modelIcons(lineup)
  const picker = results.querySelector('[data-key=model]')
  if (picker) setupModelSearch(picker)
  formatTimes(results)
  setupResults(results, modelIcons)
  const tabs = results.querySelector('.filters')
  const current = tabs.querySelector('[aria-current]')
  tabs.scrollLeft = current.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2
}

function setupModelSearch(picker) {
  const input = picker.querySelector('input[type=search]')
  const options = [...picker.querySelectorAll('button[data-model]')]
  const norm = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  input.oninput = () => {
    const q = norm(input.value)
    for (const item of options) item.hidden = !item.dataset.terms.split(' ').some(term => norm(term).includes(q)) &&
      !norm(item.textContent).includes(q)
    picker.querySelector('.no-model').hidden = options.some(item => !item.hidden)
  }
  input.onkeydown = e => {
    if (e.isComposing || !input.value.trim() || !['Enter', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const first = options.find(item => !item.hidden)
    if (e.key === 'Enter') first?.click()
    else first?.focus()
  }
  picker.ontoggle = () => {
    if (!picker.open) {
      input.value = ''
      input.oninput()
      return
    }
    if (!picker.dataset.ready) {
      modelIcons(picker)
      picker.dataset.ready = 'true'
    }
    input.focus({ preventScroll: true })
    picker.querySelector('form').scrollTop = 0
  }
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
let pending, timer, liveTimer, requested
function followLive() {
  clearTimeout(liveTimer)
  if (!document.hidden && document.querySelector('.record [data-status="live"], #results > [name=status][value=live]')) {
    liveTimer = setTimeout(() => {
      if (!pending && document.activeElement !== search && !document.querySelector('.refine details[open]'))
        refresh(new URL(location.href), 'live')
      else followLive()
    }, 20000)
  }
}
followLive()
document.addEventListener('visibilitychange', followLive)
function cancel() {
  clearTimeout(timer)
  pending?.abort()
  pending = null
  const results = document.getElementById('results')
  results.removeAttribute('aria-busy')
  results.classList.remove('search-pending')
  submit.removeAttribute('aria-busy')
}
function urlForSearch() {
  // Keep rapid successive selections even if an earlier fragment is still in flight.
  const url = new URL(requested || form.action)
  if (!requested) url.search = new URLSearchParams(new FormData(form))
  url.searchParams.delete('page')
  if (search.value.trim()) url.searchParams.set('q', search.value.trim())
  else url.searchParams.delete('q')
  return url
}
function parseResults(html) {
  const page = document.createElement('template')
  page.innerHTML = html
  const results = page.content.querySelector('#results')
  if (!results) throw Error('Missing results')
  return results
}

function replaceResults(results) {
  const match = document.activeElement?.closest('#results .record')?.querySelector('[data-match]')?.dataset.match
  document.getElementById('results').replaceWith(results)
  decorate(results)
  if (match) results.querySelector('[data-match="' + CSS.escape(match) + '"]')?.closest('a')?.focus({ preventScroll: true })
}

async function refresh(url = urlForSearch(), mode = 'replace', focusKey) {
  cancel()
  const request = new AbortController()
  pending = request
  const list = document.getElementById('results')
  const quiet = mode === 'live'
  if (!quiet) {
    requested = url.href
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
    const results = parseResults(html)
    if (quiet && (list.querySelector('details[open]') || document.activeElement === search)) return
    if (quiet && url.searchParams.get('status') !== 'live') {
      // Refresh just the live rows, keeping keyboard focus and tab scroll intact.
      for (const state of list.querySelectorAll('[data-status="live"]')) {
        const row = state.closest('.record')
        const updated = results.querySelector(`[data-match="${CSS.escape(state.dataset.match)}"]`)?.closest('.record')
        if (!updated) continue
        row.href = updated.getAttribute('href')
        if (row.classList.contains('cup')) row.querySelector('.lineup').replaceWith(updated.querySelector('.lineup'))
        for (const key of ['.turns', '.end', '.state', '.watch']) {
          row.querySelector(key).replaceWith(updated.querySelector(key))
        }
        formatTimes(row)
      }
      return
    }
    replaceResults(results)
    if (mode === 'push') {
      // Keep the current game only if it belongs to the selected category.
      if (!results.querySelector('[data-filter][aria-current]').dataset.filter) url.searchParams.delete('game')
      history.pushState(null, '', url)
      window.scrollTo(0, 0)
      const current = (focusKey === 'mine' && results.querySelector('.mine-filter')) ||
        (focusKey && results.querySelector('[data-key="' + focusKey + '"] summary')) ||
        results.querySelector('[data-filter][aria-current]')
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
      requested = null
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
document.addEventListener('submit', event => {
  const menu = event.target.closest('.refine details')
  if (!menu) return
  event.preventDefault()
  const url = urlForSearch()
  const params = url.searchParams
  const key = menu.dataset.key
  if (key === 'period') {
    for (const field of ['period', 'from', 'to', 'tz']) params.delete(field)
  }
  if (event.target.matches('.dates')) {
    const dates = new FormData(event.target)
    for (const field of ['from', 'to']) if (dates.get(field)) params.set(field, dates.get(field))
    if (params.has('from') || params.has('to'))
      params.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  } else {
    const value = event.submitter.value
    if (value) params.set(key, value)
    else params.delete(key)
  }
  menu.open = false
  menu.querySelector('summary').focus({ preventScroll: true })
  refresh(url, 'push', key)
})
document.addEventListener('keydown', event => {
  const menu = event.target.closest('.refine details[open]')
  if (!menu || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    menu.open = false
    menu.querySelector('summary').focus()
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.target.type === 'date') return
  const items = [...menu.querySelectorAll('button:not([hidden])')]
  const index = items.indexOf(event.target)
  event.preventDefault()
  items[event.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length : index) - 1].focus()
})
function dismissMenus(event) {
  const open = document.querySelector('.refine details[open]')
  if (open && !open.contains(event.target)) open.open = false
}
document.addEventListener('pointerdown', dismissMenus)
document.addEventListener('focusin', dismissMenus)
document.addEventListener('click', e => {
  const link = e.target.closest('#results :is([data-filter], .mine-filter, .pager a, .empty a, .reset)')
  if (!link) return
  const mine = link.matches('.mine-filter')
  const url = mine || link.hasAttribute('data-filter') ? urlForSearch() : new URL(link.href)
  if (mine) {
    if (url.searchParams.has('mine')) url.searchParams.delete('mine')
    else url.searchParams.set('mine', '1')
    link.href = url.href
  } else if (link.hasAttribute('data-filter')) {
    if (link.dataset.filter) url.searchParams.set('game', link.dataset.filter)
    else url.searchParams.delete('game')
    link.href = url.href
  }
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  e.preventDefault()
  search.value = url.searchParams.get('q') || ''
  if (url.href === location.href) {
    requested = null
    return cancel()
  }
  refresh(url, 'push', mine ? 'mine' : undefined)
})
window.addEventListener('popstate', () => {
  const url = new URL(location.href)
  search.value = url.searchParams.get('q') || ''
  refresh(url, 'pop')
})
