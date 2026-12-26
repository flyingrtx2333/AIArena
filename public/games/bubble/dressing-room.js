import { actions, cast, loadActor, portrait, pose } from './characters.js'

const $ = id => document.getElementById(id)
const reel = ['idle', 'R', 'U', 'L', 'D', 'plant', 'alert', 'guard', 'throw', 'think', 'ko', 'cheer', 'win']

export function createDressingRoom(reduced, wear) {
  const room = $('cast-room'), grid = $('cast-grid'), controls = $('cast-actions')
  let id, action, start, frame, last = 0
  grid.innerHTML = Object.entries(cast).map(([key, actor]) =>
    '<button data-character="' + key + '"><canvas width="200" height="200" aria-hidden="true"></canvas>' +
    actor.name + '</button>').join('')
  controls.innerHTML = Object.entries({ auto: '连播', ...actions }).map(([key, label]) =>
    '<button data-action="' + key + '">' + label + '</button>').join('')

  function draw(now) {
    if (!room.open) return
    cancelAnimationFrame(frame)
    if (!reduced.matches) frame = requestAnimationFrame(draw)
    if (last && now - last < 40) return
    last = now
    const t = reduced.matches ? 0 : (now - start) / 1000
    const current = action === 'auto' ? reel[Math.floor(t / 1.25) % reel.length] : action
    portrait($('preview-actor'), id, 'A', pose(current, t))
  }
  function preview(next) {
    action = next
    for (const b of controls.children) b.setAttribute('aria-pressed', b.dataset.action === action)
    start = performance.now()
    last = 0
    draw(start)
  }
  function select(key) {
    id = key
    $('cast-name').textContent = cast[id].name
    $('wear').textContent = '使用 ' + cast[id].name + ' 试玩'
    for (const b of grid.children) b.setAttribute('aria-pressed', b.dataset.character === id)
    preview(action)
    loadActor(id).then(() => {
      if (id === key) { last = 0; draw(performance.now()) }
    })
  }
  grid.onclick = e => {
    const key = e.target.closest('button')?.dataset.character
    if (key) select(key)
  }
  controls.onclick = e => {
    if (e.target.dataset.action) preview(e.target.dataset.action)
  }
  room.querySelector('.ar-modal-close').onclick = () => room.close()
  room.onclose = () => cancelAnimationFrame(frame)
  $('wear').onclick = () => { room.close(); wear(id) }
  return initial => {
    room.showModal()
    controls.querySelector('[data-action="auto"]').hidden = reduced.matches
    action = reduced.matches ? 'idle' : 'auto'
    select(initial)
    for (const b of grid.children) {
      const key = b.dataset.character
      loadActor(key, false).then(() => portrait(b.querySelector('canvas'), key, 'A', pose('idle')))
    }
    grid.querySelector('[aria-pressed="true"]').focus()
  }
}
