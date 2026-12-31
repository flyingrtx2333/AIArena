import * as T from '../../three.module.min.js'
import { clamp } from './cosmos.js'
import { form, interpolate } from './formation.js'
import {
  sites,
  names,
  colors,
  day,
  clock,
  terrain,
  stepCamp,
  populate,
  restoreCamp,
  collect,
  beginTurn,
} from './inhabitants.js'
import { disposeScene, spiral, solar, globe } from './orbits.js'
import { feelings } from './senses.js'
import { sides } from './hands.js'
import { weather, skyText } from './climate.js'
import { ground } from './ground.js'
import { drawJournal } from './journal.js'

const $ = (id) => document.getElementById(id)
const waiting = new WeakSet()
const modelLabels = ['Kimi K3.2 Flash', 'DeepSeek V4.1 Flash']
async function decide(view) {
  const response = await fetch('/api/games/newworld/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(view),
  })
  const result = await response.json()
  if (!response.ok || result.error) throw Error(result.error || '请求失败')
  return result
}
const levels = ['universe', 'galaxy', 'solar', 'earth', 'land']
const buttons = [...document.querySelectorAll('[data-level]')]
const select = (name) => document.querySelector('#travel .' + name)
const pause = 'M7 5h3v14H7zM14 5h3v14h-3z',
  start = 'M7 4l13 8-13 8z'
const num = (n) => String(n + 1).padStart(2, '0')
const age = (t) => (t * 10).toFixed(1) + ' 亿年'
const frame = () => new Promise((done) => requestAnimationFrame(done))
function button(label, act) {
  const el = document.createElement('button')
  el.textContent = label
  el.onclick = act
  return el
}

