import { t } from '/shared/locale.js'
import { World, names, clamp } from './world.js'
import { spawn, inventory, aim, move, craft, edit, saveData, recipes } from './play.js'
import { meadow } from './town.js'
import { spectate } from './watch.js'
import { createScene } from './scene.js'
import { atlas, icon } from './tiles.js'
import { controls } from './input.js'

const $ = (id) => document.getElementById(id)
const key = 'arena.wilds.1.'
const stored = (name) => {
  try {
    return JSON.parse(localStorage.getItem(key + name))
  } catch {
    return null
  }
}
let saveFailed = false
function write(name, value) {
  try {
    localStorage.setItem(key + name, JSON.stringify(value))
    return true
  } catch {
    if (!saveFailed) notify('无法保存，请检查浏览器存储空间')
    saveFailed = true
    return false
  }
}
const seed = Number.isInteger(stored('seed')) ? stored('seed') : 906
const save = stored('world.' + seed)
const sheet = $('sheet'),
  canvas = $('world')
let toastTimer
function notify(message) {
  clearTimeout(toastTimer)
  $('toast').textContent = t(message)
  $('toast').hidden = false
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2600)
}
let context
function audio() {
  if ($('sound').getAttribute('aria-pressed') === 'false' || !window.AudioContext) return
  if (!context) context = new AudioContext()
  if (context.state === 'suspended') context.resume()
}
let rainGain, lastRain
function rain(amount) {
  if (!context) return
  if ($('sound').getAttribute('aria-pressed') === 'false' || sheet.open || document.hidden) amount = 0
  if (amount === lastRain || (!amount && !rainGain)) return
  lastRain = amount
  if (!rainGain) {
    const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1
    const src = context.createBufferSource(),
      filter = context.createBiquadFilter()
    src.buffer = buffer
    src.loop = true
    filter.type = 'lowpass'
    filter.frequency.value = 2350
    rainGain = context.createGain()
    rainGain.gain.value = 0
    src.connect(filter).connect(rainGain).connect(context.destination)
    src.start()
  }
  rainGain.gain.setTargetAtTime(amount * 0.074, context.currentTime, 0.22)
}
function tone(hz, end, ms, volume = 0.035, type = 'triangle') {
  if (!context || $('sound').getAttribute('aria-pressed') === 'false') return
  const osc = context.createOscillator(),
    gain = context.createGain(),
    time = context.currentTime
  osc.type = type
  osc.frequency.setValueAtTime(hz, time)
  osc.frequency.exponentialRampToValueAtTime(end, time + ms)
  gain.gain.setValueAtTime(volume, time)
  gain.gain.exponentialRampToValueAtTime(0.0001, time + ms)
  osc.connect(gain).connect(context.destination)
  osc.start()
  osc.stop(time + ms)
}
async function start() {
  const watching = !new URLSearchParams(location.search).has('play')
  document.body.classList.toggle('watching', watching)
  $('switch').textContent = t(watching ? '自己玩' : 'AI 观战')
  $('switch').onclick = () => (location.search = watching ? '?play' : '')
  const query = new URLSearchParams(location.search)
  let modeId = query.get('experiment')
  let broadcast
  if (watching && (modeId === 'live' || !location.search)) {
    const { connect } = await import('./broadcast.js')
    broadcast = await connect(modeId === 'live', $('loading').querySelector('span'))
    if (broadcast) modeId = 'live'
  }
  const archives = {
    genesis: () => import('./genesis-record.js'),
    agents: () => import('./agents-record.js'),
    senses: () => import('./senses-record.js'),
    'senses-kimi': () => import('./senses-kimi-record.js'),
  }
  const storedGame = watching && Object.hasOwn(archives, modeId)
  const archive = watching && (broadcast || storedGame || modeId === 'origins')
    ? await import('./chronicle.js') : null
  const agents = broadcast || (storedGame ? (await archives[modeId]()).default : null)
  const initial = archive?.initialState(Boolean(broadcast))
  const world =
    initial?.world ?? (watching ? meadow() : new World(seed, Array.isArray(save?.edits) ? save.edits : []))
  const player = spawn(world, watching ? null : save?.p),
    tiles = atlas()
  const { bag, slots } = inventory(save)
  const scene = createScene(canvas, world, tiles)
  const game = {
    player,
    world,
    bag,
    slot: 3,
    creative: !!save?.creative,
    select,
    open,
    fly,
    notify,
    audio,
    rain,
    act,
    pick,
    burst,
    tone,
  }
  let hour = watching ? 8.75 : Number.isFinite(save?.hour) ? save.hour : 9.6
  let elapsed = 0,
    savedAt = 0,
    inventoryDirty = false
  let mode = stored('time') || 'cycle'
  let quality = stored('quality') || 'auto'
  const cache = names.map((_, i) => (i ? icon(tiles, i) : null))
  function cube(id) {
    const copy = cache[id].cloneNode()
    copy.getContext('2d').drawImage(cache[id], 0, 0)
    return copy
  }
  await scene.load((k) => ($('loading').querySelector('progress').value = k))
  scene.quality(quality)
  const observer = archive
    ? archive.chronicle(initial, scene, game, query, agents)
    : watching
      ? spectate(world, scene, game)
      : null
  const input = observer || controls(canvas, game)
  function persist() {
    savedAt = elapsed
    if (watching) return true
    const state = saveData(world, player, bag, slots, hour, game.creative)
    const saved = write('world.' + seed, state)
    $('saved').textContent = t(saved ? '已自动保存到本机' : '无法保存，请检查浏览器存储空间')
    return saved
  }
  window.addEventListener('pagehide', persist)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      rain(0)
      input.reset()
      persist()
    }
  })
  function burst(x, y, z, id) {
    inventoryDirty = true
    scene.burst(x, y, z, id)
    if (Math.hypot(x - player.x, y - player.y, z - player.z) < 14) tone(190 + id * 19, 45, 0.13)
  }
  function act(build) {
    const hit = aim(world, player)
    const result = edit(world, player, bag, hit, build ? slots[game.slot] : 0, game.creative)
    if (typeof result === 'string') return notify(result)
    burst(result.x, result.y, result.z, result.id)
    if (!build) tone(105, 39, 0.18, 0.09, 'sawtooth')
  }
  function pick() {
    const hit = aim(world, player)
    if (hit) assign(hit.id)
  }
  function fly() {
    player.flying = !player.flying
    player.vy = 0
    $('fly').setAttribute('aria-pressed', player.flying)
    $('flight').textContent = t(player.flying ? '停止飞行' : '飞行')
    notify(
      player.flying
        ? matchMedia('(pointer:coarse)').matches
          ? t('点按 ↑ 上升，↓ 下降')
          : t('飞行') + ' ↑ Space   ↓ Shift'
        : t('步行'),
    )
  }
  function slotButton(id) {
    const btn = document.createElement('button'),
      n = document.createElement('small')
    btn.className = 'slot'
    btn.title = t(names[id])
    btn.setAttribute('aria-label', btn.title)
    n.textContent = game.creative ? '∞' : bag[id]
    btn.append(cube(id), n)
    return btn
  }
  function select(slot) {
    game.slot = slot
    Array.from($('slots').children).forEach((button, i) => button.setAttribute('aria-pressed', i === slot))
    $('selected').textContent = t(names[slots[slot]])
  }
  function toolbar() {
    $('slots').replaceChildren(
      ...slots.map((id, i) => {
        const btn = slotButton(id),
          n = document.createElement('em')
        n.textContent = i + 1
        btn.append(n)
        btn.onclick = () => select(i)
        return btn
      }),
    )
    select(game.slot)
  }
  function assign(id) {
    const i = slots.indexOf(id)
    if (i !== -1) slots[i] = slots[game.slot]
    slots[game.slot] = id
    toolbar()
  }
  function pack() {
    $('items').replaceChildren(
      ...names.slice(1).map((_, i) => {
        const id = i + 1,
          btn = slotButton(id)
        btn.setAttribute('aria-pressed', slots[game.slot] === id)
        btn.disabled = !game.creative && !bag[id]
        btn.onclick = () => {
          assign(id)
          sheet.close()
        }
        return btn
      }),
    )
    $('recipes').replaceChildren(
      ...recipes.map((recipe) => {
        const [from, cost, to, count] = recipe,
          btn = document.createElement('button')
        btn.append(cube(from), '×' + cost + ' → ', cube(to), '×' + count)
        btn.title = t(names[from]) + ' → ' + t(names[to])
        btn.setAttribute('aria-label', btn.title)
        btn.disabled = bag[from] < cost
        btn.onclick = () => {
          if (craft(bag, recipe)) {
            tone(590, 990, 0.18)
            pack()
            toolbar()
          }
        }
        return btn
      }),
    )
    $('recipes').hidden = $('inventory').querySelector('h3').hidden = game.creative
  }
  function open(panel) {
    if (document.pointerLockElement) document.exitPointerLock()
    input.reset()
    persist()
    for (const section of sheet.querySelectorAll('section')) section.hidden = section.id !== panel
    sheet.querySelector('h2').textContent = t(
      {
        journey: $('climate')?.hidden ? '海湾足迹' : '海岛足迹',
        perception: '玩家视野',
        portraits: '玩家自述',
        journal: '实验记录',
        book: observer?.bookTitle,
        matchesPanel: '对局列表',
        experiment: '开新局',
        inventory: '背包',
        settings: '设置',
      }[panel],
    )
    if (panel === 'inventory') pack()
    sheet.showModal()
    rain(0)
  }
  sheet.addEventListener('close', () => {
    input.reset()
    canvas.focus()
    persist()
  })
  $('menu').onclick = () => open('settings')
  $('pack').onclick = () => open('inventory')
  $('close').onclick = $('resume').onclick = () => sheet.close()
  $('sound').onclick = () => {
    const on = $('sound').getAttribute('aria-pressed') === 'false'
    $('sound').setAttribute('aria-pressed', on)
    write('sound', on)
    if (!on) rain(0)
    audio()
    tone(440, 880, 0.2)
  }
  $('sound').setAttribute('aria-pressed', stored('sound') !== false)
  $('flight').textContent = t(player.flying ? '停止飞行' : '飞行')
  $('fly').setAttribute('aria-pressed', player.flying)
  $('fly').onclick = fly
  $('flight').onclick = () => {
    fly()
    sheet.close()
  }
  $('creative').checked = game.creative
  $('creative').onchange = () => {
    game.creative = $('creative').checked
    toolbar()
  }
  $('debug').onchange = () => {
    $('stats').hidden = !$('debug').checked
  }
  $('home').onclick = () => {
    Object.assign(player, spawn(world))
    sheet.close()
  }
  $('fullscreen').hidden = !document.fullscreenEnabled
  $('fullscreen').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
    sheet.close()
  }
  $('seed').value = seed
  $('seeds').onsubmit = (e) => {
    e.preventDefault()
    if (persist() && write('seed', Number($('seed').value))) location.reload()
  }
  $('quality').value = quality
  $('quality').onchange = (e) => {
    quality = e.target.value
    scene.quality(quality)
    write('quality', quality)
  }
  $('time').value = mode
  $('time').onchange = (e) => {
    mode = e.target.value
    if (mode !== 'cycle') hour = Number(mode)
    write('time', mode)
  }
  if (watching) {
    for (const id of ['creative', 'flight', 'home', 'seeds', 'saved', 'guide']) {
      const el = $(id)
      ;(el.closest('label') || el).hidden = true
    }
    $('watchHelp').hidden = false
  } else toolbar()
  const compass = $('compass').firstElementChild
  for (let j = -6; j <= 14; j++) {
    const mark = document.createElement('b')
    mark.textContent = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(j + 8) % 8]
    compass.append(mark)
  }
  let before = performance.now(),
    frames = 0,
    sample = before,
    lastStep = 0,
    prevClock = ''
  function frame(now) {
    requestAnimationFrame(frame)
    const dt = clamp((now - before) / 1000, 0, 0.1)
    before = now
    if (sheet.open || document.hidden) {
      sample = now
      frames = 0
      return
    }
    elapsed += dt
    if (watching) observer.frame(dt)
    else {
      const cmd = input.poll(dt)
      for (let left = dt; left > 0; left -= 1 / 90) move(world, player, cmd, Math.min(left, 1 / 90))
      if (player.walk - lastStep > 2) {
        lastStep = player.walk
        tone(96, 42, 0.065, 0.032)
      }
    }
    hour = mode === 'cycle' ? (observer?.hour ?? (hour + dt / 45) % 24) : Number(mode)
    if (inventoryDirty) {
      inventoryDirty = false
      Array.from($('slots').children).forEach(
        (el, i) => (el.querySelector('small').textContent = game.creative ? '∞' : bag[slots[i]]),
      )
    }
    const clock =
      (hour >= 6 && hour < 18 ? '☀ ' : '☾ ') +
      [Math.floor(hour), Math.floor(hour * 60) % 60].map((n) => String(n).padStart(2, '0')).join(':')
    if (prevClock !== clock) $('clock').textContent = prevClock = clock
    compass.style.transform =
      'translateX(' + (-204 - (((((-player.yaw * 4) / Math.PI) % 8) + 8) % 8) * 52) + 'px)'
    const hit = watching ? null : aim(world, player)
    scene.draw(player, observer?.figures || [], hit, $('tags').children, elapsed, hour, dt)
    frames++
    if (now - sample > 1500) {
      const ms = (now - sample) / frames
      $('stats').textContent =
        Math.round(1000 / ms) + ' FPS · ' + [player.x, player.y, player.z].map(Math.floor).join(' / ')
      if (elapsed > 2) scene.adapt(ms)
      frames = 0
      sample = now
    }
    if (elapsed - savedAt > 5) persist()
  }
  $('loading').hidden = true
  requestAnimationFrame(frame)
  if (watching) requestAnimationFrame(() => observer.openRecord())
}
start().catch((error) => {
  console.error(error)
  $('loading').querySelector('span').textContent = t('加载失败，请检查 WebGL 2 支持并刷新')
})
