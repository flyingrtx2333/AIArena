import { localPath } from '/shared/locale.js'
import { createModelPicker, createProvidersModal, describeModel, escHtml as esc } from '/shared/providers-modal.js'
import { clearLineupUndo, openLineupPicker, seatModel } from '/shared/lineup.js'
import { portraitFor } from '/shared/portraits.js'
import { gameReady, gameFailed } from '/shared/game-loading.js'
import { mountRoom } from '/shared/room-table.js'
import { portrait } from '/shared/room-players.js'
import { chart, quoteButtons, money, signed, tone } from './market.js'
import { rank, drawSeats, markRecipient } from './seats.js'
import { cancelShots, replayLine, stageTurn, waitingFor } from './motion.js'
import { marketSound } from './sound.js'
import { showHistory, showUsage } from './records.js'

const $ = id => document.getElementById(id)
const labels = { bull: '利好', flat: '中性', bear: '利空' }
const phaseLabels = { news: '盘前发言', trade: '同步交易', end: '终局结算' }
const SEAT_LETTERS = [...'ABCDEFGH']
const SEAT_COUNTS = [4, 5, 6, 7, 8]
const STOCK_COUNTS = [3, 4, 5]
const SPEEDS = [1, 2, 4]
const params = new URLSearchParams(location.search)
const isRoomMode = params.has('play') || params.has('room')

let state, people, me = null, match, ticket, busy, paused, toastTimer
let selected = '', tab = 'all', recipient = '', side = 'flat', direction = 1
let godView = !isRoomMode
let profiles, arenaStatus = null, arenaMatchId = null, viewTurn = 0, pollTimer = null, playTimer = null
let draft = null
let followLive = true, replayPlaying = false

function notice(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 4200)
}
function sheet(title, html) {
  $('title').textContent = title
  $('details').innerHTML = html
  $('details').scrollTop = 0
  $('sheet').showModal()
}
$('close').onclick = () => $('sheet').close()
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close() }
$('rules').onclick = () => sheet('规则介绍', `
  <p>默认进入全 AI 观战大厅，可自选 4 到 8 名 AI（支持本地策略或已配置的外部大模型）同场博弈；也可点击顶栏「真人 VS AI」亲自下场，与多名 AI 对战。</p>
  <p>每人带 10 万虚拟资金入场，12 个交易日后按净资产排名。每局会从 8 个虚构行业中随机抽取股票池，各标的拥有不同的波动率、公告冲击与流动性深度。</p>
  <h3>开盘前 · 轮流发言</h3>
  <p>每天两席提前拿到同一份真实公告。所有在场交易员按顺序轮流发言（首发言席位每天轮换），后发言者可以回应前面交易员的观点。每人选一只股票，可在公屏发消息或喊单，同时给一人发私信，也可保持沉默。</p>
  <h3>盘中 · 下单</h3>
  <p>读完消息再选一只股票买卖，或观望。买入先回补空仓，卖出先平掉多仓，超出持仓的部分会反向开仓。按当前参考价，持仓总市值上限为净资产的 2 倍。</p>
  <h3>收盘 · 验消息</h3>
  <p>订单同时撮合，净买入推高成交价，净卖出压低成交价；小盘低深度股票更容易被大单推动。随后真实公告和市场波动决定收盘价。红涨绿跌，虚线左侧为开局前的模拟行情。</p>
  <p>净资产不超过持仓总市值的 25% 会被强平，强平也会冲击行情。净资产不大于零时爆仓出局。最后一天按收盘价计分，私聊始终只对收发双方可见。</p>`)

const picker = createModelPicker()
const providers = createProvidersModal({
  onUpdate(models, next) {
    profiles = next
    if (arenaStatus) {
      arenaStatus.models = models
      arenaStatus.profiles = next
      if (!$('new-modal').hidden) renderSetupModal()
    }
    if (isRoomMode) return room.refresh()
  },
})

const room = mountRoom({
  game: 'wallstreet', fixedSeats: true, picker, notice,
  manage: () => providers.open(profiles),
  exit: () => location.assign(localPath('/games/wallstreet')),
  update(next, old, table) {
    const active = !!next.state
    $('setup').hidden = active
    $('floor').hidden = !active
    $('foot').hidden = !active
    $('round-pill').hidden = !active
    $('transport').hidden = true
    if (!active) {
      cancelShots()
      marketSound(null, null)
      state = null
      selected = ''
      const total = Object.keys(next.models || {}).length
      const count = Object.values(next.models || {}).filter(Boolean).length
      $('setup-sub').textContent = `1 真人 × ${total} AI　·　12 个交易日　·　每局随机跨板块标的`
      $('cost').textContent = count < total ? `已选模型 ${count} / ${total} 席` : `整局最多 ${total * 24} 次模型决策，失败重试另计`
      return
    }
    paused = next.paused && (next.pause_reason || '对局已暂停')
    render(next.state, table.people, next.me, next.match, next.prompt?.ticket)
  },
})

