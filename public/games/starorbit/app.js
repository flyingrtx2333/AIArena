import { conversations, letterText, politicalLabel, politicalRecord } from './conversations.js'
import { formatTokens, tokenHTML } from '../../shared/token-format.js'
import { createModelPicker, describeModel, shortModelName, probeProvider, probeBatch, showModelPrices } from '../../shared/providers-modal.js'
import { openingGet } from '/shared/opening.js'
import { providerSync, cachedModels, cacheModels } from '../../shared/provider-sync.js'
import { confirmAction, confirmRemoveProvider } from '../../shared/dialog.js'
import { gameReady, gameFailed, waitForFrame } from '/shared/game-loading.js'
import { standIn, family } from '../../shared/model-names.js'
import { routingControls, limitButton, editLimits, providerButton, editProviders } from '../../shared/router-settings.js'
import { localPath, english } from '../../shared/locale.js'
import { bindScrub, readStatus, replayId, replayPaused, replayLink, viewing } from '../../shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '../../shared/speed-menu.js'
import { battleSite, arrayRace, arraySites, arrayUnlocked, campaignAt, headline, countryTitle, finalOutcome, firstContacts } from './director.js'
import { metrics, historyMetrics, leaderboard, recap, seasons, settlement } from './reports.js'
import { createUsageFilters } from '../../shared/usage-filters.js'
import { fillHistoryCosts, historySummaries } from '../../shared/history-costs.js'
import { researchViewer } from './research.js'
import { modelPlanets } from './system.js'
import { bindSound, soundDay, soundView } from './audio.js'
import { createGalaxy, colors, spectra } from './galaxy.js'
import { BRAND_SVGS, matchModelBrand, brandSvg } from '../../logos.js'
const $ = (id) => document.getElementById(id)
bindSound()
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  )
const icons = {
  trophy: 'M6 3H18V8C18 17 6 17 6 8Z M6 5H2Q2 11 7 11 M18 5H22Q22 11 17 11 M12 15V20 M7 21H17',
  draw: 'M12 2L21 7V17L12 22L3 17V7Z M8 10H16 M8 14H16',
  incident: 'M12 2L22 20H2Z M12 8V13 M12 16V17',
  discovery: 'M12 2L15 9L22 12L15 15L12 22L9 15L2 12L9 9Z',
  shield: 'M12 2L21 5V10Q21 17 12 22Q3 17 3 10V5Z M12 6V17 M7 10H17',
  fleet: 'M12 2L17 16L12 13L7 16Z M5 11L2 21L8 18 M19 11L22 21L16 18',
  relay: 'M5 17L12 4L20 17H5 M2 17L5 14L8 17L5 20Z M17 17L20 14L23 17L20 20Z M9 5L12 2L15 5L12 8Z',
  buildings: 'M3 21V10H9V21 M9 21V4H15V21 M15 21V8H21V21 M1 21H23 M12 1V4',
  supply: 'M3 13L12 18L21 13 M3 17L12 22L21 17 M2 9L12 3L22 9L12 15Z',
  jump: 'M5 19L19 5 M7 5H19V17',
  again: 'M3 5V11H9 M4 10A8.5 8.5 0 1 1 5 17',
  minerals: 'M3 17L6 8L12 4L19 7L22 16L16 20H7Z M6 8L11 11L19 7 M11 11L13 19',
  energy: 'M13 2L4 14H11L10 22L20 9H13Z',
  crystal: 'M12 2L20 9L12 22L4 9Z M4 9H20 M12 2L9 9L12 22L15 9Z',
  sidebar: 'M5 4H19Q21 4 21 6V18Q21 20 19 20H5Q3 20 3 18V6Q3 4 5 4Z M9 4V20',
  arrow: 'M20 12H4 M11 5L4 12L11 19',
  collapse: 'M12 6L6 12L12 18 M19 6L13 12L19 18',
  more: 'M5 12H19 M13 6L19 12L13 18',
  chart: 'M4 16L10 6L20 10L14 19Z M10 6L14 19 M6 16A2 2 0 1 1 2 16A2 2 0 1 1 6 16 M12 6A2 2 0 1 1 8 6A2 2 0 1 1 12 6 M22 10A2 2 0 1 1 18 10A2 2 0 1 1 22 10 M16 19A2 2 0 1 1 12 19A2 2 0 1 1 16 19',
  relations: 'M3 16L10 6M14 6L21 16M6 18H18 M15 5A3 3 0 1 1 9 5A3 3 0 1 1 15 5 M7 18A3 3 0 1 1 1 18A3 3 0 1 1 7 18 M23 18A3 3 0 1 1 17 18A3 3 0 1 1 23 18',
  expand: 'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15',
  shrink: 'M3 9H9V3 M15 3V9H21 M21 15H15V21 M9 21V15H3',
  clash: 'M21 21L16 16 M18 14L14 18 M16 16L4 7L3 3L7 4Z M3 21L8 16 M6 14L10 18 M8 16L10 13 M14 9L17 4L21 3L20 7L15 11',
  advance: 'M3 11L21 3L14 21L11 13Z M11 13L21 3',
  chevron: 'M6 9L12 15L18 9',
  usage: 'M3 3V21H22 M7 16V11 M12 16V5 M17 16V8',
  rank: 'M4 20V13H9V20 M9 20V6H15V20 M15 20V10H20V20 M2 20H22',
  settings:
    'M3 6H7M11 6H21 M3 12H13M17 12H21 M3 18H6M10 18H21 M11 6A2 2 0 1 0 7 6A2 2 0 1 0 11 6 M17 12A2 2 0 1 0 13 12A2 2 0 1 0 17 12 M10 18A2 2 0 1 0 6 18A2 2 0 1 0 10 18',
  mail: 'M3 5H21V19H3Z M3 6L12 13L21 6',
  book: 'M3 4Q8 3 12 6Q16 3 21 4V19Q16 18 12 21Q8 18 3 19Z M12 6V21',
  archive: 'M2 5H22V9H2Z M4 9V20H20V9 M9 13H15',
  atlas: 'M20 12A8 8 0 1 1 4 12A8 8 0 1 1 20 12 M6 9C-6 18 4 20 13 15C22 10 27 4 17 7',
  layers: 'M2 8L12 3L22 8L12 13Z M2 12L12 17L22 12 M2 16L12 21L22 16',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12Z M15 12A3 3 0 1 0 9 12A3 3 0 1 0 15 12',
  focus: 'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15 M16 12A4 4 0 1 0 8 12A4 4 0 1 0 16 12',
  target: 'M22 12H15 M9 12H2 M12 2V9 M12 15V22 M20 12A8 8 0 1 0 4 12A8 8 0 1 0 20 12',
  help: 'M21 12A9 9 0 1 0 3 12A9 9 0 1 0 21 12 M9 9A3 3 0 1 1 13 12L12 13V14 M12 17H12.1',
  plus: 'M5 12H19M12 5V19',
  minus: 'M5 12H19',
  close: 'M5 5L19 19M5 19L19 5',
  play: 'M6 4L20 12L6 20Z',
  pause: 'M6 4H10V20H6Z M14 4H18V20H14Z',
  prev: 'M19 5L8 12L19 19Z M5 5H6V19H5Z',
  next: 'M5 5L16 12L5 19Z M18 5H19V19H18Z',
  first: 'M21 5L12 12L21 19Z M11 5L2 12L11 19Z',
  last: 'M3 5L12 12L3 19Z M13 5L22 12L13 19Z',
}
const icon = (key) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[key] + '"/></svg>'
const marks = {
  A: 'M20 0L25 22L20 38L15 22Z M2 6L11 14L14 24L18 34L8 27L3 19L11 24L4 15Z M38 6L29 14L26 24L22 34L32 27L37 19L29 24L36 15Z',
  B: 'M2 3L11 14L18 17L19 23L12 21L5 15Z M38 3L29 14L22 17L21 23L28 21L35 15Z M1 15L10 23L18 26L20 38L22 26L30 23L39 15L35 25L27 30L26 34L35 29L29 36L20 40L11 36L5 29L14 34L13 30L5 25Z M20 2L25 9L20 14L15 9Z',
  C: 'M1 6Q16 9 19 27Q3 24 1 6 M39 6Q24 9 21 27Q37 24 39 6 M3 21L18 30L20 40L22 30L37 21L31 33L20 36L9 33Z M20 1L25 9L20 19L15 9Z',
  D: 'M20 0Q33 13 20 28Q7 13 20 0 M1 10Q13 13 17 30Q2 26 1 10 M39 10Q27 13 23 30Q38 26 39 10 M3 26L20 34L37 26L30 35L20 39L10 35Z',
}
const insignia = {
  飞翼: marks.A,
  凤凰: marks.B,
  新芽: marks.C,
  莲花: marks.D,
  太阳: 'M20 0L24 9L34 6L31 16L40 20L31 24L34 34L24 31L20 40L16 31L6 34L9 24L0 20L9 16L6 6L16 9Z M20 12A8 8 0 1 0 20 28A8 8 0 1 0 20 12 M20 16A4 4 0 1 0 20 24A4 4 0 1 0 20 16',
  星环: 'M7 22A13 13 0 0 1 30 12Q16 22 7 22 M33 18A13 13 0 0 1 10 28Q24 25 33 18 M6 18Q-8 35 31 14Q41 7 32 9Q43 4 38 13Q22 28 3 28Q-3 27 6 18',
  山峰: 'M0 32L12 11L15 16L6 32Z M11 32L25 4L40 32L31 32L25 18L18 32Z M21 32L25 24L29 32Z',
  罗盘: 'M20 0L24 16L40 20L24 24L20 40L16 24L0 20L16 16Z M20 15L15 20L20 25L25 20Z M6 6L16 12L12 16Z M34 6L28 16L24 12Z M34 34L24 28L28 24Z M6 34L12 24L16 28Z',
  闪电: 'M22 1L33 1L22 15L35 15L10 40L18 22L6 22Z',
  王冠: 'M1 9L12 18L20 3L28 18L39 9L33 29L7 29Z M8 32H32V36H8Z M20 14L16 21L20 25L24 21Z',
  盾牌: 'M20 1L37 8Q36 30 20 39Q4 30 3 8Z M20 7L9 12Q12 28 20 32Q28 28 31 12Z M20 11L26 16L20 27L14 16Z',
  月牙: 'M24 1A19 19 0 1 0 39 26A16 16 0 0 1 24 1 M29 4L31 11L38 13L31 15L29 22L27 15L20 13L27 11Z',
  星门: 'M2 33V18A18 18 0 0 1 38 18V33H32V18A12 12 0 0 0 8 18V33Z M20 10L26 23L20 38L14 23Z',
  雪花: 'M18 1H22V10L29 3L32 6L22 16V18H24L34 8L37 11L30 18H39V22H30L37 29L34 32L24 22H22V24L32 34L29 37L22 30V39H18V30L11 37L8 34L18 24V22H16L6 32L3 29L10 22H1V18H10L3 11L6 8L16 18H18V16L8 6L11 3L18 10Z',
  三叉戟:
    'M20 0L27 11H23V22Q32 19 31 10L27 13L36 2Q42 23 23 28V39H17V28Q-2 23 4 2L13 13L9 10Q8 19 17 22V11H13Z',
  彗星: 'M1 26L34 2L21 18L39 9L20 33Q5 44 1 26Z M12 23A5 5 0 1 0 12 33A5 5 0 1 0 12 23',
}
const crest = (c) => {
  if (!identified(c)) return '<span class="seal" aria-hidden="true">?</span>'
  const n = nations()[c] || {}
  const key = match()?.config?.models?.[c] || n.prefix || ''
  // Keep the actual model silhouette, with the realm's colour even in mirror matches.
  const slug = standIn(key) || matchModelBrand(key) || matchModelBrand(seatModelName(c)) || n.brand
  if (Object.hasOwn(BRAND_SVGS, slug)) return brandSvg(slug, 'seal mark-' + slug, 'var(--c, currentColor)')
  return (
    '<svg class="seal" viewBox="0 0 40 40" aria-hidden="true"><path fill-rule="evenodd" d="' +
    (insignia[n.logo] || marks[c]) +
    '"/></svg>'
  )
}
for (const b of document.querySelectorAll('[data-icon]')) {
  b.innerHTML = icon(b.dataset.icon) + b.innerHTML
  b.setAttribute('aria-label', b.title || b.textContent)
}
let ids = [],
  draft = null,
  lastProvider = 'flyingrtx'
const names = {
  relief: '救灾交付', crisis: '银河危机', policy: '国策', encounter: '遭遇', society: '社会', wonder: '巨构',
  mail: '私信',
  broadcast: '公告',
  offer: '提案',
  support: '联防',
  politics: '政局',
  trade: '交割',
  cede: '割让',
  pact: '条约',
  war: '宣战',
  move: '调动',
  claim: '占领',
  tech: '研究',
  intel: '情报',
  anomaly: '星系事件',
  colony: '殖民',
  command: '编队',
  attrition: '退役',
  retreat: '撤退',
  race: '胜局',
  reversal: '逆转',
  tribute: '进贡',
  council: '议会',
  build: '建造',
  battle: '战斗',
  fall: '覆灭',
  scan: '侦察',
  invalid: '未执行',
  extra: '加时',
  end: '终局',
}
const diplomatic = ['relief', 'tribute', 'mail', 'broadcast', 'offer', 'trade', 'cede', 'pact', 'war', 'council', 'support', 'politics']
let status,
  mid,
  frames = [],
  at = 0,
  fog = '',
  governmentSince = 0,
  encounters = new Map(),
  settled = false,
  panel = '',
  arg = '',
  filter = '',
  stream = true,
  replay = false,
  auto = true,
  shot = null,
  speed = 1
let correspondents = '',
  conversation = '',
  timer = 0,
  syncing = false,
  shown = '',
  loading = false
const frame = () => frames[at],
  state = () => frame().state
const match = () => status.matches.find((m) => m.id === mid)
const live = () => mid === status.id,
  latest = () => frames.length - 1
const nations = () => state().nations
const label = (c) => (c && identified(c) ? [empireName(c), seatModelName(c)].filter(Boolean).join(' · ') : empireName(c))
const color = (c) => colors[c] || '#cfdae7'
const stats = (s, c) => s.stars.filter((x) => x.owner === c).length
const visible = (s, e) => {
  if (s.deadline && e.kind === 'extra') return false
  if (!fog) return true
  if (e.private) return s.turn >= governmentSince && e.private.includes(fog)
  return (
    ['war', 'fall', 'pact', 'extra', 'end', 'broadcast', 'race', 'council', 'crisis', 'wonder', 'politics'].includes(e.kind) ||
    [e.c, e.old, ...(e.participants || [])].includes(fog) ||
    s.nations[fog].known[e.at]?.turn === s.turn
  )
}
const history = () =>
  frames
    .slice(0, at + 1)
    .reverse()
    .flatMap(({ state: s }) =>
      s.events
        .filter((e) => visible(s, e))
        .map((e) => ({ ...e, turn: s.turn }))
        .reverse(),
    )
const tokenRow = (label, a, b, suffix = '') =>
  `<div class="row"><span>${esc(label)}</span><strong>${tokenHTML(a)} / ${tokenHTML(b)}${suffix}</strong></div>`
const row = (k, v, c = '') =>
  '<div class="row"><span>' +
  esc(k) +
  '</span><strong style="--c:' +
  color(c) +
  '">' +
  esc(v) +
  '</strong></div>'
const section = (t) => '<h3>' + esc(t) + '</h3>'
const info = (t) => '<p class="hint">' + esc(t) + '</p>'
const action = (name, t, value = '', cls = '') =>
  '<button class="' +
  cls +
  '" data-act="' +
  name +
  '" data-key="' +
  esc(value) +
  '">' +
  esc(t) +
  '</button>'
const galaxy = createGalaxy(
  (i,view) => {
    follow(false)
    open('star', i,view)
  },
  () => follow(false),
)
function follow(v) {
  auto = v
  if(!v)$('broadcast-mode').value='wide'
  else if($('broadcast-mode').value==='wide')$('broadcast-mode').value='auto'
  if(!auto)galaxy.stopFollow()
  $('follow').classList.toggle('active', auto)
  $('follow').setAttribute('aria-pressed', String(auto))
}
function error(msg) {
  // 轻量临时提示（6.5 秒自动消失）；服务端持续故障由 renderFault 常驻展示
  $('note').textContent = msg
  $('note').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('note').hidden = true), 6500)
}
let lastFaultHtml = ''
function renderFault() {
  const el = $('fault')
  if (!el) return
  const raw = status?.error || ''
  if (!raw) {
    lastFaultHtml = ''
    el.hidden = true
    el.innerHTML = ''
    return
  }
  const seatsIds = frames.length ? Object.keys(state().nations) : []
  const seatMatch = String(raw).match(/(?:^|[\s·])([A-ZΓΔΘΛΣΩ])(?=$|[\s·,，:：])/)
  const seat = seatMatch && seatsIds.includes(seatMatch[1]) ? seatMatch[1] : ''
  let text = String(raw)
    .replace(/[a-z0-9-]+\|/gi, '')
    .replace(/^(?:上次)?推理(?:暂停|中断)\s*·\s*/, '')
  if (seat) {
    const name = empireName(seat)
    text = text.replace(
      new RegExp(`(^|[\\s·])(?:${seat})(?=$|[\\s·,，:：])`),
      (_, pre) => `${pre}${name}`,
    )
  }
  const m = match()
  const finished = m?.result
  const actBtns = []
  if (!status.spectator && !finished) {
    const busy = !!status.busy
    if(raw.includes('预算保护'))actBtns.push('<button class="fault-btn primary" data-open="usage">查看预算</button>')
    else actBtns.push(
      `<button type="button" class="fault-btn primary" data-act="faultResume"${busy ? ' disabled' : ''}>${busy ? '等待在途请求…' : '恢复推理'}</button>`,
    )
    if (seat) {
      actBtns.push(
        `<button type="button" class="fault-btn" data-act="faultSeat" data-key="${seat}">更换 ${esc(empireName(seat))} 模型</button>`,
      )
    }
    actBtns.push(
      '<button type="button" class="fault-btn" data-act="faultProviders">模型设置</button>',
    )
  }
  actBtns.push(
    '<button type="button" class="fault-btn link" data-act="faultCalls">失败详情</button>',
  )
  const html =
    `<div class="fault-body"><b>推理中断</b><span title="${esc(raw)}">${esc(text)}</span></div>` +
    `<div class="fault-actions">${actBtns.join('')}</div>` +
    (status.spectator ? '<div class="fault-sub">等待站主恢复对局</div>' : '')
  if (html !== lastFaultHtml) {
    el.innerHTML = html
    lastFaultHtml = html
  }
  el.hidden = false
}
async function request(url, body) {
  const r = await (body ? fetch : openingGet)(
    url === 'providers' ? '/api/providers' : '/api/games/starorbit/' + url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { signal: AbortSignal.timeout(20000) },
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '读取失败')
  return data
}
// Full frames feed the renderer. Compact days feed the history, director and
// fog-aware charts even when a user jumps directly to the end of the replay.
let days, pendingFrame, seeking, deferCalls, prefetchedTurn
const recentFrames = new Set()
function normalize(day) {
  for (const star of day.state.stars) star.name = starAliases[star.name] || star.name
  return day
}
function compactDay(s) {
  const pick = (x, keys) => Object.fromEntries(keys.map(k=>[k,x[k]]))
  const state = pick(s, ['turn','deadline','result','streak','ruleset','science','joint','target','influence','allies','wars'])
  state.events = s.events.map(({action,...event})=>event)
  state.stars = s.stars.map(x=>pick(x,['name','owner','vein','focus','population']))
  state.ships = s.ships.map(({of})=>({of}))
  state.age = pick(s.age,['arrayDay','crisis','history','mode','shape','epoch'])
  state.nations = Object.fromEntries(Object.entries(s.nations).map(([c,n])=>{
    const summary = pick(n,['home','nick','progress','income','bank','tech','branches','dead','first_contacts','civil','governmentSince'])
    summary.discoveries = n.research.count
    summary.known = Object.fromEntries(Object.entries(n.known).filter(([,v])=>v.turn===s.turn)
      .map(([i,{turn,owner}])=>[i,{turn,owner}]))
    return [c,summary]
  }))
  return {state,trace:{}}
}
function remember(turn, full) {
  frames[turn] = normalize(full)
  recentFrames.add(turn)
  if (recentFrames.size > 16) {
    const oldest = [...recentFrames].find(k=>k!==at && k!==turn)
    recentFrames.delete(oldest)
    frames[oldest] = days[oldest]
  }
}
function readDay(turn, priority) {
  if (pendingFrame?.turn === turn) return pendingFrame.task
  pendingFrame?.controller.abort()
  const controller = new AbortController()
  const task = fetch('/api/games/starorbit/frame?id=' + mid + '&turn=' + turn, {
    priority, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
  }).then(r => {
    if (!r.ok) throw Error('回放读取失败，请重试')
    return r.json()
  }).finally(() => {
    if (pendingFrame?.controller === controller) pendingFrame = null
  })
  pendingFrame = { controller, turn, task }
  return task
}
function bufferNext() {
  if (!days || !replay || seeking || pendingFrame || document.hidden || navigator.connection?.saveData) return
  const turn = at + 1
  // Try once. A failed background read must not retry on every clock tick.
  if (turn > latest() || frames[turn] !== days[turn] || prefetchedTurn === turn) return
  prefetchedTurn = turn
  const index = days
  readDay(turn, 'low').then(full => {
    if (index === days && !seeking) remember(turn, full)
  }).catch(() => {})
}
async function sync(target) {
  if (syncing) return
  syncing = true
  try {
    const raw = await readStatus(() => request('status'))
    deferCalls = raw.spectator && replayId !== null
    const data = viewing(raw)
    document.body.classList.toggle('spectator', data.spectator)
    const desired = target || (status?.id !== data.id ? data.id : mid)
    const m = data.matches.find((x) => x.id === desired)
    if (!m) {
      status = data
      mid = data.id
      frames = []
      throw Error('未找到对局，正在返回当前战局')
    }
    if (mid !== desired) {
      pendingFrame?.controller.abort()
      pendingFrame = seeking = days = prefetchedTurn = null
      recentFrames.clear()
      close()
      callRows = []
      callCount = -1
      mid = desired
      frames = []
      at = 0
      stream = true
      replay = false
      const requestedView = !status && query.get('pov')
      fog = requestedView && Object.hasOwn(m.config.models, requestedView) ? requestedView : ''
      settled = false
      speed = data.speed
      galaxy.setRate(speed)
      galaxy.home()
    }
    const changed = status?.matches.find((v) => v.id === desired)?.usage?.count !== m.usage?.count
    const updating = Object.keys(data.streams || {}).length || Object.keys(status?.streams || {}).length
    const linked = !status && (query.has('turn') || query.has('replay'))
    const requested = linked ? Math.max(0, Math.min(m.latest, Math.trunc(Number(query.get('turn'))) || 0)) : 0
    status = data
    const first = frames.length
    if (!first && m.latest && (replayId !== null || m.result || (m.config.mode && m.latest>12))) {
      const turn = linked ? requested : m.latest
      const [index, full] = await waitForFrame(Promise.all([
        request('timeline?id=' + mid), request('frame?id=' + mid + '&turn=' + turn),
      ]))
      if (!index[m.latest] || full.state.turn !== turn) throw Error('回放不完整')
      days = index.slice(0, m.latest + 1).map(normalize)
      frames = days.slice()
      remember(turn, full)
    }
    for (let i = frames.length; i <= m.latest; i += 6) {
      const batch = await waitForFrame(Promise.all(
        Array.from({ length: Math.min(6, m.latest - i + 1) }, (_, j) =>
          request('frame?id=' + mid + '&turn=' + (i + j)),
        ),
      ))
      for (const {state} of batch) {
        for (const star of state.stars) star.name = starAliases[star.name] || star.name
      }
      if(!days && m.config.mode && batch[0].state.age?.mode) days=[]
      if(days){
        for(const item of batch){
          const s=item.state
          days.push(s.age?.mode ? compactDay(s) : item)
          remember(s.turn,item)
        }
      }else frames.push(...batch)
      if (!first && i <= requested && requested <= latest() && latest() < m.latest) {
        // Draw the requested turn while later batches are still buffering.
        at = requested
        render(false)
        gameReady()
      }
    }
    if (live() && data.opening && frames.length === 1) {
      for (const [c, fields] of Object.entries(data.opening))
        Object.assign(frames[0].state.nations[c], fields)
    }
    if (changed && first === frames.length && (data.opening || panel === 'nation') && !galaxy.pending) render(false)
    // Buffer incoming turns while following a fight. Server play continues independently.
    const waiting = stream && first > 0 && at < latest() && galaxy.pending
    if (linked) {
      at = requested
      render(false)
    } else if (stream && !waiting && at < latest()) {
      await go(!first ? latest() : at + 1, first > 0)
    } else if (!first || (first !== frames.length && panel === 'archive')) render(false)
    transport()
    if (updating && live() && stream && !replay) refreshThoughts()
    renderFault()
    gameReady()
    if (callCount !== m.usage?.count && (!deferCalls || query.has('decision') || query.has('usage'))) {
      const records = fetchCalls()
      if (linked && query.has('decision')) await records
    }
  } catch (e) {
    gameFailed()
    error('观测台 · ' + e.message)
  } finally {
    syncing = false
  }
}
async function control(actionName, more = {}) {
  if (status.spectator) {
    error('请返回大厅登录后操作')
    return false
  }
  try {
    await request('control', { action: actionName, id: status.id, ...more })
    while (syncing) await new Promise((r) => setTimeout(r, 50))
    await sync()
    return true
  } catch (e) {
    error(e.message)
    return false
  }
}
const cleanModel = value => value ? shortModelName(value) : ''
const seatModelName = (c) => {
  const key = match()?.config?.models?.[c] || nations()[c]?.prefix || ''
  if (key === 'local') return 'Qwen3 1.7B'
  const model = cleanModel(key.split('|')[1] || match()?.config?.versions?.[c] || key)
  return { 'gpt-6-luna': 'GPT-6 Luna', 'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite' }[model] || model
}
const seatName = (c, n = nations()) => {
  if (!c) return '中立'
  const nick = n[c]?.nick || (at > 0 && frames[1]?.state.nations[c]?.nick)
  if (nick && !/^(?:帝国)?[A-ZΓΔΘΛΣΩ]$/.test(nick)) return nick
  return '第' + (seats.indexOf(c) + 1) + '帝国'
}
const identified = c => !fog || !c || c === fog || encounters.has(c)
const empireName = (c, n) => identified(c) ? seatName(c, n) : '未知文明 ' + c
const countryOf = (s, c) => s.ruleset >= 17 ? s.allies.find(k => k.includes(c)) || c : c
const countryName = (bloc) => countryTitle(bloc, empireName)
const livingCountries = (s) => [...new Set(Object.keys(s.nations).filter(c => !s.nations[c].dead).map(c => countryOf(s, c)))]
const formatPairs = (list, n = nations()) =>
  (list || [])
    .map((p) => [...p].map((c) => empireName(c, n)).join(' — '))
    .join(' · ') || '无'
