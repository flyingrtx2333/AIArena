import { matchModelBrand } from '/logos.js'

// Portrait sheets in reading order: idle, thinking, cheering, attacking, hit, defeated.
// The lower row is offset slightly from the upper one on each sheet.
const portraits = {
  deepseek: { color: '#70baff', cuts: [[0, 419, 831, 1254], [0, 442, 834, 1254]] },
  claude: { color: '#ffa965', cuts: [[0, 432, 831, 1254], [0, 432, 840, 1254]] },
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

export function duelCast(seats, models, labels) {
  if (seats.length !== 2) return []
  const local = seats.every(s => models[s] === 'local')
  return seats.map((s, i) => {
    const key = models[s]
    const name = local ? ['deepseek', 'claude'][i] : matchModelBrand(key) || matchModelBrand(labels[key])
    const actor = portraits[name]
    if (!actor) return null
    if (!actor.image) {
      actor.image = new Image()
      actor.image.src = new URL('./' + name + '.webp', import.meta.url).href
    }
    return { ...actor, flip: (name === 'deepseek') !== (i === 0) }
  })
}

export function reaction(state, seat, thinking) {
  const player = state.players[seat]
  if (state.winner) return state.winner === seat ? 2 : 5
  if (!player.alive) return 5
  if (state.events?.some(e => e.type === 'garbage_in' && e.seat === seat)) return 4
  const clear = state.events?.find(e => e.type === 'clear' && e.seat === seat)
  if (clear) return clear.garbage && clear.target ? 3 : 2
  if (thinking) return 1
  if (player.garbage_pending > 0 || player.board.slice(0, 4).some(row => row.some(Boolean))) return 4
  return player.taunt ? 3 : 0
}

function speech(ctx, text, cx, bottom, width) {
  ctx.font = '600 14px "PingFang SC", sans-serif'
  const lines = []
  let line = ''
  for (const ch of text.replace(/\s+/g, ' ')) {
    if (ctx.measureText(line + ch).width > width - 26) {
      lines.push(line)
      line = ''
    }
    line += ch
  }
  lines.push(line)
  const h = 18 + lines.length * 20
  const w = Math.min(width, 26 + Math.max(...lines.map(s => ctx.measureText(s).width)))
  ctx.fillStyle = '#f6f8ff'
  ctx.beginPath()
  ctx.roundRect(cx - w / 2, bottom - h, w, h, 14)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(cx - 7, bottom - 1)
  ctx.lineTo(cx, bottom + 8)
  ctx.lineTo(cx + 7, bottom - 1)
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.fillStyle = '#11172c'
  lines.forEach((s, i) => ctx.fillText(s, cx, bottom - h + 24 + 20 * i))
}

export function drawDuelist(ctx, actor, pose, text, cx, cy, space, height, now, progress) {
  if (!actor.image.naturalWidth || space < 98) return false
  const t = reduced.matches ? 0 : now / 1000
  const beat = reduced.matches ? 0 : Math.sin(Math.PI * Math.max(0, (progress - 0.55) / 0.45))
  const width = Math.min(space - 8, height * 0.44, 340)
  const h = width * 1.46
  const top = Math.max(122, cy - h / 2) + 3 * Math.sin(t * 2 + cx / 120) +
    (pose === 2 || pose === 3 ? -13 : pose === 5 ? 9 : -2) * beat
  const row = Math.floor(pose / 3)
  const x = actor.cuts[row][pose % 3]
  const sw = actor.cuts[row][pose % 3 + 1] - x
  ctx.save()
  const light = ctx.createRadialGradient(cx, cy, 0, cx, cy, width * 0.84)
  light.addColorStop(0, actor.color + '52')
  light.addColorStop(1, actor.color + '00')
  ctx.fillStyle = light
  ctx.fillRect(cx - width, cy - width, width * 2, width * 2)
  ctx.save()
  ctx.translate(cx + (pose === 4 ? 5 * beat * Math.sin(progress * 34) : 0), top)
  if (actor.flip) ctx.scale(-1, 1)
  ctx.drawImage(actor.image, x + 1, row * 627 + 1, sw - 2, 624, -width / 2, 0, width, h)
  ctx.restore()
  if (text) speech(ctx, text, cx, top - 14, space - 6)
  ctx.restore()
  return true
}
