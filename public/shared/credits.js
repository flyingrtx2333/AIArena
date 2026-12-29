import { english } from './locale.js'
import { escHtml as esc } from './model-text.js'

const tr = (zh, en) => english ? en : zh
const logNames = {
  welcome: tr('新人领取', 'Welcome'), weekly: tr('每周补充', 'Weekly refill'),
  grant: tr('Pro 试用', 'Pro trial'), revoke: tr('取消试用', 'Trial cancelled'),
  usage: tr('模型用量', 'Model usage'),
  expire: tr('试用到期', 'Trial expired'), hold: tr('开局冻结', 'Reserved'),
  settle: tr('已结算', 'Settled'), refund: tr('故障退回', 'Refund'),
}
const game = key => key === 'mafia' ? tr('狼人杀', 'Mafia') : tr('四国军棋', 'Junqi')
const fmt = stamp => new Date(stamp * 1000).toLocaleString(english ? 'en' : 'zh-CN', {dateStyle:'short', timeStyle:'short'})
export const creditNumber = n => n && Math.abs(n) < .01 ? (n < 0 ? '−' : '') + '‹0.01' :
  Number(n).toLocaleString(english ? 'en' : 'zh-CN', {maximumFractionDigits: 2, useGrouping: false})
const points = n => creditNumber(n) + tr(' 积分', ' credits')

export function offerLabel(offer) {
  if (offer.rate === 0) return tr('暂不扣积分', 'No credit charge')
  return (offer.pro ? 'Pro · ' : '') + (offer.rate / 100) + '×'
}

export function claimText(info) {
  return (info.welcome ? tr('领取新人积分', 'Welcome') : tr('每周补充', 'Weekly refill')) + ' +' + creditNumber(info.reward)
}

export function creditBadge(button, wallet) {
  let badge = button.querySelector('.credit-badge')
  if (!badge) {
    badge = document.createElement('small')
    badge.className = 'credit-badge'
    button.append(badge)
  }
  badge.textContent = (wallet.pro ? 'Pro · ' : '') + (wallet.reward ? tr('领取 ', 'Claim ') + creditNumber(wallet.reward) : points(wallet.balance))
  button.title = tr('个人中心 · ', 'Profile · ') + badge.textContent
}

export function memberCredits(root, api, button, detail) {
  let page = 0
  async function load(operation = 'read', before = 0) {
    const pending = ++page
    root.setAttribute('aria-busy', 'true')
    root.inert = true
    try {
      const w = await api('member/credits', { operation, before })
      if (page !== pending || !root.isConnected) return
      creditBadge(button, w)
      if (!before) {
        const amount = (w.pro ? 'Pro · ' : '') + points(w.balance)
        const weekly = w.weekly ?? 150
        const action = w.reward ? '<button type="button" data-claim>' + claimText(w) + '</button>' : ''
        root.innerHTML = '<div class="wallet-line">' +
          (detail ? '<strong>' + amount + '</strong>' : '<button type="button" data-page="credits">' + amount + ' ›</button>') +
          (action || (detail ? '' : '<button type="button" data-page="credits">' + tr('积分明细', 'Activity') + ' ›</button>')) + '</div>'
        if (!detail) return
        root.insertAdjacentHTML('beforeend', '<div class="wallet-split">' +
          [tr('赠分 ', 'Free ') + creditNumber(w.gift), 'Pro ' + creditNumber(w.trial), ...(w.frozen ? [tr('冻结 ', 'Held ') + creditNumber(w.frozen)] : [])].map(v => '<span>' + v + '</span>').join('') +
          '</div><p>' + (weekly ? tr('赠分仅限基础模型，每周一可补至 ' + weekly + ' 分。', 'Free credits cover basic models. Refill to ' + weekly + ' on Mondays.') :
            tr('赠分仅限基础模型，每周补分已暂停。', 'Free credits cover basic models. Weekly refills are paused.')) +
          (w.pro ? '<br>' + tr('Pro 试用至 ', 'Trial until ') + fmt(w.until) : '') +
          '</p><div class="wallet-items"></div>')
      }
      if (detail) {
        const list = root.querySelector('.wallet-items')
        list.querySelector('[data-before]')?.remove()
        const rows = w.entries.map(r => '<div><span>' + (r.game ? game(r.game) + ' · ' : '') + esc(logNames[r.kind]) +
          '<time>' + fmt(r.stamp) + '</time></span><b>' + (r.amount > 0 ? '+' : '') + (r.amount ? creditNumber(r.amount) : '—') + '</b></div>')
        list.insertAdjacentHTML('beforeend', rows.join('') || '<p>' + tr('暂无记录', 'No activity') + '</p>')
        if (w.more) list.insertAdjacentHTML('beforeend','<button type="button" data-before="' + w.entries.at(-1).seq + '">' + tr('更早记录','Older activity') + '</button>')
      }
    } catch (e) {
      root.textContent = e.message + ' '
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.dataset.retry = '1'
      retry.textContent = tr('重试', 'Retry')
      root.append(retry)
    } finally {
      root.inert = false
      root.removeAttribute('aria-busy')
    }
  }
  root.onclick = e => {
    if (e.target.hasAttribute('data-claim')) load('claim')
    else if (e.target.dataset.before) load('read', Number(e.target.dataset.before))
    else if (e.target.dataset.retry) load()
  }
  load()
}
