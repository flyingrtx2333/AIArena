import { account, refreshCreditBadge } from './account.js'
import { cloudModelCount } from './model-text.js'
import { t } from './locale.js'

const byId = id => document.getElementById(id)
let summary

// A catalog update can reach a running server before its versioned URLs do.
export function filmCover({ cover, coverRevision }) {
  return coverRevision && !cover.includes('?') ? cover + '?v=' + encodeURIComponent(coverRevision) : cover
}

// The list can be ready well before its images. Keep the same image box on
// cache hits, slow downloads and missing covers, without delaying the links.
export function revealCovers(container) {
  for (const img of container.querySelectorAll('img')) {
    let retried = false
    function settle() {
      if (!img.naturalWidth && !retried && img.getAttribute('src')?.startsWith('/highlights/')) {
        // A short burst of video range requests can throttle the poster too.
        // Retry once on the original URL, only if the tile is still on screen.
        retried = true
        img.classList.add('cover-pending')
        img.onload = img.onerror = settle
        setTimeout(() => {
          if (img.isConnected && !img.naturalWidth) img.src = img.src
        }, 1800 + Math.random() * 900)
        return
      }
      img.onload = img.onerror = null
      img.classList.remove('cover-pending')
      if (!img.naturalWidth) {
        img.classList.add('cover-missing')
        img.removeAttribute('srcset')
        img.src = '/mark.svg'
      }
    }
    if (img.complete) settle()
    else {
      img.classList.add('cover-pending')
      img.onload = img.onerror = settle
    }
  }
}

export async function loadSummary(section = 'summary') {
  const response = await fetch('/api/hub/' + section, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('竞技场加载失败')
  return response.json()
}

byId('login').addEventListener('models-updated', updateModelPill)

function updateModelPill() {
  const count = cloudModelCount(summary.models)
  const pill = byId('model-count-pill')
  pill.hidden = summary.spectator
  pill.textContent = count ? `${count} 个云模型` : '本地模式'
  pill.classList.add('ready')
}

const leaderboard = byId('lb-modal')
const lbSearch = byId('lb-search')
const lbBody = byId('lb-body')
leaderboard.querySelector('h3').prepend(byId('btn-leaderboard').querySelector('svg').cloneNode(true))
let leaderboardLoad
let opening = 0
function activateHints(id) {
  const hints = byId(id)
  if (hints) {
    document.head.append(hints.content)
    hints.remove()
  }
}

function leaderboardModule() {
  activateHints('leaderboard-imports')
  return import('./leaderboard.js')
}

export async function openLeaderboard(tab = 'all') {
  const request = ++opening
  leaderboard.hidden = false
  lbSearch.value = ''
  lbSearch.disabled = true
  leaderboard.querySelector('.lb-mode').hidden = true
  lbBody.setAttribute('aria-busy', 'true')
  lbBody.innerHTML = '<div class="ar-rows" aria-hidden="true">' + '<i></i>'.repeat(10) + '</div>'
  try {
    if (!summary.ranked || !summary.leaderboard) {
      leaderboardLoad ??= loadSummary('leaderboard')
    }
    const [{ mountLeaderboard }, data] = await Promise.all([
      leaderboardModule(), leaderboardLoad || summary,
    ])
    if (opening !== request) return
    const { leaderboard: rows, ranked } = data
    Object.assign(summary, { leaderboard: rows, ranked })
    mountLeaderboard(lbBody, lbSearch, rows, tab, () => loadSummary('model-value'), ranked)
    lbSearch.disabled = false
  } catch {
    if (opening !== request) return
    leaderboardLoad = null
    const retry = document.createElement('button')
    retry.className = 'lb-retry'
    retry.textContent = t('加载失败，请重试')
    retry.onclick = () => openLeaderboard(tab)
    lbBody.replaceChildren(retry)
  } finally {
    if (opening === request) lbBody.removeAttribute('aria-busy')
  }
}

leaderboard.onclick = (e) => {
  if (e.target === leaderboard || e.target.closest('[data-lb="close"]')) leaderboard.hidden = true
}
// Local dialogs (e.g. joining by link) must be dismissible while offline too.
for (const dialog of document.querySelectorAll('dialog')) {
  const dismiss = dialog.querySelector('.dismiss')
  if (!dismiss) continue
  dismiss.onclick = () => dialog.close()
  dialog.onclick = event => {
    if (event.target !== dialog) return
    const b = dialog.getBoundingClientRect()
    if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) dialog.close()
  }
}

