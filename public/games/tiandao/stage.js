import * as T from '/three.module.min.js'
import { valley, islands } from './valley.js'
import { immortal } from './immortal.js'
import { vec, clearMeshes } from './sculpt.js'
import { sigil, magic, smooth, clamp } from './spells.js'
import { colors } from './cast.js'
import { summit } from './summit.js'

const seats = [...'ABCD']
const $ = (id) => document.getElementById(id)
const { sin, cos, PI } = Math
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function controls(canvas, view, redraw, getOrbit) {
  const fingers = new Map()
  function manual() {
    if (!getOrbit()) view.auto = false
    redraw()
  }
  function zoom(factor) {
    const orbit = getOrbit()
    if (orbit) orbit.zoom = clamp(orbit.zoom * factor, 0.76, 1.8)
    else view.zoom = clamp(view.zoom * factor, 0.75, view.lock ? 1.4 : 3.1)
    manual()
  }
  function rotate(x, y) {
    const orbit = getOrbit()
    if (orbit) {
      orbit.yaw -= x * 0.006
      orbit.pitch = clamp(orbit.pitch + y * 0.005, -0.09, 0.75)
    } else {
      view.yaw -= x * 0.009
      view.pitch = clamp(view.pitch + y * 0.006, 0.028, 1.27)
    }
    manual()
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId, e)
  }
  canvas.onlostpointercapture = (e) => fingers.delete(e.pointerId)
  canvas.onpointermove = (e) => {
    const old = fingers.get(e.pointerId)
    if (!old) return
    fingers.set(e.pointerId, e)
    if (fingers.size === 2) {
      const other = [...fingers.values()].find((p) => p !== e)
      zoom(distance(e, other) / Math.max(1, distance(old, other)))
    } else rotate(e.x - old.x, e.y - old.y)
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY, -100, 100) * 0.002))
  }
  $('near').onclick = () => zoom(1.22)
  $('far').onclick = () => zoom(1 / 1.22)
  $('wide').onclick = () => {
    const wide = $('scroll').classList.toggle('immersive')
    $('wide').setAttribute('aria-pressed', String(wide))
    redraw()
  }
  $('overhead').onclick = () => {
    Object.assign(view, { lock: '', yaw: 0, pitch: 0.88, zoom: 0.715, auto: false })
    redraw()
  }
  $('home').onclick = () => {
    Object.assign(view, { lock: '', yaw: 0, pitch: 0.129, zoom: 1, auto: true })
    redraw()
  }
  $('reverse').onclick = () => {
    view.back = !view.back
    view.yaw = 0
    redraw()
  }
  canvas.onkeydown = (e) => {
    const key = {
      a: () => rotate(32, 0),
      d: () => rotate(-32, 0),
      w: () => rotate(0, 18),
      s: () => rotate(0, -18),
      '+': $('near').onclick,
      '-': $('far').onclick,
      0: $('home').onclick,
    }[e.key.toLowerCase()]
    if (key) {
      e.preventDefault()
      key()
    }
  }
}

function placement(state, events, s) {
  const location = state.players[s].location
  const [x, y, z] = islands[location]
  const here = seats.filter((k) => state.players[k].location === location)
  const clash = events.find((e) => e.type === 'fight' && here.includes(e.target))
  if (clash) {
    const others = here.filter((k) => k !== clash.target)
    if (clash.target === s) return vec(x, y + 0.072, z - 0.38)
    const a = others.length === 1 ? 1.39 : (others.indexOf(s) / (others.length - 1) - 0.5) * 2.79
    return vec(x + 2.49 * sin(a), y + 0.072, z + 0.42 + 2.1 * cos(a))
  }
  const i = here.indexOf(s),
    n = here.length
  const gap = n === 4 ? 1.46 : 1.86
  return vec(x + (i - (n - 1) / 2) * gap, y + 0.072, z + (n === 4 && i % 2 === 0 ? -0.86 : 0.86))
}

