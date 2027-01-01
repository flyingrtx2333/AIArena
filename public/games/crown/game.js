import { playEvent, playCut } from './foley.js'
import { drawMap } from './map.js'

const $ = (s) => document.querySelector(s)
const $$ = (s) => [...document.querySelectorAll(s)]
const base = '/api/games/crown/'
const movie = $('#movie'),
  stage = $('#stage'),
  bar = $('#scrub')
const colors = [
  '#e6bd77',
  '#8ac6ec',
  '#a7dfbf',
  '#e89d78',
  '#c5a1dd',
  '#e6d5a2',
  '#dbe1ec',
  '#e16e55',
  '#ff6549',
]
const symbols = [
  'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM12 5v13M7 10h10',
  'M4 20 16 8m0 3V3m-4 4h8M6 4v5M3 6h6m7 9v5m-3-3h6',
  'M9 3h6v6h6v5h-6v7H9v-7H3V9h6z',
  'M4 4q16-1 16 16L4 4zm-1 17L19 5m-5-1h6v6',
  'M3 21 18 6m-8 14-6-6m4-1 8-10 5-1-1 5-10 9',
  'M4 4 20 20M3 17l4 4m10-18 4 4M4 20 20 4m-3 17 4-4M3 7l4-4',
]
let data,
  running = false,
  hidden = true,
  view = 'map',
  follow = 0,
  second = 0,
  last = 0
let world,
  boot,
  stateKey = '',
  lastEvent = -1,
  clock = 0,
  sound = false,
  context
let waiting = false,
  generation = 0,
  poll,
  loadId = 0
let split = false,
  guess = -1,
  disclosed = false,
  selectedLine
const icon = (path) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>'
const fmt = (s) =>
  [Math.floor(s / 60), Math.floor(s % 60)].map((n) => String(n).padStart(2, '0')).join(':')
