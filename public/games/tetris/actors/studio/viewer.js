import { createStage } from './stage.js'
import { sample } from './show.js'
import cast from '../cast.json' with { type: 'json' }

const $ = (id) => document.getElementById(id)
const canvas = $('stage'),
  selector = $('actor')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
let auto = !reduced,
  playing = !reduced,
  t = 0,
  previous = 0,
  dirty = true
let hand = 'idle',
  face = 'idle',
  side = 0
const rad = Math.PI / 180
for (const a of cast) selector.add(new Option(a.name, a.key))
selector.value = 'deepseek'
function manual() {
  auto = false
  dirty = true
}
function choose(id, items, set) {
  for (const [key, title] of Object.entries(items)) {
    const button = document.createElement('button')
    button.textContent = title
    button.dataset.value = key
    button.onclick = () => {
      manual()
      set(key)
    }
    $(id).append(button)
  }
}
function toggle(id, on) {
  const b = $(id)
  b.setAttribute('aria-pressed', String(on))
}
function wrap(degrees) {
  return (((degrees % 360) + 540) % 360) - 180
}
function reset() {
  auto = false
  hand = face = 'idle'
  side = 0
  $('yaw').value = $('look').value = 0
  $('zoom').value = 1
  dirty = true
}
choose(
  'hands',
  { idle: '待机', wave: '挥手', v: '比 V', point: '指向', fist: '握拳', both: '双手挥' },
  (key) => (hand = key),
)
choose(
  'faces',
  {
    idle: '自然',
    talk: '说话',
    smile: '微笑',
    wink: '眨单眼',
    laugh: '大笑',
    shock: '惊讶',
    angry: '生气',
    sad: '委屈',
  },
  (key) => (face = key),
)
for (const [id, delta] of [
  ['prev', -1],
  ['next', 1],
])
  $(id).onclick = () => {
    selector.selectedIndex = (selector.selectedIndex + delta + cast.length) % cast.length
    dirty = true
  }
selector.onchange = () => {
  dirty = true
}
$('play').onclick = () => {
  playing = !playing
  dirty = true
}
$('progress').oninput = () => {
  playing = false
  t = +$('progress').value
  dirty = true
}
$('auto').onclick = () => {
  if (auto) manual()
  else {
    reset()
    auto = true
    playing = true
    t = 0
  }
}
$('reset').onclick = reset
$('back').onclick = () => {
  manual()
  $('yaw').value = 180
  $('look').value = 0
}
$('switch').onclick = () => {
  side = 1 - side
  dirty = true
}
$('yaw').oninput = $('look').oninput = manual
$('zoom').oninput = () => {
  dirty = true
}
let drag
canvas.onpointerdown = (e) => {
  manual()
  canvas.setPointerCapture(e.pointerId)
  drag = [e.clientX, +$('yaw').value]
}
canvas.onpointermove = (e) => {
  if (drag) {
    $('yaw').value = wrap(drag[1] + ((e.clientX - drag[0]) * 280) / canvas.clientWidth)
    dirty = true
  }
}
canvas.onlostpointercapture = () => {
  drag = null
}
window.addEventListener('resize', () => {
  dirty = true
})
function paintUI(actor) {
  if (auto) {
    $('yaw').value = wrap(actor.view.yaw / rad)
    $('look').value = actor.view.look / rad
  }
  $('play').textContent = playing ? '暂停' : '播放'
  $('time').value = t.toFixed(1) + ' s'
  $('progress').value = t
  $('degrees').value = Math.round(wrap(actor.view.yaw / rad)) + '°'
  $('angle').value = Math.round(actor.view.look / rad) + '°'
  $('scale').value = actor.view.zoom.toFixed(2) + '×'
  toggle('auto', auto)
  toggle('switch', !!side)
  for (const [id, current] of [
    ['hands', auto ? actor.view.hand : hand],
    ['faces', auto ? null : face],
  ]) {
    for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.value === current))
  }
}
function error() {
  $('error').textContent = '三维角色加载失败，请检查浏览器的 WebGL 2 支持后重新打开。'
}
canvas.addEventListener('webglcontextlost', error)
try {
  const stage = createStage(canvas)
  function tick(now) {
    const dt = (now - previous) / 1000
    if ((playing && dt > 0.032) || dirty) {
      if (playing && !dirty && dt < 0.25) t = (t + dt) % 12
      previous = now
      const actor = sample(selector.value, t, {
        yaw: auto ? 0 : +$('yaw').value * rad,
        auto,
        side,
        face,
        hand: hand === 'both' ? 'wave' : hand,
        both: hand === 'both',
        zoom: +$('zoom').value,
      })
      if (!auto) actor.view.look = +$('look').value * rad
      const h = Math.min(1024, Math.ceil(canvas.clientHeight * devicePixelRatio))
      stage.render([actor], t * 1000, Math.round(0.785 * h), h)
      paintUI(actor)
      dirty = false
    }
    requestAnimationFrame(tick)
  }
  tick(0)
} catch (e) {
  error()
  console.error(e)
}
