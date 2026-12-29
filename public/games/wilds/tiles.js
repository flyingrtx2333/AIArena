import { B, names, hash, foliage, clamp } from './world.js'

export const GRASS_SIDE = names.length,
  RINGS = GRASS_SIDE + 1
export const palette = [
  '000000',
  '617e43',
  '879099',
  '78503a',
  'c6874a',
  '93918e',
  'c84c36',
  'ffe08c',
  '49753a',
  'f3d392',
  '75523e',
  '29634d',
  'df8796',
  'd99538',
  'ecf8ff',
  'ffe7bd',
  '328c91',
  '646e81',
  '414259',
  'f4e7cb',
]
export function textureId(id, side) {
  if (id === B.grass) return side === 1 ? id : side === -1 ? B.dirt : GRASS_SIDE
  if ((id === B.log || id === B.birch) && side !== 0) return RINGS
  return id
}
function pixel(id, x, y) {
  const r = hash(x, y, id),
    p = hash(x >> 1, y >> 1, id),
    g = hash(x >> 2, y >> 2, id)
  let shade = (r - 0.5) * 0.052 + (p - 0.5) * 0.069 + (g - 0.5) * 0.046
  if (id === GRASS_SIDE) {
    const edge = 5 + Math.floor(hash(x >> 1, 1) * 5 + hash(x, 1) * 3)
    id = y < edge ? B.grass : B.dirt
    if (y >= edge && y - edge < 2) shade -= 0.23
  }
  let base = palette[id]
  if (id === B.log || id === B.birch) {
    const bark = x + Math.round(1.15 * Math.sin(0.21 * y + (x >> 2)))
    shade += (hash(bark >> 1, y >> 4, id) - 0.5) * 0.36 + (hash(bark, y >> 3, id) - 0.5) * 0.23
    if (id === B.birch && hash(x >> 3, y >> 1, id) < 0.084) base = '49403d'
  } else if (id === RINGS) {
    const d = Math.max(Math.abs(x - 15.5), Math.abs(y - 15.5))
    base = d > 13 ? '75422b' : 'e7b97a'
    if (d % 4 < 1) shade -= 0.16
  } else if (id === B.wood || id === B.brick || id === B.tile || id === B.copper) {
    const wood = id === B.wood
    const row = y >> 3,
      width = wood ? 32 : 16,
      col = Math.floor((x + row * 9) / width)
    const u = (x + row * 9) % width,
      v = y % 8
    shade += (hash(col % (32 / width), row, id) - 0.5) * 0.18
    if (v === 7 || u === 0 || (!wood && (v === 6 || v === 0) && (u === 1 || u === 15))) shade -= 0.3
    else if (v === 6 || u === width - 1) shade -= 0.092
    else if (v === 0 || u === 1) shade += 0.124
    if (!wood) {
      shade += (hash(x >> 2, y >> 1, id + 71) - 0.5) * 0.067
      if (g < 0.14 && p < 0.5 && (v < 2 || v > 4)) shade -= 0.075
    }
    if (wood) {
      const grain = y + Math.round(0.93 * Math.sin(x * 0.31 + row * 1.4))
      shade += (hash(x >> 3, grain, id) - 0.5) * 0.135
      if ((u === 3 || u === 29) && v === 3) shade -= 0.34
    }
  } else if (id === B.lamp) {
    const d = Math.min(x, y, 31 - x, 31 - y)
    base = d < 2 ? '583522' : d < 4 ? 'b46623' : d < 6 ? 'ffc145' : 'fff5bd'
    if (d > 4 && Math.abs(x - 15.5) + Math.abs(y - 15.5) < 6) base = 'ffffff'
  } else if (id === B.rock || id === B.ore || id === B.basalt || id === B.dirt) {
    shade += (hash((x + ((y >> 2) % 2) * 4) >> 3, y >> 2, id) - 0.5) * 0.16
    if (g < 0.16 && p < 0.6) shade -= 0.1
    if (id === B.ore && (p > 0.76 || r < 0.05)) base = '5dffe0'
  } else if (id === B.grass) {
    shade += (hash((x + y * 2) >> 3, y >> 2, id) - 0.5) * 0.07
    if (hash(x, y >> 1, id) > 0.91) shade += y % 2 ? 0.071 : -0.075
    if (g > 0.76 && p > 0.38) base = '718b42'
  }
  const rgb = parseInt(base, 16)
  return [16, 8, 0]
    .map((s) => clamp(Math.round(((rgb >> s) & 255) * (1 + shade)), 0, 255))
    .concat(base ? 255 : 0)
}