const compactMap = matchMedia('(max-width: 990px)')
const setRailCollapsed = (collapsed, persist = false) => {
  document.body.classList.toggle('rail-collapsed', collapsed)
  const rt = $('rail-toggle')
  if (rt) rt.setAttribute('aria-pressed', String(!collapsed))
  if (persist && !compactMap.matches) {
    try {
      localStorage.setItem('starorbit.railCollapsed', collapsed ? '1' : '0')
    } catch {}
  }
}
const syncActiveUi = () => {
  soundView(panel, galaxy.params.diplomacy)
  $('map-tab').classList.toggle('active', !['rank', 'mail', 'log', 'archive'].includes(panel))
  document.querySelectorAll('header [data-open]').forEach((btn) => {
    btn.classList.toggle('active', !!panel && btn.dataset.open === panel)
  })
  document.querySelectorAll('#nations .empire-card[data-seat]').forEach((card) => {
    card.classList.toggle(
      'selected',
      (panel === 'nation' || panel === 'thought') && arg === card.dataset.seat,
    )
  })
}
// Seat codes stay in the protocol. Only presentation text gets expanded.
const starAliases = { '天狼星A': '天狼主星', '人马座 A*': '人马座中心黑洞', '南河三B': '南河三伴星', '天狼星B': '天狼伴星', '波江座40B': '波江座40乙' }
const resolveStars = text => String(text).replace(/天狼星A|人马座 A\*|南河三B|天狼星B|波江座40B/g, name => starAliases[name])
const resolveNames = (text, n = nations()) => {
  if (!text) return ''
  return resolveStars(text)
    .replace(/国度([A-ZΓΔΘΛΣΩ])(?![a-zA-Z_])/g, '$1')
    .replace(/(?<![a-zA-Z0-9_])([A-ZΓΔΘΛΣΩ]{1,8})(\d+)?(?![a-zA-Z_])/g, (raw, seats, id) => {
      const keys = [...seats]
      if (!keys.every((key) => n[key])) return raw
      return keys.map((key) => empireName(key, n)).join('、') + (id ? '·' + id : '')
    })
}
function displayLetter(e) {
  const s = frames[e.turn ?? at]?.state
  return s?.ruleset >= 34 ? letterText(e.body, s.nations[e.to]?.nick) : e.body
}
function displayEvent(e) {
  const t = e.text
  if (e.kind === 'politics') return resolveNames(t, frames[e.turn ?? at].state.nations)
  if (e.kind === 'mail' && e.body && e.to?.length === 1 && state().ruleset >= 33) {
    const roster = frames[e.turn ?? at]?.state.nations
    return empireName(e.c, roster) + ' → ' + empireName(e.to, roster) + '　' + displayLetter(e) + (e.terms ? ' · ' + e.terms : '')
  }
  if (e.kind === 'support') {
    const s = frames[e.turn ?? at].state
    const who = empireName(e.c, s.nations) + (e.relation === '增援' ? ' 增援 ' + empireName(e.other, s.nations) : ' 撤回')
    const fuel = e.energy ? ' · 消耗 ' + e.energy + ' 能' : ''
    return who + ' · ' + e.units.length + ' 艘抵达 ' + s.stars[e.at].name + fuel
  }
  if (e.kind === 'invalid' && t.includes(' · ')) {
    const [command,...issues]=t.split(' · ')
    const [cmd]=parseCommands(command)
    const reason=issues.join(' · ').replace(/需矿能晶\[(\d+), (\d+), (\d+)\]/,(_,m,e,x)=>
      '需要'+[+m && m+' 矿',+e && e+' 能',+x && x+' 晶'].filter(Boolean).join('、'))
    return (cmd ? cmd.tag+' · '+cmd.text : resolveNames(command))+' · '+resolveNames(reason)
  }
  if (e.kind === 'offer' && state().ruleset >= 24) {
    const offer = t.match(/^(.) → (.) · (提议|拒绝)(互|通|密|和|盟|保护|附庸|贸)$/)
    if (offer) return empireName(offer[1]) + ' → ' + empireName(offer[2]) + ' · ' + offer[3] + offerNames[offer[4]]
  }
  if (e.kind === 'trade') {
    const match = t.match(/^(.) 交付 (.+)，(.) 交付 (.+)$/)
    if (match) {
      const [, a, u, b, v] = match,
        na = empireName(a),
        nb = empireName(b),
        what = (x) =>
          x
            .replace(/^舰(\d+)$/, '舰艇 #$1')
            .replace(/^矿(\d+)$/, '$1 矿')
            .replace(/^晶(\d+)$/, '$1 晶')
            .replace(/^能(\d+)$/, '$1 能源')
      if (u === '无' || v === '无')
        return (
          (u === '无' ? nb + ' → ' + na + '　' + what(v) : na + ' → ' + nb + '　' + what(u)) +
          ' · 单向交付'
        )
      return na + ' 的' + what(u) + ' ⇄ ' + nb + ' 的' + what(v) + (e.installment?' · 商约 '+e.installment+'/'+(e.term || 3):'')
    }
  }
  if (e.kind === 'move')
    return (
      empireName(e.c) +
      '　' +
      state().stars[e.src].name +
      ' → ' +
      state().stars[e.at].name +
      ' · ' +
      e.num +
      ' 艘' + (e.encounter ? '，' + e.arrived + ' 艘通过航道' : '')
    )
  return resolveNames(t)
}
function stardate(day) {
  const year = 2200 + Math.floor(day / 360)
  const month = 1 + Math.floor((day % 360) / 30)
  return [year, month, 1 + (day % 30)].map((x) => String(x).padStart(2, '0')).join('.')
}
function transport() {
  if (!frames.length) return
  const onAir = live() && stream,
    playing = (replay && !galaxy.held) || (onAir && status.running && !status.spectator)
  $('turn').textContent = stardate(at)
  const outcome = finalOutcome(state(), seatName, english)
  $('state').classList.toggle('finished', !!outcome)
  $('state').textContent = outcome
    ? outcome.title
    : !stream || !live()
        ? '回放'
        : status.error
          ? '推理中断'
          : status.busy
            ? status.running
              ? status.phase
              : '等待在途请求'
            : playing
              ? '运行中'
              : '已暂停'
  if (state().age?.mode && state().age.mode!=='civil') $('state').textContent+=' · '+campaigns[state().age.mode].split(' · ')[0]
  if (!state().age && !state().result && !state().deadline && at >= 30) $('state').textContent += ' · 加时'
  $('timeline').style.setProperty('--played', (at / (latest() || 1)) * 100 + '%')
  $('state').classList.toggle('running', playing)
  $('play').innerHTML = icon(playing ? 'pause' : 'play')
  $('play').title = playing ? '暂停' : at === latest() && match().result ? '重播' : '播放'
  $('play').setAttribute('aria-label', $('play').title)
  $('speed').textContent = speed + '×'
  $('play').disabled = status.spectator ? !latest() : onAir && status.busy && !status.running
  $('next').disabled = at === latest() && (status.spectator || !live() || !!match().result || status.busy || status.running)
  $('back').disabled = $('begin').disabled = at === 0
  $('scrub').max = latest()
  $('scrub').dataset.playing = String(playing)
  $('scrub').value = at
  if (panel === 'new' && $('startGame'))
    $('startGame').disabled = loading || !Object.keys(status.models).length
}
const rank = (e) =>
  [
    'end',
    'fall',
    'anomaly',
    'battle',
    'claim',
    'pact',
    'trade',
    'war',
    'tech',
    'move',
    'mail',
    'broadcast',
    'build',
  ].indexOf(e.kind)
const updateTabs = document.querySelectorAll('#updates [aria-controls]')
let activeUpdates = $('front')
for (const tab of updateTabs) {
  tab.onclick = () => {
    activeUpdates.hidden = true
    activeUpdates = $(tab.getAttribute('aria-controls'))
    activeUpdates.hidden = false
    for (const item of updateTabs) item.setAttribute('aria-pressed', String(item === tab))
    fitUpdates()
  }
}

const totalForce = (e) =>
  e.kind === 'battle' ? Object.values(e.forces).reduce((a, b) => a + b, 0) : e.arrived ?? e.num

// Keep the last visible row whole. Overflow stays reachable by scrolling.
function fitUpdates() {
  const section = $('updates')
  if (!section.offsetWidth) return
  const list = activeUpdates
  const command = $('command')
  const available = parseFloat(getComputedStyle(command).maxHeight) -
    (list.getBoundingClientRect().top - command.getBoundingClientRect().top + command.scrollTop) - 10
  let bottom = 0
  const offset = list.getBoundingClientRect().top - list.scrollTop
  for (const row of list.children) {
    const end = Math.ceil(row.getBoundingClientRect().bottom - offset)
    if (end > available && bottom) break
    bottom = end
  }
  list.style.maxHeight = bottom && bottom < list.scrollHeight ? bottom + 'px' : ''
}
const railObserver = new ResizeObserver(fitUpdates)
for (const element of [document.querySelector('.roster'), $('result'), $('updates')]) railObserver.observe(element)
window.addEventListener('resize', fitUpdates)

const storyIcon = e => e.topic === 'front' ? 'target' : ['revolt', 'meteor', 'flare'].includes(e.topic) ? 'incident' : 'discovery'
const storyTime = (e, day) => e.topic === 'front' ? '明日' : e.phase === 'closed' ? '中止' : e.phase ? '结果' : '余 ' + (e.due - day) + ' 天'

function renderContacts(s, events) {
  const ordered = ['battle', 'move'].flatMap((kind) =>
    events.filter(e => e.kind === kind && e.arrived !== 0).sort((a, b) => totalForce(b) - totalForce(a)),
  )
  const priority = e => e.at === shot?.main?.at ? 0 : e.at === shot?.second?.at ? 1 : 2
  ordered.sort((a,b)=>priority(a)-priority(b))
  const locations = new Set()
  const contacts = []
  for (const e of ordered) {
    if (locations.has(e.at)) continue
    locations.add(e.at)
    const battle = e.kind === 'battle'
    const emblems = (battle ? e.participants : [e.c])
      .map((c) => `<i style="--c:${color(c)}" title="${esc(empireName(c))}">${crest(c)}</i>`)
      .join('')
    const featured = battle && contacts.length === 0
    const lost = battle ? Object.values(e.lost).reduce((n, v) => n + v, 0) : 0
    const stars = esc(battleSite(s, e.at).name)
    const title = esc(displayEvent(e))
    contacts.push(
      featured
        ? `
      <button class="contact spotlight" data-act="news" data-key="${e.at}" title="${title}">
        <span class="clash">${icon('clash')} ${e.lane ? '遭遇' : '交战'}</span>
        <strong>${stars}</strong>
        <span class="combatants">${emblems}</span>
        <span class="dispatch">${totalForce(e)} 艘参战　${e.action?'跟随舰队':'损失 '+lost+' 艘'}</span>
        <span class="watch">${icon('play')}</span>
      </button>`
        : `<button class="contact" data-act="news" data-key="${e.at}" title="${title}">
        <span class="${battle ? 'clash' : 'advance'}" aria-label="${battle ? '交火' : '调动'}">${icon(battle ? 'clash' : 'advance')}</span>
        <strong>${stars}</strong>
        <span class="combatants">${emblems}</span>
        <b>${totalForce(e)} <small>艘</small></b>
      </button>`,
    )
    if (contacts.length === 5) break
  }
  const stories = shot.incidents.map(e => `
    <button class="contact local-story ${storyIcon(e)}" data-act="news" data-key="${e.at}" title="${esc(e.detail || e.story)}">
      ${icon(storyIcon(e))}<strong>${esc(e.title)}</strong><span>${esc(s.stars[e.at].name)}</span>
      <small>${storyTime(e, s.turn)}</small>
    </button>`)
  contacts.splice(ordered[0]?.kind === 'battle' ? 1 : 0, 0, ...stories)
  $('front').innerHTML = contacts.slice(0,5).join('') || '<p class="quiet">暂无交火或调动</p>'
}

// Compare only dates the spectator has reached. Intel never uses hidden fleets or planets.
function territory(s, c) {
  if (!fog || fog === c) return stats(s, c)
  return Object.values(s.nations[fog].known).filter((k) => k.owner === c && k.turn === s.turn).length
}

function seriesGraph(values, max, label) {
  if (values.length < 2) return '<span class="no-history" aria-label="暂无历史">—</span>'
  const coordinates = values.map((n, i) => [2 + (i * 56) / (values.length - 1), 24 - (n * 21) / max])
  const path = 'M' + coordinates.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L')
  const [x, y] = coordinates.at(-1)
  return `<svg viewBox="0 0 60 28" class="trend" role="img" aria-label="${label}">
    <title>${label}　${values.join(' → ')}</title>
    <path d="${path}V26H2Z" fill="currentColor" opacity=".12"/>
    <path d="${path}" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/>
    <circle cx="${x}" cy="${y}" r="2" fill="currentColor"/>
  </svg>`
}

const standard = (c) => `<span class="standard" aria-hidden="true">${crest(c)}</span>`
function contactsFor(c) {
  return c === fog ? encounters : firstContacts(frames, at, c)
}
function meetingsToday() {
  if (fog) return [...encounters.values()].filter(record => record.turn === at)
  const pairs = new Map()
  for (const c of ids) {
    for (const record of contactsFor(c).values()) {
      const key = [c, record.other].sort().join('')
      if (!pairs.has(key) || record.turn < pairs.get(key).turn) pairs.set(key, record)
    }
  }
  return [...pairs.values()].filter(record => record.turn === at)
}
function contactEntry(record) {
  const { other, turn, via, at: site } = record
  const where = site == null ? via : state().stars[site].name + ' · ' + via
  return `<button class="first-contact" data-act="intel" data-key="${other}" style="--c:${color(other)}">
    ${crest(other)}<span><strong>${esc(empireName(other))}</strong>
    <small>${esc(where)}</small></span><time>第 ${turn} 日</time>${icon('more')}</button>`
}
function contactList(c) {
  const list = [...contactsFor(c).values()]
  return section('首次接触') + (list.map(contactEntry).join('') || info('尚未接触其他文明'))
}
function ruler(c) {
  const active = fog === c
  return `<div class="ruler" style="--c:${color(c)}">
    <button data-act="fog" data-key="${active ? '' : c}">${icon('eye')}${active ? '切回全知视角' : '切换到该国视角'}</button>
  </div>`
}
let rosterSort = ''
function orderRoster() {
  const cards = Array.from($('nations').children)
  const compare = (a, b) => +b.dataset[rosterSort] - a.dataset[rosterSort]
  cards.sort((a, b) => (rosterSort && compare(a, b)) || a.dataset.seat.localeCompare(b.dataset.seat))
  $('nations').append(...cards)
  for (const button of document.querySelectorAll('#rail [data-sort]')) {
    button.setAttribute('aria-pressed', String(button.dataset.sort === rosterSort))
  }
}
for (const button of document.querySelectorAll('#rail [data-sort]')) {
  button.onclick = () => {
    rosterSort = rosterSort === button.dataset.sort ? '' : button.dataset.sort
    orderRoster()
    showThoughts()
  }
}

function renderRoster(s) {
  const samples = frames.slice(Math.max(at - 13, 0), at + 1)
  const rows = ids.map((c) => {
    const series = samples.map((f) => territory(f.state, c))
    const ships = !fog || fog === c ? s.ships.filter((f) => f.of === c).length : null
    const previous = samples.at(-2)?.state
    const delta = previous && ships !== null ? ships - previous.ships.filter((f) => f.of === c).length : 0
    return { c, series, count: series.at(-1), ships, delta }
  })
  const max = Math.max(1, ...rows.flatMap((r) => r.series))
  const unclaimed = s.stars.length - rows.reduce((sum, r) => sum + r.count, 0)
  const blocs = [...new Set(ids.map(c => countryOf(s, c)))].map(key => {
    const members = rows.filter(r => key.includes(r.c))
    const count = members.reduce((v, r) => v + r.count, 0)
    const ships = fog ? null : members.reduce((v, r) => v + r.ships, 0)
    return { key, count, ships, members }
  })
  const alive = s.ruleset >= 17 ? livingCountries(s).length : ids.length
  const seen = fog && Object.values(s.nations[fog].known).filter(k => k.turn === s.turn).length
  $('rail-title').textContent = fog ? '可见 ' + seen + '/' + s.stars.length + ' 星系' : alive + ' 国 · ' + s.stars.length + ' 星系'
  const trailLabel = fog ? '可见领地' : '领地走势'
  $('trail-title').textContent = fog ? '可见' : '走势'
  $('trail-title').title = trailLabel
  $('territories').innerHTML =
    blocs
      .map(({ key, count }) =>
        count
          ? `<i style="--c:${color(key[0])};flex:${count}" title="${esc(countryName(key))} · ${count} 星系"></i>`
          : '',
      )
      .join('') +
    (unclaimed
      ? `<i style="flex:${unclaimed}" title="${fog ? '未确认' : '中立'} · ${unclaimed} 星系"></i>`
      : '')
  const change = (v) => v
    ? '<small class="change ' + (v > 0 ? 'gain' : 'loss') + '">' + (v > 0 ? '+' : '−') + Math.abs(v) + '</small>'
    : '<small class="change steady">—</small>'
  const card = ({ c, count, ships, series, delta }) => {
    const n = s.nations[c]
    if (!identified(c)) return `<div class="empire-card" data-seat="${c}" data-stars="-1" data-ships="-1" style="--c:#8797ac">
      <button class="country unknown" data-act="nation" data-key="${c}" title="切换到 ${c} 席视角">
        <span class="standard">?</span><span class="identityName"><strong>${esc(empireName(c))}</strong><small>尚未接触</small></span>
        <span></span><b>—</b><span class="force">—</span>
      </button></div>`
    const model = seatModelName(c)
    const detail = model + (n.civil && (!fog || identified(c)) ? ' · ' + n.civil.kind : '') + (n.dead ? ' · 已覆灭' : '')
    const preview = seriesGraph(series, max, trailLabel + ' · ' + samples.length + ' 天')
    return `<div class="empire-card${n.dead ? ' dead' : ''}" data-seat="${c}" data-stars="${count}" data-ships="${ships ?? -1}" style="--c:${color(c)}">
    <button data-act="nation" data-key="${c}" title="${esc(label(c))} · ${fog===c?'查看档案':'切换视角'}" class="country" aria-pressed="${fog===c}">
      ${standard(c)}
      <span class="identityName"><strong>${esc(empireName(c))}</strong><small>${esc(detail)}</small></span>
      ${preview}
      <b aria-label="${count} 星系" title="星系数与当日净变化">${count}${change(series.length>1 ? count-series.at(-2) : 0)}</b>
      <span class="force" aria-label="${ships === null ? '舰艇数未知' : ships + ' 艘舰艇'}">${ships ?? '—'}${ships === null ? '' : change(delta)}</span>
    </button>
  </div>`
  }
  $('nations').innerHTML = blocs.map(({ key, count, ships, members }) => {
    if (members.length === 1) return card(members[0])
    return `<section class="federation-roster" data-seat="${key}" data-stars="${count}" data-ships="${ships ?? -1}" style="--c:${color(key[0])}">
      <div class="federation-heading"><strong>${esc(countryName(key))}</strong><b>${count}</b><b>${ships ?? '—'}</b></div>
      ${members.map(card).join('')}
    </section>`
  }).join('')
  const hidden = !!fog
  document.querySelector('#rail [data-sort="ships"]').disabled = hidden
  if (hidden && rosterSort === 'ships') rosterSort = ''
  orderRoster()
}

function turningPoints(day) {
  const s = frames[day]?.state
  if (!s || !day) return []
  const previous = frames[day - 1].state
  const points = s.events.filter(e => visible(s, e) && (
    ['race', 'end', 'fall', 'cede'].includes(e.kind) ||
    (e.phase === 'resolved' && ['meteor', 'revolt', 'contact', 'vault'].includes(e.topic)) ||
    (e.kind === 'battle' && Object.values(e.lost).reduce((a,b) => a+b, 0) >= 4) ||
    (e.kind === 'claim' && e.old && (s.stars[e.at].vein || previous.nations[e.old]?.home === e.at || (e.at === 0 && arrayUnlocked(s)))) ||
    (e.kind === 'intel' && (e.text.includes('停产') || e.text.includes('摧毁')))
  )).map(e => ({ ...e, turn: day }))
  for (const [c,n] of Object.entries(previous.nations)) {
    for (const [name,count] of Object.entries(n.progress || {})) {
      if (arrayRace(previous) && points.some(e => e.mode === 'array' && e.phase === 'broken')) continue
      if (!s.result && !s.nations[c].progress?.[name])
        points.unshift({ kind: 'reversal', turn: day, at: null, c, text: c + ' 的' + name + '倒计时中断 · ' + count + '/3' })
    }
  }
  return points
}

function renderObjective(s) {
  const el = $('result')
  if (s.result) {
    el.hidden = true
    return
  }
  const winners = (keys) => s.ruleset >= 17 ? countryName(keys) : [...keys].map((c) => empireName(c)).join(' × ')
  const remaining = v => v === 2 ? ' · 剩最后一次行动' : ' · 还需保持 ' + (3 - v) + ' 天'
  const ready = s.joint?.ready || []
  const text = Object.entries(s.streak)
    .map(([k, v]) => winners(k) + (k.length > 1 ? ' 联合称霸' : ' 独立称霸') + remaining(v))
    .concat(ready.map(k => winners(k) + ' · 明日可启动联合称霸倒计时'))
    .concat(ids.flatMap((c) => Object.entries(s.nations[c].progress || {})
      .map(([name, count]) => winners(countryOf(s, c)) + '　' + (arrayRace(s) ? '银心阵列' : name) + remaining(count))))
    .join(' · ')
  const reversal = turningPoints(at).find(e => e.kind === 'reversal' || (e.mode === 'array' && e.phase === 'broken'))
  const headline = text || (reversal ? displayEvent(reversal) : '')
  el.hidden = !headline
  const races = ready.length + Object.keys(s.streak).length + Object.values(s.nations).reduce((sum,n) => sum + Object.keys(n.progress || {}).length,0)
  el.classList.toggle('echo', races === 1)
  el.title = headline
  el.textContent = headline
  el.dataset.open = !text && reversal ? 'log' : 'rules'
}

// The event histogram and tooltip share the current observer's visibility.
let activity = []
function renderActivity() {
  activity = frames.map(
    ({ state: s }) => s.events.filter((e) => e.kind === 'battle' && visible(s, e)).length,
  )
  const peak = Math.max(1, ...activity)
  const keyDays = activity.map((_, day) => turningPoints(day).length)
  $('activity').style.setProperty('--days', activity.length)
  $('activity').innerHTML = activity
    .map(
      (n, day) =>
        `<i style="height:${n ? 24 + (76 * n) / peak : 12}%;left:${(100 * day) / (latest() || 1)}%" class="${day <= at ? 'past' : ''}${keyDays[day] ? ' moment' : ''}"></i>`,
    )
    .join('')
  $('scrub').setAttribute('aria-valuetext', stardate(at) + '，' + activity[at] + ' 场交火')
}
$('scrub').onpointermove = (e) => {
  if (!frames.length) return
  const rect = e.currentTarget.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - 6) / (rect.width - 12)))
  const day = Math.round(ratio * latest())
  const detail = $('day-detail')
  detail.hidden = false
  detail.style.left = (100 * day) / (latest() || 1) + '%'
  detail.textContent = stardate(day) + ' · ' + activity[day] + ' 场交火' + (turningPoints(day).length ? ' · 关键回合' : '')
}
$('scrub').onpointerleave = () => {
  $('day-detail').hidden = true
}

function toggleInterface() {
  cameraToggle.ariaExpanded = 'false'
  const hidden = document.body.classList.toggle('immersive')
  const btn = $('immersive')
  btn.innerHTML = icon(hidden ? 'shrink' : 'expand')
  btn.title = hidden ? '显示界面 (F)' : '隐藏界面 (F)'
  btn.setAttribute('aria-label', btn.title)
  btn.setAttribute('aria-pressed', String(hidden))
}
$('immersive').onclick = toggleInterface
const cameraToggle = $('camera-toggle')
cameraToggle.onclick = () => {
  cameraToggle.ariaExpanded = String(cameraToggle.ariaExpanded !== 'true')
}
document.addEventListener('pointerdown', e => {
  if (cameraToggle.ariaExpanded === 'true' && !e.target.closest('#camera-toggle, #zoom, #immersive')) {
    cameraToggle.ariaExpanded = 'false'
  }
})

