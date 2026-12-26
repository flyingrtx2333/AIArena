import { drawPortrait, preparePortraits, reduced } from './portraits.js'

// A single clock per game, even when the speaker also appears in close-up.
// A status refresh may replace DOM nodes. Only a new event starts a new cue.
export function createAnimatedSeats(container) {
  let cast = []
  let visible = true
  let request = 0
  let last = -Infinity

  function wake() {
    if (!request && visible && !document.hidden && cast.length) request = requestAnimationFrame(paint)
  }

  function paint(now) {
    request = 0
    if (!visible || document.hidden || !cast.length) return
    if (now - last < 1000 / 30 - 1) return wake()
    last = now
    const width = Math.max(...cast.map(a => a.panel.width))
    preparePortraits(cast, now, width, wake)
    for (const actor of cast) {
      const { panel, closeup } = actor
      const ctx = panel.getContext('2d')
      ctx.clearRect(0, 0, panel.width, panel.height)
      drawPortrait(ctx, actor, panel.width / 2, 0, panel.width, panel.height, false)
      if (closeup) {
        const detail = closeup.getContext('2d')
        detail.clearRect(0, 0, closeup.width, closeup.height)
        detail.drawImage(panel, 0, 0)
      }
    }
    if (cast.some(a => !a.fallback)) wake()
  }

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
      if (!prior || prior.event !== event) actor.current = cueFor(a.seat, now)
      return Object.assign(actor, a, { event })
    })
    if (!cast.length) preparePortraits([], now, 0, null)
    else wake()
  }
}