// Each species has a dense canopy and two sprays for the outside of the crown.
// A spray grows from the lower centre of its tile, so it can be attached to
// a branch and bent at its tip without moving the base.
const species = [B.green, B.pine, B.pink, B.gold]
export const sprayTile = (id, variant) => RINGS + 1 + 2 * species.indexOf(id) + variant
const greens = [
  ['203c2c', '285637', '487739', '679739', '95b84c'],
  ['142e2c', '1d4238', '285e45', '397750', '5e975b'],
  ['512b3b', '934354', 'c46079', 'f898a9', 'ffc9ca'],
  ['623619', 'a55e1d', 'd58325', 'e9ad3d', 'f9cd5d'],
]
function crown(ctx, id, variant) {
  const dense = variant < 0,
    fir = id === B.pine
  const tile = dense ? id : sprayTile(id, variant)
  const colours = greens[species.indexOf(id)]
  let seq = 0
  const random = () => hash(++seq, id, tile + 137)
  ctx.save()
  ctx.translate((tile % 8) * 64, (tile >> 3) * 64)
  ctx.clearRect(0, 0, 64, 64)
  if (dense) ctx.scale(0.5, 0.5)
  ctx.beginPath()
  ctx.rect(0, 0, dense ? 128 : 64, dense ? 128 : 64)
  ctx.clip()
  function leaf(x, y, a, h, tone) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(a)
    const w = h * (fir ? 0.105 : 0.31)
    ctx.fillStyle = '#' + colours[tone]
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-w, -h * 0.37)
    ctx.lineTo(-w * 0.72, -h * 0.72)
    ctx.lineTo(0, -h)
    ctx.lineTo(w, -h * 0.54)
    ctx.lineTo(w * 0.64, -h * 0.22)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,240,179,.19)'
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-w, -h * 0.37)
    ctx.lineTo(0, -h * 0.95)
    ctx.fill()
    ctx.restore()
  }
  function floret(x, y) {
    ctx.fillStyle = random() < 0.57 ? '#fff4e1' : '#ffbcc5'
    for (let i = 0; i < 5; i++) {
      const a = i * 1.2566
      ctx.beginPath()
      ctx.arc(x + 1.74 * Math.sin(a), y + 1.74 * Math.cos(a), 1.57, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#e3745b'
    ctx.fillRect(x - 1, y - 1, 2, 2)
  }
  function sprig(x, y, a, len, tone) {
    const dx = Math.sin(a) * len,
      dy = -Math.cos(a) * len
    ctx.strokeStyle = fir ? '#394432' : '#65402e'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + dx, y + dy)
    ctx.stroke()
    const count = fir ? 12 : 5
    for (let k = 0; k < count; k++) {
      const f = 0.09 + (0.88 * k) / count
      for (let side of [-1, 1]) {
        const angle = a + side * (0.35 + 0.53 * (1 - f) + random() * 0.37)
        const size = (fir ? 11.6 : 9.7) * (0.81 + random() * 0.44 - 0.28 * f)
        leaf(x + dx * f, y + dy * f, angle, size, clamp(tone + Math.floor(random() * 2.6) - 1, 0, 4))
      }
    }
    leaf(x + dx, y + dy, a, 7, tone)
    if (id === B.pink && random() < 0.79) {
      floret(x + dx, y + dy)
      floret(x + dx * 0.64 - 2.7, y + dy * 0.64)
    }
  }
  if (dense) {
    for (let i = 0; i < (fir ? 43 : 46); i++)
      sprig(128 * random(), 128 * random(), 6.28 * random(), 12 + 11 * random(), Math.floor(random() * 3.99))
  } else {
    const lean = variant ? 0.16 : -0.15
    for (let i = 0; i < 7; i++) {
      const y = 58 - i * 4.65
      const a = (i === 6 ? 0 : (i % 2 ? 1 : -1) * (1.23 - i * 0.105)) + lean
      sprig(32 + (58 - y) * lean, y, a, 17 + random() * 5, 1 + Math.floor(random() * 3) + Number(i === 6))
    }
  }
  ctx.restore()
}

