import { origins, enact, names, dailyView } from './origins.js'
import { begin, tick, steps, verbs } from './town.js'
import { dayOf, phaseOf, daylight, phases } from './life.js'
import { grid, Z } from './perception.js'
import { clamp, mix, R, H, SEA, B, foliage } from './world.js'
import record from './origins-record.js'
import { sense } from './senses.js'
import { isRejected, subscribe } from './broadcast.js'

export const initialState = (living = false) => origins(record.seed, living)
const $ = (id) => document.getElementById(id)
const colors = ['#ffc465', '#78e6d0', '#ffb6ee', '#8ac8ff', '#b5e66d', '#ff9086']
const label = (n) => '第 ' + dayOf(n) + ' 天 · ' + phaseOf(n)
const stamp = (n) => 'D' + dayOf(n) + ' ' + phaseOf(n)
const num = (value, fallback, max) => clamp(parseInt(value, 10) || fallback, 1, max)
const interpersonal = (d, i) =>
  ['approach', 'give'].includes(d.act) ||
  names.some((name, j) => j !== i && (d.say || d.shout || '').includes(name))
const notable = (d) => !['wait', 'idle'].includes(d.act) || d.say || d.sign || d.shout || d.eat
// Only public sounds the listener actually heard *before* making this plan.
// Hearing the same line while executing a plan cannot explain an earlier decision.
export function decisionInbox(p, n, decisions) {
  const i = names.indexOf(p.name)
  let end = n
  while (end > 0 && !decisions[end - 1][i]) end--
  let start = end - 1
  while (start > 0 && !decisions[start - 1][i]) start--
  return p.heard.filter(
    (m) => m.turn >= start && m.turn < end && m.by !== p.name && ['say', 'shout', 'music'].includes(m.kind),
  )
}

export function exchanges(actors, decisions) {
  const pairs = []
  for (const listener of actors) {
    for (const second of listener.heard) {
      if (second.by === listener.name || !['say', 'shout', 'music'].includes(second.kind)) continue
      const player = actors.find((p) => p.name === second.by)
      const first = decisionInbox(player, second.turn, decisions).findLast(
        (m) =>
          m.by === listener.name &&
          (m.text === second.text ||
            (m.text.includes(player.name) && second.text.includes(listener.name)) ||
            (m.kind === 'music' && second.kind === 'music')),
      )
      if (first) pairs.push([first, second])
    }
  }
  return pairs.sort((a, b) => b[1].turn - a[1].turn)
}

// Same verb, same resident, previous attempt incomplete, fresh decision in
// between. Targets may differ. This is an index into evidence, not a learning score.
export function retryHistory(history, turns, decisions, seat) {
  const previous = new Map()
  let decision = -1
  return history.map((h, k) => {
    if (decisions[k][seat]) decision = k
    const { act } = turns[k][seat]
    const last = previous.get(act)
    previous.set(act, k)
    return last != null && last < decision && history[last].failure ? last : null
  })
}

const actionLabel = (d) =>
  d.act === 'wait'
    ? d.shout
      ? '喊话'
      : d.say
        ? '说话'
        : d.sign
          ? '留字'
          : d.eat
            ? '吃果'
            : verbs.wait
    : isRejected(d)
      ? '指令无效'
      : verbs[d.act]

