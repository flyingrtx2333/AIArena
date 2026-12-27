import { account } from './account.js'
import { t } from './locale.js'
import { escHtml, shortModelName } from './providers-modal.js'
import { matchModelBrand, brandSvg } from '/logos.js'

const byId = id => document.getElementById(id)
const modelLogoSvg = label => brandSvg(matchModelBrand(label), 'model-logo')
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
  const count = Object.keys(summary.models).filter((k) => k.includes('|')).length
  const pill = byId('model-count-pill')
  pill.hidden = summary.spectator
  pill.textContent = count ? `${count} 个云模型` : '本地模式'
  pill.classList.add('ready')
}

export const LB_TABS = [
  { id: 'all', label: '总榜' },
  { id: 'starorbit', label: '星海博弈' },
  { id: 'tetris', label: '俄罗斯方块' },
  { id: 'tank', label: '坦克大战' },
  { id: 'mafia', label: '狼人杀' },
  { id: 'bubble', label: '泡岛突围' },
  { id: 'tycoon', label: '海湾大富翁' },
  { id: 'junqi', label: '四国军棋' },
  { id: 'tiandao', label: '天道争锋' },
  { id: 'sanguo', label: '三国烽火' },
]
let activeLbTab = 'all'

function formatTokens(n) {
  const num = Number(n) || 0
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`
  if (num > 0) return String(num)
  return '—'
}

function lbRowsForTab(tab) {
  const rows = summary.leaderboard || []
  if (tab === 'all') return rows
  return rows
    .map((r) => {
      const wins = r.games_breakdown?.[tab] || 0
      const matches = r.matches_breakdown?.[tab] || 0
      const tokens = r.tokens_breakdown?.[tab] || 0
      return {
        ...r,
        wins,
        matches,
        tokens,
        win_rate: matches ? wins / matches : 0,
      }
    })
    .filter((r) => r.matches > 0)
    .sort(
      (a, b) =>
        b.wins - a.wins ||
        b.win_rate - a.win_rate ||
        b.matches - a.matches ||
        String(a.model_key).localeCompare(String(b.model_key)),
    )
}

function renderLeaderboard(tab = activeLbTab) {
  activeLbTab = tab
  const modal = document.getElementById('lb-modal')
  const titleEl = modal.querySelector('.ar-modal-head h3')
  const body = document.getElementById('lb-body')
  const activeMeta = LB_TABS.find((t) => t.id === tab) || LB_TABS[0]
  if (titleEl) {
    titleEl.textContent = tab === 'all' ? '总排行榜' : `${activeMeta.label} · 排行榜`
  }

  const tabsHtml = `
    <div class="lb-tabs" role="tablist" aria-label="切换排行榜">
      ${LB_TABS.map((t) => {
        const count = lbRowsForTab(t.id).length
        const isActive = t.id === tab
        return `<button type="button" class="lb-tab${isActive ? ' active' : ''}" role="tab" aria-selected="${isActive}" data-lb-tab="${t.id}">
          <span>${escHtml(t.label)}</span><span class="lb-tab-count">${count}</span>
        </button>`
      }).join('')}
    </div>`

  const rows = lbRowsForTab(tab)
  const isAll = tab === 'all'
  const tableHtml = !rows.length
    ? `<div style="text-align:center;padding:40px 0;color:var(--muted)">该榜单暂无已完结对局</div>`
    : `
      <table class="lb-table">
        <thead>
          <tr>
            <th style="width:54px">排名</th>
            <th>模型</th>
            <th style="width:68px">胜场</th>
            <th style="width:74px">总场次</th>
            <th style="width:150px">胜率</th>
            ${isAll ? '<th>分项目胜场</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const pct = Math.round((r.win_rate || 0) * 100)
              const b = r.games_breakdown || {}
              const tok = Number(r.tokens) || 0
              const tokHtml =
                tok > 0
                  ? `<span class="lb-tok" title="累计消耗 ${tok.toLocaleString('en-US')} tokens">${formatTokens(tok)} tok</span>`
                  : `<span class="lb-tok muted" title="暂无 token 用量记录">—</span>`
              return `
                <tr>
                  <td style="font-family:var(--mono);font-weight:800;color:${i === 0 ? '#fde68a' : i === 1 ? '#e2e8f0' : i === 2 ? '#fdba74' : 'var(--muted)'}">#${i + 1}</td>
                  <td>
                    <div class="lb-model-cell">
                      ${modelLogoSvg(r.label)}
                      <div class="lb-model-info">
                        <span>${escHtml(shortModelName(r.label))}</span>
                        ${tokHtml}
                      </div>
                    </div>
                  </td>
                  <td style="font-family:var(--mono);font-weight:700;color:#6ee7b7">${r.wins}</td>
                  <td style="font-family:var(--mono);color:var(--muted)">${r.matches}</td>
                  <td>
                    <div class="lb-bar-wrap">
                      <div class="lb-bar"><i style="width:${pct}%"></i></div>
                      <span style="font-family:var(--mono);font-size:11px">${pct}%</span>
                    </div>
                  </td>
                  ${
                    isAll
                      ? `<td>
                    <span class="lb-pill">星海 ${b.starorbit || 0}</span>
                    <span class="lb-pill">方块 ${b.tetris || 0}</span>
                    <span class="lb-pill">坦克 ${b.tank || 0}</span>
                    <span class="lb-pill">狼人杀 ${b.mafia || 0}</span>
                    <span class="lb-pill">泡岛 ${b.bubble || 0}</span>
                    <span class="lb-pill">军棋 ${b.junqi || 0}</span>
                    <span class="lb-pill">天道 ${b.tiandao || 0}</span>
                    <span class="lb-pill">三国 ${b.sanguo || 0}</span>
                    <span class="lb-pill">海湾 ${b.tycoon || 0}</span>
                  </td>`
                      : ''
                  }
                </tr>`
            })
            .join('')}
        </tbody>
      </table>
    `

  body.innerHTML = tabsHtml + tableHtml
  body.querySelectorAll('[data-lb-tab]').forEach((btn) => {
    btn.onclick = () => renderLeaderboard(btn.dataset.lbTab)
  })
}

let leaderboardLoad
export async function openLeaderboard(tab = 'all') {
  leaderboard.hidden = false
  if (summary.leaderboard) return renderLeaderboard(tab)
  const body = byId('lb-body')
  body.setAttribute('aria-busy', 'true')
  body.innerHTML = '<div class="ar-rows" aria-hidden="true">' + '<i></i>'.repeat(8) + '</div>'
  try {
    leaderboardLoad ??= fetch('/api/hub/leaderboard', { cache: 'no-store', signal: AbortSignal.timeout(12000) })
      .then(response => {
        if (!response.ok) throw Error(response.status)
        return response.json()
      })
    summary.leaderboard = (await leaderboardLoad).leaderboard
    renderLeaderboard(tab)
  } catch {
    leaderboardLoad = null
    const retry = document.createElement('button')
    retry.className = 'lb-tab'
    retry.textContent = t('加载失败，请重试')
    retry.onclick = () => openLeaderboard(tab)
    body.replaceChildren(retry)
  } finally {
    body.removeAttribute('aria-busy')
  }
}

const leaderboard = byId('lb-modal')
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
  account(summary)
  const ranking = byId('btn-leaderboard')
  ranking.disabled = false
  ranking.onclick = () => openLeaderboard()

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

export function startNavigation() {
  const initial = guestNavigation
    ? Promise.resolve({ ...guestNavigation, spectator: true, models: {} })
    : loadSummary('navigation')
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

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})
