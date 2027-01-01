import { createUsageModal } from '/shared/usage-modal.js'
import { roomRequest } from '/shared/room-api.js'
import { escHtml as esc } from '/shared/model-text.js'
import { money, tone, signed } from './market.js'

const usage = createUsageModal({game:'wallstreet'})

export async function showUsage(target, players) {
  const names = Object.fromEntries(Object.entries(players || {}).map(([s,p]) => [s,p.name]))
  async function load() {
    const {calls} = target ? await roomRequest('wallstreet_usage',target) : {calls:[]}
    return {match:{id:target?.match || target?.replay, names}, calls, currentOnly:true,
      matches:[], models:{}, refresh:target?.match ? load : null}
  }
  usage.open(await load())
}

export async function showHistory(api, sheet) {
  const {matches} = await api('status')
  const items = matches.filter(m => m.roomSeats && m.result).map(m => ({
    id:m.id, latest:m.latest, created:m.created*1000, equity:m.summary[m.me].equity,
  })).sort((a,b)=>b.created-a.created)
  const details = document.getElementById('details')
  const time = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
  function list() {
    sheet('历史对局',items.map((m,i)=>`<button class="row record" data-record="${i}">
      <span><b>模型房 #${Math.abs(m.id)}</b><small>${time.format(m.created)}</small></span>
      <span class="result"><small>我的净资产</small>${money(m.equity)}</span> ›
    </button>`).join('') || '<p class="empty">还没有已结算的对局</p>')
    for (const b of details.querySelectorAll('[data-record]')) b.onclick = async () => {
      const item = items[b.dataset.record]
      b.disabled = true
      try {
        const {state} = await api('frame?id='+item.id+'&turn='+item.latest)
        if (!b.isConnected || !b.closest('dialog').open) return
        review(item,state)
      } catch (err) {
        if (b.isConnected) b.textContent = err.message
      }
    }
  }
  function review(item,st) {
    const players = Object.values(st.players).sort((a,b)=>b.equity-a.equity)
    const days = Array.from({length:st.day}, (_,i)=>st.day-i).map(day => {
      const lines = st.log.filter(r=>r.day===day && r.kind!=='market').map(r=>{
        const speaker = r.kind==='dm' ? st.players[r.seat].name+' → '+st.players[r.to].name :
          r.kind==='official' ? '交易所' : r.kind==='fill' ? '我的成交' : st.players[r.seat].name
        return `<p><strong>${esc(speaker)}</strong> ${r.stock ? esc(st.stocks[r.stock].name) : ''}　${esc(r.text)}</p>`
      })
      return `<details><summary>第 ${day} 日</summary>${lines.join('')}</details>`
    })
    sheet('收盘复盘',`<div class="send"><button id="records-back">‹ 历史对局</button><button id="records-usage">AI 用量</button></div>
      <h3>排名与累计盈亏</h3>
      ${players.map(p=>`<div class="row"><span>#${players.findIndex(other=>other.equity===p.equity)+1}</span><b>${esc(p.name)}</b>
      <span class="value ${tone(p.equity-st.capital)}">${signed(p.equity-st.capital)}</span></div>`).join('')}
      <h3>每日消息与成交</h3>${days.join('')}`)
    document.getElementById('records-back').onclick = list
    document.getElementById('records-usage').onclick = async () => {
      const dialog = details.closest('dialog')
      dialog.close()
      try { await showUsage({replay:item.id},st.players) }
      catch (err) { sheet('AI 用量',`<p>${esc(err.message)}</p>`) }
    }
  }
  list()
}