$('btn-rooms').onclick = () => location.assign(localPath('/games/wallstreet?play'))
$('btn-exit-room').onclick = () => location.assign(localPath('/games/wallstreet'))
$('btn-godview').onclick = () => {
  godView = !godView
  $('btn-godview').setAttribute('aria-pressed', String(godView))
  if (state) {
    drawSeats(state, people, me, match, recipient, godView)
    feed()
  }
}
$('btn-usage').onclick = async () => {
  try {
    if (isRoomMode) {
      const { id, match: m } = room.data || {}
      await showUsage(m ? { id, match: m } : null, room.people || people)
    } else {
      const info = currentArenaMatch()
      if (!info) return notice('暂无对局记录')
      const names = Object.fromEntries(Object.entries(state?.players || {}).map(([s, p]) => [s, p.name]))
      await showUsage(null, state?.players, { id: info.id, names, config: info.config }, arenaStatus?.models || {})
    }
  } catch (err) { notice(err.message) }
}
$('btn-matches').onclick = async () => {
  try {
    await showHistory(api, sheet, async id => {
      if (isRoomMode) {
        location.assign(localPath('/games/wallstreet?match=' + id))
        return
      }
      followLive = false
      await control({ action: 'select', target: id })
    })
  } catch (err) { notice(err.message) }
}
$('btn-providers').onclick = () => providers.open(profiles)
$('btn-expand').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  else document.documentElement.requestFullscreen?.().catch(() => {})
}
$('btn-new').onclick = () => {
  if (isRoomMode) {
    if (state) return $('room-reset').click()
    const seats = Object.entries(room.data?.models || {})
    const seat = seats.find(([, model]) => !model)?.[0]
    if (seat) $('room-panel').querySelector(`[data-model="${seat}"]`)?.click()
    else $('room-go')?.focus()
    return
  }
  openNewModal()
}

