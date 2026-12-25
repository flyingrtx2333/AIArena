import { metrics, leaderboard, recap, seasons } from './reports.js'
import { createGalaxy, colors, spectra } from './galaxy.js'
import { BRAND_SVGS, matchModelBrand, brandSvg } from './logos.js'
const $ = (id) => document.getElementById(id)
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  )
const icons = {
  sidebar: 'M3 4H21V20H3Z M9 4V20',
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
  prev: 'M18 4L5 12L18 20Z',
  next: 'M6 4L19 12L6 20Z',
  first: 'M20 5L8 12L20 19Z M4 4V20H6V4Z',
  last: 'M4 5L16 12L4 19Z M18 4V20H20V4Z',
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
  const n = nations()[c] || {}
  const key = match()?.config?.models?.[c] || n.prefix || ''
  const slug = matchModelBrand(key) || (n.brand && BRAND_SVGS[n.brand] ? n.brand : '')
  if (slug && BRAND_SVGS[slug]) return brandSvg(slug, 'seal')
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
  mail: '私信',
  broadcast: '公告',
  offer: '提案',
  trade: '交割',
  cede: '割让',
  pact: '条约',
  war: '宣战',
  move: '调动',
  claim: '占领',
  tech: '研究',
  build: '建造',
  battle: '战斗',
  fall: '覆灭',
  scan: '侦察',
  invalid: '未执行',
  core: '银心',
  extra: '加时',
  end: '终局',
}
const diplomatic = ['mail', 'broadcast', 'offer', 'trade', 'cede', 'pact', 'war']
let status,
  mid,
  frames = [],
  at = 0,
  fog = '',
  panel = '',
  arg = '',
  filter = '',
  stream = true,
  replay = false,
  auto = false,
  speed = 1
