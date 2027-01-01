import { createUsageModal } from '/shared/usage-modal.js'
import { roomRequest } from '/shared/room-api.js'
import { escHtml as esc } from '/shared/model-text.js'
import { money, tone, signed } from './market.js'

const usage = createUsageModal({ game: 'wallstreet' })

export async function showUsage(target, players, arenaMatch = null, models = {}) {
  if (arenaMatch) {
    async function loadArena() {
      const res = await fetch('/api/games/wallstreet/calls?id=' + arenaMatch.id, {
        cache: 'no-store', signal: AbortSignal.timeout(15000),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || '读取用量失败')
      return {
        match: arenaMatch, calls: data.rows || data.calls || [], currentOnly: true,
        matches: [], models, refresh: loadArena,
      }
    }
    usage.open(await loadArena())
    return
  }
  const names = Object.fromEntries(Object.entries(players || {}).map(([s, p]) => [s, p.name]))
  async function load() {
    const { calls } = target ? await roomRequest('wallstreet_usage', target) : { calls: [] }
    return {
      match: { id: target?.match || target?.replay, names }, calls, currentOnly: true,
      matches: [], models: {}, refresh: target?.match ? load : null,
    }
  }
  usage.open(await load())
}

export async function showHistory(api, sheet, onSelectArena) {
  const { matches } = await api('status')
  const items = matches.filter(m => m.roomSeats && m.result || !m.roomSeats).map(m => ({
    id: m.id, latest: m.latest, created: m.created * 1000,
    isRoom: !!m.roomSeats,
    result: m.result || '',
    seats: m.config?.seats?.length || Object.keys(m.summary || {}).length,
    equity: m.roomSeats ? m.summary[m.me]?.equity : null,
  })).sort((a, b) => b.created - a.created)
  const details = document.getElementById('details')
  const time = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  function list() {
    sheet('历史对局', items.map((m, i) => m.isRoom
      ? `<button class="row record" data-record="${i}">
          <span><b>模型房 #${Math.abs(m.id)}</b><small>${time.format(m.created)} · ${m.seats} 席</small></span>
          <span class="result"><small>我的净资产</small>${money(m.equity)}</span> ›
        </button>`
      : `<button class="row record" data-record="${i}">
          <span><b>AI 对局 #${m.id}</b><small>${time.format(m.created)} · ${m.seats} AI · ${m.latest} 节点</small></span>
          <span class="result"><small>${m.result ? '已结算' : '进行中'}</small>${m.result ? esc(m.result.split(' · ')[0]) : '查看回放'}</span> ›
        </button>`
    ).join('') || '<p class="empty">还没有历史对局</p>')
    for (const b of details.querySelectorAll('[data-record]')) b.onclick = async () => {
      const item = items[b.dataset.record]
      if (!item.isRoom) {
        details.closest('dialog').close()
        onSelectArena?.(item.id)
        return
      }
      b.disabled = true
      try {
        const { state } = await api('frame?id=' + item.id + '&turn=' + item.latest)
        if (!b.isConnected || !b.closest('dialog').open) return
        review(item, state)
      } catch (err) {
        if (b.isConnected) b.textContent = err.message
      }
    }
  }
  function review(item, st) {
    const players = Object.values(st.players).sort((a, b) => b.equity - a.equity)
    const days = Array.from({ length: st.day }, (_, i) => st.day - i).map(day => {
      const lines = st.log.filter(r => r.day === day && r.kind !== 'market').map(r => {
        const speaker = r.kind === 'dm' ? st.players[r.seat].name + ' → ' + st.players[r.to].name :
          r.kind === 'official' ? '交易所' : r.kind === 'fill' ? '我的成交' : st.players[r.seat].name
        return `<p><strong>${esc(speaker)}</strong> ${r.stock ? esc(st.stocks[r.stock].name) : ''}　${esc(r.text)}</p>`
      })
      return `<details><summary>第 ${day} 日</summary>${lines.join('')}</details>`
    })
    sheet('收盘复盘', `<div class="send"><button id="records-back">‹ 历史对局</button><button id="records-usage">AI 用量</button></div>
      <h3>排名与累计盈亏</h3>
      ${players.map(p => `<div class="row"><span>#${players.findIndex(other => other.equity === p.equity) + 1}</span><b>${esc(p.name)}</b>
      <span class="value ${tone(p.equity - st.capital)}">${signed(p.equity - st.capital)}</span></div>`).join('')}
      <h3>每日消息与成交</h3>${days.join('')}`)
    document.getElementById('records-back').onclick = list
    document.getElementById('records-usage').onclick = async () => {
      const dialog = details.closest('dialog')
      dialog.close()
      try { await showUsage({ replay: item.id }, st.players) }
      catch (err) { sheet('AI 用量', `<p>${esc(err.message)}</p>`) }
    }
  }
  list()
}