async function api(path, options) {
  const response = await fetch('/api/games/wallstreet/' + path, {
    cache: 'no-store', signal: AbortSignal.timeout(15000), ...options,
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '读取对局失败')
  return data
}

async function control(body) {
  await api('control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await api('status')
  arenaStatus = data
  profiles = data.profiles || profiles
  providers.setProfiles(profiles)
  if (body.action === 'new' || body.action === 'select' || body.action === 'resume') {
    arenaMatchId = data.id
    followLive = body.action === 'select'
    replayPlaying = body.action === 'new' || body.action === 'resume'
    viewTurn = 0
  }
  if (body.action === 'play') {
    followLive = false
    replayPlaying = true
  }
  if (body.action === 'pause') {
    replayPlaying = false
    clearTimeout(playTimer); playTimer = null
  }
  await syncArena()
  schedulePoll()
  if (replayPlaying && !playTimer) scheduleReplay()
}

function currentArenaMatch() {
  if (!arenaStatus?.matches?.length) return null
  return arenaStatus.matches.find(m => m.id === (arenaMatchId ?? arenaStatus.id)) || arenaStatus.matches[0]
}

function buildArenaPeople(st, cfg) {
  const out = {}
  const models = cfg?.models || {}
  st.seats.forEach((s, i) => {
    const key = models[s] || 'local'
    const info = describeModel(key, arenaStatus?.models || {}, profiles || {})
    const art = portraitFor(key, info.model, i)
    out[s] = {
      name: st.players[s].name,
      model: key,
      avatar: art,
      art,
      detail: key === 'local' ? '本地策略' : info.model || key,
    }
  })
  return out
}

function updateTransport() {
  if (isRoomMode) return
  const info = currentArenaMatch()
  const latest = info?.latest || 0
  const running = !!(arenaStatus?.running || arenaStatus?.busy)
  const activePlay = running || replayPlaying
  const ended = !!info?.result
  $('transport').hidden = false
  $('scrub').max = latest
  $('scrub').value = Math.min(viewTurn, latest)
  $('btn-first').disabled = viewTurn <= 0
  $('btn-prev').disabled = viewTurn <= 0
  $('btn-live').disabled = viewTurn >= latest
  $('btn-play').disabled = false
  $('btn-play').classList.toggle('is-playing', activePlay)
  $('btn-play').title = activePlay ? '暂停' : ended && viewTurn >= latest ? '从头回放' : '自动播放'
  $('btn-play').setAttribute('aria-label', activePlay ? '暂停' : '播放')
  $('btn-step').disabled = activePlay || (ended && viewTurn >= latest)
  $('btn-speed').textContent = (arenaStatus?.speed || 1) + '×'
}

function arenaThinking() {
  const streams = arenaStatus?.streams || {}
  return Object.keys(streams).filter(s => !streams[s]?.done)
}

async function loadArenaFrame(id, turn) {
  const data = await api(`frame?id=${id}&turn=${turn}`)
  const info = arenaStatus.matches.find(m => m.id === id) || currentArenaMatch()
  arenaMatchId = id
  viewTurn = turn
  const frameState = { ...data.state }
  if (turn === info?.latest && arenaStatus?.busy) {
    frameState.thinking = arenaThinking()
  } else {
    frameState.thinking = []
  }
  const cast = buildArenaPeople(frameState, info?.config)
  render(frameState, cast, null, `arena:${id}`, null)
  updateTransport()
}

async function syncArena() {
  const info = currentArenaMatch()
  if (!info) return
  const changedMatch = match !== `arena:${info.id}`
  if (changedMatch) {
    const startTurn = followLive ? info.latest : Math.min(viewTurn, info.latest)
    await loadArenaFrame(info.id, startTurn)
    return
  }
  if (followLive && viewTurn !== info.latest) {
    await loadArenaFrame(info.id, info.latest)
    return
  }
  if (state && viewTurn === info.latest) {
    waitingFor(arenaStatus?.busy ? arenaThinking() : [])
  }
  updateChrome()
  updateTransport()
}

function scheduleReplay() {
  clearTimeout(playTimer)
  playTimer = null
  if (isRoomMode || document.hidden || !replayPlaying) return
  const info = currentArenaMatch()
  if (!info) return
  if (viewTurn >= info.latest) {
    if (!arenaStatus?.running && !arenaStatus?.busy) {
      replayPlaying = false
      updateTransport()
    }
    return
  }
  const speed = arenaStatus?.speed || 1
  const waitMs = Math.max(700, (state?.phase === 'news' ? 2400 : 2800) / speed)
  playTimer = setTimeout(async () => {
    playTimer = null
    if (!replayPlaying || isRoomMode) return
    const cur = currentArenaMatch()
    if (cur && viewTurn < cur.latest) {
      try { await loadArenaFrame(cur.id, viewTurn + 1) } catch {}
    }
    scheduleReplay()
  }, waitMs)
}

function schedulePoll() {
  clearTimeout(pollTimer)
  if (isRoomMode || document.hidden) return
  if (arenaStatus?.running || arenaStatus?.busy) {
    pollTimer = setTimeout(async () => {
      try {
        const next = await api('status')
        arenaStatus = next
        profiles = next.profiles || profiles
        await syncArena()
        if (next.error) {
          replayPlaying = false
          clearTimeout(playTimer); playTimer = null
          notice(next.error)
        }
        if (replayPlaying && !playTimer) scheduleReplay()
      } catch (err) {
        console.error('wallstreet poll:', err)
      }
      schedulePoll()
    }, 900)
  }
}
document.addEventListener('visibilitychange', () => {
  clearTimeout(pollTimer)
  clearTimeout(playTimer); playTimer = null
  if (!document.hidden && !isRoomMode) {
    schedulePoll()
    scheduleReplay()
  }
})

$('btn-first').onclick = () => {
  followLive = false; replayPlaying = false; clearTimeout(playTimer); playTimer = null
  if (arenaMatchId != null) loadArenaFrame(arenaMatchId, 0)
}
$('btn-prev').onclick = () => {
  followLive = false; replayPlaying = false; clearTimeout(playTimer); playTimer = null
  if (arenaMatchId != null && viewTurn > 0) loadArenaFrame(arenaMatchId, viewTurn - 1)
}
$('btn-live').onclick = () => {
  const info = currentArenaMatch()
  followLive = true; replayPlaying = false; clearTimeout(playTimer); playTimer = null
  if (info) loadArenaFrame(info.id, info.latest)
}
$('btn-play').onclick = () => {
  const info = currentArenaMatch()
  const running = !!(arenaStatus?.running || arenaStatus?.busy)
  const ended = !!info?.result
  if (running || replayPlaying) {
    replayPlaying = false
    clearTimeout(playTimer); playTimer = null
    if (running) control({ action: 'pause' }).catch(e => notice(e.message))
    else updateTransport()
    return
  }
  followLive = false
  if (ended) {
    replayPlaying = true
    if (viewTurn >= (info?.latest || 0)) loadArenaFrame(info.id, 0).then(scheduleReplay)
    else { updateTransport(); scheduleReplay() }
    return
  }
  control({ action: 'play' }).catch(e => notice(e.message))
}
$('btn-step').onclick = () => {
  const info = currentArenaMatch()
  replayPlaying = false; clearTimeout(playTimer); playTimer = null
  if (info && viewTurn < info.latest) {
    followLive = (viewTurn + 1) === info.latest
    loadArenaFrame(info.id, viewTurn + 1)
    return
  }
  followLive = true
  control({ action: 'step' }).catch(e => notice(e.message))
}
$('btn-speed').onclick = () => {
  const cur = arenaStatus?.speed || 1
  const next = SPEEDS[(SPEEDS.indexOf(cur) + 1) % SPEEDS.length]
  control({ action: 'speed', speed: next }).catch(e => notice(e.message))
}
$('scrub').oninput = e => {
  const info = currentArenaMatch()
  if (!info) return
  replayPlaying = false; clearTimeout(playTimer); playTimer = null
  const turn = Number(e.target.value)
  followLive = turn === info.latest
  loadArenaFrame(info.id, turn)
}

/* ---------- AI vs AI New Match Modal ---------- */
const rollSeed = () => 1 + Math.floor(Math.random() * 999999)
function openNewModal() {
  if (!arenaStatus) return
  clearLineupUndo()
  const info = currentArenaMatch()
  const prevModels = info?.config?.models || {}
  const prevSeats = SEAT_COUNTS.includes(Object.keys(prevModels).length) ? Object.keys(prevModels).length : 6
  const prevStocks = STOCK_COUNTS.includes(info?.config?.stock_count) ? info.config.stock_count : 4
  const models = {}
  for (const s of SEAT_LETTERS) models[s] = prevModels[s] || 'local'
  draft = { count: prevSeats, stocks: prevStocks, seed: rollSeed(), models }
  $('new-modal').hidden = false
  renderSetupModal()
}
function closeNewModal() {
  clearLineupUndo()
  $('new-modal').hidden = true
}
$('new-close').onclick = closeNewModal
$('new-modal').onclick = e => { if (e.target === $('new-modal')) closeNewModal() }

function renderSetupModal() {
  if ($('new-modal').hidden || !draft) return
  const seats = SEAT_LETTERS.slice(0, draft.count)
  const modelKeys = Object.keys(arenaStatus?.models || {}).filter(k => k.includes('|'))
  $('new-body').innerHTML = `
    <div class="setup-row">
      <label class="setup-label">AI 席位数</label>
      <div class="modes">${SEAT_COUNTS.map(n => `<button type="button" data-count="${n}" aria-pressed="${n === draft.count}">${n} 名 AI</button>`).join('')}</div>
    </div>
    <div class="setup-row">
      <label class="setup-label">股票数量</label>
      <div class="modes">${STOCK_COUNTS.map(n => `<button type="button" data-stocks="${n}" aria-pressed="${n === draft.stocks}">${n} 只标的</button>`).join('')}</div>
    </div>
    <div class="lineup-head">
      <b>参赛阵容</b>
      <div class="lineup-tools">
        <button type="button" data-preset="local">全部本地</button>
        <button type="button" data-preset="random" ${modelKeys.length ? '' : 'disabled'}>随机模型</button>
      </div>
    </div>
    <div class="assign">${seats.map((s, i) => {
      const key = draft.models[s] || 'local'
      const m = seatModel(key, arenaStatus, i)
      return `<button type="button" data-pick-seat="${s}" title="${m.title}" aria-haspopup="dialog">
        ${m.face}
        <span><b>${s} 席</b><small>${m.name}</small><em>${m.effort}</em></span>
      </button>`
    }).join('')}</div>
    <div class="seed-row">
      <label>随机种子 <input id="nm-seed" type="number" min="1" max="2147483647" value="${draft.seed}"></label>
      <button type="button" data-preset="seed">换一个</button>
      <button type="button" data-preset="manage">管理模型 →</button>
    </div>`
  $('nm-seed').oninput = e => { draft.seed = Number(e.target.value); validateNewModal() }
  validateNewModal()
}
function validateNewModal() {
  const seats = SEAT_LETTERS.slice(0, draft.count)
  const validKey = k => k === 'local' || Object.hasOwn(arenaStatus?.models || {}, k)
  const bad = seats.filter(s => !validKey(draft.models[s]))
  const problem = !Number.isSafeInteger(draft.seed) || draft.seed < 1 || draft.seed > 2147483647
    ? '请输入 1 到 2147483647 之间的整数种子'
    : bad.length ? `${bad.join('、')} 席模型不可用，请重新选择`
    : (arenaStatus?.running || arenaStatus?.busy) ? '请先暂停当前对局再新建' : ''
  $('setup-error').hidden = !problem
  $('setup-error').textContent = problem
  $('btn-start-match').disabled = !!problem
  return !problem
}
$('new-body').onclick = e => {
  const btn = e.target.closest('button')
  if (!btn || !draft) return
  if (btn.dataset.count) { draft.count = Number(btn.dataset.count); renderSetupModal(); return }
  if (btn.dataset.stocks) { draft.stocks = Number(btn.dataset.stocks); renderSetupModal(); return }
  if (btn.dataset.preset === 'seed') { draft.seed = rollSeed(); renderSetupModal(); return }
  if (btn.dataset.preset === 'local') {
    for (const s of SEAT_LETTERS.slice(0, draft.count)) draft.models[s] = 'local'
    renderSetupModal()
    return
  }
  if (btn.dataset.preset === 'random') {
    const pool = Object.keys(arenaStatus?.models || {}).filter(k => k.includes('|'))
    if (!pool.length) return
    for (const s of SEAT_LETTERS.slice(0, draft.count)) draft.models[s] = pool[Math.floor(Math.random() * pool.length)]
    renderSetupModal()
    return
  }
  if (btn.dataset.preset === 'manage') { providers.open(profiles); return }
  if (btn.dataset.pickSeat) {
    const seat = btn.dataset.pickSeat
    const seats = SEAT_LETTERS.slice(0, draft.count)
    openLineupPicker({
      picker, title: `选择 ${seat} 席交易员`, seat, seats, draft: draft.models,
      status: arenaStatus, manage: () => providers.open(profiles), render: renderSetupModal,
      localName: '本地策略',
    })
  }
}
$('btn-start-match').onclick = async () => {
  if (!validateNewModal()) return
  const models = Object.fromEntries(SEAT_LETTERS.slice(0, draft.count).map(s => [s, draft.models[s] || 'local']))
  $('btn-start-match').disabled = true
  try {
    await control({ action: 'new', models, seed: draft.seed, stock_count: draft.stocks })
    closeNewModal()
  } catch (err) {
    $('setup-error').hidden = false
    $('setup-error').textContent = err.message
  } finally {
    validateNewModal()
  }
}

async function submit(order) {
  if (busy || !ticket) return
  busy = true
  $('action').inert = true
  $('action').classList.add('sending')
  try {
    await room.act('submit', JSON.stringify(order))
  } catch (e) {
    notice(e.message)
  } finally {
    busy = false
    $('action').inert = false
    $('action').classList.remove('sending')
  }
}

const name = s => esc(people[s]?.name || state.players[s]?.name || s)
const tag = r => `<button data-stock="${r.stock}" class="tag ${r.side}">${esc(state.stocks[r.stock].name)} · ${labels[r.side]}</button>`

function updateChrome() {
  const day = String(state.day).padStart(2, '0')
  const speakerName = state.phase === 'news' && state.speaker ? (people[state.speaker]?.name || state.players[state.speaker]?.name || state.speaker) : ''
  const phaseShort = state.phase === 'end' ? '终局' : speakerName ? `发言 · ${speakerName}` : '交易'
  $('round-pill').textContent = `D${day} · ${phaseShort}`
  if (isRoomMode) {
    $('foot-status').innerHTML = `<b>${state.seats.length} 席</b><span>模型房</span>`
  } else {
    const latest = currentArenaMatch()?.latest ?? viewTurn
    const cur = String(viewTurn).padStart(2, '0')
    const tot = String(latest).padStart(2, '0')
    $('foot-status').innerHTML = `<b>${cur} / ${tot}</b><button type="button" id="btn-standings">排名 ↗</button>`
    $('btn-standings').onclick = standings
  }
}

function balance() {
  if (!state.mine) {
    $('balance').hidden = true
    $('balance').innerHTML = ''
    const alive = state.seats.filter(s => state.players[s].alive).length
    $('pocket').querySelector('span').textContent = `${state.seats.length} AI · 在场 ${alive}`
    return
  }
  $('balance').hidden = false
  const mine = state.mine, pnl = mine.equity - state.capital
  $('balance').innerHTML = `
    <div class="equity"><small>净资产 <button id="standings">#${rank(state, me)}/${state.seats.length} ↗</button></small><b>${money(mine.equity)}</b></div>
    <div><small>盈亏</small><b class="${tone(pnl)}">${signed(pnl)}</b></div>
    <div><small>现金</small><b>${money(mine.cash)}</b></div>
    <div><small>杠杆</small><b>${mine.equity > 0 ? (mine.exposure / mine.equity).toFixed(2) + '×' : '—'}</b></div>`
  $('pocket').querySelector('span').textContent = '现金 ' + money(mine.cash) + '　杠杆 ' + (mine.equity > 0 ? (mine.exposure / mine.equity).toFixed(2) + '×' : '—')
  $('standings').onclick = standings
}

$('show-chart').onclick = e => {
  const expanded = $('market').classList.toggle('open')
  e.currentTarget.setAttribute('aria-expanded', String(expanded))
  e.currentTarget.textContent = expanded ? '收起行情 ▴' : '展开行情 ▾'
}

function standings() {
  const seats = [...state.seats].sort((a, b) => state.players[b].equity - state.players[a].equity)
  sheet('净资产排名', seats.map(s => {
    const p = state.players[s]
    return `<div class="row"><span>#${rank(state, s)}</span>${portrait(people[s])}
      <b>${s === me ? '我' : name(s)}</b>
      <span class="value ${tone(p.equity - state.capital)}">${money(p.equity)}${p.alive ? '' : ' · 爆仓'}</span></div>`
  }).join(''))
}

function message(r, day) {
  if (r.kind === 'official') return `<article class="official"><b>交易所公告</b> ${tag(r)}<p>${esc(r.text)}</p></article>`
  if (r.kind === 'market' || r.kind === 'fill') return `<p class="print ${r.side}"><span>${r.kind === 'fill' ? '我的成交 · ' : ''}${esc(state.stocks[r.stock].name)}</span>${esc(r.text)}</p>`
  if (r.kind === 'liquidation') return `<p class="alert">${name(r.seat)} · ${esc(r.text)}</p>`
  const dm = r.kind === 'dm', other = r.seat === me ? r.to : r.seat
  const author = dm && r.seat === me ? '发给 ' + name(r.to) : dm && !me ? `${name(r.seat)} → ${name(r.to)}` : name(r.seat)
  const insider = !isRoomMode && godView && day === state.day && !state.result && state.insiders?.includes(r.seat)
  return `<article class="msg ${dm ? 'dm' : ''}">
    <button aria-label="${author}" data-seat="${other || me || r.seat}">${portrait(people[other || me || r.seat])}</button>
    <div><b translate="no">${author}</b>${insider ? '<em class="insider-dot">内幕</em>' : ''}${dm ? '<em>私聊</em>' : ''}
    ${dm ? `<button data-stock="${r.stock}" class="tag">${esc(state.stocks[r.stock].name)}</button>` : tag(r)}
    ${r.seat === me ? '' : `<button data-recite="${state.log.indexOf(r)}" title="重看发言" aria-label="重看${author}的发言">▶</button>`}
    <p translate="no">${esc(r.text)}</p></div>
  </article>`
}

function closeCard(day, rows) {
  const official = rows.find(r => r.kind === 'official')
  const markets = rows.filter(r => r.kind === 'market')
  const fills = rows.filter(r => r.kind === 'fill')
  const liqs = rows.filter(r => r.kind === 'liquidation')
  if (!official && !markets.length) return ''
  const revSet = new Set((state.reversals || []).filter(rv => rv.day === day).map(rv => rv.seat + ':' + rv.stock))
  const traded = markets.filter(m => m.net)
  const flowHtml = traded.length
    ? traded.sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).map(m => {
      const dir = m.net > 0 ? '净买' : '净卖'
      const toneCls = m.net > 0 ? 'bull' : 'bear'
      const pct = m.auction_pct != null ? `${m.auction_pct > 0 ? '+' : ''}${m.auction_pct.toFixed(2)}%` : ''
      return `<div class="cc-row"><span>${esc(state.stocks[m.stock]?.name || m.stock)}</span>
        <span class="${toneCls}">${dir} ${Math.abs(m.net).toLocaleString('en-US')} 股 → 撮合 ${m.auction?.toFixed(2) ?? ''} ${pct ? `(${pct})` : ''}</span></div>`
    }).join('')
    : '<div class="cc-muted">全员观望，买卖未推动股价</div>'
  const closeHtml = markets.map(m => {
    const pct = m.total_pct != null ? `${m.total_pct > 0 ? '+' : ''}${m.total_pct.toFixed(2)}%` : ''
    const isNews = official && official.stock === m.stock
    return `<div class="cc-row"><span>${esc(state.stocks[m.stock]?.name || m.stock)}${isNews ? ' <em class="news-dot">公告</em>' : ''}</span>
      <span class="${m.side}">${m.close != null ? m.close.toFixed(2) : ''} ${pct || esc(m.text)}</span></div>`
  }).join('')
  const fillsHtml = fills.length
    ? `<div class="cc-sec"><b>实盘成交</b>${fills.map(f => {
      const rev = revSet.has(f.seat + ':' + f.stock)
      const who = f.seat === me ? '我' : name(f.seat)
      return `<div class="cc-row"><span>${who}${rev ? ' <em class="reversal-tag">反手</em>' : ''}</span>
        <span class="${f.qty > 0 ? 'bull' : 'bear'}">${f.qty > 0 ? '买' : '卖'} ${Math.abs(f.qty).toLocaleString('en-US')} ${esc(state.stocks[f.stock]?.name || f.stock)} @ ${f.price?.toFixed(2) ?? ''}</span></div>`
    }).join('')}</div>`
    : ''
  const liqHtml = liqs.length
    ? `<div class="cc-sec">${liqs.map(l => `<p class="alert">${name(l.seat)} · ${esc(l.text)}</p>`).join('')}</div>`
    : ''
  return `<section class="close-card">
    <div class="cc-sec"><b>① 买卖撮合</b>${flowHtml}</div>
    ${official ? `<div class="cc-sec"><b>② 交易所公告</b><p class="cc-news">${tag(official)} ${esc(official.text)}</p>${closeHtml}</div>` : ''}
    ${fillsHtml}
    ${liqHtml}
  </section>`
}

function feed() {
  const showDm = isRoomMode || godView
  const dmTab = document.querySelector('[data-tab=dm]')
  if (dmTab) dmTab.hidden = !showDm
  if (!showDm && tab === 'dm') tab = 'all'
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === tab)
  const inbox = me ? state.log.filter(r => r.kind === 'dm' && r.to === me && r.day === state.day) : []
  $('unread').textContent = inbox.length || ''
  const tip = state.mine?.tip
  const godTip = !isRoomMode && godView && state.report && !state.result ? state.report : null
  $('tip').hidden = !(tip || godTip)
  if (tip) {
    $('tip').innerHTML = `<b>独家线报</b> ${tag(tip)}<p>${esc(tip.text)}</p>`
  } else if (godTip) {
    const insiders = (state.insiders || []).map(s => name(s)).join('、')
    $('tip').innerHTML = `<b>上帝视角 · 今日真公告</b> ${tag(godTip)}<p>${esc(godTip.text)}</p>${insiders ? `<small class="tip-insiders">内幕席：${insiders}</small>` : ''}`
  }
  const visibleLog = showDm ? state.log : state.log.filter(r => r.kind !== 'dm' && r.kind !== 'fill')
  const items = visibleLog.filter(r => tab === 'all' || (tab === 'report' ? !['news', 'dm'].includes(r.kind) : r.kind === tab))
  let html = ''
  for (let day = state.day; day >= 1; day--) {
    const rows = items.filter(r => r.day === day)
    if (!rows.length) continue
    html += `<div class="date">第 ${day} 日</div>`
    const reportRows = rows.filter(r => !['news', 'dm'].includes(r.kind))
    if (reportRows.length && (tab === 'all' || tab === 'report')) {
      html += closeCard(day, reportRows)
    }
    const speechRows = rows.filter(r => r.kind === 'news' || r.kind === 'dm')
    if (speechRows.length) {
      if (tab === 'all' && reportRows.length) html += '<div class="phase-label">盘前轮流发言</div>'
      html += speechRows.map(r => message(r, day)).join('')
    }
  }
  const speakerName = state.phase === 'news' && state.speaker ? (people[state.speaker]?.name || state.players[state.speaker]?.name || '') : ''
  const empty = {
    all: speakerName ? `等待 <b>${esc(speakerName)}</b> 发言…` : '暂无记录',
    news: '暂无发言',
    dm: '暂无私聊',
    report: '收盘后显示',
  }
  $('tape').innerHTML = html || `<p class="empty">${empty[tab]}</p>`
  $('feed').scrollTop = 0
}