function broadcast(s, shot) {
  const encounter = $('encounter')
  const box = $('broadcast')
  const outcome = finalOutcome(s, seatName, english)
  box.classList.toggle('final', !!outcome)
  box.classList.remove('meeting')
  if (outcome) {
    encounter.hidden = true
    box.hidden = false
    const victors = s.result.winners
    box.style.setProperty('--signal', victors.length === 1 ? color(victors[0]) : 'var(--gold)')
    box.innerHTML = `<button class="verdict" data-open="settlement" title="查看终局结算">
      ${icon(victors.length ? 'trophy' : 'draw')}
      <strong>${esc(outcome.title)}</strong>
      <span>${esc(outcome.detail)}</span>${icon('more')}</button>`
    return
  }
  const skirmish = shot.main?.fight || shot.second?.fight
  encounter.hidden = !skirmish
  if (skirmish) {
    encounter.dataset.key = skirmish.at
    const sides = skirmish.participants.map((seat) =>
      '<span style="--c:' + color(seat) + '">' + crest(seat) + esc(empireName(seat)) + ' <b>' + (skirmish.forces[seat] ?? 0) + '</b></span>'
    ).join(icon('clash'))
    encounter.innerHTML = '<strong>' + esc(battleSite(s, skirmish.at).name) + (skirmish.lane ? ' · 遭遇' : ' · 交战') + '</strong><span class="sides">' + sides + '</span>' + icon('play')
    encounter.title = '进入' + battleSite(s, skirmish.at).name + '战场'
  }
  const title=headline(shot,s,empireName)
  const meetings = meetingsToday()
  if (meetings.length && !shot.count && !shot.arrayNotice && !skirmish) {
    const { seat, other, via, at: site } = meetings[0]
    const pair = fog ? empireName(other) : empireName(seat) + ' × ' + empireName(other)
    const details = site == null ? via : s.stars[site].name + ' · ' + via
    box.classList.add('meeting')
    box.hidden = false
    box.style.setProperty('--signal', color(other))
    box.innerHTML = `<button class="verdict" data-act="intel" data-key="${other}">
      ${crest(other)}<strong>首次接触 · ${esc(pair)}</strong>
      <span>${esc(details)}</span>${icon('more')}</button>`
    return
  }
  box.hidden=!title
  if(!title){box.replaceChildren();return}
  const {main,second}=shot
  const result = !!(shot.count || s.joint?.ready.length || shot.arrayNotice)
  const objective = arrayRace(s) && shot.critical.includes(0) ? 0 : shot.critical.at(-1)
  const focus = result ? objective : main?.at
  const target=result && !shot.critical.length?'data-open="rules"':
    focus!=null?'data-act="news" data-key="'+focus+'"':'data-open="rank"'
  const side=second && (second.fight || (!result && second.claim?.old))
  const race=shot.count
  const meter=race ? '<span class="race-steps" aria-hidden="true">'+[1,2,3].map(i=>'<i class="'+(i<=shot.count?'won':'')+'"></i>').join('')+'</span>' : ''
  const duel=side && second.fight ? second.fight.participants.slice(0,3).map(c=>
    '<span class="duelist" style="--c:'+color(c)+'">'+crest(c)+esc(empireName(c))+' <b>'+(second.fight.forces[c] ?? 0)+'</b></span>').join('') : ''
  const rec=main?.record
  const before=rec?.dates.filter(i=>i<at).at(-1)
  const heading = esc(title.title)
  const headlineText = result ? heading.replace(/ · ([^·]+)$/, ' <span class="outcome-label">$1</span>') : heading
  const bloc = s.ruleset >= 17 && s.science?.bloc
  const signal = bloc?.length > 1 ? [...bloc].map(c => crest(c)).join('') : title.of ? crest(title.of) : icon('atlas')
  box.style.setProperty('--signal',color(bloc?.[0] || title.of))
  box.innerHTML=`
    <button class="headline" ${target}>
      <span class="signal">${signal}</span>
      <span class="bulletin"><span class="kicker">${esc(title.tag)}<i></i>第 ${at} 日</span>
      <strong>${headlineText}</strong>${meter}
      ${title.detail?'<span class="subtitle">'+esc(title.detail)+'</span>':''}</span>
    </button>
    ${!result && before ?'<button class="prior" data-act="prior" data-key="'+before+':'+main.at+'" title="回看前一次交锋">'+icon('prev')+' 第 '+before+' 日</button>':''}
    ${side?'<button class="other-front" data-act="news" data-key="'+second.at+'"><small>'+ (second.fight?'同步交战':'另一路战线') +'</small><b>'+esc(second.star.name)+'</b><span>'+(second.fight?totalForce(second.fight)+' 艘交战':esc(empireName(second.claim.c))+' 占领')+'</span>'+(duel?'<span class="duel">'+duel+'</span>':'')+'</button>':''}`
}
function mode(value) {
  if (!['wide','auto','epic'].includes(value)) return
  if(panel==='star')close()
  $('broadcast-mode').value=value
  follow(value!=='wide')
  galaxy.home()
  if(frame() && auto && !panel && !state().result && shot?.main && !shot.count)
    galaxy.follow(shot.main, null)
}
function duration(){
  if($('broadcast-mode').value !== 'epic')return 5.5
  return shot?.moment ? 6.4 : shot?.main?.fight ? 3.5 : 1.65
}
$('broadcast-mode').onchange=e=>mode(e.target.value)

const research = researchViewer()
function researchRoster() {
  return Object.fromEntries((fog ? [fog] : ids).map(c => [c, empireName(c)]))
}
function render(animate = true) {
  if (!frames.length) return
  const s = state()
  const justEnded = !!s.result && !settled
  settled = !!s.result
  encounters = fog ? firstContacts(frames, at, fog) : new Map()
  governmentSince = s.nations[fog]?.governmentSince || 0
  if (!settled && panel === 'settlement') close()
  const n = s.nations,
    events = s.events.filter((e) => visible(s, e))
  document.querySelector('#nav [data-open="mail"]').classList.toggle('has-letter', events.some(e => e.kind === 'mail'))
  soundDay(mid, s, events, animate, fog)
  if (panel === 'star' && arg < 0 && !events.some(e => e.at === arg && e.lane)) close()
  ids = Object.keys(n)
  $('tech-tab').hidden = !s.age || !frame().shipyard
  if (research.active) research.refresh(frame(), researchRoster(), colors)
  document.body.classList.toggle('crowded', ids.length >= 6)
  const identities = Object.fromEntries(
    ids.map((c) => {
      const prefix = seatModelName(c) || cleanModel(n[c].prefix || '')
      const bloc = countryOf(s, c)
      return [c, { prefix, nick: empireName(c), crest: crest(c), bloc, country: countryName(bloc) }]
    }),
  )
  shot=campaignAt(frames,at,visible,fog)
  const focus=shot.main
  const view=$('broadcast-mode').value
  const guided=auto && animate && !galaxy.params.diplomacy
  if(guided && panel==='star'){
    close()
    follow(true)
    $('broadcast-mode').value=view
  }
  galaxy.load({ ...frame(), visible: events, identities, shot, span:duration() }, fog)
  broadcast(s,shot)
  if (guided && !panel) {
    if(focus && !shot.count && !s.result && (shot.moment || focus.fight || focus.claim?.old)){
      galaxy.follow(focus,shot.cut?()=>{
        if(auto && !panel)open('star',focus.at,'fleet')
      }:null)
    }else galaxy.home()
  }
  renderRoster(s)
  renderContacts(s, events)
  renderActivity()
  showThoughts()
  $('vision').title = fog ? empireName(fog) + '视角 · 战争迷雾' : '切换观战视角'
  $('vision').setAttribute('aria-label', $('vision').title)
  $('vision').classList.toggle('limited', !!fog)
  $('vision').style.setProperty('--c', color(fog))
  $('vision').innerHTML =
    icon('eye') +
    '<span>' +
    (fog ? esc(empireName(fog)) + '<span class="view-suffix">视角</span>' : '全知视角') +
    '</span>' +
    icon('chevron')
  const recent = history()
    .filter((e) => !['invalid', 'scan', 'offer'].includes(e.kind))
    .slice(0, 80)
  const list = recent
    .sort((a, b) => b.turn - a.turn || rank(a) - rank(b))
    .filter((e, i, a) => a.findIndex((q) => q.text === e.text) === i)
    .slice(0, 4)
  $('feed').innerHTML =
    list
      .map(
        (e) =>
          '<button class="news" style="--c:' +
          color(e.c) +
          '" data-act="news" data-key="' +
          (e.at ?? e.kind) +
          '"><small>' +
          stardate(e.turn).slice(5) +
          '</small><span>' +
          esc(displayEvent(e)) +
          '</span></button>',
      )
      .join('') ||
    '<button class="news" style="--c:#8de7fa" data-open="rules"><span>银河纪元 · ' +
      ids.length +
      ' 国启航</span></button>'
  renderObjective(s)
  fitUpdates()
  if (justEnded && !fog && !panel && !document.body.classList.contains('immersive')) open('settlement')
  else if (panel && !['new', 'providers', 'rules', 'layers'].includes(panel)) drawPanel()
  syncActiveUi()
  renderLegend()
  transport()
}
async function go(turn, animate = false) {
  const target = Math.max(0, Math.min(turn, latest()))
  const token = seeking = {}
  if (days && frames[target] === days[target]) {
    try {
      const full = await waitForFrame(readDay(target, 'high'))
      if (seeking !== token) return false
      remember(target, full)
    } catch (e) {
      if (seeking !== token) return false
      seeking = null
      replay = false
      error(e.message)
      transport()
      return false
    }
  }
  seeking = null
  if (days) {
    // A revisit has to stay resident even when prefetch evicts an older day.
    recentFrames.delete(target)
    recentFrames.add(target)
    if (pendingFrame && pendingFrame.turn !== target + 1) pendingFrame.controller.abort()
  }
  at = target
  stream = at === latest() && live()
  if (controlsSpeed()) {
    speed = status.speed
    galaxy.setRate(speed)
  }
  render(animate)
  bufferNext()
  return true
}
function close() {
  galaxy.previewRoute()
  if ($('secret')) $('secret').value = ''
  modelPicker.close()
  if (panel === 'star') {
    follow(false)
    galaxy.leave()
  }
  panel = ''
  $('drawer').hidden = true
  document.body.classList.remove('open')
  syncActiveUi()
}
function changeView(seat) {
  close()
  fog = seat
  galaxy.home()
  render(false)
}
function open(name, value, view='orbit') {
  if (deferCalls && callCount < 0 && (name === 'usage' || name === 'thought')) fetchCalls()
  if (document.body.classList.contains('immersive')) toggleInterface()
  if (!frames.length) return
  if (name === 'providers') {
    openProvidersModal(value || lastProvider)
    return
  }
  if (name === 'new' && panel !== 'providers' && !pmFromNew) draft = null
  if (name === 'new') pmFromNew = false
  if (name === 'usage') {
    usageFilters.reset()
    usageHistory = null
    scope = fog || ''
    phase = ''
    chosenTurn = 0
  }
  if (panel === 'star' && name !== 'star') galaxy.leave()
  if (name === 'star') {
    galaxy.focus(value, view === 'incident' ? 'orbit' : view)
    if (view === 'incident' && innerWidth <= 800) document.body.classList.add('system-sheet')
  }
  panel = name
  arg = value
  filter = ''
  correspondents = ''
  conversation = ''
  $('drawer').hidden = false
  document.body.classList.add('open')
  drawPanel()
  syncActiveUi()
  $('body').scrollTop = 0
}
const pactLabel = {互:'互不侵犯', 通:'军事通行', 密:'秘密同盟'}
const offerNames = { ...pactLabel, 贸:'三日商约', 长贸:'十二日商约', 和:'停战', 盟:'组建联邦', 保护:'提供保护', 附庸:'成为附庸' }
function accords(s, seat) {
  return Object.entries(s.pacts || {})
    .filter(([k, kind]) => (!seat || k.includes(seat)) && (kind !== '密' || !fog || k.includes(fog)))
    .map(([k, kind]) => row(pactLabel[kind], seat ? empireName(k.replace(seat, '')) : formatPairs([k])))
    .join('')
}
// Reconstruct the story from actual frames. No speculation about an AI's motives.
function chronicle() {
  const chapters = []
  const founding = frames[0].state
  let firstContact = true
  const transfers = new Map()
  for (let turn = 1; turn < (fog ? at + 1 : frames.length); turn++) {
    const s = frames[turn].state, prev = frames[turn-1].state
    const candidates = []
    const add = (score, title, detail, c='', site=null, fight=false) => {
      candidates.push({turn, score, title, detail, c, site, fight})
    }
    if (turn === 1) {
      add(95, ids.length+' 国启航', ids.map(c=>empireName(c)).join('、'))
    }
    const events = s.events.filter(e=>visible(s,e))
    for (const e of events) {
      const c=e.c, x=battleSite(s, e.at), name=empireName(c)
      if (e.kind === 'anomaly' && e.phase === 'resolved')
        add(e.topic === 'revolt' && !x.owner ? 89 : 64, x.name + ' · ' + e.title, name + '　' + e.detail, c, e.at)
      if (e.kind === 'battle') {
        const lost = Object.values(e.lost).reduce((n,v)=>n+v,0)
        if (firstContact || lost >= 3 || totalForce(e) >= 8)
          add(firstContact?86:Math.min(88,51+lost*4), x.name+(e.lane?' · 航道遭遇':firstContact?' · 首次交火':'之战'),
            e.participants.map(k=>empireName(k)).join(' × ')+'　参战 '+totalForce(e)+' 艘，损失 '+lost+' 艘',c,e.at,true)
        firstContact = false
      }
      if (e.kind === 'claim' && e.old) {
        const fight=events.some(v=>v.kind==='battle' && v.at===e.at)
        const old=empireName(e.old)
        const count = 1 + (transfers.get(e.at) || 0)
        transfers.set(e.at,count)
        const change = !fog && count>1 ? '第 '+count+' 次易主' : '晶脉易主'
        if (!fog && founding.nations[c].home === e.at)
          add(97,name+' 光复故都',x.name+'　'+old+' → '+name,c,e.at,fight)
        else if (!fog && prev.nations[e.old].home === e.at)
          add(96,old+' 首都失守',name+' 占领'+x.name,c,e.at,fight)
        else if (e.at === 0 && arrayUnlocked(s))
          add(90,'银心易主',old+' → '+name,c,e.at,fight)
        else if (x.vein) add(73,x.name+' · '+change,old+' → '+name,c,e.at,fight)
        else if (!fog && x.focus==='贸易' && x.population>=3)
          add(72,x.name+' · 商港易主',old+' → '+name,c,e.at,fight)
      }
      if (e.kind==='pact' && ['签约','中止','毁约','结盟'].includes(e.relation))
        add(74,{签约:'三日商约',中止:'交割中止',毁约:'条约破裂',结盟:'正式结盟'}[e.relation],displayEvent(e),c)
      if (e.kind === 'intel' && e.text.includes('停产'))
        add(78, x.name+' · 晶脉遇袭',displayEvent(e),c,e.at)
      if (e.kind === 'fall') add(98,name+' 覆灭',displayEvent(e),c)
      if (e.kind === 'race' && e.mode === 'array') {
        const title = e.phase === 'unlocked' ? '银心阵列解锁' :
          e.phase === 'broken' ? '银心阵列中断' : '银心阵列 · ' + s.science.days + '/3'
        add(e.phase === 'broken' ? 94 : e.phase === 'unlocked' ? 85 : 89, title, displayEvent(e), c)
      } else if (e.kind === 'race') add(80,name+' 进入倒计时',displayEvent(e),c)
      if (e.kind === 'attrition' && !fog) add(76,name+' 缺能退役',displayEvent(e),c)
    }
    if (!s.result) {
      for (const e of turningPoints(turn).filter(e=>e.kind==='reversal'))
        add(94,empireName(e.c)+' 的胜局被打断',displayEvent(e),e.c)
      for(const [group,count] of Object.entries(s.streak || {}))
        if(count===1) add(81,formatPairs([group]),'领土达标 · 还需保持两天',group[0])
    }
    if (s.result) {
      const win = [...s.result.winners]
      const reason = s.result.reason === '科技胜利' && arrayRace(s) ? '科技胜利 · 银心阵列' : s.result.reason
      add(100,reason,win.length?win.map(c=>label(c)).join(' × '):s.ruleset >= 17 ? '未决出胜负' : '并列第一',win[0])
    }
    if (candidates.length) chapters.push(candidates.sort((a,b)=>b.score-a.score)[0])
  }
  if(!chapters.length) return info('尚无关键事件')
  const day=chapters.filter(ch=>ch.turn<=at).at(-1)?.turn
  return '<div class="storyline">'+chapters.map(ch=>{
    const name = ch.c ? label(ch.c) : ''
    const selected = ch.turn===day
    const target = ch.turn+':'+ch.site
    return `<article style="--side:${color(ch.c)}" ${selected?'aria-current="step"':''}>
      <button class="story-step" data-act="story" data-key="${ch.turn}">
      <small>${ch.c?crest(ch.c):icon('atlas')}第 ${ch.turn} 日　${esc(name)}</small>
      <strong>${esc(resolveNames(ch.title))}</strong><span>${esc(resolveNames(ch.detail))}</span></button>
      ${ch.site != null?action('event',ch.fight?'▶  观看交火':'查看星系',target+':'+(ch.fight?'battle':'claim'),'story-link'):''}
      ${ch.c && (!fog || fog===ch.c) && frames[ch.turn].trace?.[ch.c]?action('account','当日决策',ch.turn+':'+ch.c,'story-link'):''}
    </article>`
  }).join('')+'</div>'
}

function revealChapter() {
  const container = $('body')
  const mark = container.querySelector('.storyline [aria-current]')
  if (mark) container.scrollTop += mark.getBoundingClientRect().top-container.getBoundingClientRect().top-container.clientHeight*.44
}
const commodity = { 矿:'矿产', 能:'能源', 晶:'晶体' }
function industryList(s) {
  const seats = Object.keys(s.nations).filter(c => !s.nations[c].dead && s.nations[c].industry && identified(c))
  if (!seats.length) return ''
  return '<details class="industry-list" open><summary>产业供需</summary>' + seats.map(c => {
    const { supply, need } = s.nations[c].industry
    const mutual = seats.filter(d => s.nations[d].industry.supply === need && s.nations[d].industry.need === supply)
    const partners = mutual.length ? ' · 互补 ' + mutual.map(d => empireName(d)).join('、') : ''
    return row(empireName(c), '产' + commodity[supply] + ' · 缺' + commodity[need] + partners, c)
  }).join('') + '</details>'
}
function industryReport(s, c) {
  const { economy: e, industry } = s.nations[c]
  if (!industry) return ''
  const lines = [row('产业分工', '产' + commodity[industry.supply] + ' · 缺' + commodity[industry.need], c)]
  if (e.selfSupply) lines.push(row('转产保供', '暂停特产增产'))
  if (e.disruptedUntil > s.turn) lines.push(row('行业受灾', '减产至第 ' + e.disruptedUntil + ' 日'))
  if (e.jointLabs) lines.push(row('联合研发', '今日科研 +2'))
  if (e.processed) lines.push(row('进口加工', e.processed + ' 批 · 合金 +' + e.processed*3 + ' · 繁荣 +' + e.processed*3))
  if (e.recoveryUntil > s.turn || e.recovered) lines.push(row('重建回收', '合金 +' + (e.recovered || 0) +
    (e.recoveryUntil > s.turn ? ' · 至第 ' + e.recoveryUntil + ' 日' : '')))
  return lines.join('')
}

function reliefReport(s, seat = '') {
  const active = s.age.crisis
  const rounds = seat ? [active].filter(Boolean) : [active, ...s.age.history.slice().reverse()].filter(Boolean)
  if (!rounds.length) return ''
  const cards = rounds.map(event => {
    const paid = Object.values(event.aid).reduce((sum, n) => sum + n, 0)
    const left = event.need - paid
    const summary = event.resolved
      ? '第 ' + event.resolved + ' 日 · ' + (event.success ? '联合救援成功' : '救援失败')
      : '至第 ' + event.end + ' 日 · 缺 ' + left + ' 合金'
    const members = seat ? [seat] : Object.keys(s.nations).filter(c =>
      identified(c) && (event.aid[c] || ((!fog || fog === c) && (event.pledges?.[c] || event.standby?.[c]))))
    const lines = members.map(c => {
      const pledged = event.pledges?.[c]
      const amount = event.aid[c] || 0
      const promise = pledged != null && (!fog || fog === c) ? ' / 认缴 ' + pledged : ''
      const limit = (!fog || fog === c) && event.standby?.[c] ? ' · 备付 ' + event.standby[c] : ''
      const extra = event.topped?.[c] ? ' · 含补缴 ' + event.topped[c] : ''
      return row(seat ? '本国救援' : empireName(c), '已交 ' + amount + promise + limit + extra, c)
    }).join('')
    const calls = Object.entries(event.appeals || {}).filter(([from, to]) =>
      (!fog || [from, to].includes(fog)) && (!seat || [from,to].includes(seat)))
      .map(([from, to]) => row('募捐', empireName(from) + ' → ' + empireName(to), from)).join('')
    const impact = !event.sector ? '' : event.success
      ? (event.recovery?.length ? row('联合重建', '达标国各回收 6 合金') : '')
      : row(commodity[event.sector] + '供应', event.resolved ? '暂停增产 8 天' : '失败将暂停增产 8 天')
    return '<div class="relief-report">' + row(event.name, summary) + impact +
      '<div class="relief-meter"><progress aria-label="已交合金" value="' + paid + '" max="' + event.need + '"></progress>' +
      '<b>' + paid + ' / ' + event.need + '</b></div>' + lines + calls + '</div>'
  }).join('')
  return seat ? cards : '<details class="relief-history"' + (active ? ' open' : '') +
    '><summary>联合救援 · ' + (active ? '进行中' : s.age.history.filter(e => e.success).length + ' / ' + rounds.length + ' 次成功') +
    '</summary>' + cards + '</details>'
}

function warReport(s) {
  const fronts = Object.entries(s.age?.fronts || {}).filter(([pair]) =>
    (!fog || pair.includes(fog)) && (!correspondents || [...pair].every(c => correspondents.includes(c))))
  if (!fronts.length) return ''
  const rows = fronts.sort(([, a], [, b]) => b.last - a.last).map(([pair, war]) => {
    const stats = [...pair].filter(c => !fog || c === fog).map(c => {
      const fatigue = war.fatigue[c]
      const penalty = fatigue >= 16 ? ' · 矿能 −20%' : fatigue >= 8 ? ' · 矿能 −10%' : ''
      return row(empireName(c), '损失 ' + war.loss[c] + ' 艘 · 厌战 ' + fatigue + penalty, c)
    }).join('')
    return section(formatPairs([pair]) + ' · 第 ' + (s.turn - war.since + 1) + ' 天') + stats
  }).join('')
  return '<details class="relief-history front-report"><summary>战线损耗 · ' + fronts.length + ' 处</summary>' + rows + '</details>'
}

function openProposals(s) {
  const list = Object.entries(s.age?.treaties || {}).filter(([c, offer]) => {
    const pair = [c, offer.to]
    return offer.until > s.turn && (!fog || pair.includes(fog)) &&
      (!correspondents || pair.every(k => correspondents.includes(k)))
  })
  if (!list.length) return ''
  return section('待回复') + list.map(([c, offer]) => {
    const terms = offer.goods ? ' · 每日' + offer.goods[c] + '换' + offer.goods[offer.to]
      : offer.op === '盟' && s.ruleset >= 34 ? ' · 自动联防，每舰 5 能' : ''
    return row(empireName(c) + ' → ' + empireName(offer.to), (offerNames[offer.op] || offer.op) + terms + ' · 至第 ' + offer.until + ' 日', c)
  }).join('')
}

function galaxyHistory(events) {
  const s=state(), config=match().config
  const editable=!status.spectator && replayId===null && !status.running && !status.busy && !fog
  const branch=editable && !s.result ? action('branch','从第 '+at+' 天创建平行世界',at,'decision-link') : ''
  const seal=editable && live() && at===latest() && !s.result && !s.deadline ? action('conclude','封存本局',at,'decision-link') : ''
  const columns=[]
  if(!fog && at) for(let t=0;t<=at;t+=Math.max(1,Math.ceil(at/120))) {
    const totals={}
    for(const star of frames[t].state.stars)if(star.owner)totals[star.owner]=(totals[star.owner]||0)+1
    const bars=ids.filter(c=>totals[c]).map(c=>`<i style="height:${100*totals[c]/s.stars.length}%;background:${color(c)}"></i>`).join('')
    columns.push(`<button data-act="event" data-key="${t}::" title="第 ${t} 天" aria-label="第 ${t} 天">${bars}</button>`)
  }
  const periods=events.filter(e=>e.era || e.birth || e.kind==='fall'||e.kind==='crisis'||e.kind==='wonder'||e.kind==='council'||e.kind==='war'||e.kind==='pact'||['泰坦','蜂巢母舰','天启','焚天神兵'].includes(e.hull))
  const items=periods.slice(0,80).map(e=>`<button data-act="event" data-key="${e.turn}::"><time>第 ${e.turn} 天</time><span>${esc(displayEvent(e))}</span></button>`).join('')
  const source=config.parent ? row('分支起点','#'+config.parent.id+' · 第 '+config.parent.turn+' 天'):''
  return '<section class="era-history">'+panelTitle('book','银河编年史',s.age.shape+' · '+s.stars.length+' 星系')+
    row(campaigns[s.age.mode],'第 '+at+' 天')+source+
    (columns.length?'<div class="era-lands">'+columns.join('')+'</div><div class="era-axis"><span>开局</span>疆域占比<span>第 '+at+' 天</span></div>':'')+
    branch+seal+(items?'<div class="era-events">'+items+'</div>':'')+'</section>'
}
function diplomaticChat(threads, overview) {
  const country = (c, e) => {
    const n = frames[e.turn].state.nations
    return `<b style="--c:${color(c)}">${crest(c)}${esc(empireName(c, n))}</b>`
  }
  const card = ({ key, last: e, count }) =>
    `<button class="talk-preview" data-act="conversation" data-key="${esc(key)}">
      <span>${country(e.c, e)} → ${country(e.to, e)}<time>第 ${e.turn} 天</time></span>
      <span><span>${esc(displayLetter(e))}</span><small>${count} 条</small></span>
    </button>`
  if (overview) return threads.length ? card(threads[0]) : ''
  const current = threads.find(t => t.key === conversation)
  if (!current) return threads.map(card).join('') || info('尚无可见的外交会谈')
  const { messages, pair, last } = current
  const title = `<div class="talk-heading">${action('conversation', '‹ 全部会谈')}
    <span>${country(pair[0], last)} · ${country(pair[1], last)}</span></div>`
  const right = fog || pair[1]
  const rows = messages.map(e => {
    const link = `data-act="event" data-key="${e.turn}:${e.at ?? ''}:${e.kind}"`
    if (e.kind === 'battle') {
      const star = frames[e.turn].state.stars[e.at].name
      const lost = pair.reduce((total, c) => total + (e.lost?.[c] || 0), 0)
      const total = pair.reduce((sum, c) => sum + e.forces[c], 0)
      return `<button class="talk-outcome joint-battle" ${link}>第 ${e.turn} 天 · ${esc(star)}联防战 · 联军 ${total} 艘，损失 ${lost} 艘 ↗</button>`
    }
    if (e.kind === 'support') {
      return `<button class="talk-outcome" ${link}>第 ${e.turn} 天 · ${esc(displayEvent(e))} ↗</button>`
    }
    if (e.kind === 'politics') {
      return `<button class="talk-outcome" ${link}>第 ${e.turn} 天 · ${esc(politicalLabel(e))} · ${esc(displayEvent(e))}</button>`
    }
    if (e.kind !== 'mail') {
      const offer = e.text.match(/ · (提议|拒绝)(互|通|密|和|盟|保护|附庸)$/)
      const text = offer ? offer[1] + offerNames[offer[2]] : e.text.split(' · ').slice(1).join(' · ')
      const label = e.kind === 'offer'
        ? empireName(e.c, frames[e.turn].state.nations) + ' · ' + text
        : resolveNames(e.text, frames[e.turn].state.nations)
      return `<button class="talk-outcome" ${link}>第 ${e.turn} 天 · ${esc(label)}</button>`
    }
    const reply = e.replyTo ? ' · 回复第 ' + e.replyTo + ' 天' : ''
    return `<button class="talk-line ${e.c === right ? 'reply' : ''}" style="--c:${color(e.c)}" ${link}>
      <span>${country(e.c, e)}<time>第 ${e.turn} 天${reply}</time></span>
      <span>${esc(displayLetter(e))}${e.terms ? '<small class="talk-terms">' + esc(e.terms) + '</small>' : ''}</span></button>`
  })
  return title + '<div class="talk-log">' + rows.join('') + '</div>'
}

