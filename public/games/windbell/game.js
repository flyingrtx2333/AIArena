import { api, guard, usage, pickOne, timeline, caption } from './controls.js'
import { confirmAction } from '../../shared/dialog.js'
import * as T from '/three.module.min.js'
import { finish } from './finish.js'
import { landscape } from './art.js'
import { loadStudents } from './students.js'
import { villager } from './residents.js'
import { dist } from './world.js'
import * as harbor from './world.js'
import * as school from './campus-plan.js'
import { campusLandscape } from './campus.js'
import { setup } from './lab.js'
import * as duo from './life.js'
import { control, move, jobs, start, say, halt, approach } from './life.js'
const $ = (id) => document.getElementById(id)
const lab = new URLSearchParams(location.search).get('mode') !== 'duo'
if (document.body.dataset.preview) document.querySelector('.clock a').hidden = true
const sim = lab
  ? await setup($, choose, show, follow, overview).catch((error) => {
      $('error').hidden = false
      $('error').textContent = error.message
      $('matchesBtn').onclick = () => location.assign(location.pathname)
      $('new').hidden = true
      $('pause').hidden = true
      $('matchesBtn').textContent = '返回现场'
      throw error
    })
  : duo
const { people, state, runtime, tick, clock, pause, campus } = sim
const { sites, cameraRange } = campus ? school : harbor
const maxZoom = campus ? 460 : 150
const canvas = $('game'),
  scene = new T.Scene(),
  camera = new T.PerspectiveCamera(45, 1, 0.16, campus ? 1050 : 620)
let renderer, backdrop, composite, models
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const cast = campus ? loadStudents(people) : null
  backdrop = await (campus ? campusLandscape : landscape)(scene, renderer)
  const students = await cast
  composite = finish(renderer, scene, camera)
  models = people.map((a, i) => villager(scene, i, a.name, campus, students?.get(a.name)))
} catch (error) {
  $('arrival').textContent = '无法初始化场景，请启用 WebGL 2 后刷新'
  throw error
}
let signature = '',
  lastEvent = null,
  until = 0
let selected = null,
  tracked = null,
  angle = -0.25,
  pitch = 0.058,
  zoom = 8.8
const focus = new T.Vector3(0, 1.55, 0),
  center = focus.clone()
function resize() {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  // Bound the multisampled HDR buffers on Retina and large external displays.
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65, Math.sqrt(3200000 / (innerWidth * innerHeight))))
  renderer.setSize(innerWidth, innerHeight, false)
}
resize()
window.addEventListener('resize', resize)
const keys = new Set()
const mobile = () => innerWidth < 721
function show(id) {
  $('panel').hidden = !id
  for (const el of ['details', 'log', 'config', 'person']) $(el).hidden = el !== id
  if (id !== 'details' && id !== 'person') selected = null
  update()
}
function choose(a) {
  if (runtime.replaying) {
    follow(a)
    show(null)
    return
  }
  selected = a
  if (tracked && tracked !== a) tracked = null
  show(lab ? 'person' : 'details')
}
function follow(a) {
  tracked = a
  $('vantage').value = ''
  pitch = 0.11
  zoom = 4.8
}
const views = campus
  ? {
      main: [0, 10, 72, -0.054, 0.2, 61],
      gate: [0, 4.5, 136, -0.024, 0.087, 50],
      ginkgo: [22, 3.4, -2, 0.012, -0.058, 22],
      porch: [-39, 3, -16, 1.21, -0.095, 11.3],
      library: [-47, 7, -16, 1.52, 0.14, 52],
      clock: [-1, 3.55, -16, 1.585, 0.016, 16],
      swans: [73, -0.5, 8.3, 0.16, 0.16, 9.5],
      sunset: [62, 3.4, 1, 0.84 - Math.PI, -0.122, 20],
      east: [71, 2.9, -3, 0.51, 0.072, 26],
      west: [-69, 4, 2, -0.57, 0.12, 30],
      student: [-120, 5, -64, 3.14, 0.172, 29],
      lab: [-44, 3.23, -67, 0.035, 0.046, 16.5],
      cafeteria: [3, 2.72, -129, 0.04, 0.035, 12.2],
      school: [53, 3.59, -81, 0.105, 0.046, 17.5],
      dorm: [13, 8, -134, 0.47, 0.32, 49],
      sports: [132, 4, 68, -0.37, 0.35, 45],
      map: [0, 0, -12, 0, 1.37, 410],
    }
  : {
      harbor: [-1, 6, 11, 0.38, 0.216, 68],
      marina: [3, 4.3, 24, -0.44, 0.121, 42],
      street: [0, 1.55, 0, -0.25, 0.058, 8.8],
      square: [0.5, 5, -4, -0.13, 0.104, 28],
      market: [31, 2.25, 12, -0.32, 0.126, 13.7],
      coast: [1, 2.1, 40, 2.14, 0.112, 13],
      inn: [-2, 3.5, -10, -0.5, 0.18, 12],
      orchard: [-40, 1.2, -1, -0.2, 0.62, 19],
      mill: [36, 6.1, -15, -0.23, 0.65, 26],
      map: [0, 0, -6, 0.02, 1.16, 132],
    }