export async function travel(world, save, leave) {
  const root = $('travel'),
    canvas = $('space')
  document.querySelector('main').hidden = true
  root.hidden = false
  root.dataset.level = 'loading'
  $('travelStatus').textContent = '追踪密度峰值…'
  const work = form(world.settings, world.events)
  let result
  do {
    const deadline = performance.now() + 22
    do {
      result = work.next()
    } while (!result.done && performance.now() < deadline)
    if (!result.done) {
      $('travelStatus').textContent = '追踪密度峰值　' + Math.floor(result.value * 100) + '%'
      await frame()
    }
  } while (!result.done)
  const hosts = result.value
  if (!hosts.length) return leave('演化到今日仍未形成稳定星系，可调整起伏或引力再试')
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const camera = new T.PerspectiveCamera(43, 1, 0.08, 170)
  const controller = new AbortController()
  const listen = (el, type, handler) => el.addEventListener(type, handler, { signal: controller.signal })
  const key = JSON.stringify(world.events)
  const paths = Array.isArray(world.paths) ? world.paths : []
  // Rewinding and editing the parent universe must not overwrite another history's inhabitants.
  let path = paths.find((x) => x?.key === key)
  if (!path) {
    path = { key, host: 0, camps: {} }
    world.paths = [path, ...paths.filter((x) => x?.camps && Object.keys(x.camps).length)]
  }
  if (!path.camps || typeof path.camps !== 'object') path.camps = {}
  const resume = world.destination ? { ...path.view } : null
  path.view = {}
  let host,
    position,
    stage,
    view,
    camp,
    land,
    zone,
    selected = -1,
    paused = false,
    speed = 1,
    queued = 0,
    problem = ''
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    time = 0,
    fraction = 0,
    closed = false,
    last = performance.now(),
    lastSave = last
  let width = 0,
    height = 0,
    focus,
    markers = [],
    roster = [],
    lastTick = -1
  const target = new T.Vector3(),
    aim = new T.Vector3(),
    point = new T.Vector3()
  const previous = () => go(levels[levels.indexOf(stage) - 1])
  function reset() {
    yaw = 0
    pitch = view.angle
    zoom = stage === 'land' ? 2.25 : 1
  }
  function toggle(on) {
    path.view.paused = paused = on
    $('run').setAttribute('aria-label', paused ? '播放' : '暂停')
    $('run').innerHTML = '<svg viewBox="0 0 24 24"><path d="' + (paused ? start : pause) + '"/></svg>'
  }
  function rate(value) {
    path.view.speed = speed = value
    $('rate').textContent = speed + '×'
  }
  function setHost(i) {
    path.host = i
    host = hosts[i]
    const stored = path.camps[host.seed]
    camp = restoreCamp(stored, host.seed)
    if (camp && camp !== stored) path.camps[host.seed] = camp
    zone = camp?.zone ?? 0
    const pos = host.frames.findIndex((f) => f.p >= world.p)
    position = pos < 0 ? host.frames.length - 1 : pos
    if (world.destination && Number.isFinite(path.position))
      position = clamp(path.position, 0, host.frames.length - 1)
    $('galaxies').value = i
    $('galaxies').hidden = hosts.length < 2
  }
  function chooseZone(n) {
    path.view.zone = zone = n
    reset()
    view.select(n)
    drawSites()
  }
  function drawSites() {
    $('sites').replaceChildren(
      ...sites.map(({ name }, i) => {
        const el = button(name, () => chooseZone(i))
        el.setAttribute('aria-pressed', zone === i)
        el.hidden = !!camp && i !== zone
        el.disabled = !!camp
        return el
      }),
    )
  }
  function pov(enabled) {
    root.dataset.eyes = enabled ? 'on' : 'off'
    $('eyeView').setAttribute('aria-pressed', enabled)
    $('eyeView').querySelector('span').textContent = enabled ? '返回跟随 ↙' : '第一视角 ↗'
  }
  $('eyeView').onclick = () => pov(root.dataset.eyes !== 'on')
  function pick(i) {
    if (i < 0) pov(false)
    $('retina').removeAttribute('src')
    path.view.selected = selected = i
    zoom = i >= 0 ? (innerWidth < 680 ? 4.1 : 3.5) : 2.25
    lastTick = -1
    $('person').hidden = i < 0
    $('person').scrollTop = 0
    $('memories').scrollTop = 0
    for (const [j, b] of roster.entries()) b.setAttribute('aria-pressed', i === j)
    for (const [j, b] of markers.entries()) b.setAttribute('aria-pressed', i === j)
    if (i >= 0) {
      $('who').textContent = names[i]
      $('modelName').textContent = 'WorkBuddy · ' + modelLabels[i]
      $('person').style.setProperty('--person', colors[i])
    }
  }
  function labels() {
    roster = names.map((name, i) => {
      const b = button(name, () => pick(i === selected ? -1 : i))
      b.title = 'WorkBuddy · ' + modelLabels[i]
      b.style.setProperty('--person', colors[i])
      return b
    })
    markers = names.map((name, i) => {
      const b = button(name, () => pick(i))
      b.style.setProperty('--person', colors[i])
      return b
    })
    $('roster').replaceChildren(...roster)
    $('placeNames').replaceChildren(...markers)
    pick(-1)
  }
  function close(message) {
    if (closed) return
    closed = true
    controller.abort()
    view?.dispose?.()
    if (view) disposeScene(view.scene)
    renderer.dispose()
    for (const b of buttons) b.onclick = null
    for (const el of [
      'up',
      'run',
      'think',
      'eyeView',
      'rounds',
      'rate',
      'collapse',
      'nextStage',
      'overview',
      'closer',
      'farther',
      'resetView',
      'galaxies',
    ]) {
      $(el).onclick = $(el).onchange = $(el).oninput = null
    }
    for (const el of ['roster', 'sites', 'placeNames']) $(el).replaceChildren()
    leave(message, host ? interpolate(host, position).p : undefined)
  }
  function go(level) {
    if (closed) return
    queued = 0
    problem = ''
    if (level === 'land' && !camp && host.earth) level = 'earth'
    if (!levels.includes(level) || level === 'universe') return close()
    if (
      (level === 'land' && !camp) ||
      (level === 'earth' && !host.earth) ||
      (level === 'solar' && host.solar < 0)
    )
      level = 'galaxy'
    view?.dispose?.()
    if (view) disposeScene(view.scene)
    pov(false)
    stage = level
    root.dataset.level = stage
    world.destination = stage
    $('travelStatus').textContent = ''
    $('person').hidden = true
    $('placeNames').replaceChildren()
    if (level !== 'galaxy') {
      position = host.frames.length - 1
      world.p = 1
    }
    path.position = position
    const end = levels.indexOf(stage)
    for (const [i, b] of buttons.entries()) {
      b.hidden = i > end
      b.setAttribute('aria-current', i === end ? 'page' : 'false')
      b.onclick = () => {
        if (i < end) go(levels[i])
      }
    }
    renderer.shadowMap.enabled = stage === 'land'
    if (stage === 'galaxy') {
      view = spiral(host)
      $('nextStage').textContent = host.solar < 0 ? '未形成恒星系' : '前往太阳系'
      $('nextStage').disabled = host.solar < 0
    } else if (stage === 'solar') {
      view = solar(host.seed)
      $('nextStage').textContent = host.earth ? '近看地球' : '行星尚未形成'
      $('nextStage').disabled = !host.earth
    } else if (stage === 'earth') {
      view = globe(host.seed)
      view.select(zone, true)
      drawSites()
      $('nextStage').disabled = false
      $('nextStage').textContent = camp ? '继续观测' : '让两人登陆'
    } else {
      land = terrain(camp.seed, camp.zone)
      view = ground(camp, land)
      $('rounds').value = '1'
      $('physiology').open = false
      $('notebook').open = false
      $('senses').open = false
      labels()
    }
    if (stage !== 'land') {
      focus = button({ galaxy: '太阳系', solar: '地球', earth: sites[zone].name }[stage], next)
      $('placeNames').append(focus)
    }
    target.set(0, 0, 0)
    if (stage === 'land')
      target.set((camp.people[0].x + camp.people[1].x) / 2, 1, (camp.people[0].z + camp.people[1].z) / 2)
    reset()
    lastTick = -1
    path.view.zone = zone
    time = 0
    fraction = 0
    rate(1)
    $('facts').classList.remove('error')
    $('run').disabled = false
    toggle(stage === 'land' || (stage === 'galaxy' && position >= host.frames.length - 1))
    save()
  }
  function next() {
    if ($('nextStage').disabled) return
    if (stage === 'earth' && !camp) {
      if (path.camps[host.seed]?.people?.length === 6) {
        path.legacyCamps ??= {}
        path.legacyCamps[host.seed] = path.camps[host.seed]
      }
      camp = populate(host.seed, zone)
      path.camps[host.seed] = camp
    }
    go(levels[levels.indexOf(stage) + 1])
  }
  $('galaxies').replaceChildren(...hosts.map((h, i) => new Option('星系 ' + num(i), i)))
  $('galaxies').onchange = () => {
    path.position = 0
    setHost(Number($('galaxies').value))
    go('galaxy')
  }
  $('nextStage').onclick = next
  $('up').onclick = previous
  $('run').onclick = () => {
    if (stage === 'galaxy' && paused && position >= host.frames.length - 1) position = 0
    toggle(!paused)
    if (stage === 'land') {
      if (paused) queued = 0
      save()
    }
  }
  $('rate').onclick = () => rate({ 1: 2, 2: 5, 5: 10, 10: 1 }[speed])
  $('collapse').oninput = () => {
    toggle(true)
    path.position = position = (Number($('collapse').value) * (host.frames.length - 1)) / 1000
  }
  $('overview').onclick = () => pick(-1)
  $('resetView').onclick = () => {
    reset()
    if (stage === 'land') pick(-1)
  }
  const scale = (f) => (zoom = clamp(zoom * f, 0.77, stage === 'land' ? 4.2 : 2.3))
  $('closer').onclick = () => scale(1.25)
  $('farther').onclick = () => scale(0.8)
  listen(window, 'keydown', (e) => {
    if (e.key === 'Escape') root.dataset.eyes === 'on' ? pov(false) : previous()
    if (e.code === 'Space' && !e.target.matches('input,button,select')) {
      e.preventDefault()
      $('run').click()
    }
  })
  listen(canvas, 'wheel', (e) => {
    e.preventDefault()
    scale(Math.exp(-e.deltaY * 0.001))
  })
  const touches = new Map()
  let pinch = 0
  listen(canvas, 'pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    touches.set(e.pointerId, [e.clientX, e.clientY])
    pinch = 0
  })
  listen(canvas, 'pointermove', (e) => {
    const old = touches.get(e.pointerId)
    if (!old) return
    touches.set(e.pointerId, [e.clientX, e.clientY])
    if (touches.size > 1) {
      const [a, b] = touches.values(),
        d = Math.hypot(a[0] - b[0], a[1] - b[1])
      if (pinch) scale(d / pinch)
      pinch = d
    } else {
      yaw -= (e.clientX - old[0]) * 0.008
      pitch = clamp(pitch + (e.clientY - old[1]) * 0.006, stage === 'land' ? 0.17 : -1.38, 1.5)
    }
  })
  for (const event of ['pointerup', 'pointercancel'])
    listen(canvas, event, (e) => touches.delete(e.pointerId))

  function details(title, caption, facts) {
    for (const [el, text] of [
      [$('where'), title],
      [select('stageCaption'), caption],
      [$('facts'), facts],
    ]) {
      updateLabel(el, text)
    }
  }
  async function advance() {
    if (!queued || closed || stage !== 'land' || camp.remaining || waiting.has(camp) || document.hidden)
      return
    const pair = camp,
      scene = view
    queued--
    problem = ''
    waiting.add(pair)
    try {
      await collect(pair, land, decide, save, (i) => {
        const eye = scene.capture(renderer, i)
        if (i === selected) $('retina').src = eye.frame
        return eye
      })
      if (!closed && scene === view && beginTurn(pair, land)) {
        lastTick = -1
        fraction = 0
        toggle(false)
        save()
      }
    } catch (error) {
      if (!closed && scene === view) {
        queued = 0
        problem = error.message
      }
    } finally {
      waiting.delete(pair)
    }
  }
  $('think').onclick = () => {
    if (queued) {
      queued = 0
      return
    }
    if (stage !== 'land' || waiting.has(camp) || camp.remaining || document.hidden) return
    queued = camp.pending.some(Boolean) || problem ? 1 : Number($('rounds').value)
    advance()
  }
  listen(document, 'visibilitychange', () => {
    if (document.hidden) queued = 0
  })
  function controls() {
    const busy = waiting.has(camp),
      moving = !!camp.remaining
    const missing = names.filter((_, i) => !camp.pending[i])
    const retry = !!problem || missing.length === 1
    const pending = missing.length === 0
    const count = retry || pending ? missing.length : 2 * Number($('rounds').value)
    const facts =
      problem ||
      (busy
        ? '等待 ' + missing.join(' 和 ')
        : moving
          ? '第 ' + camp.turn + ' 轮　·　' + (paused ? '已暂停' : '行动中')
          : 'WorkBuddy　·　' +
            (camp.turn ? '已行动 ' + camp.turn + ' 轮' : '初次醒来') +
            '　·　' +
            (count ? '预计 ' + count + ' 次请求' : '已决定'))
    updateLabel($('facts'), facts)
    $('facts').classList.toggle('error', !!problem)
    $('run').disabled = !moving
    $('think').disabled = !queued && (busy || moving)
    $('rounds').disabled = busy || moving || retry || pending
    updateLabel(
      $('think'),
      queued
        ? '停止 · 余 ' + queued + ' 轮'
        : busy
          ? '思考中'
          : moving
            ? '本轮行动中'
            : pending
              ? '执行本轮'
              : retry
                ? '重试' + (missing.length === 1 ? ' ' + missing[0] : '')
                : camp.turn
                  ? '继续行动'
                  : '开始行动',
    )
  }
  function updatePeople() {
    controls()
    if (camp.tick === lastTick) return
    lastTick = camp.tick
    updateLabel($('where'), '第 ' + day(camp.tick) + ' 天　' + clock(camp.tick))
    updateLabel(select('stageCaption'), sites[zone].name)
    const w = weather(land, camp.tick)
    updateLabel($('weather'), skyText(w) + '　' + w.temp.toFixed(1) + ' °C　' + w.wind.toFixed(1) + ' m/s')
    const lines = camp.people.map((a, i) => {
      const line = document.createElement('div')
      const b = document.createElement('b')
      b.textContent = names[i]
      b.style.color = colors[i]
      const act = document.createElement('span')
      act.textContent = a.plan ? a.action : a.notes[0]?.text || a.action
      line.append(b, act)
      if (a.say) {
        const words = document.createElement('p')
        words.textContent = a.say
        line.append(words)
      }
      return line
    })
    $('voices').replaceChildren(...lines)
    if (selected < 0) return
    const a = camp.people[selected]
    $('doing').textContent = a.action
    drawJournal($('sketch'), $('walked'), camp, land, selected)
    const senses = feelings(camp, land, selected)
    if (!camp.remaining || !$('retina').src) $('retina').src = view.capture(renderer, selected).frame
    $('vitals').textContent = senses.body.join(' · ')
    const row = (label, text) => {
      const div = document.createElement('div'),
        tag = document.createElement('span')
      tag.textContent = label
      div.append(tag, document.createTextNode(text))
      return div
    }
    $('sensationList').replaceChildren(
      ...senses.surroundings.map((text, j) => row(['风向', '脚下', '听见'][j], text)),
    )
    // Observer-only quantities. These never enter either model request.
    $('duration').textContent = a.before
      ? '本轮 ' + Math.round(camp.tick - a.before.tick) + ' 秒'
      : '当前估算'
    $('budget').replaceChildren(
      ...[
        ['水分缺口', 'thirst', 'ml'],
        ['胃中饮水', 'water', 'ml'],
        ['胃中食物', 'food', 'g'],
        ['储备能量', 'energy', 'kcal'],
      ].map(([label, key, unit]) => {
        const previous = a.before ? a.before[key].toFixed(1) + ' → ' : ''
        return row(label, previous + a.body[key].toFixed(1) + ' ' + unit)
      }),
    )
    $('seenCount').textContent =
      '视线 ' + (a.pitch < 0 ? '上仰' : '下倾') + Math.round(Math.abs(a.pitch)) + '°'
    $('handState').replaceChildren(
      ...sides.map((k, j) => {
        const h = a[k]
        const state =
          h.hold !== null
            ? '握持'
            : h.water >= 10
              ? '捧水'
              : h.pose[3] > 0.65
                ? '握紧'
                : h.pose[3] > 0.2
                  ? '半握'
                  : '张开'
        return row((j ? '右手' : '左手') + ' · ' + state, h.sense || '未接触')
      }),
    )
    $('memories').replaceChildren(
      ...a.notes.map((n) => {
        const p = document.createElement('div')
        p.textContent =
          (day(n.tick) === day(camp.tick) ? '' : '第' + day(n.tick) + '天 ') + clock(n.tick) + '　' + n.text
        return p
      }),
    )
  }
  function mark(el, obj, offset = 0) {
    obj.getWorldPosition(point)
    point.y += offset
    point.project(camera)
    const x = (point.x + 1) * width * 0.5,
      y = (1 - point.y) * height * 0.5
    el.hidden = point.z > 1 || point.z < -1 || x < 32 || x > width - 32 || y < 80 || y > height - 82
    el.style.left = x + 'px'
    el.style.top = y + 'px'
  }
  const updateLabel = (el, text) => {
    if (el.textContent !== text) el.textContent = text
  }
  function draw(now) {
    if (closed) return
    const dt = clamp((now - last) / 1000, 0, 0.16)
    last = now
    if (width !== innerWidth || height !== innerHeight) {
      width = innerWidth
      height = innerHeight
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6, Math.sqrt(1900000 / (width * height))))
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    const change = paused || document.hidden ? 0 : dt * speed
    time += change
    if (stage === 'galaxy') {
      const end = host.frames.length - 1
      position = Math.min(end, position + (change * end) / 18)
      path.position = position
      if (host.solar >= 0) updateLabel($('nextStage'), position < host.solar ? '推演至太阳系' : '前往太阳系')
      if (position >= end && !paused) toggle(true)
      const f = interpolate(host, position)
      world.p = f.p
      $('collapse').value = (position * 1000) / end
      details(
        age(f.age),
        f.settled < 0.52 ? '气体汇聚' : f.settled < 0.96 ? '星盘形成' : '旋涡星系',
        '恒星质量占比 ' +
          ((100 * f.stars) / (f.stars + f.gas)).toFixed(1) +
          '%　·　密度峰值 ' +
          f.density.toFixed(1) +
          '×',
      )
      view.draw((18 * position) / end, f, renderer.getPixelRatio())
    } else if (stage === 'solar') {
      details('太阳系', '星系 ' + num(path.host) + '　/　恒星系', '8 颗行星　·　轨道示意')
      view.draw(time)
    } else if (stage === 'earth') {
      details(
        '地球',
        '太阳系　/　第三颗行星',
        camp ? '已登陆　·　第 ' + day(camp.tick) + ' 天' : '选择登陆点',
      )
      updateLabel(focus, sites[zone].name)
      view.draw(time, null, null, dt)
    } else {
      if (camp.remaining) fraction += change * 6
      while (camp.remaining && fraction >= 1) {
        view.snapshot()
        stepCamp(camp, land)
        fraction--
        if (!camp.remaining) {
          toggle(true)
          save()
          if (queued) advance()
        }
      }
      view.draw(camp.remaining ? fraction : 1)
      updatePeople()
    }
    let distance = (view.distance * Math.max(1, view.fit / camera.aspect)) / zoom
    aim.set(0, 0, 0)
    if (stage === 'land') {
      const [a, b] = view.people.map((p) => p.rig.position)
      if (selected >= 0) aim.copy(view.people[selected].rig.position)
      else {
        aim.lerpVectors(a, b, 0.5)
        distance = Math.max(distance, ((a.distanceTo(b) + 3) * 1.5) / Math.min(camera.aspect, 1))
      }
      aim.y += 0.85
    }
    target.lerp(aim, 1 - Math.exp(-dt * 5))
    camera.position
      .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
      .multiplyScalar(distance)
      .add(target)
    camera.lookAt(target)
    if (stage === 'land' && selected >= 0 && root.dataset.eyes === 'on')
      view.firstPerson(renderer, selected, camera.aspect)
    else {
      if (stage === 'land') view.clearSight(camera, selected)
      renderer.render(view.scene, camera)
    }
    if (stage === 'land') {
      markers.forEach((el, i) => {
        mark(el, view.people[i].rig, 2.08)
        if (selected >= 0 && selected !== i && width < 700) el.hidden = true
      })
    } else {
      mark(focus, view.focus)
      if (!view.focus.visible || $('nextStage').disabled) focus.hidden = true
      if (stage === 'earth') {
        view.focus.getWorldPosition(point)
        if (point.dot(camera.position) < 4.3) focus.hidden = true
      }
    }
    if (now - lastSave > 2400) {
      save()
      lastSave = now
    }
    requestAnimationFrame(animate)
  }
  function animate(now) {
    try {
      draw(now)
    } catch (error) {
      console.error(error)
      close('画面中断，请重试')
    }
  }
  setHost(Number.isInteger(path.host) && hosts[path.host] ? path.host : 0)
  if (!camp && Number.isInteger(resume?.zone) && sites[resume.zone]) zone = resume.zone
  go(world.destination || 'galaxy')
  if (resume) {
    if (stage === 'land' && Number.isInteger(resume.selected) && names[resume.selected]) pick(resume.selected)
    if ([1, 2, 5, 10].includes(resume.speed)) rate(resume.speed)
    if (typeof resume.paused === 'boolean') toggle(resume.paused)
    save()
  }
  last = performance.now()
  requestAnimationFrame(animate)
}