function eventPanel(mail) {
  const visibleEvents = history()
  const events = mail ? visibleEvents.filter(e => diplomatic.includes(e.kind)) : visibleEvents
  let html = mail || filter ? '' : recap(events.map(e=>({...e,text:displayEvent(e)})), row, action, stardate)
  if(!filter && !mail && state().age?.mode)html=galaxyHistory(events)+html
  const threads = mail && state().age && state().ruleset >= 33 ? conversations(visibleEvents, fog) : null
  const filters = mail
    ? { '': '全部', mail: threads ? '会谈 ' + threads.length : '密谈', offer: '提案', trade: '交割', pact: '条约' }
    : { '': '全部', story: '战史', fronts: '战役', moments: '转折', battle: '战斗', move: '调动', claim: '领土', build: '建设', anomaly: '事件', invalid: '未执行' }
  if (mail && events.some(e => e.kind === 'support')) filters.support = '联防'
  if (mail && state().ruleset >= 37) filters.politics = '政局'
  const tabs =
    '<div class="tabs">' +
    Object.entries(filters)
      .map(([k, v]) => action('filter', v, k, k === filter ? 'active' : ''))
      .join('') +
    '</div>'
  if (threads) {
    html += tabs
    if (filter === 'mail') return html + diplomaticChat(threads, false)
    if (!filter) html += diplomaticChat(threads, true)
  }
  if (mail && filter === 'politics') {
    html += reputationBoard(state())
  } else if (mail) {
    for (const [c, duty] of Object.entries(state().age?.wings || {})) {
      const pair = [c, duty.ally]
      if ((fog && !pair.includes(fog)) || (correspondents && !pair.every(k => correspondents.includes(k)))) continue
      const count = state().ships.filter(f => f.of === c && duty.ids.includes(f.id) && f.at === duty.at).length
      if (count) html += row(empireName(c) + ' 增援 ' + empireName(duty.ally),
        state().stars[duty.at].name + ' · ' + count + ' 艘 · 至第 ' + (duty.until - 1) + ' 天', c)
    }
    if (state().ruleset >= 24) html += reliefReport(state()) + openProposals(state())
    if (state().ruleset >= 32) html += warReport(state())
    if (state().ruleset >= 27) html += industryList(state())
    if (fog) html += contactList(fog)
    html +=
      row(state().ruleset >= 17 ? '联邦' : '正式联盟', formatPairs(state().allies)) + accords(state()) + row('交战', formatPairs(state().wars))
    for (const [sides, id] of Object.entries(state().objectives || {}))
      html += row(empireName(sides[0]) + ' 的战争目标', state().stars[id].name, sides[0])
    for (const [sides, { until, payer }] of Object.entries(state().truces || {}))
      html += row(payer ? empireName(payer) + ' 附属期限' : formatPairs([sides]), '停战至 ' + stardate(until))
    for(const [pair, deal] of Object.entries(state().contracts || {})) {
      if ((fog && !pair.includes(fog)) || (correspondents && ![...pair].every(c => correspondents.includes(c)))) continue
      html += row((deal.term === 12 ? '长期商路' : '商约')+'余 '+(deal.start+(deal.term || 3)-1-at)+' 天', [...pair].map(c=>empireName(c)+'付'+deal.goods[c]).join(' · '))
    }
    for (const [pair, until] of Object.entries(state().age?.embargo || {})) {
      if (until <= at || (fog && !pair.includes(fog))) continue
      html += row(formatPairs([pair]), '暂停商约至第 ' + until + ' 日')
    }
    const council = state().council
    if (Object.keys(council?.ballots || {}).length) {
      html += panelTitle('layers', state().ruleset>=2 ? '银河议会' : '银河议会 · 旧规则', resolveNames(council.law) || '表决中') +
        Object.entries(council.ballots).map(([c, v]) => row(empireName(c), resolveNames(v), c)).join('')
    }
    html +=
      '<label class="row">通信双方<select id="pair"><option value="">所有国家</option>' +
      ids
        .flatMap((a, i) => ids.slice(i + 1).map((b) => a + b))
        .filter(pair => !fog || (pair.includes(fog) && [...pair].every(identified)))
        .map(
          (k) =>
            '<option value="' +
            k +
            '" ' +
            (correspondents === k ? 'selected' : '') +
            '>' +
            esc(
              k
                .split('')
                .map((c) => label(c))
                .join(' / '),
            ) +
            '</option>',
        )
        .join('') +
      '</select></label>'
  }
  if (!threads) html += tabs
  if (!mail && filter === 'story') return html + chronicle()
  if (!mail && filter === 'fronts') {
    const campaigns = [...shot.actions.entries()]
      .sort(([,a],[,b])=> b.dates.at(-1)-a.dates.at(-1) || b.lost-a.lost)
      .map(([i,record])=>{
        const {dates,first,fights,lost,transfers}=record
        const last=dates.at(-1)
        const name=battleSite(frames[last].state, i).name+(i<0?' · 航道遭遇':dates.length>1?'争夺战':fights?'之战':'易主')
        const days=dates.map(day=>{
          const s=frames[day].state
          const fight=s.events.some(e=>e.at===i && e.kind==='battle' && visible(s,e))
          return action('event','第 '+day+' 日'+(fight?' ▶':''),day+':'+i+':'+(fight?'battle':'claim'),'story-link')
        }).join('')
        return `<article style="--side:#f2ca90" ${last===at?'aria-current="step"':''}>
          <div class="story-step"><small>第 ${first}${first===last?'':' – '+last} 日</small>
          <strong>${esc(name)}</strong><span>${fights} 场交火 · ${transfers} 次易主 · 累计损失 ${lost} 艘</span></div>${days}</article>`
      })
    return html+(campaigns.length?'<div class="storyline">'+campaigns.join('')+'</div>':info('尚无可见战役'))
  }
  const highlights = !mail && filter === 'moments'
  const list = (highlights ? frames.slice(0, fog ? at + 1 : frames.length).flatMap((_, day) => turningPoints(day)) : events)
    .filter((e) => highlights || !filter || e.kind === filter || (filter === 'politics' && politicalLabel(e)) || (filter === 'build' && e.kind === 'tech'))
    .filter((e) => {
      if (!mail || filter === 'politics' || !correspondents) return true
      if (e.to) return correspondents.includes(e.c) && e.to.includes(correspondents.replace(e.c, ''))
      return [...correspondents].every((x) => (e.private || e.text).includes(x))
    })
  return (
    html +
    (list
      .map(
        (e) =>
          '<button class="entry" data-act="event" data-key="' +
          e.turn +
          ':' +
          (e.at ?? '') + ':' + e.kind +
          '"><b style="--c:' +
          color(e.c) +
          '">' +
          stardate(e.turn) +
          '　' +
          esc((state().ruleset >= 37 && politicalLabel(e)) || names[e.kind] || e.kind) +
          '　' +
          (e.c ? '<span class="event-source" title="'+esc(identified(e.c) ? seatModelName(e.c) : '')+'">'+crest(e.c)+esc(empireName(e.c, frames[e.turn]?.state.nations))+'</span>' : '') +
          (e.kind === 'trade' ? '　#' + esc(resolveNames(e.offer)) : '') +
          '</b><span>' +
          esc(displayEvent(e)) +
          '</span></button>',
      )
      .join('') || info('当前没有记录'))
  )
}
function reputation(s, c) {
  const value = s.age.reputation?.[c] ?? 0
  return (value > 0 ? '+' : '') + value
}
function reputationBoard(s) {
  const countries = ids.filter(identified).sort((a, b) => (s.age.reputation?.[b] || 0) - (s.age.reputation?.[a] || 0))
  const buttons = countries.map(c => `<button data-act="intel" data-key="${esc(c)}" style="--c:${color(c)}">
    ${crest(c)}<span>${esc(empireName(c))}</span><b>${esc(reputation(s, c))}</b></button>`)
  const commitments = []
  for (const [group, label] of [['assurances', '承诺不攻'], ['demands', '索贡']]) {
    for (const [pair, end] of Object.entries(s.age[group] || {})) {
      if (s.turn >= end || (fog && !pair.includes(fog))) continue
      const [c, d] = pair
      commitments.push(row(empireName(c) + ' → ' + empireName(d), label + ' · 至第 ' + end + ' 天', c))
    }
  }
  for (const [pair, mission] of Object.entries(s.age.offensives || {})) {
    if (s.turn >= mission.until || (fog && !pair.includes(fog))) continue
    commitments.push(row(formatPairs([pair]), '密约进攻 ' + empireName(mission.target)))
  }
  return section('国际声誉') + '<div class="reputation-board">' + buttons.join('') + '</div>' +
    (commitments.length ? section('进行中') + commitments.join('') : '') + section('外交动向')
}
function politicsPanel(s, c) {
  const record = politicalRecord(s, c, fog)
  if (!record) return ''
  const memories = record.memory.map(m => row('第 ' + m.day + ' 天',
    (m.peer ? empireName(m.peer) + ' · ' : '') + resolveNames(m.text), m.peer || c)).join('')
  return '<div class="political-record">' +
    row('政治人格', record.trait, c) + row('国际声誉', reputation(s, c), c) +
    row('秘密目标', resolveNames(record.goal), c) +
    (memories ? '<details><summary>外交记忆 · ' + record.memory.length + '</summary>' + memories + '</details>' : '') +
    '</div>'
}
function civilizationPanel(s, c) {
  const n = s.nations[c], a = n.agent, r = n.research, e = n.economy
  const crisis = s.age.crisis
  const stats = [
    ['粮食', e.food], ['合金', e.alloy], ['稀有元素', e.rare],
    ['人口', e.population ?? 3], ['商路', e.routes || 0], ['繁荣', e.prosperity],
  ]
  const fold = (label, body) => '<details><summary>' + esc(label) + '</summary>' + body + '</details>'
  const relations = Object.entries(a.relations).map(([d, m]) =>
    row(empireName(d), ['信任 ' + m.trust, m.history.at(-1)].filter(Boolean).join(' · '), d)).join('')
  const diary = a.diary.slice().reverse().map(d =>
    row(stardate(d.day), d.reason + ' · ' + d.policy + ' / ' + d.school, c) + info(resolveNames(d.goal)) + (d.outcome ? info(d.outcome) : '')).join('')
  const tech = Object.entries(s.age.tree).map(([path, choices]) => {
    const known = r.tree[path]
    return '<div class="research-path"><b>' + esc(path) + '</b>' +
      choices.map((name, i) => '<span class="' + (known.includes(name) ? 'learned' : i > 4 && known.length === 6 ? 'excluded' : '') + '">' +
        (i > 4 ? (i === 5 ? '甲 ' : '乙 ') : '') + esc(name) + '</span>').join('') + '</div>'
  }).join('')
  return '<div class="civilization" style="--side:' + color(c) + '">' +
    section(n.civil.origin + ' · ' + n.civil.kind + ' / ' + n.civil.ideal) +
    info(n.civil.trait) +
    politicsPanel(s, c) +
    (frame().shipyard ? action('research', '科技树 · ' + r.count + ' / 60　查看舰船', c, 'decision-link') : '') +
    (a.strategy ? row('文明时代', r.era + (r.cycles ? ' · 前沿 '+r.cycles : ''),c)+
      row('军略',a.strategy.doctrine+' · 第 '+a.strategy.since+' 天起',c)+
      (a.strategy.objective ? row('长期目标',resolveNames(a.strategy.objective),c) : '')+
      (a.project ? row('专项研发',a.project,c) : '')+
      (a.commission && a.commission.until>s.turn ? row('备造',a.commission.hull+' · 至第 '+a.commission.until+' 天',c) : '')+
      (a.fleet?section(a.strategy.name)+row('提督',a.strategy.admiral,c)+row(a.fleet.flag+' #'+a.fleet.leader,a.fleet.mission+' · '+a.fleet.ids.length+' 艘',c)+
        action('star',s.stars[a.fleet.at].name+' · 查看编队',a.fleet.at,'decision-link') : '')+
      (r.wonders?.length?row('工程',r.wonders.join('、'),c):'') : '')+
    industryReport(s, c) +
    (a.vision ? row('立国使命', resolveNames(a.vision), c) : '') +
    (s.ruleset >= 24 ? reliefReport(s, c) : crisis ? row(crisis.name, '救援 ' + Object.values(crisis.aid).reduce((x, y) => x + y, 0) + ' / ' + crisis.need + ' · 至第 ' + crisis.end + ' 日', c) : '') +
    '<div class="national-policy"><b>' + esc(a.policy + ' · ' + a.school) + '</b><small>' +
    esc(a.since ? stardate(a.since) + '　' + a.alert : '建国前夕') + '</small><p>' + esc(resolveNames(a.goal)) + '</p></div>' +
    (a.review ? row('任内变化', a.review, c) : '') +
    (a.rally ? row(a.rally.phase+' · '+s.stars[a.rally.at].name, '出发前 '+a.rally.ready+' / '+a.rally.need+' 艘',c) : '') +
    (a.relieve != null ? row('紧急增援',s.stars[a.relieve].name,c) : '') +
    (a.front?.ally ? row('与' + empireName(a.front.ally) + '夹击', s.stars[a.front.star].name, c) : '') +
    (a.operation != null ? row('行动目标', s.stars[a.operation].name, c) : '') +
    row('新舰配装', [a.ship || '自动选型', a.weapon, a.plating].join(' · ')) +
    fold('决策履历 · ' + a.reviews + ' 次', diary + (relations ? section(s.ruleset >= 37 ? '双边信任' : '外交记忆') + relations : '')) +
    '<div class="civil-stats">' + stats.map(([name, value]) => '<span>' + name + '<b>' + esc(value) + '</b></span>').join('') + '</div>' +
    fold('施政支持 · ' + n.legitimacy + '%', Object.entries(n.factions).map(([k, v]) => row(k, v + '%', c)).join('') +
      row('环日天梯', e.project + ' / 20') + row('救灾贡献', e.relief) + row('研究产出', (e.science || 0) + ' / 日')) +
    fold('科技树 · ' + r.count + ' / 60' + (r.last ? '　' + r.last : ''),
      (r.next ? row(r.next, r.points + ' / ' + r.price + ' 研究点') : '') + tech) +
    '</div>'
}

function civilizationRules() {
  const s=state()
  return (s.age.arrayDay===null ? (s.age.mode==='eternal' ? '<p><b>永恒银河</b>　统一记入编年史，文明仍可复兴、独立或分裂。可暂停后手动封存。</p>' : '<p><b>征服模式</b>　仅军事统一获胜，无截止日。</p>') : '<p><b>军事统一</b>　成为唯一幸存国。两国可以组成联邦，分别指挥，共享胜利。</p>' +
    '<p><b>银心阵列</b>　第 '+s.age.arrayDay+' 日起，完成六项基础科技，连续 3 天连通银心和至少两处运转晶脉。联邦可分头控制。</p>' +
    '<p><b>文明胜利</b>　第 '+s.deadline+' 日按连通星系 × 4、科技 × 2、繁荣每三点、天梯进度和救灾贡献计分。联邦取成员均值，同分并列第一则平局。</p>') +
    section('国家决策') +
    (s.ruleset>=30 && (s.age.mode!=='civil'||ids.length>8) ? '<p>各国在和平期每 24 天、战争期每 '+(ids.length>8?'12':'8')+' 天复盘。提案、危机和重创可提前召集内阁。预算不足暂停。</p>' : '<p>各国独立观察和记忆，通常每 8 天复盘。首都迁移、外交提案等会提前召集内阁。每日按国策执行生产、调动和研究，预算不足时继续执行常令。</p>') +
    '<p>十条科技路线各有五级研究和一次二选一。火控、舰工、防护、电子、工业、动力各达到二级可解锁基础科技。光束克装甲，动能克力场，鱼雷克重舰。敌对舰队沿同一航道相向行进时会在途中交火。</p>' +
    '<p>殖民地的粮食、宜居度与民心影响人口和迁徙，动乱可能导致分离。机械文明消耗能源维生。环日天梯建成后每天增产能源与稀有元素。</p>' +
    (state().ruleset >= 27 ?
      (state().ruleset >= 29 ? '<p>无畏舰、天启和焚天神兵需要跨路线专项研究。舰工六级可选泰坦或蜂巢母舰。实验舰与终极兵器每型限役一艘。点击顶部科技树查看前置条件与造价。</p>' : '') +
      section('产业与合作') +
      '<p>特产每天多产 8 矿、8 能或 3 晶。第 7 天起，短缺资源的基础产量降至四分之一。库存低于两批时暂停特产增产，转产保供。</p>' +
      (s.ruleset >= 32 ? '<p>商约交割 3 天，长期商路交割 12 天。长约第 6、9、12 天完成交割，双方各得 6 研究点。战时签长约同步停战 12 天。</p><p>双边战斗每损失一舰增加 1 点厌战，失守星系增加 2 点，战线平静时每天减少 1 点。取最高一条战线，达到 8 / 16 点时矿能减产 10% / 20%。议和清除该战线的厌战。联邦共同对敌时双方每日各得 2 合金。</p>' : '<p>商约连续交割三天。</p>') +
      '<p>进口所缺的对方特产，每天可加工一批，得 3 合金和 3 繁荣。异业联邦每天各得 2 科研，盟友可供应的短缺资源恢复至一半产量。</p>' +
      '<p>救援失败后，受灾行业暂停增产 8 天。至少两国各交满 6 合金且联合救援成功，达标国随后 6 天每天各回收 1 合金。</p>' : '') +
    (state().ruleset >= 24 ?
      '<p>条约提案保留 12 天，双方同意后生效。协商停战维持 8 天。附庸向保护国纳贡，也可争取独立。</p>' +
      '<p>危机期间，各国可单独认缴合金。每次选择救灾国策默认加认 12，库存不足时分批交付。每交 2 合金得 1 分，达到目标即停止。联合救援成功增加繁荣，失败损失晶体和合金。</p>' :
      '<p>条约提案保留 12 天。附庸以矿产换取保护，也可争取独立。银河危机期间，各国可共同投入合金救灾。</p>')
}

function victoryProgress(s, c) {
  if (s.nations[c].dead) return row('已覆灭', '失去全部星系')
  const bloc = countryOf(s, c)
  const others = livingCountries(s).filter(k => k !== bloc)
  const level = key => Math.max(...[...key].map(d => s.nations[d].branches?.length || 0))
  const best = Math.max(0, ...others.map(level))
  const days = s.science?.bloc === bloc ? s.science.days : 0
  if (s.age && s.age.arrayDay===null) return row('战役',campaigns[s.age.mode])+row('在场对手', others.length + ' 国')
  if (s.age && !arrayUnlocked(s)) return row('银心阵列', '第 '+s.age.arrayDay+' 日开放 · 基础科技 ' + level(bloc) + ' / 6', c) + row('在场对手', others.length + ' 国')
  let progress = days ? row('领先至少两项', days + ' / 3 天', c) : ''
  if (arrayUnlocked(s)) {
    const sites = arraySites(s, bloc, fog)
    const partial = fog && bloc.length > 1
    const core = sites.some(x => x.id === 0)
    const mines = sites.filter(x => x.vein).length
    progress = row('银心阵列', days + ' / 3 天', c) +
      row(partial ? '本国补给' : '阵列补给', (core ? '银心连通' : '未连通银心') + ' · 运转晶脉 ' + mines + ' 处', c)
  }
  return row('军事统一', others.length ? '剩余 ' + others.length + ' 个对手' : '已统一', c) +
    row('科技胜利', level(bloc) + ' / 6 项' + (others.length ? ' · 最强对手 ' + best + ' 项' : ''), c) +
    progress
}

function empirePaths(s, c) {
  if (!s.council) return ''
  const n = s.nations[c],
    paths = n.branches || []
  if (n.research) return section('文明竞赛') + row('文明分', s.influence?.[c] ?? 0, c) +
    row('基础科技', paths.join(' · ') || '尚未解锁') + victoryProgress(s, c)
  const tree = [
    ['激光', '隐身'],
    ['导弹', '航母'],
    ['护盾', '跃迁'],
  ]
  const linked = s.stars.filter((x) => x.owner === c && x.linked).length
  const days = n.progress || {}
  const majority = ids.filter((d) => !s.nations[d].dead).length
  const votes = Object.values(s.council.ballots || {}).filter((m) => m === '推举 ' + c).length
  const modern = s.ruleset >= 2
  const goal = s.diplomacy?.required ?? Math.ceil((2 * (ids.length - 1)) / 3)
  const partners = (n.partners || []).map((k) => empireName(k)).join('、')
  const race = s.wars.some((pair) => pair.includes(c))
    ? '交战中'
    : s.diplomacy?.leader === c
      ? '领先'
      : '需独占第一'
  const stock = n.bank.reduce((a, b) => a + b, 0),
    income = n.income.reduce((a, b) => a + b, 0)
  const line = (name, details) => row(name, days[name] ? days[name] + ' / 3 天' : details, c)
  return (
    panelTitle('layers', '科技分支', paths.length + ' / 6') +
    '<div class="research-tree" style="--c:' +
    color(c) +
    '">' +
    tree
      .map(
        (branch) =>
          '<div>' +
          branch
            .map((k) => '<span class="' + (paths.includes(k) ? 'unlocked' : '') + '">' + k + '</span>')
            .join(icon('chevron')) +
          '</div>',
      )
      .join('') +
    '</div>' +
    panelTitle('atlas', '胜利进度', linked + ' 星连通') +
    (s.ruleset >= 17 ? victoryProgress(s, c) : (
    line('科技胜利', paths.length + ' / 6 项 · ' + linked + ' / 3 星') +
    (s.deadline
      ? row('运转晶脉', s.stars.filter(x => x.owner === c && x.vein && x.linked && !(x.offline >= s.turn)).length + ' / 2 处', c) +
        row('影响力', (s.influence[c] ?? (n.dead ? 0 : 4)) + ' 分 · 第 ' + s.deadline + ' 日结算', c)
      : '') +
    line(
      '经济胜利',
      linked + ' / ' + Math.ceil(s.stars.length / 3) + ' 星 · ' + income + '/100 · ' + stock + '/500',
    ) +
    (s.ruleset>=6 ? row('连通商港', s.stars.filter(x=>x.owner===c && x.linked && x.focus==='贸易' && x.population>=3).length+' / 3 座',c):'') +
    (majority >= 3
      ? modern
        ? line('外交胜利', (n.partners?.length || 0) + ' / ' + goal + ' 伙伴 · ' + race)
        : line('外交胜利 · 旧规则', votes + ' / ' + (Math.floor(majority / 2) + 1) + ' 票')
      : '')
    )) +
    (modern && partners ? row('有效伙伴', partners, c) : '') +
    (n.navy
      ? row('舰队保障', n.navy.ships + ' / ' + n.navy.supported + ' 艘 · 上限 ' + n.navy.limit) +
        row(
          '舰队维护',
          n.navy.energy_per_day + ' 能 / 日' + (n.navy.excess ? ' · 超编 ' + n.navy.excess + ' 艘' : ''),
        )
      : '') +
    (Object.keys(n.agents || {}).length
      ? row(
          '渗透目标',
          Object.keys(n.agents)
            .map((i) => s.stars[i].name)
            .join('、'),
        )
      : '')
  )
}
function empire(c) {
  const s = state(),
    n = nations()[c],
    t = frame().trace[c]
  if (fog && c !== fog) {
    if (!identified(c)) return info('尚未接触该文明')
    const list = Object.entries(nations()[fog].known).filter(([i, x]) => x.owner === c)
    return (
      ruler(c) +
      row('首次接触', stardate(encounters.get(c).turn) + ' · ' + encounters.get(c).via, c) +
      (s.ruleset >= 37 ? row('国际声誉', reputation(s, c), c) : '') +
      section('本国侦察记录') +
      list
        .map(([i, x]) => row(s.stars[i].name, stardate(x.turn) + ' · ' + (x.ships[c] || 0) + ' 艘', c))
        .join('') +
      info('当前视角无法读取对方的内部档案。')
    )
  }
  const tech = Object.entries(n.tech)
  const usage = match().seats?.[c] || {}
  const failure = live() && at === latest() && status.error
  const seatKey = match().config.models[c]
  const seatModel = parseModelKey(seatKey)
  const canSwitch = live() && !match().result && !status.spectator
  const home = s.stars[n.home]
  const fleetCount = s.ships.filter((f) => f.of === c).length
  const metrics = `<div class="empire-sum"><div><small>星系</small><b>${stats(s, c)}</b></div><div><small>舰艇</small><b>${fleetCount}</b></div></div>`
  let html =
    banner(
      c,
      n.paint || '帝国',
      empireName(c),
      metrics,
      home ? modelPlanets(home)[1]?.[3] : null,
    ) +
    ruler(c) +
    (n.agent ? civilizationPanel(s, c) : '') +
    (n.motto ? '<blockquote class="oath" style="--side:'+color(c)+'">「'+esc(resolveNames(n.motto))+'」</blockquote>' : '') +
    (n.defaults?.length ? info('系统补选 ' + n.defaults.join('、')) : '') +
    '<div class="seat-model-row"><div class="seat-model-info" title="' +
    esc(match().config.versions?.[c] || status.models[seatKey] || seatKey) +
    '">' +
    modelLogo(seatKey, seatModel.provider) +
    '<span class="seat-model-name">' +
    esc(seatModelName(c)) +
    '</span>' +
    sourceTagHTML(seatKey, 'seat-src') +
    '</div>' +
    (canSwitch
      ? '<button type="button" class="seat-switch-btn" data-act="switchSeatModel" data-key="' +
        c +
        '">切换模型</button>'
      : '') +
    '</div>' +
    (n.doctrine ? row('战略偏好', n.doctrine.split('，')[0], c) : '') +
    contactList(c) +
    panelTitle('layers', '资源储备') +
    stores(n.bank, n.income) +
    row(
      s.ruleset >= 17 ? '联邦成员' : '联盟',
      s.allies
        .filter((k) => k.includes(c))
        .map((k) => formatPairs([k.replace(c, '')], s.nations))
        .join(' · ') || '无',
    ) +
    accords(s, c) +
    (failure
      ? info(resolveNames(status.error)) +
        (canSwitch
          ? '<button type="button" class="primary" data-act="switchSeatModel" data-key="' +
            c +
            '">切换此帝国模型</button>'
          : '') +
        action('providers', '模型总设置', '', 'row')
      : '') +
    (live() && status.opening ? info('外交已保存，尚未完成军令结算。') : '') +
    '<h3>战略目标' + action('thought', '决策记录 ›', c) + '</h3>' +
    '<p>' +
    esc(resolveNames(n.plan) || '等待首次决策') +
    '</p>'
  if (t) {
    if (t.preflight)
      html += row('军令预检', t.repaired ? '修订通过' : t.kept_valid ? '修订未通过，仅保留有效军令' : '修订未通过，保留原令') + info(resolveNames(t.preflight))
    if (t.action?.quick) html += row('推理方式', 'AI 自选快决')
    if (t.scheduled) html += row(n.agent ? '内阁执行' : '执行预令', stardate(t.scheduled) + ' · 另确认报价')
    if (t.executed) html += row(n.agent ? '内阁执行' : '执行预令', stardate(t.executed) + ' · 无调用')
    if (t.wake) html += row('重新决策', resolveNames(t.wake))
    if (n.standing) {
      html += section('后续计划')
      if (t.alert) html += row('次日重议', resolveNames(t.alert))
      else {
        n.standing.days.forEach((orders, i) => {
          html += row(stardate(s.turn + i + 1), resolveNames(orders.join(' · ')))
        })
        if (n.standing.conditions.length) html += row('重议条件', n.standing.conditions.join(' / '))
      }
    }
    html +=
      panelTitle('fleet', '当日军令', t.orders.length) +
      (renderCommandCards(t.orders.join('\n'), t.orders.length) || info('无'))
    if (t.orders.length)
      html +=
        '<details data-seq="orders-' +
        c +
        '"><summary>军令详情</summary><pre>' +
        esc(resolveNames(t.orders.join('\n'))) +
        '</pre></details>'
    if (!t.executed)
      html +=
        '<details><summary>查看模型指令</summary>' +
        ['command', 'replan', 'joint', 'confirm', 'talk', 'action', 'retry']
          .filter((k) => t[k])
          .map((k) => section(phases[k]) + '<pre>' + esc(resolveNames(t[k].text)) + '</pre>')
          .join('') +
        '</details>'
  }
  return (
    html +
    empirePaths(s, c) +
    section('蓝图 · 攻 / 防 / 速 / 射程 / 侦测') +
    tech.map(([k, v]) => row(k === n.prototype ? k + ' · 首次研究' : k, v.join(' / '), c)).join('') +
    (n.history
      ? section('帝国纪事') +
        row('交战 / 损舰', n.history.battles + ' / ' + n.history.lost) +
        Object.entries(n.history.contacts)
          .map(([peer, counts]) =>
            row(
              empireName(peer, s.nations) + (n.trust?.[peer] ? ' · 信任 ' + (n.trust[peer]>0?'+':'') + n.trust[peer] : ''),
              Object.entries(counts)
                .map(([k, v]) => k + ' ' + v)
                .join(' · '),
              peer,
            ),
          )
          .join('') +
        n.history.goals.map(([day, goal]) => row(stardate(day), resolveNames(goal))).join('')
      : '') +
    section('领地') +
    '<div class="tabs">' +
    s.stars
      .filter((x) => x.owner === c)
      .map((x) => action('star', x.name, x.id))
      .join('') +
    '</div>' +
    section('模型消耗 · 整局') +
    tokenRow('输入 / 输出 Token', usage.input, usage.output) +
    row('累计请求 / 失败', (usage.count || 0) + ' / ' + (usage.failed || 0)) +
    (usage.missing ? info(usage.missing + ' 次调用未返回完整用量，合计仅含已知值。') : '') +
    action('seatCalls', '查看调用记录', c, 'row') +
    section('近期记忆') +
    n.report
      .slice()
      .reverse()
      .map((t) => info(resolveNames(t.replace(/^(\d+) /, (_, d) => stardate(+d) + ' '))))
      .join('')
  )
}
function atlas() {
  const stars = state().stars
  const types = [...new Set(stars.map((x) => x.kind).filter(Boolean))]
  const landmarks = ['太阳系', '天津四', '人马座中心黑洞']
  const priority = (x) =>
    landmarks.includes(x.name) ? landmarks.indexOf(x.name) : landmarks.length + x.id
  return (
    '<div class="tabs">' +
    ['', ...types].map((k) => action('filter', k || '全部', k, k === filter ? 'active' : '')).join('') +
    '</div>' +
    stars
      .filter((x) => !filter || x.kind === filter)
      .sort((a, b) => priority(a) - priority(b))
      .map(
        (x) =>
          '<button class="row atlas" data-act="star" data-key="' +
          x.id +
          '"><i>S-' +
          String(x.id).padStart(2, '0') +
          '</i><span>' +
          esc(x.name) +
          '</span><strong style="--c:' +
          (spectra[x.kind]?.[0] || '#cbe0ff') +
          '">' +
          esc(x.kind || '恒星') +
          '</strong> ›</button>',
      )
      .join('')
  )
}
function panelTitle(glyph, name, count = '') {
  return `<h3 class="instrument-title">${icon(glyph)}${name}${count !== '' ? `<small>${count}</small>` : ''}</h3>`
}