if (campus) {
  document.title = '清水河 · 风铃镇'
  document.querySelector('.clock strong').textContent = '清水河'
  $('game').setAttribute('aria-label', '清水河校园三维场景')
  $('arrival').textContent = '正在载入清水河校园'
  $('mode').href = '?mode=duo&scene=campus'
  $('log').querySelector('h2').textContent = lab ? '校园发言' : '校园日志'
  const names = {
    main: '主楼广场',
    gate: '南门',
    ginkgo: '银杏大道',
    portrait: '人物近景',
    library: '图书馆',
    porch: '图书馆门厅',
    clock: '时间广场',
    east: '东湖',
    swans: '天鹅水岸',
    sunset: '湖畔逆光',
    west: '西湖',
    school: '品学楼',
    lab: '实验楼',
    cafeteria: '学生食堂',
    student: '学生活动中心',
    dorm: '生活区',
    sports: '运动场',
    map: '校园俯瞰',
  }
  $('vantage').replaceChildren(
    $('vantage').firstElementChild,
    ...Object.entries(names).map(([key, name]) => new Option(name, key))
  )
}
function trackTarget() {
  const weight = campus ? 1 - T.MathUtils.smoothstep(zoom, 1.25, 2.8) : 0
  const height = models[people.indexOf(tracked)].height
  const seated = tracked.acting > 0 && tracked.status === '坐长椅休息'
  center.set(
    tracked.pos[0],
    T.MathUtils.lerp(1.18, height * 0.85 - (seated ? 0.28 : 0), weight),
    tracked.pos[1] + (seated ? 0.39 * weight : 0)
  )
}
// A narrow phone screen needs additional distance to frame the library sign
// and a slightly off-centre axis to include both people on the avenue.
const verticalViews = {
  porch: [-37, 4.63, -16, 1.38, -0.107, 27.8],
  ginkgo: [21.5, 3.2, -2, 0.002, -0.05, 23],
}
function viewpoint(key) {
  if (campus && key === 'portrait' && people.length) {
    const requested = search.get('resident')
    tracked =
      selected ||
      tracked ||
      runtime.driver ||
      people.find((a) => a.name === requested) ||
      people.find((a) => a.name === '阿树') ||
      people[0]
    angle = tracked.yaw + 0.36
    pitch = 0.08
    zoom = mobile() ? 1.41 : 1.07
    trackTarget()
    focus.copy(center)
    $('vantage').value = key
    return
  }
  const vertical = campus && camera.aspect < 0.7 && verticalViews[key]
  const [x, y, z, a, b, d] = vertical || views[key] || views.main || views.harbor
  tracked = null
  angle = a
  pitch = b
  zoom = d
  center.set(x, y, z)
  focus.copy(center)
  $('vantage').value = key
}
function overview() {
  viewpoint('map')
}
function drive(a) {
  control(a)
  if (a) follow(a)
  else overview()
  if (mobile() && a) show(null)
  $('message').blur()
  update()
}
function force(a) {
  if (runtime.driver !== a) drive(a)
  halt(a)
}
if (!lab) {
  $('new').onclick = () => location.assign('?new')
  $('matchesBtn').onclick = () => location.assign('?matches')
  $('brain').onclick = guard(async () => {
    const a = selected
    const status = await api('status')
    pickOne(
      status,
      a.name,
      a.brain,
      async (key) => {
        if (key === a.brain) return
        if (
          key !== 'local' &&
          !(await confirmAction({
            title: '让 ' + caption(key) + ' 托管' + a.name + '？',
            message: '将持续发送近期经历和对话，可能产生费用。暂停或切回本地规则可停止后续请求。',
            action: '启用托管',
            danger: false,
          }))
        )
          return
        halt(a)
        a.brain = key
        runtime.models[key] = key === 'local' ? '本地规则' : caption(key)
        update()
      },
      '本地规则'
    )
  })
  $('brain').hidden = !!document.body.dataset.preview
  const usageData = async () => {
    const { rows } =
      document.body.dataset.preview || !state.requests
        ? { rows: [] }
        : await api('plan', { mode: 'usage', session: state.session, scene: campus ? 'campus' : 'harbor' })
    return {
      match: { id: state.session },
      currentOnly: true,
      matches: [],
      models: runtime.models,
      calls: rows,
      refresh: usageData,
    }
  }
  $('usageBtn').onclick = guard(async () => usage.open(await usageData()))
  $('replay').onclick = () => {
    if (!runtime.paused) pause()
    show(null)
    control(null)
    runtime.replaying = true
    for (const id of ['pause', 'speed', 'replay', 'roster', 'hint']) $(id).hidden = true
    const frames = state.events.filter((item) => item.snapshot).reverse()
    timeline(
      frames.length - 1,
      0,
      (index) => {
        const frame = frames[index].snapshot
        state.time = frame.time
        state.built = frame.built
        frame.people.forEach((person, i) => {
          halt(people[i])
          Object.assign(people[i], person)
        })
        state.events = frames.slice(0, index + 1).reverse()
        update()
      },
      () => location.reload()
    )
  }
}
$('drive').onclick = () => drive(selected === runtime.driver ? null : selected)
$('follow').onclick = () => {
  if (tracked === selected) overview()
  else follow(selected)
  show(null)
}
$('view').onclick = () => {
  overview()
  show(null)
}
$('pause').onclick = () => {
  pause()
  update()
}
if (!lab)
  $('speed').onclick = () => {
    runtime.speed = runtime.speed === 1 ? 2 : 1
    update()
  }
