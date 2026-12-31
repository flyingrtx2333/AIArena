import { localPath } from '/shared/locale.js'
import { createModelPicker, createProvidersModal, escHtml as esc } from '/shared/providers-modal.js'
import { gameReady, gameFailed } from '/shared/game-loading.js'
import { mountRoom } from '/shared/room-table.js'
import { roomPlayers, portrait } from '/shared/room-players.js'
import { chart, quoteButtons, money, signed, tone } from './market.js'
import { rank, drawSeats } from './seats.js'
import { cancelShots, replayLine, stageTurn, waitingFor } from './motion.js'
import { rememberClose, showHistory, showUsage } from './records.js'

const $ = id => document.getElementById(id)
const home = localPath('/games/wallstreet')
const storage = 'wallstreet.practice'
const labels = {bull:'利好',flat:'中性',bear:'利空'}
let state, people, me, match, token, ticket, busy, paused, toastTimer
let selected = 'NVA', tab = 'all', recipient = '', side = 'flat', direction = 1
let profiles
function notice(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { $('toast').hidden = true },4200)
}
function sheet(title, html) {
  $('title').textContent = title
  $('details').innerHTML = html
  $('details').scrollTop = 0
  $('sheet').showModal()
}
$('close').onclick = () => $('sheet').close()
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close() }
$('rules').onclick = () => sheet('规则介绍',`
  <p>你和 6 名 AI 各带 10 万虚拟资金入场，12 个交易日后按净资产排名。三只股票都是虚构的。</p>
  <h3>开盘前 · 传消息</h3>
  <p>每天两席提前拿到同一份真实公告。选一只股票，可以在公屏发利好、利空或喊单，同时给一人发私信。大家同时亮出发言，消息可真可假，也能保持沉默。</p>
  <h3>盘中 · 下单</h3>
  <p>读完消息再选一只股票买卖，或观望。买入先回补空仓，卖出先平掉多仓，超出持仓的部分会反向开仓。按当前参考价，持仓总市值上限为净资产的 2 倍。</p>
  <h3>收盘 · 验消息</h3>
  <p>订单同时撮合，净买入推高成交价，净卖出压低成交价。发言只通过别人的订单影响价格。随后真实公告和市场波动决定收盘价。红涨绿跌，虚线左侧为开局前的模拟行情。</p>
  <p>净资产不超过持仓总市值的 25% 会被强平，强平也会冲击行情。净资产不大于零时爆仓出局。最后一天按收盘价计分，私聊始终只对收发双方可见。</p>`)

const providers = createProvidersModal({onUpdate(models, next) {
  profiles = next
  return room.refresh()
}})
const room = mountRoom({
  game:'wallstreet', fixedSeats:true, picker:createModelPicker(), notice,
  manage:() => providers.open(profiles),
  exit:() => location.replace(home),
  update(next, old, table) {
    $('setup').hidden = !!next.state
    $('floor').hidden = !next.state
    $('btn-rooms').hidden = !!next.state
    $('restart').hidden = true
    if (!next.state) {
      cancelShots()
      state = null
      const count = Object.values(next.models || {}).filter(m => m && m !== 'local').length
      $('cost').textContent = count ? `已选 ${count} 个模型席位，每席每天决策 2 次，整局至多 ${count*24} 次，失败重试另计。` : '当前全员使用本地策略'
      return
    }
    paused = next.paused && (next.pause_reason || '对局已暂停')
    render(next.state, table.people, next.me, next.match, next.prompt?.ticket)
  },
})

$('btn-usage').onclick = async () => {
  const {id,match} = room.data || {}
  try { await showUsage(match ? {id,match} : null,room.people || people) }
  catch (err) { notice(err.message) }
}
$('btn-matches').onclick = async () => {
  try { await showHistory(api,sheet) }
  catch (err) { notice(err.message) }
}
const newModal = $('new-modal')
$('btn-new').onclick = () => newModal.showModal()
$('btn-rooms').onclick = e => {
  if (!room.active) return
  e.preventDefault()
  $('room-panel').querySelector('[data-model]')?.focus()
}
newModal.querySelector('header button').onclick = () => newModal.close()
newModal.addEventListener('click', e => {
  if (e.target===newModal || e.target.closest('.choices > *')) newModal.close()
}, true)

