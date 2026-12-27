import {
  act,
  createTown,
  day,
  decide,
  events,
  firstCast,
  intervene,
  minute,
  mood,
  places,
  relation,
  timeText,
} from './life.js'
import { view } from './view.js'

const $ = (id) => document.getElementById(id)
const escape = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const symbols = {
  spark: 'M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4ZM18 2v6m-3-3h6M4 4v3M2.5 5.5h3',
  book: 'M12 6C9 3 5 4 2 5v15c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v15',
  settings:
    'M10 2h4l.6 2.6 2.4.9 2.3-1.2 2.4 3.4-1.8 2 .2 3.6 1.7 1.8-2.2 3.7-2.7-.8-2.3 1.2L14 22h-4l-.7-2.7L7 18l-2.6.8-2.2-3.7L4 13l.1-2.8-1.8-2.4 2.4-3.5L7 5.5l2.4-.9Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  pause: 'M8 5v14M16 5v14',
  play: 'm7 4 12 8-12 8z',
  close: 'm6 6 12 12M18 6 6 18',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  home: 'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M7 12l5-4 5 4v5H7z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  moon: 'M22 14A10 10 0 0 1 10 2a10 10 0 1 0 12 12Z',
  rain: 'M6 15a4 4 0 0 1-1-8 7 7 0 0 1 13 1 3.5 3.5 0 0 1 0 7M9 14l-2 6m6-6-2 6m6-6-2 6',
  coffee: 'M4 9h14v4c0 10-14 10-14 0zM18 9h1c5 0 4 7-1 7M6 5V3m5 2V3m5 2V3',
  music: 'M8 18V6l13-3v13M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0m13-2a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 10l13-3',
  wallet: 'M21 9V7H5C2 7 2 4 5 4l13-2v5M3 5v13q0 2 2 2h16V9m0 3h-6v4h6',
  heart: 'M12 21 4 13C-2 7 6 0 12 7c6-7 14 0 8 6Z',
  chat: 'M3 12a9 8 0 1 1 5 7L3 21l1-5Z M8 12h.1m4 0h.1m4 0h.1',
  walk: 'M3 12h17m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
}
function icon(name) {
  return (
    '<svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="' +
    (name === 'pause' ? 3.8 : 1.9) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    (symbols[name] || symbols.spark) +
    '"/></svg>'
  )
}
for (const el of document.querySelectorAll('[data-icon]'))
  el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon))

const storage = 'arena.town.v1'
const dialog = $('modal')
const portrait = (a) => '<img alt="" draggable="false" src="/games/tetris/faces/' + a.key + '.webp">'
let town,
  cast,
  stage,
  model,
  rate = 1,
  paused = false,
  selected = -1,
  useModel = true,
  saved = true,
  tab = 'life'
let inFlight,
  result,
  cooldown = 0,
  failed = false,
  lastNote,
  lastPanel = '',
  lastNews = '',
  lastSky = ''
let time = 0,
  tick = 0
const pending = new Map()
const mode = () => (!model || !useModel || rate === 12 ? '本地规则' : failed ? '本地规则 · 稍后重试' : model)
const create = (keys) =>
  createTown(
    keys.map((k) => cast.find((c) => c.key === k)),
    crypto.getRandomValues(new Uint32Array(1))[0],
  )