$('book').onclick = () => show($('log').hidden ? 'log' : null)
const search = new URLSearchParams(location.search)
$('vantage').onchange = (e) => {
  viewpoint(e.target.value)
  show(null)
}
if (lab) {
  viewpoint(campus ? 'main' : 'harbor')
  show(sim.replay || search.has('view') ? null : 'config')
} else {
  if (campus) {
    center.set(22, 1.65, 10)
    focus.copy(center)
    angle = 0.05
    zoom = 7.8
    $('book').textContent = '日志'
  } else $('vantage').value = 'street'
  $('mode').href = '?mode=lab'
  $('mode').textContent = '小镇实验'
}
const preset = search.get('view')
if (Object.hasOwn(views, preset) || (campus && preset === 'portrait')) viewpoint(preset)
if (['7', '12', '18', '20'].includes(search.get('light'))) $('sunlight').value = search.get('light')
function setCinema(value) {
  $('town').classList.toggle('cinema', value)
  if (value) show(null)
}
$('cinema').onclick = () => setCinema(true)
if (search.has('photo')) setCinema(true)
$('close').onclick = () => show(null)
for (const [i, a] of people.entries()) {
  for (const id of lab ? ['tag'] : ['tag', 'r']) $(id + i).onclick = () => choose(a)
}
function button(parent, name, fn) {
  const b = document.createElement('button')
  b.textContent = name
  b.onclick = fn
  $(parent).append(b)
}
for (const [place, q] of Object.entries(sites))
  if (place !== '长椅')
    button('places', place, () => {
      const a = selected
      force(a)
      move(a, q)
      a.status = '去' + place
    })