function labels(heroes, sites, camera, w, h, focus) {
  const occupied = []
  for (const id of ['camera', 'omen', 'ending', 'cinema']) {
    const el = $(id)
    if (el.hidden || getComputedStyle(el).visibility === 'hidden' || !el.offsetWidth) continue
    const r = el.getBoundingClientRect()
    occupied.push({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height })
  }
  const placements = []
  const project = (el, p, dy, site) => {
    const x = ((1 + p.x) * w) / 2,
      y = ((1 - p.y) * h) / 2 + dy
    const width = el.offsetWidth,
      height = el.offsetHeight
    let visible = p.z < 1 && p.z > -1 && x >= 0 && x <= w && y > 48 && y < h - 8
    let top = Number.isFinite(y) ? y : 0
    const left = clamp(Number.isFinite(x) ? x : 0, width / 2 + 5, w - width / 2 - 5)
    // Prefer characters to terrain labels. Move crowded nameplates into lanes.
    if (visible) {
      const choices = site ? [0, 21, -21, -39] : [0, -height - 4, -2 * (height + 4), height + 4, -3 * (height + 4)]
      const shift = choices.find(
        (delta) =>
          y + delta > 48 &&
          y + delta < h - 9 &&
          occupied.every(
            (b) =>
              Math.abs(b.x - left) > (b.w + width) / 2 + 3 || Math.abs(b.y - y - delta) > (b.h + height) / 2 + 2,
          ),
      )
      if (shift === undefined) visible = false
      else {
        top += shift
        occupied.push({ x: left, y: top, w: width, h: height })
      }
    }
    placements.push([el, visible, Math.round(left - width / 2), Math.round(top - height / 2)])
  }
  for (const s of seats) {
    const hero = heroes[s]
    const p = hero.root.position.clone()
    p.y += 2.83
    project(hero.label, p.project(camera), -11, false)
  }
  for (const el of sites) {
    const [x, y, z, r] = islands[el.dataset.site]
    const p = vec(x, y - 0.22, z)
    p.addScaledVector(vec(camera.position.x - x, 0, camera.position.z - z).normalize(), r * 0.91)
    if (focus) placements.push([el, false, 0, 0])
    else project(el, p.project(camera), 0, true)
  }
  for (const [el, shown, x, y] of placements) {
    el.style.visibility = shown ? 'visible' : 'hidden'
    el.style.transform = `translate3d(${x}px,${y}px,0)`
  }
}