function persist() {
  try {
    localStorage.setItem(storage, JSON.stringify({ town, useModel, rate, paused }))
  } catch {
    if (saved) notice('当前浏览器无法保存进度')
    saved = false
  }
}
function restore() {
  let data
  try {
    data = JSON.parse(localStorage.getItem(storage))
  } catch {}
  if (data?.town?.residents?.length === 6 && data.town.residents.every((a) => cast.some((c) => c.key === a.key))) {
    town = data.town
    useModel = data.useModel
    rate = data.rate
    paused = data.paused
  } else town = create(firstCast)
}
function notice(text) {
  $('notice').textContent = text
  clearTimeout(lastNote)
  lastNote = setTimeout(() => ($('notice').textContent = ''), 3300)
}
function roster() {
  $('roster').innerHTML = town.residents
    .map(
      (a) => `<button data-focus="${a.i}" aria-label="跟随 ${a.name}">
    <span class="face">${portrait(a)}<i></i></span><strong>${a.name}</strong></button>`,
    )
    .join('')
}
function choose(i) {
  if (dialog.open) dialog.close()
  selected = i
  stage.focus(i)
  tab = 'life'
  $('panel').hidden = i < 0
  $('town').classList.toggle('following', i >= 0)
  $('roster')
    .querySelectorAll('button')
    .forEach((el, j) => el.setAttribute('aria-pressed', j === i))
  lastPanel = ''
  drawPanel()
}
function setSpeed(value) {
  const before = rate
  if (value) {
    rate = value
    paused = false
  } else paused = !paused
  if (value && (rate === 12) !== (before === 12)) notice(mode())
  drawSpeed()
  persist()
}
function drawSpeed() {
  $('pause').innerHTML = icon(paused ? 'play' : 'pause')
  $('pause').setAttribute('aria-label', paused ? '继续' : '暂停')
  for (const b of document.querySelectorAll('[data-rate]'))
    b.setAttribute('aria-pressed', !paused && Number(b.dataset.rate) === rate)
  refresh()
}
const record = (entry) => `<div class="entry"><time>${timeText(entry.time)}</time><div>${escape(entry.text)}
  ${entry.voice ? '<q>' + escape(entry.voice) + '</q>' : ''}</div></div>`
