import { pose, joint } from './pose.js'
import { clamp } from './engine.js'

const loaded = new Map()
const base = '/games/tetris/actors/'
// The costume sheet follows the roster art order. Equipment styles are indexed
// independently so gloves and boots can pick up different colors in the outfit.
const kit = {
  openai: [0, 0, 0],
  gemini: [1, 1, 1],
  zhipu: [2, 2, 2],
  deepseek: [3, 2, 4],
  claude: [4, 3, 3],
  qwen: [5, 1, 1],
  hunyuan: [6, 5, 5],
  kimi: [7, 2, 2],
  grok: [8, 4, 4],
  doubao: [9, 4, 4],
  nvidia: [10, 4, 4],
  meta: [11, 2, 0],
  minimax: [12, 4, 0],
  mistral: [13, 3, 3],
  stepfun: [14, 4, 1],
  yi: [15, 4, 3],
  baichuan: [16, 0, 0],
  cohere: [17, 3, 5],
}
const sleeves = [194, 444, 701, 960, 1222, 1476]
const boots = [76, 323, 580, 838, 1099, 1355]
const collars = [
  134, 390, 647, 903, 1159, 1416, 134, 390, 648, 905, 1158, 1416, 133, 390, 645, 903, 1159, 1416,
]
const seam = [0, 258, 517, 786, 1041, 1297, 1536]
const rows = [0, 343, 674, 1024]

async function texture(src) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}
let wardrobe
async function loadSheets() {
  const [list, cloth, gear] = await Promise.all([
    fetch(base + 'cast.json').then((r) => r.json()),
    texture('/games/strike/costumes.webp'),
    texture('/games/strike/gear.webp'),
  ])
  // Shade the limbs behind the torso just once per sheet, keeping their edge alpha.
  const shadow = document.createElement('canvas')
  shadow.width = gear.naturalWidth
  shadow.height = gear.naturalHeight
  const c = shadow.getContext('2d')
  c.drawImage(gear, 0, 0)
  c.globalCompositeOperation = 'source-atop'
  c.fillStyle = 'rgba(28, 16, 59, 0.26)'
  c.fillRect(0, 0, shadow.width, shadow.height)
  return { list, cloth, gear, shadow }
}
export async function loadActor(id) {
  if (!loaded.has(id)) {
    wardrobe ??= loadSheets().catch((error) => {
      wardrobe = null
      throw error
    })
    loaded.set(
      id,
      Promise.all([texture(base + id + '.webp'), wardrobe])
        .then(([image, sheets]) => {
          const meta = sheets.list.find((e) => e.key === id)
          const [head, body, back] = meta.bind || [
            id === 'openai' ? [461, 520, 0.451, 830] : [515, 499, 0.498, 830],
            [1124, 26, 27, 454, 1],
            [1135, 461, 0.97, 1.11, -38],
          ]
          const [outfit, leg, arm] = kit[id]
          return {
            image,
            head,
            body,
            back,
            noBack: meta.noBack,
            sheets,
            outfit,
            leg: boots[leg],
            arm: sleeves[arm],
          }
        })
        .catch((error) => {
          loaded.delete(id)
          throw error
        }),
    )
  }
  return loaded.get(id)
}
export function portrait(c, atlas, x, y, w, flip = false) {
  const {
    image,
    head: [ox, oy, scale, end],
  } = atlas
  const k = ((w / 700) * scale) / 0.47
  c.save()
  c.translate(x, y)
  c.scale(flip ? -k : k, k)
  c.drawImage(image, 0, 0, end, 1024, -ox, -oy + 155, end, 1024)
  c.restore()
}