function recipientSheet() {
  sheet('选择私聊对象', state.seats.filter(s => s !== me && state.players[s].alive).map(s =>
    `<button class="row" data-recipient="${s}">${portrait(people[s])}<b>${name(s)}</b><span class="value">${money(state.players[s].equity)}</span></button>`).join(''))
}
function selectRecipient(s) {
  if (recipient !== s && $('dm')?.value.trim()) {
    $('dm').value = ''
    notice('已切换收件人，请重新填写私信')
  }
  recipient = s
  markRecipient(s)
  if (!$('who')) return
  $('who').innerHTML = s ? portrait(people[s]) + name(s) + ' ▾' : '私聊对象 ▾'
  $('dm').disabled = !s
  $('dm').placeholder = s ? '仅对方可见，最多 80 字' : '选择一人或点上方席位私聊'
  if (s) $('dm').focus()
  newsLabel()
}
function newsLabel() {
  if (!$('post')) return
  $('post').textContent = $('public').value.trim() || $('dm').value.trim() ? '发送并看盘 →' : '保持沉默 →'
}
function stockPills() {
  return `<div class="stock-pills" role="group" aria-label="选择操作股票">${Object.entries(state.stocks).map(([k, s]) =>
    `<button type="button" data-stock="${k}" aria-pressed="${selected === k}">${esc(s.name)}</button>`
  ).join('')}</div>`
}
function newsForm() {
  $('action').hidden = false
  $('action').innerHTML = `<form id="news-form">
    <header>
      <div class="form-head"><h2>发布消息 · <span class="stock-name"></span></h2>${stockPills()}</div>
      <div class="switch">${['bull', 'flat', 'bear'].map(k => `<button type="button" class="${k}" data-side="${k}" aria-pressed="${side === k}">${labels[k]}</button>`).join('')}</div>
    </header>
    <label class="line"><b>公屏</b><input id="public" maxlength="80" autocomplete="off" placeholder="发布消息或喊单，可留空" aria-label="公屏消息"></label>
    <div class="line"><button type="button" id="who"></button><input id="dm" maxlength="80" autocomplete="off" aria-label="私聊消息"></div>
    <div class="send"><small>公开与私聊同时发送，点上方席位可直接切换私聊对象</small><button id="post" class="primary"></button></div>
  </form>`
  selectRecipient('')
  $('who').onclick = recipientSheet
  $('public').oninput = $('dm').oninput = newsLabel
  for (const button of document.querySelectorAll('[data-side]')) button.onclick = () => {
    side = button.dataset.side
    for (const b of document.querySelectorAll('[data-side]')) b.setAttribute('aria-pressed', b === button)
  }
  $('news-form').onsubmit = e => {
    e.preventDefault()
    submit({ stock: selected, side, public: $('public').value.trim(), to: recipient, dm: $('dm').value.trim() })
  }
}

