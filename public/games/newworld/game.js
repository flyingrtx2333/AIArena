import { Universe, Samples, Expansion, DEFAULT, STEPS, YEAR, N, clamp } from './cosmos.js'
import { Sky } from './sky.js'

const $ = (id) => document.getElementById(id)
const storage = 'newworld.v1'
const epochs = [
  [0, '大爆炸'],
  [0.18, '原初核合成'],
  [0.345, '复合时期'],
  [0.535, '1 亿年'],
  [0.71, '10 亿年'],
  [1, '今日尺度'],
]
const powers = '⁰¹²³⁴⁵⁶⁷⁸⁹'
function number(n) {
  if (n === 0) return '0'
  if (n >= 0.01 && n < 10000)
    return Number(n.toPrecision(3)).toLocaleString('en-US', { maximumFractionDigits: 4 })
  const [x, y] = n.toExponential(2).split('e')
  return Number(x) + ' × 10' + [...String(+y)].map((d) => (d === '-' ? '⁻' : powers[d])).join('')
}
function age(t) {
  for (const [seconds, unit] of [
    [YEAR * 1e8, '亿年'],
    [YEAR * 1e4, '万年'],
    [YEAR, '年'],
    [86400, '天'],
    [3600, '小时'],
    [60, '分钟'],
    [1, '秒'],
    [1e-3, '毫秒'],
    [1e-6, '微秒'],
  ]) {
    if (t >= seconds * (1 - 1e-12)) return [number(t / seconds), unit]
  }
  return ['0', '秒']
}
function epoch(p, rms) {
  if (p < 0.035) return '大爆炸'
  if (p < 0.18) return '炽热等离子体'
  if (p < 0.21) return '原初核合成'
  if (p < 0.34) return '光子与物质'
  if (p < 0.352) return '复合时期'
  if (rms < 0.13) return p < 0.6 ? '宇宙暗时代' : '弥散物质'
  if (rms < 0.7) return '引力聚集'
  if (rms < 2) return '结构形成'
  return '宇宙网'
}
function fresh(settings) {
  return { settings: { ...settings }, p: 0, events: [] }
}
function valid(world) {
  const s = world?.settings
  return (
    s &&
    Number.isInteger(s.seed) &&
    s.seed > 0 &&
    s.seed < 1e9 &&
    s.matter >= 0.05 &&
    s.matter <= 0.85 &&
    s.gravity >= 0 &&
    s.gravity <= 1.8 &&
    s.amplitude >= 0 &&
    s.amplitude <= 2.5 &&
    [s.matter, s.gravity, s.amplitude, world.p].every(Number.isFinite) &&
    world.p >= 0 &&
    world.p <= 1 &&
    Array.isArray(world.events) &&
    world.events.every(
      (e) =>
        e &&
        Number.isInteger(e.tick) &&
        e.tick >= 0 &&
        e.tick < STEPS &&
        [1, -1].includes(e.sign) &&
        Number.isFinite(e.p) &&
        e.p >= 0 &&
        e.p <= 1 &&
        Array.isArray(e.at) &&
        e.at.length === 3 &&
        e.at.every((n) => Number.isFinite(n) && n >= 0 && n < N),
    )
  )
}

