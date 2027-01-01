import { $, tr, rider, raceName } from './panels.js'
import { channel, moveLabel, routeName, teamOf, modes } from './series.js'
import { strikeTime } from './wild.js'
import { paints, bikeIndex } from './bike.js'
import { carDistance, carLane } from './traffic.js'
import { gearAt } from './soundscape.js'

const pad = (n) => String(n).padStart(2, '0')
function clock(t) {
  const ms = Math.round(t * 1000)
  return (
    pad(Math.floor(ms / 60000)) +
    ':' +
    pad(Math.floor(ms / 1000) % 60) +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}

const labels = {
  brace: tr('下脚救车', 'saved a slide'),
  kick: tr('踢中', 'kicked'),
  block: tr('格挡', 'blocked'),
  fall: tr('倒地', 'fell'),
  traffic: tr('碰撞来车', 'hit oncoming traffic'),
  barrier: tr('撞路障', 'hit a barrier'),
  rail: tr('擦碰护栏', 'hit the rail'),
  bump: tr('撞车', 'collided with'),
  pileup: tr('连环碰撞', 'pile-up with'),
  shoulder: tr('滑出路肩', 'ran wide'),
  finish: tr('冲线', 'finished'),
  fault: tr('策略异常 · 退赛', 'script error · retired'),
}

const recovery = {
  push: tr('推车', 'Pushing'),
  start: tr('点火', 'Restart'),
  air: tr('腾空', 'Air'),
  slide: tr('滑行', 'Slide'),
  rise: tr('起身', 'Rise'),
  run: tr('回追', 'Run'),
  lift: tr('扶车', 'Lift'),
  mount: tr('上车', 'Mount'),
}

export function mapTrace(path, riders, follow, course, t, colors) {
  const c = $('map').getContext('2d')
  c.clearRect(0, 0, 450, 364)
  const p = riders[follow],
    frame = p.point,
    origin = frame.pos
  const a = frame.yaw,
    cos = Math.cos(a),
    sin = Math.sin(a)
  const coords = (pos) => {
    const x = pos.x - origin.x,
      z = pos.z - origin.z
    return [225 + 1.32 * (x * cos + z * sin), 258 + 1.32 * (z * cos - x * sin)]
  }
  c.save()
  c.beginPath()
  c.arc(225, 182, 172, 0, Math.PI * 2)
  c.clip()
  const g = c.createRadialGradient(225, 184, 25, 225, 184, 171)
  g.addColorStop(0, '#132235aa')
  g.addColorStop(0.95, '#0b162978')
  g.addColorStop(1, '#0b162934')
  c.fillStyle = g
  c.fillRect(0, 0, 450, 364)
  c.beginPath()
  for (let s = Math.max(0, p[0] - 110); s <= Math.min(course.length, p[0] + 300); s += 2)
    c.lineTo(...coords(path(s).pos))
  c.lineJoin = 'round'
  c.lineCap = 'round'
  for (const [width, color] of [
    [34, '#121d2c'],
    [27, '#fff'],
    [15, '#ffcb1a'],
  ]) {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  for (const car of course.traffic || []) {
    const s = carDistance(car, t)
    if (s < p[0] - 55 || s > p[0] + 168 || s > course.length) continue
    const [x, y] = coords(path(s, carLane(car, t) - 2).pos)
    c.fillStyle = '#b2270e'
    c.fillRect(x - 4, y - 7, 8, 14)
    c.fillStyle = '#fff8df'
    c.fillRect(x - 4, y + 4, 8, 3)
  }
  for (const b of course.barriers || []) {
    if (Math.abs(b.s - p[0]) > 180) continue
    const [x, y] = coords(path(b.s, b.x).pos)
    c.fillStyle = '#ff4712'
    c.fillRect(x - 7, y - 6, 14, 12)
  }
  riders.forEach((r, i) => {
    if (i === follow) return
    c.beginPath()
    c.arc(...coords(r.point.pos), 10, 0, Math.PI * 2)
    c.fillStyle = colors[i]
    c.strokeStyle = '#192342'
    c.lineWidth = 4
    c.stroke()
    c.fill()
  })
  c.fillStyle = '#fff'
  c.strokeStyle = '#0d1b28'
  c.lineWidth = 6
  c.beginPath()
  c.moveTo(225, 227)
  c.lineTo(249, 279)
  c.lineTo(225, 271)
  c.lineTo(201, 279)
  c.closePath()
  c.stroke()
  c.fill()
  c.restore()
}

function dial() {
  const arcs = []
  for (let i = 0; i < 33; i++) {
    const a = ((-209 + i * 7.45) * Math.PI) / 180
    const line = (r) => `${100 + Math.cos(a) * r} ${104 + Math.sin(a) * r}`
    arcs.push(
      `<path d="M${line(76)} L${line(i % 4 ? 72 : 66)}" stroke="${i > 24 ? '#ff5c27' : 'white'}" stroke-width="${i % 4 ? 1 : 2}"/>`,
    )
  }
  $('ticks').innerHTML = arcs.join('')
}
dial()

export function hud(app, events, path) {
  const { match, frame } = app
  const { course, seats } = frame
  const colors = seats.map((k) => paints[bikeIndex(teamOf(match, k))])
  const names = seats.map((k) => (frame.series?.teams ? k + ' ' : '') + rider(match, k))
  const relay = channel(frame, events, names, match.config.models)
  const reported = events.filter((e) => e.kind !== 'radio' && e.kind !== 'attack').map((e) =>
    course.mode === 'wild' && ['kick', 'block'].includes(e.kind)
      ? { ...e, contact: strikeTime(frame, e.t) }
      : e,
  )
  const routes = tr(['赤岩峡谷', '风蚀山脊', '落日山口'], ['Red Canyon', 'Wind Ridge', 'Sunset Pass'])
  $('track').textContent = course.world ? routeName(course.world) : routes[course.kind]
  $('score').title = tr('积分榜', 'Standings')
  $('stage').textContent = tr(
    `第 ${frame.turn} / ${frame.max_turns} 站`,
    `STAGE ${frame.turn} / ${frame.max_turns}`,
  )
  $('category').textContent =
    (modes[course.mode] || raceName(match)) + (match.config.demo ? '' : '  #' + match.id)
  const rows = seats.map((k, i) => {
    const b = document.createElement('button')
    b.className = 'rank'
    b.style.setProperty('--bike', colors[i])
    b.innerHTML = '<b></b><span></span><small></small>'
    b.children[1].textContent = names[i]
    b.title = tr('跟随 ', 'Follow ') + k + ' · ' + names[i]
    b.onclick = () => app.followRider(i)
    return b
  })
  const tags = names.map((n, i) => {
    const el = document.createElement('span')
    el.textContent = n
    el.style.setProperty('--bike', colors[i])
    return el
  })
  $('order').replaceChildren(...rows)
  $('labels').replaceChildren(...tags)
  let lastEvents = ''
  const scores = frame.scores.at(-1)
  const finish = seats.map((k) => scores.find((r) => r.seat === k)?.time)
  const cuts = seats.map((k) => frame.scores.at(-1).find((r) => r.seat === k)?.out)
  const flat = seats.map(k=>events.some(e=>e.seat===k && e.cause==='coil'))
  const faults = seats.map(
    (k,i) => cuts[i] || events.find((e) => (e.kind === 'fault' || e.kind === 'out') && e.seat === k)?.t,
  )
  const action = {
    warning:tr('大运鸣笛','Truck horn'), tip:tr('重卡侧翻','Truck rollover'), spill:tr('惊动水果车','Fruit spill'),
    scatter:tr('撞上货物','Cargo hit'),
    windup: tr('举起','raised '), drop: tr('扔下','dropped '), miss: tr('挥空','missed with '),
    steal: tr('反抢','snatched '), spin: tr('打滑','spun on '),
    blind: tr('路锥反向','reversed'), tow: tr('吸住','tethered'),
  }
  const message = (e) => {
    const el = document.createElement('div')
    const i = seats.indexOf(e.seat)
    el.style.setProperty('--bike', colors[i])
    const b = document.createElement('b')
    b.textContent =
      e.kind === 'fall' && e.frames
        ? tr('甩出车外', 'thrown off')
        : e.kind === 'block' && e.move
          ? tr('挡住', 'blocked ') + moveLabel[e.move]
          : moveLabel[e.move || e.kind] || labels[e.kind]
    if (e.cause==='coil') b.textContent=tr('钢卷碾压 · 二维化退赛','Flattened · Out')
    if (action[e.kind]) b.textContent = action[e.kind] + (moveLabel[e.move] || '')
    if (['steal','spin','blind'].includes(e.kind)) el.append(names[i], b)
    else el.append(names[i], b, e.other ? names[seats.indexOf(e.other)] : '')
    return el
  }
  return (riders, t, manual) => {
    const f = app.follow
    relay(t, f, riders[f], manual)
    const [s, , v, hp, charge] = riders[f]
    $('clock').textContent = clock(Math.min(t, app.raceTime))
    $('velocity').textContent = Math.round(v * 3.6)
    $('gear').textContent = gearAt(v)
    $('distance').textContent = Math.min(course.length, Math.round(s)) + ' / ' + course.length + ' m'
    $('rev').style.strokeDasharray = `${(v * 100) / 78} 100`
    $('hp').style.width = hp + '%'
    $('nitro').style.width = charge + '%'
    $('seek').value = t
    $('seek').style.setProperty('--filled', (100 * t) / app.duration + '%')
    const order = seats.map((_, i) => i)
    const finished = (i) => finish[i] != null && finish[i] <= t
    const retired = (i) => faults[i] != null && faults[i] <= t
    order.sort((a, b) => {
      if (retired(a) !== retired(b)) return retired(a) ? 1 : -1
      if (retired(a) && retired(b)) return (cuts[b] || 0) - (cuts[a] || 0)
      if (finished(a) || finished(b))
        return (finished(a) ? finish[a] : Infinity) - (finished(b) ? finish[b] : Infinity)
      return riders[b][0] - riders[a][0]
    })
    const used = []
    for (let rank = 0; rank < order.length; rank++) {
      const i = order[rank],
        b = rows[i],
        tag = tags[i],
        r = riders[i]
      b.children[0].textContent = rank + 1
      const gap = Math.round(Math.min(course.length, riders[order[0]][0]) - r[0])
      b.children[2].textContent = retired(i)
        ? cuts[i]
          ? flat[i] ? tr('二维化','Flat') : tr('淘汰', 'Out')
          : 'DNF'
        : finished(i)
          ? finish[i].toFixed(2) + 's'
          : r.wreck
            ? recovery[r.wreck.phase]
            : !rank
              ? tr('领跑', 'P1')
              : gap > 0
                ? '−' + gap + 'm'
                : tr('并排', 'Even')
      b.style.setProperty('--rank', rank)
      b.style.setProperty('--hp', r[3])
      b.toggleAttribute('data-follow', f === i)
      b.setAttribute('aria-pressed', String(f === i))
      const [x, y] = r.label || [-1, -1]
      const overlap = used.some(
        ([a, b]) => Math.abs(a - x) * innerWidth < 90 && Math.abs(b - y) * innerHeight < 26,
      )
      tag.hidden =
        overlap ||
        i === f ||
        retired(i) ||
        x < 0.15 ||
        x > 0.86 ||
        y < 0.18 ||
        y > 0.63 ||
        Math.abs(r[0] - s) > 48
      if (!tag.hidden) {
        used.push([x, y])
        tag.style.left = x * 100 + '%'
        tag.style.top = y * 100 + '%'
      }
    }
    const recent = reported.filter((e) => (e.contact ?? e.t) <= t && t - (e.contact ?? e.t) < 1.85).slice(-2)
    const key = recent.map((e) => e.t + e.seat + e.kind).join()
    if (key !== lastEvents) {
      $('events').replaceChildren(...recent.map(message))
      lastEvents = key
    }
    mapTrace(path, riders, f, course, t, colors)
  }
}