function updateOrder() {
  const mine = state.mine, qty = Number($('qty').value)
  const max = mine.limits[selected][direction > 0 ? 'buy' : 'sell']
  $('qty').max = max
  $('max').textContent = '可' + (direction > 0 ? '买 ' : '卖 ') + max.toLocaleString('en-US') + ' 股'
  const valid = Number.isInteger(qty) && qty > 0 && qty <= max
  const curPos = mine.positions[selected]
  const position = curPos + qty * direction
  let estLev = ''
  if (valid && mine.equity > 0) {
    const price = state.stocks[selected].price
    const nextExposure = mine.exposure - Math.abs(curPos) * price + Math.abs(position) * price
    estLev = ` · 预计杠杆 ${(nextExposure / mine.equity).toFixed(2)}×`
  }
  $('order').disabled = !valid
  $('estimate').textContent = valid
    ? `预计持仓 ${position ? (position > 0 ? '多 ' : '空 ') + Math.abs(position) + ' 股' : '空仓'}${estLev}`
    : (qty > max ? '超出可交易股数' : '填写整数股数')
  $('flatten').disabled = !curPos
  $('order').textContent = direction > 0 ? '确认买入' : '确认卖出'
  for (const b of document.querySelectorAll('[data-direction]')) b.setAttribute('aria-pressed', +b.dataset.direction === direction)
}
function tradeForm() {
  $('action').hidden = false
  $('action').innerHTML = `<form id="trade-form">
    <header>
      <div class="form-head"><h2>委托 · <span class="stock-name"></span></h2>${stockPills()}</div>
      <div class="switch"><button type="button" data-direction="1" class="bull">买入 / 回补</button><button type="button" data-direction="-1" class="bear">卖出 / 做空</button></div>
    </header>
    <div class="quantity"><label class="line"><input type="number" id="qty" min="1" step="1" inputmode="numeric" required aria-label="委托股数" placeholder="委托股数"><b>股</b></label>
    <div class="lots">${[25, 50, 100].map(n => `<button type="button" data-pct="${n}">${n}%</button>`).join('')}<button id="flatten" type="button">平仓</button></div></div>
    <div class="estimate"><span id="max"></span><span id="estimate"></span></div>
    <div class="send"><small>按全场净订单统一撮合</small><button type="button" id="hold">观望</button><button class="primary" id="order"></button></div>
  </form>`
  $('qty').oninput = updateOrder
  for (const b of document.querySelectorAll('[data-direction]')) b.onclick = () => {
    direction = +b.dataset.direction
    updateOrder()
  }
  for (const b of document.querySelectorAll('[data-pct]')) b.onclick = () => {
    $('qty').value = Math.floor(Number($('qty').max) * +b.dataset.pct / 100) || ''
    updateOrder()
  }
  $('flatten').onclick = () => {
    const pos = state.mine.positions[selected]
    direction = -Math.sign(pos)
    $('qty').value = Math.abs(pos)
    updateOrder()
  }
  $('hold').onclick = () => submit({ stock: selected, qty: 0 })
  $('trade-form').onsubmit = e => {
    e.preventDefault()
    submit({ stock: selected, qty: direction * Number($('qty').value) })
  }
}