const signed = (value) => (value > 0 ? '+' + value : String(value))
function stores(values, daily) {
  return (
    '<div class="resources">' +
    ['矿产', '能源', '晶体']
      .map(
        (name, i) =>
          `<div class="stock">${icon(['minerals', 'energy', 'crystal'][i])}
      <span>${name}</span>
      <b>${daily ? values[i] : signed(values[i])}</b>
      ${daily ? `<small title="当日净产出">${signed(daily[i])} / 日</small>` : ''}
    </div>`,
      )
      .join('') +
    '</div>'
  )
}
function banner(c, label, title, end, surface, tint) {
  return `<div class="jurisdiction${surface ? '' : ' void'}" style="--c:${c ? color(c) : tint}">
    ${surface ? `<i class="horizon" style="--map:url(/games/starorbit/planets/${surface}.webp)"></i>` : ''}
    ${c ? standard(c) : `<span class="unowned">${icon('atlas')}</span>`}
    <div class="authority"><small>${esc(label)}</small><b title="${esc(title)}">${esc(title)}</b></div>
    ${end}
  </div>`
}
function firingLine(battle) {
  const field = battle.action.field
  const tracks = battle.action.tracks
  const teams = [...new Set(tracks.map(a=>a.of))]
  const columns = teams.map(c=>{
    const list = tracks.filter(a=>a.of===c)
    const rows = list.map(a=>{
      const label = a.id ? (a.ship || '舰艇') + ' ' + String(a.id).padStart(2,'0') : '轨道星防'
      return `<button class="target-row" data-track="${a.id}" title="跟随${esc(label)}" aria-pressed="false">
        <span>${esc(label)}</span><i></i><b></b>
      </button>`
    })
    const from=[...new Set(list.map(a=>a.src).filter(i=>i!=null))]
    const source=from.length ? from.map(i=>state().stars[i].name).join('、')+' 来袭':'驻留'
    return `<section class="squad" style="--c:${color(c)}">
      <div>${crest(c)}<strong>${esc(empireName(c))}</strong><small>${esc(source)}</small></div>
      ${rows.join('')}
    </section>`
  })
  return `<div id="fire-control">
      ${field ? `<div class="field-effect"><strong>${esc([field.source, field.title].filter(Boolean).join(' · '))}</strong><span>${esc(field.rule)}</span></div>` : ''}
      ${panelTitle('clash','交战记录','')}
      <div class="hit-feed"></div>
      ${panelTitle('fleet','参战编队',totalForce(battle)+' 艘')}
      ${columns.join('')}
    </div>`
}

function battleReport(battle) {
  const field = battle.action?.field
  const hits = field?.hits.map(({src, dst, delta}) => {
    const ship = battle.action.tracks.find(a => a.id === (delta > 0 ? src : dst))
    const effect = field.key === 'rescue' ? '剩 1 点舰体' : (delta > 0 ? '增伤 ' : '减伤 ') + Math.abs(delta)
    return row(empireName(ship.of) + ' · ' + ship.id + ' 号舰', effect, ship.of)
  }).join('')
  const lost = Object.values(battle.lost).reduce((a, b) => a + b, 0)
  const count = totalForce(battle)
  const losses = Object.entries(battle.forces)
    .map(([c, before]) => {
      const after = before - (battle.lost[c] || 0)
      const name = esc(empireName(c))
      return `<div class="casualties" style="--c:${color(c)}">
      ${crest(c)}<span>${name}</span>
      <div class="segments" role="meter" aria-label="${name} 幸存舰艇" aria-valuemin="0" aria-valuemax="${before}" aria-valuenow="${after}"
        style="--units:${before > 20 ? 1 : before}"><i style="width:${(100 * after) / before}%"></i></div>
      <b>${after} <small>/ ${before}</small></b>
    </div>`
    })
    .join('')
  return `<section class="encounter">
    ${panelTitle('clash', '当日交火')}
    <div class="survivors">
      <strong>${count} <small>参战</small></strong>
      <strong>${count - lost} <small>幸存</small></strong>
      <strong>${lost} <small>损失</small></strong>
    </div>
    ${losses}
    ${field ? panelTitle('target', esc(field.title)) + (hits || info('本次交火未触发')) : ''}
  </section>`
}
function fleetList(i, s, k, battle) {
  if (!k) return ''
  if (fog && k.turn !== s.turn) {
    return (
      panelTitle('fleet', '上次侦察') +
      (Object.entries(k.ships)
        .map(([c, count]) => row(empireName(c), count + ' 艘', c))
        .join('') || info('上次侦察时无驻军'))
    )
  }
  const local = s.ships.filter((f) => f.at === i)
  const fleets = ids
    .map((c) => {
      const group = local.filter((f) => f.of === c)
      if (!group.length) return ''
      const hp = group.reduce((sum, f) => sum + f.hp, 0)
      const max = group.reduce((sum, f) => sum + 6 + 3 * f.stats[1], 0)
      const units = group
        .map((f) => {
          const health = 6 + 3 * f.stats[1]
          const start = battle ? '<div class="vessel">' :
            `<button class="vessel" data-vessel="${f.id}" title="跟随${esc(f.name)} #${f.id}" aria-pressed="false">`
          return `${start}<span>${esc(f.name)} <small>#${f.id}</small>${f.tactic && (!fog || c===fog) ? `<small> ${f.wing ? esc(resolveNames(f.wing)) + " · " : ""}${esc(f.tactic)}</small>` : ''}</span>
        <i class="hull" style="--hp:${(100 * f.hp) / health}%"></i>
        <b>耐久 ${f.hp}/${health}</b>${battle ? '</div>' : '</button>'}`
        })
        .join('')
      return `<details class="garrison" data-seq="fleet-${i}-${c}" style="--c:${color(c)}">
      <summary>${crest(c)}<span>${esc(empireName(c))}<small>耐久 ${hp} / ${max}</small></span>
      <b>${group.length} <small>艘</small></b>${icon('chevron')}</summary>${units}
    </details>`
    })
    .join('')
  return panelTitle('fleet', '驻留舰队', local.length ? local.length + ' 艘' : '暂无驻军') + fleets
}

function incidentPanel(s, i) {
  const e = shot.incidents.find(e => e.at === i)
  if (!e) return ''
  const prior = s.events.find(v => v.at === i && ['next', 'transfer'].includes(v.phase) && visible(s, v))
  const options = (e.options || []).map(([condition, result]) => {
    const scanned = condition === '侦察本星' && e.scanned && (!fog || fog === e.c)
    return `<li><b>${scanned ? '已侦察' : esc(condition)}</b><span>${esc(result)}</span></li>`
  }).join('')
  return `<article class="incident-card ${storyIcon(e)}">
    <div>${icon(storyIcon(e))}<strong>${esc(e.title)}</strong><time>${storyTime(e, s.turn)}</time></div>
    ${prior ? '<small>' + esc((prior.phase === 'transfer' ? empireName(prior.c) : prior.title) + ' · ' + prior.detail) + '</small>' : ''}
    <p>${esc(e.story)}</p>
    ${e.topic === 'front' ? '<small>仅下次行动日 · 各国限一次</small>' : options ? '<ol>' + options + '</ol>' : '<b>' + esc(e.detail) + '</b>'}
    ${e.field && e.topic !== 'front' ? '<small>交战 · ' + esc(e.field.title + '　' + e.field.rule) + '</small>' : ''}
  </article>`
}
function system(i) {
  const s = state()
  const x = s.stars[i]
  const k = fog ? nations()[fog].known[i] : x
  const battle = s.events.find((e) => e.kind === 'battle' && e.at === i && visible(s, e))
  if (battle?.lane) {
    const routes = battle.participants.map(c => {
      const alive = battle.action.tracks.filter(t => t.of === c && !t.death)
      const back = alive.filter(t => t.returned).length
      return row(empireName(c), '通过 ' + (alive.length - back) + ' 艘　返航 ' + back + ' 艘', c)
    }).join('')
    return firingLine(battle) + '<div id="after-action" hidden>' + battleReport(battle) + routes + '</div>'
  }
  const tint = spectra[x.kind]?.[0] || '#bbcdec'
  const seat = k?.owner
  const bodies = modelPlanets(x)
  const name = !k ? '尚未侦察' : seat ? empireName(seat) : '中立星系'
  const capital = seat && (!fog || seat === fog) && s.nations[seat].home === i
  const status = !k
    ? '侦察状态'
    : fog && k.turn !== s.turn
      ? '上次情报'
      : capital
        ? '首都星系'
        : '当前归属'
  const guard = k
    ? `<div class="defence"><small>星系防御</small><b>${icon('shield')}${k.guard}</b></div>`
    : ''
  let html = banner(
    seat,
    status,
    name,
    guard,
    bodies.find(([, , , t]) => t === 'earth_daymap')?.[3] || bodies[1]?.[3],
    tint,
  )
  if (fog && k) html += row('上次确认', stardate(k.turn) + (k.source ? ' · 来自 ' + empireName(k.source) : ''))
  html += incidentPanel(s, i)
  if (s.age && (!fog || k)) {
    html += row('宜居度', x.habitat + '%')
    if (x.enclave && (!fog || k.turn === s.turn)) html += row('当地势力', x.enclave)
    if (x.owner && (!fog || x.owner === fog)) html += row('岗位', x.jobs + ' · 动乱 ' + x.unrest + ' 日') +
      (x.culture ? row('文化归属', empireName(x.culture), x.culture) : '')
  }
  if (battle) html += battleReport(battle)
  const suspended = (!fog || k?.turn === s.turn) && x.shutdown >= s.turn
  html += panelTitle('layers', '星系资源') + stores(suspended ? [0, 0, 0] : x.prod)
  if (!fog || k?.turn === s.turn) {
    if (x.shutdown >= s.turn) html += row('基础产出暂停', stardate(x.shutdown + 1) + ' 恢复')
    if (x.landmark) html += row(x.landmark.name, '连通时每日 ' + x.landmark.bonus.map((v, i) => v ? '+' + v + ' ' + '矿能晶'[i] : '').filter(Boolean).join(' '))
  }
  if(x.zone && (!fog || k?.turn===s.turn)) html+=row('星区', x.zone + (x.portals?' · 通往 '+x.portals.map(i=>s.stars[i].name).join('、'):''))
  if (x.vein && (s.deadline || s.age)) {
    const known = k && (!fog || k.turn === s.turn)
    const status = !known ? '连通后每日 +3 晶' : k.offline >= s.turn ? '停产至 ' + stardate(k.offline)
      : !seat ? '尚未开采' : fog && seat !== fog ? '已占领' : x.linked ? '运转中 · 每日 +3 晶' : '补给中断'
    html += row('◆ 稀有晶脉', status, seat)
  }
  if (k) {
    const internal = !fog || seat === fog
    const works = internal ? x.works.length : k.works
    const supply =
      internal && seat
        ? `<span>${icon('supply')}补给<b class="${x.linked ? 'linked' : 'cut'}">${x.linked ? '畅通' : '中断'}</b></span>`
        : ''
    html += `<div class="capacity">${supply}<span>${icon('buildings')}设施<b>${works}</b></span></div>`
    if (s.ruleset>=6 && (internal ? x.focus==='贸易' : k.port)) {
      const pop=internal?x.population:k.port
      html += row('商港',pop<3?'发展中 · 人口 '+pop+'/3':internal?(x.linked?'运转中':'补给中断'):'人口 '+pop,seat)
    }
    if (internal && x.focus) html += row(x.focus+'殖民地', '人口 '+x.population+' · 民心 '+x.morale+'%', seat)
    if (internal) html += x.works.map((v) => row(v.name, v.stats.join(' / '), seat)).join('')
  }
  const links = [...new Set(x.links)]
  html +=
    panelTitle('relay', '相邻航道', links.length) +
    '<div class="tabs lanes">' +
    links
      .map((j) => {
        const dest = s.stars[j],
          hue = spectra[dest.kind]?.[0] || '#bbcdec'
        return `<button data-act="star" data-key="${j}" style="--hue:${hue}" title="前往${esc(dest.name)}"><i></i>
      <span>${esc(dest.name)}</span>${icon('jump')}</button>`
      })
      .join('') +
    '</div>'
  if (bodies.length && !battle) {
    html +=
      panelTitle('atlas', '行星', bodies.length) +
      '<div class="body-grid">' +
      bodies
        .map(
          ([, , , texture, label], j) =>
            `<button data-act="bodyFocus" data-key="${j}" title="定位${esc(label)}">
        <i class="${texture}" style="background-image:url(/games/starorbit/planets/${texture}.webp)"></i>
        <span>${esc(label)}</span>${icon('focus')}
      </button>`,
        )
        .join('') +
      '</div>'
  }
  html += fleetList(i, s, k, battle)
  if(battle?.action) return firingLine(battle)+'<div id="after-action" hidden>'+html+'</div>'
  return html
}
const usageFilters = createUsageFilters()
let usageHistory = null, usageBar
let callRows = [],
  callCount = -1,
  scope = '',
  phase = '',
  chosenTurn = 0
const fmt = (v) => Number(v || 0).toLocaleString('en-US')
const phases = { command: '战役决策', replan: '自主重议', joint: '联合决策', confirm: '确认报价', talk: '外交', action: '军令', retry: '纠错' }
let fetchingCalls
async function fetchCalls() {
  if (fetchingCalls === mid) return
  const id = fetchingCalls = mid
  try {
    const data = await request('calls?id=' + id + '&after=' + (callRows[0]?.seq || 0))
    if (mid !== id) return
    callRows = data.rows.concat(callRows)
    callCount = callRows.length
    if (frame()) {
      showThoughts()
      if (panel === 'usage' || panel === 'thought') drawPanel()
    }
  } catch (e) {
    if (mid === id) error(e.message)
  } finally {
    if (fetchingCalls === id) fetchingCalls = null
  }
}
function seatThoughts(c) {
  if (fog && fog !== c) return []
  const pending = live() && stream && !replay && at === latest()
  const current = pending && status.streams?.[c]
  const rows = callRows.filter(
    (r) => r.seat === c && (r.thought || r.response || r.failed) && (r.turn === at || (pending && r.turn === at + 1)),
  )
  if (current) rows.unshift({ ...current, active: true })
  if (replay && at < latest()) {
    const ticks = callRows.filter(
      (r) => r.turn === at + 1 && r.timing?.length && (!fog || fog === r.seat),
    )
    if (ticks.length) {
      const start = Math.min(...ticks.map((r) => r.timing[0][0]))
      const end = Math.max(...ticks.map((r) => r.timing.at(-1)[0]))
      const now = start + (end - start) * Math.min(1, galaxy.elapsed / 5)
      const visible = ticks
        .filter((r) => r.seat === c && r.timing[0][0] <= now)
        .map((r) => {
          const active = now < r.timing.at(-1)[0]
          const count = r.timing.findLast((t) => t[0] <= now)[1]
          return active
            ? {
                ...r,
                active,
                failed: '',
                response: '',
                thought: Array.from(r.thought).slice(0, count).join(''),
              }
            : r
        })
      return visible
    }
  }
  return rows
}
function refreshThoughts() {
  showThoughts()
  if (panel === 'thought') {
    const el = $('body')
    const follow = el.scrollTop < 12
    drawPanel()
    const block = el.querySelector('.thoughtText.streaming')
    if (block && follow) block.scrollTop = block.scrollHeight
  }
}
const rtIcons = {
  spin: '<svg class="rt-ico spin" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-opacity=".25"/><path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  done: '<svg class="rt-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 8.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  err: '<svg class="rt-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.8v3.8M8 11.1v.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
}
function parseCommands(response, s = state()) {
  if (!response) return []
  const starName = (id) => {
    const idx = Number(id)
    return Number.isInteger(idx) && s?.stars?.[idx]?.name ? s.stars[idx].name : '#' + id
  }
  return String(response)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      let m
      if ((m = line.match(/^船\s+(\d+)\s+(\S+)$/))) return {tag:'造舰', text:starName(m[1])+' · '+m[2], cls:'cmd-build'}
      if ((m = line.match(/^国策\s+(.+)$/))) return {tag:'国策', text:m[1], cls:'cmd-gold'}
      if ((m = line.match(/^([互通密联])\s+([A-ZΓΔΘΛΣΩ]+)$/)))
        return {
          tag: pactLabel[m[1]] || '多国联盟',
          text: formatPairs([m[2]], s.nations),
          cls: 'cmd-diplo',
        }
      if ((m = line.match(/^商\s+([A-ZΓΔΘΛΣΩ])\s+(\S+)\s+(\S+)$/)))
        return {tag:'三日商约', text:empireName(m[1])+' · '+m[2]+' ⇄ '+m[3], cls:'cmd-diplo'}
      if ((m = line.match(/^誓言\s+(.+)$/))) return {tag:'开国誓言',text:resolveNames(m[1]),cls:'cmd-gold'}
      if ((m = line.match(/^守\s+(\d+)\s+(\S+)$/)))
        return { tag:'驻舰战术', text:starName(m[1])+' · '+m[2], cls:'cmd-move' }
      if ((m = line.match(/^调\s+(\S+)\s+(\d+)$/)))
        return { tag: '派遣', text: m[1] + ' → ' + starName(m[2]), cls: 'cmd-move' }
      if ((m = line.match(/^([治谍])\s+(\d+)\s+(\S+)$/)))
        return {
          tag: m[1] === '治' ? '殖民' : '情报',
          text: starName(m[2]) + ' · ' + m[3],
          cls: 'cmd-scan',
        }
      if ((m = line.match(/^([编科议])\s+(.+)$/)))
        return { tag: { 编: '编队', 科: '科技', 议: '议会' }[m[1]], text: m[2], cls: 'cmd-tech' }
      if ((m = line.match(/^进\s+(\d+)\s+(\d+)\s+(\d+)(?:\s+[\d,]+)?(?:\s+(\S+))?$/)))
        return {
          tag: '调动',
          text: `${starName(m[1])} → ${starName(m[2])} ×${m[3]}${m[4] ? ' · ' + m[4] : ''}`,
          cls: 'cmd-move',
        }
      if ((m = line.match(/^造\s+(\d+)\s+(\d+)(?:\s+(\S+))?$/)))
        return { tag: '建造', text: `${starName(m[1])} +${m[2]}艘${m[3] || '标准'}`, cls: 'cmd-build' }
      if ((m = line.match(/^探\s+(\d+)$/))) return { tag: '侦察', text: starName(m[1]), cls: 'cmd-scan' }
      if ((m = line.match(/^建\s+(\d+)\s+(.+)$/)))
        return { tag: '设施', text: `${starName(m[1])} ${m[2]}`, cls: 'cmd-build' }
      if ((m = line.match(/^研\s+(.+)$/))) return { tag: '研发', text: m[1], cls: 'cmd-tech' }
      if ((m = line.match(/^信\s+全\s+(.+)$/))) return { tag: '公告', text: resolveNames(m[1]), cls: 'cmd-comm' }
      if ((m = line.match(/^信\s+([A-ZΓΔΘΛΣΩ]+)\s+(.+)$/)))
        return { tag: '密信', text: `→ ${resolveNames(m[1])}　${resolveNames(m[2])}`, cls: 'cmd-comm' }
      if ((m = line.match(/^(?:报|换)\s+(.+)$/)))
        return { tag: '提案', text: resolveNames(m[1]), cls: 'cmd-diplo' }
      if ((m = line.match(/^收\s+(.+)$/))) return { tag: '接受', text: '#' + m[1], cls: 'cmd-ok' }
      if ((m = line.match(/^拒\s+(.+)$/))) return { tag: '拒绝', text: '#' + m[1], cls: 'cmd-war' }
      if ((m = line.match(/^盟\s+([A-ZΓΔΘΛΣΩ])$/)))
        return { tag: '结盟', text: empireName(m[1]), cls: 'cmd-ok' }
      if ((m = line.match(/^解\s+([A-ZΓΔΘΛΣΩ])$/)))
        return { tag: '解约', text: empireName(m[1]), cls: 'cmd-war' }
      if ((m = line.match(/^战\s+([A-ZΓΔΘΛΣΩ])\s+(\d+)$/)))
        return { tag: '有限战争', text: empireName(m[1]) + ' · 夺取' + starName(m[2]), cls: 'cmd-war' }
      if ((m = line.match(/^战\s+([A-ZΓΔΘΛΣΩ])$/)))
        return { tag: '宣战', text: empireName(m[1]), cls: 'cmd-war' }
      if ((m = line.match(/^国名\s+(\S+)/))) return { tag: '建国', text: m[1], cls: 'cmd-gold' }
      if ((m = line.match(/^计划\s+(.+)$/))) return { tag: '战略', text: m[1], cls: 'cmd-plan' }
      if (line === '快决') return { tag: '快决', text: '跳过细算直接决策', cls: 'cmd-plan' }
      if (line === '待') return { tag: '待命', text: '本回合待命', cls: 'cmd-idle' }
      if (line.startsWith('说明 ')) return { tag: '依据', text: line.slice(3), cls: 'cmd-plan' }
      return { tag: '指令', text: resolveNames(line), cls: 'cmd-idle' }
    })
    .map((cmd) => ({ ...cmd, text: resolveNames(cmd.text) }))
}
function renderCommandCards(response, limit = 4) {
  const cmds = parseCommands(response)
  if (!cmds.length) return ''
  const shown = cmds.slice(0, limit)
  const rest = cmds.length - shown.length
  return (
    '<div class="rt-cmds">' +
    shown
      .map(
        (x) =>
          `<span class="rt-cmd ${x.cls}" title="${esc(x.tag + ' · ' + x.text)}"><em>${esc(x.tag)}</em><span>${esc(x.text)}</span></span>`,
      )
      .join('') +
    (rest > 0 ? `<span class="rt-cmd-more">+${rest} 条指令</span>` : '') +
    '</div>'
  )
}
function showThoughts() {
  const rows = []
  for (const card of $('nations').querySelectorAll('.empire-card')) {
    const c = card.dataset.seat
    const n = nations()[c]
    const r = seatThoughts(c)[0]
    const t = frame().trace?.[c]
    if ((fog && fog !== c) || (!t && !r && !n.plan)) {
      delete card.dataset.decision
      continue
    }
    const cls = r?.active ? 'live' : r?.failed ? 'err' : 'done'
    card.dataset.decision = cls
    const phase = r?.active ? '决策中' : r?.failed ? '中断' : t?.executed || t?.scheduled ? n.agent ? '常令' : '预令' : t?.replan ? '重议' : t?.command?.diagnostics?.dispatch ? '军令' : '决策'
    const summary =
      (n.rationale?.day === at && n.rationale.text) ||
      (t?.command?.diagnostics?.dispatch && t.orders?.length ? parseCommands(t.orders.join('\n')).map(({tag,text}) => tag === '待命' ? text : tag+' '+text).join(' · ') : '') ||
      n.plan ||
      (t?.orders?.length ? t.orders.length + ' 条军令' : '等待决策')
    const text = esc(resolveNames(summary))
    rows.push(
      `<button type="button" class="rt-btn ${cls}" style="--c:${color(c)}" data-act="thought" data-key="${c}" title="${text}">
        <strong>${crest(c)}${esc(empireName(c))}</strong>
        <span class="rt-phase">${r?.active ? rtIcons.spin : ''}${phase}</span>
        ${icon('more')}<span class="rt-text">${text}</span></button>`
    )
  }
  $('decisions').innerHTML = rows.join('') || '<p class="quiet">暂无可见决策</p>'
  if (activeUpdates === $('decisions')) fitUpdates()
}
// Counterfactuals never replace the recorded frames, even while a request is pending.
function branchControls(c, failed) {
  if (fog || !match().result || !at || state().ruleset < 3) return ''
  if (!Object.values(frame().trace).every(t => t.command || t.executed || t.scheduled)) return ''
  const choices = frame().trace[c]?.orders.flatMap((line, index) => {
    const m = /^进 (\d+) (\d+) (\d+)(?: (突击|集火|防御|侦察|撤退))?$/.exec(line)
    if (!m || failed.some(e => e.text.startsWith(line + ' · '))) return []
    const label = state().stars[m[1]].name + ' → ' + state().stars[m[2]].name + ' · ' + m[3] + ' 艘'
    return ['<option value="'+index+'" data-src="'+m[1]+'" data-old="'+m[2]+'" data-stance="'+(m[4]||'')+'">'+esc(label)+'</option>']
  })
  if (!choices?.length) return ''
  return `<details id="counterplay" data-seq="branch-${at}-${c}">
    <summary>${icon('again')}如果当时<small>单回合推演</small>${icon('chevron')}</summary>
    <div class="fork-inputs">
      <label>原调令<select name="command">${choices.join('')}</select></label>
      <label>改派至<select name="target"></select></label>
      ${state().ruleset >= 9 ? '<label>战术<select name="tactic"></select></label>' : ''}
      <label class="fleet-size">出兵<input type="range" min="1" value="1" step="1" disabled><b></b></label>
      <div class="fork-result" role="status"></div>
    </div>
  </details>`
}

