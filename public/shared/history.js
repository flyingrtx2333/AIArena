import { games } from './game-icons.js'
import { brandSvg, matchModelBrand } from '/logos.js'
import { startNavigation } from './navigation.js'

startNavigation()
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
const stamp = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const yearStamp = new Intl.DateTimeFormat(lang, { year: 'numeric', month: '2-digit', day: '2-digit' })
const year = new Date().getFullYear()

function decorate(results) {
  for (const el of results.querySelectorAll('[data-icon]')) {
    const icon = games[el.dataset.icon]
    if (icon) el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>'
  }
  for (const el of results.querySelectorAll('[data-model]')) {
    const brand = matchModelBrand(el.dataset.model)
    if (brand) el.insertAdjacentHTML('afterbegin', brandSvg(brand, 'mark'))
    else el.classList.add('unbranded')
  }
  for (const el of results.querySelectorAll('time')) {
    const date = new Date(el.dateTime)
    el.textContent = (year === date.getFullYear() ? stamp : yearStamp).format(date)
    el.title = date.toLocaleString(lang)
  }
  const tabs = results.querySelector('.filters')
  const current = tabs.querySelector('[aria-current]')
  tabs.scrollLeft = current.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2
}

decorate(document.getElementById('results'))

// Search also works as a plain GET form. Keep the same input while typing, in
// particular while a Chinese input method is composing a model name.
let pending, timer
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
async function refresh() {
  cancel()
  const url = urlForSearch()
  const request = new AbortController()
  pending = request
  const list = document.getElementById('results')
  list.setAttribute('aria-busy', 'true')
  submit.setAttribute('aria-busy', 'true')
  // Short searches finish with only the button spinner. Preserve the previous
  // row heights on longer waits, including when the user changes the query.
  const placeholder = setTimeout(() => {
    if (!request.signal.aborted) list.classList.add('search-pending')
  }, 180)
  try {
    const response = await fetch(url, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) })
    if (!response.ok) throw Error(response.status)
    const html = await response.text()
    if (request.signal.aborted) return
    const page = new DOMParser().parseFromString(html, 'text/html')
    const results = document.adoptNode(page.getElementById('results'))
    list.replaceWith(results)
    decorate(results)
    history.replaceState(null, '', url)
  } catch (error) {
    if (!request.signal.aborted) {
      list.removeAttribute('aria-busy')
      list.classList.remove('search-pending')
      // A normal submission still works if the live search request failed.
      form.submit()
    }
  } finally {
    clearTimeout(placeholder)
    if (pending === request) {
      pending = null
      submit.removeAttribute('aria-busy')
    }
  }
}
search.addEventListener('input', e => {
  cancel()
  if (!e.isComposing) timer = setTimeout(refresh, 230)
})
form.addEventListener('submit', event => {
  event.preventDefault()
  refresh()
})
document.addEventListener('click', e => {
  const tab = e.target.closest('[data-filter]')
  if (!tab) return
  const url = urlForSearch()
  if (tab.dataset.filter) url.searchParams.set('game', tab.dataset.filter)
  else url.searchParams.delete('game')
  tab.href = url.href
})