function finish() {
  $('action').hidden = false
  const reversals = state.reversals || []
  const sub = state.mine
    ? `你的排名 #${rank(state, me)}　·　累计盈亏 ${signed(state.mine.equity - state.capital)}`
    : `共 ${state.seats.length} 名 AI 参赛　·　共 ${reversals.length} 次反向操作`
  $('action').innerHTML = `<div class="end"><h2>${esc(state.result)}</h2>
    <p>${sub}</p>
    <div class="send"><button id="ranking">最终排名</button><button id="reveal">反向操作 ${reversals.length}</button>
    <button class="primary" id="again">${isRoomMode ? '再来一局' : '新建对局'}</button></div></div>`
  $('ranking').onclick = standings
  $('reveal').onclick = () => sheet('说一套，做一套', reversals.map(r => `<article class="msg">
    ${portrait(people[r.seat])}<div><b>第 ${r.day} 日 · ${name(r.seat)}</b>
    <p translate="no">“${esc(r.text)}”</p><span class="${r.qty > 0 ? 'bull' : 'bear'}">${esc(state.stocks[r.stock].name)} · 喊${r.qty > 0 ? '空却买入' : '多却卖出'} ${Math.abs(r.qty)} 股</span></div></article>`).join('') || '<p>本局没人对喊单的股票做反向交易。</p>')
  $('again').onclick = () => isRoomMode ? room.change('rematch') : openNewModal()
}