export function stage(canvas) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
  if (!context) return null
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(46, 1, 0.13, 165)
  const landscape = valley(scene)
  const point = new T.PointLight(0xffcb79, 0, 9)
  scene.add(point)
  const heroes = {},
    sites = [...$('sites').children]
  for (const s of seats) {
    heroes[s] = {
      ...sigil(scene, colors[s]),
      fx: magic(scene, colors[s]),
      label: $('tokens').querySelector(`[data-seat=${s}]`),
    }
  }
  let frame,
    cut,
    hold,
    then = 0,
    begin = 0,
    duration = 0,
    dirty = true,
    w = 0,
    h = 0
  const view = { yaw: 0, pitch: 0.129, zoom: 1, auto: true, lock: '' }
  const aim = vec(0, 3.94, 0),
    goal = vec()
  function invalidate() {
    dirty = true
    canvas.dataset.view = view.lock || (view.auto ? 'wide' : 'manual')
    $('home').textContent = view.lock ? '退出跟拍' : '全景'
    $('reverse').hidden = !view.lock
    $('reverse').textContent = view.back ? '正面' : '背面'
  }
  let duel,
    sequence,
    frozenAt = 0
  const orbit = { yaw: 0, pitch: 0, zoom: 1 }
  controls(
    canvas,
    view,
    () => {
      hold = false
      invalidate()
    },
    () => (sequence ? orbit : null),
  )
  function focus(s) {
    Object.assign(view, { lock: s, back: true, yaw: 0, pitch: 0.073, zoom: 1, auto: false })
    invalidate()
  }
  function update(data, team, ms, director, freeze, encounter) {
    sequence = encounter
    frame = data
    const { events, state } = data
    const combat = events.find((e) => e.type === 'fight')
    const trial = events.find((e) => e.type === 'ascend' || e.type === 'thunder' || e.type === 'interrupt')
    cut = director && (trial?.seat || combat?.target)
    hold =
      freeze &&
      cut &&
      (state.winner || seats.every((s) => state.players[s].location === state.players[cut].location))
    duration = ms
    for (const s of seats) {
      const h = heroes[s],
        p = state.players[s],
        id = team[s].id
      if (h.id !== id) {
        if (h.root) clearMeshes(h.root)
        Object.assign(h, immortal(scene, id), { id })
      }
      h.start = h.root.position.clone()
      h.end = placement(state, events, s)
      if (!duration) h.start.copy(h.end)
      h.travel = h.start.distanceTo(h.end)
      h.strike = events.find((e) => e.type === 'fight' && e.group.includes(s))
      h.exchange = events.find((e) => e.type === 'trade' && e.seat === s)
      h.target = h.strike?.target || h.exchange?.target
      h.defend = events.find((e) => e.type === 'fight' && e.target === s)
      h.gain = events.some((e) => e.seat === s && ['loot', 'brew', 'gather', 'trade'].includes(e.type))
      h.train = p.move === '闭关'
      h.ritual = p.move === '渡劫'
      h.suffer =
        h.defend?.success || events.some((e) => e.seat === s && ['trap', 'thunder', 'fall'].includes(e.type))
      h.ally = events.find((e) => e.type === 'ally' && e.seat === s)?.target
    }
    begin = performance.now()
    invalidate()
    render(begin)
  }

  function render(now) {
    if (!frame || document.hidden || !canvas.clientWidth) return
    if (sequence && $('map').dataset.shot !== 'summit') return
    if (w !== canvas.clientWidth || h !== canvas.clientHeight) {
      w = canvas.clientWidth
      h = canvas.clientHeight
      renderer.setPixelRatio(Math.min(1.75, devicePixelRatio, Math.sqrt(1900000 / (w * h))))
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      dirty = true
    }
    if (!dirty && (frozenAt || (reduced.matches && !sequence) || now - then < 30)) return
    const first = !then,
      dt = clamp((now - then) * 0.001, 0, 0.1)
    then = now
    dirty = false
    const t = reduced.matches ? 0.87 : now * 0.001
    const elapsed = Math.max(0, (frozenAt || now) - begin)
    const u = duration ? clamp(elapsed / duration) : 1
    const { state } = frame
    if (sequence && duration) {
      duel ??= summit()
      duel(renderer, heroes, sequence, camera.aspect, u, elapsed * 0.001, orbit)
      return
    }
    const travel = smooth(u, 0, 0.369)
    const pulse = sin(PI * travel)
    const impact = smooth(u, 0.54, 0.619) * (1 - smooth(u, 0.64, 0.84))
    const ease = first || reduced.matches || !duration ? 1 : 1 - Math.exp(-dt * (view.lock ? 22 : 9))
    const locked = view.lock
    const track = locked || (view.auto && cut)
    const zoom = locked ? 1 : track ? smooth(u, 0.05, 0.37) * (1 - (hold ? 0.13 : 1) * smooth(u, 0.78, 1)) : 0
    const homeDistance = Math.max(26.1, 35.2 / camera.aspect)
    point.intensity = 0
    for (const [i, s] of seats.entries()) {
      const a = heroes[s]
      const flying = a.travel > 3 ? pulse : 0
      const rise = state.winner === s ? smooth(u, 0.56, 0.92) : 0
      const hit = a.suffer ? impact : 0
      const cast = a.target ? smooth(u, 0.25, 0.43) * (1 - smooth(u, 0.58, 0.79)) : 0
      const p = a.root.position
      p.lerpVectors(a.start, a.end, travel)
      p.y += flying * (3.1 + i * 0.28) + rise * 2.05 + hit * 0.36 + (0.5 + 0.5 * sin(t * 2.4 + i)) * 0.087
      const delta =
        flying > 0.08 ? a.end.clone().sub(a.start) : a.target ? heroes[a.target].end.clone().sub(a.end) : null
      const heading = delta ? Math.atan2(delta.x, delta.z) : -p.x * 0.039
      const turn = flying > 0.08 ? 1 : cast
      const behind = locked === s && view.back
      const idle = behind ? Math.PI + Math.atan2(p.x, Math.max(4, p.z + 18)) : a.defend ? 0 : -p.x * 0.039
      a.root.rotation.y = idle * (1 - turn) + turn * heading
      if (a.strike && cast) {
        const lunge = 0.53 * cast * smooth(u, 0.35, 0.52) * (1 - smooth(u, 0.54, 0.67))
        p.x += lunge * sin(heading)
        p.z += lunge * cos(heading)
      }
      a.root.rotation.z = hit * 0.39 * sin(u * 66)
      a.pose(t + i * 1.52, Math.max(flying, rise), Math.max(cast, a.train ? 0.38 : 0, rise), hit)
      a.ring.position.copy(p)
      a.ring.rotation.y = t * 1.37
      a.ring.scale.setScalar(1 + rise * 0.64 + cast * 0.37)
      a.shadow.position.copy(a.end)
      a.shadow.position.y -= 0.042
      a.shadow.scale.setScalar(1 - flying * 0.84)
      if (hit || a.ritual) {
        point.position.copy(p)
        point.position.y += 1.86
        point.intensity = hit * 32 + (a.ritual ? 16 : 0)
      }
    }
    for (const s of seats) {
      const a = heroes[s]
      a.fx(
        t,
        u,
        a,
        heroes,
        a.travel > 3 ? pulse : 0,
        a.suffer ? impact : 0,
        state.winner === s ? smooth(u, 0.56, 0.92) : 0,
      )
    }
    goal.set(0, view.pitch > 0.6 ? 1.8 : 3.94, 0)
    if (track) {
      const center = heroes[track].root.position.clone()
      center.y += locked && view.back ? 1.74 : 1.39
      if (locked && view.back) center.x += center.x < 0 ? 1 : -1
      if (!locked) center.z += 0.79
      goal.lerp(center, zoom)
    }
    aim.lerp(goal, ease)
    const shift = locked && view.back ? Math.atan2(goal.x, Math.max(4, goal.z + 18)) : 0
    const yaw = view.yaw + (locked ? shift : zoom * (0.46 + (u - 0.6) * 0.55))
    const pitch = view.pitch + (!locked ? zoom * 0.269 : 0)
    const dist =
      (homeDistance * (1 - zoom) + zoom * (locked ? 5.68 : Math.max(11.5, 12 / camera.aspect))) / view.zoom
    camera.position
      .set(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))
      .multiplyScalar(dist)
      .add(aim)
    camera.lookAt(aim)
    camera.updateMatrixWorld()
    landscape(t, state.weather, dist)
    labels(heroes, sites, camera, w, h, zoom > 0.42)
    renderer.render(scene, camera)
  }
  canvas.dataset.renderer = '3d'
  invalidate()
  new ResizeObserver(() => {
    dirty = true
  }).observe(canvas)
  window.addEventListener('valley-loaded', () => {
    dirty = true
    scene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow) o.shadow.needsUpdate = true
    })
  })
  reduced.addEventListener('change', () => {
    duration = 0
    dirty = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    dirty = true
    scene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow) o.shadow.needsUpdate = true
    })
  })
  renderer.setAnimationLoop(render)
  return {
    update,
    focus,
    freeze(paused) {
      if (!sequence) return
      const now = performance.now()
      if (!paused && frozenAt) begin += now - frozenAt
      frozenAt = paused ? now : 0
      dirty = true
    },
    skip() {
      sequence = null
      frozenAt = 0
      Object.assign(orbit, { yaw: 0, pitch: 0, zoom: 1 })
      hold = false
      duration = 0
      dirty = true
    },
  }
}