function bindCounterplay(box, seat) {
  const stars = state().stars, day = at, game = mid
  const select = box.querySelector('[name=command]'), dest = box.querySelector('[name=target]')
  const slider = box.querySelector('input'), count = box.querySelector('b')
  const tactic = box.querySelector('[name=tactic]')
  const output = box.querySelector('.fork-result')
  let serial = 0, data
  const victory = result => result ? [...result.winners].map(c => empireName(c)).join('、') + ' ' + result.reason : '战局继续'
  const show = () => {
    const k = Number(slider.value), variant = data.variants[k-1], real = data.actual
    count.textContent = k + ' 艘'
    if (box.open && !$('drawer').hidden) galaxy.previewRoute({src: data.origin, at: data.destination, count:k})
    const owner = variant.owner ? empireName(variant.owner) + (variant.linked ? ' · 连通' : ' · 断供') : '无人占领'
    const swing = variant.influence - real.influence
    const interrupted = Object.keys(real.progress).find(c => real.progress[c]['科技胜利'] && !variant.progress[c]?.['科技胜利'])
    const saved = real.lost - variant.lost
    const difference = data.destination === data.original && saved
      ? '己方' + (saved > 0 ? '少损 ' : '多损 ') + Math.abs(saved) + ' 艘'
      : '战局继续'
    const heading = variant.result ? victory(variant.result)
      : real.result ? '胜利被阻止，战局继续'
      : interrupted ? empireName(interrupted)+'的科技胜利倒计时中断'
      : real.owner !== variant.owner ? '目标星系易主'
      : real.linked && !variant.linked ? '目标星系断供'
      : !real.linked && variant.linked ? '目标星系恢复供应' : difference
    const outcome = (left, right) => '<div><span>'+esc(left)+'</span><b>'+esc(right)+'</b></div>'
    const same = k === data.count && data.original === data.destination && data.tactic === data.original_tactic
    output.innerHTML = (real.result && !same ? '<small>原局　'+esc(victory(real.result))+'</small>' : '') +
      '<strong>'+esc(same ? '与原局相同' : heading)+'</strong>' +
      outcome('目标控制', owner) +
      (Object.keys(variant.forces).length ? outcome('参战舰队', Object.entries(variant.forces).map(([c,n])=>empireName(c)+' '+n).join('  /  ')) : '') +
      (!same && tactic ? outcome('原局战损 · 己方 / 其他', real.lost+' / '+real.other+' 艘') : '') +
      outcome((!same && tactic ? '推演' : '目标')+'战损 · 己方 / 其他', variant.lost+' / '+variant.other+' 艘') +
      outcome('本国影响力', variant.influence + ' 分' + (swing ? '  ('+(swing>0?'+':'')+swing+')' : '')) +
      '<small>其余军令不变 · 不写入存档</small>'
  }
  async function loadRoute(keepCount = false) {
    galaxy.previewRoute()
    const requestId = ++serial
    data = null
    slider.disabled = true
    count.textContent = '—'
    output.textContent = '正在推演…'
    try {
      const params = new URLSearchParams({id:game, turn:day, seat, order:select.value, dest:dest.value})
      if (tactic?.value) params.set('tactic', tactic.value)
      const result = await request('counterplay?' + params)
      if (!box.isConnected || requestId !== serial || fog || at!==day || mid!==game) return
      data = result
      slider.max = data.variants.length
      slider.value = Math.min(data.variants.length, keepCount ? Number(slider.value) : data.count)
      slider.disabled = data.variants.length === 1
      show()
    } catch (e) {
      if (requestId === serial) output.textContent = e.message
    }
  }
  function routes() {
    const opt = select.selectedOptions[0]
    const choices = stars[opt.dataset.src].links.map(i=>stars[i])
    dest.innerHTML = choices.map(x=>'<option value="'+x.id+'">'+(x.vein?'◆ ':'')+esc(x.name)+'</option>').join('')
    const alternatives = choices.filter(x => x.id !== Number(opt.dataset.old))
    if (tactic) {
      const original = opt.dataset.stance
      const options = ['突击', '集火', '防御', '侦察', '撤退'].filter(t => t !== original)
      tactic.replaceChildren(new Option((original || '沿用编队') + '（原令）', ''), ...options.map(t => new Option(t, t)))
      dest.value = opt.dataset.old
    } else dest.value = (alternatives.find(x=>x.vein) || alternatives[0] || choices[0]).id
    loadRoute()
  }
  slider.oninput = show
  select.onchange = routes
  dest.onchange = () => loadRoute()
  if (tactic) tactic.onchange = () => loadRoute(true)
  box.ontoggle = () => {
    if (!box.isConnected) return
    if (!box.open) return galaxy.previewRoute()
    replay = false
    transport()
    if (!dest.options.length) routes()
    else if (data) show()
  }
}

function decisionPanel(c) {
  if (fog && fog !== c) return info('当前视角无法查看对方决策')
  const s = state(),
    n = s.nations[c],
    t = frame().trace?.[c] || {}
  const calls = callRows.filter((r) => r.turn === at && r.seat === c)
  const pending = live() && stream && !replay && at === latest() && status.streams?.[c]
  if (pending) calls.unshift({ ...pending, active: true })
  const events = s.events.filter((e) => visible(s, e) && (e.c === c || e.other === c || e.old === c || e.participants?.includes(c)))
  const sent = events.filter((e) => ['mail', 'broadcast', 'offer'].includes(e.kind))
  const incoming = s.events.filter(
    (e) =>
      visible(s, e) && e.c !== c && (e.kind === 'broadcast' || (['mail', 'offer'].includes(e.kind) && e.to?.includes(c))),
  )
  const failed = events.filter((e) => e.kind === 'invalid')
  const orders = t.orders || []
  const approved = orders.filter((line) => !failed.some((e) => e.text.startsWith(line + ' · ')))
  // A conquest may have changed the flag by the time this frame was saved.
  const prior = frames[at - 1]?.state
  const destinations = new Set(events.filter((e) => e.kind === 'move' && e.c === c).map((e) => e.at))
  const targets = [...destinations].map((id) => {
    const seen = prior?.nations[c]?.known?.[id]
    const owner = !seen || seen.turn !== prior.turn ? '未探明' : seen.owner ? empireName(seen.owner) : '中立'
    return resolveNames(s.stars[id].name) + ' · ' + owner
  })
  const record = (title, content, count = '') =>
    content
      ? `<section class="decision-stage"><h3>${esc(title)}<small>${esc(count)}</small></h3>${content}</section>`
      : ''
  const note = (text) => (text ? '<p>' + esc(resolveNames(text)) + '</p>' : '')
  const list = (rows) => rows.map((e) => '<p>' + esc(displayEvent(e)) + '</p>').join('')
  const brief = (title, rows) =>
    rows.length
      ? '<details data-seq="' +
        esc(title) +
        '"><summary>' +
        esc(title) +
        ' · ' +
        rows.length +
        '</summary>' +
        list(rows) +
        '</details>'
      : ''
  const active = calls.find((r) => r.active)
  const today = calls.filter((r) => !r.active && r.turn === at)
  const elapsed = today.reduce((sum, r) => sum + (r.seconds || 0), 0)
  const tokens = (key) => today.every((r) => Number.isFinite(r[key]))
    ? tokenHTML(today.reduce((sum, r) => sum + r[key], 0))
    : '—'
  const usage = today.length
    ? '<div class="decision-usage"><span>调用<b>' + today.length + ' 次</b></span>' +
      '<span>输入 Token<b>' + tokens('input') + '</b></span>' +
      '<span>输出 Token<b>' + tokens('output') + '</b></span></div>'
    : ''
  const statusText = active
    ? '决策中'
    : t.executed
      ? n.agent ? '内阁执行' : '执行预令'
      : elapsed
        ? '调用合计 ' + elapsed.toFixed(1) + 's'
        : ''
  const ballot = s.council?.ballots?.[c]
  const decision = approved.some((line) => line.startsWith('议 ')) ? '当日表决' : '沿用选票'
  const highlight = ballot?.startsWith('推举 ') ? note('旧规则下，仅获推举的帝国可独胜。') : ''
  const outcomes = events.filter((e) =>
    [
      'battle',
      'conquest',
      'claim',
      'anomaly',
      'pact',
      'intel',
      'trade',
      'attrition',
      'cede',
      'tribute',
      'war',
      'tech',
      'colony',
      'retreat',
    ].includes(e.kind),
  )
  return (
    `<div class="decision-panel" style="--c:${color(c)}">
    <div class="decision-head">${crest(c)}<strong>${esc(seatModelName(c))}</strong><time>${esc(stardate(at))}</time></div>` +
    usage +
    (n.motto && at===1?record('开国誓言',note('「'+n.motto+'」')):'') +
    branchControls(c, failed) +
    record(t.executed || t.scheduled || (!t.replan && t.command?.diagnostics?.dispatch) ? '既定目标' : '战略目标', note(n.plan) || info('尚未提交目标'), statusText) +
    (n.agent ? record('本期复盘', note(t.review), t.alert) : '') +
    record('决策依据', n.rationale?.day === at ? note(n.rationale.text) : '') +
    record('调动目标', targets.map((text) => '<p>' + esc(text) + '</p>').join(''), '出发时归属') +
    record('重新决策', note(t.wake)) +
    record(
      '外交通讯',
      (incoming.length === 1 ? list(incoming) : brief('收到的消息', incoming)) +
        brief('发出的消息与提案', sent),
    ) +
    record('行动依据', note(t.explanation)) +
    record('外交动向', list(events.filter(e => e.kind === 'politics'))) +
    record(decision, ballot ? '<strong>' + esc(resolveNames(ballot)) + '</strong>' + highlight : '') +
    record(
      '执行军令',
      renderCommandCards(approved.join('\n'), approved.length),
      approved.length + ' / ' + orders.length,
    ) +
    record('重复军令', t.duplicates?.length ? note('同日相同的造舰和调动只执行一次，已合并 '+t.duplicates.length+' 条重复指令。') : '') +
    record('本地预检', note(t.local_check), '未追加调用') +
    record('已生效 · 无需重复', renderCommandCards(t.unchanged?.join('\n'))) +
    record('未执行', brief('查看原因', failed), String(failed.length)) +
    record(
      '预检修订',
      t.preflight
        ? '<details data-seq="preflight"><summary>预检详情</summary>' + note(t.preflight) + '</details>'
        : '',
      t.repaired ? '已修订' : t.kept_valid ? '仅保留有效军令' : '保留原令',
    ) +
    record('战报与交割', list(outcomes)) +
    record(
      '调用记录',
      calls
        .map(
          (r) =>
            `<details data-seq="call-${r.seq}"><summary>${esc(phases[r.phase] || '决策')} · ${r.active ? '进行中' : (r.seconds || 0) + 's'}</summary>` +
            (r.failed ? note(r.failed) : renderCommandCards(r.response, 99)) +
            '</details>',
        )
        .join(''),
    ) +
    '</div>'
  )
}
function thoughtText(r) {
  if (!r.thought) return ''
  const parts = [`${phases[r.phase]}思考 · ${stardate(r.turn)}`]
  if (r.model) parts.push(cleanModel(r.model.split('|')[1] || r.model))
  if (r.stamp) {
    const d = new Date(r.stamp * 1000)
    parts.push(
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'),
    )
  }
  return `<div class="subhead">${esc(parts.join(' · '))}</div><pre class="thoughtText ${r.active ? 'streaming' : ''}">${esc(resolveNames(r.thought))}</pre>`
}
let preferences,
  providerRouting = 'price',
  providerVendor = '',
  providerCatalog = [],
  providerEnabled = new Set(),
  pmFilter = '',
  pmFromNew = false,
  pmReturnTo = 'close',
  pmDrafts = Object.create(null)