function selectStock(k) {
  if (!state.stocks[k]) k = Object.keys(state.stocks)[0]
  selected = k
  $('quotes').innerHTML = quoteButtons(state, k)
  chart(state.stocks[k])
  const title = document.querySelector('.stock-name')
  if (title) title.textContent = state.stocks[k].name
  for (const b of document.querySelectorAll('.stock-pills [data-stock]')) {
    b.setAttribute('aria-pressed', String(b.dataset.stock === k))
  }
  if ($('qty')) {
    $('qty').value = ''
    updateOrder()
  }
}

function render(next, cast, human, key, prompt) {
  const changed = !state || key !== match || next.turn !== state.turn
  const previous = key === match && human === me ? state : null
  if (!changed && ticket === prompt && !paused && !state.result && ($('action').querySelector('form') || $('action').querySelector('.waiting:not(.paused)'))) {
    state = next
    waitingFor(next.thinking || [])
    return
  }
  if (changed) {
    if ($('details').querySelector('[data-recipient]')) $('sheet').close()
    if (!state || key !== match || !next.stocks[selected]) selected = Object.keys(next.stocks)[0]
    tab = 'all'
    side = 'flat'
    direction = 1
    recipient = ''
  }
  marketSound(key === match && human === me ? state : null, next, human, paused)
  state = next
  people = cast
  me = human
  match = key
  ticket = prompt
  $('floor').hidden = false
  $('foot').hidden = false
  $('round-pill').hidden = false
  updateChrome()
  drawSeats(state, people, me, key, recipient, godView)
  balance()
  feed()
  if (state.result) finish()
  else if (!isRoomMode) {
    $('action').hidden = true
    $('action').innerHTML = ''
  } else if (paused || !prompt) {
    $('action').hidden = false
    $('action').innerHTML = `<p class="waiting ${paused ? 'paused' : ''}" role="status">${esc(paused || (!state.mine.alive ? '已爆仓，等待终局' : state.phase === 'news' ? (state.speaker ? `等待 ${people[state.speaker]?.name || state.speaker} 发言…` : '等待下一位交易员发言…') : '等待 AI 下单…'))}</p>`
  } else if (state.phase === 'news') newsForm()
  else tradeForm()
  selectStock(selected)
  stageTurn(previous, state, people, me)
  if (changed && state.turn > 0 && matchMedia('(max-width: 850px)').matches) {
    window.scrollTo(0, 0)
  }
  gameReady()
}