let correspondents = '',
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
const label = (c) => (c ? c + ' · ' + nations()[c].name : '中立')
const color = (c) => colors[c] || '#cfdae7'
const stats = (s, c) => s.stars.filter((x) => x.owner === c).length
const visible = (s, e) => {
  if (!fog) return true
  if (e.private) return e.private.includes(fog)
  return (
    ['war', 'fall', 'pact', 'extra', 'end', 'broadcast', 'core'].includes(e.kind) ||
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
  (i) => {
    follow(false)
    galaxy.focus(i, 4.8)
    open('star', i)
  },
  () => follow(false),
)
function follow(v) {
  auto = v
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
  const seatMatch = String(raw).match(/(?:^|[\s·])([A-H])(?=$|[\s·,，:：])/)
  const seat = seatMatch && seatsIds.includes(seatMatch[1]) ? seatMatch[1] : ''
  let text = String(raw)
    .replace(/[a-z0-9-]+\|/gi, '')
    .replace(/^(?:上次)?推理(?:暂停|中断)\s*·\s*/, '')
  if (seat) {
    const name = empireName(seat)
    text = text.replace(
      new RegExp(`(^|[\\s·])(?:${seat})(?=$|[\\s·,，:：])`),
      (_, pre) => `${pre}${name}(${seat})`,
    )
  }
  const m = match()
  const finished = m?.result
  const actBtns = []
  if (!status.spectator && !finished) {
    const busy = !!status.busy
    actBtns.push(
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
    (status.spectator ? '<div class="fault-sub">局域网只读观战 · 请从 Tailscale 控制台恢复</div>' : '')
  if (html !== lastFaultHtml) {
    el.innerHTML = html
    lastFaultHtml = html
  }
  el.hidden = false
}
async function request(url, body) {
  const r = await fetch(
    '/api/' + url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '读取失败')
  return data
}
async function sync(target) {
  if (syncing) return
  syncing = true
  try {
    const data = await request('status')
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
      close()
      callRows = []
      callCount = -1
      mid = desired
      frames = []
      at = 0
      stream = true
      replay = false
      fog = ''
      speed = data.speed
      galaxy.setRate(speed)
      galaxy.home()
    }
    const changed = status?.matches.find((v) => v.id === desired)?.usage?.count !== m.usage?.count
    const updating = Object.keys(data.streams || {}).length || Object.keys(status?.streams || {}).length
    status = data
    if (callCount !== m.usage?.count) await fetchCalls()
    const first = frames.length
    for (let i = first; i <= m.latest; i += 6) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(6, m.latest - i + 1) }, (_, j) =>
          request('frame?id=' + mid + '&turn=' + (i + j)),
        ),
      )
      frames.push(...batch)
    }
    if (live() && data.opening && frames.length === 1) {
      for (const [c, fields] of Object.entries(data.opening))
        Object.assign(frames[0].state.nations[c], fields)
    }
    if (changed && first === frames.length && (data.opening || panel === 'nation')) render(false)
    if (first !== frames.length && stream) at = latest()
    if (first !== frames.length && (first === 0 || stream || panel === 'archive'))
      render(first !== 0 && stream)
    transport()
    if (updating && live() && stream && !replay) refreshThoughts()
    renderFault()
  } catch (e) {
    error('观测台 · ' + e.message)
  } finally {
    syncing = false
  }
}
async function control(actionName, more = {}) {
  if (status.spectator) {
    error('局域网只开放观战，请通过 Tailscale 使用 macmini:8770 控制对局')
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
const cleanModel = (s) => {
  const last = (s || '').split('/').pop()
  const i = last.indexOf(':')
  if (i > 0) {
    const after = last.slice(i + 1)
    if (after && !/^\d/.test(after)) return after
  }
  return last
}
const seatModelName = (c) => {
  const models = match()?.config?.models || {}
  const key = models[c]
  if (!key) return cleanModel(nations()[c]?.prefix || '')
  return key === 'local'
    ? 'Qwen3 1.7B'
    : cleanModel(key.split('|')[1] || match()?.config?.versions?.[c] || key)
}
const seatModelLabel = (c) => {
  const name = seatModelName(c)
  const list = Object.keys(nations())
  const group = list.filter((k) => seatModelName(k) === name)
  return name + (group.length > 1 ? '-' + (group.indexOf(c) + 1) : '')
}
const empireName = (c, n = nations()) => {
  const k = n[c]
  if (!k) return c
  return (
    k.nick ||
    (k.prefix
      ? k.prefix
          .split('/')
          .pop()
          .replace(/^[^:\s]+:/, '')
      : k.name)
  )
}
const formatPairs = (list, n = nations()) =>
  (list || [])
    .map((p) => (p.length >= 2 ? empireName(p[0], n) + ' — ' + empireName(p[1], n) : p))
    .join(' · ') || '无'
const setRailCollapsed = (collapsed, persist = false) => {
  document.body.classList.toggle('rail-collapsed', collapsed)
  const rt = $('rail-toggle')
  if (rt) rt.setAttribute('aria-pressed', String(!collapsed))
  if (persist && window.innerWidth > 800) {
    try {
      localStorage.setItem('starorbit.railCollapsed', collapsed ? '1' : '0')
    } catch {}
  }
}
const syncActiveUi = () => {
  document.querySelectorAll('header #nav [data-open], #fresh').forEach((btn) => {
    btn.classList.toggle('active', !!panel && btn.dataset.open === panel)
  })
  document.querySelectorAll('#nations .empire-card[data-seat]').forEach((card) => {
    card.classList.toggle(
      'selected',
      (panel === 'nation' || panel === 'thought') && arg === card.dataset.seat,
    )
  })
}
const resolveNames = (text, n = nations()) => {
  if (!text) return ''
  const keys = Object.keys(n)
  if (!keys.length) return text
  const re = new RegExp(`(?<![A-Za-z0-9_])(${keys.join('|')})(?=[\\s·、，。；：→/与和的]|$)`, 'g')
  return text.replace(re, (m) => empireName(m, n))
}
function displayEvent(e) {
  const t = e.text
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
      return na + ' 的' + what(u) + ' ⇄ ' + nb + ' 的' + what(v)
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
      ' 艘'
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
    playing = replay || (onAir && status.running)
  $('turn').textContent = stardate(at)
  $('state').textContent =
    !stream || !live()
      ? '回放'
      : state().result
        ? '已结束'
        : status.error
          ? '推理中断'
          : status.busy
            ? status.running
              ? status.phase
              : '等待在途请求'
            : playing
              ? '运行中'
              : '已暂停'
  if (at >= 30) $('state').textContent += ' · 加时'
  $('scrub').setAttribute('aria-valuetext', stardate(at))
  $('scrub').title = stardate(at) + ' / ' + stardate(latest())
  $('play').innerHTML = icon(playing ? 'pause' : 'play')
  $('play').title = playing ? '暂停' : at === latest() && match().result ? '重播' : '播放'
  $('play').setAttribute('aria-label', $('play').title)
  $('speed').textContent = speed + '×'
  $('play').disabled = onAir && status.busy && !status.running
  $('next').disabled = at === latest() && (!live() || !!match().result || status.busy || status.running)
  $('back').disabled = $('begin').disabled = at === 0
  $('scrub').max = latest()
  $('scrub').value = at
  if (panel === 'new' && $('startGame'))
    $('startGame').disabled = loading || !Object.keys(status.models).length
}
const rank = (e) =>
  [
    'end',
    'fall',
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
function render(animate = true) {
  if (!frames.length) return
  const s = state(),
    n = s.nations,
    events = s.events.filter((e) => visible(s, e))
  ids = Object.keys(n)
  document.body.classList.toggle('crowded', ids.length >= 6)
  const identities = Object.fromEntries(
    ids.map((c) => {
      const prefix = seatModelLabel(c) || cleanModel(n[c].prefix || '')
      return [c, { prefix, nick: n[c].nick || (n[c].prefix ? '待命' : n[c].name), crest: crest(c) }]
    }),
  )
  galaxy.load({ ...frame(), visible: events, identities }, fog, animate)
  if (auto && animate) {
    const focus = events.find((e) => e.kind === 'battle') || events.find((e) => e.kind === 'claim')
    if (focus) galaxy.focus(focus.at, 3)
  }
  const rt = $('rail-title')
  if (rt) rt.textContent = '参战帝国  /  ' + ids.length + '　·　' + s.stars.length + ' 星系'
  $('nations').innerHTML = ids
    .map((c) => {
      const count =
        !fog || fog === c
          ? stats(s, c)
          : Object.values(n[fog].known).filter((k) => k.owner === c && k.turn === s.turn).length
      const liveModel = seatModelName(c)
      return (
        '<div class="empire-card ' +
        (n[c].dead ? 'dead' : '') +
        '" data-seat="' +
        c +
        '" style="--c:' +
        color(c) +
        '"><button data-act="nation" data-key="' +
        c +
        '" title="' +
        esc(label(c)) +
        ' · ' +
        (fog && fog !== c ? '可见' : '控制') +
        '星系" class="country">' +
        crest(c) +
        '<span class="identityName"><small><i>' +
        c +
        '</i>' +
        esc(liveModel) +
        '</small><strong>' +
        esc(n[c].nick || (n[c].prefix ? '待命' : n[c].name)) +
        '</strong></span>' +
        '<b title="控制星系">' +
        (n[c].dead ? '—' : count) +
        '</b>' +
        (!fog || fog === c
          ? '<span class="force" title="舰艇数">' +
            '<svg viewBox="0 0 16 16"><path d="M1 14 8 1l7 13-7-3z"/></svg>' +
            s.ships.filter((ship) => ship.of === c).length +
            '</span>'
          : '') +
        '</button><div class="rail-thought" data-seat-thought="' +
        c +
        '"></div></div>'
      )
    })
    .join('')
  const fights = events.filter((e) => e.kind === 'battle')
  const movements = events.filter((e) => e.kind === 'move')
  const front = [...fights, ...movements]
    .filter((e, i, all) => all.findIndex((a) => a.at === e.at) === i)
    .slice(0, 4)
  $('front').innerHTML = front.length
    ? '<div class="front-head">前线动态<button data-open="log">战报 ›</button></div>' +
      front
        .map((e) => {
          const clash = e.kind === 'battle'
          const ships = clash ? Object.values(e.forces).reduce((a, b) => a + b, 0) : e.num
          return (
            '<button class="contact" data-act="news" data-key="' +
            e.at +
            '" title="' +
            esc(displayEvent(e)) +
            '"><span class="' +
            (clash ? 'clash' : 'advance') +
            '">' +
            (clash ? '交火' : '调动') +
            '</span><strong>' +
            esc(e.at === 0 && s.core ? '银心' : s.stars[e.at].name) +
            '</strong><b>' +
            ships +
            ' 艘</b></button>'
          )
        })
        .join('')
    : ''
  showThoughts()
  $('vision').innerHTML =
    icon('eye') + esc(fog ? fog + ' · ' + (n[fog].nick || n[fog].name) : '全知视角')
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
          stardate(e.turn) +
          '</small><span>' +
          esc(displayEvent(e)) +
          '</span></button>',
      )
      .join('') ||
    '<button class="news" style="--c:#8de7fa" data-open="rules"><span>银河纪元 · ' +
      ids.length +
      ' 国启航</span></button>'
  const victory = s.result
  $('result').title = !victory && s.core ? '独占中央黑洞 3 天获胜' : ''
  $('result').hidden = !victory && !s.core && !Object.keys(s.streak).length
  $('result').textContent = victory
    ? ([...(victory.winners || '')].map((c) => empireName(c, n)).join(' × ') || '平局') +
      ' · ' +
      victory.reason
    : Object.entries(s.streak)
        .map(([k, v]) => empireName(k, n) + '　统治 ' + v + ' / 3 天')
        .join('　')
  if (!victory && s.core) {
    const { holder, days } = s.core
    const goal = holder
      ? empireName(holder, n) + ' 独占银心　' + '◆'.repeat(days) + '◇'.repeat(3 - days) + '　还需 ' + (3 - days) + ' 天'
      : (s.events.some(e => e.kind === 'core') ? '控制中断' : '银心争夺') + '　◇ ◇ ◇'
    $('result').textContent = [goal, $('result').textContent].filter(Boolean).join('　｜　')
  }
  if (panel && !['new', 'providers', 'rules', 'layers'].includes(panel)) drawPanel()
  syncActiveUi()
  renderLegend()
  transport()
}
function go(turn, animate = false) {
  at = Math.max(0, Math.min(turn, latest()))
  stream = at === latest() && live()
  render(animate)
}
function close() {
  if ($('secret')) $('secret').value = ''
  closeModelPicker()
  panel = ''
  $('drawer').hidden = true
  document.body.classList.remove('open')
  syncActiveUi()
}
function open(name, value) {
  if (!frames.length) return
  if (name === 'providers') {
    openProvidersModal(value || lastProvider)
    return
  }
  if (name === 'new' && panel !== 'providers' && !pmFromNew) draft = null
  if (name === 'new') pmFromNew = false
  if (name === 'usage') {
    scope = fog || ''
    phase = ''
    chosenTurn = 0
  }
  panel = name
  arg = value
  filter = ''
  correspondents = ''
  $('drawer').hidden = false
  document.body.classList.add('open')
  drawPanel()
  syncActiveUi()
  $('body').scrollTop = 0
}
function eventPanel(mail) {
  const events = history().filter((e) => !mail || diplomatic.includes(e.kind))
  let html = mail || filter ? '' : recap(events, row, action, stardate)
  if (mail) {
    html +=
      row('正式联盟', formatPairs(state().allies)) + row('交战', formatPairs(state().wars))
    html +=
      '<label class="row">通信双方<select id="pair"><option value="">所有国家</option>' +
      ids
        .flatMap((a, i) => ids.slice(i + 1).map((b) => a + b))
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
  const filters = mail
    ? { '': '全部', mail: '密谈', offer: '提案', trade: '交割', pact: '条约' }
    : { '': '全部', battle: '战斗', move: '调动', claim: '领土', build: '建设', invalid: '未执行' }
  html +=
    '<div class="tabs">' +
    Object.entries(filters)
      .map(([k, v]) => action('filter', v, k, k === filter ? 'active' : ''))
      .join('') +
    '</div>'
  const list = events
    .filter((e) => !filter || e.kind === filter || (filter === 'build' && e.kind === 'tech'))
    .filter((e) => {
      if (!mail || !correspondents) return true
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
          (e.at ?? '') +
          '"><b style="--c:' +
          color(e.c) +
          '">' +
          stardate(e.turn) +
          '　' +
          esc(names[e.kind] || e.kind) +
          '　' +
          esc(e.c) +
          (e.kind === 'trade' ? '　#' + esc(e.offer) : '') +
          '</b><span>' +
          esc(displayEvent(e)) +
          '</span></button>',
      )
      .join('') || info('当前没有记录'))
  )
}
function empire(c) {
  const s = state(),
    n = nations()[c],
    t = frame().trace[c]
  if (fog && c !== fog) {
    const list = Object.entries(nations()[fog].known).filter(([i, x]) => x.owner === c)
    return (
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
  let html =
    (n.paint
      ? '<div class="row identity" style="--c:' +
        color(c) +
        '">' +
        crest(c) +
        '<span>' +
        esc(n.paint) +
        ' · ' +
        esc(n.logo) +
        '</span>' +
        (n.defaults?.length ? '<i>系统补选 ' + esc(n.defaults.join('、')) + '</i>' : '') +
        '</div>'
      : '') +
    '<div class="seat-model-row"><div class="seat-model-info" title="' +
    esc(match().config.versions?.[c] || status.models[seatKey] || seatKey) +
    '">' +
    modelLogo(seatKey, seatModel.provider) +
    '<span class="seat-model-name">' +
    esc(seatModel.model) +
    '</span>' +
    sourceTagHTML(seatKey, 'seat-src') +
    '</div>' +
    (canSwitch
      ? '<button type="button" class="seat-switch-btn" data-act="switchSeatModel" data-key="' +
        c +
        '">切换模型</button>'
      : '') +
    '</div>' +
    row('星系 / 舰艇', stats(s, c) + ' / ' + s.ships.filter((x) => x.of === c).length, c) +
    row('矿 / 能 / 晶', n.bank.join(' / ')) +
    row('当日净产出', n.income.join(' / ')) +
    row(
      '联盟',
      s.allies
        .filter((k) => k.includes(c))
        .map((k) => empireName(k.replace(c, ''), s.nations))
        .join(' · ') || '无',
    ) +
    (failure
      ? info(status.error) +
        (canSwitch
          ? '<button type="button" class="primary" data-act="switchSeatModel" data-key="' +
            c +
            '">切换此帝国模型</button>'
          : '') +
        action('providers', '模型总设置', '', 'row')
      : '') +
    (live() && status.opening ? info('外交已保存，尚未完成军令结算。') : '') +
    section('战略目标') +
    '<p>' +
    esc(n.plan || '等待首次决策') +
    '</p>'
  if (t) {
    if (t.preflight) html += row('军令预检', t.repaired ? '修订通过' : '修订未通过，保留原令') + info(t.preflight)
    if (t.action?.quick) html += row('推理方式', 'AI 自选快决')
    if (t.executed) html += row('执行预令', stardate(t.executed) + ' · 无调用')
    if (t.wake) html += row('重新决策', t.wake)
    if (n.standing) {
      html += section('后续计划')
      if (t.alert) html += row('次日重议', t.alert)
      else {
        n.standing.days.forEach((orders, i) => {
          html += row(stardate(s.turn + i + 1), orders.join(' · '))
        })
        if (n.standing.conditions.length) html += row('重议条件', n.standing.conditions.join(' / '))
      }
    }
    html += section('当日军令') + '<pre>' + esc(t.orders.join('\n') || '无') + '</pre>'
    if (!t.executed)
      html +=
        '<details><summary>查看模型原始输出</summary>' +
        ['joint', 'confirm', 'talk', 'action', 'retry']
          .filter((k) => t[k])
          .map((k) => section(phases[k]) + '<pre>' + esc(t[k].text) + '</pre>')
          .join('') +
        '</details>'
  }
  return (
    html +
    section('蓝图 · 攻 / 防 / 速 / 射程 / 侦测') +
    tech.map(([k, v]) => row(k, v.join(' / '), c)).join('') +
    (n.history ? section('帝国纪事') +
      row('交战 / 损舰', n.history.battles + ' / ' + n.history.lost) +
      Object.entries(n.history.contacts).map(([peer, counts]) =>
        row(empireName(peer, s.nations), Object.entries(counts).map(([k, v]) => k + ' ' + v).join(' · '), peer)).join('') +
      n.history.goals.map(([day, goal]) => row(stardate(day), goal)).join('') : '') +
    section('领地') +
    '<div class="tabs">' +
    s.stars
      .filter((x) => x.owner === c)
      .map((x) => action('star', x.name, x.id))
      .join('') +
    '</div>' +
    section('模型消耗 · 整局') +
    row('输入 / 输出 Token', (usage.input ?? '—') + ' / ' + (usage.output ?? '—')) +
    row('累计请求 / 失败', (usage.count || 0) + ' / ' + (usage.failed || 0)) +
    (usage.missing ? info(usage.missing + ' 次调用未返回完整用量，合计仅含已知值。') : '') +
    action('seatCalls', '查看调用记录', c, 'row') +
    section('近期记忆') +
    n.report
      .slice()
      .reverse()
      .map((t) => info(t.replace(/^(\d+) /, (_, d) => stardate(+d) + ' ')))
      .join('')
  )
}
function atlas() {
  const stars = state().stars
  const types = [...new Set(stars.map((x) => x.kind).filter(Boolean))]
  const landmarks = ['太阳系', '天津四', '人马座 A*']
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
function system(i) {
  const s = state(),
    x = s.stars[i],
    k = fog ? nations()[fog].known[i] : x
  let html =
    row('星系编号', 'S-' + String(i).padStart(2, '0')) +
    (x.kind ? row('天体类型', x.kind) : '') +
    (x.name === '太阳系'
      ? row('行星', '水星 · 金星 · 地球 · 火星 · 木星 · 土星 · 天王星 · 海王星')
      : '') +
    row('产出 · 矿 / 能 / 晶', x.prod.join(' / ')) +
    section('相邻航道') +
    '<div class="tabs">' +
    [...new Set(x.links)].map((j) => action('star', s.stars[j].name, j)).join('') +
    '</div>'
  if (!k) return html + info('尚未侦察')
  const c = k.owner
  html += row('归属', label(c), c) + row('防御', k.guard)
  if (fog) html += row('上次确认', stardate(k.turn) + (k.source ? ' · 来自 ' + k.source : ''))
  if (!fog || c === fog) {
    if (c) html += row('补给', x.linked ? '畅通' : '中断', c)
    html +=
      section('设施') +
      (x.works.map((v) => row(v.name, v.stats.join(' / '), c)).join('') || info('没有设施'))
  } else html += row('设施数量', k.works)
  html += section('驻留舰队')
  if (fog && k.turn !== s.turn)
    return (
      html +
      Object.entries(k.ships)
        .map(([a, v]) => row(label(a), v + ' 艘', a))
        .join('')
    )
  return (
    html +
    (s.ships
      .filter((f) => f.at === i)
      .map((f) =>
        row(f.of + ' · ' + f.name + ' #' + f.id, '耐久 ' + f.hp + '/' + (6 + 3 * f.stats[1]), f.of),
      )
      .join('') || info('暂无驻军'))
  )
}
let callRows = [],
  callCount = -1,
  scope = '',
  phase = '',
  chosenTurn = 0
const fmt = (v) => Number(v || 0).toLocaleString('en-US')
const phases = { joint: '联合决策', confirm: '确认报价', talk: '外交', action: '军令', retry: '纠错' }
async function fetchCalls() {
  const id = mid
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
    error(e.message)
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
      const now = start + (end - start) * Math.min(1, ((performance.now() - last) * speed) / 5000)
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
      if ((m = line.match(/^进\s+(\d+)\s+(\d+)\s+(\d+)$/)))
        return { tag: '调动', text: `${starName(m[1])} → ${starName(m[2])} ×${m[3]}`, cls: 'cmd-move' }
      if ((m = line.match(/^造\s+(\d+)\s+(\d+)$/)))
        return { tag: '建造', text: `${starName(m[1])} +${m[2]}舰`, cls: 'cmd-build' }
      if ((m = line.match(/^探\s+(\d+)$/)))
        return { tag: '侦察', text: starName(m[1]), cls: 'cmd-scan' }
      if ((m = line.match(/^建\s+(\d+)\s+(.+)$/)))
        return { tag: '设施', text: `${starName(m[1])} ${m[2]}`, cls: 'cmd-build' }
      if ((m = line.match(/^研\s+(.+)$/)))
        return { tag: '研发', text: m[1], cls: 'cmd-tech' }
      if ((m = line.match(/^信\s+全\s+(.+)$/)))
        return { tag: '公告', text: m[1], cls: 'cmd-comm' }
      if ((m = line.match(/^信\s+([A-H])\s+(.+)$/)))
        return { tag: '密信', text: `→ ${empireName(m[1])}: ${m[2]}`, cls: 'cmd-comm' }
      if ((m = line.match(/^报\s+(.+)$/)))
        return { tag: '提案', text: resolveNames(m[1]), cls: 'cmd-diplo' }
      if ((m = line.match(/^收\s+(.+)$/)))
        return { tag: '接受', text: '#' + m[1], cls: 'cmd-ok' }
      if ((m = line.match(/^拒\s+(.+)$/)))
        return { tag: '拒绝', text: '#' + m[1], cls: 'cmd-war' }
      if ((m = line.match(/^盟\s+([A-H])$/)))
        return { tag: '结盟', text: empireName(m[1]), cls: 'cmd-ok' }
      if ((m = line.match(/^战\s+([A-H])$/)))
        return { tag: '宣战', text: empireName(m[1]), cls: 'cmd-war' }
      if ((m = line.match(/^国名\s+(\S+)/)))
        return { tag: '建国', text: m[1], cls: 'cmd-gold' }
      if ((m = line.match(/^计划\s+(.+)$/)))
        return { tag: '战略', text: m[1], cls: 'cmd-plan' }
      if (line === '快决')
        return { tag: '快决', text: '跳过细算直接决策', cls: 'cmd-plan' }
      if (line === '待')
        return { tag: '待命', text: '本回合待命', cls: 'cmd-idle' }
      return { tag: '指令', text: resolveNames(line), cls: 'cmd-idle' }
    })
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
  document.querySelectorAll('#nations .rail-thought[data-seat-thought]').forEach((slot) => {
    const c = slot.dataset.seatThought
    const r = seatThoughts(c)[0]
    if (!r) {
      slot.innerHTML = ''
      return
    }
    const cls = r.active ? 'live' : r.failed ? 'err' : 'done'
    const badge = r.active
      ? `<span class="rt-state is-live">${rtIcons.spin}思考中</span>`
      : r.failed
        ? `<span class="rt-state is-err">${rtIcons.err}中断</span>`
        : `<span class="rt-state is-done">${rtIcons.done}已完成</span>`
    const sec =
      typeof r.seconds === 'number' && !r.active
        ? `<span class="rt-sec">${r.seconds.toFixed(1)}s</span>`
        : ''
    let body = ''
    if (r.active) {
      body = `<span class="rt-text">${esc((r.thought || '').slice(-96))}</span>`
    } else if (r.failed) {
      body = `<span class="rt-text is-err">${esc(r.failed)}</span>`
    } else {
      const cmdsHtml = renderCommandCards(r.response, 4)
      if (cmdsHtml) {
        body =
          (r.thought
            ? `<span class="rt-text is-sub">${esc(r.thought.slice(0, 72))}</span>`
            : '') + cmdsHtml
      } else if (r.thought) {
        body = `<span class="rt-text">${esc(r.thought.slice(0, 140))}</span>`
      }
    }
    slot.innerHTML =
      `<button type="button" class="rt-btn ${cls}" data-act="thought" data-key="${c}">` +
      `<span class="rt-meta"><span class="rt-phase">${esc(phases[r.phase])}</span>${badge}${sec}</span>` +
      body +
      `</button>`
  })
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
  return `<div class="subhead">${esc(parts.join(' · '))}</div><pre class="thoughtText ${r.active ? 'streaming' : ''}">${esc(r.thought)}</pre>`
}
let preferences,
  providerVendor = '',
  providerCatalog = [],
  providerEnabled = new Set(),
  pmFilter = '',
  pmFromNew = false,
  pmReturnTo = 'close',
  pmDrafts = Object.create(null),
  pmDirty = Object.create(null),
  pmDiscardArmed = false,
  pmDiscardTimer = 0
function modelOpts(id) {
  if (!preferences) preferences = Object.create(null)
  if (!preferences[id]) preferences[id] = { mode: 'auto', effort: 'low', budget: 4096 }
  return preferences[id]
}
function captureDraftIfNew() {
  if (panel === 'new' && $('count')) {
    draft = {
      count: +$('count').value,
      mode: $('gameMode').value,
      width: +$('width').value,
      seed: $('seed').value,
      style: $('gameStyle').value,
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
    preferences: JSON.parse(JSON.stringify(preferences || {})),
  }
}
function loadProviderState(v) {
  const p = status.profiles[v] || {}
  const saved = pmDrafts[v]
  preferences = Object.assign(
    Object.create(null),
    JSON.parse(JSON.stringify(saved ? saved.preferences : p.options || {})),
  )
  providerCatalog = saved ? [...saved.catalog] : [...(p.models || [])]
  providerEnabled = new Set(saved ? saved.enabled : providerCatalog)
  pmFilter = ''
}
function anyPmDirty() {
  return Object.keys(pmDirty).some((k) => pmDirty[k])
}
function pmSyncDirtyUi() {
  const badge = $('pmUnsaved')
  if (badge) badge.hidden = !pmDirty[providerVendor]
  document.querySelectorAll('#providers-modal .pm-vendor').forEach((btn) => {
    btn.classList.toggle('is-dirty', !!pmDirty[btn.dataset.key])
  })
}
function markPmDirty() {
  if (!providerVendor) return
  pmDirty[providerVendor] = true
  saveProviderDraft()
  pmDiscardArmed = false
  clearTimeout(pmDiscardTimer)
  pmSyncDirtyUi()
  const fb = $('feedback')
  if (fb) fb.textContent = '当前平台有未保存更改 · 点「保存配置」后生效'
}
function openProvidersModal(vendor, opts = {}) {
  if (!status?.profiles) return
  if (status.spectator) {
    error('请从同一 Tailscale 账号打开 http://macmini:8770/ 设置模型或开局。')
    return
  }
  const modal = $('providers-modal')
  const wasOpen = modal && !modal.hidden
  if (wasOpen && !opts.fresh && providerVendor) {
    // 弹窗内切换平台：保存当前平台未提交的草稿（API Key 输入框仍清空，防串密钥）
    saveProviderDraft()
  }
  if (!wasOpen || opts.fresh) {
    if (!wasOpen) {
      pmReturnTo = panel === 'new' ? 'new' : 'close'
      if (pmReturnTo === 'new') captureDraftIfNew()
      pmFromNew = pmReturnTo === 'new'
      close() // 打开设置弹窗前收起右侧抽屉，避免关闭弹窗后残留
    }
    pmDrafts = Object.create(null)
    pmDirty = Object.create(null)
    pmDiscardArmed = false
    clearTimeout(pmDiscardTimer)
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
  renderProvidersModal('')
  modal.hidden = false
}
function closeProvidersModal(force = false) {
  if (!force && anyPmDirty()) {
    if (!pmDiscardArmed) {
      pmDiscardArmed = true
      const fb = $('feedback')
      if (fb) fb.textContent = '有未保存的更改：再次点击关闭将放弃更改，或先点「保存配置」生效'
      clearTimeout(pmDiscardTimer)
      pmDiscardTimer = setTimeout(() => {
        pmDiscardArmed = false
        if ($('providers-modal') && !$('providers-modal').hidden) {
          pmDiscardArmed = false
          const f = $('feedback')
          if (f) f.textContent = '绿色为已启用，红色为未启用；保存后生效'
        }
      }, 4500)
      return false
    }
  }
  clearTimeout(pmDiscardTimer)
  pmDiscardArmed = false
  pmDrafts = Object.create(null)
  pmDirty = Object.create(null)
  const sec = $('secret')
  if (sec) sec.value = ''
  const el = $('providers-modal')
  if (el) el.hidden = true
  providerVendor = ''
  return true
}
function pmUpdateCount() {
  const el = $('pmCount')
  if (el) el.textContent = `已启用 ${providerEnabled.size} / 共 ${providerCatalog.length}`
  const sideCount = document.querySelector(`.pm-vendor[data-key="${providerVendor}"] .pm-v-count`)
  if (sideCount) sideCount.textContent = String(status.profiles[providerVendor]?.models?.length || 0)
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
  const budgets = [256, 512, 1024, 2048, 4096, 8192, 16384].filter((x) => !isLan(v) || x <= 4096)
  box.innerHTML = rows
    .map((id) => {
      const on = providerEnabled.has(id)
      const opts = modelOpts(id)
      const deep = id.toLowerCase().includes('deepseek-v4')
      const baseName = id.toLowerCase().split(':').pop().split('/').pop()
      const autoReason =
        deep || /^(deepseek-r|glm-5|glm-4\.7|hy4|nemotron|qwen3|o1|o3|o4|gpt-5)/.test(baseName)
      const sep = id.indexOf(':')
      const source = sep > 0 ? id.slice(0, sep) : ''
      const shortName = sep > 0 ? id.slice(sep + 1) : id
      const levels = deep
        ? [
            ['low', '低'],
            ['high', '高'],
            ['max', '最高'],
          ]
        : [
            ['low', '低'],
            ['medium', '中'],
            ['high', '高'],
          ]
      const showEffort = !isLan(v) && (opts.mode === 'on' || (autoReason && opts.mode === 'auto'))
      const optSelect = (field, choices, val) =>
        `<select data-opt="${field}" data-model="${esc(id)}" aria-label="${esc(field)}">` +
        choices
          .map(([k, lbl]) => `<option value="${esc(k)}" ${String(k) === String(val) ? 'selected' : ''}>${esc(lbl)}</option>`)
          .join('') +
        '</select>'
      return (
        `<div class="pm-row ${on ? 'is-on' : 'is-off'}" data-model="${esc(id)}">` +
        `<button type="button" class="pm-status ${on ? 'on' : 'off'}" data-act="toggleModel" data-key="${esc(id)}" title="${on ? '点击禁用' : '点击启用'}"><i></i>${on ? '启用' : '禁用'}</button>` +
        `<div class="pm-name" title="${esc(id)}">${modelLogo(id, v)}<span class="pm-name-text">${esc(shortName)}</span>${source ? `<span class="modal-source">${esc(source)}</span>` : ''}</div>` +
        `<div class="pm-opt-wrap">${optSelect('budget', budgets.map((x) => [x, x]), opts.budget)}</div>` +
        `<div class="pm-opt-wrap">${optSelect('mode', [['auto', deep ? '自动 · 开启' : '自动'], ['on', '开启'], ['off', '关闭']], opts.mode)}</div>` +
        `<div class="pm-opt-wrap">${showEffort ? optSelect('effort', levels, opts.effort) : '<span class="pm-na">—</span>'}</div>` +
        `<div class="pm-row-act"><button type="button" data-act="testRow" data-key="${esc(id)}" title="测试此模型">测试</button><button type="button" class="pm-del" data-act="removeModel" data-key="${esc(id)}" title="移除此行" aria-label="移除 ${esc(id)}">×</button></div>` +
        `</div>`
      )
    })
    .join('')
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
    markPmDirty()
  }
}
function renderProvidersModal(preserveSecret = '') {
  const el = $('providers-modal')
  if (!el || !providerVendor) return
  const v = providerVendor
  const p = status.profiles[v]
  const styleInline =
    live() && !match().result
      ? '<label class="pm-style">本局推理<select id="currentStyle">' +
        Object.entries({
          quality: '质量优先 · 自主多日计划',
          eco: '省量 · 关思考 / 上限 256',
          custom: '跟随模型设置',
          fast: '极速 · 全程关闭',
          balanced: '均衡 · 外交关 / 军事低',
          deep: '深度 · 外交低 / 军事高',
        })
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
    `<span class="pm-unsaved" id="pmUnsaved"${pmDirty[v] ? '' : ' hidden'}>未保存</span>` +
    styleInline +
    '</div><button type="button" class="modal-close" data-act="closeProvidersModal" title="关闭">' +
    icon('close') +
    '</button></div>' +
    '<div class="pm-grid">' +
    '<div class="pm-sidebar">' +
    Object.entries(status.profiles)
      .map(([id, x]) => {
        const cnt = (x.models || []).length
        return (
          '<button type="button" class="pm-vendor' +
          (id === v ? ' active' : '') +
          (pmDirty[id] ? ' is-dirty' : '') +
          '" data-act="pmVendor" data-key="' +
          esc(id) +
          '">' +
          providerLogo(id) +
          '<span class="pm-v-name">' +
          esc(x.label) +
          '</span>' +
          '<i class="pm-v-dirty" title="未保存" aria-hidden="true"></i>' +
          (x.hint || (isLan(id) && cnt) ? '<i class="pm-v-dot" title="已配置"></i>' : '') +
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
    (!isLan(v) && p.hint
      ? '<button type="button" class="pm-danger" data-act="remove">移除密钥和模型</button>'
      : '') +
    '</div>' +
    '<div class="pm-keybar">' +
    (isLan(v)
      ? ''
      : '<input id="secret" type="password" autocomplete="new-password" spellcheck="false" value="' +
        esc(preserveSecret) +
        '" placeholder="' +
        esc(p.hint ? '已保存 ' + p.hint + '，留空沿用' : '粘贴此平台的 API Key') +
        '">') +
    '<button type="button" data-act="catalog">拉取模型</button>' +
    '</div>' +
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
    '<div id="feedback" role="status">' +
    (pmDirty[v] ? '当前平台有未保存更改 · 点「保存配置」后生效' : '绿色为已启用，红色为未启用；保存后生效') +
    '</div>' +
    '<div class="pm-foot-btns">' +
    (pmReturnTo === 'new'
      ? '<button type="button" data-act="providersToNew">返回新对局</button>'
      : '<button type="button" data-act="closeProvidersModal">关闭设置</button>') +
    '<button type="button" class="primary" data-act="save">保存配置</button>' +
    '</div>' +
    '</div>' +
    '</div>'
  renderProviderRows()
}
function styleField(id, value) {
  const modes = {
    quality: '质量优先 · 自主多日计划',
    eco: '省量 · 关思考 / 上限 256',
    custom: '跟随模型设置',
    fast: '极速 · 全程关闭',
    balanced: '均衡 · 外交关 / 军事低',
    deep: '深度 · 外交低 / 军事高',
  }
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
async function manage(act, targetModel) {
  const vendor = providerVendor,
    feedback = $('feedback'),
    key = $('secret')?.value.trim() || ''
  if (!vendor || !feedback) return
  const pending = $('newModelInput')?.value.trim()
  if (pending && act === 'save') {
    addProviderModel(pending)
    $('newModelInput').value = ''
  }
  const models = providerCatalog.filter((id) => providerEnabled.has(id))
  const testId = targetModel || models[0] || providerCatalog[0]
  if (act === 'test' && !testId) {
    feedback.textContent = '请先填入模型 ID'
    return
  }
  if (
    act === 'test' &&
    !isLan(vendor) &&
    !confirm('向 ' + status.profiles[vendor].label + ' 发送一次测试请求（' + testId + '），可能产生费用。继续？')
  )
    return
  if (act === 'remove' && !confirm('移除本机此平台密钥与模型？使用它们的存档需要重新配置才能继续。'))
    return
  const modal = $('providers-modal')
  const controls = [...modal.querySelectorAll('select,input,button')]
  controls.forEach((b) => (b.disabled = true))
  feedback.textContent = '处理中…'
  try {
    const data = await request('providers', {
      platform: vendor,
      action: act,
      key: act === 'remove' ? '' : key,
      models,
      model: testId,
      options: preferences,
    })
    if (!feedback.isConnected) return
    if (act === 'catalog') {
      let added = 0
      for (const id of data.items || []) {
        if (!providerCatalog.includes(id)) {
          providerCatalog.push(id)
          added++
        }
      }
      if (added > 0) markPmDirty()
      else renderProviderRows()
      feedback.textContent =
        `获取到 ${(data.items || []).length} 个模型（新增 ${added} 个）` +
        (added > 0 ? '，尚未保存 · 点「保存配置」生效' : '，无新增模型')
    } else if (act === 'test') {
      feedback.textContent = `${testId} 已返回有效文本`
    } else {
      Object.assign(status, data)
      if (act === 'save') {
        const prevCatalog = [...providerCatalog]
        const prevEnabled = new Set(status.profiles[vendor]?.models || [])
        for (const id of prevEnabled) {
          if (!prevCatalog.includes(id)) prevCatalog.push(id)
        }
        providerCatalog = prevCatalog
        providerEnabled = prevEnabled
        preferences = Object.assign(
          Object.create(null),
          JSON.parse(JSON.stringify(status.profiles[vendor]?.options || {})),
        )
        delete pmDrafts[vendor]
        delete pmDirty[vendor]
        pmDiscardArmed = false
        renderProvidersModal('')
        $('feedback').textContent = '已保存，可返回新对局分配模型'
      } else {
        delete pmDrafts[vendor]
        delete pmDirty[vendor]
        openProvidersModal(vendor, { fresh: true })
        $('feedback').textContent = '已移除'
      }
    }
  } catch (err) {
    feedback.textContent = err.message
  } finally {
    controls.forEach((b) => {
      if (b.isConnected) b.disabled = false
    })
  }
}

const seats = [...'ABCDEFGH']
const newIds = () => seats.slice(0, +$('count').value)
function modelLogo(key, providerId) {
  const slug = matchModelBrand(key)
  if (slug && BRAND_SVGS[slug]) return brandSvg(slug, 'm-logo')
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
  const idx = key.indexOf('|')
  const provider = idx >= 0 ? key.slice(0, idx) : key
  const rawModel = idx >= 0 ? key.slice(idx + 1) : key
  const providerLabel = status.profiles?.[provider]?.label || provider
  const sep = rawModel.indexOf(':')
  if (sep > 0) {
    return {
      provider,
      providerLabel,
      source: rawModel.slice(0, sep),
      model: rawModel.slice(sep + 1),
    }
  }
  return { provider, providerLabel, source: '', model: rawModel }
}
function groupedModels() {
  const keys = Object.keys(status.models || {})
  const groups = new Map()
  const add = (pid, k) => {
    if (!groups.has(pid)) {
      groups.set(pid, {
        id: pid,
        label: pid === 'local' ? '本地 MLX' : status.profiles?.[pid]?.label || pid,
        items: [],
      })
    }
    groups.get(pid).items.push({ key: k, ...parseModelKey(k) })
  }
  if (status.models?.local) add('local', 'local')
  const order = Object.keys(status.profiles || {})
  for (const pid of order) {
    for (const k of keys) {
      if (k !== 'local' && k.startsWith(pid + '|')) add(pid, k)
    }
  }
  for (const k of keys) {
    if (k === 'local') continue
    const pid = parseModelKey(k).provider
    if (!order.includes(pid)) add(pid, k)
  }
  return [...groups.values()]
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
    esc(info.model) +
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
let pickerSeat = '',
  pickerMode = 'new',
  pickerProvider = '',
  pickerQuery = ''
function openModelPicker(seat, mode = 'new') {
  const groups = groupedModels()
  if (!groups.length) return open('providers', lastProvider)
  pickerSeat = seat
  pickerMode = mode
  pickerQuery = ''
  const curKey =
    mode === 'seat' ? match().config.models[seat] || '' : $('model' + seat)?.value || ''
  const cur = parseModelKey(curKey).provider
  pickerProvider = groups.some((g) => g.id === cur) ? cur : groups[0].id
  renderModelPicker()
  $('model-modal').hidden = false
}
function closeModelPicker() {
  const el = $('model-modal')
  if (el) el.hidden = true
  pickerSeat = ''
  pickerMode = 'new'
}
function renderModelPickerList() {
  const box = document.querySelector('#model-modal .modal-list')
  if (!box) return
  const group = groupedModels().find((g) => g.id === pickerProvider)
  const current =
    pickerMode === 'seat'
      ? match().config.models[pickerSeat] || ''
      : $('model' + pickerSeat)?.value || ''
  const q = pickerQuery.trim().toLowerCase()
  const items = (group?.items || []).filter(
    (x) => !q || `${x.source}:${x.model}`.toLowerCase().includes(q) || x.providerLabel.toLowerCase().includes(q),
  )
  box.innerHTML = items.length
    ? items
        .map(
          (x) =>
            '<button type="button" class="modal-m-btn' +
            (x.key === current ? ' active' : '') +
            '" data-act="pickerSelect" data-key="' +
            esc(x.key) +
            '"><span class="modal-m-main">' +
            modelLogo(x.key, x.provider) +
            '<span class="modal-m-name" title="' +
            esc((x.source ? x.source + ':' : '') + x.model) +
            '">' +
            esc(x.model) +
            '</span>' +
            (x.source ? '<span class="modal-source">' + esc(x.source) + '</span>' : '') +
            '</span>' +
            (x.key === current ? '<span class="modal-check" aria-hidden="true">✓</span>' : '') +
            '</button>',
        )
        .join('')
    : '<div class="modal-empty">无匹配模型</div>'
}
function renderModelPicker() {
  const el = $('model-modal')
  if (!el) return
  const groups = groupedModels()
  el.innerHTML =
    '<div class="modal-card" role="document">' +
    '<div class="modal-head"><h3>' +
    esc(
      pickerMode === 'seat'
        ? '切换模型 · ' + empireName(pickerSeat)
        : '选择模型 · 帝国 ' + pickerSeat,
    ) +
    '</h3><button type="button" class="modal-close" data-act="closeModelPicker" title="关闭">' +
    icon('close') +
    '</button></div>' +
    '<div class="modal-grid">' +
    '<div class="modal-providers">' +
    groups
      .map(
        (g) =>
          '<button type="button" class="modal-p-btn' +
          (g.id === pickerProvider ? ' active' : '') +
          '" data-act="pickerProvider" data-key="' +
          esc(g.id) +
          '">' +
          providerLogo(g.id) +
          '<span class="modal-p-name">' +
          esc(g.label) +
          '</span><span class="modal-p-count">' +
          g.items.length +
          '</span></button>',
      )
      .join('') +
    '</div>' +
    '<div class="modal-models">' +
    '<input id="pickerSearch" type="search" placeholder="筛选模型…" value="' +
    esc(pickerQuery) +
    '" autocomplete="off">' +
    '<div class="modal-list"></div>' +
    '</div>' +
    '</div>' +
    '<div class="modal-foot">' +
    '<button type="button" class="modal-link" data-act="pickerManage">模型设置 · 添加更多 ›</button>' +
    (pickerMode === 'new'
      ? '<button type="button" data-act="pickerApplyAll">应用到全部帝国</button>'
      : '') +
    '</div>' +
    '</div>'
  renderModelPickerList()
}
function mapOptions(count, width) {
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
  }).join('')
}
function mapGoal(count, width, mode) {
  const total = count * width + 1
  return (
    (count === 2 ? '单独' : '单独或结盟') +
    '控制 ' +
    Math.ceil((total * 2) / 3) +
    ' / ' +
    total +
    ' 星系，连续 3 天胜出' + (mode === 'core' ? '。也可派舰独占中央黑洞 3 天，盟友进入也会打断。' : '')
  )
}
function newGame() {
  const count = draft?.count ?? 4,
    width = draft?.width ?? 6,
    defaultModel = Object.keys(status.models)[0] || ''
  return (
    action('demo', '快速观战 · 四国争银心（本地电脑）', '', 'primary') +
    section('模型对战') +
    action('providers', '模型设置 · API Key   ›') +
    '<label class="row">玩法<select id="gameMode"><option value="core">银心争夺</option><option value="classic" ' +
    (draft?.mode === 'classic' ? 'selected' : '') + '>经典称霸</option></select></label>' +
    '<label class="row">帝国数量<select id="count">' +
    seats
      .slice(1)
      .map((_, i) => '<option ' + (count === i + 2 ? 'selected' : '') + '>' + (i + 2) + '</option>')
      .join('') +
    '</select></label>' +
    '<label class="row">地图大小<select id="width">' +
    mapOptions(count, width) +
    '</select></label>' +
    '<p class="hint" id="goal">' +
    mapGoal(count, width, draft?.mode || 'core') +
    '</p>' +
    section('参赛帝国') +
    seats
      .map((c, i) => {
        const val = draft?.models?.[c] && status.models[draft.models[c]] ? draft.models[c] : defaultModel
        return (
          '<div class="row player" data-seat="' +
          c +
          '" ' +
          (i >= count ? 'hidden' : '') +
          '><span class="player-label">帝国 ' +
          c +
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
    '<label class="row">云端并发上限<select id="parallel">' +
    seats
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
      .map((k) => '<option ' + (k === (draft?.limit ?? 72) ? 'selected' : '') + '>' + k + '</option>')
      .join('') +
    '</select></label>' +
    '<label class="row">星图种子<input id="seed" type="number" min="1" max="2147483647" value="' +
    esc(draft?.seed ?? 1 + Math.floor(Math.random() * 1000000)) +
    '"></label>' +
    (!Object.keys(status.models).length
      ? info('请先在模型设置中添加可用模型。')
      : Object.keys(status.models).length === 1 && status.models.local
        ? info('本机可用 Qwen3 1.7B。可添加云模型。')
        : '') +
    '<button id="startGame" data-act="start" class="primary">开始对局</button>' +
    info('当前对局自动存档，当日结算完成后切换。')
  )
}
function renderLegend() {
  const el = $('diplo-legend')
  if (!el || !frames.length) return
  const on = !!galaxy.params.diplomacy
  const btn = $('diplo-btn')
  if (btn) btn.classList.toggle('active', on)
  el.hidden = !on
  if (!on) return
  const s = state(),
    n = s.nations
  const pairLabel = (p) =>
    p.length >= 2 ? esc(empireName(p[0], n)) + ' — ' + esc(empireName(p[1], n)) : esc(p)
  const allies = (s.allies || []).map((p) => '<div><i class="ally"></i>' + pairLabel(p) + '</div>')
  const wars = (s.wars || []).map((p) => '<div><i class="war"></i>' + pairLabel(p) + '</div>')
  el.innerHTML =
    '<div class="dl-head"><span><i class="ally"></i>结盟 ' +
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
  const top = $('body').scrollTop
  const expanded = $('body').querySelector('details[open]')
  let title = '',
    html = ''
  if (panel === 'thought') {
    title = empireName(arg) + ' · ' + arg
    html =
      seatThoughts(arg)
        .map(
          (r) =>
            thoughtText(r) +
            (!r.failed && r.response ? renderCommandCards(r.response, 99) : '') +
            '<pre class="thoughtText decision">' +
            esc(r.failed || r.response || '') +
            '</pre>',
        )
        .join('') || info('当日无思考记录')
  }
  if (panel === 'nation') {
    title = empireName(arg) + ' · ' + arg
    html = empire(arg)
  }
  if (panel === 'star') {
    title = state().stars[arg].name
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
  if (panel === 'rank') {
    title = '帝国排行榜 · ' + stardate(at)
    html = leaderboard({ state, stats, rankSort, action, color, crest, esc, empireName, modelName: seatModelName })
  }
  if (panel === 'usage') {
    title = 'AI 调用与用量'
    html = metrics({ callRows, fog, scope, frames, ids, mid, status, chosenTurn, phase, callCount }, {
      esc, row, info, action, fmt, stardate, color, crest, label, nations, match, phases, thoughtText
    })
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
                ? m.result.reason + ' ' + m.result.winners
                : m.id === status.id && status.running
                  ? '运行中'
                  : '已暂停',
            ) +
            '</span><small>' +
            Object.keys(m.config.models).length +
            ' 国 · ' +
            (1 + Object.keys(m.config.models).length * (m.config.width || 6)) +
            ' 星系　' +
            new Date(m.created * 1000).toLocaleDateString() +
            '</small><small class="summary">' +
            fmt(m.usage?.count) +
            ' 次调用　' +
            fmt(m.usage?.tokens) +
            ' Tokens' +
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
        .map((c) => action('fog', c ? label(c) : '全知视角', c, 'row ' + (fog === c ? 'active' : '')))
        .join('') + info('帝国视角仅显示本国情报，暗色星系为历史记录或未侦察地区。')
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
      (state().core ? '<p>银心争夺 · 占领人马座 A* 并连续 3 天仅驻有本国舰队即可单独获胜。撤空或其他国家（含盟友）舰队在交火后仍驻留，进度归零。同日达成时领土称霸优先。</p>' : '') +
      '<p>' +
      (ids.length === 2 ? '一国' : '一国或两国正式联盟') +
      '连续 3 天控制至少 ' +
      (state().target || 17) +
      ' / ' +
      state().stars.length +
      ' 个星系即可称霸。失去全部领地即覆灭，最后存活者直接胜出。2200.02.01 起进入加时，连续 10 天无交火、领土和联盟变动、统治进展则平局。</p>' +
      section('操作') +
      '<p>拖动平移，滚轮或双指缩放，右键拖动旋转。点击星系深入观察。点击国徽查看战略、科技与军令。</p><p>空格播放或暂停，方向键逐日查看，Esc 关闭面板或回到全景。右下角的跟随按钮可自动追踪战事。</p>' +
      section('对局时间') +
      '<p>星历从 2200.01.01 开始，每月 30 天，每年 12 个月。拖动时间轴可回看已结算的战局，后台继续运行。暂停后不再派发新云端请求，已发请求仍会计费。倍速影响动画与回放，实时推进受模型推理速度限制。</p>' +
      section('战局规则') +
      '<p>纯云端省量模式合并外交与军令，普通来信次日回复，收到正式报价可当日确认。其他模式先谈判再下令。现货经双方确认后交割。未来承诺由各国自行兑现。舰队每天沿一条航道移动，进入非盟友领地即交战。与首都断开补给的星系暂停生产。</p>'
  }
  const headingEl = $('heading').querySelector('h2')
  headingEl.textContent = title
  headingEl.title = title
  $('body').innerHTML = html
  if (expanded) {
    const target = $('body').querySelector(
      expanded.dataset.seq ? 'details[data-seq="' + expanded.dataset.seq + '"]' : 'details',
    )
    if (target) target.open = true
  }
  $('body').scrollTop = top
  syncActiveUi()
  transport()
}
async function toggle() {
  if (replay) {
    replay = false
    refreshThoughts()
    transport()
    return
  }
  if (at < latest() || match().result || !live()) {
    if (at === latest()) go(0)
    replay = true
    last = performance.now()
    stream = false
    transport()
    return
  }
  await control(status.running ? 'pause' : 'play')
}
function step(d) {
  replay = false
  if (d > 0 && at === latest() && live() && !match().result) {
    if (!status.running && !status.busy) control('step')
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
$('scrub').oninput = (e) => {
  replay = false
  go(Number(e.target.value))
}
$('speed').onclick = () => {
  speed = { 0.5: 1, 1: 2, 2: 4, 4: 0.5 }[speed]
  galaxy.setRate(speed)
  if (!status.spectator && live() && stream) control('speed', { speed })
  transport()
}
$('up').onclick = () => galaxy.scroll(1.38)
$('down').onclick = () => galaxy.scroll(1 / 1.38)
$('brand').onclick = $('home').onclick = () => {
  follow(false)
  close()
  galaxy.home()
}
$('follow').onclick = () => follow(!auto)
$('close').onclick = close
document.addEventListener('input', (e) => {
  if (e.target.id === 'pickerSearch') {
    pickerQuery = e.target.value
    renderModelPickerList()
  }
  if (e.target.id === 'pmFilter') {
    pmFilter = e.target.value
    renderProviderRows()
  }
})
document.addEventListener('change', (e) => {
  if (['count', 'width', 'gameMode'].includes(e.target.id)) {
    const count = +$('count').value,
      width = +$('width').value
    if (e.target.id === 'count') $('width').innerHTML = mapOptions(count, width)
    $('goal').textContent = mapGoal(count, width, $('gameMode').value)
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
    markPmDirty()
  }
  if (e.target.id === 'pair') {
    correspondents = e.target.value
    drawPanel()
  }
  if (e.target.dataset.layer) galaxy.params[e.target.dataset.layer] = e.target.checked
})
document.addEventListener('click', async (e) => {
  if (e.target.id === 'model-modal') {
    closeModelPicker()
    return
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
  if (act0 === 'closeModelPicker') {
    closeModelPicker()
    return
  }
  if (!frames.length) return
  if (el.dataset.open) {
    if (el.dataset.open === panel) close()
    else open(el.dataset.open)
    return
  }
  const { act, key } = el.dataset
  if (act === 'pmVendor') {
    openProvidersModal(key)
    return
  }
  if (act === 'providersToNew') {
    if (!closeProvidersModal(false)) return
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
    markPmDirty()
    return
  }
  if (act === 'testRow') {
    return manage('test', key)
  }
  if (act === 'toggleRail') {
    setRailCollapsed(!document.body.classList.contains('rail-collapsed'), true)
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
  if (act === 'closeModelPicker') {
    closeModelPicker()
    return
  }
  if (act === 'pickerProvider') {
    pickerProvider = key
    pickerQuery = ''
    renderModelPicker()
    return
  }
  if (act === 'pickerSelect') {
    if (pickerMode === 'seat') {
      const targetSeat = pickerSeat
      const ok = await control('seat_model', { seat: targetSeat, model: key })
      if (ok) {
        closeModelPicker()
        render(false)
        error(`已将 ${empireName(targetSeat)} 切换为 ${parseModelKey(key).model}`)
      }
    } else {
      updateEmpireTrigger(pickerSeat, key)
      closeModelPicker()
    }
    return
  }
  if (act === 'pickerApplyAll') {
    const cur = $('model' + pickerSeat)?.value || ''
    const group = groupedModels().find((g) => g.id === pickerProvider)
    const target =
      cur && parseModelKey(cur).provider === pickerProvider
        ? cur
        : group?.items[0]?.key || cur
    if (target) seats.forEach((c) => updateEmpireTrigger(c, target))
    closeModelPicker()
    return
  }
  if (act === 'pickerManage') {
    const target = pickerProvider && pickerProvider !== 'local' ? pickerProvider : lastProvider
    closeModelPicker()
    openProvidersModal(target)
    return
  }
  if (act === 'providers') {
    openProvidersModal(lastProvider)
    return
  }
  if (['save', 'remove', 'test', 'catalog'].includes(act)) return manage(act)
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
      .filter((r) => r.thought && (!fog || fog === r.seat) && (!scope || scope === r.seat))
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
    renderProviderRows()
    markPmDirty()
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
  if (act === 'diplomacy') {
    galaxy.params.diplomacy = !galaxy.params.diplomacy
    renderLegend()
    return
  }
  if (act === 'nation') {
    if (panel === 'nation' && arg === key) close()
    else open('nation', key)
    return
  }
  if (act === 'star') {
    follow(false)
    galaxy.focus(+key, 4.8)
    open('star', +key)
  }
  if (act === 'fog') {
    fog = key
    close()
    render(false)
  }
  if (act === 'rankSort') {
    rankSort = key
    drawPanel()
    return
  }
  if (act === 'filter') {
    filter = key
    drawPanel()
    $('body').scrollTop = 0
  }
  if (act === 'news') {
    if (/^\d+$/.test(key)) {
      follow(false)
      galaxy.focus(+key)
      open('star', +key)
    } else open(diplomatic.includes(key) ? 'mail' : 'log')
  }
  if (act === 'event') {
    const [t, i] = key.split(':')
    replay = false
    close()
    go(+t, true)
    if (i !== '') galaxy.focus(+i, 3.1)
  }
  if (act === 'new') open('new')
  if (act === 'start' || act === 'demo') {
    const seed = Number($('seed').value),
      models = Object.fromEntries(newIds().map((c) => [c, $('model' + c).value]))
    if (!Number.isInteger(seed) || seed <= 0 || seed > 2147483647) {
      error('请输入有效的星图种子')
      return
    }
    loading = true
    transport()
    if (
      await control('new', {
        seed,
        config: act === 'demo' ? { demo: true } : {
          mode: $('gameMode').value,
          models,
          style: $('gameStyle').value,
          parallel: +$('parallel').value,
          width: +$('width').value,
          limit: +$('limit').value,
        },
      })
    ) {
      close()
      draft = null
    }
    loading = false
    transport()
  }
  if (act === 'watch' || act === 'replay') {
    while (syncing) await new Promise((r) => setTimeout(r, 60))
    await sync(+key)
    close()
    replay = act === 'replay'
    last = performance.now()
    go(replay ? 0 : latest())
  }
  if (act === 'resume') {
    if (await control('resume', { target: +key })) {
      close()
      go(latest())
    }
  }
})
window.addEventListener('keydown', (e) => {
  const target = e.target instanceof Element ? e.target : document.body
  const pmOpen = $('providers-modal') && !$('providers-modal').hidden
  const pickerOpen = $('model-modal') && !$('model-modal').hidden
  if (pmOpen || pickerOpen) {
    // 弹窗打开期间屏蔽全局 Space 播放/暂停与方向键逐日，避免误触发云端请求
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
      else closeModelPicker()
    }
    return
  }
  if (target.matches('input,select,textarea')) return
  if (e.key === 'Escape') {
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
let last = 0
setInterval(() => {
  if (!replay) return
  if (performance.now() - last < 5500 / speed) {
    refreshThoughts()
    return
  }
  last = performance.now()
  if (at < latest()) go(at + 1, true)
  if (at === latest()) {
    replay = false
    refreshThoughts()
    transport()
  }
}, 100)
const query = new URLSearchParams(location.search)
if (window.innerWidth <= 800) {
  setRailCollapsed(true, false)
} else {
  let saved = false
  try {
    saved = localStorage.getItem('starorbit.railCollapsed') === '1'
  } catch {}
  setRailCollapsed(saved, false)
}
await sync(Number(query.get('match')) || undefined)
if (frame() && query.has('usage')) open('usage')
if (frame() && query.has('new') && !status.spectator) open('new')
if (frame() && query.has('star')) {
  const x = state().stars.find((x) => x.name === query.get('star'))
  if (x) {
    galaxy.focus(x.id, 4.8)
    open('star', x.id)
  } else open('atlas')
}
if (query.has('providers') && status?.profiles)
  openProvidersModal(
    Object.hasOwn(status.profiles, query.get('providers')) ? query.get('providers') : 'tencent',
  )
if (frame() && (query.has('turn') || query.has('replay'))) {
  const t = Math.trunc(Number(query.get('turn'))) || 0
  go(t, true)
  if (query.has('battle')) {
    const fight =
      frame().visible?.find((e) => e.kind === 'battle') ||
      state().events.find((e) => e.kind === 'battle')
    if (fight) galaxy.focus(fight.at, 3.15)
  }
  if (query.has('replay') && at < latest()) {
    replay = true
    last = performance.now()
    stream = false
    transport()
  }
}
setInterval(() => {
  if (!syncing && !loading && (status?.busy || performance.now() - lastSync > 1200)) {
    lastSync = performance.now()
    sync()
  }
}, 250)
let lastSync = 0
