import { carLane, carDistance } from './damage.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const commands = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyS: 'brake',
  ArrowDown: 'brake',
  Space: 'boost',
}

// A separate local clock and bike. Recorded opponents, collisions and scores stay read-only.
export function challenge(frame, shell, tr, leave) {
  const course = frame.course,
    rows = frame.scores.at(-1)
  const panel = document.createElement('section')
  panel.className = 'ghost'
  panel.innerHTML = `<div><b></b><button data-exit>${tr('退出挑战', 'Exit')}</button></div>
 <strong></strong><output></output>
 <aside><button data-hold="left" aria-label="${tr('左转', 'Turn left')}">←</button><button data-hold="right" aria-label="${tr('右转', 'Turn right')}">→</button>
 <button data-hold="brake">${tr('刹车', 'Brake')}</button><button data-hold="boost" class="accent">${tr('氮气', 'Boost')}</button></aside>
 <small>${tr('自动油门 · A/D 转向 · S 刹车 · 空格加速', 'Auto throttle · A/D steer · S brake · Space boost')}</small>
 <button data-restart hidden>${tr('再跑一次', 'Restart')}</button>`
  const q = (sel) => panel.querySelector(sel)
  shell.append(panel)
  shell.classList.add('driving')
  const controller = new AbortController()
  const keys = new Map()
  const clear = () => keys.clear()
  const held = (value) => [...keys.values()].includes(value)
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: controller.signal })
  for (const el of panel.querySelectorAll('[data-hold]')) {
    listen(el, 'pointerdown', (e) => {
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      keys.set(e.pointerId, el.dataset.hold)
    })
    listen(el, 'lostpointercapture', (e) => keys.delete(e.pointerId))
  }
  listen(window, 'keydown', (e) => {
    if (e.code === 'Escape') return leave()
    if (e.target.closest?.('#levels, #mix-button, #sound')) return
    if (commands[e.code]) {
      e.preventDefault()
      keys.set(e.code, commands[e.code])
    }
  })
  listen(window, 'keyup', (e) => keys.delete(e.code))
  listen(window, 'blur', clear)
  listen(document, 'visibilitychange', clear)
  q('[data-exit]').onclick = leave
  q('[data-restart]').onclick = reset
  const hits = new Set()
  let s, x, v, fuel, steer, time, hit, impact, done, reason, boost, brake
  function reset() {
    clear()
    hits.clear()
    s = steer = time = 0
    x = 1.65
    v = 32
    fuel = 65
    hit = -2
    done = boost = brake = false
    q('[data-restart]').hidden = true
  }
  reset()
  function collide(side, loss, what, cue) {
    impact = cue
    hit = time
    reason = what
    v = Math.max(8, v * loss)
    steer = side * 4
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
    steer += ((Number(held('right')) - Number(held('left'))) * 5.5 * grip - steer) * (1 - Math.exp(-9 * dt))
    v = clamp(
      v + ((brake ? -23 * grip : 12) + 11 * boost - 10 * (v / 60) ** 2 - 0.44 * Math.abs(steer)) * dt,
      8,
      78,
    )
    const bend = course.bends.find((b) => s >= b.start && s < b.end)
    const slip = bend ? -Math.sign(bend.angle) * Math.max(0, v - bend.safe * grip) * 0.23 : 0
    x += (steer + (wind * v) / 60 + slip) * dt
    s += v * dt
    if (Math.abs(x) > 6.07) {
      if (time - hit > 0.55) collide(-Math.sign(x), 0.68, tr('擦碰护栏', 'Rail contact'), 'rail')
      x = clamp(x, -5.88, 5.88)
    }
    for (const car of course.traffic || []) {
      if (hits.has(car) || Math.abs(carDistance(car, time) - s) > (car.half || 2.35) + 0.86) continue
      const dx = x - carLane(car, time)
      if (Math.abs(dx) > 1.34) continue
      hits.add(car)
      const side = Math.abs(car.x) > 4 ? -Math.sign(car.x) : Math.sign(dx) || 1
      collide(side, car.v > 0 ? 0.42 : 0.18, tr('碰撞减速', 'Traffic impact'), 'crash')
      x = clamp(carLane(car, time) + side * 1.55, -6, 6)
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
      while (delta > 0 && !done) {
        const dt = Math.min(1 / 60, delta)
        step(dt)
        delta -= dt
      }
    },
    sample() {
      const r = [s, x, v, 100, fuel, brake ? 8 : boost ? 2 : 0, 0]
      r.steer = steer * 0.16
      r.impact = impact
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
        : Math.round(v * 3.6) + ' km/h'
      q('output').textContent = done
        ? 'P' + (ahead + 1) + ' / ' + (riders.length + 1)
        : time - hit < 1
          ? reason
          : `${Math.ceil(course.length - s)} m · N₂O ${Math.round(fuel)}%`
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