function formatSense(key, value) {
  if (key === '火' && !value?.length) return '未见'
  if (key === '手脚' && value) return value[0] + ' · ' + (value[1] ? '受阻' : '未受阻')
  if (Array.isArray(value) && !value.length) return '—'
  if (value == null) return '—'
  if (key === '身体') return '体力 ' + value[0] + '　湿度 ' + value[1]
  if (key === '气温') return value + ' °C'
  if (key === '直射光') return value.length === 1 ? '0' : value[0] + '　方向 [' + value.slice(1) + ']'
  if (key === '球') return '[' + value + ']'
  if (Array.isArray(value)) {
    return value
      .map((v) => {
        if (key === '声音') return v[0] + '「' + v[1] + '」'
        if (key === '四周' || key === '形状') return v[3] + ' [' + v.slice(0, 3) + ']'
        if (key === '枝果' || key === '刻字') return '[' + v.slice(0, 2) + '] ' + v[2]
        if (key === '散物') return v[0] + ' ×' + v[1] + ' [' + v.slice(2) + ']'
        if (key === '兔' || key === '火') return '[' + v + ']'
        return v[0] + ' [' + v.slice(1) + ']'
      })
      .join('　')
  }
  if (typeof value === 'object')
    return (
      Object.entries(value)
        .map(([k, v]) => k + ' ×' + v)
        .join('　') || '—'
    )
  return value
}
// Match each sign to its actual first appearance in another player's
// decision input. Replacing a sign starts a new record at that tile.
export function publicHistory(turns, agents) {
  const sources = new WeakMap(),
    deliveries = [],
    pairs = []
  const { world, actors } = initialState(Boolean(agents?.version)),
    live = new Map(),
    entries = new Map()
  for (const [k, row] of turns.entries()) {
    if ((k % 5 === 0 || k >= agents?.start) && live.size) {
      for (const [i, p] of actors.entries()) {
        if (agents?.models && !agents.decisions[k][i]) continue
        const seen = dailyView(world, actors, p).附近文字
        for (const s of seen) {
          if (p.name === s.by) continue
          const entry = live.get([s.by, ...s.at].join())
          if (entry && !entry.readers.has(p.name)) entry.readers.set(p.name, k + 1)
        }
      }
    }
    enact(world, actors, row, k + 1)
    // A take refers to the actual pile selected by the physics engine. Nearby
    // piles of the same material are distinct, even when on the same square.
    for (const pile of world.eco.drops) {
      if (sources.has(pile)) continue
      const d = row[names.indexOf(pile.by)]
      const verb = d.act === 'throw' ? '抛出' : '放下'
      sources.set(pile, {
        turn: k + 1,
        by: pile.by,
        text: verb + pile.left + ' 份' + pile.mat + '　[' + pile.at + ']',
      })
    }
    for (const p of actors) {
      const { d, n, local } = p.job
      // A recipient's most recent audible words can predate the gift by
      // days. Show both timestamps without inferring the giver's intention.
      if (agents?.version && d.act === 'give' && n > 0 && agents.decisions[k][names.indexOf(p.name)]) {
        const prior = p.heard.findLast(
          (m) => m.turn < k + 1 && m.by === d.to && (m.kind === 'say' || m.kind === 'shout'),
        )
        if (prior)
          deliveries.push([
            prior,
            { turn: k + 1, by: p.name, text: '送给' + d.to + ' ' + n + ' 份' + d.mat },
          ])
      }
      if (d.act !== 'take' || !n || local.by === p.name) continue
      const first = sources.get(local)
      if (first)
        pairs.push([
          first,
          { turn: k + 1, by: p.name, text: '拾起' + n + ' 份' + local.mat + '　[' + local.at + ']' },
        ])
    }
    row.forEach((d, i) => {
      if (d.sign === undefined) return
      const at = grid(actors[i]),
        key = [names[i], ...at].join()
      if (!d.sign) {
        live.delete(key)
        return
      }
      const entry = { at, readers: new Map(), text: d.sign, by: names[i], turn: k + 1 }
      live.set(key, entry)
      entries.set([k, i].join(), entry)
    })
  }
  // Count only an exact first public utterance by a different resident,
  // after the sign has actually entered that resident's decision input.
  const firstRead = new Map()
  if (agents?.models) {
    const spoken = names.map(() => new Map())
    for (const [k, row] of turns.entries())
      row.forEach((d, i) => {
        for (const text of [d.say, d.shout]) if (text && !spoken[i].has(text)) spoken[i].set(text, k + 1)
      })
    for (const { text, by, turn, readers } of entries.values()) {
      for (const [who, seen] of readers) {
        const said = spoken[names.indexOf(who)].get(text)
        const id = who + '/' + text
        const prior = firstRead.get(id)
        if (said >= seen && (!prior || prior[1].seen > seen))
          firstRead.set(id, [
            { text, by, turn },
            { text, by: who, turn: said, seen },
          ])
      }
    }
  }
  const readings = [...firstRead.values()].sort((a, b) => b[1].turn - a[1].turn)
  return { entries, pickups: pairs.reverse(), readings, deliveries: deliveries.reverse() }
}
function button(text, action, i) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = text
  b.onclick = action
  if (i != null) b.style.setProperty('--mark', colors[i])
  return b
}
function paint(canvas, w, actors, focus = -1) {
  const ctx = canvas.getContext('2d'),
    size = canvas.width,
    scale = size / (R * 2)
  ctx.setTransform(scale, 0, 0, scale, R * scale, R * scale)
  for (let x = -R; x < R; x++)
    for (let z = -R; z < R; z++) {
      const y = w.base(x, z)
      ctx.fillStyle =
        y < w.eco.water
          ? y < SEA - 2
            ? '#25516a'
            : '#3b798e'
          : y <= SEA + 1
            ? '#c1ae79'
            : y > 35
              ? '#ced9c8'
              : y > 28
                ? '#888c75'
                : w.top(x, z) > y + 2
                  ? '#355e4f'
                  : y > 20
                    ? '#668863'
                    : '#7a9a65'
      ctx.fillRect(x, z, 1, 1)
    }
  ctx.translate(0.5, Z + 0.5)
  for (const [i, p] of actors.entries()) {
    ctx.globalAlpha = focus < 0 || focus === i ? 1 : 0.23
    ctx.beginPath()
    for (const [x, z] of p.trail) ctx.lineTo(x, z)
    ctx.strokeStyle = '#12252b'
    ctx.lineWidth = 2.1
    ctx.stroke()
    ctx.strokeStyle = colors[i]
    ctx.lineWidth = 1.2
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  for (const [i, p] of actors.entries()) {
    ctx.beginPath()
    ctx.arc(...grid(p), focus === i ? 3.5 : 2.3, 0, Math.PI * 2)
    ctx.fillStyle = colors[i]
    ctx.fill()
    ctx.strokeStyle = '#10232b'
    ctx.lineWidth = 1
    ctx.stroke()
  }
}
function directing(row) {
  const interest = (d) =>
    (({
      give: 12,
      kick: 10,
      play: 10,
      throw: 10,
      build: 9,
      plant: 9,
      light: 9,
      approach: 7,
      go: 6,
      wait: 0,
      idle: 0,
    })[d.act] ?? 4) + (d.shout ? 6 : d.say ? 3 : d.sign ? 2 : 0)
  const scores = row.map(interest),
    best = Math.max(...scores)
  return best ? scores.indexOf(best) : -1
}

export function chronicle(initial, scene, game, query, agents = null) {
  if (
    agents &&
    (agents.seed !== record.seed ||
      ![0, record.turns.length].includes(agents.start) ||
      agents.names.join() !== names.join())
  )
    throw Error('回放与世界不匹配')
  const turns = agents ? [...record.turns.slice(0, agents.start), ...agents.turns] : record.turns
  const start = agents?.start ?? 0
  const live = Boolean(agents?.version)
  let days = Math.ceil(turns.length / 5)
  let tracking = false,
    status = agents?.status
  let historyIndex,
    outcomes,
    selectedDay = dayOf(start + 1)
  const decisionAt = (n, i) => agents?.decisions[n - start - 1]?.[i]
  const models = agents?.models
  const kimi = live || query.get('experiment') === 'senses-kimi'
  const immediate = kimi || query.get('experiment') === 'senses'
  const modelName = (i) =>
    models[i]
      .split('|')[1]
      .replace(/^nvidia\//, 'NVIDIA ')
      .replace(/^workbuddy_4080:kimi-k(.*)-flash$/, 'WorkBuddy · Kimi K$1 Flash')
      .replace(':free', '')
      .replace('-4bit', '')
      .replace('-Instruct', '')
  const originOf = (n, i) => {
    if (!agents || n <= start) return '清晨日程'
    if (isRejected(turns[n - 1][i])) return '本时段决定 · 指令无效'
    if (turns[n - 1][i].act === 'idle') return decisionAt(n, i) ? '本时段决定 · 空档' : '空档'
    if (decisionAt(n, i)) return '本时段决定'
    let k = n - 1
    while (k > start && !decisionAt(k, i)) k--
    return '沿用' + stamp(k) + '的计划'
  }
  let { world: w, actors } = initial
  const canvas = $('world'),
    view = game.player
  const watch = $('watch')
  watch.replaceChildren($('tags'))
  watch.hidden = false
  watch.className = 'chronicle'
  watch.insertAdjacentHTML(
    'beforeend',
    `
 <div class="seasonBar plate"><b id="seasonDate"></b><span id="skyNow"></span></div>
 <button id="fieldMap" class="plate" aria-label="查看全岛足迹"><canvas width="224" height="224"></canvas><span>足迹 ↗</span></button>
 <aside id="crew" class="plate">
 <div class="crewHead"><button id="director">自动跟拍</button><button id="annals">百日纪事</button><button id="minimize" aria-label="收起玩家">−</button></div>
 <div id="seats"></div></aside>
 <div class="plate reel">
 <button id="incoming" hidden></button>
 <div id="excerpt"></div>
 <div class="scrub">
 <button class="gold" id="roll"></button>
 <button id="prevDay" aria-label="前一天">‹</button>
 <output id="calendar"></output>
 <button id="nextDay" aria-label="后一天">›</button>
 <input id="seek" aria-label="时段" type="range" min="1" step="1">
 <button id="rate">1×</button>
 <button id="nextEvent">下一件事</button>
 </div></div>`,
  )
  const edge = document.createElement('button')
  if (live) {
    edge.id = 'broadcast'
    watch.querySelector('.seasonBar').prepend(edge)
    edge.onclick = () => {
      tracking = status !== 'finished'
      seek(turns.length, tracking)
    }
  }
  function liveStatus() {
    if (!live) return
    const state = {
      finished: '已完结',
      paused: '已中断',
      retry: '模型重试中',
      offline: '重连中',
      login: '需登录',
      delayed: '等待响应',
    }
    edge.dataset.state = tracking ? status : 'review'
    edge.textContent = state[status] || (tracking ? '直播中' : '回到直播')
    if (!tracking && status === 'finished')
      edge.textContent = current === turns.length ? '已完结' : '到结尾'
    edge.title = '最新 · ' + label(turns.length)
    edge.setAttribute('aria-label', edge.textContent + ' · ' + edge.title)
  }
  const bookTitle = live
    ? '百日原野 · Kimi'
    : immediate
      ? kimi
        ? '初见原野 · Kimi'
        : '初见原野'
      : models
        ? '六种心声'
        : agents
          ? '独立智能体'
          : '文明起源'
  $('place').querySelector('strong').textContent = bookTitle
  if (agents) $('annals').textContent = '决策记录'
  $('place').querySelector('a').href = '/games/wilds?matches'
  $('place').querySelector('a').title = '其他对局'
  $('place').querySelector('a').setAttribute('aria-label', '其他对局')
  $('seek').max = turns.length
  let focus = query.has('follow') ? num(query.get('follow'), 1, 6) - 1 : -1
  let selected = 0,
    step = steps,
    playing = false,
    rate = 1,
    rest = 0,
    pause = 0
  let yaw = 0.18,
    tilt = 0.42,
    zoom = 1,
    drag,
    hour,
    figures = []
  let current = 1,
    session = '足迹',
    filter = '动态',
    term = query.get('q') || '',
    seat = -1
  const tags = names.map((name, i) => {
    const tag = button(name, () => follow(i), i)
    tag.className = 'tag'
    tag.prepend(document.createElement('i'))
    return tag
  })
  $('tags').replaceChildren(...tags)
  const seats = names.map((name, i) => {
    const b = button('', () => follow(i), i)
    b.innerHTML = '<b></b><span></span>'
    b.firstChild.textContent = name
    return b
  })
  $('seats').replaceChildren(...seats)
  function publicInbox(p) {
    if (models) return decisionInbox(p, current, agents.decisions)
    return p.heard.filter(
      (m) => m.turn === current - 1 && m.by !== p.name && ['say', 'shout', 'music'].includes(m.kind),
    )
  }
  function display() {
    const c = step === steps ? w.island.previous : w.island.weather
    w.island.display = c

    $('seasonDate').textContent = c.season + ' · ' + label(current)
    $('skyNow').textContent = c.sky + '  ' + c.temp + '°C'
    $('calendar').textContent = dayOf(current) + ' / ' + (live ? 100 : days)
    liveStatus()
    $('seek').value = current
    $('seek').setAttribute('aria-valuetext', label(current))
    $('nextDay').disabled = dayOf(current) === days
    $('prevDay').disabled = dayOf(current) === 1
    $('nextEvent').disabled = !turns.slice(current).some((row) => row.some(notable))
    for (const [i, p] of actors.entries()) {
      seats[i].lastChild.textContent = isRejected(turns[current - 1][i])
        ? '指令无效'
        : step === steps
          ? (models && (p.shout || p.say)) || p.result
          : actionLabel(p.job.d)
      if (agents) seats[i].dataset.choice = decisionAt(current, i) ? 'now' : 'prior'
      seats[i].title =
        (models ? modelName(i) + ' · ' : '') + seats[i].lastChild.textContent + ' · ' + originOf(current, i)
      seats[i].setAttribute('aria-pressed', i === selected)
    }
    $('director').setAttribute('aria-pressed', focus < 0)
    const p = actors[selected],
      d = p.job.d
    const text = isRejected(turns[current - 1][selected])
      ? '指令无效'
      : step === steps
        ? p.shout || p.say || (d.sign ? '留字 · ' + d.sign : '') || p.result
        : verbs[d.act]
    const audience =
      step === steps && (p.say || p.shout)
        ? actors
            .filter(
              (q) =>
                q !== p &&
                q.heard.some(
                  (m) => m.by === p.name && m.turn === current && m.kind === (p.shout ? 'shout' : 'say'),
                ),
            )
            .map((q) => q.name)
        : null
    $('excerpt').textContent =
      p.name +
      '　' +
      text +
      (audience ? '　· ' + (audience.length ? audience.join('、') + '听见了' : '无人听见') : '')
    const heard = agents && current > start ? publicInbox(p).at(-1) : null
    const incoming = $('incoming')
    incoming.hidden = !heard
    if (heard) {
      incoming.textContent = '↖ ' + stamp(heard.turn) + ' 听见　' + heard.by + '　' + heard.text
      incoming.title = incoming.textContent
      incoming.onclick = () => {
        focus = names.indexOf(heard.by)
        seek(heard.turn)
      }
    }
    $('excerpt').title = $('excerpt').textContent
    $('excerpt').style.setProperty('--mark', colors[selected])
    if (step === steps) paint($('fieldMap').firstChild, w, actors)
  }
  function running(value) {
    playing = value
    if (!value) tracking = false
    liveStatus()
    $('roll').textContent = playing ? '暂停' : '播放'
    $('roll').setAttribute('aria-label', $('roll').textContent)
  }
  function follow(i) {
    focus = i
    if (i >= 0) selected = i
    else selected = Math.max(0, directing(turns[current - 1]))
    display()
    camera(2)
  }
  function seek(n, autoplay = false) {
    n = clamp(n, 1, turns.length)
    if (n < w.turnCount || step < steps) {
      const fresh = initialState(live)
      // Restore the old edited columns as well as the new ones
      // when scrubbing back past a construction, a fire or a felled tree.
      for (const [id] of w.changes) {
        const cell = Math.floor(id / H),
          x = Math.floor(cell / (2 * R)) - R,
          z = (cell % (2 * R)) - R
        if (w.cells[id] !== fresh.world.cells[id]) {
          fresh.world.markDirty(x, z)
        }
      }
      scene.reset(fresh.world)
      w = game.world = fresh.world
      actors = fresh.actors
    }
    while (w.turnCount < n) enact(w, actors, turns[w.turnCount], w.turnCount + 1)
    current = n
    step = steps
    rest = pause = 0
    figures = actors.map((p) => ({ ...p }))
    selected = focus >= 0 ? focus : Math.max(0, directing(turns[current - 1]))
    hour = daylight[(current - 1) % 5]
    running(autoplay && (n < turns.length || tracking))
    display()
    camera(2)
  }
  function toggle() {
    game.audio()
    if (!playing && current === turns.length && step === steps) {
      if (live && status !== 'finished') tracking = true
      else seek(start + 1)
    }
    running(!playing)
  }
  function moveDay(k) {
    seek(current + 5 * k)
  }
  $('director').onclick = () => follow(-1)
  $('minimize').onclick = () => {
    const small = $('crew').classList.toggle('small')
    $('minimize').textContent = small ? '+' : '−'
    $('minimize').setAttribute('aria-label', small ? '展开玩家' : '收起玩家')
  }
  $('fieldMap').onclick = () => openBook('足迹')
  $('annals').onclick = () => openBook(agents ? '决策' : '纪事')
  $('roll').onclick = toggle
  $('prevDay').onclick = () => moveDay(-1)
  $('nextDay').onclick = () => moveDay(1)
  $('nextEvent').onclick = () => {
    const n = turns.findIndex((row, i) => i >= current && row.some(notable))
    if (n >= 0) {
      focus = -1
      seek(n + 1)
    }
  }
  $('rate').onclick = () => {
    rate = rate === 64 ? 1 : rate * 4
    $('rate').textContent = rate + '×'
  }
  $('seek').oninput = (e) => {
    running(false)
    $('calendar').textContent = stamp(Number(e.target.value))
  }
  $('seek').onchange = (e) => seek(+e.target.value)
  window.addEventListener('keydown', (e) => {
    if ($('sheet').open || e.target.matches('input,select,button,a')) return
    if (e.code === 'Space') {
      e.preventDefault()
      toggle()
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') seek(current + (e.key === 'ArrowRight' ? 1 : -1))
  })
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = e
    game.audio()
  }
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return
    yaw -= (e.clientX - drag.clientX) * 0.007
    tilt = clamp(tilt + (e.clientY - drag.clientY) * 0.005, 0.07, 1.42)
    drag = e
  }
  canvas.onpointerup = canvas.onpointercancel = () => {
    drag = null
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.54, 6)
  }
  function camera(dt) {
    const f = 1 - Math.exp(-dt * 10)
    actors.forEach((p, i) => {
      const a = figures[i],
        { x, z } = a
      Object.assign(a, p)
      const same = actors.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.32)
      a.x = mix(x, p.x + (same.indexOf(p) - (same.length - 1) / 2) * 0.76, f)
      a.z = mix(z, p.z, f)
      if (p.y <= w.eco.water) a.y = w.eco.water - 0.92
    })
    const p = figures[selected],
      r = zoom * (focus < 0 ? 9 : 6)
    view.subject = p
    let a = tilt
    for (let d = 0.52; d < r * Math.cos(a); d += 0.2) {
      const x = Math.floor(p.x + d * Math.sin(yaw)),
        z = Math.floor(p.z + d * Math.cos(yaw))
      let top = w.top(x, z)
      while (top > p.y && foliage(w.get(x, top - 1, z))) top--
      a = Math.max(a, Math.atan2(top - p.y - 0.89, d))
    }
    view.yaw = yaw
    view.pitch = mix(view.pitch, -a, f)
    view.frameShift = innerWidth > 760 && !$('crew').classList.contains('small') ? 0.065 : 0
    view.frameLift = innerWidth < 761 ? 0.09 : 0.04
    view.x = mix(view.x, p.x + Math.sin(yaw) * Math.cos(a) * r, f)
    view.z = mix(view.z, p.z + Math.cos(yaw) * Math.cos(a) * r, f)
    view.y = mix(view.y, p.y - 0.48 + Math.sin(a) * r, f)
  }
  function frame(dt) {
    if (playing) {
      rest += dt * rate * (tracking && turns.length - current > 1 ? 2 : 1)
      while (rest >= 0.0125 && playing) {
        rest -= 0.0125
        if (pause > 0) {
          pause--
          continue
        }
        if (step === steps) {
          if (current === turns.length) {
            if (tracking && status !== 'finished') {
              rest = 0
              break
            }
            running(false)
            break
          }
          current++
          const row = turns[current - 1]
          if (focus < 0) {
            const i = directing(row)
            if (i >= 0 && i !== selected) {
              selected = i
              camera(2)
            }
          }
          step = 0
          begin(actors, row, w)
          display()
        }
        tick(w, actors, current, step++, ({ x, y, z, id }) => game.burst(x, y, z, id))
        if (step === steps) {
          const d = actors[selected].job.d
          if (d.act === 'play' && rate === 1) {
            for (const [i, key] of [...d.tune].entries()) {
              const hz = [0, 262, 294, 330, 349, 392, 440, 494][Number(key)]
              setTimeout(() => {
                if (!document.hidden && !$('sheet').open && actors[selected].job.d === d)
                  game.tone(hz, hz, 0.26)
              }, i * 95)
            }
          }
          display()
          pause = tracking ? 0 : 85
          if (current === turns.length && (!tracking || status === 'finished')) running(false)
        }
      }
    }
    const c = w.island.display
    game.rain(c.sky === '雪' ? 0 : c.rain)
    let diff = daylight[(current - 1) % 5] - hour
    if (diff < -12) diff += 24
    hour = (hour + diff * (1 - Math.exp(-dt * 3 * rate))) % 24
    camera(dt)
  }
  function openBook(which) {
    if (step < steps) seek(current)
    running(false)
    selectedDay = Math.max(dayOf(current), dayOf(start + 1))
    session = which
    renderBook()
    game.open('book')
    $('sheet').scrollTop = 0
  }
  function renderBook() {
    const root = $('book')
    root.innerHTML = '<div class="sections"></div><div class="pages"></div>'
    const pane = root.lastChild
    const tabs = ['纪事', '足迹', '人物', '往来', '四季']
    if (agents) tabs.unshift('决策')
    for (const t of tabs) {
      const b = button(t, () => {
        session = t
        renderBook()
      })
      b.setAttribute('aria-pressed', session === t)
      root.firstChild.append(b)
    }
    if (session === '决策') {
      const picker = document.createElement('div')
      picker.className = 'dayPicker'
      const prev = button('‹', () => {
        selectedDay--
        renderBook()
      })
      const next = button('›', () => {
        selectedDay++
        renderBook()
      })
      prev.disabled = selectedDay <= dayOf(start + 1)
      next.disabled = selectedDay >= days
      prev.setAttribute('aria-label', '上一天记录')
      next.setAttribute('aria-label', '下一天记录')
      picker.append(prev, '第 ' + selectedDay + ' 天', next)
      const table = document.createElement('table')
      table.className = 'decisions'
      const head = table.insertRow()
      for (const title of ['玩家', ...phases]) head.insertCell().textContent = title
      let count = 0,
        blanks = 0
      names.forEach((who, i) => {
        const tr = table.insertRow(),
          name = tr.insertCell()
        name.textContent = who
        name.style.color = colors[i]
        for (let j = 1; j <= 5; j++) {
          const n = (selectedDay - 1) * 5 + j,
            action = turns[n - 1]?.[i],
            now = decisionAt(n, i)
          if (!action) {
            tr.insertCell().textContent = '—'
            continue
          }
          const b = button(actionLabel(action), () => jump(n, i), i)
          if (!now && action.act === 'idle') blanks++
          b.dataset.choice = now ? 'now' : action.act === 'idle' ? 'idle' : 'prior'
          b.title = who + ' · ' + stamp(n) + ' · ' + originOf(n, i)
          b.setAttribute('aria-label', b.title + ' · ' + b.textContent)
          if (current === n && selected === i) b.setAttribute('aria-current', 'step')
          if (now) count++
          tr.insertCell().append(b)
        }
      })
      const key = document.createElement('p')
      key.className = 'choiceKey'
      for (const [kind, title] of [
        ['now', '本时段决定 ' + count],
        ...(live ? [] : [['prior', '沿用计划 ' + (names.length * 5 - count - blanks)]]),
        ...(blanks ? [['idle', '空档 ' + blanks]] : []),
      ]) {
        const line = document.createElement('span')
        line.dataset.choice = kind
        line.textContent = title
        key.append(line)
      }
      pane.append(picker, key, table)
    } else if (session === '足迹') {
      pane.innerHTML =
        '<div class="field"><canvas width="672" height="672"></canvas><div></div></div><p></p>'
      const { births, deaths, animals, water } = w.eco
      const plot = pane.querySelector('canvas'),
        list = plot.nextElementSibling
      paint(plot, w, actors)
      for (const [i, p] of actors.entries()) {
        const b = button(p.name + '　' + (p.trail.length - 1) + ' 步', () => paint(plot, w, actors, i), i)
        list.append(b)
      }
      list.append(button('全员', () => paint(plot, w, actors)))
      pane.lastChild.textContent =
        stamp(current) +
        '　水位 ' +
        water +
        '　野兔 ' +
        animals.length +
        '　出生 ' +
        births +
        '　死亡 ' +
        deaths +
        '　果丛 ' +
        w.island.patches.length
    } else if (session === '人物') {
      const p = actors[selected],
        seq = turns.slice(0, current).map((r) => r[selected])
      const summary = document.createElement('div')
      summary.className = 'cast'
      for (const [i, name] of names.entries()) {
        const b = button(
          name,
          () => {
            selected = i
            focus = i
            renderBook()
            camera(2)
            display()
          },
          i,
        )
        b.setAttribute('aria-pressed', i === selected)
        summary.append(b)
      }
      const info = document.createElement('div')
      info.className = 'bio'
      const counts = new Map()
      seq.forEach(({ act }) => counts.set(act, (counts.get(act) || 0) + 1))
      const items = [
        ['当前位置', '[' + grid(p) + ']　体力 ' + p.stamina + '/6　湿度 ' + p.wet],
        ['背包', '木 ' + p.bag[B.wood] + '　石 ' + p.bag[B.brick] + '　果 ' + p.fresh.length],
        ['足迹', p.trail.length - 1 + ' 步　到过 ' + p.discovered.size + ' 格'],
        [
          '选择',
          [...counts]
            .sort((a, b) => b[1] - a[1])
            .map(([a, n]) => verbs[a] + ' ' + n)
            .join('　'),
        ],
        [
          '结果',
          '建造 ' +
            p.built +
            ' 块　送出 ' +
            p.given +
            ' 份　未完成 ' +
            p.history.filter((h) => h.failure).length +
            ' 次',
        ],
        [
          '最近发言',
          seq.findLast((d) => d.say || d.shout)?.say || seq.findLast((d) => d.shout)?.shout || '暂无',
        ],
        ['最近留字', seq.findLast((d) => d.sign)?.sign || '暂无'],
      ]
      if (agents) {
        const heard = publicInbox(p)
        items.unshift(
          ['行动来源', originOf(current, selected)],
          [
            models ? '决策前听见' : '上次听见',
            heard.map((m) => m.by + '「' + m.text + '」').join('　') || '无公开发言或音乐',
          ],
        )
      }
      if (models)
        items.unshift(
          ['模型', modelName(selected)],
          ['已决策', agents.decisions.slice(0, current).filter((r) => r[selected]).length + ' 次'],
        )
      for (const [k, v] of items) {
        const b = document.createElement('b'),
          s = document.createElement('span')
        b.textContent = k
        s.textContent = v
        info.append(b, s)
      }
      pane.append(summary, info)
      if (immediate) {
        const at = button('行动前后的感官', () => {
          const sim = initialState(live)
          for (let i = 0; i < current - 1; i++) enact(sim.world, sim.actors, turns[i], i + 1)
          const subject = sim.actors[selected]
          const startAt = grid(subject)
          const fires = sim.world.eco.fires.length
          const samples = sense(sim.world, sim.actors, subject)
          enact(sim.world, sim.actors, turns[current - 1], current)
          const after = sense(sim.world, sim.actors, subject)
          const delta = grid(subject).map((v, i) => v - startAt[i])
          const table = document.createElement('table')
          table.className = 'readings'
          const d = turns[current - 1][selected]
          const caption = table.createCaption()
          caption.textContent =
            stamp(current) +
            '　' +
            subject.name +
            ' · ' +
            actionLabel(d) +
            (d.act === 'stride' ? ' [' + d.at + ']' : '') +
            '　实际位移 [' +
            delta +
            ']'
          for (const [kind, text] of [
            ['说', d.say],
            ['喊', d.shout],
            ['留字', d.sign],
          ]) {
            if (!text) continue
            const line = document.createElement('strong')
            line.textContent = kind + '「' + text + '」'
            caption.append(line)
          }
          // Only the spectator can see island-wide counts. The table below
          // keeps the two observations local to this resident.
          const weather = document.createElement('small')
          weather.textContent =
            '全岛 · ' +
            sim.world.island.previous.sky +
            '　火源 ' +
            fires +
            ' → ' +
            sim.world.eco.fires.length +
            ' 处'
          caption.append(weather)
          const header = table.insertRow()
          for (const title of ['感官', '行动前', '行动后']) header.insertCell().textContent = title
          for (const key of new Set(['身体', '火', ...Object.keys(samples), ...Object.keys(after)])) {
            const row = table.insertRow()
            row.insertCell().textContent = key
            const left = row.insertCell()
            left.textContent = formatSense(key, samples[key])
            if (JSON.stringify(samples[key]) === JSON.stringify(after[key])) left.colSpan = 2
            else row.insertCell().textContent = formatSense(key, after[key])
          }
          at.replaceWith(table)
          table.scrollIntoView({ block: 'start' })
        })
        at.className = 'senseButton'
        pane.append(at)
      }
    } else if (session === '往来') {
      const table = document.createElement('table')
      const top = table.insertRow()
      top.insertCell().textContent = '说话者 ↓'
      for (const name of names) top.insertCell().textContent = name
      for (const [i, p] of actors.entries()) {
        const tr = table.insertRow()
        tr.insertCell().textContent = p.name
        tr.cells[0].style.color = colors[i]
        for (const q of actors) {
          const cell = tr.insertCell()
          const heard = q.heard.filter((e) => e.by === p.name && (e.kind === 'say' || e.kind === 'shout'))
          if (p === q || !heard.length) cell.textContent = p === q ? '—' : '0'
          else cell.append(button(heard.length, () => jump(heard.at(-1).turn, i), i))
        }
      }
      const note = document.createElement('p')
      note.textContent = stamp(current) + ' 前各人听到的公开发言次数，含全岛喊话。点数字看最近一次。'
      const gifts = document.createElement('p')
      gifts.textContent = '成功送出　' + actors.map((p) => p.name + ' ' + p.given).join('　')
      pane.append(table, note, gifts)
      if (models) {
        historyIndex ??= publicHistory(turns, agents)
        for (const [heading, pairs] of [
          [
            '送出前最后听到的对方发言 · 实际交付',
            historyIndex.deliveries.filter(([, gift]) => gift.turn <= current),
          ],
          ['物品去向 · 他人拾取', historyIndex.pickups.filter(([, take]) => take.turn <= current)],
          [
            '留字进入视野后首次说出同一句话',
            historyIndex.readings.filter(([, said]) => said.turn <= current),
          ],
          ['彼此听见 · 复述、互相点名或先后演奏', exchanges(actors, agents.decisions)],
        ]) {
          if (!pairs.length) continue
          const title = document.createElement('b'),
            rows = document.createElement('div')
          title.textContent = heading
          rows.className = 'exchangeRows'
          for (const pair of pairs) {
            const row = document.createElement('div')
            for (const m of pair) {
              const i = names.indexOf(m.by)
              const entry = button('', () => jump(m.turn, i), i)
              const label = document.createElement('b')
              label.textContent =
                stamp(m.turn) + '　' + m.by + (m.seen ? ' · ' + stamp(m.seen) + ' 首见' : '')
              entry.append(label, document.createTextNode(m.text))
              row.append(entry)
            }
            rows.append(row)
          }
          pane.append(title, rows)
        }
      }
    } else if (session === '四季') {
      const table = document.createElement('table')
      const header = table.insertRow()
      for (const s of ['季节', '步数', '休息', '发言', '有人听到', '建造'])
        header.insertCell().textContent = s
      const listeners = new Set(
        actors.flatMap((q) =>
          q.heard.filter((m) => q.name !== m.by).map((m) => [m.turn, m.by, m.kind].join('/')),
        ),
      )
      const totals = new Map()
      for (const [i, p] of actors.entries())
        for (const h of p.history) {
          const d = turns[h.turn - 1][i],
            key = h.season
          if (!totals.has(key)) totals.set(key, [0, 0, 0, 0, 0])
          const a = totals.get(key)
          a[0] += h.distance
          a[1] += Number(d.act === 'wait' && (!models || !notable(d)))
          for (const kind of ['say', 'shout'])
            if (d[kind]) {
              a[2]++
              if (listeners.has([h.turn, p.name, kind].join('/'))) a[3]++
            }
          a[4] += Number(d.act === 'build')
        }
      for (const [season, data] of totals) {
        const tr = table.insertRow()
        for (const item of [season, ...data]) tr.insertCell().textContent = item
      }
      const note = document.createElement('p')
      const actions = turns
        .slice(0, current)
        .flat()
        .filter((d) => d.act !== 'idle').length
      note.textContent =
        '截至' + label(current) + '，六人共尝试 ' + actions + ' 次行动。建造按尝试次数统计。'
      pane.append(table, note)
    } else {
      const bar = document.createElement('div')
      bar.className = 'filters'
      function select(label, choices, key, update) {
        const s = document.createElement('select')
        s.setAttribute('aria-label', label)
        choices.forEach(([k, v]) => s.add(new Option(v, k)))
        s.value = key
        s.onchange = () => {
          update(s.value)
          renderBook()
        }
        bar.append(s)
      }
      select(
        '事件',
        [
          '动态',
          '点名或走近',
          '发言',
          '喊话',
          '留字',
          '玩耍',
          '赠送',
          '建造',
          '探索',
          '采集',
          '休息',
          ...(models ? ['抛出', '公开文字', '疑问句', '未完成后再试', '空档'] : []),
          ...(live ? ['指令无效'] : []),
        ].map((k) => [k, k]),
        filter,
        (v) => (filter = v),
      )
      select('玩家', [[-1, '所有人'], ...names.map((n, i) => [i, n])], seat, (v) => (seat = +v))
      const rows = document.createElement('div')
      rows.className = 'events'
      if (filter === '留字' || filter === '公开文字') historyIndex ??= publicHistory(turns, agents)
      if (models && !outcomes) {
        const sim = initialState(live)
        const startAt = sim.actors.map(grid)
        for (const [k, row] of turns.entries()) enact(sim.world, sim.actors, row, k + 1)
        outcomes = sim.actors.map((p, i) => {
          const retry = retryHistory(p.history, turns, agents.decisions, i)
          return p.history.map((h, j) => ({
            start: j ? p.history[j - 1].at : startAt[i],
            end: h.at,
            result: h.result,
            steps: h.distance,
            previous: retry[j],
          }))
        })
      }
      for (const [k, row] of turns.entries())
        for (const [i, d] of row.entries()) {
          if (seat >= 0 && seat !== i) continue
          const match = {
            动态: notable(d),
            点名或走近: interpersonal(d, i),
            采集: d.act === 'forage' || d.act === 'gather',
            发言: d.say || d.shout,
            公开文字: d.say || d.shout || d.sign,
            喊话: d.shout,
            留字: d.sign,
            玩耍: ['play', 'kick'].includes(d.act),
            赠送: d.act === 'give',
            建造: ['build', 'remove'].includes(d.act),
            探索: ['go', 'reach', 'stride'].includes(d.act),
            疑问句: [d.say, d.shout, d.sign].some(
              (line) => line && /[?？]|[吗呢]|为何|为什么|怎么|谁|哪里|哪儿|是否|什么|多少/.test(line),
            ),
            休息: d.act === 'wait' && (!models || !notable(d)),
            抛出: d.act === 'throw',
            未完成后再试: outcomes?.[i][k].previous != null,
            空档: d.act === 'idle' && !isRejected(d),
            指令无效: isRejected(d),
          }
          if (!match[filter]) continue
          const b = button('', () => jump(k + 1, i), i)
          const title = document.createElement('b'),
            desc = document.createElement('span')
          title.textContent = stamp(k + 1) + '　' + names[i]
          desc.textContent =
            actionLabel(d) +
            (d.mat ? ' ' + (d.count || '') + d.mat : '') +
            (d.tune ? ' ♪' + d.tune : '') +
            (d.to ? ' → ' + d.to : '') +
            (d.at ? (d.act === 'stride' ? ' 相对 ' : ' ') + '[' + d.at + ']' : '') +
            (d.lift != null ? '　上抛 ' + d.lift : '') +
            (d.sign ? (actionLabel(d) === '留字' ? '' : '　留字') + '「' + d.sign + '」' : '') +
            (d.shout || d.say ? '　' + (d.shout || d.say) : '')
          if (filter === '留字' || (filter === '公开文字' && d.sign)) {
            const entry = historyIndex.entries.get([k, i].join())
            const seen = [...entry.readers]
              .map(([who, t]) => (t > agents?.start ? stamp(t) : 'D' + dayOf(t)) + ' ' + who)
              .join('、')
            desc.textContent += ' [' + entry.at + ']　' + (seen ? '首次可见　' + seen : '未进入他人视野')
          }
          if (outcomes && !['wait', 'idle'].includes(d.act) && filter !== '留字') {
            const { start, end, steps, result, previous } = outcomes[i][k]
            const detail = document.createElement('small')
            detail.textContent = '[' + start + '] → [' + end + ']　' + (match.探索 ? steps + ' 步' : result)
            if (filter === '未完成后再试') {
              const prior = outcomes[i][previous]
              const priorAction = turns[previous][i]
              const target = priorAction.at
                ? ' [' + priorAction.at + ']'
                : ' ' + (priorAction.to || priorAction.mat || '')
              const earlier = document.createElement('small')
              earlier.textContent = '上次　' + stamp(previous + 1) + target + '　' + prior.result
              desc.append(earlier)
              detail.textContent = '本次　[' + start + '] → [' + end + ']　' + result
            }
            desc.append(detail)
          }
          b.append(title, desc)
          if (filter === '公开文字') b.dataset.words = [d.say, d.shout, d.sign].join('\n')
          if (k + 1 === current) b.className = 'now'
          rows.append(b)
        }
      if (!rows.children.length) rows.textContent = '没有符合条件的行动'
      else if (filter === '公开文字') {
        const search = document.createElement('input')
        search.type = 'search'
        search.value = term
        search.placeholder = '搜索发言或留字'
        search.setAttribute('aria-label', search.placeholder)
        const count = document.createElement('output')
        search.oninput = () => {
          term = search.value
          let found = 0
          for (const row of rows.children) {
            row.hidden = !row.dataset.words.includes(term.trim())
            if (!row.hidden) found++
          }
          count.textContent = found + ' 条'
          rows.scrollTop = 0
        }
        search.oninput()
        bar.append(search, count)
      }
      pane.append(bar, rows)
      requestAnimationFrame(() => {
        const el = rows.querySelector('.now')
        if (el) rows.scrollTop = el.offsetTop
      })
    }
    const foot = document.createElement('footer')
    foot.textContent =
      (kimi
        ? modelName(0) + ' · 六人　'
        : models
          ? '六个免费模型　'
          : 'NVIDIA Nemotron 3.5 Super VL · 免费版　') +
      (agents
        ? '独立决策 · 第 ' + dayOf(start + 1) + '–' + days + ' 天'
        : days + ' 天 · 每人每天独立规划 5 步')
    pane.append(foot)
  }
  function jump(n, i) {
    $('sheet').close()
    focus = i
    seek(n)
  }
  const report = query.has('view')
  const day = num(query.get('day'), report ? days : dayOf(start + 1), days)
  const n = (day - 1) * 5 + num(query.get('phase'), report ? 5 : 1, 5)
  const auto = !report && !query.has('day') && !query.has('phase')
  tracking = live && auto && status !== 'finished'
  seek(tracking ? turns.length : n, auto)
  if (live)
    subscribe(agents, (rows, nextStatus) => {
      status = nextStatus
      if (rows.length) {
        turns.push(...rows)
        days = Math.ceil(turns.length / 5)
        $('seek').max = turns.length
        historyIndex = outcomes = null
        if (tracking && turns.length - current > 3) seek(turns.length - 1, true)
        $('nextDay').disabled = dayOf(current) === days
        $('nextEvent').disabled = !turns.slice(current).some((row) => row.some(notable))
        if ($('sheet').open && !$('book').hidden && session === '决策') renderBook()
      }
      liveStatus()
    })
  return {
    bookTitle,
    frame,
    get figures() {
      return figures
    },
    get hour() {
      return hour
    },
    reset() {
      drag = null
    },
    openRecord() {
      if (agents && query.get('view') === 'agents') openBook('决策')
      if (query.get('view') === 'map') openBook('足迹')
      if (query.get('view') === 'links') openBook('往来')
      if (query.get('view') === 'people') openBook('人物')
      if (immediate && query.get('view') === 'senses') {
        openBook('人物')
        $('book').querySelector('.senseButton').click()
      }
      const jumpFilter = {
        walk: '探索',
        throws: '抛出',
        questions: '疑问句',
        retries: '未完成后再试',
        words: '公开文字',
        rejected: live ? '指令无效' : null,
      }[query.get('view')]
      if (models && typeof jumpFilter === 'string') {
        filter = jumpFilter
        seat = focus
        openBook('纪事')
      }
      if (query.get('view') === 'speech') {
        filter = '发言'
        openBook('纪事')
      }
      if (query.get('view') === 'seasons') openBook('四季')
      if (query.get('view') === 'signs') {
        filter = '留字'
        openBook('纪事')
      }
      if (query.get('view') === 'social') {
        filter = '点名或走近'
        openBook('纪事')
      }
    },
  }
}