function drawPanel() {
  if (selected < 0) return
  const a = town.residents[selected]
  const part = [selected, a.revision, a.memory[0]?.id, tab, Math.floor(town.time / 5), inFlight?.i, mode()].join(
    '-',
  )
  if (part === lastPanel) return
  lastPanel = part
  const panel = $('panel')
  const p = a.plan
  const other = p && town.residents[p.pair.find((i) => i !== a.i)]
  const status = inFlight?.i === selected ? '正在考虑下一步…' : a.activity
  const metrics = [
    ['饱腹', a.food],
    ['精力', a.energy],
    ['社交', a.social],
  ]
    .map(
      ([name, n]) => `
    <div class="metric"><span>${name}</span><meter min="0" max="100" value="${Math.round(n)}" low="25" high="55" optimum="90"></meter>
    <b>${Math.round(n)}</b></div>`,
    )
    .join('')
  const bonds = town.residents
    .filter((b) => b !== a)
    .sort((b, c) => a.ties[c.i] - a.ties[b.i])
    .map((b) => {
      const v = a.ties[b.i]
      return `<button data-focus="${b.i}" class="bond">${portrait(b)}<b>${b.name}</b><small>${relation(v)}</small>
      <strong class="${v < 0 ? 'low' : ''}">${v > 0 ? '+' : ''}${v}</strong></button>`
    })
    .join('')
  const old = panel.querySelector('.body')?.scrollTop || 0
  panel.innerHTML = `<button class="dismiss" data-hide aria-label="收起居民档案">${icon('close')}</button>
    <div class="bio"><div class="face">${portrait(a)}</div><div><h2>${a.name}</h2><small>${a.job} · ${mood(town, a)}</small></div></div>
    <div class="tabs">${[
      ['life', '近况'],
      ['ties', '关系'],
      ['memory', '记忆'],
    ]
      .map(
        ([id, label]) =>
          '<button data-tab="' + id + '" aria-pressed="' + (tab === id) + '">' + label + '</button>',
      )
      .join('')}</div>
    <div class="body">${
      tab === 'life'
        ? `<div class="now">${icon('spark')}<b>${escape(status)}</b></div>
      ${a.thought && a.line ? '<blockquote>' + escape(a.thought) + '</blockquote>' : ''}
      ${p ? '<div class="plan">' + timeText(p.time) + ' · 和' + other.name + '约在' + places[p.where].name + '</div>' : ''}
      <div class="stats">${metrics}</div>
      <div class="traits"><div><span>愿望</span>${a.dream}${a.successes ? ' × ' + a.successes : ''}</div>
        <div><span>性格</span>${a.trait}</div><div><span>金币</span>${a.cash}</div></div>`
        : tab === 'ties'
          ? bonds
          : a.memory.map(record).join('') || '<p>还没有新记忆</p>'
    }</div>
    <footer>${a.source ? '上次决定 · ' + a.source : '决策 · ' + mode()}</footer>`
  panel.querySelector('.body').scrollTop = old
}
function refresh() {
  const current = town.event,
    weather = current?.type === 'rain' ? 'rain' : town.time % 1440 >= 1110 ? 'moon' : 'sun'
  if (lastSky !== weather) {
    $('sky').innerHTML = icon(weather)
    $('sky').dataset.sky = weather
    lastSky = weather
  }
  $('day').textContent = '第 ' + day(town) + ' 天'
  $('clock').textContent = timeText(town.time)
  $('active').textContent = current ? events[current.type][0] + ' · 剩 ' + (current.end - town.time) + ' 分钟' : ''
  const e = town.log.find((l) => !['walk', 'work', 'rest', 'coffee'].includes(l.kind)) || town.log[0]
  const hash = [e.id, mode()].join()
  if (lastNews !== hash) {
    $('news').innerHTML =
      `<button class="glass bulletin"><span class="tag">${icon(e.kind)}${timeText(e.time)}<em>${mode()}</em></span>
      <span>${escape(e.text)}</span></button>`
    lastNews = hash
  }
  for (const a of town.residents) {
    const el = $('roster').children[a.i]
    el.title = a.name + ' · ' + a.activity
    el.querySelector('i').className = inFlight?.i === a.i ? 'busy' : a.energy < 25 || a.food < 25 ? 'low' : ''
  }
  drawPanel()
}
function open(title, content) {
  dialog.innerHTML = `<div class="heading"><h2>${title}</h2><button aria-label="关闭" data-close>${icon('close')}</button></div>${content}`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
function diary() {
  let today = 0,
    html = ''
  for (const item of town.log) {
    const d = 1 + Math.floor(item.time / 1440)
    if (today !== d) {
      html += '<h3>第 ' + d + ' 天</h3>'
      today = d
    }
    html += record(item)
  }
  open('小镇日记', '<section class="journal">' + html + '</section>')
}
function eventPicker() {
  open(
    '投放事件',
    `<section class="choices">${Object.entries(events)
      .map(
        ([id, [label, hint, which]]) =>
          `<button data-event="${id}" ${town.event ? 'disabled' : ''}><span>${icon(which)}</span><div><b>${label}</b><small>${hint}</small></div></button>`,
      )
      .join('')}</section>
    <p>${town.event ? '当前事件结束后可再次投放' : '持续 90 分钟，按小镇时间计算'}</p>`,
  )
}
function settings() {
  open(
    '小镇设置',
    `<div class="options"><label>居民决策<select id="engine">
    <option value="model" ${!model ? 'disabled' : ''} ${model && useModel ? 'selected' : ''}>${model || '本地模型不可用'}</option>
    <option value="rule" ${!model || !useModel ? 'selected' : ''}>本地规则</option>
    </select></label>
    <p>六位角色共用本地模型，各自保留记忆。12× 快进或推理失败时使用本地规则。</p>
    <p>拖动平移，跟拍时拖动旋转。滚轮或双指缩放，空格暂停。</p>
    <button id="newTown">${icon('spark')} 重新选角开局</button>
    <p>${saved ? '进度自动保存在当前浏览器' : '进度未保存'}</p></div>`,
  )
  $('engine').onchange = (e) => {
    useModel = e.target.value === 'model'
    persist()
    refresh()
  }
  $('newTown').onclick = () => casting(town.residents.map((a) => a.key))
}
function casting(keys) {
  open(
    '选择六位居民',
    `<div class="casting">${cast
      .map(
        (a) =>
          `<button aria-pressed="${keys.includes(a.key)}" data-cast="${a.key}"><span class="face">${portrait(a)}</span>${a.name}</button>`,
      )
      .join('')}</div>
    <p>重新开局会替换当前存档。</p>
    <button class="primary confirm" id="begin" ${keys.length !== 6 ? 'disabled' : ''}>重新开局 · ${keys.length} / 6</button>`,
  )
  for (const b of dialog.querySelectorAll('[data-cast]'))
    b.onclick = () => {
      const k = b.dataset.cast
      if (keys.includes(k)) casting(keys.filter((i) => i !== k))
      else if (keys.length < 6) casting([...keys, k])
      else dialog.querySelector('p').textContent = '已选满六人，先点一下要换掉的居民。'
    }
  $('begin').onclick = () => {
    town = create(keys)
    paused = false
    rate = 1
    persist()
    if (saved) location.reload()
    else notice('无法写入新存档，请启用浏览器存储。')
  }
}
$('diary').onclick = $('news').onclick = diary
$('events').onclick = eventPicker
$('settings').onclick = settings
$('pause').onclick = () => setSpeed(0)
$('wide').onclick = () => choose(-1)
$('zoomIn').onclick = () => stage.multiply(1.28)
$('zoomOut').onclick = () => stage.multiply(1 / 1.28)
dialog.onclick = (e) => {
  const btn = e.target.closest('button')
  if (btn?.hasAttribute('data-close') || e.target === dialog) dialog.close()
  if (btn?.dataset.event && intervene(town, btn.dataset.event)) {
    dialog.close()
    persist()
    refresh()
  }
}
document.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.hasAttribute('data-hide')) choose(-1)
  if (b.dataset.focus) choose(Number(b.dataset.focus))
  if (b.dataset.rate) setSpeed(Number(b.dataset.rate))
  if (b.dataset.tab) {
    tab = b.dataset.tab
    drawPanel()
  }
}
document.addEventListener('keydown', (e) => {
  if (dialog.open) return
  if (e.key === 'Escape') choose(-1)
  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault()
    setSpeed(0)
  }
})
window.addEventListener('pagehide', persist)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) persist()
})