// Extruded gutters prevent adjacent materials bleeding into mip levels.
export function atlas() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const ctx = canvas.getContext('2d'),
    image = ctx.createImageData(512, 256)
  for (let id = 1; id <= RINGS; id++) {
    const colors = Array.from({ length: 1024 }, (_, i) => pixel(id, i % 32, i >> 5))
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++)
        image.data.set(
          colors[clamp(y - 16, 0, 31) * 32 + clamp(x - 16, 0, 31)],
          ((id >> 3) * 64 * 512 + (id % 8) * 64 + y * 512 + x) * 4,
        )
  }
  ctx.putImageData(image, 0, 0)
  // Four times the linear detail for foliage silhouettes seen up close.
  // Solid blocks retain their original pixel grid and relief map.
  const detailed = document.createElement('canvas')
  detailed.width = canvas.width * 4
  detailed.height = canvas.height * 4
  const paint = detailed.getContext('2d')
  paint.imageSmoothingEnabled = false
  paint.scale(4, 4)
  paint.drawImage(canvas, 0, 0)
  for (const id of species) for (let variant = -1; variant < 2; variant++) crown(paint, id, variant)
  return detailed
}

export function icon(source, id) {
  const canvas = document.createElement('canvas')
  canvas.width = 68
  canvas.height = 72
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = false
  for (const [side, light, ...matrix] of [
    [0, 0.87, 2, 1, 0, 2, 2, 18],
    [0, 0.63, 2, -1, 0, 2, 34, 34],
    [1, 1, 2, 1, -2, 1, 34, 2],
  ]) {
    const t = textureId(id, side)
    ctx.setTransform(...matrix)
    const scale = source.width / 512
    ctx.drawImage(
      source,
      ((t % 8) * 64 + 16) * scale,
      ((t >> 3) * 64 + 16) * scale,
      32 * scale,
      32 * scale,
      0,
      0,
      16,
      16,
    )
    ctx.fillStyle = 'rgba(0,0,0,' + (1 - light) + ')'
    ctx.fillRect(0, 0, 16, 16)
  }
  return canvas
}

// Tangent-space relief generated from the painted surface, including recessed
// mortar and grain. Alpha encodes the width of the material's specular lobe.
export function relief(surface) {
  const w = 512,
    h = 256
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d'),
    image = ctx.createImageData(w, h)
  ctx.drawImage(surface, 0, 0, w, h)
  const src = ctx.getImageData(0, 0, w, h).data
  const value = (i) => (src[4 * i] + 2 * src[4 * i + 1] + src[4 * i + 2]) / 1020
  for (let i = w; i < w * (h - 1); i++) {
    const id = (Math.floor(i / w) >> 6) * 8 + (i % w >> 6)
    const gain = foliage(id)
      ? 0.16
      : [B.brick, B.tile, B.wood, B.log, B.rock, B.basalt].includes(id)
        ? 1.17
        : 0.42
    const x = gain * (value(i - 1) - value(i + 1)),
      y = gain * (value(i - w) - value(i + w))
    const k = 127.5 / Math.sqrt(x * x + y * y + 1)
    image.data[4 * i] = 127.5 + x * k
    image.data[4 * i + 1] = 127.5 + y * k
    image.data[4 * i + 2] = 127.5 + k
    image.data[4 * i + 3] = id === B.copper ? 115 : id === B.ice ? 145 : id === B.brick ? 185 : 235
  }
  ctx.putImageData(image, 0, 0)
  return out
}
