import { escHtml as esc, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { $, api, tr } from './panels.js'
import { regions } from './series.js'
import { drivingControls, bendCue } from './ghost.js'
import { carLane, carDistance } from './damage.js'
import { suitLogos } from './leathers.js'
import { mapTrace } from './hud.js'
import { paints, bikeIndex } from './bike.js'

const name = (key) => shortModelName(key.split('|').pop())
const request = (action, body = {}) =>
  api('duel', { action: 'duel_' + action, ...body }, AbortSignal.timeout(15000))

export function duelMenu(start, pause) {
  const button = $('btn-duel')
  const dialog = document.createElement('dialog')
  dialog.id = 'duel-picker'
  dialog.setAttribute('aria-labelledby', 'duel-title')
  const q = (sel) => dialog.querySelector(sel)
  const title = tr('真人 VS AI', 'Player vs AI')
  dialog.innerHTML = `<form>
    <div class="duel-head"><h3 id="duel-title">${title}</h3>
    <button type="button" aria-label="${tr('关闭', 'Close')}">×</button></div>
    <div class="options">
      <label>${tr('路线', 'Route')}<select name="world">${Object.entries(regions)
        .map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>
      <label>${tr('种子', 'Seed')}<input name="seed" required type="number" min="0" max="2147483647"></label>
    </div>
    <div class="duel-head"><b id="duel-count">${tr('选择对手', 'Opponents')}</b><small>${tr('最多 7 位 · 每站均分', 'Up to 7 · Avg points')}</small></div>
    <div id="duel-options"></div>
    <div class="duel-head duel-foot">
      <button type="button" class="ar-btn" data-invite>${tr('复制邀请链接', 'Copy invite link')}</button>
      <button class="ar-btn primary" disabled type="submit">${tr('开始对战', 'Start duel')}</button></div></form>`
  document.body.append(dialog)
  const options = q('#duel-options')
  const countLabel = q('#duel-count')
  const launch = q('[type=submit]')
  const inviteBtn = q('[data-invite]')
  q('[type=button]').onclick = () => dialog.close()
  button.hidden = false
  button.textContent = title
  const worldField = q('[name=world]')
  const seedField = q('[name=seed]')
  let list = [], version = 0, inviteTimer = 0
  inviteBtn.onclick = async () => {
    const share = new URL(location.pathname, location.origin)
    share.searchParams.set('duel', '1')
    share.searchParams.set('world', worldField.value)
    if (Number.isFinite(seedField.valueAsNumber)) share.searchParams.set('seed', String(seedField.valueAsNumber))
    const text = share.toString()
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const box = document.createElement('textarea')
      box.value = text
      box.style.position = 'fixed'
      box.style.opacity = '0'
      document.body.append(box)
      box.select()
      document.execCommand('copy')
      box.remove()
    }
    inviteBtn.textContent = tr('✓ 已复制邀请链接', '✓ Link copied')
    clearTimeout(inviteTimer)
    inviteTimer = setTimeout(() => {
      inviteBtn.textContent = tr('复制邀请链接', 'Copy invite link')
    }, 2000)
  }
  function syncSelection(changed) {
    const picked = [...options.querySelectorAll('input[type=checkbox]:checked')]
    if (picked.length > 7 && changed) {
      changed.checked = false
      picked.pop()
    }
    const n = picked.length
    countLabel.textContent = `${tr('选择对手', 'Opponents')} (${n}/7)`
    launch.disabled = n < 1
  }
  options.onchange = (e) => syncSelection(e.target)
  button.onclick = async () => {
    pause()
    const id = ++version
    launch.disabled = true
    countLabel.textContent = tr('选择对手', 'Opponents')
    options.textContent = tr('正在读取历史成绩…', 'Loading results…')
    seedField.value = Math.floor(Math.random() * 1000000)
    dialog.showModal()
    try {
      const { opponents } = await request('list')
      if (version !== id || !dialog.open) return
      list = opponents
      if (!list.length) {
        options.textContent = tr('暂无可用策略，请先完成一场 AI 比赛。', 'No saved programs. Finish an AI race first.')
        return
      }
      options.innerHTML = list.map((r, i) =>
        `<label><input type="checkbox" name="opponent" value="${i}" ${i ? '' : 'checked'}>
          ${modelLogoSvg(r.model)}<span><b>${esc(name(r.model))}</b>
          <small>${tr('赛事', 'Race')} #${r.source} · ${r.wins}/${r.runs} ${tr('胜', 'wins')}</small></span>
          <strong>${r.average.toFixed(2)}</strong></label>`
      ).join('')
      options.scrollTop = 0
      syncSelection()
    } catch (e) {
      options.textContent = e.message
    }
  }
  q('form').onsubmit = (e) => {
    e.preventDefault()
    if (launch.disabled) return
    const opponents = [...options.querySelectorAll('input[type=checkbox]:checked')].map((el) => {
      const { model, source } = list[+el.value]
      return { model, source }
    })
    if (!opponents.length) return
    const world = q('select').value
    const seed = seedField.valueAsNumber
    dialog.close()
    start({ opponents, world, seed })
  }
  const params = new URLSearchParams(location.search)
  if (params.get('duel') === '1') {
    const presetWorld = params.get('world')
    const presetSeed = params.get('seed')
    params.delete('duel')
    params.delete('world')
    params.delete('seed')
    const clean = location.pathname + (params.toString() ? '?' + params.toString() : '')
    history.replaceState(null, '', clean)
    button.click()
    if (presetWorld && Object.hasOwn(regions, presetWorld)) worldField.value = presetWorld
    if (presetSeed != null && /^\d+$/.test(presetSeed)) seedField.value = presetSeed
  }
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const keys = { KeyQ: 'kickLeft', KeyE: 'kickRight', KeyF: 'guard' }

export function duelDriver(options, stage, sound, leave) {
  const panel = document.createElement('section')
  panel.className = 'ghost duel-live'
  const q = (sel) => panel.querySelector(sel)
  const controls = {
    left: '←', right: '→', kickLeft: tr('左踢', 'Kick L'), guard: tr('格挡', 'Guard'),
    kickRight: tr('右踢', 'Kick R'), brake: tr('刹车', 'Brake'), throttle: tr('油门', 'Gas'), boost: tr('氮气', 'Boost'),
  }
  const opps = options.opponents || [{ model: options.model, source: options.source }]
  const heading = opps.length === 1
    ? `01 ${tr('你', 'You')}　VS　02 ${esc(name(opps[0].model))}`
    : `01 ${tr('你', 'You')}　VS　${opps.length} AI`
  panel.innerHTML = `<div><b>${heading}</b>
      <span class="ghost-actions"><button data-gyro aria-pressed="false">${tr('陀螺仪', 'Gyro')}</button>
      <button data-exit>${tr('退出', 'Exit')}</button></span></div>
    <strong></strong><output></output><span class="duel-gap"></span><span class="duel-bend" hidden></span>
    <span class="duel-end-actions" hidden><button data-restart>${tr('再战一局', 'Rematch')}</button><a data-replay hidden>${tr('观看回放', 'Watch replay')}</a></span>
    <aside>${Object.entries(controls).map(([key, label]) =>
      `<button data-hold="${key}" class="${key === 'boost' ? 'accent' : ''}">${label}</button>`).join('')}</aside>
    <small>${tr('W/↑ 油门 · S/↓ 刹车 · A/D 或 ←/→ 转向 · Q/E 踢击 · F 格挡 · 空格氮气',
      'W/↑ gas · S/↓ brake · A/D steer · Q/E kick · F guard · Space boost')}</small>`
  const shell = $('shell')
  shell.append(panel)
  shell.classList.add('driving')
  const { controller, taps, clear, held, steer: steerDir, gyro } = drivingControls(panel, leave, keys)
  const title = q('strong'), info = q('output'), gap = q('.duel-gap'), bendEl = q('.duel-bend')
  const endBar = q('.duel-end-actions'), retry = q('[data-restart]'), replayLink = q('[data-replay]'), gyroBtn = q('[data-gyro]')
  const buttons = [...panel.querySelectorAll('[data-hold]')]
  const seats = 'ABCDEFGH'.slice(0, 1 + opps.length).split('')
  const colors = seats.map((k) => paints[bikeIndex(k)])
  if (!gyro.supported) gyroBtn.hidden = true
  gyroBtn.onclick = async () => {
    const on = await gyro.toggle()
    gyroBtn.setAttribute('aria-pressed', String(on))
    gyroBtn.textContent = on ? tr('陀螺仪：开', 'Gyro: On') : tr('陀螺仪', 'Gyro')
  }

  let frame, path, countdown, time, done, pending, started
  let me, ais, result, finishTime, contacts, recorded, nextRecord
  const disposed = () => controller.signal.aborted

  function initBike(seat, x, aiIndex = -1) {
    return {
      seat, aiIndex, s: 0, x, v: 32, vx: 0, lean: 0, ax: 0, hp: 100, nitro: 65,
      cooldown: 0, guardUntil: 0, down: 0, side: 1, hit: -2,
      kickSide: 0, kickUntil: 0, finish: null,
    }
  }

  function sampleRow(b, isMe) {
    const braking = isMe && held('brake')
    const boosting = isMe && !braking && held('boost') && b.nitro >= 0.5
    const flags = (b.down > 0 ? 16 : 0) | (braking ? 8 : 0) | (b.guardUntil > time ? 4 : 0) | (boosting ? 2 : 0)
    const kick = b.kickUntil > time ? b.kickSide : 0
    return [
      +b.s.toFixed(3), +b.x.toFixed(3), +b.v.toFixed(2),
      Math.max(0, Math.round(b.hp)), +b.nitro.toFixed(1),
      flags, kick, +b.vx.toFixed(2),
    ]
  }

  function finish(label) {
    done = true
    sound.pause()
    title.textContent = label
    bendEl.hidden = true
    q('aside').hidden = q('small').hidden = true
    endBar.hidden = false
  }

  function saveReplay() {
    if (!recorded || recorded.length < 2 || !result) return
    const payload = {
      seed: options.seed, world: options.world,
      opponents: opps.map((o) => o.model),
      samples: recorded, times: result,
    }
    request('save', payload)
      .then((res) => {
        if (disposed() || !res?.id) return
        replayLink.href = `${location.pathname}?id=${res.id}`
        replayLink.hidden = false
      })
      .catch(() => {})
  }

  function failed(e) {
    finish(tr('开赛失败', 'Could not start'))
    info.textContent = e.message
  }

  async function reset() {
    clear()
    frame = path = result = null
    done = started = false
    time = pending = 0
    nextRecord = 0.2
    recorded = null
    finishTime = Infinity
    countdown = 3
    contacts = new Set()
    endBar.hidden = true
    replayLink.hidden = true
    bendEl.hidden = true
    q('aside').hidden = q('small').hidden = false
    title.textContent = tr('准备发车', 'Preparing')
    info.textContent = regions[options.world] + (opps.length === 1 ? ' · #' + opps[0].source : ` · ${opps.length} AI`)
    gap.textContent = ''
    try {
      const data = await request('local', { opponents: opps, world: options.world, seed: options.seed })
      if (disposed()) return
      const modelMap = { A: 'local' }
      opps.forEach((o, i) => { modelMap[seats[i + 1]] = o.model })
      const [logos, art] = await Promise.all([
        suitLogos(modelMap), stage.environment(data.frame.course),
      ])
      if (disposed()) return
      const events = []
      const scene = stage.load(data.frame, events, logos, art)
      path = scene.path
      frame = data.frame
      const grid = frame.samples[0]
      me = initBike('A', grid[0][1])
      ais = opps.map((_, i) => initBike(seats[i + 1], grid[i + 1][1], i))
      recorded = [[sampleRow(me, true), ...ais.map((b) => sampleRow(b, false))]]
      sound.load(frame, events, scene.life)
      $('map-wrap').hidden = false
    } catch (e) {
      if (!disposed()) failed(e)
    }
  }

  function aiRef(idx, t) {
    const list = (frame.ais && frame.ais[idx]) || frame.ai
    const u = clamp(t / frame.dt, 0, list.length - 1)
    const i = Math.floor(u), j = Math.min(list.length - 1, i + 1), f = u - i
    const a = list[i], b = list[j]
    return {
      s: a[0] + (b[0] - a[0]) * f,
      x: a[1] + (b[1] - a[1]) * f,
      v: a[2] + (b[2] - a[2]) * f,
      flags: a[3],
      kick: a[4],
      vx: a[5] + (b[5] - a[5]) * f,
    }
  }

  function knockDown(b, side) {
    b.hp = 0
    b.down = 2.1
    b.side = side || 1
    b.v *= 0.25
    b.vx = b.side * 3.5
    b.hit = time
  }

  function stepPhysics(dt) {
    time += dt
    const course = frame.course
    const phase = (course.phase || 0) + time * 0.108
    const level = course.weather ? 0.55 + 0.35 * Math.sin(phase) + 0.1 * Math.cos(phase * 2) : 0
    const grip = 1 - ({ rain: 0.12, storm: 0.18, snow: 0.2, dust: 0.066 }[course.weather] ?? 0.02) * level
    const wind = level * ({ wind: 1.1, storm: 0.66, dust: 0.92 }[course.weather] ?? 0.1) * Math.sin(phase * 2.25)

    // 1. Update player bike (pure manual throttle, brake, steer, boost, kick, guard)
    me.cooldown = Math.max(0, me.cooldown - dt)
    if (me.down > 0) {
      me.down = Math.max(0, me.down - dt)
      me.v = Math.max(0, me.v - 14 * dt)
      me.vx *= Math.exp(-5 * dt)
      me.s = Math.min(course.length, me.s + me.v * dt)
      me.x = clamp(me.x + me.vx * dt, -6.86, 6.86)
      if (me.down === 0) {
        me.hp = 100
        me.v = Math.max(me.v, 22)
      }
    } else if (me.finish == null) {
      const brake = held('brake')
      const boost = !brake && held('boost') && me.nitro >= 0.5
      const throttle = !brake && (held('throttle') || boost)
      const guard = (held('guard') || taps.has('guard')) && time >= me.guardUntil
      if (guard) me.guardUntil = Math.max(me.guardUntil, time + 0.18)
      const kick = Number(held('kickRight') || taps.has('kickRight')) - Number(held('kickLeft') || taps.has('kickLeft'))
      me.nitro = clamp(me.nitro + (boost ? -20 : 2.1) * dt, 0, 100)
      if (kick && !guard && me.cooldown <= 0) {
        me.cooldown = 1.1
        me.kickSide = kick
        me.kickUntil = time + 0.34
        const targets = ais
          .filter((b) => b.down <= 0 && Math.abs(b.s - me.s) <= 2.9 && (b.x - me.x) * kick > 0 && Math.abs(b.x - me.x) <= 2.35)
          .sort((a, b) => Math.hypot(a.s - me.s, a.x - me.x) - Math.hypot(b.s - me.s, b.x - me.x))
        const target = targets[0]
        if (target) {
          const blocked = target.guardUntil > time
          if (blocked) {
            me.vx -= kick * 1.4
            me.hit = time
          } else {
            target.hp -= 18
            target.v = Math.max(8, target.v - 4.2)
            target.vx += kick * 4.4
            target.hit = time
            if (target.hp <= 0) knockDown(target, kick)
          }
        }
      }
      const bend = course.bends.find((b) => me.s >= b.start && me.s < b.end)
      const pulse = bend ? Math.sin((Math.PI * (me.s - bend.start)) / (bend.end - bend.start)) : 0
      const curvature = bend ? (Math.PI * bend.angle * pulse) / (2 * (bend.end - bend.start)) : 0
      const excess = bend ? Math.max(0, me.v - bend.safe * grip - 18 * (1 - pulse)) : 0
      const demand = steerDir()
      // Smooth continuous lean angle (-1..1): no snapping left/right, responsive counter-lean.
      const rate = Math.abs(demand) < 0.05 ? 4.8 : demand * me.lean < 0 ? 5.6 : 3.8
      me.lean += clamp(demand - me.lean, -rate * dt, rate * dt)
      const speedScale = clamp(Math.abs(me.v) / 14, 0, 1)
      const maxLat = 16.5 * grip * speedScale
      const tireLat = me.lean * maxLat
      // Real centrifugal pull pushes wide in bends unless the rider leans into the turn.
      const centrifugal = -curvature * me.v * me.v * 0.52
      const damping = -me.vx * (3.1 + 1.4 * (1 - Math.abs(me.lean)))
      const lateral = tireLat + centrifugal + damping + (wind * me.v) / 32
      const traction = Math.max(4, Math.sqrt(Math.max(0, (19 * grip) ** 2 - tireLat * tireLat)))
      const drive = brake ? -traction : (throttle ? 12 : 0) + 11 * boost
      const thrust = drive - 10 * (me.v / 60) ** 2 - 0.25 * Math.abs(me.vx) - 1.2 * excess
      const oldV = me.v, startS = me.s, lane = me.x
      me.v = oldV < 0 ? Math.min(0, oldV + traction * dt) : clamp(me.v + clamp(thrust, -traction, traction) * dt, 0, 78)
      // Visual lean tracks the smooth manual lean angle directly, never snapping or auto-leaning.
      me.ax = me.lean * 11.5 * speedScale - curvature * me.v * me.v
      me.x += (me.vx + 0.5 * lateral * dt) * dt
      me.vx += lateral * dt
      const forward = (oldV + me.v) * 0.5
      me.s += (Math.sign(forward) * Math.sqrt(Math.max(0, forward ** 2 - me.vx ** 2)) * dt) / Math.max(0.8, 1 - curvature * lane)
      if (Math.abs(me.x) >= 6.86) {
        const side = -Math.sign(me.x)
        me.x = -side * 6.86
        if (time - me.hit > 0.55) {
          me.hit = time
          me.hp -= 12
          me.v *= 0.72
          me.vx = side * Math.max(2, Math.min(4.2, Math.abs(me.vx) * 0.55))
          if (me.hp <= 0) knockDown(me, side)
        } else {
          me.vx = side * Math.abs(me.vx) * 0.25
        }
      }
      // Traffic collisions for player
      for (const car of course.traffic || []) {
        const z = carDistance(car, time)
        const half = (car.half || 2.35) + 0.81
        if (Math.abs(z - me.s) > half + 0.06) {
          contacts.delete(car)
          continue
        }
        const cx = carLane(car, time)
        const dx = me.x - cx
        const width = car.v > 0 ? 1.39 : 1.31
        if (Math.abs(dx) > width + 0.05) contacts.delete(car)
        if (Math.abs(dx) > width || Math.abs(z - me.s) > half) continue
        const previous = carDistance(car, time - dt)
        const bumper = Math.abs(startS - previous) >= half - 0.00001
        const side = bumper && Math.abs(cx) + width > 6.86 ? -Math.sign(cx) : Math.sign(lane - carLane(car, time - dt)) || 1
        if (!contacts.has(car)) {
          contacts.add(car)
          me.hit = time
          me.hp -= bumper ? 42 : 20
          me.v *= car.v > 0 ? 0.45 : 0.22
          me.vx = side * Math.max(2.4, Math.abs(me.vx) * 0.5)
          if (me.hp <= 0) knockDown(me, side)
        }
        if (bumper) {
          me.s = z + Math.sign(startS - previous) * half
          me.v = Math.max(0, (z - previous) / dt)
        } else {
          me.x = clamp(cx + side * width, -6.86, 6.86)
          me.vx = side * Math.max(0, me.vx * side)
        }
      }
      if (me.s >= course.length) {
        me.finish = time - (me.s - course.length) / Math.max(1, me.v)
        me.s = course.length
      }
    }
    taps.clear()

    // 2. Update all AI bikes (each follows its archived strategy line + reacts to player combat)
    for (const ai of ais) {
      ai.cooldown = Math.max(0, ai.cooldown - dt)
      if (ai.down > 0) {
        ai.down = Math.max(0, ai.down - dt)
        ai.v = Math.max(0, ai.v - 14 * dt)
        ai.vx *= Math.exp(-5 * dt)
        ai.s = Math.min(course.length, ai.s + ai.v * dt)
        ai.x = clamp(ai.x + ai.vx * dt, -6.86, 6.86)
        if (ai.down === 0) {
          ai.hp = 100
          ai.v = Math.max(ai.v, 24)
        }
      } else if (ai.finish == null) {
        const ref = aiRef(ai.aiIndex, time)
        const targetV = clamp(ref.v + clamp((ref.s - ai.s) * 0.45, -6, 10), 10, 78)
        ai.v += clamp((targetV - ai.v) * 4.5, -16, 14) * dt
        const desiredVx = clamp((ref.x - ai.x) * 4.5 + ref.vx * 0.4, -6, 6)
        const ax = clamp((desiredVx - ai.vx) * 7.5, -11, 11)
        ai.ax += (ax - ai.ax) * (1 - Math.exp(-8 * dt))
        ai.vx += ax * dt
        ai.x = clamp(ai.x + ai.vx * dt, -6.6, 6.6)
        ai.s += ai.v * dt
        if (me.down <= 0 && Math.abs(me.s - ai.s) <= 2.6 && Math.abs(me.x - ai.x) <= 2.2) {
          if (ref.flags & 4) ai.guardUntil = time + 0.25
          else if (ai.cooldown <= 0 && ((ref.kick && Math.sign(me.x - ai.x) === ref.kick) || Math.abs(me.x - ai.x) < 1.5)) {
            const dir = Math.sign(me.x - ai.x) || 1
            ai.cooldown = 1.4
            ai.kickSide = dir
            ai.kickUntil = time + 0.34
            if (me.guardUntil > time) {
              ai.vx -= dir * 1.4
              ai.hit = time
            } else {
              me.hp -= 14
              me.v = Math.max(8, me.v - 3.2)
              me.vx += dir * 3.8
              me.hit = time
              if (me.hp <= 0) knockDown(me, dir)
            }
          }
        }
        if (ai.s >= course.length) {
          ai.finish = time - (ai.s - course.length) / Math.max(1, ai.v)
          ai.s = course.length
        }
      }
    }

    // 3. Pairwise bike-to-bike side bump separation
    const allBikes = [me, ...ais]
    for (let i = 0; i < allBikes.length; i++) {
      const a = allBikes[i]
      if (a.down > 0) continue
      for (let j = i + 1; j < allBikes.length; j++) {
        const b = allBikes[j]
        if (b.down > 0 || Math.abs(a.s - b.s) >= 1.85 || Math.abs(a.x - b.x) >= 0.88) continue
        const side = a.x >= b.x ? 1 : -1
        const mid = clamp((a.x + b.x) * 0.5, -6.2, 6.2)
        a.x = mid + side * 0.44
        b.x = mid - side * 0.44
        const rel = (a.vx - b.vx) * side
        if (rel < 0) {
          a.vx -= side * rel * 0.65
          b.vx += side * rel * 0.65
        }
      }
    }

    if (recorded && time + 1e-6 >= nextRecord && recorded.length < 699) {
      recorded.push([sampleRow(me, true), ...ais.map((b) => sampleRow(b, false))])
      nextRecord += 0.2
    }

    const limit = course.timeLimit || 120
    const finished1v1 = ais.length === 1 && ais[0].finish != null
    if (me.finish != null || finished1v1 || time >= limit) {
      if (recorded && recorded.length < 700) recorded.push([sampleRow(me, true), ...ais.map((b) => sampleRow(b, false))])
      result = {}
      if (me.finish != null) result.A = me.finish
      for (const b of ais) {
        if (b.finish != null) result[b.seat] = b.finish
      }
      const vals = Object.values(result)
      finishTime = vals.length ? Math.min(limit, ...vals) : limit
    }
  }

  function advance(dt) {
    if (!frame || done) return
    countdown = Math.max(0, countdown - dt)
    if (countdown > 0) return
    if (!started) {
      started = true
      taps.clear()
    }
    pending += dt
    const stepDt = 1 / 120
    while (pending + 1e-10 >= stepDt && !result) {
      stepPhysics(stepDt)
      pending -= stepDt
    }
  }

  function packLive(b, isMe) {
    const braking = isMe && held('brake')
    const boosting = isMe && !braking && held('boost') && b.nitro >= 0.5
    const gas = isMe && !braking && (held('throttle') || boosting)
    const flags = (b.down > 0 ? 16 : 0) | (braking ? 8 : 0) | (b.guardUntil > time ? 4 : 0) | (boosting ? 2 : 0) | (gas ? 1 : 0)
    const kick = b.kickUntil > time ? b.kickSide : 0
    const row = [b.s, b.x, b.v, Math.max(0, Math.round(b.hp)), b.nitro, flags, kick]
    row.vx = b.vx
    row.ax = b.ax
    row.lean = isMe ? b.lean : clamp(b.vx * 0.16, -1, 1)
    row.down = b.down > 0
    row.side = b.side
    row.hit = Math.max(0, 1 - (time - b.hit) * 2.8)
    return row
  }

  function draw() {
    if (!frame || done) return
    const live = [packLive(me, true), ...ais.map((b) => packLive(b, false))]
    const riders = stage.draw(time, 0, 0, -1, null, null, null, live)
    if (path) mapTrace(path, riders, 0, frame.course, time, colors)
    const canKick = !countdown && me.down <= 0 && me.cooldown <= 0
    const rightReady = canKick && ais.some((b) => b.down <= 0 && Math.abs(b.s - me.s) <= 2.9 && b.x > me.x && b.x - me.x <= 2.35)
    const leftReady = canKick && ais.some((b) => b.down <= 0 && Math.abs(b.s - me.s) <= 2.9 && b.x < me.x && me.x - b.x <= 2.35)
    for (const button of buttons) {
      const role = button.dataset.hold
      button.classList.toggle('held', held(role))
      button.classList.toggle('ready', (role === 'kickRight' && rightReady) || (role === 'kickLeft' && leftReady))
    }
    if (countdown > 0) {
      title.textContent = Math.ceil(countdown)
      return
    }
    const ahead = ais.filter((b) => (b.finish != null && (me.finish == null || b.finish < me.finish)) || (me.finish == null && b.s > me.s)).length
    const place = ahead + 1
    const total = 1 + ais.length
    const leaderS = Math.max(...ais.map((b) => b.s))
    const diff = me.s - leaderS
    title.textContent = me.down > 0 ? tr('摔车恢复中', 'Recovering') : Math.round(me.v * 3.6) + ' km/h'
    info.textContent = `${Math.max(0, Math.ceil(frame.course.length - me.s))} m · HP ${Math.max(0, Math.round(me.hp))} · N₂O ${Math.round(me.nitro)}%`
    const distance = ais.length === 1
      ? `${diff >= 0 ? tr('领先', 'Ahead') : tr('落后', 'Behind')} ${Math.abs(diff).toFixed(1)} m`
      : `P${place}/${total} · ${diff >= 0 ? tr('领跑', 'Lead') + ' +' + diff.toFixed(1) + ' m' : tr('距头名', 'Gap') + ' ' + Math.abs(diff).toFixed(1) + ' m'}`
    gap.textContent = `${time.toFixed(1)} s · ${distance}` +
      (me.cooldown > 0.05 ? ` · ${tr('踢击', 'Kick')} ${me.cooldown.toFixed(1)} s` : '')
    const cue = me.down <= 0 && bendCue(frame.course, me.s, me.v, tr)
    bendEl.hidden = !cue
    if (cue) {
      bendEl.textContent = cue.text
      bendEl.classList.toggle('danger', cue.danger)
    }
    if (result) {
      const myTime = result.A
      const bestAi = Math.min(...ais.map((b) => result[b.seat] ?? Infinity))
      const label = myTime == null && !Number.isFinite(bestAi)
        ? tr('全员超时', 'Time limit')
        : place === 1 && myTime != null
          ? tr('你夺冠了！', 'You win!')
          : ais.length === 1
            ? tr('AI 获胜', 'AI wins')
            : tr(`完赛 · 第 ${place} / ${total} 名`, `Finished · P${place} / ${total}`)
      finish(label)
      info.textContent = (myTime ?? finishTime).toFixed(myTime || Number.isFinite(bestAi) ? 4 : 0) + ' s'
      gap.textContent = myTime != null && Number.isFinite(bestAi)
        ? (myTime <= bestAi ? tr('领先次席 ', 'Ahead by ') : tr('落后冠军 ', 'Behind by ')) + Math.abs(myTime - bestAi).toFixed(4) + ' s'
        : distance
      saveReplay()
      return
    }
    sound.play({ t: time, rider: riders[0], riders, seat: 0 })
  }

  retry.onclick = reset
  window.addEventListener('pagehide', leave, { once: true, signal: controller.signal })
  reset()
  return {
    live: true, draw, advance,
    get done() { return done },
    dispose() {
      controller.abort()
      panel.remove()
      shell.classList.remove('driving')
      sound.pause()
    },
  }
}
