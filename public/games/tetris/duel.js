import { matchModelBrand } from '/logos.js'

// Portrait sheets in reading order: idle, thinking, cheering, attacking, hit, defeated.
// Boundaries between columns on the 1254px sheets vary with hair and gestures.
function sheet(color, a = 418, b = 836, c = 418, d = 836) {
  return { color, cuts: [[0, a, b, 1254], [0, c, d, 1254]] }
}

const portraits = {
  deepseek: sheet('#70baff', 419, 831, 442, 834),
  claude: sheet('#ffa965', 432, 831, 432, 840),
  doubao: sheet('#ff6759', 418, 836, 445),
  qwen: sheet('#a783ff'),
  gemini: sheet('#ac9dff', 418, 832, 445, 837),
  openai: sheet('#e5dcff'),
  minimax: sheet('#ff719f'),
  grok: sheet('#ffb064', 418, 836, 428),
  hunyuan: sheet('#54e9bb'),
  nvidia: sheet('#a5e348', 418, 836, 430),
  meta: sheet('#629eff', 418, 836, 440),
  mistral: sheet('#ff9035', 418, 836, 448),
  kimi: sheet('#7697ff', 418, 836, 430),
  baichuan: sheet('#46cfcc'),
  yi: sheet('#ef9b73', 418, 836, 461, 851),
  stepfun: sheet('#9790ff', 418, 836, 460),
  zhipu: sheet('#62c2ff', 418, 836, 418, 840),
  // The raised elbow and the next portrait's curls overlap horizontally.
  cohere: { ...sheet('#65e3c7', 418, 836, 418), elbow: true },
}

function portraitName(key) {
  const id = String(key || '').split('|').pop().trim().toLowerCase()
  if (Object.hasOwn(portraits, id)) return id
  if (/^(gpt|chatgpt)\b/.test(id)) return 'openai'
  return matchModelBrand(id)
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

export function duelCast(seats, models, labels) {
  if (seats.length !== 2) return []
  const local = seats.every(s => models[s] === 'local')
  return seats.map((s, i) => {
    const key = models[s]
    const name = local ? ['deepseek', 'claude'][i] : portraitName(key) || portraitName(labels[key])
    const actor = portraits[name]
    if (!actor) return null
    if (!actor.image) {
      actor.image = new Image()
      actor.image.src = new URL('./' + name + '.webp', import.meta.url).href
    }
    return { ...actor, flip: (name === 'claude') !== (i === 1) }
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
  const maxLines = Math.max(1, Math.floor((bottom - 20) / 20))
  if (lines.length > maxLines) {
    lines.length = maxLines
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'
  }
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
  const top = Math.max(text ? 122 : 0, cy - h / 2) + 3 * Math.sin(t * 2 + cx / 120) +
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
  if (actor.elbow && (pose === 3 || pose === 4)) {
    ctx.scale(width / 448, h / 627)
    ctx.translate(-x - sw / 2, -627)
    const edge = pose === 3 ? 0 : 836
    ctx.beginPath()
    ctx.moveTo(edge, 627)
    ctx.lineTo(418, 627)
    ctx.lineTo(418, 990)
    ctx.lineTo(444, 1036)
    ctx.lineTo(444, 1254)
    ctx.lineTo(edge, 1254)
    ctx.clip()
    ctx.drawImage(actor.image, 0, 0)
  } else {
    ctx.drawImage(actor.image, x + 1, row * 627 + 1, sw - 2, 624, -width / 2, 0, width, h)
  }
  ctx.restore()
  if (text) speech(ctx, text, cx, top - 14, space - 6)
  ctx.restore()
  return true
}