async function api(path, body) {
  const response = await fetch('/api/games/wallstreet/'+path, {
    cache:'no-store', signal:AbortSignal.timeout(15000),
    ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '读取对局失败')
  return data
}

async function practice(action, order) {
  const result = await api('practice',{action, token, turn:state?.turn, order})
  token = result.token
  try { sessionStorage.setItem(storage,token) } catch {}
  rememberClose(result.state, token)
  const seats = {A:{human:true,name:'我'}}
  for (const [s,avatar] of Object.entries(result.cast))
    seats[s] = {model:'local',avatar,name:result.state.players[s].name}
  render(result.state, roomPlayers(seats), 'A', token, true)
}

async function submit(order) {
  if (busy || !ticket) return
  busy = true
  $('action').inert = true
  $('action').classList.add('sending')
  if (!room.active) waitingFor(state.seats.filter(s=>s!==me && state.players[s].alive))
  try {
    if (room.active) await room.act('submit',JSON.stringify(order))
    else await practice('move',order)
  } catch (e) {
    if (!room.active) waitingFor([])
    notice(e.message)
  } finally {
    busy = false
    $('action').inert = false
    $('action').classList.remove('sending')
  }
}

const name = s => esc(people[s].name)
const tag = r => `<button data-stock="${r.stock}" class="tag ${r.side}">${esc(state.stocks[r.stock].name)} · ${labels[r.side]}</button>`
function balance() {
  const mine = state.mine, pnl = mine.equity-state.capital
  const day = String(state.day).padStart(2,'0')
  $('balance').innerHTML = `
    <div class="day"><b>第 ${day} <small>/ ${state.days} 日</small></b>
      <span>${({news:'盘前发言',trade:'同步交易',end:'终局结算'})[state.phase]}</span></div>
    <div class="equity"><small>我的净资产 <button id="standings">#${rank(state,me)} / 7 ↗</button></small><b>${money(mine.equity)}</b></div>
    <div><small>累计盈亏</small><b class="${tone(pnl)}">${signed(pnl)}</b></div>
    <div><small>现金</small><b>${money(mine.cash)}</b></div>
    <div><small>持仓杠杆</small><b>${mine.equity>0 ? (mine.exposure/mine.equity).toFixed(2)+'×' : '—'}</b></div>`
  $('standings').onclick = standings
  $('pocket').querySelector('span').textContent = '现金 '+money(mine.cash)+'　杠杆 '+(mine.equity>0 ? (mine.exposure/mine.equity).toFixed(2)+'×' : '—')
}
$('show-chart').onclick = e => {
  const expanded = $('market').classList.toggle('open')
  e.currentTarget.setAttribute('aria-expanded',String(expanded))
  e.currentTarget.textContent = expanded ? '收起行情 ▴' : '展开行情 ▾'
}
function standings() {
  const seats = [...state.seats].sort((a,b) => state.players[b].equity-state.players[a].equity)
  sheet('净资产排名', seats.map(s => {
    const p = state.players[s]
    return `<div class="row"><span>#${rank(state,s)}</span>${portrait(people[s])}
      <b>${s===me?'我':name(s)}</b>
      <span class="value ${tone(p.equity-state.capital)}">${money(p.equity)}${p.alive?'':' · 爆仓'}</span></div>`
  }).join(''))
}

function message(r) {
  if (r.kind==='official') return `<article class="official"><b>交易所公告</b> ${tag(r)}<p>${esc(r.text)}</p></article>`
  if (r.kind==='market' || r.kind==='fill') return `<p class="print ${r.side}"><span>${r.kind==='fill'?'我的成交 · ':''}${esc(state.stocks[r.stock].name)}</span>${esc(r.text)}</p>`
  if (r.kind==='liquidation') return `<p class="alert">${name(r.seat)} · ${esc(r.text)}</p>`
  const dm = r.kind==='dm', other = r.seat===me ? r.to : r.seat
  const author = dm && r.seat===me ? '发给 '+name(r.to) : name(r.seat)
  return `<article class="msg ${dm?'dm':''}">
    <button aria-label="${author}" data-seat="${other || me}">${portrait(people[other || me])}</button>
    <div><b translate="no">${author}</b>${dm?'<em>私聊</em>':''}
    ${dm?`<button data-stock="${r.stock}" class="tag">${esc(state.stocks[r.stock].name)}</button>`:tag(r)}
    ${r.seat===me ? '' : `<button data-recite="${state.log.indexOf(r)}" title="重看发言" aria-label="重看${author}的发言">▶</button>`}
    <p translate="no">${esc(r.text)}</p></div>
  </article>`
}
function feed() {
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed',b.dataset.tab===tab)
  const inbox = state.log.filter(r => r.kind==='dm' && r.to===me && r.day===state.day)
  $('unread').textContent = inbox.length || ''
  const tip = state.mine.tip
  $('tip').hidden = !tip
  if (tip) $('tip').innerHTML = `<b>独家线报</b> ${tag(tip)}<p>${esc(tip.text)}</p>`
  const items = state.log.filter(r => tab==='all' || (tab==='report' ? !['news','dm'].includes(r.kind) : r.kind===tab))
  let html = ''
  if (!state.turn && tab==='all') html = `<div class="open-paper">
    <img src="/shared/room-wallstreet.webp" alt="华尔街牛熊交锋">
    <div><h3>开盘前，谁先放消息？</h3>
    <p>两位交易员已经提前拿到今天的公告。你可以公开喊单，也可以私下找人联手。</p>
    <p>各席发言同时揭晓，读完消息再下单。</p></div></div>`
  for (let day=state.day;day>=1;day--) {
    const rows = items.filter(r => r.day===day)
    if (!rows.length) continue
    const reports = rows.filter(r => !['news','dm'].includes(r.kind))
    html += `<div class="date">第 ${day} 日</div>`
    html += ['official','fill','market','liquidation'].flatMap(kind => reports.filter(r=>r.kind===kind)).map(message).join('')
    html += rows.filter(r => r.kind==='dm' || r.kind==='news').map(message).join('')
  }
  const empty = {all:'暂无消息',news:'各席发言后同时公开',dm:'还没有私聊记录',report:'收盘后显示公告和成交记录'}
  $('tape').innerHTML = html || `<p class="empty">${empty[tab]}</p>`
  $('feed').scrollTop = 0
}

function recipientSheet() {
  sheet('选择私聊对象',state.seats.filter(s=>s!==me && state.players[s].alive).map(s =>
    `<button class="row" data-recipient="${s}">${portrait(people[s])}<b>${name(s)}</b><span class="value">${money(state.players[s].equity)}</span></button>`).join(''))
}
function selectRecipient(s) {
  if (recipient !== s && $('dm').value.trim()) {
    $('dm').value = ''
    notice('已切换收件人，请重新填写私信')
  }
  recipient = s
  $('who').innerHTML = s ? portrait(people[s])+name(s)+' ▾' : '私聊对象 ▾'
  $('dm').disabled = !s
  $('dm').placeholder = s ? '仅对方可见，最多 80 字' : '选择一人私聊，可留空'
  if (s) $('dm').focus()
  newsLabel()
}
function newsLabel() {
  $('post').textContent = $('public').value.trim() || $('dm').value.trim() ? '发送并看盘 →' : '保持沉默 →'
}
function newsForm() {
  $('action').innerHTML = `<form id="news-form">
    <header><h2>发布消息 · <span class="stock-name"></span></h2>
      <div class="switch">${['bull','flat','bear'].map(k=>`<button type="button" class="${k}" data-side="${k}" aria-pressed="${side===k}">${labels[k]}</button>`).join('')}</div>
    </header>
    <label class="line"><b>公屏</b><input id="public" maxlength="80" autocomplete="off" placeholder="发布消息或喊单，可留空" aria-label="公屏消息"></label>
    <div class="line"><button type="button" id="who"></button><input id="dm" maxlength="80" autocomplete="off" aria-label="私聊消息"></div>
    <div class="send"><small>公开与私聊同时发送，之后下单</small><button id="post" class="primary"></button></div>
  </form>`
  selectRecipient('')
  $('who').onclick = recipientSheet
  $('public').oninput = $('dm').oninput = newsLabel
  for (const button of document.querySelectorAll('[data-side]')) button.onclick = () => {
    side = button.dataset.side
    for (const b of document.querySelectorAll('[data-side]')) b.setAttribute('aria-pressed',b===button)
  }
  $('news-form').onsubmit = e => {
    e.preventDefault()
    submit({stock:selected,side,public:$('public').value.trim(),to:recipient,dm:$('dm').value.trim()})
  }
}

function updateOrder() {
  const mine = state.mine, qty = Number($('qty').value)
  const max = mine.limits[selected][direction>0?'buy':'sell']
  $('qty').max = max
  $('max').textContent = '可'+(direction>0?'买 ':'卖 ')+max.toLocaleString('en-US')+' 股'
  const valid = Number.isInteger(qty) && qty>0 && qty<=max
  const position = mine.positions[selected]+qty*direction
  $('order').disabled = !valid
  $('estimate').textContent = valid ? `预计持仓　${position ? (position>0?'多 ':'空 ')+Math.abs(position)+' 股' : '空仓'}` :
    (qty>max ? '超出可交易股数' : '填写整数股数')
  $('flatten').disabled = !mine.positions[selected]
  $('order').textContent = direction>0?'确认买入':'确认卖出'
  for (const b of document.querySelectorAll('[data-direction]')) b.setAttribute('aria-pressed',+b.dataset.direction===direction)
}
function tradeForm() {
  $('action').innerHTML = `<form id="trade-form">
    <header><h2>委托 · <span class="stock-name"></span></h2>
      <div class="switch"><button type="button" data-direction="1" class="bull">买入 / 回补</button><button type="button" data-direction="-1" class="bear">卖出 / 做空</button></div>
    </header>
    <div class="quantity"><label class="line"><input type="number" id="qty" min="1" step="1" inputmode="numeric" required aria-label="委托股数" placeholder="委托股数"><b>股</b></label>
    <div class="lots">${[25,50,100].map(n=>`<button type="button" data-pct="${n}">${n}%</button>`).join('')}<button id="flatten" type="button">平仓</button></div></div>
    <div class="estimate"><span id="max"></span><span id="estimate"></span></div>
    <div class="send"><small>按全场净订单统一撮合</small><button type="button" id="hold">观望</button><button class="primary" id="order"></button></div>
  </form>`
  $('qty').oninput = updateOrder
  for (const b of document.querySelectorAll('[data-direction]')) b.onclick = () => {
    direction = +b.dataset.direction
    updateOrder()
  }
  for (const b of document.querySelectorAll('[data-pct]')) b.onclick = () => {
    $('qty').value = Math.floor(Number($('qty').max)*+b.dataset.pct/100) || ''
    updateOrder()
  }
  $('flatten').onclick = () => {
    const pos = state.mine.positions[selected]
    direction = -Math.sign(pos)
    $('qty').value = Math.abs(pos)
    updateOrder()
  }
  $('hold').onclick = () => submit({stock:selected,qty:0})
  $('trade-form').onsubmit = e => {
    e.preventDefault()
    submit({stock:selected,qty:direction*Number($('qty').value)})
  }
}

function finish() {
  const reversals = state.reversals
  $('action').innerHTML = `<div class="end"><h2>${esc(state.result)}</h2>
    <p>你的排名 #${rank(state,me)}　·　累计盈亏 ${signed(state.mine.equity-state.capital)}</p>
    <div class="send"><button id="ranking">最终排名</button><button id="reveal">反向操作 ${reversals.length}</button>
    <button class="primary" id="again">再来一局</button></div></div>`
  $('ranking').onclick = standings
  $('reveal').onclick = () => sheet('说一套，做一套',reversals.map(r => `<article class="msg">
    ${portrait(people[r.seat])}<div><b>第 ${r.day} 日 · ${name(r.seat)}</b>
    <p translate="no">“${esc(r.text)}”</p><span class="${r.qty>0?'bull':'bear'}">${esc(state.stocks[r.stock].name)} · 喊${r.qty>0?'空却买入':'多却卖出'} ${Math.abs(r.qty)} 股</span></div></article>`).join('') || '<p>本局没人对喊单的股票做反向交易。</p>')
  $('again').onclick = () => room.active ? room.change('rematch') : fresh()
}
function selectStock(k) {
  selected = k
  $('quotes').innerHTML = quoteButtons(state,k)
  chart(state.stocks[k])
  const title = document.querySelector('.stock-name')
  if (title) title.textContent = state.stocks[k].name
  if ($('qty')) {
    $('qty').value = ''
    updateOrder()
  }
}
function render(next, cast, human, key, prompt) {
  const changed = !state || key!==match || next.turn!==state.turn
  const previous = key===match && human===me ? state : null
  if (!changed && ticket===prompt && !paused && !state.result && ($('action').querySelector('form') || $('action').querySelector('.waiting:not(.paused)'))) {
    state = next
    waitingFor(next.thinking || [])
    return
  }
  if (changed) {
    if ($('details').querySelector('[data-recipient]')) $('sheet').close()
    if (!state || key!==match) selected = 'NVA'
    tab = 'all'
    side = 'flat'
    direction = 1
  }
  state = next
  people = cast
  me = human
  match = key
  ticket = prompt
  $('floor').hidden = false
  $('mode').textContent = room.active ? '真人房间' : '本地模拟'
  drawSeats(state,people,me,key)
  balance()
  feed()
  if (state.result) finish()
  else if (paused || !prompt) {
    $('action').innerHTML = `<p class="waiting ${paused?'paused':''}" role="status">${esc(paused || (!state.mine.alive?'已爆仓，等待终局':state.phase==='news'?'等待 AI 发布消息…':'等待 AI 下单…'))}</p>`
  } else if (state.phase==='news') newsForm()
  else tradeForm()
  selectStock(selected)
  stageTurn(previous,state,people,me)
  if (changed && state.turn>0 && matchMedia('(max-width: 850px)').matches) {
    window.scrollTo(0,0)
  }
  gameReady()
}

$('floor').onclick = e => {
  const button = e.target.closest('button')
  if (!button) return
  const {stock,seat,tab:filter} = button.dataset
  if (stock && stock!==selected) selectStock(stock)
  if (filter) { cancelShots(); tab = filter; feed() }
  if (button.hasAttribute('data-recite')) replayLine(state.log[button.dataset.recite])
  if (seat) {
    if (seat!==me && state.players[seat].alive && $('news-form')) selectRecipient(seat)
    else {
      const rows = state.log.filter(r => r.seat===seat && r.kind==='news')
      sheet(nameText(seat),`<p>净资产 ${money(state.players[seat].equity)}　·　第 ${rank(state,seat)} 名</p>`+
        rows.reverse().map(r=>`<p>第 ${r.day} 日 · ${esc(state.stocks[r.stock].name)} · ${labels[r.side]}</p><blockquote translate="no">${esc(r.text)}</blockquote>`).join(''))
    }
  }
}
function nameText(s) {
  const p = people[s]
  return p.name + (p.model && p.model!=='local' && p.detail ? ' · '+p.detail : '')
}
$('details').onclick = e => {
  const s = e.target.closest('[data-recipient]')?.dataset.recipient
  if (s) { $('sheet').close(); selectRecipient(s) }
}

async function fresh() {
  if (busy) return
  busy = true
  $('sheet').close()
  $('floor').inert = true
  try { await practice('new') }
  catch (e) { notice(e.message); gameFailed() }
  finally { busy = false; $('floor').inert = false }
}
$('restart').onclick = () => {
  if (!state || state.result || !state.turn && !$('public')?.value && !$('dm')?.value) return fresh()
  sheet('重新开局？','<p>当前试玩进度将被替换。</p><button id="confirm-new" class="primary">重新开局</button>')
  $('confirm-new').onclick = fresh
}
async function init() {
  $('btn-rooms').href = home+'?play'
  if (room.requested) {
    const status = await api('status')
    profiles = status.profiles
    providers.setProfiles(profiles)
    return room.open()
  }
  try { token = sessionStorage.getItem(storage) } catch {}
  if (token) {
    try { return await practice('resume') }
    catch (e) { if (!e.message.includes('过期')) throw e; notice(e.message) }
  }
  await fresh()
}
init().catch(e => { gameFailed(); notice(e.message) })