$('floor').onclick = e => {
  const button = e.target.closest('button')
  if (!button) return
  const { stock, seat, tab: filter } = button.dataset
  if (stock && stock !== selected) selectStock(stock)
  if (filter) { cancelShots(); tab = filter; feed() }
  if (button.hasAttribute('data-recite')) replayLine(state.log[button.dataset.recite])
  if (seat) {
    if (isRoomMode && seat !== me && state.players[seat].alive && $('news-form')) selectRecipient(seat)
    else {
      const rows = state.log.filter(r => r.seat === seat && r.kind === 'news')
      sheet(nameText(seat), `<p>净资产 ${money(state.players[seat].equity)}　·　第 ${rank(state, seat)} 名</p>` +
        rows.reverse().map(r => `<p>第 ${r.day} 日 · ${esc(state.stocks[r.stock].name)} · ${labels[r.side]}</p><blockquote translate="no">${esc(r.text)}</blockquote>`).join(''))
    }
  }
}
function nameText(s) {
  const p = people[s] || { name: state.players[s].name }
  return p.name + (p.model && p.detail ? ' · ' + p.detail : '')
}
$('details').onclick = e => {
  const s = e.target.closest('[data-recipient]')?.dataset.recipient
  if (s) { $('sheet').close(); selectRecipient(s) }
}

async function init() {
  $('btn-rooms').hidden = isRoomMode
  $('btn-exit-room').hidden = !isRoomMode
  $('btn-godview').hidden = isRoomMode
  $('btn-godview').setAttribute('aria-pressed', String(godView))
  const status = await api('status')
  profiles = status.profiles
  providers.setProfiles(profiles)
  if (isRoomMode) {
    $('transport').hidden = true
    await room.open()
    return
  }
  arenaStatus = status
  const requested = Number(params.get('match'))
  arenaMatchId = requested && status.matches.some(m => m.id === requested && !m.roomSeats) ? requested : status.id
  await syncArena()
  schedulePoll()
}
init().catch(e => { gameFailed(); notice(e.message) })
