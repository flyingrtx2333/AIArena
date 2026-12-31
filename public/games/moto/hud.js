import { $, tr, rider, raceName } from './panels.js'
import { channel, moveLabel, routeName, teamOf, modes } from './series.js'
import { paints, bikeIndex } from './bike.js'
import { carDistance, carLane } from './traffic.js'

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

function mapTrace(path, riders, follow, course, t, colors) {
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
  const relay = channel(frame, events, names)
  const reported = events.filter((e) => e.kind !== 'radio' && e.kind !== 'attack')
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
  const faults = seats.map(
    (k) => events.find((e) => (e.kind === 'fault' || e.kind === 'out') && e.seat === k)?.t,
  )
  const message = (e) => {
    const el = document.createElement('div')
    const i = seats.indexOf(e.seat)
    el.style.setProperty('--bike', colors[i])
    const b = document.createElement('b')
    b.textContent =
      e.kind === 'fall' && e.frames
        ? tr('甩出车外', 'thrown off')
        : moveLabel[e.move || e.kind] || labels[e.kind]
    el.append(names[i], b, e.other ? names[seats.indexOf(e.other)] : '')
    return el
  }
  return (riders, t) => {
    const f = app.follow
    relay(t, f, riders[f])
    const [s, , v, hp, charge] = riders[f]
    $('clock').textContent = clock(Math.min(t, app.raceTime))
    $('velocity').textContent = Math.round(v * 3.6)
    $('gear').textContent = Math.max(1, Math.min(6, Math.floor(v / 11) + 1))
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
          ? tr('淘汰', 'Out')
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

// Local Web Audio. The engine follows RPM and gear changes, even during a seek.
export function motor(render) {
  let ctx,
    volume,
    engine,
    throttle,
    rasp,
    filter,
    wind,
    buf,
    enabled = false,
    lastHit = -1
  function toggle() {
    if (!ctx) {
      ctx = new AudioContext()
      volume = ctx.createGain()
      volume.gain.value = 0
      engine = ctx.createOscillator()
      engine.type = 'sawtooth'
      filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      throttle = ctx.createGain()
      engine.connect(throttle).connect(filter).connect(volume).connect(ctx.destination)
      engine.start()
      buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const samples = buf.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
      const noise = ctx.createBufferSource()
      noise.buffer = buf
      noise.loop = true
      wind = ctx.createGain()
      wind.gain.value = 0.05
      noise.connect(wind).connect(filter)
      const metal = ctx.createBiquadFilter()
      metal.type = 'bandpass'
      metal.frequency.value = 4200
      rasp = ctx.createGain()
      rasp.gain.value = 0
      noise.connect(metal).connect(rasp).connect(volume)
      noise.start()
    }
    enabled = !enabled
    if (enabled) ctx.resume()
    else ctx.suspend()
    $('sound').setAttribute('aria-pressed', String(enabled))
    $('speaker').setAttribute('d', enabled ? 'M16 9q3 3 0 6m3-9q6 6 0 12' : 'M17 9l5 6m0-6-5 6')
  }
  $('sound').onclick = () => {
    toggle()
    render()
  }
  // Mix a short low-frequency hit with a filtered crack. The motor and
  // impacts share the mute control, but have different frequency envelopes.
  function impact(hit, now) {
    const metal = hit.kind !== 'kick' && hit.kind !== 'block' && hit.kind !== 'land'
    const end = now + (metal ? 0.27 : 0.16)
    const low = ctx.createOscillator()
    const snap = ctx.createBufferSource()
    const band = ctx.createBiquadFilter()
    const mix = ctx.createGain()
    snap.buffer = buf
    band.type = 'bandpass'
    band.frequency.setValueAtTime(metal ? 3800 : 1470, now)
    band.frequency.exponentialRampToValueAtTime(metal ? 740 : 260, end)
    low.frequency.setValueAtTime(metal ? 190 : 133, now)
    low.frequency.exponentialRampToValueAtTime(43, now + 0.09)
    low.connect(mix)
    snap.connect(band).connect(mix)
    mix.connect(volume)
    mix.gain.setValueAtTime(0, now)
    mix.gain.linearRampToValueAtTime(2.65 * hit.power, now + 0.004)
    mix.gain.exponentialRampToValueAtTime(0.001, end)
    low.start(now)
    low.stop(end)
    snap.start(now, 0, end - now)
  }
  // All one-shots share the existing mute gate. A silent seek resets
  // the cursor, so dragging past an accident cannot retrigger its audio.
  function cue(kind, now) {
    function note(type, hz, to, start, seconds, level, formant) {
      const end = start + seconds
      const source = type === 'noise' ? ctx.createBufferSource() : ctx.createOscillator()
      if (type === 'noise') source.buffer = buf
      else {
        source.type = type
        source.frequency.setValueAtTime(hz, start)
        source.frequency.exponentialRampToValueAtTime(to, end)
      }
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.linearRampToValueAtTime(level, start + Math.min(0.055, seconds * 0.14))
      gain.gain.exponentialRampToValueAtTime(0.0001, end)
      if (formant) {
        const band = ctx.createBiquadFilter()
        band.type = 'bandpass'
        band.frequency.value = formant
        band.Q.value = 3
        source.connect(band).connect(gain)
      } else source.connect(gain)
      gain.connect(volume)
      source.start(start)
      source.stop(end)
    }
    if (kind === 'horn') for (const hz of [392, 493]) note('triangle', hz, hz * 0.9, now, 0.62, 1.1)
    if (kind === 'spray') note('noise', 0, 0, now, 0.57, 1.78, 1750)
    if (kind === 'gasp') {
      for (const hz of [171, 226, 315]) {
        const at = now + (hz % 5) * 0.039
        note('sawtooth', hz, hz * 1.64, at, 0.55, 0.95, 730)
        note('sawtooth', hz, hz * 1.64, at, 0.61, 0.62, 1210)
      }
      note('noise', 0, 0, now, 0.77, 0.91, 1340)
    }
    if (kind === 'start' || kind === 'cough') {
      for (let j = 0; j < 3; j++) {
        note('noise', 0, 0, now + 0.089 * j, 0.133, 1.86, 610)
        note('sawtooth', 57, kind === 'start' ? 128 : 31, now + 0.089 * j, 0.166, 0.81)
      }
    }
  }
  let cursor
  return (v, flags, playing, t, hit, rider, sounds, seat, phone) => {
    if (!enabled) return
    const now = ctx.currentTime
    const audible = playing && !document.hidden
    if (audible && cursor < t && t - cursor < 0.52) {
      for (const e of sounds || []) if (e.i === seat && cursor < e.t && e.t <= t) cue(e.kind, now)
      if (phone && cursor < phone.t + 0.13 && t >= phone.t + 0.13) cue('gasp', now)
    }
    cursor = t
    const stopped = !!(flags & 16) || !!rider?.wreck
    throttle.gain.setTargetAtTime(stopped ? 0 : phone ? 0.28 : 1, now, 0.047)
    rasp.gain.setTargetAtTime(rider?.scraping ? 0.93 : 0, now, 0.022)
    volume.gain.setTargetAtTime(playing && !document.hidden ? 0.095 : 0, now, 0.03)
    engine.frequency.setTargetAtTime(54 + v * 1.3 + (v % 11) * 4.6, now, 0.08)
    filter.frequency.setTargetAtTime(230 + v * 8 + (flags & 2 ? 500 : 0), now, 0.06)
    if (t < lastHit || !hit) lastHit = -1
    if (hit && hit.t !== lastHit && hit.age < 0.15) {
      if (playing && !document.hidden) impact(hit, now)
      lastHit = hit.t
    }
    wind.gain.setTargetAtTime(stopped ? 0.03 : 0.17 + v * 0.004, now, 0.06)
  }
}
