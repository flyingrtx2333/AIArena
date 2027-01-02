// Lobby previews are self-contained illustrations, never game state or model requests.
import { blockDuel, council } from './hub-duels.js'
const lazy = {
  starorbit: () => import('./hub-stars.js').then(m => m.starMap),
  bubble: () => import('./games/bubble/stage.js').then(m => m.showcase),
  tycoon: () => import('./games/tycoon/showcase.js').then(m => m.tycoon),
  strike: () => import('./games/strike/stage.js').then(m => m.showcase()),
  boards: () => import('./hub-boards.js').then(m => m.createBoards()),
}

// Flatten the dynamic import waterfall only for the scene being requested.
// Native module caching coalesces the links with each static import.
const actors = ['logos', 'games/bubble/art', 'games/bubble/characters', 'games/bubble/cast/frames']
const dependencies = {
  boards: ['three.core.min', 'three.module.min', 'hub-draw', 'games/junqi/showcase'],
  bubble: [...actors, 'games/bubble/practice'],
  tycoon: [...actors, 'games/tycoon/pawns'],
}
const hinted = new Set()

export function createShowcase(canvas) {
  const visual = canvas.parentElement
  const ctx = canvas.getContext('2d', { alpha: false })
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const scenes = { tetris: blockDuel, mafia: council }
  const mask = new Image()
  const pending = new Set()
  let selected,
    paused = false,
    render,
    frame
  let last = 0,
    time = 0,
    outgoing,
    transition = 0
  let x = 0,
    y = 0,
    targetX = 0,
    targetY = 0

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    const scale = Math.min(devicePixelRatio, 2, 2600 / w, 1700 / h)
    const width = Math.round(w * scale),
      height = Math.round(h * scale)
    if (canvas.width === width && canvas.height === height) return
    canvas.width = width
    canvas.height = height
    outgoing = null
    prepare()
  }

  function prepare() {
    if (!selected) return
    render?.pause?.()
    const { width, height } = canvas
    if (scenes[selected]) render = scenes[selected](ctx, width, height, mask, request)
    else if (!lazy[selected] && scenes.boards) render = scenes.boards(ctx, width, height, selected)
    else render = null
    request()
  }

  function request() {
    if (frame || paused || document.hidden || !render) return
    frame = requestAnimationFrame(draw)
  }

  function draw(now) {
    frame = 0
    const dt = last ? Math.min(0.08, (now - last) / 1000) : 0
    last = now
    if (reduced.matches) {
      x = y = 0
      outgoing = null
    } else {
      time += dt
      const mix = 1 - Math.exp(-4 * dt)
      x += (targetX - x) * mix
      y += (targetY - y) * mix
    }
    if (!render) return
    ctx.fillStyle = document.documentElement.dataset.theme === 'light' ? '#f6f7fb' : '#000001'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.save()
    render(reduced.matches ? 0 : time, x, y)
    ctx.restore()
    if (visual.hasAttribute('aria-busy')) visual.removeAttribute('aria-busy')
    if (outgoing) {
      transition += dt / 0.48
      if (transition >= 1) outgoing = null
      else {
        ctx.globalAlpha = 1 - transition * transition * (3 - 2 * transition)
        ctx.drawImage(outgoing, 0, 0)
        ctx.globalAlpha = 1
      }
    }
    if (!reduced.matches) request()
  }

  const sceneKey = id => scenes[id] || lazy[id] ? id : 'boards'
  function preload(id) {
    if (id === 'mafia' && !mask.src) mask.src = '/hub-mask.webp'
    const key = sceneKey(id)
    if (scenes[key] || pending.has(key)) return
    pending.add(key)
    for (const mod of dependencies[key] || []) {
      if (hinted.has(mod)) continue
      hinted.add(mod)
      const link = document.createElement('link')
      link.rel = 'modulepreload'
      link.href = '/' + mod + '.js'
      document.head.append(link)
    }
    lazy[key]().then(scene => {
      scenes[key] = scene
      if (selected && sceneKey(selected) === key) prepare()
    }).catch(() => {
      // Keep the previous frame and allow the next selection to retry.
      if (selected && sceneKey(selected) === key) visual.removeAttribute('aria-busy')
    }).finally(() => pending.delete(key))
  }

  function select(id) {
    if (!scenes[sceneKey(id)]) visual.setAttribute('aria-busy', 'true')
    preload(id)
    if (selected === id) return
    if (selected && !reduced.matches) {
      outgoing ??= document.createElement('canvas')
      outgoing.width = canvas.width
      outgoing.height = canvas.height
      outgoing.getContext('2d').drawImage(canvas, 0, 0)
      transition = 0
    }
    selected = id
    canvas.dataset.scene = id
    time = 0
    last = 0
    prepare()
  }

  function refresh() {
    cancelAnimationFrame(frame)
    if (paused || document.hidden || reduced.matches) render?.pause?.()
    frame = last = 0
    request()
  }
  mask.onload = request
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('arena-theme-change', () => {
    outgoing = null
    request()
  })
  reduced.addEventListener('change', refresh)
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    targetX = (2 * e.offsetX) / canvas.clientWidth - 1
    targetY = (2 * e.offsetY) / canvas.clientHeight - 1
  })
  canvas.addEventListener('pointerleave', () => {
    targetX = targetY = 0
  })
  new ResizeObserver(resize).observe(canvas)
  resize()

  return {
    preload,
    select,
    pause(value) {
      paused = value
      refresh()
    },
  }
}