function main() {
  // Preserve the page language assigned by Arena and return to the game directory.
  $('home').hash = 'all-games'
  $('hall').hash = 'all-games'
  let travelling = false
  const canvas = $('sky'),
    sky = new Sky(canvas),
    sheet = $('sheet')
  let worlds = [],
    current,
    u,
    control,
    playing = false,
    speed = 1,
    mode = 0,
    map = false,
    marker = null
  let timer = null,
    last = 0,
    lastSave = 0,
    dirty = true,
    shown = 0,
    wasPlaying = false
  const pausePath = 'M7 5h3v14H7zM14 5h3v14h-3z',
    playPath = 'M7 4l13 8-13 8z'
  const url = new URL(location.href)
  const preview = url.searchParams.has('at')
  function note(text) {
    clearTimeout(timer)
    $('toast').textContent = text
    $('toast').hidden = false
    timer = setTimeout(() => ($('toast').hidden = true), 2500)
  }
  function save() {
    if (preview) return
    try {
      localStorage.setItem(storage, JSON.stringify(worlds))
    } catch {
      note('本机空间不足，未保存进度')
    }
  }
  function play(on) {
    playing = on
    $('toggle').innerHTML = '<svg viewBox="0 0 24 24"><path d="' + (on ? pausePath : playPath) + '"/></svg>'
    $('toggle').setAttribute('aria-label', on ? '暂停' : '播放')
    if (!on) save()
    last = performance.now()
  }
  function eventMarks() {
    $('events').replaceChildren(
      ...current.events.map((e) => {
        const mark = document.createElement('b')
        mark.className = e.sign < 0 ? 'out' : 'in'
        mark.style.left = e.p * 100 + '%'
        return mark
      }),
    )
    $('undo').disabled = !current.events.length
  }
  function tool(m) {
    mode = m
    for (const b of document.querySelectorAll('[data-act]'))
      b.setAttribute('aria-pressed', +b.dataset.act === mode)
    canvas.classList.toggle('acting', !!mode)
    if (mode) note(mode > 0 ? '点选汇聚位置' : '点选扩散位置')
  }
  function load(world, run) {
    current = world
    worlds = [world, ...worlds.filter((w) => w !== world)]
    control = null
    u = new Universe(current.settings, current.events)
    marker = null
    sky.reset()
    sky.bind(u)
    eventMarks()
    tool(0)
    $('identity').textContent = '#' + current.settings.seed
    showMap(false)
    play(run)
    save()
    if (world.destination && !travelling) explore()
  }
  async function explore() {
    if (travelling) return
    play(false)
    travelling = true
    document.querySelector('main').inert = true
    $('journey').disabled = true
    $('journey').querySelector('span').textContent = '追踪物质…'
    function leave(message, progress) {
      travelling = false
      document.querySelector('main').inert = false
      $('travel').hidden = true
      document.querySelector('main').hidden = false
      $('journey').disabled = false
      $('journey').querySelector('span').textContent = '星系演化'
      current.destination = null
      seek(progress ?? current.p)
      if (message) note(message)
    }
    try {
      const { travel } = await import('./travel.js')
      await travel(current, save, leave)
    } catch (error) {
      console.error(error)
      leave('星系加载失败，请刷新后重试')
    }
  }
  $('journey').onclick = explore
  function seek(p) {
    if (playing) play(false)
    current.p = clamp(p)
    dirty = true
    save()
  }
  function showMap(on) {
    map = on
    $('map').setAttribute('aria-pressed', on)
    dirty = true
  }
  function zoom(scale) {
    sky.zoom = clamp(scale, 0.8, 6)
    dirty = true
  }
  function edit(point) {
    marker = point
    dirty = true
    if (!mode) return
    if (shown !== current.p) return
    const tick = Math.ceil(u.expansion.sample(shown).tick - 1e-10)
    if (tick >= STEPS) {
      note('已到终点，请先回退时间')
      return
    }
    if (current.events.length >= 128) {
      note('本宇宙干预已达上限')
      return
    }
    const e = { at: point.map((x) => x - N * Math.floor(x / N)), sign: mode, tick, p: shown }
    current.events.push(e)
    sky.frames.setEvents(current.events, tick)
    eventMarks()
    save()
    if (shown < 0.345) note('已记录初始扰动，复合后开始影响物质运动')
    else if (!playing) note('已施加扰动，播放查看变化')
  }
  $('undo').onclick = () => {
    const e = current.events.pop()
    if (!e) return
    sky.frames.setEvents(current.events, e.tick)
    if (!current.events.length) control = null
    marker = e.at
    eventMarks()
    dirty = true
    save()
    note('已撤回上一次干预')
  }
  for (const b of document.querySelectorAll('[data-act]')) b.onclick = () => tool(+b.dataset.act)
  $('map').onclick = () => showMap(!map)
  $('plus').onclick = () => zoom(sky.zoom * 1.3)
  $('minus').onclick = () => zoom(sky.zoom / 1.3)
  $('zoom').onclick = () => {
    sky.reset()
    marker = null
    dirty = true
  }
  $('fullscreen').hidden = !document.fullscreenEnabled
  $('fullscreen').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      note('浏览器未允许全屏')
    }
  }
  $('speed').onclick = () => {
    speed = { 0.5: 1, 1: 2, 2: 5, 5: 10, 10: 0.5 }[speed]
    $('speed').textContent = speed + '×'
  }
  $('toggle').onclick = () => {
    if (current.p >= 1) seek(0)
    play(!playing)
  }
  $('restart').onclick = () => {
    seek(0)
    play(true)
  }
  $('scrub').oninput = (e) => seek(e.target.value / 10000)
  const ticks = epochs.map(([p, title]) => {
    const el = document.createElement('button')
    el.textContent = title
    el.style.left = p * 100 + '%'
    el.onclick = () => seek(p)
    $('epochs').append(el)
    return el
  })
  const pointers = new Map()
  let movement = 0,
    pinch = 0
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    movement = pointers.size > 1 ? 10 : 0
    pinch = 0
  })
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev[0],
      dy = e.clientY - prev[1]
    movement += Math.abs(dx) + Math.abs(dy)
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    if (pointers.size > 1) {
      const [a, b] = pointers.values(),
        d = Math.hypot(a[0] - b[0], a[1] - b[1])
      if (pinch) zoom((sky.zoom * d) / pinch)
      pinch = d
    } else {
      sky.spin -= dx * 0.004
      sky.tilt = clamp(sky.tilt + dy * 0.004, -1.55, 1.55)
    }
    dirty = true
  })
  canvas.addEventListener('pointerup', (e) => {
    if (pointers.delete(e.pointerId) && movement < 5 && sky.frames.from >= 0)
      edit(sky.pick(e.clientX, e.clientY))
  })
  canvas.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId))
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoom(sky.zoom * Math.exp(-e.deltaY * 0.0012))
    },
    { passive: false },
  )
  window.addEventListener('keydown', (e) => {
    if (
      travelling ||
      sheet.open ||
      e.target.matches('input, button:focus-visible') ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey
    )
      return
    if (e.code === 'Space') {
      e.preventDefault()
      $('toggle').click()
    }
    if (e.key === 'Escape') {
      marker = null
      tool(0)
      dirty = true
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      seek(current.p + (e.key === 'ArrowRight' ? 0.01 : -0.01))
    }
  })
  window.addEventListener('resize', () => (dirty = true))
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => {
    last = performance.now()
    if (document.hidden) save()
  })
  canvas.addEventListener('webglcontextlost', () => {
    play(false)
    $('fail').hidden = false
    $('fail').textContent = '图形上下文已中断，请刷新继续'
  })

  const params = ['matter', 'gravity', 'amplitude']
  function update() {
    for (const key of params)
      document.querySelector('output[for="' + key + '"]').textContent =
        key === 'matter' ? (+$('matter').value * 100).toFixed(1) + '%' : (+$(key).value).toFixed(2) + '×'
  }
  function fill(settings) {
    for (const key of ['seed', ...params]) $(key).value = settings[key]
    update()
  }
  function randomize() {
    $('seed').value = 1 + Math.floor(Math.random() * 999999998)
  }
  function archives() {
    $('archives').replaceChildren(
      ...worlds.map((w, i) => {
        const row = document.createElement('article'),
          b = document.createElement('button'),
          detail = document.createElement('small')
        const s = w.settings,
          t = new Expansion(s.matter).sample(w.p)
        b.textContent = (i === 0 ? '当前 · ' : '') + '#' + s.seed + '　' + age(t.age).join(' ')
        detail.textContent = '引力 ' + s.gravity + '×　起伏 ' + s.amplitude + '×　干预 ' + w.events.length
        const location = { galaxy: '星系', solar: '太阳系', earth: '地球', land: '地表' }[w.destination]
        if (location) detail.textContent += '　' + location
        b.append(detail)
        b.onclick = () => {
          wasPlaying = false
          sheet.close()
          load(w, false)
        }
        row.append(b)
        if (i) {
          const del = document.createElement('button')
          del.textContent = '移除'
          del.onclick = () => {
            if (del.textContent === '移除') {
              del.textContent = '确认移除'
              return
            }
            worlds.splice(i, 1)
            save()
            archives()
          }
          row.append(del)
        }
        return row
      }),
    )
  }
  function open(kind) {
    wasPlaying = playing
    play(false)
    const lib = kind === 'library'
    $('archives').hidden = !lib
    $('editor').hidden = lib
    sheet.querySelector('h2').textContent = lib ? '宇宙存档' : kind === 'new' ? '新宇宙' : '宇宙参数'
    if (lib) archives()
    else {
      fill(current.settings)
      if (kind === 'new') randomize()
      $('begin').textContent = kind === 'new' ? '从大爆炸开始' : '另开宇宙'
    }
    sheet.showModal()
  }
  $('library').onclick = () => open('library')
  $('create').onclick = () => open('new')
  $('config').onclick = () => open('config')
  $('defaults').onclick = () => fill({ ...DEFAULT, seed: $('seed').value || DEFAULT.seed })
  $('random').onclick = randomize
  $('editor').oninput = update
  $('editor').onsubmit = (e) => {
    e.preventDefault()
    const settings = Object.fromEntries(['seed', ...params].map((k) => [k, Number($(k).value)]))
    const world = fresh(settings)
    if (!valid(world)) return
    sheet.close()
    load(world, true)
  }
  $('close').onclick = () => sheet.close()
  sheet.onclose = () => {
    if (wasPlaying) play(true)
  }
  try {
    const list = JSON.parse(localStorage.getItem(storage))
    if (Array.isArray(list)) worlds = list.filter(valid)
  } catch {}
  if (preview) {
    const world = fresh(DEFAULT)
    world.p = clamp(Number(url.searchParams.get('at')) || 0)
    load(world, false)
  } else
    load(
      worlds[0] || fresh(DEFAULT),
      !matchMedia('(prefers-reduced-motion:reduce)').matches && (!worlds.length || worlds[0].p < 1),
    )
  function frame(now) {
    if (travelling) {
      last = now
      requestAnimationFrame(frame)
      return
    }
    const dt = clamp((now - last) / 1000, 0, 0.125)
    last = now
    if (playing && !dirty) current.p = clamp(current.p + (dt * speed) / 84)
    const p = current.p
    if (playing || dirty) {
      const clock = u.expansion.sample(p)
      const compare = marker && current.events.some((e) => e.tick < clock.tick)
      if (compare && !control) control = new Samples(new Universe(current.settings))
      const ready = !compare || control.sample(clock.tick)
      if (!sky.render(clock, p, map) || !ready) {
        dirty = true
        $('era').textContent = '正在复算'
        requestAnimationFrame(frame)
        return
      }
      shown = p
      dirty = false
      const [value, unit] = age(clock.age)
      $('age').textContent = value
      $('unit').textContent = unit
      $('temp').textContent = p === 0 ? '—' : number(clock.temperature) + ' K'
      $('scale').textContent = p === 0 ? '0' : number(clock.a)
      $('peak').textContent = p < 0.345 ? '—' : sky.frames.peak().toFixed(2) + '×'
      $('era').textContent = epoch(p, sky.frames.contrast)
      $('zoom').textContent = sky.zoom.toFixed(1) + '×'
      $('scrub').value = Math.round(p * 10000)
      $('timeline').style.setProperty('--fill', p * 100 + '%')
      ticks.forEach((el, i) =>
        el.setAttribute('aria-current', p >= epochs[i][0] && (!epochs[i + 1] || p < epochs[i + 1][0])),
      )
      $('marker').hidden = !marker
      if (marker) {
        const [x, y] = sky.project(marker)
        $('marker').hidden = x < 0 || x > innerWidth || y < 0 || y > innerHeight
        $('marker').style.left = x + 'px'
        $('marker').style.top = y + 'px'
        const out = $('marker').querySelector('output')
        out.style.marginLeft = clamp(x, 88, innerWidth - 88) - x + 'px'
        out.style.top = y > innerHeight - 200 ? '-70px' : '52px'
        $('actual').textContent =
          (p < 0.345 ? '初始密度比 ' : '局部密度比 ') + sky.frames.value(marker).toFixed(3) + '×'
        $('control').hidden = !compare
        if (compare) $('control').textContent = '无干预 ' + control.value(marker).toFixed(3) + '×'
      }
      if (playing && p >= 1) play(false)
      if (now - lastSave > 3000) {
        save()
        lastSave = now
      }
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
try {
  main()
} catch (error) {
  console.error(error)
  $('fail').hidden = false
  $('fail').textContent = '无法启动模拟，请检查 WebGL 2 支持'
}
