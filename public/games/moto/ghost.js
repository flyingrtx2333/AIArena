import { carLane, carDistance } from './damage.js'
import { mapTrace } from './hud.js'
import { paints, bikeIndex } from './bike.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const commands = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyW: 'throttle',
  ArrowUp: 'throttle',
  KeyS: 'brake',
  ArrowDown: 'brake',
  Space: 'boost',
}

export function bendCue(course, s, v, tr) {
  const bend = (course.bends || []).find((b) => b.end > s && b.start - s < 135)
  if (!bend) return null
  const dist = Math.max(0, Math.round(bend.start - s))
  const sharp = Math.abs(bend.angle) >= 0.8
  const right = bend.angle > 0
  const arrow = right ? '↱' : '↰'
  const kind = right
    ? sharp ? tr('右急弯', 'Sharp R') : tr('右弯', 'Right')
    : sharp ? tr('左急弯', 'Sharp L') : tr('左弯', 'Left')
  const safeKmh = Math.round(bend.safe * 3.6)
  const over = v > bend.safe * 1.06
  const where = dist > 0 ? `${dist} m` : tr('弯中', 'In bend')
  return {
    text: `${arrow} ${kind} · ${where} · ${tr('建议', 'Safe')} ${safeKmh} km/h`,
    danger: over && dist < 85,
  }
}

export function drivingControls(panel, leave, extra = {}) {
  const bindings = { ...commands, ...extra }
  const controller = new AbortController()
  const q = (sel) => panel.querySelector(sel)
  const keys = new Map()
  const taps = new Set()
  let lastDir = 0
  let lastTapDir = 0
  let dirSince = 0
  function press(id, key) {
    if (!keys.has(id)) {
      taps.add(key)
      if (key === 'left') {
        lastTapDir = -1
        if (lastDir !== -1) dirSince = performance.now()
      } else if (key === 'right') {
        lastTapDir = 1
        if (lastDir !== 1) dirSince = performance.now()
      }
    }
    keys.set(id, key)
    if (key === 'left') lastDir = -1
    else if (key === 'right') lastDir = 1
  }
  const release = (id) => {
    keys.delete(id)
    if (!held('left') && !held('right')) {
      lastDir = 0
      dirSince = 0
    }
  }
  const clear = () => {
    keys.clear()
    taps.clear()
    lastDir = lastTapDir = dirSince = 0
  }
  const held = (value) => [...keys.values()].includes(value)
  let gyroActive = false, gyroZero = null, gyroTilt = 0
  const gyroSupported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window
  function onOrientation(e) {
    if (!gyroActive) return
    const angle = screen.orientation?.angle ?? window.orientation ?? 0
    const raw = angle === 90 ? e.beta : angle === -90 || angle === 270 ? -e.beta : e.gamma
    if (raw == null || Number.isNaN(raw)) return
    if (gyroZero == null) gyroZero = raw
    const diff = raw - gyroZero
    gyroTilt = Math.abs(diff) < 3 ? 0 : clamp((diff - Math.sign(diff) * 3) / 22, -1, 1)
  }
  const gyro = {
    supported: gyroSupported,
    get active() { return gyroActive },
    async toggle() {
      if (gyroActive) {
        gyroActive = false
        gyroTilt = 0
        gyroZero = null
        panel.classList.remove('gyro-on')
        return false
      }
      if (!gyroSupported) return false
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission().catch(() => 'denied')
        if (res !== 'granted') return false
      }
      gyroZero = null
      gyroTilt = 0
      gyroActive = true
      panel.classList.add('gyro-on')
      return true
    },
  }
  if (gyroSupported) listen(window, 'deviceorientation', onOrientation)
  function steer() {
    const l = held('left'), r = held('right')
    const dir = l && r ? lastDir : Number(r) - Number(l)
    if (dir) {
      const age = dirSince ? performance.now() - dirSince : 120
      const ramp = clamp(0.58 + 0.42 * (age / 110), 0.58, 1)
      return dir * ramp
    }
    return gyroActive ? gyroTilt : 0
  }
  function steerTap() {
    const dir = lastTapDir
    lastTapDir = 0
    return dir ? dir * 0.38 : 0
  }
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: controller.signal })
  for (const el of panel.querySelectorAll('[data-hold]')) {
    listen(el, 'pointerdown', (e) => {
      e.preventDefault()
      try { el.setPointerCapture(e.pointerId) } catch {}
      press(e.pointerId, el.dataset.hold)
    })
    listen(el, 'pointerup', (e) => release(e.pointerId))
    listen(el, 'pointercancel', (e) => release(e.pointerId))
    listen(el, 'lostpointercapture', (e) => release(e.pointerId))
  }
  listen(window, 'keydown', (e) => {
    if (e.code === 'Escape') return leave()
    if (e.target.closest?.('#levels, #mix-button, #sound')) return
    if (bindings[e.code]) {
      e.preventDefault()
      press(e.code, bindings[e.code])
    }
  })
  listen(window, 'keyup', (e) => release(e.code))
  listen(window, 'blur', clear)
  listen(document, 'visibilitychange', clear)
  q('[data-exit]').onclick = leave
  return { held, clear, controller, taps, steer, steerTap, gyro }
}

