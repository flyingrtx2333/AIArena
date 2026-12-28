import { turnCue } from '../../shared/actors/performance.js'
import { portraitModels, roster } from '/shared/model-names.js'
import { portraitFor, reduced, preparePortraits, drawPortrait } from '/shared/portraits.js'

// The same frame is polled repeatedly while a model thinks. Only a new turn
// may start a line. Until lock, finish the preceding line without revealing the move.
export function duelCast(frame, models, labels, previous, { id, animation, replay }) {
  const { seats } = frame.state
  if (!frame.state.players || seats.length < 2 || seats.length > 4) {
    preparePortraits([], 0, 0, null)
    return []
  }
  const names = roster(portraitModels(seats, models))
  return seats.map((seat, index) => {
    const side = index >= seats.length / 2 ? 1 : 0
    const key = models[seat]
    const name = portraitFor(key, labels[key], index)
    if (!name) return null
    const prior = previous[index]
    const same = prior && prior.name === name && prior.id === id && prior.seat === seat
    if (same && prior.frame === frame) return prior
    const cue = turnCue(frame, seat, animation, replay, names)
    const previousCue = same && prior.cue.turn === cue.turn - 1 ? prior.cue : null
    return { id, frame, seat, name, side, cue, previousCue, current: cue, attention: same ? prior.attention : 0 }
  })
}

export function prepareDuel(cast, now, width, status, invalidate) {
  const reducedMotion = reduced.matches
  for (const actor of cast) {
    if (!actor) continue
    const { cue, previousCue, seat } = actor
    const dropping = !reducedMotion && cue.start != null && now < cue.start
    actor.current = dropping && previousCue ? previousCue : cue
    actor.thinking = dropping || !!(status?.busy && !status.streams?.[seat]?.ready)
    actor.text = dropping && !previousCue ? '' : actor.current.line.text
  }
  preparePortraits(cast, now, width, invalidate)
}

// More than two boards leave no wings. Crop the same atlas at the nameplate.
export function drawSeatFace(canvas, actor) {
  const ctx = canvas.getContext('2d')
  const size = canvas.width
  ctx.clearRect(0, 0, size, size)
  const width = size * 1.78
  drawPortrait(ctx, actor, size / 2, -size * .13, width, width * 732 / 540, false)
}

function speech(ctx, text, cx, bottom, width, available, compact) {
  const pad = compact ? 16 : 26
  const leading = compact ? 16 : 20
  const extra = compact ? 12 : 18
  ctx.font = '600 ' + (compact ? 12 : 14) + 'px "PingFang SC", sans-serif'
  const lines = []
  let line = ''
  for (const ch of text.replace(/\s+/g, ' ')) {
    if (ctx.measureText(line + ch).width > width - pad) {
      lines.push(line)
      line = ''
    }
    line += ch
  }
  lines.push(line)
  const maxLines = Math.max(1, Math.floor((available - extra) / leading))
  if (lines.length > maxLines) {
    lines.length = maxLines
    lines[maxLines - 1] =
      Array.from(lines[maxLines - 1])
        .slice(0, -1)
        .join('') + '…'
  }
  const h = extra + lines.length * leading
  const w = Math.min(width, pad + Math.max(...lines.map(s => ctx.measureText(s).width)))
  ctx.fillStyle = '#f6f8ff'
  ctx.beginPath()
  ctx.roundRect(cx - w / 2, bottom - h, w, h, compact ? 10 : 14)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(cx - 7, bottom - 1)
  ctx.lineTo(cx, bottom + 8)
  ctx.lineTo(cx + 7, bottom - 1)
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.fillStyle = '#11172c'
  lines.forEach((s, i) => ctx.fillText(s, cx, bottom - h + (compact ? 18 : 24) + leading * i, width - pad))
}

export function drawDuelist(ctx, actor, { cx, top, width, h, space, compact }) {
  ctx.save()
  const shown = drawPortrait(ctx, actor, cx, top, width, h)
  if (shown && actor.text) speech(ctx, actor.text, cx, top - 10, space - 6, top - 10, compact)
  ctx.restore()
  return shown
}