$('chat').onsubmit = (e) => {
  e.preventDefault()
  const a = selected,
    text = $('message').value.trim()
  if (!text || dist(...people.map((v) => v.pos)) >= 3.8) return
  force(a)
  if (say(a, text)) {
    $('message').value = ''
    $('message').blur()
  }
}

function update() {
  if (lab) return sim.update(selected, tracked)
  $('clock').textContent = clock()
  $('replay').disabled = !state.events.some((e) => e.snapshot)
  $('pause').textContent = runtime.paused ? '继续' : '暂停'
  $('speed').textContent = runtime.speed + '×'
  $('error').hidden = !runtime.issue
  $('error').textContent = runtime.issue
  $('hint').textContent = runtime.driver
    ? 'WASD / 点地面移动 · 点角色互动 · Esc 交还'
    : '拖动旋转 · 滚轮缩放 · 右拖平移 · 点居民接管'
  for (const [i, a] of people.entries()) {
    $('r' + i).querySelector('small').textContent =
      runtime.driver === a
        ? '你在控制'
        : a.route.length || a.busy || a.acting || a.bubble
          ? a.status
          : runtime.models[a.brain]
    $('r' + i).setAttribute('aria-pressed', String(runtime.driver === a))
  }
  if (selected) {
    const a = selected,
      b = people.find((x) => x !== a),
      close = dist(a.pos, b.pos) < 3.8
    $('who').textContent = a.name
    $('profile').textContent = a.style
    $('inventory').style.wordBreak = 'keep-all'
    $('inventory').textContent =
      '体力 ' +
      a.energy +
      (campus ? '/10　笔记 ' : '/10　果子 ') +
      a.fruit +
      (campus ? '　照片 ' : '　鱼 ') +
      a.fish +
      (campus ? '　素材 ' : '　木料 ') +
      a.wood +
      (campus ? '\n展板 ' : '\n长椅 ') +
      state.built +
      '/4　友好度 ' +
      a.friends
    $('brain').textContent = runtime.models[a.brain] + ' · 更换模型'
    $('drive').textContent = runtime.driver === a ? '交还托管' : '接管'
    $('follow').textContent = tracked === a ? '退出跟随' : '跟随'
    $('chat').hidden = !close
    $('help').textContent = close
      ? '指定行动或发言会接管角色'
      : '靠近' + b.name + '可交谈 · 指定行动会接管角色'
    $('memories').textContent = a.memory.slice(-6).reverse().join('\n') || '还没有记录'
    const options = jobs(a),
      mark = a.name + close + options.map((o) => o.name).join()
    if (mark !== signature) {
      signature = mark
      $('actions').replaceChildren()
      if (!close)
        button('actions', '去找' + b.name, () => {
          force(a)
          approach(a)
        })
      for (const job of options)
        button('actions', job.name, () => {
          force(a)
          start(a, job)
        })
    }
  }
  const latest = state.events[0]
  if (latest && latest !== lastEvent) {
    lastEvent = latest
    until = performance.now() + 5500
    $('feed').textContent = latest.msg
    $('events').replaceChildren()
    for (const item of state.events) {
      const p = document.createElement('p'),
        s = document.createElement('small')
      s.textContent = item.time + ' · ' + item.by
      p.append(s, item.msg)
      $('events').append(p)
    }
  }
  if (performance.now() > until) $('feed').textContent = ''
}
const ray = new T.Raycaster(),
  ground = new T.Plane(new T.Vector3(0, 1, 0), 0)