// A separate local clock and bike. Recorded opponents, collisions and scores stay read-only.
export function challenge(frame, shell, tr, leave, path) {
  const course = frame.course,
    rows = frame.scores.at(-1)
  const colors = [...frame.seats.map((k) => paints[bikeIndex(k)]), '#ffffff']
  const panel = document.createElement('section')
  panel.className = 'ghost'
  panel.innerHTML = `<div><b></b><span class="ghost-actions"><button data-gyro aria-pressed="false">${tr('陀螺仪', 'Gyro')}</button><button data-exit>${tr('退出挑战', 'Exit')}</button></span></div>
 <strong></strong><output></output><span class="duel-bend" hidden></span>
 <aside><button data-hold="left" aria-label="${tr('左转', 'Turn left')}">←</button><button data-hold="right" aria-label="${tr('右转', 'Turn right')}">→</button>
 <button data-hold="brake">${tr('刹车', 'Brake')}</button><button data-hold="throttle">${tr('油门', 'Gas')}</button><button data-hold="boost" class="accent">${tr('氮气', 'Boost')}</button></aside>
 <small>${tr('W/↑ 油门 · S/↓ 刹车 · A/D 或 ←/→ 转向 · 空格加速', 'W/↑ gas · S/↓ brake · A/D steer · Space boost')}</small>
 <button data-restart hidden>${tr('再跑一次', 'Restart')}</button>`
  const q = (sel) => panel.querySelector(sel)
  shell.append(panel)
  shell.classList.add('driving')
  const { held, clear, controller, steer: steerDir, gyro } = drivingControls(panel, leave)
  const gyroBtn = q('[data-gyro]'), bendEl = q('.duel-bend')
  const buttons = [...panel.querySelectorAll('[data-hold]')]
  if (!gyro.supported) gyroBtn.hidden = true
  gyroBtn.onclick = async () => {
    const on = await gyro.toggle()
    gyroBtn.setAttribute('aria-pressed', String(on))
    gyroBtn.textContent = on ? tr('陀螺仪：开', 'Gyro: On') : tr('陀螺仪', 'Gyro')
  }
  q('[data-restart]').onclick = reset
  const contacts = new Set()
  let s, x, v, fuel, steer, ax, pending, time, hit, impact, impactPower, done, reason, boost, brake
  function reset() {
    clear()
    contacts.clear()
    s = steer = time = ax = pending = 0
    x = 1.65
    v = 32
    fuel = 65
    hit = -2
    impactPower = 0
    done = boost = brake = false
    q('[data-restart]').hidden = true
  }
  reset()
  function collide(side, loss, what, cue, normal = Math.abs(steer)) {
    impact = cue
    impactPower = clamp(normal / (cue === 'rail' ? 7 : 42), 0.08, 1.65)
    hit = time
    reason = what
    v *= loss
    steer = side * Math.max(2, Math.min(4.5, Math.abs(steer) * 0.55))
  }
  function step(dt) {
    time += dt
    const phase = (course.phase || 0) + time * 0.108
    const level = course.weather ? 0.55 + 0.35 * Math.sin(phase) + 0.1 * Math.cos(phase * 2) : 0
    const grip = 1 - ({ rain: 0.12, storm: 0.18, snow: 0.2, dust: 0.066 }[course.weather] ?? 0.02) * level
    const wind =
      level * ({ wind: 1.1, storm: 0.66, dust: 0.92 }[course.weather] ?? 0.1) * Math.sin(phase * 2.25)
    brake = held('brake')
    boost = !brake && held('boost') && fuel >= 0.5
    fuel = clamp(fuel + (boost ? -20 : 1.9) * dt, 0, 100)
    const bend = course.bends.find((b) => s >= b.start && s < b.end)
    const pulse = bend ? Math.sin((Math.PI * (s - bend.start)) / (bend.end - bend.start)) : 0
    const curvature = bend ? (Math.PI * bend.angle * pulse) / (2 * (bend.end - bend.start)) : 0
    const excess = bend ? Math.max(0, v - bend.safe * grip - 18 * (1 - pulse)) : 0
    const demand = steerDir()
    const maxSteer = 18 * grip
    const centrifugal = -curvature * v * v * 0.68
    const maxLatSpeed = Math.min(7.2 * grip, 0.44 * Math.abs(v))
    let force
    if (Math.abs(demand) >= 0.05) {
      const target = demand * maxLatSpeed
      force = clamp(demand * maxSteer * 0.72 + (target - steer) * 6.5, -maxSteer, maxSteer)
    } else {
      force = Math.abs(curvature) < 1e-4 ? clamp(-steer * 11, -12 * grip, 12 * grip) : 0
    }
    const lateral = force + centrifugal + (wind * v) / 32
    const traction = Math.max(4, Math.sqrt(Math.max(0, (19 * grip) ** 2 - force * force)))
    const gas = held('throttle') || boost ? 1 : 0
    const drive = brake ? -traction : 12 * gas + 11 * boost
    const thrust = drive - 10 * (v / 60) ** 2 - 0.35 * Math.abs(steer) - 1.4 * excess
    const old = v,
      start = s,
      lane = x
    // Replayed traffic can briefly push the ghost backwards.
    v = old < 0 ? Math.min(0, old + traction * dt) : clamp(v + clamp(thrust, -traction, traction) * dt, 0, 78)
    const visualAx = force - curvature * v * v
    ax += (visualAx - ax) * (1 - Math.exp(-10 * dt))
    x += (steer + 0.5 * lateral * dt) * dt
    steer += lateral * dt
    const forward = (old + v) * 0.5
    s +=
      (Math.sign(forward) * Math.sqrt(Math.max(0, forward ** 2 - steer ** 2)) * dt) / (1 - curvature * lane)
    if (Math.abs(x) >= 6.86) {
      const side = -Math.sign(x)
      x = -side * 6.86
      if (time - hit > 0.55) collide(side, 0.68, tr('擦碰护栏', 'Rail contact'), 'rail')
      else steer = side * Math.abs(steer) * 0.25
    }
    for (const car of course.traffic || []) {
      const z = carDistance(car, time)
      const half = (car.half || 2.35) + 0.81
      if (Math.abs(z - s) > half + 0.06) {
        contacts.delete(car)
        continue
      }
      const cx = carLane(car, time)
      const dx = x - cx
      const width = car.v > 0 ? 1.39 : 1.31
      if (Math.abs(dx) > width + 0.05) contacts.delete(car)
      if (Math.abs(dx) > width || Math.abs(z - s) > half) continue
      const previous = carDistance(car, time - dt)
      const bumper = Math.abs(start - previous) >= half - 0.00001
      const side =
        bumper && Math.abs(cx) + width > 6.86
          ? -Math.sign(cx)
          : Math.sign(lane - carLane(car, time - dt)) || 1
      if (!contacts.has(car)) {
        contacts.add(car)
        const closing = bumper
          ? Math.abs(v - (z - previous) / dt)
          : Math.abs(steer - (cx - carLane(car, time - dt)) / dt)
        collide(side, car.v > 0 ? 0.42 : 0.18, tr('碰撞减速', 'Traffic impact'), 'crash', closing)
      }
      // Resolve the face crossed during this fixed step. A bumper can
      // transfer its velocity but never relocate the bike to another lane.
      if (bumper) {
        s = z + Math.sign(start - previous) * half
        v = (z - previous) / dt
        if (steer * side < 2.4) steer = side * 2.4
      } else {
        x = clamp(cx + side * width, -6.86, 6.86)
        steer = side * Math.max(0, steer * side)
      }
    }
    if (s >= course.length) {
      time -= (s - course.length) / v
      s = course.length
      done = true
    }
  }
  return {
    get done() {
      return done
    },
    get time() {
      return time
    },
    advance(delta) {
      pending += delta
      const dt = 1 / 120
      while (pending + 1e-10 >= dt && !done) {
        step(dt)
        pending -= dt
      }
    },
    sample() {
      const r = [s, x, v, 100, fuel, brake ? 8 : boost ? 2 : 0, 0]
      r.vx = steer
      r.ax = ax
      r.steer = steer * 0.16
      r.impact = impact
      r.impactPower = impactPower
      r.hit = Math.max(0, 1 - (time - hit) * 2.8)
      return r
    },
    show(riders) {
      const ahead = done
        ? rows.filter((row) => row.time != null && row.time < time).length
        : riders.filter((r, i) => {
            const row = rows.find((row) => row.seat === frame.seats[i])
            return (row.time != null && row.time <= time) || (!(row.out && row.out <= time) && r[0] > s)
          }).length
      q('b').textContent =
        `${tr('影子计时', 'Ghost race')}  P${ahead + 1}/${riders.length + 1} · ${time.toFixed(2)} s`
      q('strong').textContent = done
        ? tr('冲线', 'Finished') + '  ' + time.toFixed(3) + ' s'
        : Math.round(Math.abs(v) * 3.6) + ' km/h'
      q('output').textContent = done
        ? 'P' + (ahead + 1) + ' / ' + (riders.length + 1)
        : time - hit < 1
          ? reason
          : `${Math.ceil(course.length - s)} m · N₂O ${Math.round(fuel)}%`
      const cue = !done && bendCue(course, s, v, tr)
      bendEl.hidden = !cue
      if (cue) {
        bendEl.textContent = cue.text
        bendEl.classList.toggle('danger', cue.danger)
      }
      if (path) {
        const me = [s, x, v]
        me.point = path(s, x)
        mapTrace(path, [...riders, me], riders.length, course, time, colors)
      }
      for (const button of buttons) button.classList.toggle('held', held(button.dataset.hold))
      q('[data-restart]').hidden = !done
      q('aside').hidden = q('small').hidden = done
    },
    dispose() {
      controller.abort()
      panel.remove()
      shell.classList.remove('driving')
    },
  }
}
