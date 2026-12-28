import { standIn } from '../../shared/model-names.js'
import { matchModelBrand } from '../../logos.js'
import { sprite } from './art.js'
import { cast } from './cast/frames.js'

export { cast }
export const defaults = { A: 'deepseek', B: 'grok', C: 'openai', D: 'gemini' }

// Check the concrete model before the gateway or hosting provider.
export function characterFor(key, label = '') {
  const actor = standIn(key)
  if (actor && Object.hasOwn(cast, actor)) return actor
  const route = String(key || '').split('|').pop()
  for (const part of [route.split(':').pop(), route, label]) {
    const raw = String(part || '').toLowerCase().trim()
    if (Object.hasOwn(cast, raw)) return raw
    if (/^gpt\b/i.test(raw)) return 'openai'
    const brand = matchModelBrand(raw)
    if (Object.hasOwn(cast, brand)) return brand
    for (const [id, actor] of Object.entries(cast)) {
      if (/^[\u4e00-\u9fff]/.test(actor.name) && raw.includes(actor.name)) return id
    }
    if (raw.includes('阶跃')) return 'stepfun'
    if (raw.includes('月之暗面')) return 'kimi'
    if (raw.includes('深度求索')) return 'deepseek'
  }
  return ''
}

export function practiceCast(id) {
  const team = { ...defaults }
  if (!Object.hasOwn(cast, id)) return team
  const other = Object.keys(team).find(s => team[s] === id)
  if (other) team[other] = defaults.A
  team.A = id
  return team
}

const sheets = new Map()
// Reference poses 0, 6 and 13 determine the heights of the three action sheets.
const compactHeight = Math.min(...Object.values(cast).flatMap(({ frames }) =>
  [0, 6, 13].map(index => frames[index][3] / 2)))
const portraitScale = .87
const largePortrait = 160
let compact
export function sizePawns(pixels, seatPixels) {
  // The seat portraits and board share sheets. Choose once before starting either.
  compact = pixels <= compactHeight && seatPixels * portraitScale < largePortrait
}

function loadSheet(name) {
  if (!sheets.has(name)) {
    const image = new Image()
    const small = compact ?? matchMedia('(width < 900px)').matches
    const sheet = { name, image, scale: small ? .5 : 1 }
    async function decode() {
      if (sheet.scale < 1) {
        image.src = new URL('./cast/compact/' + name + '.webp', import.meta.url)
        try { await image.decode(); return } catch { sheet.scale = 1 }
      }
      image.src = new URL('./cast/' + name + '.webp', import.meta.url)
      await image.decode()
    }
    sheet.ready = decode().catch(() => null)
    sheets.set(name, sheet)
  }
  return sheets.get(name).ready
}

export function loadActor(id, full = true) {
  const entry = cast[id]
  if (!entry) return Promise.resolve()
  const base = loadSheet(entry.sheet)
  return full && !entry.single ? Promise.all([base, loadSheet(entry.sheet + '-plus'), loadSheet(entry.sheet + '-move')]) : base
}

// Every action uses independently illustrated poses, anchored at the feet.
export const actions = {
  idle: '待机', blink: '眨眼', think: '思考', alert: '惊慌',
  R: '右跑', L: '左跑', U: '背跑', D: '前跑', plant: '放泡',
  throw: '出招', guard: '防御', ko: '晕倒', cheer: '欢呼', win: '胜利',
}
export function pose(action, t = 0) {
  const stride = Math.floor(t * 8) % 2
  const step = .045 * Math.abs(Math.sin(t * Math.PI * 4))
  switch (action) {
    case 'R': case 'L': return { index: stride ? 7 : 1, flip: action === 'L', lift: step }
    case 'U': return { index: stride ? 13 : 2, lift: step }
    case 'D': return { index: stride ? 12 : 8, lift: step }
    case 'blink': return { index: 6 }
    case 'plant': return { index: t % 1.25 < .75 ? 3 : 10 }
    case 'throw': return { index: 10 }
    case 'think': return { index: t && t % 3.2 < .12 ? 6 : 11 }
    case 'alert': return { index: 9, lift: .06 * Math.max(0, Math.sin(t * 12)) }
    case 'guard': return { index: 14 }
    case 'win': return { index: 15 }
    case 'cheer': return { index: 4, lift: .14 * Math.max(0, Math.sin(t * 7)) }
    case 'ko': return { index: 5 }
    default: return { index: t && t % 3.65 < .14 ? 6 : 0 }
  }
}

export function drawActor(c, id, seat, x, feet, size, { index, flip, lift = 0 }) {
  const actor = cast[id]
  const suffix = actor?.single ? '' : index >= 12 ? '-move' : index >= 6 ? '-plus' : ''
  // Prefer the base pose until an action sheet is decoded.
  if (actor && suffix && !sheets.has(actor.sheet + suffix)) loadSheet(actor.sheet + suffix)
  let sheet = actor && sheets.get(actor.sheet + suffix)
  if (actor && !sheet?.image.naturalWidth) {
    sheet = sheets.get(actor.sheet)
    index = 0
  }
  if (!sheet?.image.naturalWidth) {
    sprite(c, seat, x, feet - size * .48, size)
    return
  }
  // Upgrade visible poses after a window resize, keeping the old pixels until decode.
  if (compact === false && sheet.scale < 1 && !sheet.full) fullSize(sheet)
  const [sx, sy, sw, sh] = actor.frames[index]
  const scale = size / actor.frames[index >= 12 ? 13 : index >= 6 ? 6 : 0][3]
  const width = sw * scale, height = sh * scale
  c.save()
  c.translate(x, feet - lift * size)
  if (flip) c.scale(-1, 1)
  const k = sheet.scale
  c.drawImage(sheet.image, sx * k, sy * k, sw * k, sh * k, -width / 2, -height, width, height)
  c.restore()
  return sheet
}

// A preview or winner fills much more of the screen than a pawn. Replace
// only its current action sheet, keeping the compact one usable during decode.
function fullSize(sheet) {
  if (!sheet.full) {
    const image = new Image()
    image.src = new URL('./cast/' + sheet.name + '.webp', import.meta.url)
    sheet.full = image.decode().then(() => {
      sheet.image = image
      sheet.scale = 1
      return true
    }, () => {
      sheet.fullFailed = true
      return false
    })
  }
  return sheet.full
}

const pending = new WeakMap()
export function portrait(canvas, id, seat, motion) {
  const c = canvas.getContext('2d')
  const size = canvas.width
  c.clearRect(0, 0, size, size)
  const sheet = drawActor(c, id, seat, size / 2, size * .98, size * portraitScale, motion)
  const prior = pending.get(canvas)
  if (prior && prior.sheet !== sheet) pending.delete(canvas)
  if (sheet?.scale !== .5 || sheet.fullFailed || size < 320 || canvas.classList.contains('actor') ||
      canvas.clientWidth * devicePixelRatio < largePortrait) return
  // The winner may be painted only once. Redraw the latest pose when ready,
  // without queueing callbacks per frame or reviving a previous character.
  if (prior?.sheet === sheet) {
    Object.assign(prior, { id, seat, motion })
    return
  }
  const frame = { sheet, id, seat, motion }
  pending.set(canvas, frame)
  fullSize(sheet).then(ready => {
    if (pending.get(canvas) !== frame) return
    pending.delete(canvas)
    if (ready && canvas.isConnected) portrait(canvas, frame.id, frame.seat, frame.motion)
  })
}