function tap(e) {
  ray.setFromCamera({ x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (2 * e.clientY) / innerHeight }, camera)
  for (let i = 0; i < people.length; i++)
    if (ray.intersectObject(models[i].root, true).length) {
      choose(people[i])
      return
    }
  const hit = ray.ray.intersectPlane(ground, new T.Vector3())
  if (runtime.driver && hit) {
    const a = runtime.driver
    if (!move(a, [hit.x, hit.z])) {
      $('feed').textContent = '这里无法通行'
      until = performance.now() + 1600
    }
  } else show(null)
}
let drag = null
const fingers = new Map()
const pinch = () => dist(...fingers.values())
canvas.oncontextmenu = (e) => e.preventDefault()
canvas.onpointerdown = (e) => {
  fingers.set(e.pointerId, [e.clientX, e.clientY])
  canvas.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey, amount: fingers.size > 1 ? 20 : 0 }
}
const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
canvas.onpointermove = (e) => {
  if (!drag || !fingers.has(e.pointerId)) return
  const before = fingers.size === 2 ? pinch() : 0
  fingers.set(e.pointerId, [e.clientX, e.clientY])
  if (before) {
    $('vantage').value = ''
    zoom = clamp((zoom * before) / pinch(), campus && tracked ? 0.86 : 2.35, maxZoom)
    return
  }
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  drag.amount += Math.abs(dx) + Math.abs(dy)
  if (drag.amount >= 6) $('vantage').value = ''
  drag.x = e.clientX
  drag.y = e.clientY
  if (drag.pan) {
    tracked = null
    const k = zoom / innerHeight
    center.y = Math.min(center.y, 1.8)
    center.x = clamp(
      center.x - k * (Math.cos(angle) * dx + Math.sin(angle) * dy),
      campus ? -163 : -60,
      campus ? 163 : 60
    )
    center.z = clamp(
      center.z - k * (Math.cos(angle) * dy - Math.sin(angle) * dx),
      campus ? -186 : -57,
      campus ? 151 : 48
    )
  } else {
    angle -= dx * 0.008
    pitch = clamp(pitch + dy * 0.005, 0.008, 1.49)
  }
}
canvas.onpointerup = (e) => {
  if (drag && drag.amount < 6) {
    if ($('town').classList.contains('cinema')) setCinema(false)
    else tap(e)
  }
  drag = null
  fingers.delete(e.pointerId)
}
canvas.onpointercancel = () => {
  drag = null
  fingers.clear()
}
canvas.onwheel = (e) => {
  e.preventDefault()
  $('vantage').value = ''
  zoom = clamp(zoom * Math.exp(e.deltaY * 0.0016), campus && tracked ? 0.86 : 2.35, maxZoom)
}
onkeydown = (e) => {
  if (e.target.matches('input,select') || document.querySelector('.ar-modal:not([hidden]),dialog[open]'))
    return
  if (e.code === 'KeyP' && !e.repeat) setCinema(!$('town').classList.contains('cinema'))
  if (e.key === 'Escape') {
    if ($('town').classList.contains('cinema')) return setCinema(false)
    if (runtime.driver) drive(null)
    show(null)
  }
  if (e.code === 'Space' && !e.repeat && e.target === document.body) {
    if (runtime.replaying) $('playback').click()
    else if (!$('town').classList.contains('cinema')) pause()
    e.preventDefault()
  }
  keys.add(e.key.toLowerCase())
}
onkeyup = (e) => keys.delete(e.key.toLowerCase())
onblur = () => keys.clear()
let last = performance.now(),
  ui = 0,
  t = 0
const dir = new T.Vector3(),
  v = new T.Vector3()
