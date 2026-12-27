import { drawPortrait, preparePortraits, reduced } from './portraits.js'

const originalWidths = new WeakMap()

// Measure layout pixels, independent of the camera's animated CSS transform.
// Leave room for its 1.085x push-in without reallocating on every frame.
function pixels(canvas, camera = false) {
  const width = canvas && !canvas.hidden ? canvas.clientWidth : 0
  if (!width) return 0
  if (!originalWidths.has(canvas)) originalWidths.set(canvas, canvas.width)
  const scale = (window.devicePixelRatio || 1) * (camera ? 1.09 : 1.12)
  const minimum = camera ? 160 : originalWidths.get(canvas)
  return Math.min(camera ? 1024 : 640, Math.max(minimum, Math.ceil(width * scale / 16) * 16))
}

function paintPortrait(canvas, actor, width) {
  if (!width) return false
  if (canvas.width !== width) {
    canvas.width = width
    canvas.height = Math.round(width * 732 / 540)
  }
  const { height } = canvas
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, width, height)
  return drawPortrait(ctx, actor, width / 2, 0, width, height, false)
}

// A single clock per game, even when the speaker also appears in close-up.
// A status refresh may replace DOM nodes. Only a new event starts a new cue.
export function createAnimatedSeats(container) {
  let cast = []
  let visible = true
  let request = 0
  let last = -Infinity

  function wake(upgraded) {
    if (typeof upgraded === 'string') {
      for (const a of cast) if (a.name === upgraded) a.featureReady = false
    }
    if (!request && visible && !document.hidden && cast.length) request = requestAnimationFrame(paint)
  }

  function paint(now) {
    request = 0
    if (!visible || document.hidden || !cast.length) return
    if (now - last < 1000 / 30 - 1) return wake()
    last = now
    // Batch layout reads before changing any canvas backing stores. A seat,
    // the speaker rail and the two broadcast cameras share a single pose.
    for (const a of cast) {
      a.panelWidth = pixels(a.panel)
      a.closeupWidth = pixels(a.closeup)
      a.featureWidth = pixels(a.feature, true)
      // A paused shot already lives on its canvas. Render only the small seat
      // until the camera changes, resizes or receives its full-size texture.
      if (a.frozen && a.featureReady && a.feature?.width === a.featureWidth) a.featureWidth = 0
      a.renderWidth = Math.max(a.panelWidth, a.closeupWidth, a.featureWidth, 160)
    }
    preparePortraits(cast, now, Math.max(...cast.map(a => a.renderWidth)), wake)
    for (const a of cast) {
      paintPortrait(a.panel, a, a.panelWidth)
      paintPortrait(a.closeup, a, a.closeupWidth)
      if (a.featureWidth) a.featureReady = paintPortrait(a.feature, a, a.featureWidth)
    }
    if (cast.some(a => !a.fallback)) wake()
  }

  window.addEventListener('resize', wake)
  reduced.addEventListener('change', wake)
  document.addEventListener('visibilitychange', wake)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRect.width > 0
    wake()
  }).observe(container)

  return function update(seats, event, cueFor) {
    const now = performance.now()
    cast = seats.filter(a => a.panel && a.name).map(a => {
      const prior = cast.find(p => p.seat === a.seat && p.name === a.name)
      const actor = prior || { attention: 0 }
      const key = a.cueKey ?? event
      if (prior?.feature !== a.feature || prior?.event !== key || !a.frozen) actor.featureReady = false
      if (!prior || prior.event !== key) actor.current = cueFor(a.seat, now)
      return Object.assign(actor, a, { event:key })
    })
    if (!cast.length) preparePortraits([], now, 0, null)
    else wake()
    return cast
  }
}