export function mountNavigation(data, updateMotion = () => {}) {
  summary = data
  updateModelPill()
  byId('account').removeAttribute('aria-busy')
  account(summary, () => loadSummary('navigation'))
  const ranking = byId('btn-leaderboard')
  ranking.disabled = false
  ranking.onclick = () => openLeaderboard()
  // Warm code and brand icons on intent. Fetch the standings only on click.
  if (!navigator.connection?.saveData) {
    for (const [name, selector] of [['rooms', '#btn-rooms'], ['history', '.history-link']]) {
      const link = document.querySelector(selector)
      if (!link || link.hasAttribute('aria-current')) continue
      const prime = () => activateHints(name + '-imports')
      link.addEventListener('pointerenter', prime, { once: true })
      link.addEventListener('focus', prime, { once: true })
    }
    const rooms = byId('btn-rooms')
    if (rooms && byId('rooms-covers') && !/2g/.test(navigator.connection?.effectiveType)) {
      // Passing over the link should not download the entire gallery.
      let timer
      rooms.addEventListener('pointerenter', event => {
        if (event.pointerType === 'mouse') timer = setTimeout(() => activateHints('rooms-covers'), 140)
      })
      rooms.addEventListener('pointerleave', () => clearTimeout(timer))
    }
    const warm = () => leaderboardModule().catch(() => {})
    ranking.addEventListener('pointerenter', warm, { once: true })
    ranking.addEventListener('focus', warm, { once: true })
  }

  for (const dialog of document.querySelectorAll('dialog')) {
    new MutationObserver(updateMotion).observe(dialog, { attributeFilter: ['open'] })
  }

  let priorFocus
  new MutationObserver(() => {
    const open = !leaderboard.hidden
    for (const el of document.querySelectorAll('body > header,body > main,#hub-stage,#all-games,#gallery,.arena-directory')) {
      el.inert = open
    }
    if (open) {
      priorFocus = document.activeElement
      leaderboard.querySelector('.ar-modal-close').focus()
    } else priorFocus?.focus()
    updateMotion()
  }).observe(leaderboard, { attributeFilter: ['hidden'] })
}

const guest = byId('guest-navigation')
export const guestNavigation = guest && JSON.parse(guest.textContent)

export function startNavigation(preloaded) {
  const initial = preloaded ?? (guestNavigation
    ? Promise.resolve({ ...guestNavigation, spectator: true, models: {} })
    : loadSummary('navigation'))
  return initial.then(data => {
    mountNavigation(data)
    return data
  }).catch(() => {
    byId('account').removeAttribute('aria-busy')
    const retry = byId('btn-leaderboard')
    retry.disabled = false
    retry.setAttribute('aria-label', t('重新加载'))
    retry.querySelector('span').textContent = t('重新加载')
    retry.onclick = () => location.reload()
    return null
  })
}

window.addEventListener('keydown', event => {
  if (!leaderboard.hidden && event.key === 'Escape') leaderboard.hidden = true
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
      event.target.closest('input,textarea,select,[contenteditable]') ||
      !leaderboard.hidden || document.querySelector('dialog[open]')) return
  const input = byId('search')
  if (!input.getClientRects().length) return
  event.preventDefault()
  input.focus()
  input.select()
})

// Only opt in pages that can rebuild all private content from one fresh response.
let restore
export function restoreList(read, apply) {
  let pending
  let privateView = !guestNavigation || guestNavigation.privateRooms
  let masked = []
  window.addEventListener('pagehide', event => {
    pending?.abort()
    if (!event.persisted) return
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
    leaderboard.hidden = true
    if (privateView || document.querySelector('#room-list .hall-row, #results [data-match*="--"]')) {
      // Hide before freezing so Back cannot briefly expose the previous account.
      document.body.inert = true
      masked = document.querySelectorAll('#account, #model-count-pill, #hall-mine, #room-last, #room-quick, #results, .hub-search')
      for (const node of masked) node.style.visibility = 'hidden'
    }
  })
  restore = async () => {
    pending?.abort()
    const controller = pending = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
    try {
      const data = await read(signal)
      if (controller.signal.aborted) return
      const next = data.navigation
      if (!summary || !next || next.spectator !== summary.spectator || next.can_login !== summary.can_login ||
          JSON.stringify(next.account ?? null) !== JSON.stringify(summary.account ?? null)) {
        return location.reload()
      }
      apply(data)
      privateView = Boolean(data.private || next.account || data.rooms?.length)
      Object.assign(summary, next)
      updateModelPill()
      if (next.account?.member) refreshCreditBadge()
      leaderboardLoad = null
      delete summary.leaderboard
      delete summary.ranked
      for (const node of masked) node.style.removeProperty('visibility')
      masked = []
      document.body.inert = false
    } catch {
      if (!controller.signal.aborted && document.body.inert) location.reload()
    }
  }
}

window.addEventListener('pageshow', event => {
  if (!event.persisted) return
  if (restore) restore()
  else location.reload()
})