function frame(now) {
  requestAnimationFrame(frame)
  if (document.hidden) return
  const dt = Math.min(0.075, (now - last) / 1000)
  last = now
  if (lab || !runtime.paused) t += dt
  const x = Number(keys.has('d')) - Number(keys.has('a')),
    z = Number(keys.has('s')) - Number(keys.has('w'))
  const c = Math.cos(angle),
    s = Math.sin(angle)
  tick(dt, [x * c + z * s, z * c - x * s])
  if (tracked) trackTarget()
  focus.lerp(center, 1 - Math.exp(-dt * 7))
  const r = zoom * (mobile() && !tracked && (!campus || zoom > 50) ? 1.21 : 1)
  dir.set(s * Math.cos(pitch), Math.sin(pitch), c * Math.cos(pitch))
  const distance = tracked || r < 32 || (campus && !$('vantage').value) ? cameraRange(focus, dir, r) : r
  camera.position.copy(focus).addScaledVector(dir, distance)
  if (campus) camera.position.y = Math.max(camera.position.y, 1.02)
  // Increase the near plane at altitude to keep the paving and road markings distinct.
  const near = Math.max(0.16, (camera.position.y - 30) * 0.085)
  if (camera.near !== near) {
    camera.near = near
    camera.updateProjectionMatrix()
  }
  camera.lookAt(focus)
  camera.updateMatrixWorld()

  const tags = []
  for (let i = 0; i < people.length; i++) {
    const a = people[i],
      el = $('tag' + i)
    models[i].update(a, lab || !runtime.paused ? dt : 0, t, runtime.driver === a || selected === a, camera)
    if (campus && tracked && zoom < 2.35) {
      el.hidden = true
      continue
    }
    v.set(a.pos[0], 2.04, a.pos[1])
    if (lab && a !== tracked && a !== selected) {
      const len = dir.subVectors(camera.position, v).length()
      if (cameraRange(v, dir.normalize(), len) < len - 0.01) {
        el.hidden = true
        continue
      }
    }
    v.project(camera)
    el.hidden =
      (lab && !sim.label(i, selected, tracked)) || Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || Math.abs(v.z) > 1
    if (el.hidden) continue
    if (lab) {
      const x = (v.x * innerWidth) / 2,
        y = (v.y * innerHeight) / 2
      if (
        tags.some((p) => Math.abs(x - p.x) < 60 && Math.abs(y - p.y) < 31) &&
        a !== selected &&
        a !== tracked
      ) {
        el.hidden = true
        continue
      }
      tags.push({ x, y })
    }
    const limit = a.bubble ? (mobile() ? 76 : 116) : 34
    el.style.left = clamp((v.x * 0.5 + 0.5) * innerWidth, limit, innerWidth - limit) + 'px'
    el.style.top = (0.5 - 0.5 * v.y) * innerHeight + 'px'
    el.textContent = a.bubble ? a.say : a.name
    el.classList.toggle('talk', a.bubble > 0)
  }
  const [first, second] = [$('tag0'), $('tag1')]
  if (!lab && !first.hidden && !second.hidden) {
    const dx = Math.abs(parseFloat(first.style.left) - parseFloat(second.style.left))
    const dy = parseFloat(first.style.top) - parseFloat(second.style.top)
    const talking = people.some((a) => a.bubble)
    if (dx < (talking ? 185 : 60) && Math.abs(dy) < (talking ? 65 : 35)) {
      const el = dy > 0 ? second : first
      el.style.top = parseFloat(el.style.top) - (talking ? 63 : 36) + Math.abs(dy) + 'px'
    }
  }
  if (now - ui > 200) {
    update()
    ui = now
  }
  const hour = Number($('sunlight').value) || (lab ? state.hour : 7 + (state.time % 240) / 16)
  backdrop(t, state.built, tracked ? distance : 0, hour, camera, focus, distance)
  composite(campus && zoom < 2.35 ? distance : 0)
  if (!$('game').hasAttribute('data-rendered')) $('game').dataset.rendered = 'true'
}
requestAnimationFrame(frame)