function modelOpts(id, edit = true) {
  const value = preferences[id] || (isLan(providerVendor)
    ? { mode: 'off', effort: 'low', budget: 1024 }
    : { mode: 'on', effort: 'low', budget: 0 })
  if (edit) preferences[id] = value
  return value
}
function captureDraftIfNew() {
  if (panel === 'new' && $('count')) {
    draft = {
      count: +$('count').value,
      era: $('era')?.value, shape: $('shape')?.value,
      pauseAt: $('pause-at').value,
      width: +$('width').value,
      seed: $('seed').value,
      style: $('gameStyle').value,
      targetTokens: +$('targetTokens').value,
      parallel: +$('parallel').value,
      limit: +$('limit').value,
      models: Object.fromEntries(seats.map((c) => [c, $('model' + c).value])),
    }
  }
}
function saveProviderDraft() {
  if (!providerVendor) return
  pmDrafts[providerVendor] = {
    catalog: [...providerCatalog],
    enabled: [...providerEnabled],
    routing: providerRouting,
    preferences: JSON.parse(JSON.stringify(preferences || {})),
  }
}
function loadProviderState(v) {
  const p = status.profiles[v] || {}
  const saved = pmDrafts[v]
  providerRouting = saved?.routing ?? p.routing ?? 'price'
  preferences = Object.assign(
    Object.create(null),
    JSON.parse(JSON.stringify(saved ? saved.preferences : p.options || {})),
  )
  providerCatalog = saved ? [...saved.catalog] : [...new Set([...(p.models || []), ...cachedModels(v), ...Object.keys(preferences)])]
  providerEnabled = new Set(saved ? saved.enabled : p.models || [])
  pmFilter = ''
}
const pmWrites = providerSync((vendor, result, key) => {
  if (result) {
    Object.assign(status, result)
    if (!pmWrites.saving(vendor)) {
      cacheModels(vendor, pmDrafts[vendor].catalog)
      delete pmDrafts[vendor]
    }
  }
  if (!providerVendor) return
  for (const button of document.querySelectorAll('#providers-modal .pm-vendor')) {
    if (button.dataset.key !== vendor) continue
    button.classList.toggle('is-dirty', !!pmWrites.error(vendor))
    button.querySelector('.pm-v-count').textContent =
      pmDrafts[vendor]?.enabled.length ?? status.profiles[vendor].models.length
    button.querySelector('.pm-v-dot').hidden = !status.profiles[vendor].hint
  }
  if (vendor !== providerVendor) return
  if (result && !pmWrites.saving(vendor)) {
    const input = $('secret')
    const hint = status.profiles[vendor].hint
    if (input && hint) {
      if (input.value === key) input.value = ''
      input.placeholder = '已保存 ' + hint + '，留空沿用'
      const pill = $('providers-modal').querySelector('.pm-pill')
      pill.classList.add('ok')
      pill.textContent = '已配置'
      $('providers-modal').querySelector('[data-act=remove]').hidden = false
    }
  }
  pmFeedback(result ? '已保存' : '')
})
function pmProbeButton() {
  const button = $('pmProbe')
  if (!button) return
  button.disabled = !providerEnabled.size || pmWrites.saving(providerVendor) || !!pmWrites.error(providerVendor)
  button.textContent = `测试已启用 (${providerEnabled.size})`
}
function pmFeedback(text) {
  pmProbeButton()
  const failure = pmWrites.error(providerVendor)
  $('feedback').textContent = failure ? '未保存 · ' + failure : pmWrites.saving(providerVendor) ? '正在保存…' : text
  $('feedback').classList.toggle('error', !!failure)
  $('pmRetry').hidden = !failure
}
function saveProvider() {
  if (!providerVendor) return
  saveProviderDraft()
  pmWrites.save({
    platform: providerVendor,
    key: $('secret')?.value.trim() || '',
    models: providerCatalog.filter(id => providerEnabled.has(id)),
    options: pmDrafts[providerVendor].preferences,
    ...(providerVendor === 'openrouter' ? { routing: providerRouting } : {}),
  })
}
function openProvidersModal(vendor) {
  if (!status?.profiles) return
  if (status.spectator) {
    error('请返回大厅登录后管理模型。')
    return
  }
  const modal = $('providers-modal')
  if (modal.hidden) {
    pmReturnTo = panel === 'new' ? 'new' : 'close'
    if (pmReturnTo === 'new') captureDraftIfNew()
    pmFromNew = pmReturnTo === 'new'
    close()
  }
  const v =
    vendor && status.profiles[vendor]
      ? vendor
      : lastProvider && status.profiles[lastProvider]
        ? lastProvider
        : Object.keys(status.profiles)[0]
  lastProvider = v
  providerVendor = v
  loadProviderState(v)
  renderProvidersModal()
  modal.hidden = false
}
function closeProvidersModal() {
  $('secret')?.blur()
  $('providers-modal').hidden = true
  $('providers-modal').replaceChildren()
  providerVendor = ''
}
function pmUpdateCount() {
  pmProbeButton()
  const el = $('pmCount')
  if (el) el.textContent = `已启用 ${providerEnabled.size} / 共 ${providerCatalog.length}`
  const sideCount = document.querySelector(`.pm-vendor[data-key="${providerVendor}"] .pm-v-count`)
  if (sideCount) sideCount.textContent = String(providerEnabled.size)
}
const isLan = (id) => id === 'lan' || String(id || '').startsWith('lan-')
function renderProviderRows() {
  const box = $('pmTable')
  if (!box) return
  pmUpdateCount()
  const q = pmFilter.trim().toLowerCase()
  const rows = providerCatalog
    .filter((id) => !q || id.toLowerCase().includes(q))
    .sort((a, b) => Number(providerEnabled.has(b)) - Number(providerEnabled.has(a)))
  if (!rows.length) {
    box.innerHTML =
      '<div class="pm-empty">' +
      (providerCatalog.length ? '无匹配模型' : '暂无模型，请点击「拉取模型」或在上方手动添加') +
      '</div>'
    return
  }
  const v = providerVendor
  const budgets = [0, 256, 512, 1024, 2048, 4096, 8192, 16384].filter(x => !isLan(v) || (x > 0 && x <= 4096))
  box.innerHTML = rows
    .map((id) => {
      const on = providerEnabled.has(id)
      const opts = modelOpts(id, false)
      const sep = v === 'openrouter' ? -1 : id.indexOf(':')
      const source = sep > 0 ? id.slice(0, sep) : ''
      const shortName = sep > 0 ? id.slice(sep + 1) : id
      const levels = [['low', '低'], ['medium', '中'], ['high', '高'], ['max', '最高']]
      const showEffort = !isLan(v) && opts.mode !== 'off'
      const optSelect = (field, choices, val) =>
        `<select data-opt="${field}" data-model="${esc(id)}" aria-label="${esc(field)}">` +
        choices
          .map(([k, lbl]) => `<option value="${esc(k)}" ${String(k) === String(val) ? 'selected' : ''}>${esc(lbl)}</option>`)
          .join('') +
        '</select>'
      return (
        `<div class="pm-row ${on ? 'is-on' : 'is-off'}" data-model="${esc(id)}">` +
        `<button type="button" class="pm-status ${on ? 'on' : 'off'}" data-act="toggleModel" data-key="${esc(id)}" title="${on ? '点击禁用' : '点击启用'}"><i></i>${on ? '启用' : '禁用'}</button>` +
        `<div class="pm-name" title="${esc(id)}">${modelLogo(id, v)}<span style="display:grid;min-width:0"><span class="pm-name-text">${esc(shortName)}</span>${['openai','gemini'].includes(v) ? `<small data-model-price="${esc(v+'|'+id)}" hidden></small>` : ''}<small data-pm-probe="${esc(v+'|'+id)}" hidden></small></span>${source ? `<span class="modal-source">${esc(source)}</span>` : ''}${v === 'openrouter' ? providerButton(esc(id), opts.provider) : ''}</div>` +
        `<div class="pm-opt-wrap">${optSelect('budget', budgets.map((x) => [x, x || '平台默认']), opts.budget)}</div>` +
        `<div class="pm-opt-wrap">${optSelect('mode', [['on', '开启'], ['off', '关闭']], opts.mode)}</div>` +
        `<div class="pm-opt-wrap">${showEffort ? optSelect('effort', levels, opts.effort) : '<span class="pm-na">—</span>'}</div>` +
        `<div class="pm-row-act">${v === 'openrouter' ? limitButton(esc(id), opts.max_price) : ''}<button type="button" data-act="testRow" data-key="${esc(id)}" title="测试此模型">测试</button><button type="button" class="pm-del" data-act="removeModel" data-key="${esc(id)}" title="移除此行" aria-label="移除 ${esc(id)}">×</button></div>` +
        `</div>`
      )
    })
    .join('')
  showModelPrices(box)
  showProbes()
}
function addProviderModel(raw) {
  const added = String(raw || '')
    .split(/[\s,，]+/)
    .filter(Boolean)
  let changed = false
  for (const id of added) {
    if (!providerCatalog.includes(id)) {
      providerCatalog.unshift(id)
      changed = true
    }
    if (!providerEnabled.has(id)) {
      providerEnabled.add(id)
      changed = true
    }
    modelOpts(id)
  }
  if (changed) {
    renderProviderRows()
    saveProvider()
  }
}
function renderProvidersModal() {
  const el = $('providers-modal')
  if (!el || !providerVendor) return
  const v = providerVendor
  const p = status.profiles[v]
  const styleInline =
    live() && !match().result
      ? '<label class="pm-style">本局推理<select id="currentStyle">' +
        Object.entries(styleLabels(match().config.style))
          .map(
            ([k, lbl]) =>
              `<option value="${k}" ${k === (match().config.style || 'custom') ? 'selected' : ''}>${lbl}</option>`,
          )
          .join('') +
        '</select></label>'
      : ''
  el.innerHTML =
    '<div class="pm-card" role="document">' +
    '<div class="pm-head"><div class="pm-head-left"><h3>模型设置</h3>' +
    styleInline +
    '</div><button type="button" class="modal-close" data-act="closeProvidersModal" title="关闭">' +
    icon('close') +
    '</button></div>' +
    '<div class="pm-grid">' +
    '<div class="pm-sidebar">' +
    Object.entries(status.profiles)
      .map(([id, x]) => {
        const cnt = pmDrafts[id]?.enabled.length ?? (x.models || []).length
        return (
          '<button type="button" class="pm-vendor' +
          (id === v ? ' active' : '') +
          (pmWrites.error(id) ? ' is-dirty' : '') +
          '" data-act="pmVendor" data-key="' +
          esc(id) +
          '">' +
          providerLogo(id) +
          '<span class="pm-v-name">' +
          esc(x.label) +
          '</span>' +
          '<i class="pm-v-dirty" title="未保存" aria-hidden="true"></i>' +
          `<i class="pm-v-dot" title="已配置"${x.hint ? '' : ' hidden'}></i>` +
          '<span class="pm-v-count">' +
          cnt +
          '</span></button>'
        )
      })
      .join('') +
    '</div>' +
    '<div class="pm-main">' +
    '<div class="pm-topbar">' +
    '<div class="badgeIcon">' +
    providerLogo(v) +
    '</div>' +
    '<div class="pm-title-wrap"><div class="pm-title-line"><strong>' +
    esc(p.label) +
    '</strong><span class="pm-pill' +
    (isLan(v) || p.hint ? ' ok' : '') +
    '">' +
    (isLan(v) ? '局域网 · 免密' : p.hint ? '已配置' : '未配置') +
    '</span></div><div class="pm-url">' +
    esc(p.url) +
    '</div></div>' +
    (!isLan(v)
      ? `<button type="button" class="pm-danger" data-act="remove"${p.hint ? '' : ' hidden'}>移除密钥和模型</button>`
      : '') +
    '</div>' +
    '<div class="pm-keybar">' +
    (isLan(v)
      ? ''
      : '<input id="secret" type="password" autocomplete="new-password" spellcheck="false" placeholder="' +
        esc(p.hint ? '已保存 ' + p.hint + '，留空沿用' : '粘贴此平台的 API Key') +
        '">') +
    '<button type="button" data-act="catalog">拉取模型</button>' +
    '</div>' +
    (v === 'openrouter' ? routingControls(providerRouting) : '') +
    '<div class="pm-toolbar">' +
    '<div class="pm-toolbar-left"><input id="pmFilter" type="search" placeholder="筛选模型…" value="' +
    esc(pmFilter) +
    '" autocomplete="off"><span class="pm-count" id="pmCount"></span></div>' +
    '<div class="pm-toolbar-right"><input id="newModelInput" placeholder="输入模型 ID 回车添加" spellcheck="false"><button type="button" data-act="addModel">添加</button></div>' +
    '</div>' +
    '<div class="pm-table-wrap">' +
    '<div class="pm-table-head"><span>状态</span><span>模型</span><span title="单次输出上限，含推理 Token">输出上限</span><span>深度思考</span><span>思考强度</span><span style="text-align:right">操作</span></div>' +
    '<div class="pm-table" id="pmTable"></div>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div class="pm-foot">' +
    '<div id="feedback" role="status"></div>' +
    '<div class="pm-foot-btns"><button type="button" id="pmProbe" data-act="testEnabled" title="测试当前平台全部已启用模型，可能产生费用"></button><button type="button" data-act="pmRetry" id="pmRetry" hidden>重试</button>' +
    (pmReturnTo === 'new'
      ? '<button type="button" data-act="providersToNew">返回新对局</button>'
      : '<button type="button" data-act="closeProvidersModal">关闭设置</button>') +
    '</div>' +
    '</div>' +
    '</div>'
  renderProviderRows()
  pmFeedback('')
  const input = $('secret')
  if (input) input.onchange = () => { if (input.value.trim()) saveProvider() }
}
function styleLabels(current) {
  const modes = {
    quality: '质量优先 · 自主多日计划',
    eco: '省量 · 输出上限 256',
    custom: '跟随模型设置',
  }
  const legacy = { fast: '极速', balanced: '均衡', deep: '深度' }
  if (Object.hasOwn(legacy, current)) modes[current] = '旧版' + legacy[current] + ' · 跟随模型设置'
  return modes
}
function styleField(id, value) {
  const modes = styleLabels(value)
  return (
    '<label class="row">' +
    (id === 'currentStyle' ? '本局云端推理' : '云端推理') +
    '<select id="' +
    id +
    '">' +
    Object.entries(modes)
      .map(([k, v]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${v}</option>`)
      .join('') +
    '</select></label>'
  )
}
const pmReceipts = new Map()
function showProbes() {
  for (const note of document.querySelectorAll('#pmTable [data-pm-probe]')) {
    const receipt = pmReceipts.get(note.dataset.pmProbe)
    note.hidden = !receipt
    note.textContent = receipt?.error ? `${receipt.error} · ${receipt.elapsed} s` : receipt?.result || ''
    note.title = note.textContent
  }
}
async function manage(act, targetModel) {
  const vendor = providerVendor,
    feedback = $('feedback'),
    key = $('secret')?.value.trim() || ''
  if (!vendor || !feedback) return
  const models = providerCatalog.filter((id) => providerEnabled.has(id))
  if (act === 'testEnabled' && (!models.length || pmWrites.saving(vendor) || pmWrites.error(vendor))) return
  const testId = targetModel || models[0] || providerCatalog[0]
  if (act === 'test' && !testId) {
    feedback.textContent = '请先填入模型 ID'
    return
  }
  if (
    act === 'test' &&
    !isLan(vendor) &&
    !await confirmAction({
      title: '测试模型可能产生费用，继续吗？', message: status.profiles[vendor].label + ' · ' + testId, action: '测试', danger: false,
    })
  )
    return
  if (act === 'remove' && !(await confirmRemoveProvider(status.profiles[vendor].label))) return
  const modal = $('providers-modal')
  const controls = [...modal.querySelectorAll('select,input,button')]
  controls.forEach((b) => (b.disabled = true))
  feedback.textContent = '处理中…'
  try {
    if (act === 'testEnabled' || act === 'test') {
      const selected = act === 'test' ? [testId] : models
      for (const id of selected) pmReceipts.delete(vendor + '|' + id)
      await probeBatch(selected, async model => {
        const id = vendor + '|' + model
        const result = await probeProvider({
          platform: vendor, action: 'test', key, model, options: { [model]: modelOpts(model, false) },
          ...(vendor === 'openrouter' ? {routing: providerRouting} : {}),
        })
        pmReceipts.set(id, result)
        return result
      }, message => {
        if (feedback.isConnected) {
          feedback.textContent = message
          showProbes()
        }
      })
      return
    }
    const send = () => request('providers', {
      platform: vendor, action: act, key: act === 'remove' ? '' : key,
    })
    const data = await (act === 'remove' ? pmWrites.enqueue(send) : send())
    if (act === 'remove') {
      Object.assign(status, data)
      delete pmDrafts[vendor]
      for (const id of providerCatalog) pmReceipts.delete(vendor + '|' + id)
      pmWrites.clearError(vendor)
      if (feedback.isConnected) {
        openProvidersModal(vendor)
        pmFeedback('已移除')
      }
    } else if (feedback.isConnected && act === 'catalog') {
      providerCatalog = [
        ...new Set([
          ...providerCatalog.filter((id) => providerEnabled.has(id)),
          ...providerCatalog,
          ...data.items,
        ]),
      ]
      cacheModels(vendor, providerCatalog)
      renderProviderRows()
      pmFeedback(`已获取 ${data.items.length} 个模型`)
    }
  } catch (err) {
    feedback.textContent = err.message
  } finally {
    controls.forEach((b) => {
      if (b.isConnected) b.disabled = false
    })
    pmProbeButton()
  }
}

const seats = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZΓΔΘΛΣΩ']
const campaigns = {civil:'文明战役 · 120 天', long:'银河争霸 · 360 天', conquest:'征服模式 · 无期限', eternal:'永恒银河 · 无期限', classic:'经典战役 · 36 天'}
const shapes = ['盘状','双旋臂','四旋臂','椭圆','星环','星团']
const selectedEra = () => $('era')?.value || draft?.era || 'civil'
const newIds = () => seats.slice(0, +$('count').value)
function modelLogo(key, providerId) {
  const slug = standIn(key) || matchModelBrand(key === 'local' ? 'qwen' : key)
  if (slug && BRAND_SVGS[slug]) return brandSvg(slug, `m-logo mark-${slug}`)
  return providerLogo(providerId)
}
function providerLogo(id) {
  const icons = {
    local:
      '<svg viewBox="0 0 16 16" fill="none" stroke="#9aa6b8" stroke-width="1.4" stroke-linejoin="round"><rect x="4" y="4" width="8" height="8" rx="1.4"/><path d="M6.5 1.8V4M9.5 1.8V4M6.5 12v2.2M9.5 12v2.2M1.8 6.5H4M1.8 9.5H4M12 6.5h2.2M12 9.5h2.2" stroke-linecap="round"/></svg>',
    lan:
      '<svg viewBox="0 0 16 16" fill="none" stroke="#34d399" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.6" width="11.6" height="4.2" rx="1"/><rect x="2.2" y="9.2" width="11.6" height="4.2" rx="1"/><circle cx="5" cy="4.7" r=".7" fill="#34d399" stroke="none"/><circle cx="5" cy="11.3" r=".7" fill="#34d399" stroke="none"/></svg>',
    flyingrtx:
      '<svg viewBox="0 0 16 16" fill="none" stroke="#7cb7d9" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="8" rx="6.2" ry="2.7" transform="rotate(-28 8 8)"/><path d="M8 2.2l1.2 4.1L13.3 8l-4.1 1.7L8 13.8 6.8 9.7 2.7 8l4.1-1.7Z" fill="#7cb7d9" fill-opacity=".28"/></svg>',
    tencent: brandSvg('tencentcloud', '', '#38bdf8'),
    'tencent-intl': brandSvg('tencentcloud', '', '#38bdf8'),
    tokenhub:
      '<svg viewBox="0 0 16 16" fill="none" stroke="#60a5fa" stroke-width="1.35" stroke-linejoin="round"><path d="M8 1.8l5.2 3v6.4L8 14.2l-5.2-3V4.8Z" fill="#60a5fa" fill-opacity=".2"/><circle cx="8" cy="8" r="1.9" fill="#93c5fd" stroke="none"/></svg>',
    bailian: brandSvg('alibabacloud', '', '#fb923c'),
    'bailian-intl': brandSvg('alibabacloud', '', '#fb923c'),
    openai: brandSvg('openai', '', '#e5e7eb'),
    deepseek: brandSvg('deepseek', '', '#60a5fa'),
    gemini: brandSvg('gemini', '', '#60a5fa'),
    openrouter: brandSvg('openrouter', '', '#a78bfa'),
  }
  const fallback =
    '<svg viewBox="0 0 16 16" fill="none" stroke="#9aa6b8" stroke-width="1.35"><circle cx="8" cy="8" r="5.6"/><path d="M2.6 8h10.8M8 2.4c1.6 1.6 2.4 3.5 2.4 5.6S9.6 12 8 13.6C6.4 12 5.6 10.1 5.6 8S6.4 4 8 2.4Z"/></svg>'
  const svg = icons[id] || (String(id || '').startsWith('lan-') ? icons.lan : fallback)
  return `<span class="p-logo" aria-hidden="true">${svg}</span>`
}
function parseModelKey(key) {
  if (!key) return { provider: '', providerLabel: '未选择', model: '请选择模型', source: '' }
  if (key === 'local') {
    return {
      provider: 'local',
      providerLabel: '本地 MLX',
      model: status.models.local || 'Qwen3 1.7B · MLX',
      source: '',
    }
  }
  return describeModel(key, status.models, status.profiles)
}
function hasModelCollision(key) {
  const p = parseModelKey(key)
  if (!p.source) return false
  const prefix = p.provider + '|'
  return Object.keys(status.models || {}).some((k) => {
    if (k === key || !k.startsWith(prefix)) return false
    return parseModelKey(k).model === p.model
  })
}
function sourceTagHTML(key, cls = 'mt-src') {
  const p = parseModelKey(key)
  return p.source && hasModelCollision(key) ? `<span class="${cls}">${esc(p.source)}</span>` : ''
}
function empireTriggerHTML(key) {
  const info = parseModelKey(key)
  return (
    modelLogo(key, info.provider) +
    '<span class="mt-text" title="' +
    esc((info.providerLabel ? info.providerLabel + ' / ' : '') + (info.source ? info.source + ':' : '') + info.model) +
    '"><span class="mt-model">' +
    esc(standIn(key) ? family(key) + ' · ' + info.model : info.model) +
    '</span>' +
    sourceTagHTML(key) +
    '</span><span class="mt-chev" aria-hidden="true">›</span>'
  )
}
function updateEmpireTrigger(c, key) {
  const inp = $('model' + c)
  if (inp) inp.value = key
  const btn = document.querySelector(`.model-trigger[data-key="${c}"]`)
  if (btn) btn.innerHTML = empireTriggerHTML(key)
}
const modelPicker = createModelPicker('model-modal')
function openModelPicker(seat, mode = 'new') {
  if (!Object.keys(status.models || {}).length) return open('providers', lastProvider)
  const live = mode === 'seat'
  const current = live ? match().config.models[seat] : $('model' + seat)?.value
  modelPicker.open({
    title: live ? '切换模型 · ' + empireName(seat) : '选择模型 · 帝国 ' + (seat.charCodeAt(0)-64),
    current, models: status.models, profiles: status.profiles,
    owner: !status.spectator,
    localName: status.models.local || null,
    async pick(key) {
      if (!live) return updateEmpireTrigger(seat, key)
      if (!await control('seat_model', { seat, model: key })) return false
      render(false)
      error(`已将 ${empireName(seat)} 切换为 ${parseModelKey(key).model}`)
    },
    pickAll: live ? null : key => seats.forEach(c => updateEmpireTrigger(c, key)),
    applyAllLabel: '应用到全部帝国',
    onManage: () => openProvidersModal(current && current !== 'local' ? parseModelKey(current).provider : lastProvider),
  })
}
function mapOptions(count, width) {
  const extra = selectedEra() === 'classic' ? [] : [29,65,129,257,513,1025].filter(size=>{
    const w=Math.floor((size-1)/count)
    return w>=4 && w<=128 && (w>16 || (size-1)%count)
  })
  return Array.from({ length: 13 }, (_, j) => {
    const w = j + 4
    return (
      '<option value="' +
      w +
      '" ' +
      (width === w ? 'selected' : '') +
      '>' +
      (count * w + 1) +
      ' 星系</option>'
    )
  }).join('') + extra.map(size=>`<option value="${size}" ${size===width?'selected':''}>${size} 星系</option>`).join('')
}
function mapGoal(count, width) {
  if (selectedEra()==='eternal') return '统一后继续演化，边疆可独立、复国。预算不足暂停，可续玩或手动封存。'
  if (selectedEra()==='conquest') return '仅军事统一结束 · 允许联邦共同获胜'
  if (selectedEra()==='long') return '军事统一 · 第 288 天开放银心阵列 · 第 360 天比文明分'
  if (status.ruleset >= 23 && ($('era')?.value || draft?.era || 'civil') === 'civil') return '军事统一 · 成为唯一幸存国\n银心阵列 · 第 96 日起，完成六项基础科技并连续 3 天连通银心和两处运转晶脉\n文明胜利 · 第 120 日文明分最高'
  if (status.ruleset >= 21) return '军事统一 · 成为唯一幸存国\n科技胜利 · 满 6 项，连续 3 天领先至少 2 项\n对手达 5 项后，改为满科技并连续 3 天连通银心、维持至少 2 处晶脉运转'
  if (status.ruleset >= 17) return '军事统一 · 成为唯一幸存国\n科技胜利 · 点满 6 项，连续 3 天领先至少 2 项'
  const total = count * width + 1
  const solo = `连续 3 天控制 ${Math.ceil(total * 2 / 3)} / ${total} 星系`
  if (count === 2) return '单国' + solo
  if (!(status.ruleset >= 16)) return '单国或正式联盟' + solo
  return '单国' + solo + `。\n联盟满 5 天后连续 3 天控制 ${Math.ceil(total * 4 / 5)} / ${total} 星系。`
}
function budgetOptions(value,adjust=false) {
  const more=adjust && ['long','eternal','conquest'].includes(match()?.config.mode)
  const options=more?[...new Set([100000,150000,200000,value,value+100000])].sort((a,b)=>a-b):[100000,150000,200000]
  return options.map((n,i)=>'<option value="'+n+'" '+(value===n?'selected':'')+'>'+(['经济','均衡','高配'][i]||'续玩')+' · '+formatTokens(n)+' Token</option>').join('')
}
function newGame() {
  const count = draft?.count ?? 4,
    width = draft?.width ?? 6,
    defaultModel = Object.keys(status.models)[0] || ''
  return (
    '<div class="setup-fields">' +
    '<button class="quick-match" data-act="demo">' + icon('play') + '快速观战<span>本机四国对战</span></button>' +
    (status.ruleset >= 23 ? '<label class="row">战役<select id="era">'+Object.entries(campaigns).map(([id,name]) =>
      `<option value="${id}" ${selectedEra()===id?'selected':''}>${name}</option>`).join('')+'</select></label>' : '') +
    '<label class="row" id="shape-field" '+(selectedEra()==='classic'?'hidden':'')+'>银河形态<select id="shape">'+
      shapes.map(name=>`<option ${draft?.shape===name?'selected':''}>${name}</option>`).join('')+'</select></label>'+
    '<div class="setup-map"><label class="row">帝国数量<select id="count">' +
    seats
      .slice(1)
      .map((_, i) => '<option '+(i+2>8 && selectedEra()==='classic'?'disabled ':'') + (count === i + 2 ? 'selected' : '') + '>' + (i + 2) + '</option>')
      .join('') +
    '</select></label>' +
    '<label class="row">地图大小<select id="width">' +
    mapOptions(count, width) +
    '</select></label></div>' +
    '<p class="hint" id="goal">' +
    mapGoal(count, width) +
    '</p>' +
    '<h3>参赛帝国' + action('providers', '模型设置 ›') + '</h3>' +
    seats
      .map((c, i) => {
        const val = draft?.models?.[c] && status.models[draft.models[c]] ? draft.models[c] : defaultModel
        return (
          '<div class="row player" data-seat="' +
          c +
          '" ' +
          (i >= count ? 'hidden' : '') +
          '><span class="player-label">帝国 ' +
          (i+1) +
          '</span><input type="hidden" id="model' +
          c +
          '" value="' +
          esc(val) +
          '" ' +
          (i >= count ? 'disabled' : '') +
          '><button type="button" class="model-trigger" data-act="openModelPicker" data-key="' +
          c +
          '" ' +
          (i >= count ? 'disabled' : '') +
          '>' +
          empireTriggerHTML(val) +
          '</button></div>'
        )
      })
      .join('') +
    styleField('gameStyle', draft?.style || 'quality') +
    '<label class="row" id="pause-field" '+(selectedEra()==='classic'?'hidden':'')+'>自动暂停<select id="pause-at">'+
    [0,30,60,90,120,150,180,360].map(d=>'<option value="'+d+'" '+(+draft?.pauseAt===d?'selected':'')+'>'+(d?'第 '+d+' 天':'不指定日期')+'</option>').join('')+'</select></label>'+
    '<label class="row">整局云端预算<select id="targetTokens">'+budgetOptions(draft?.targetTokens??(status.ruleset >= 23 ? 100000 : 150000))+'</select></label>' +
    '<label class="row">云端并发上限<select id="parallel">' +
    seats.slice(0,8)
      .map(
        (_, i) =>
          '<option ' +
          (i + 1 === (draft?.parallel ?? 8) ? 'selected' : '') +
          '>' +
          (i + 1) +
          '</option>',
      )
      .join('') +
    '</select></label>' +
    '<label class="row">本地单次 Token 上限<select id="limit">' +
    [48, 64, 72, 96, 128, 192, 256]
      .map((k) => '<option ' + (k === (draft?.limit ?? (status.ruleset >= 23 ? 192 : 72)) ? 'selected' : '') + '>' + k + '</option>')
      .join('') +
    '</select></label>' +
    '<label class="row">星图种子<input id="seed" type="number" min="1" max="2147483647" value="' +
    esc(draft?.seed ?? 1 + Math.floor(Math.random() * 1000000)) +
    '"></label>' +
    (!Object.keys(status.models).length ? info('请先在模型设置中添加可用模型。') : '') +
    '</div><div class="setup-actions">' +
    (status.matches.some(m => m.id === status.id && !m.result) ? info('当前对局自动存档，当日结算完成后切换。') : '') +
    '<button id="startGame" data-act="start" class="primary">开始对局</button></div>'
  )
}
function renderLegend() {
  const el = $('diplo-legend')
  if (!el || !frames.length) return
  const on = !!galaxy.params.diplomacy
  const btn = $('diplo-btn')
  btn.classList.toggle('active', on)
  btn.setAttribute('aria-pressed', String(on))
  el.hidden = !on
  if (!on) return
  const s = state(),
    n = s.nations
  const pairLabel = (p) =>
    esc(formatPairs([p], n))
  const allies = (s.allies || []).map((p) => '<div><i class="ally"></i>' + pairLabel(p) + '</div>')
  const wars = (s.wars || []).map((p) => '<div><i class="war"></i>' + pairLabel(p) + '</div>')
  el.innerHTML =
    '<div class="dl-head"><span><i class="ally"></i>' + (s.ruleset >= 17 ? '联邦 ' : '结盟 ') +
    allies.length +
    '</span><span><i class="war"></i>交战 ' +
    wars.length +
    '</span></div>' +
    (allies.length || wars.length
      ? '<div class="dl-list">' + allies.join('') + wars.join('') + '</div>'
      : '<div class="dl-empty">暂无结盟或交战</div>')
}
let rankSort = 'score'
function drawPanel() {
  galaxy.previewRoute()
  const top = $('body').scrollTop
  const expanded = $('body').querySelectorAll('details[open]:not(.um-facets details)')
  const activeFilter = document.activeElement?.closest('.um-facets') && document.activeElement.dataset.um
  let title = '',
    html = ''
  if (panel === 'thought') {
    title = empireName(arg) + ' · 决策记录'
    html = decisionPanel(arg)
  }
  if (panel === 'nation') {
    title = fog && fog!==arg ? empireName(arg)+' · 侦察档案' : empireName(arg)+' · 帝国档案'
    html = empire(arg)
  }
  if (panel === 'star') {
    title = arg < 0 ? '航道遭遇战' : '星系情报'
    html = system(arg)
  }
  if (panel === 'mail' || panel === 'log') {
    title = panel === 'mail' ? '外交通讯' : '银河战报'
    html = eventPanel(panel === 'mail')
  }
  if (panel === 'new') {
    title = '新对局'
    html = newGame()
  }
  $('drawer').dataset.panel = panel
  if (panel === 'settlement' && state().result) {
    title = '终局结算 · ' + stardate(at)
    html = settlement({ frames: frames.slice(0, at + 1), stats, color, crest, empireName: seatName, modelName: seatModelName, stardate, esc, english })
  }
  if (panel === 'rank') {
    title = (fog ? '可见领地排行' : '帝国排行榜') + ' · ' + stardate(at)
    html = fog ? ids.filter(identified).map(c => ({ c, count: territory(state(), c) }))
      .sort((a, b) => b.count - a.count)
      .map(({ c, count }) => row(empireName(c), count + ' 星系', c)).join('') + action('fog', '切回全知', '', 'decision-link')
      : leaderboard({
      state,
      stats,
      rankSort,
      action,
      color,
      standard,
      esc,
      empireName,
      modelName: seatModelName,
      history: frames.slice(Math.max(0, at - 29), at + 1),
      stardate,
    })
    if (state().result) html = '<button class="decision-link" data-open="settlement">查看终局结算</button>' + html
  }
  if (panel === 'usage') {
    title = 'AI 调用与用量'
    const target=match().config.targetTokens
    const editable=!status.spectator && live() && !status.running && !status.busy && !match().result
    const budget=target?'<section class="allocation">'+tokenRow('整局预算', match().usage?.tokens, target, ' Token')+
      '<progress max="'+target+'" value="'+(match().usage?.tokens||0)+'"></progress>'+
      (editable?'<label class="row">调整预算<select id="adjust-budget">'+budgetOptions(target,true)+'</select></label>':'')+'</section>':''
    const history = !fog && usageHistory
    const visible = history ? [...(history.data?.values() || [])].flatMap(m => m.parts || [])
      : callRows.filter(r => !fog || fog === r.seat)
    usageBar = usageFilters.prepare(visible, status.models, () => {
      chosenTurn = 0
      phase = ''
      scope = fog || ''
      drawPanel()
    })
    const { include } = usageBar
    const tabs = fog ? '' : '<div class="tabs">' +
      action('usageHistory','当前对局 #' + mid,'current',history ? '' : 'active') +
      action('usageHistory','全部历史','all',history ? 'active' : '') + '</div>'
    html = tabs + usageBar.html + (history
      ? historyMetrics(history.matches, history.data, include, {row,action,info,fmt})
      : budget + metrics({
        callRows:include ? visible.filter(include) : visible, filtered:!!include,
        fog, scope, frames, ids, mid, status, chosenTurn, phase, callCount,
      }, {esc,row,info,action,fmt,stardate,color,crest,label,empireName,resolveNames,match,phases,thoughtText}))
  }
  if (panel === 'atlas') {
    title = '星系图鉴 · ' + state().stars.length
    html = atlas()
  }
  if (panel === 'archive') {
    title = '对局档案'
    html = seasons(status.matches, row, section) +
      status.matches
        .map(
          (m) =>
            '<div class="entry"><b>对局 ' +
            m.id +
            '　·　种子 ' +
            m.seed +
            '　·　' +
            stardate(m.latest) +
            '</b><span>' +
            esc(
              m.result
                ? m.result.reason + (m.id === mid && m.result.winners ? ' · ' + resolveNames(m.result.winners) : '')
                : m.id === status.id && status.running
                  ? '运行中'
                  : '已暂停',
            ) +
            '</span><small>' +
            Object.keys(m.config.models).length +
            ' 国 · ' +
            (m.config.size || 1 + Object.keys(m.config.models).length * (m.config.width || 6)) +
            ' 星系　' +
            new Date(m.created * 1000).toLocaleDateString() +
            '</small><small class="summary">' +
            fmt(m.usage?.count) +
            ' 次调用　' +
            tokenHTML(m.usage?.tokens) +
            ' Tokens' +
            ' · 预估 <b data-match-cost="' + m.id + '">…</b>' +
            (m.usage?.missing ? ' · 部分未知' : '') +
            '</small><div class="tabs">' +
            action('watch', '观战', m.id) +
            action('stats', '用量', m.id) +
            action('replay', '从头回放', m.id) +
            (!m.result && (!status.running || m.id !== status.id)
              ? action('resume', '继续运行', m.id)
              : '') +
            '</div></div>',
        )
        .join('') + action('new', '新对局', '', 'primary')
  }
  if (panel === 'fog') {
    title = '观察视角'
    html =
      ['', ...ids]
        .map((c) => c ? `<button data-act="fog" data-key="${c}" class="row fog-choice ${fog === c ? 'active' : ''}" style="--c:${color(c)}">${crest(c)}${esc(seatName(c))}<small>${esc(seatModelName(c))}</small></button>` : action('fog','全知视角',c, 'row ' + (!fog ? 'active' : '')))
        .join('') + info('战争迷雾下，暗色星系为历史情报，问号表示尚未侦察。')
  }
  if (panel === 'layers') {
    title = '星图图层'
    html = Object.entries({
      realms: '帝国名称',
      names: '星系名称',
      borders: '帝国疆域',
      lanes: '星际航道',
      ships: '舰队',
    })
      .map(
        ([k, v]) =>
          '<label class="row">' +
          v +
          '<input type="checkbox" data-layer="' +
          k +
          '" ' +
          (galaxy.params[k] ? 'checked' : '') +
          '></label>',
      )
      .join('')
  }
  if (panel === 'rules') {
    title = '观战指南'
    html =
      section('胜利条件') +
      (state().age ? civilizationRules() : state().ruleset >= 17 ?
        '<p><b>军事统一</b>　夺取其他国家的全部星系，成为唯一幸存国。</p>' +
        '<p><b>科技胜利</b>　点满 6 项科技，连续 3 天领先最强对手至少 2 项。每天最多研究 1 项。</p>' +
        (state().ruleset >= 22 ? '<p><b>航道遭遇</b>　敌对舰队同日对向航行，先在途中交火。拦截者全灭或撤退后，幸存舰带伤抵达，继续面对星防。仍受阻的舰队返航。条约伙伴可交错通行。</p>' : '') +
        (state().ruleset >= 21 ? '<p><b>银心阵列</b>　最强对手达到 5 项后，满科技的国家改为争夺银心（0 号星系）。连续 3 天保持银心连通、至少 2 处晶脉运转，即获科技胜利。联邦成员可分头控制银心和晶脉。切换途径或条件中断后重新计时。</p>' : '') +
        '<p>双方同意结盟后组成一个联邦，共享视野、分别指挥、共同获胜。科技取两方较高值，成员变更后重新计时。联邦限两名成员，最后两国不能合并。</p>' +
        '<p>第 ' + state().deadline + ' 天结束仍未分出胜负则平局。</p>' :
      '<p>' +
      (ids.length === 2 || state().joint ? '单国' : '本局旧规则下，单国或正式联盟') +
      '连续 3 天控制至少 ' +
      (state().target || 17) +
      ' / ' +
      state().stars.length +
      ' 个星系即可称霸。失去全部领地即覆灭，最后存活者直接胜出。</p>' +
      (state().joint ? `<p>正式联盟成员不变满 ${state().joint.wait} 天后，连续 3 天合计控制至少 ${state().joint.target} / ${state().stars.length} 个星系（80% 向上取整）即可联合称霸。换成员重算盟龄，领土不足只重置连续天数。</p>` : '') +
      (state().deadline ? '<p>第 36 日仍未决出胜负，影响力最高的帝国胜出，并列则平局。每颗连通星系计 4 分，运转晶脉另加 4 分，每项分支科技计 2 分，每位有效伙伴计 3 分。</p>' :
        '<p>2200.02.01 起进入加时，连续 10 天无交火、领土和联盟变动、统治进展则平局。</p>') +
      (state().council ? '<p>以下条件任一保持 3 天也可获胜。科技需要六项分支并连通三颗星' + (state().deadline ? '，其中须有两处运转晶脉。每日限研究一项分支科技。晶脉每日额外产三晶，遭间谍破坏会停产三天' : '') + '。经济需要连通至少三分之一的星系、每日净收入合计达 100、库存合计达 500。</p>' + (state().ruleset>=2 ? '<p>外交胜利要求至少三国存续，本国未参战，有效伙伴覆盖开局其他帝国的三分之二且独占第一，连续保持三天。条约有效期内，近十天需有两天互换不同物品，双方每次至少交付八矿、八能、三晶之一，或星系、舰艇、蓝图。解约清零。议会仅决定政策。</p><p>舰队保障规模为六艘加每座连通星系三艘，航母科技再加四艘。超编加收维护费，连续两日缺能会退役部分超编舰。</p>' : '<p>旧版规则 · 至少三国存续时，连续三天获过半数推举者独胜。</p>') : '') +
      (state().ruleset>=6 ? '<p>经济胜利还需三座补给畅通、人口至少为 3 的贸易殖民地。每逢第 3、6、9 日等，补给畅通、民心不低于 50 的殖民地增加 1 人口。</p>':'')) +
      (state().ruleset >= 18 ? section('星系事件') +
        '<p>第 3 天起，点击星图标记查看事件。两天后按战后驻舰、殖民政策和期间的侦察记录，从上到下结算第一项符合的结果。星系易主时，除起义外的事件可由新领主接手一次。</p>' : '') +
      (state().ruleset >= 19 ? '<p>事件期间交火会受当地环境影响。交战前线还可能出现仅持续一天的战术机会。每场各国限触发一次，最多改变 2 点伤害。战斗时间轴上的金色标记可定位触发时刻。</p>' : '') +
      section('操作') +
      '<p>点击国家或星图国名，切换到该国视角并查看领导人。问号代表尚未侦察，暗色星系保留上次情报。点击眼睛可切回全知。</p>' +
      (!state().age && state().ruleset >= 20 ? '<p>首次接触按各国分别记录。发现对方领地、舰队，交火或收到对方通讯后，次日可对其定向外交。全体广播始终可用，收到的报价可当日接受。</p>' : '') +
      '<p>拖动平移，滚轮或双指缩放，右键拖动旋转。点击星系深入观察。</p><p>空格播放或暂停，方向键逐日查看，F 隐藏或显示界面，Esc 关闭面板或回到全景。右下角的跟随按钮可自动追踪战事。</p>' +
      section('对局时间') +
      '<p>星历从 2200.01.01 开始，每月 30 天，每年 12 个月。时间轴短柱表示当日交火场次，青色标出关键回合。从战报的「转折」可跳转到整局关键事件。拖动时间轴可回看，后台继续运行。暂停时，已开始的推理会继续完成。倍速只影响动画与回放。</p>' +
      section('战局规则') +
      (!state().age && state().ruleset >= 7 ? '<p>云端合并军令时，同一天完全相同的造舰或调动只执行一次。原始指令仍可在决策记录里查看。</p>' : '') +
      (state().ruleset >= 8 ? '<p>舰队从航道方向进场。突击包抄近射，集火优先高攻击目标，侦察绕行拉开射程，防御守距减伤，撤退在半血时返回相邻安全星系。每个交战日最多 64 步，未脱离战斗的舰艇次日从原位置继续。</p>' : '') +
      (!state().age && state().ruleset >= 5 ? '<p>第五项科技额外消耗 16 矿、12 能、18 晶，第六项额外消耗 24 矿、18 能、36 晶。</p><p>发现对方星系后可提出三日商约。首日即交割，双方每日生产后互换资源，各得 2 能奖励。无条约时同时签订互不侵犯。毁约、交战或库存不足会中断交割。</p>' : '') +
      (!state().age && state().ruleset >= 4 ? '<p>首次研究激光、导弹或护盾，分别获得突袭舰、长弓舰或重盾舰蓝图。每国只赠送一张。其余可通过研发、交易或窃取获得。</p>' : '') +
      (!state().age && state().deadline ? '<p>◆ 标记稀有晶脉。有限战争夺取目标后双方停战三天，也可以协商赔款、割地或附属。附属期四天，每日进贡矿能净产出的两成。</p>' : '') +
      (state().age ? '' : '<p>纯云端' + (state().deadline ? '质量优先与' : '') + '省量模式合并外交与军令，普通来信次日回复，收到正式报价可当日确认。其他模式先谈判再下令。现货经双方确认后交割。未来承诺由各国自行兑现。舰队每天沿一条航道移动，无条约的帝国相遇即交战。互不侵犯禁止入境，军事通行或秘密同盟允许借道。与首都断开补给的星系暂停生产。</p>')
  }
  const headingEl = $('heading').querySelector('h2')
  headingEl.textContent = title
  const glyph = {
    star: 'atlas',
    nation: 'shield',
    rank: 'rank',
    settlement: 'rank',
    log: 'book',
    mail: 'mail',
    archive: 'archive',
    atlas: 'chart',
  }[panel]
  if (glyph) headingEl.insertAdjacentHTML('afterbegin', icon(glyph))
  headingEl.title = title
  $('body').innerHTML = html
  if (panel === 'usage') {
    usageBar.bind($('body'))
    if (activeFilter) $('body').querySelector(`[data-um="${activeFilter}"]`)?.focus({preventScroll:true})
  } else {
    $('body').onpointerdown = null
    usageBar = usageHistory = null
  }
  if (panel === 'archive') fillHistoryCosts($('body'), 'starorbit', status.matches)
  if($('adjust-budget'))$('adjust-budget').onchange=async e=>{
    await control('budget',{targetTokens:+e.target.value})
    if(panel==='usage')drawPanel()
  }
  if (panel === 'thought' && $('counterplay')) bindCounterplay($('counterplay'),arg)
  if (panel === 'star') galaxy.syncSelection()
  for (const detail of expanded) {
    const target = $('body').querySelector(
      detail.dataset.seq ? 'details[data-seq="' + detail.dataset.seq + '"]' : 'details',
    )
    if (target) target.open = true
  }
  $('body').scrollTop = top
  syncActiveUi()
  transport()
}
for(const id of ['salvo-toggle','local-replay','salvo-time','salvo-prev','salvo-next']){
  $(id).addEventListener(id==='salvo-time'?'input':'click',transport)
}
async function toggle() {
  if(replay && galaxy.held){
    galaxy.playback(true)
    transport()
    return
  }
  if (replay) {
    replay = false
    galaxy.playback(false)
    refreshThoughts()
    transport()
    return
  }
  if (status.spectator || at < latest() || match().result || !live()) {
    if (at === latest() && !await go(0)) return
    galaxy.playback(true)
    replay = true
    stream = false
    transport()
    return
  }
  await control(status.running ? 'pause' : 'play')
}
function step(d) {
  replay = false
  if (d > 0 && at === latest() && live() && !match().result) {
    if (!status.spectator && !status.running && !status.busy) control('step')
    return
  }
  go(at + d, d > 0)
}
$('begin').onclick = () => {
  replay = false
  go(0)
}
$('back').onclick = () => step(-1)
$('play').onclick = toggle
$('next').onclick = () => step(1)
$('live').onclick = () => {
  replay = false
  go(latest())
}
bindScrub($('scrub'), turn => go(turn), () => { replay = false })
const controlsSpeed = () => !status.spectator && live() && stream && !match().result
bindSpeedMenu($('speed'), () => speed, (next) => {
  speed = next
  galaxy.setRate(speed)
  if (controlsSpeed()) control('speed', { speed })
  transport()
}, () => controlsSpeed() ? liveRates : replayRates)
$('up').onclick = () => galaxy.scroll(1.38)
$('down').onclick = () => galaxy.scroll(1 / 1.38)
$('map-tab').onclick = $('brand').onclick = $('home').onclick = () => {
  follow(false)
  close()
  galaxy.home()
}
$('follow').onclick = () => mode(auto?'wide':'auto')
$('local-back').onclick = () => { follow(false); close() }
$('local-in').onclick = () => galaxy.scroll(1.35)
$('local-out').onclick = () => galaxy.scroll(1/1.35)
$('close').onclick = () => {
  if (document.body.classList.contains('system-sheet')) document.body.classList.remove('system-sheet')
  else close()
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'pmFilter') {
    pmFilter = e.target.value
    renderProviderRows()
  }
})
document.addEventListener('change', (e) => {
  if (e.target.matches('#providers-modal [data-router-strategy]')) {
    providerRouting = e.target.value
    return saveProvider()
  }
  if (['count', 'width', 'era'].includes(e.target.id)) {
    const classic=selectedEra()==='classic'
    $('shape-field').hidden=classic
    $('pause-field').hidden=classic
    for(const opt of $('count').options) opt.disabled=classic && +opt.value>8
    if(classic && +$('count').value>8) $('count').value='8'
    const count=+$('count').value, width=+$('width').value
    if (e.target.id !== 'width') $('width').innerHTML = mapOptions(count, width)
    $('goal').textContent = mapGoal(count, width)
    seats.forEach((c, i) => {
      const field = $('model' + c)
      const btn = field?.parentElement.querySelector('.model-trigger')
      const off = i >= count
      field.disabled = field.parentElement.hidden = off
      if (btn) btn.disabled = off
    })
  }
  if (e.target.id === 'currentStyle') {
    const field = e.target
    field.disabled = true
    control('style', { style: field.value }).then((ok) => {
      field.disabled = false
      if (!ok) field.value = match().config.style || 'custom'
      else error(status.busy ? '已保存 · 下一日生效' : '本局推理模式已保存')
    })
  }
  if (e.target.dataset.opt && e.target.dataset.model) {
    const { opt, model } = e.target.dataset
    const rowOpts = modelOpts(model)
    rowOpts[opt] = opt === 'budget' ? +e.target.value : e.target.value
    if (opt === 'mode') renderProviderRows()
    saveProvider()
  }
  if (e.target.id === 'pair') {
    correspondents = e.target.value
    drawPanel()
  }
  if (e.target.dataset.layer) galaxy.params[e.target.dataset.layer] = e.target.checked
})
document.addEventListener('click', async (e) => {
  const routed = e.target.closest('#providers-modal [data-router-provider]')?.dataset.routerProvider
  if (routed && providerVendor === 'openrouter') {
    return editProviders(routed, modelOpts(routed, false).provider, provider => {
      modelOpts(routed).provider = provider
      renderProviderRows()
      saveProvider()
    })
  }
  const cappedModel = e.target.closest('#providers-modal [data-router-limit]')?.dataset.routerLimit
  if (cappedModel && providerVendor === 'openrouter') {
    return editLimits(cappedModel, modelOpts(cappedModel).max_price, limits => {
      modelOpts(cappedModel).max_price = limits
      renderProviderRows()
      saveProvider()
    })
  }
  if (e.target.id === 'providers-modal') {
    closeProvidersModal()
    return
  }
  const el = e.target.closest('[data-open],[data-act]')
  if (!el) return
  const act0 = el.dataset.act
  if (act0 === 'closeProvidersModal') {
    closeProvidersModal()
    return
  }
  if (!frames.length) return
  if (el.dataset.open) {
    if (el.dataset.open === panel) close()
    else open(el.dataset.open)
    return
  }
  const { act, key } = el.dataset
  if(act==='branch'){
    if(confirm('将第 '+key+' 天复制为独立存档，原局保留。新局暂停，继续后单独计量。') && await control('branch',{source:mid,turn:+key})){
      follow(false)
      close()
    }
    return
  }
  if(act==='conclude'){
    if(confirm('封存后只能回放或从历史分支继续，确认结束本局？') && await control('conclude',{turn:+key}))location.reload()
    return
  }
  if (act === 'research') {
    research.open(frame(), researchRoster(), colors, fog || key || '')
    return
  }
  if (act === 'pmVendor') {
    openProvidersModal(key)
    return
  }
  if (act === 'providersToNew') {
    $('secret')?.blur()
    await pmWrites.settled()
    if (!el.isConnected || pmWrites.error(providerVendor)) return
    closeProvidersModal()
    pmFromNew = true
    open('new')
    return
  }
  if (act === 'toggleModel') {
    if (providerEnabled.has(key)) providerEnabled.delete(key)
    else {
      providerEnabled.add(key)
      modelOpts(key)
    }
    renderProviderRows()
    saveProvider()
    return
  }
  if (act === 'testRow') {
    return manage('test', key)
  }
  if (act === 'toggleRail') {
    if (panel && window.innerWidth <= 1250) {
      close()
      setRailCollapsed(false, true)
    } else setRailCollapsed(!document.body.classList.contains('rail-collapsed'), true)
    return
  }
  if (act === 'switchSeatModel') {
    openModelPicker(key, 'seat')
    return
  }
  if (act === 'openModelPicker') {
    openModelPicker(key, 'new')
    return
  }
  if (act === 'providers') {
    openProvidersModal(lastProvider)
    return
  }
  if (act === 'pmRetry') return saveProvider()
  if (['remove', 'test', 'testEnabled', 'catalog'].includes(act)) return manage(act)
  if (act === 'usageHistory' && !fog) {
    usageFilters.reset()
    usageHistory = key === 'all' ? { matches:status.matches } : null
    drawPanel()
    const snapshot = usageHistory
    if (snapshot) {
      snapshot.data = await historySummaries('starorbit',snapshot.matches,match(),callRows)
      if (snapshot === usageHistory && panel === 'usage') drawPanel()
    }
    return
  }
  if (act === 'stats') {
    while (syncing) await new Promise((r) => setTimeout(r, 60))
    await sync(+key)
    open('usage')
  }
  if (act === 'pickTurn') {
    chosenTurn = +key === chosenTurn ? 0 : +key
    drawPanel()
  }
  if (act === 'scope') {
    scope = key
    drawPanel()
  }
  if (act === 'phase') {
    phase = key
    drawPanel()
  }
  if (act === 'seatCalls') {
    open('usage')
    scope = key
    drawPanel()
  }
  if (act === 'faultResume') {
    el.disabled = true
    const labelText = el.textContent
    el.textContent = '正在恢复…'
    const ok = await control('play')
    if (!ok) el.textContent = labelText
    renderFault()
    return
  }
  if (act === 'faultCalls') {
    open('usage')
    scope = ''
    phase = 'error'
    chosenTurn = 0
    drawPanel()
    return
  }
  if (act === 'faultSeat') {
    openModelPicker(key, 'seat')
    return
  }
  if (act === 'faultProviders') {
    openProvidersModal(lastProvider)
    return
  }
  if (act === 'thought') return open('thought', key)
  if (act === 'exportThoughts') {
    const entries = callRows
      .filter((r) => r.thought && (!usageBar?.include || usageBar.include(r)) && (!fog || fog === r.seat) && (!scope || scope === r.seat))
      .reverse()
      .map((r) => ({ ...r, date: stardate(r.turn), nation: label(r.seat) }))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' }),
    )
    link.download = 'StarOrbit-' + mid + '-thoughts.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    return
  }
  if (act === 'removeModel') {
    providerCatalog = providerCatalog.filter((m) => m !== key)
    providerEnabled.delete(key)
    delete preferences[key]
    renderProviderRows()
    saveProvider()
    return
  }
  if (act === 'addModel') {
    const inp = $('newModelInput')
    if (inp && inp.value.trim()) {
      addProviderModel(inp.value)
      inp.value = ''
      inp.focus()
    }
    return
  }
  if(act==='prior'){
    const [day,site]=key.split(':').map(Number)
    replay=false
    follow(false)
    if (!await go(day)) return
    galaxy.follow({at:site},null)
    return
  }
  if (act === 'diplomacy') {
    galaxy.params.diplomacy = !galaxy.params.diplomacy
    soundView(panel, galaxy.params.diplomacy)
    document.body.classList.toggle('political',galaxy.params.diplomacy)
    renderLegend()
    return
  }
  if (act === 'nation' || act === 'intel') {
    const switchView = act === 'nation' && el.closest('#nations, .realm') && key !== fog
    if (switchView) changeView(key)
    if (panel === 'nation' && arg === key) close()
    else open('nation', key)
    return
  }
  if (act === 'bodyFocus') {
    document.body.classList.remove('system-sheet')
    galaxy.pinBody(+key)
    return
  }
  if (act === 'star') {
    document.body.classList.remove('system-sheet')
    follow(false)
    open('star', +key)
  }
  if (act === 'fog') {
    changeView(key)
    return
  }
  if (act === 'rankSort') {
    rankSort = key
    drawPanel()
    return
  }
  if (act === 'conversation') {
    conversation = key
    filter = 'mail'
    drawPanel()
    $('body').scrollTop = 0
    return
  }
  if (act === 'filter') {
    conversation = ''
    filter = key
    drawPanel()
    $('body').scrollTop = 0
    if (filter==='story') revealChapter()
  }
  if (act === 'news') {
    if (/^-?\d+$/.test(key)) {
      follow(false)
      const fight = state().events.some(e=>e.kind==='battle' && e.at===+key && visible(state(),e))
      open('star', +key, fight?'fleet':'orbit')
    } else open(diplomatic.includes(key) ? 'mail' : 'log')
  }
  if (act === 'story' || act === 'account') {
    const [day,seat]=key.split(':')
    follow(false)
    replay=false
    if (!await go(+day,true)) return
    if (act === 'account' && (!fog || seat===fog)) open('thought',seat)
    else if (innerWidth<=800) close()
    else revealChapter()
    return
  }
  if (act === 'event') {
    const [t, i, kind] = key.split(':')
    follow(false)
    replay = false
    close()
    if (!await go(+t, true)) return
    if (i !== '') open('star', +i, kind === 'battle' ? 'fleet' : kind === 'anomaly' ? 'incident' : 'orbit')
  }
  if (act === 'new') open('new')
  if (act === 'start' || act === 'demo') {
    if (loading) return
    const seed = Number($('seed').value),
      models = Object.fromEntries(newIds().map((c) => [c, $('model' + c).value]))
    if (!Number.isInteger(seed) || seed <= 0 || seed > 2147483647) {
      error('请输入有效的星图种子')
      return
    }
    loading = true
    el.setAttribute('aria-busy', 'true')
    transport()
    if (
      await control('new', {
        seed,
        config: act === 'demo' ? { demo: true, civilizations: selectedEra() !== 'classic' } : {
          civilizations: selectedEra() !== 'classic',
          mode: selectedEra(),shape: $('shape').value,
          pauseAt: +$('pause-at').value || undefined,
          ...(+$('width').value>16 ? {size:+$('width').value}:{}),
          models,
          style: $('gameStyle').value,
          targetTokens: +$('targetTokens').value,
          parallel: +$('parallel').value,
          width: +$('width').value>16 ? Math.floor((+$('width').value-1)/newIds().length) : +$('width').value,
          limit: +$('limit').value,
        },
      })
    ) {
      close()
      draft = null
    }
    loading = false
    el.removeAttribute('aria-busy')
    transport()
  }
  if (act === 'replay') {
    location.href = replayLink('starorbit', +key)
    return
  }
  if (act === 'watch') {
    if (replayId !== null) {
      location.href = localPath('/games/starorbit?match=' + Number(key))
      return
    }
    while (syncing) await new Promise((r) => setTimeout(r, 60))
    await sync(+key)
    close()
    replay = false
    go(latest())
  }
  if (act === 'resume') {
    if (await control('resume', { target: +key })) {
      close()
      go(latest())
    }
  }
})
window.addEventListener('keydown', (e) => {
  if (research.active) return
  const target = e.target instanceof Element ? e.target : document.body
  const pmOpen = $('providers-modal') && !$('providers-modal').hidden
  const pickerOpen = $('model-modal') && !$('model-modal').hidden
  if (pmOpen || pickerOpen) {
    // 弹窗打开期间屏蔽全局 Space 播放/暂停与方向键逐日，避免误触发云端请求
    if (pmOpen && target.id === 'secret' && e.key === 'Enter') {
      e.preventDefault()
      target.blur()
      return
    }
    if (pmOpen && target.id === 'newModelInput' && e.key === 'Enter') {
      e.preventDefault()
      if (target.value.trim()) {
        addProviderModel(target.value)
        target.value = ''
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (pmOpen) closeProvidersModal()
      else modelPicker.close()
    }
    return
  }
  if (target.matches('input,select,textarea')) return
  if (e.code === 'KeyF' && !e.repeat && !e.metaKey && !e.altKey && !e.ctrlKey && (!panel || panel==='star')) {
    toggleInterface()
    return
  }
  if (e.key === 'Escape') {
    if (document.body.classList.contains('immersive')) return toggleInterface()
    if (cameraToggle.ariaExpanded === 'true' && cameraToggle.offsetWidth) {
      cameraToggle.ariaExpanded = 'false'
      cameraToggle.focus()
      return
    }
    if (panel) close()
    else $('home').click()
    return
  }
  if (!frames.length) return
  // 焦点在按钮上时，让 Space 走按钮自身的原生点击行为
  if (e.code === 'Space' && target.closest('button')) return
  if (e.code === 'Space') {
    e.preventDefault()
    toggle()
  }
  if (e.key === 'ArrowLeft') step(-1)
  if (e.key === 'ArrowRight') step(1)
})
setInterval(() => {
  if (!replay || seeking) return
  bufferNext()
  if (galaxy.elapsed < duration() || galaxy.pending) {
    refreshThoughts()
    return
  }
  if (at < latest()) go(at + 1, true)
  else {
    replay = false
    refreshThoughts()
    transport()
  }
}, 100)
const query = new URLSearchParams(location.search)
follow(true)
function fitMapRail() {
  let collapsed = compactMap.matches
  try {
    collapsed ||= localStorage.getItem('starorbit.railCollapsed') === '1'
  } catch {}
  setRailCollapsed(collapsed)
}
fitMapRail()
compactMap.addEventListener('change', fitMapRail)
await sync(Number(query.get('match')) || undefined)
if (frame() && query.has('usage')) open('usage')
if (frame() && query.has('new') && !status.spectator) open('new')
if (query.has('providers') && status?.profiles && !status.spectator)
  openProvidersModal(
    Object.hasOwn(status.profiles, query.get('providers')) ? query.get('providers') : 'tencent',
  )
if (frame() && (query.has('turn') || query.has('replay'))) {
  if(query.has('mode')) mode(query.get('mode'))
  if(query.has('follow')) follow(true)
  const t = Math.trunc(Number(query.get('turn'))) || 0
  await go(t, true)
  if (query.has('battle')) {
    const fight =
      state().events.find((e) => e.kind === 'battle' && visible(state(), e))
    if (fight) open('star', fight.at, 'fleet')
  }
  if (query.has('replay') && replayPaused) galaxy.playback(false)
  if (query.has('replay') && !replayPaused && at < latest()) {
    replay = true
    stream = false
    transport()
  }
}
if(frame() && query.has('story')) {
  open('log')
  filter='story'
  drawPanel()
  revealChapter()
}
if(frame() && ids.includes(query.get('nation'))) open('nation',query.get('nation'))
if (frame() && query.has('decision')) {
  const seat = ids.find(c => empireName(c) === query.get('decision'))
  if (seat && (!fog || fog === seat)) open('thought',seat)
  if (query.has('whatif') && $('counterplay')) $('counterplay').open = true
}
if (frame() && query.has('star')) {
  const star = query.get('star')
  const x = state().stars.find((x) => x.name === (starAliases[star] || star))
  if (x) open('star', x.id, query.get('view') === 'fleet' ? 'fleet' : 'orbit')
  else open('atlas')
}
setInterval(() => {
  const interval = status && !status.running && match()?.result ? 10000 : 1200
  if (!document.hidden && replayId === null && !syncing && !loading && (status?.busy || performance.now() - lastSync > interval)) {
    lastSync = performance.now()
    sync()
  }
}, 250)
let lastSync = performance.now()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) lastSync = -Infinity
})