// Dispatch at most one model call per town. The simulation can run during
// inference; revisions invalidate decisions overtaken by a reply or a new event.
async function ask(d) {
  inFlight = { ...d, started: town.time }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 65000)
  try {
    const res = await fetch('/api/mind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: d.context, options: d.options.map((c) => c.label), cues: d.cues }),
      signal: controller.signal,
    })
    if (!res.ok) throw Error()
    const reply = await res.json()
    if (!d.options[reply.index] || typeof reply.line !== 'string') throw Error()
    result = { ...reply, source: model }
    failed = false
  } catch {
    result = { index: 0, line: '', source: '本地规则' }
    cooldown = performance.now() + 10000
    if (!failed) notice('本地推理暂不可用，已切换到规则，稍后重试')
    failed = true
  } finally {
    clearTimeout(timer)
  }
}
function advance() {
  const use = useModel && rate !== 12 && model && performance.now() >= cooldown
  // Limit the lead of the world clock over an outstanding decision. A cold
  // model must not silently convert the opening conversations to rule play.
  if (use && inFlight && !result && town.time - inFlight.started >= 6) {
    $('active').textContent = town.residents[inFlight.i].name + ' 正在思考 · ' + model
    return
  }
  minute(town)
  if (result) {
    if (use) act(town, inFlight, result.index, result.line, result.source)
    inFlight = result = null
  }
  for (const a of town.residents) {
    const prior = pending.get(a.i)
    if (prior && prior.revision !== a.revision) pending.delete(a.i)
    if (use && inFlight?.i === a.i) continue
    if (!pending.has(a.i)) {
      const d = decide(town, a)
      if (d) pending.set(a.i, d)
    }
  }
  for (const [i, d] of pending) {
    if (use && inFlight) break
    pending.delete(i)
    if (use) ask(d)
    else act(town, d, 0)
  }
  if (town.time % 8 === 0) persist()
  refresh()
}

let previous = 0
function frame(now) {
  const dt = Math.min(0.12, (now - previous) / 1000)
  if (dt < 0.016) return requestAnimationFrame(frame)
  previous = now
  const running = !paused && !dialog.open && !document.hidden
  if (running) {
    time += dt * Math.min(1.8, rate)
    tick += dt * 2 * rate
    while (tick >= 1) {
      tick--
      advance()
    }
  }
  stage.render(time, running ? dt * Math.min(2, rate) : 0, dt, inFlight?.i)
  requestAnimationFrame(frame)
}
async function start() {
  const [atlas, mind] = await Promise.all(
    ['/games/tetris/actors/cast.json', '/api/mind'].map((path) => fetch(path).then((r) => r.json())),
  )
  cast = atlas.map(({ key, name }) => ({ key, name }))
  model = mind.model
  restore()
  roster()
  stage = view(town, choose)
  drawSpeed()
  persist()
  stage.render(0, 0, 0.06, -1)
  $('loading').hidden = true
  requestAnimationFrame(frame)
}
start().catch((error) => {
  $('loading').textContent = '小镇加载失败，请检查浏览器的 WebGL 支持并刷新。'
  console.error(error)
})