const duration = () => data.frames.length * data.step
const tag = (type, text, cls = '') => {
  const el = document.createElement(type)
  el.textContent = text
  el.className = cls
  return el
}
const report = (text) => {
  $('#message').textContent = text
}
async function api(key, body) {
  const res = await fetch(
    base + key,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const result = await res.json()
  if (!res.ok) throw Error(result.error || '战局读取失败，请检查站长权限')
  return result
}
function seat(i) {
  const el = tag('button', '', 'hero')
  el.style.setProperty('--color', colors[i])
  el.dataset.seat = String(i + 1)
  el.innerHTML =
    '<span class="emblem">' +
    icon(symbols[i]) +
    '</span><span><b></b><small></small><em></em><small class="model"></small></span><span class="hp"><span></span><i></i></span>'
  el.querySelector('b').textContent = data.names[i]
  el.querySelector('small').textContent = data.jobs[i]
  el.querySelector('.model').textContent = data.models[i]?.split(':').at(-1) || '本地 AI'
  el.title = '跟随 ' + data.names[i]
  el.onclick = () => {
    follow = i
    setView('world')
  }
  return el
}
function markTime(e) {
  if (e.kind === 'bell')
    return e.text.includes('戴上') ? '持冠撤离' : e.text.includes('掉落') ? '争夺断冠' : '解除封印'
  if (e.kind === 'kill' && e.a < 6) return hidden ? '队伍遇险' : data.names[e.a] + '倒下'
  if (e.kind === 'curse') return '暗中施法'
  if (e.kind === 'poison') return '毒发'
}
function chapters() {
  let points = [[0, '东门集结']]
  for (const e of data.events) {
    if (hidden && e.secret) continue
    let label = markTime(e)
    if (e.kind === 'hit' && e.b === 8) label = '王城交锋'
    if (!label || points.some((p) => p[1] === label)) continue
    const t = e.t * data.step
    if (label === '持冠撤离' && points.length > 1 && t - points.at(-1)[0] < 1) points.pop()
    if (t - points.at(-1)[0] >= 2 || label === '暗中施法' || label === '持冠撤离')
      points.push([t, label])
  }
  const pursuit = data.events.find(
    (e) => e.kind === 'hit' && e.a < 6 && e.b < 6 && e.t * data.step > points.at(-1)[0] + 2,
  )
  if (pursuit) points.push([pursuit.t * data.step, '队内交锋'])
  if (data.winner && duration() - points.at(-1)[0] > 10) points.push([duration() - 7, '最后七秒'])
  const row = $('#chapters'),
    marks = $('#marks')
  row.replaceChildren()
  marks.replaceChildren()
  for (const [time, name] of points) {
    const b = tag('button', name)
    b.append(tag('time', fmt(time)))
    b.dataset.time = time
    b.onclick = () => {
      seek(time)
      play(true)
    }
    row.append(b)
    let i = tag('i', '')
    i.style.left = (time / duration()) * 100 + '%'
    marks.append(i)
  }
}
function diary(t, end) {
  const filter = $('#filter').value,
    pane = $('#events')
  const visible = data.events.filter(
    (e) => e.t <= t && (end || (e.kind !== 'end' && (!hidden || !e.secret))),
  )
  const rows = visible.filter(
    (e) => filter === 'all' || (filter === 'say' ? e.kind === 'say' : e.kind !== 'say'),
  )
  const key = rows.length + '-' + filter + '-' + hidden + '-' + end
  if (key !== stateKey) {
    const bottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 28
    const els = rows.map((e) => {
      const b = tag('button', '', e.kind)
      b.append(tag('time', fmt(e.t * data.step)), tag('span', (e.quiet ? '低语 · ' : '') + e.text))
      b.onclick = () => {
        seek(e.kind === 'end' ? duration() : e.t * data.step, e)
      }
      return b
    })
    pane.replaceChildren(...els)
    if (bottom || !stateKey) pane.scrollTop = pane.scrollHeight
    stateKey = key
  }
  const recent = visible.filter((e) => e.kind === 'say' && t - e.t < 60)
  const latest = recent.at(-1)?.t
  const lines = recent.filter((e) => e.t === latest)
  // A chosen quote, followed hero or revealed spell takes precedence.
  const speaker =
    selectedLine?.kind === 'say' && selectedLine.t === latest
      ? selectedLine.a
      : view === 'world'
        ? follow
        : visible.find((e) => e.kind === 'curse' && e.t === latest)?.a
  if (speaker != null) lines.sort((a, b) => Number(b.a === speaker) - Number(a.a === speaker))
  const e = lines[Math.floor((t - latest) / 9)]
  const sub = $('#caption')
  const clue = visible.findLast(
    (e) => ['curse', 'poison', 'kill', 'trace', 'bell'].includes(e.kind) && t - e.t < 7,
  )
  if (e && !(clue?.kind === 'poison')) {
    const [actor, ...rest] = e.text.split('：')
    sub.replaceChildren(tag('span', actor), document.createTextNode(rest.join('：')))
  } else sub.textContent = clue?.text || ''
}
function bind(d) {
  data = d
  const playback = d.renderer === 'webgl' ? 'WebGL' : 'UE5'
  $('[data-view=movie]').textContent = playback + ' 回放'
  bar.max = duration()
  stateKey = ''
  $('#roster').replaceChildren(...d.names.slice(0, 6).map((n, i) => seat(i)))
  $('#labels').replaceChildren(...d.names.map((n) => tag('span', n, 'tag')))
  $('#source').textContent = waiting
    ? '模型决策中'
    : !d.models.length
      ? '本地推演'
      : d.movie
        ? '首局回放 · ' + playback
        : '六模型回放'
  const fails = d.decisions.filter((x) => !x.ok).length
  if (fails) $('#source').textContent += ' · ' + fails + ' 次托管'
  $('[data-view=movie]').hidden = !d.movie
  chapters()
}
async function setView(v) {
  view = v
  stage.dataset.mode = v
  $('#split').hidden = v === 'map'
  const key = ++loadId
  for (const k of ['map', 'movie', 'world']) $('#' + k).hidden = k !== v
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v))
  report('')
  if (v !== 'movie') movie.pause()
  if (v === 'world') {
    if (!world) {
      const resume = running
      play(false)
      report('载入角色与地形…')
      try {
        boot ??= import('./world.js').then((m) => m.createWorld($('#world'), base, colors))
        world = await boot
        if (key !== loadId) return
        report('')
        if (resume) play(true)
      } catch (err) {
        boot = null
        if (key !== loadId) return
        setView('map')
        report('无法加载 3D 资源，已切到战术地图')
        setTimeout(() => report(''), 3500)
        return
      }
    }
    world.focus(follow)
  }
  if (v === 'movie') {
    movie.currentTime = second
    if (running) play(true)
  }
  last = 0
  draw()
}
function interpolate(a, b, v) {
  return a.map((x, i) => x + (b[i] - x) * v)
}
function sample(i, v) {
  const frame = data.frames[i],
    next = data.frames[i + 1] || frame
  const units = frame.units.map((raw, k) => {
    const a = view === 'map' ? raw : frame.blocking?.[k] || raw
    const b = view === 'map' ? next.units[k] : next.blocking?.[k] || next.units[k]
    const [x, y] = interpolate(a.slice(0, 2), b, v)
    return [x, y, a[2] + (((((b[2] - a[2]) % 360) + 540) % 360) - 180) * v, ...raw.slice(3)]
  })
  let cam = frame.cam
  if (cam && next.cam[7] === cam[7]) {
    cam = interpolate(cam, next.cam, v)
    cam[5] = frame.cam[5] + (((next.cam[5] - frame.cam[5] + 540) % 360) - 180) * v
  }
  return { ...frame, cam, units }
}
function project(frame, i) {
  const [x, y] = frame.units[i],
    h = [2.13, 1.97, 2.1, 1.97, 1.89, 2.18, 1.65, 2.13, 4.08][i]
  if (view === 'world') return world?.project(i, h)
  if (!frame.cam) return
  const [cx, cy, cz, , pitch, yaw, fov] = frame.cam
  const rad = Math.PI / 180,
    theta = yaw * rad,
    phi = pitch * rad
  const along = Math.cos(theta) * (x - cx) + Math.sin(theta) * (y - cy)
  const depth = Math.cos(phi) * along + Math.sin(phi) * (h - cz)
  if (depth < 0.6 || depth > 12) return
  const right = Math.cos(theta) * (y - cy) - Math.sin(theta) * (x - cx)
  const up = (h - cz) * Math.cos(phi) - along * Math.sin(phi)
  const scale = 0.5 / (Math.tan((fov * rad) / 2) * depth)
  const w = Math.min(stage.clientWidth, (stage.clientHeight * 16) / 9)
  return [stage.clientWidth / 2 + right * w * scale, stage.clientHeight / 2 - up * w * scale, depth]
}
function labels(frame) {
  const seen = []
  const pane = $('#labels')
  pane.hidden = view === 'map'
  if (pane.hidden) return
  const list = frame.units
    .map((u, i) => ({ i, pt: project(frame, i) }))
    .filter((v) => v.pt && frame.units[v.i][3])
    .sort((a, b) => a.pt[2] - b.pt[2])
  for (const el of pane.children) el.hidden = true
  for (const {
    i,
    pt: [x, y, depth],
  } of list) {
    if (
      y < 30 ||
      x < 25 ||
      x > stage.clientWidth - 25 ||
      y > stage.clientHeight * 0.89 ||
      (x < stage.clientWidth * 0.36 && y < stage.clientHeight * 0.2) ||
      (!$('#king').hidden &&
        Math.abs(x / stage.clientWidth - 0.5) < 0.15 &&
        y < stage.clientHeight * 0.19) ||
      seen.some(
        ([a, b, z]) =>
          Math.abs(x - a) < Math.max(53, (stage.clientWidth * 0.24) / z) &&
          Math.abs(y - b) < Math.max(24, (stage.clientWidth * 0.53) / z),
      )
    )
      continue
    seen.push([x, y, depth])
    const el = pane.children[i]
    const id = hidden ? frame.units[i][5] : i
    const impact = data.events.findLast(
      (e) =>
        e.t <= frame.t &&
        frame.t - e.t < 3 &&
        (((e.kind === 'hit' || e.kind === 'heal') && e.b === i) || (e.kind === 'poison' && e.a === i)),
    )
    const delta = impact?.kind === 'heal' ? ' +26' : impact ? ' −' + impact.amount : ''
    const name = data.names[id] + delta
    if (el.textContent !== name) el.textContent = name
    el.classList.toggle('hurt', !!impact && impact.kind !== 'heal')
    el.classList.toggle('heal', impact?.kind === 'heal')
    el.style.setProperty('--color', colors[id])
    el.classList.toggle('crowned', frame.holder === i)
    el.hidden = false
    el.style.left = x + 'px'
    el.style.top = y + 'px'
  }
}
function draw() {
  if (!data) return
  const value = second / data.step,
    t = Math.min(data.frames.length - 1, Math.floor(value))
  const f = sample(t, value - t)
  const end = !!data.winner && second >= duration() - 0.01
  const reveal = !hidden || end
  const boss = f.units[8][3]
  $('#king').hidden = !(boss > 0 && boss < data.hp[8])
  if (view === 'world' && world) world.draw(data, f, second, follow, hidden)
  if (view === 'map') drawMap($('#map'), data, f, colors, hidden)
  $('#overview').hidden = !split || view === 'map'
  if (!$('#overview').hidden)
    drawMap($('#overview'), data, f.blocking ? data.frames[t] : f, colors, hidden, true)
  labels(f)
  if (t === clock && lastEvent === view + follow + hidden + end) return
  lastEvent = view + follow + hidden + end
  clock = t
  const alive = f.units.slice(0, 6).filter((u) => u[3]).length
  $('#alive').textContent = alive + ' / 6'
  disclosed ||= reveal || !!f.units[data.ghost][6]
  $('#guess').textContent = guess < 0 ? '猜恶灵' : '猜 · ' + data.names[guess]
  $('#guess').disabled = disclosed
  $$('.hero').forEach((el, i) => {
    const u = f.units[i],
      hp = u[3],
      show = reveal || u[6]
    el.classList.toggle('dead', !hp)
    el.classList.toggle('active', view === 'world' && follow === i)
    el.querySelector('.hp span').textContent = hp || '阵亡'
    el.querySelector('.hp').style.setProperty('--life', Math.min(100, (100 * hp) / data.hp[i]) + '%')
    el.querySelector('em').textContent =
      (i === data.ghost && show ? '恶灵' : '') + (i === f.holder ? ' ♛ 持冠' : '')
  })
  $('#location').textContent =
    view === 'world' ? '跟随 · ' + data.names[follow] : view === 'map' ? '全境' : '第一章  /  恶灵同行'
  $('#goal').textContent = f.goal
  const meter = $('#king meter')
  meter.max = data.hp[8]
  meter.value = boss
  movie.style.filter = f.dark ? 'brightness(.77) saturate(.6)' : ''
  bar.value = second
  bar.style.setProperty('--played', (100 * second) / duration() + '%')
  $('#clock').textContent = fmt(second) + ' / ' + fmt(duration())
  const chapters = $$('#chapters button')
  const active = chapters.findLast((el) => Number(el.dataset.time) <= second)
  chapters.forEach((b) => b.classList.toggle('active', b === active))
  diary(t, end)
  $('#outcome').hidden = !end
  if (end) {
    $('#outcome h2').textContent = data.winner === '王城' ? '王城沦陷' : data.winner + '获胜'
    $('#outcome p').textContent =
      '潜伏恶灵 · ' +
      data.names[data.ghost] +
      (f.holder != null ? '　持冠者 · ' + data.names[f.holder] : '')
    $('#verdict').textContent =
      guess < 0 ? '' : guess === data.ghost ? '猜对了！' : '你猜的是' + data.names[guess]
  }
}
function seek(t, event) {
  selectedLine = event
  second = Math.min(duration(), Math.max(0, t))
  if (view === 'movie') movie.currentTime = second
  stateKey = ''
  lastEvent = -1
  last = 0
  draw()
}
function play(v) {
  if (!data) return
  if (v && second >= duration() - 0.01) seek(0)
  running = v
  last = 0
  if (!v) movie.pause()
  else if (view === 'movie')
    movie.play().catch((e) => {
      if (e.name !== 'AbortError') play(false)
    })
  $('#play').innerHTML = icon(v ? 'M8 5v14m8-14v14' : 'M6 4v16l13-8z')
  $('#play').setAttribute('aria-label', v ? '暂停' : '播放')
}
let mix
function fx(e) {
  if (!sound || !context) return
  const frame = data.frames[e.t]
  const target = frame && e.b >= 0 && view !== 'map' && project(frame, e.b)
  const pan = target ? Math.max(-0.85, Math.min(0.85, (target[0] / stage.clientWidth - 0.5) * 1.6)) : 0
  playEvent(context, mix, data, e, context.currentTime, pan)
}
function loop(now) {
  if (running) {
    const prev = second
    second = Math.min(
      duration(),
      view === 'movie'
        ? movie.ended
          ? duration()
          : movie.currentTime
        : second + (last ? Math.min(0.25, (now - last) / 1000) : 0) * Number($('#speed').value),
    )
    last = now
    if (sound && second - prev < 0.6) {
      for (const cut of data.edges || (view === 'world' && world?.cuts(data)) || []) {
        const start = cut.t * data.step - (cut.a === 8 ? 0.216 : 0.152)
        if (start > prev && start <= second)
          playCut(context, mix, cut, context.currentTime, Number($('#speed').value))
      }
      for (const e of data.events) if (e.t * data.step > prev && e.t * data.step <= second) fx(e)
    }
    if (second >= duration() - 0.01) play(false)
    draw()
  }
  requestAnimationFrame(loop)
}
async function show(d) {
  play(false)
  second = 0
  follow = 0
  lastEvent = -1
  guess = -1
  disclosed = false
  selectedLine = null
  hidden = true
  $('#secret').setAttribute('aria-pressed', 'true')
  $('#secret').textContent = '悬疑模式'
  bind(d)
  if (d.movie) {
    movie.src = base + 'movie'
    movie.playbackRate = Number($('#speed').value)
  }
  await setView(d.movie ? 'movie' : 'map')
  play(true)
}
async function watch(id) {
  const res = await api('status')
  if (generation !== id) return
  if (res.status === 'error') throw Error(res.error)
  waiting = res.status === 'playing'
  if (res.replay) {
    if (data?.seed === res.seed) {
      const atEdge = !running && second >= duration() - 0.02
      if (res.replay.frames.length !== data.frames.length || res.replay.winner !== data.winner) {
        bind(res.replay)
        lastEvent = -1
        draw()
      }
      if (atEdge && second < duration() - 0.01) play(true)
    } else await show(res.replay)
  }
  if (waiting) {
    $('#source').textContent = '决策中 · 第 ' + (res.beat + 1) + ' 轮'
    if (!res.replay) report('六名冒险者正在选择路线…')
    poll = setTimeout(() => watch(id).catch((e) => report(e.message)), 1800)
  }
}
async function open(mode) {
  const id = ++generation
  clearTimeout(poll)
  waiting = false
  report('')
  $('#choose').close()
  play(false)
  try {
    if (mode === 'models' || mode === 'current') {
      if (mode === 'models') await api('start', { mode, confirm: true })
      await watch(id)
    } else {
      const d = mode === 'first' ? await api('premiere') : await api('start', { mode: 'local' })
      if (id === generation) await show(d)
    }
  } catch (err) {
    report(err.message)
  }
}
$('#play').onclick = () => play(!running)
movie.onclick = () => play(!running)
bar.oninput = () => {
  if (data) seek(Number(bar.value))
}
$('#speed').onchange = (e) => {
  movie.playbackRate = Number(e.target.value)
}
$('#secret').onclick = () => {
  hidden = !hidden
  $('#secret').setAttribute('aria-pressed', String(hidden))
  $('#secret').textContent = hidden ? '悬疑模式' : '全知模式'
  if (data) {
    chapters()
    draw()
  }
}
$('#filter').onchange = () => {
  lastEvent = -1
  draw()
}
$('#split').onclick = () => {
  split = !split
  $('#split').setAttribute('aria-pressed', String(split))
  $('#split').classList.toggle('active', split)
  draw()
}
$('#guess').onclick = () => {
  if (!data || disclosed) return
  const dialog = $('#guessing')
  $('#suspects').replaceChildren(
    ...data.names.slice(0, 6).map((name, i) => {
      const b = tag('button', name + ' · ' + data.jobs[i], i === guess ? 'active' : '')
      b.onclick = () => {
        guess = i
        lastEvent = -1
        draw()
        dialog.close()
      }
      return b
    }),
  )
  modal(dialog)
}
function updateSize() {
  const large = document.fullscreenElement === stage || stage.classList.contains('expanded')
  const name = large ? '退出全屏' : '全屏'
  $('#wide').title = name
  $('#wide').setAttribute('aria-label', name)
  draw()
}
document.addEventListener('fullscreenchange', updateSize)
$('#wide').onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (stage.classList.contains('expanded')) stage.classList.remove('expanded')
  else {
    // In embedded browsers the API may exist while its permission is denied.
    if (document.fullscreenEnabled && stage.requestFullscreen) {
      try {
        await stage.requestFullscreen()
        return
      } catch {
        // Use the whole viewport without leaving the browser.
      }
    }
    stage.classList.add('expanded')
  }
  updateSize()
}
function mute() {
  $('#sound').innerHTML = icon(
    'M3 9h4l5-4v14l-5-4H3z' + (sound ? 'M16 8q4 4 0 8M19 5q7 7 0 14' : 'M16 9l6 6m0-6-6 6'),
  )
  movie.muted = !sound
  $('#sound').title = sound ? '关闭声音' : '开启声音'
}
$('#sound').onclick = () => {
  if (!context) {
    context = new AudioContext()
    mix = context.createGain()
    mix.connect(context.createDynamicsCompressor()).connect(context.destination)
  }
  context.resume()
  sound = !sound
  mix.gain.setTargetAtTime(sound ? 1 : 0, context.currentTime, 0.008)
  mute()
  if (sound) fx({ kind: 'bell' })
}
$$('[data-view]').forEach(
  (b) =>
    (b.onclick = () => {
      if (data) setView(b.dataset.view)
    }),
)
function modal(dialog) {
  const resume = running
  play(false)
  const id = generation
  dialog.addEventListener(
    'close',
    () => {
      if (resume && id === generation) play(true)
    },
    { once: true },
  )
  dialog.showModal()
}
$('#rules').onclick = () => modal($('#guide'))
$('#new').onclick = async () => {
  modal($('#choose'))
  const res = await api('status').catch(() => ({ status: 'idle' }))
  $('#current').hidden = !res.replay && res.status !== 'playing'
  $('#current small').textContent = res.status === 'playing' ? '本局进行中' : '回看六模型试局'
  $('#models').disabled = res.status === 'playing'
}
$$('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()))
for (const key of ['first', 'random', 'current', 'models']) $('#' + key).onclick = () => open(key)
$('#again').onclick = () => {
  seek(0)
  play(true)
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && stage.classList.contains('expanded')) {
    stage.classList.remove('expanded')
    updateSize()
    return
  }
  if (!data || $('dialog[open]') || /SELECT|INPUT/.test(e.target.tagName)) return
  if (e.code === 'Space') {
    e.preventDefault()
    play(!running)
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    seek(second + (e.key === 'ArrowRight' ? 5 : -5))
  }
})
movie.addEventListener('error', () => {
  if (data && view === 'movie') {
    setView('map')
    report('回放暂不可用，已切换战术地图')
  }
})
window.addEventListener('resize', () => draw())
$('#world').addEventListener('adjust', () => draw())
mute()
requestAnimationFrame(loop)
open('first').then(() => {
  const start = Number(new URLSearchParams(location.search).get('t'))
  if (generation === 1 && data && Number.isFinite(start) && start > 0 && start < duration()) seek(start)
})