// Oriented local frames for one link of a limb. A round end fits inside the
// adjoining cuff at full extension and when the joint closes up.
function frame(c, a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  c.save()
  c.translate(...a)
  c.rotate(Math.atan2(-dx, dy))
  return Math.hypot(dx, dy)
}
function segment(c, tex, mid, span, begin, end, top, bottom, xscale, length, cap) {
  const yscale = Math.max(0.1, length) / (end - begin)
  c.save()
  c.scale(xscale, yscale)
  const y = top - begin,
    h = bottom - top
  if (cap) {
    c.beginPath()
    const r = cap / xscale
    c.rect(-span, y, span * 2, end - top + 1)
    c.moveTo(r, end - begin)
    c.ellipse(0, end - begin, r, cap / yscale, 0, 0, Math.PI * 2)
    c.clip()
  }
  c.drawImage(tex, mid - span, top, span * 2, h, -span, y, span * 2, h)
  c.restore()
}
function leg(c, s, i, atlas) {
  const tex = i ? atlas.sheets.gear : atlas.sheets.shadow
  const mid = atlas.leg
  const hip = [s.x + (i ? 9 : -9), 2 - s.h]
  const ankle = s.feet.slice(i * 2, i * 2 + 2)
  const reach = Math.hypot(ankle[0] - hip[0], ankle[1] - hip[1])
  const extending = i && ankle[0] - hip[0] > 83
  const stance = i ? 58 : clamp(reach * 0.51, 52, 58)
  const straighten = extending ? clamp((ankle[0] - hip[0] - 83) / 21, 0, 1) : 0
  const length = stance + (clamp(reach * 0.502, 49, 61) - stance) * straighten
  const [knee, boot] = joint(hip, ankle, length, -1)
  // In a deep lunge the trailing thigh turns toward the camera and foreshortens.
  if (!s.spin) knee[1] = Math.min(-6.2, knee[1])
  // Lower leg first, with the thigh overlapping the knee instead of a hinge.
  const shin = frame(c, knee, boot)
  segment(c, tex, mid, 57, 423, 851, 418, 900, 0.187, shin, 5.5)
  c.restore()
  const thigh = frame(c, hip, knee)
  segment(c, tex, mid, 62, 135, 423, 72, 468, 0.183, thigh, 6.25)
  c.restore()
  c.save()
  c.translate(...boot)
  c.rotate(s.ankle[i])
  c.drawImage(tex, mid - 49, 843, 179, 109, -49 * 0.168, -8 * 0.169, 179 * 0.168, 109 * 0.169)
  c.restore()
}
function arm(c, s, i, atlas, shoulder) {
  const tex = i ? atlas.sheets.shadow : atlas.sheets.gear,
    mid = atlas.arm
  const target = [s.x + s.arm[i * 2], s.arm[2 * i + 1] - s.h]
  const dx = target[0] - shoulder[0]
  // A flexed elbow stays below the forearm; on the backswing it trails the shoulder.
  const dy = target[1] - shoulder[1]
  const [elbow, wrist] = joint(shoulder, target, 36.5, 1)
  // Keep the elbow below the hand when it passes the shoulder in projection.
  if (dx < 10) {
    const weight = clamp((10 - dx) / 15, 0, 1)
    elbow[0] += weight * (shoulder[0] + Math.min(-15, dx * 0.46) - elbow[0])
    elbow[1] += weight * (shoulder[1] + clamp(dy * 0.52 + 21, -12, 35) - elbow[1])
  }
  const lower = frame(c, elbow, wrist)
  segment(c, tex, mid, 56, 337, 562, 334, 662, 0.177, lower, 0)
  c.restore()
  const upper = frame(c, shoulder, elbow)
  segment(c, tex, mid, 55, 136, 337, 83, 384, 0.163, upper, 5.6)
  c.restore()
}
function costume(c, atlas, s, p, time) {
  const index = atlas.outfit,
    col = index % 6,
    row = Math.floor(index / 6)
  const left = seam[col],
    w = seam[col + 1] - left,
    top = rows[row],
    h = rows[row + 1] - top
  const cx = collars[index],
    belt = [196, 534, 870][row]
  const turn = 0.93 + 0.07 * Math.abs(s.depth)
  const flow = Math.sin(time * 4.8 + p.i) * 0.015 + p.vx * p.face * 0.008
  c.save()
  c.translate(s.x + Math.sin(s.tilt) * 14, -s.h - Math.cos(s.tilt) * 14)
  c.scale(turn, 1)
  const z = 0.297
  // A single piece from neckline to hem keeps the waist seam closed on a twist.
  c.rotate(s.tilt * 0.93 + flow * 0.7)
  if ([1, 5, 10, 12, 14, 15].includes(index)) {
    // Cut the painted cap sleeve back to its armhole. The animated sleeve occupies it.
    c.beginPath()
    c.moveTo(-12, -65)
    c.lineTo(48, -65)
    c.lineTo(48, 50)
    c.lineTo(-48, 50)
    c.lineTo(-48, 4)
    c.lineTo(-11, -1)
    c.lineTo(-9, -16)
    c.lineTo(-13, -32)
    c.lineTo(-12, -65)
    c.clip()
  }
  c.drawImage(atlas.sheets.cloth, left, top, w, h, (left - cx) * z, (top - belt) * z, w * z, h * z)
  c.restore()
}
function hair(c, p, s, neck, t) {
  const { image, head, body, back, noBack } = p.atlas
  if (noBack) return
  const [hx, hy, sx, sy, dx, top = -151] = back
  const end = body[3],
    start = head[3]
  const lean = 0.17 + 0.065 * Math.sin(t * 4 + p.i) + clamp(p.vx * p.face * 0.035, -0.12, 0.44)
  c.save()
  c.translate(...neck)
  c.rotate(lean + s.tilt * 0.57)
  c.scale(0.145 * sx, 0.154 * sy)
  c.drawImage(
    image,
    start,
    end,
    1536 - start,
    1024 - end,
    start - hx + dx,
    end - hy + top,
    1536 - start,
    1024 - end,
  )
  c.restore()
}
function head(c, atlas, s, neck, time) {
  const {
    image,
    head: [ox, oy, scale, end],
  } = atlas
  c.save()
  c.translate(neck[0] + 1, neck[1] - 5.2)
  c.rotate(s.tilt * 0.43 + s.look + Math.sin(time * 4) * 0.026)
  const f = 0.163 * scale
  c.scale(s.depth < 0 ? -f : f, f)
  c.drawImage(image, 0, 0, end, 1024, -ox, -oy, end, 1024)
  c.restore()
}

export function actor(c, p, time, outcome = null) {
  if (!p.atlas) return
  const s = pose(p, time, outcome),
    rig = p.atlas
  const lean = Math.sin(s.tilt),
    up = Math.cos(s.tilt)
  const neck = [s.x + lean * 66, -s.h - up * 66]
  const shoulders = [-1, 1].map((side, i) => {
    const extension = clamp((s.arm[2 * i] - 66) / 43, 0, 1)
    const x = side * 11 * s.depth
    return [
      s.x + lean * 49 + x * up + extension * (i ? 4 : 5),
      -s.h - up * 51 + x * lean * 0.57 + extension * 3,
    ]
  })
  c.save()
  c.scale(p.face, 1)
  c.imageSmoothingQuality = 'high'
  if (s.spin) {
    c.beginPath()
    c.rect(-340, -500, 680, 506 + p.y)
    c.clip()
    c.translate(s.x, -s.h)
    c.rotate(s.spin)
    c.translate(-s.x, s.h)
  }
  hair(c, p, s, neck, time)
  arm(c, s, 1, rig, shoulders[1])
  leg(c, s, 0, rig)
  leg(c, s, 1, rig)
  costume(c, rig, s, p, time)
  head(c, rig, s, neck, time)
  arm(c, s, 0, rig, shoulders[0])
  c.restore()
}
