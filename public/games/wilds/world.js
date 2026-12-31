// Coordinates refer to the lower corner of a block. Columns are contiguous.
export const R = 112,
  H = 80,
  SEA = 14,
  CHUNK = 16
export const SPAWN = { x: 0.5, y: 20, z: 11.5, yaw: 0, pitch: -0.112 }
export const B = {
  air: 0,
  grass: 1,
  rock: 2,
  log: 3,
  wood: 4,
  brick: 5,
  tile: 6,
  lamp: 7,
  green: 8,
  sand: 9,
  dirt: 10,
  pine: 11,
  pink: 12,
  gold: 13,
  ice: 14,
  chalk: 15,
  copper: 16,
  ore: 17,
  basalt: 18,
  birch: 19,
}
export const names = [
  '',
  '草地',
  '岩石',
  '原木',
  '木板',
  '砌石',
  '红瓦',
  '萤石灯',
  '树叶',
  '细沙',
  '泥土',
  '松针',
  '樱花',
  '金叶',
  '积雪',
  '白石',
  '铜瓦',
  '萤石矿',
  '玄武岩',
  '白桦木',
]
export const foliage = (id) => id === B.green || (id >= B.pine && id <= B.gold)
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
// The same light direction drives the renderer and bodily observations.
export function skyLight(hour) {
  const phase = ((hour - 6) * Math.PI) / 12
  const sunHeight = Math.sin(phase)
  const day = clamp(0.68 + sunHeight * 2.37, 0, 1)
  const direction = [
    -0.33 * Math.cos(phase) - 0.236,
    Math.max(0.092, Math.abs(sunHeight) * (0.69 + 0.43 * day)),
    -0.98 + 0.71 * sunHeight,
  ]
  return { sunHeight, day, direction }
}
export const mix = (a, b, k) => a + (b - a) * k
export const smooth = (t) => ((t = clamp(t, 0, 1)), t * t * (3 - 2 * t))
export function hash(x, z, salt = 0) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801) ^ Math.imul(salt, 2798796415)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x, z, seed) {
  const a = Math.floor(x),
    b = Math.floor(z),
    t = smooth(x - a)
  return mix(
    mix(hash(a, b, seed), hash(a + 1, b, seed), t),
    mix(hash(a, b + 1, seed), hash(a + 1, b + 1, seed), t),
    smooth(z - b),
  )
}
const peak = (x, z, w) => Math.exp(-(x * x + z * z) / (w * w))
export function elevation(x, z, seed) {
  const n = (s, i) => noise(x / s, z / s, seed + i) - 0.5
  const wide = n(29, 1),
    ridge = n(13, 2),
    fine = n(5, 3)
  const d = Math.hypot(x, z + 11)
  const alpine = smooth((d - 36) / 41)
  const coast = smooth((Math.max(Math.abs(x), Math.abs(z)) - 91) / 19)
  const hills = 19 + wide * 11 + ridge * 5 + fine * 1.8
  const crags =
    18 +
    wide * 22 +
    ridge * 10 +
    fine * 4 +
    n(2, 6) * 1.7 +
    36 * peak(x + 30, z + 81, 17) +
    41 * peak(x - 9, z + 88, 18) +
    32 * peak(x - 60, z + 64, 18) +
    32 * peak(x + 74, z - 3, 22) +
    28 * peak(x - 55, z - 62, 26)
  let y = mix(hills, crags, alpine)
  // A sheltered inlet, a channel to the sea and a narrow headland.
  const bay = Math.hypot(x * 0.84, z + 13) + ridge * 4 + fine * 1.3
  const shore = 10 + (bay - 13) * 0.72
  y = mix(Math.min(y, shore), y, smooth((bay - 24) / 9))
  const channel = Math.abs(x - 6 - 7 * Math.sin(z * 0.08) + ridge * 4)
  if (z < -18) y = mix(Math.min(y, 9 + channel * 0.69), y, smooth((channel - 8) / 15))
  const cape = Math.hypot(x + 14, (z + 26) * 0.7)
  y = Math.max(y, mix(19, 7, smooth((cape - 4) / 8)) + fine)
  y += 12 * peak(x - 33, z + 19, 11) + 14 * peak(x + 37, z + 12, 10)
  y = mix(20, y, smooth((Math.hypot(x, z - 15) - 6) / 9))
  return clamp(Math.round(mix(y, 7, coast)), 5, H - 13)
}
const W = R * 2
export const inside = (x, y, z) => x >= -R && z >= -R && x < R && z < R && y >= 0 && y < H
export const index = (x, y, z) => ((x + R) * W + z + R) * H + y
export const chunk = (x) => Math.floor(x / CHUNK)
export class World {
  constructor(seed, edits = [], natural = false) {
    this.seed = seed
    this.cells = new Uint8Array(W * W * H)
    this.tops = new Uint8Array(W * W)
    this.ground = new Uint8Array(W * W)
    this.changes = new Map()
    this.lamps = new Set()
    this.dirty = new Set()
    this.generate(natural)
    for (const [i, b] of edits) {
      if (
        Number.isInteger(i) &&
        i >= 0 &&
        i < this.cells.length &&
        i % H &&
        Number.isInteger(b) &&
        names[b] != null
      ) {
        this.cells[i] = b
        this.changes.set(i, b)
      }
    }
    for (let i = 0; i < this.tops.length; i++) {
      this.scan(i)
      for (let y = 0; y < this.tops[i]; y++) if (this.cells[i * H + y] === B.lamp) this.lamps.add(i * H + y)
    }
  }
  get(x, y, z) {
    return inside(x, y, z) ? this.cells[index(x, y, z)] : 0
  }
  top(x, z) {
    return inside(x, 0, z) ? this.tops[index(x, 0, z) / H] : 0
  }
  base(x, z) {
    return inside(x, 0, z) ? this.ground[index(x, 0, z) / H] : 0
  }
  wet(x, y, z) {
    return y < SEA - 0.23 && this.base(Math.floor(x), Math.floor(z)) < SEA
  }
  scan(i) {
    let y = H
    while (y && !this.cells[i * H + y - 1]) y--
    this.tops[i] = y
  }
  set(x, y, z, b) {
    if (!inside(x, y, z) || y === 0 || this.get(x, y, z) === b) return false
    const i = index(x, y, z)
    this.cells[i] = b
    this.changes.set(i, b)
    if (b === B.lamp) this.lamps.add(i)
    else this.lamps.delete(i)
    this.scan(Math.floor(i / H))
    this.markDirty(x, z)
    return true
  }
  markDirty(x, z) {
    // AO also samples diagonals on the neighboring chunk.
    for (let a = chunk(x - 1); a <= chunk(x + 1); a++)
      for (let c = chunk(z - 1); c <= chunk(z + 1); c++)
        if (inside(a * CHUNK, 0, c * CHUNK)) this.dirty.add(a + ',' + c)
  }
  generate(natural) {
    const seed = this.seed
    const put = (x, y, z, b) => {
      if (inside(x, y, z)) this.cells[index(x, y, z)] = b
    }
    for (let x = -R; x < R; x++)
      for (let z = -R; z < R; z++) {
        const h = elevation(x, z, seed)
        const i = index(x, 0, z)
        this.ground[i / H] = h
        const t = hash(x, z, seed)
        const cover =
          h <= SEA || (h === SEA + 1 && t < 0.74)
            ? B.sand
            : h > 37 + t * 4
              ? B.ice
              : h > 29 + t * 6
                ? B.rock
                : B.grass
        this.cells.fill(B.rock, i, i + h)
        this.cells[i] = B.basalt
        this.cells[i + h - 1] = cover
        if (cover === B.grass || cover === B.sand)
          this.cells.fill(cover === B.sand ? B.sand : B.dirt, i + h - 3, i + h - 1)
        // Winding caves with occasional openings where a hillside cuts the tunnel.
        const a = Math.sin(x * 0.16 + Math.sin(z * 0.19) * 1.2) + Math.cos(z * 0.21)
        const floor = Math.round(6 + 3 * Math.sin(z * 0.17) + 2 * Math.sin(x * 0.12))
        if (Math.abs(a) < 0.39 && (h > 16 || floor < 7))
          this.cells.fill(
            0,
            i + Math.max(1, floor),
            i + Math.min(h - 1, floor + 3 + Math.floor((0.4 - Math.abs(a)) * 5)),
          )
        for (let y = 2; y < h - 3; y++)
          if (this.cells[i + y] && hash(x + y * 371, z, seed + 8) < 0.033) this.cells[i + y] = B.ore
      }
    const tree = (x, z, leaf) => {
      const y = this.base(x, z),
        fir = leaf === B.pine
      if (this.get(x, y - 1, z) !== B.grass || this.get(x, y, z)) return
      const h = (fir ? 7 : 4) + Math.floor(hash(x, z, seed + 7) * 3)
      for (let j = 0; j < h; j++) put(x, y + j, z, leaf === B.gold ? B.birch : B.log)
      for (let j = fir ? 2 : h - 2; j <= h + 1; j++) {
        const r = fir
          ? j === h + 1
            ? 0
            : j >= h - 2
              ? 1
              : j % 2 === 0
                ? 2
                : 1
          : j === h + 1
            ? 1
            : j === h
              ? 2
              : 3
        for (let a = -r; a <= r; a++)
          for (let b = -r; b <= r; b++) {
            if (
              a * a + b * b > r * r + 0.6 + hash(x + a, z + b, seed + j) * 2 ||
              this.get(x + a, y + j, z + b)
            )
              continue
            if (r > 1 && a * a + b * b >= 4 && hash(x + a, z + b, j) < 0.17) continue
            put(x + a, y + j, z + b, leaf)
          }
      }
    }
    for (let x = -R + 4; x < R - 4; x++)
      for (let z = -R + 4; z < R - 4; z++) {
        if (Math.hypot(x, z - 15) < 12 || Math.hypot(x + 14, z + 26) < 8 || Math.hypot(x - 17, z + 30) < 8)
          continue
        const dense = noise(x / 18, z / 18, seed + 6)
        if (hash(x, z, seed + 52) > 0.009 + dense * 0.054) continue
        const t = hash(x, z, seed + 9)
        tree(x, z, this.base(x, z) > 21 || t < 0.54 ? B.pine : t < 0.7 ? B.green : t < 0.86 ? B.gold : B.pink)
      }
    if (natural) return
    tree(6, 8, B.pink)
    tree(-8, 10, B.pine)
    tree(-10, 13, B.pine)
    tree(10, 16, B.green)
    // The striped lantern tower is built from the same editable blocks.
    for (let y = 13; y <= 38; y++) {
      const r = y < 20 || y === 32 || y === 36 ? 3 : y === 38 ? 0 : y === 37 ? 1 : 2
      for (let x = -r; x <= r; x++)
        for (let z = -r; z <= r; z++) {
          if (x * x + z * z > r * r + 1) continue
          let b =
            y < 20
              ? B.brick
              : y >= 36
                ? B.copper
                : y > 32
                  ? B.lamp
                  : y === 32
                    ? B.basalt
                    : (y >= 23 && y <= 24) || (y >= 28 && y <= 29)
                      ? B.tile
                      : B.chalk
          if (y > 32 && y < 36 && Math.abs(x) + Math.abs(z) === 3) b = B.basalt
          if ((y === 26 || y === 30) && (x === 0 || z === 0)) b = B.basalt
          put(x - 14, y, z - 26, b)
        }
    }
    for (let z = -22; z < -13; z++)
      for (let x = -15; x <= -13; x++) {
        put(x, 15, z, B.wood)
        if (z % 4 === 0 && x !== -14) for (let y = 10; y <= 16; y++) put(x, y, z, B.log)
      }
    for (const [x, z] of [
      [17, -30],
      [24, -36],
    ]) {
      const y = Math.max(SEA + 1, this.base(x, z))
      for (const [a, j, b, id] of cottage()) {
        if (j === 0) for (let v = y - 5; v < y; v++) put(x + a, v, z + b, B.brick)
        put(x + a, y + j, z + b, id)
      }
    }
  }
}

// Local +z is the front door.
export function cottage() {
  const blocks = []
  for (let z = -2; z <= 2; z++)
    for (let x = -2; x <= 2; x++) {
      blocks.push([x, 0, z, B.wood])
      for (let y = 1; y <= 3; y++) {
        if (Math.max(Math.abs(x), Math.abs(z)) < 2 || (x === 0 && z === 2 && y < 3)) continue
        if (y === 2 && ((z === 0 && Math.abs(x) === 2) || (x === 0 && z === -2))) continue
        blocks.push([x, y, z, Math.abs(x) === 2 && Math.abs(z) === 2 ? B.log : B.wood])
      }
    }
  for (let x = -3; x <= 3; x++) {
    const h = 6 - Math.abs(x)
    for (const z of [-2, 2])
      for (let y = 4; y < h; y++) blocks.push([x, y, z, x === 0 && y === 4 ? B.lamp : B.wood])
    for (let z = -3; z <= 3; z++) blocks.push([x, h, z, B.tile])
  }
  return blocks.sort((a, b) => a[1] - b[1])
}
