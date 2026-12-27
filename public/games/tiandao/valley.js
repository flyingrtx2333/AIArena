import * as T from '/three.module.min.js'
import { Model, random, TAU } from './sculpt.js'
import { wind } from './wind.js'
import { finish, inlay, garden, glow, atmosphere } from './surface.js'

// The gate, the two hermitages and the village share a connected mountain pass.
export const islands = {
  天门: [0, 3.36, -13, 4],
  藏剑峰: [-11.7, 1.12, -2.8, 3.9],
  碧灵潭: [11.7, 1.12, -2.8, 3.9],
  丹霞谷: [-4.25, 0, 9.6, 2.85],
  云中坊: [4.25, 0, 9.6, 2.85],
}
const { cos, sin, PI } = Math
const warm = 0xc78f50,
  stone = 0xc0c2c7,
  brass = 0xe6b96a,
  black = 0x333439,
  red = 0x73251d,
  ivory = 0xf6e3be
function cliff(m, rng, x, y, z, r, depth = 27) {
  const start = m.vertices.length / 3,
    n = 16
  const edge = Array.from({ length: n }, () => rng() * 0.44 + 0.71)
  for (let j = 0; j <= 9; j++) {
    const t = j / 9
    for (let i = 0; i < n; i++) {
      const a = (i * TAU) / n
      const size = j === 9 ? 0.02 : r * (1.41 - t * 0.52) * edge[i] * (0.91 + 0.19 * rng())
      const u = x + size * cos(a) + r * 0.26 * (1 - t),
        v = z + size * sin(a)
      const h = y - (j === 9 ? 0 : ((8 - j) * depth) / 8 + rng() * 0.93)
      m.vertex(u, h, v, new T.Color(j === 9 ? 0x899278 : 0xb6b8b9).multiplyScalar(0.52 + 0.58 * rng()))
      if (j === 0) continue
      const p = start + (j - 1) * n + i,
        q = p - i + ((i + 1) % n)
      m.indices.push(p, p + n, q, q, p + n, q + n)
    }
  }
}
function balustrade(m, x, y, z, u, v, w, count) {
  for (let i = 0; i <= count; i++) {
    const t = i / count,
      a = x + (u - x) * t,
      b = y + (v - y) * t,
      c = z + (w - z) * t
    m.box(stone, a, b + 0.43, c, 0.185, 1.03, 0.185)
    for (const h of [0.09, 0.82]) m.box(ivory, a, b + h, c, 0.256, 0.126, 0.256)
    m.cone(stone, a, b + 1.02, c, 0.012, 0.167, 0.28, 6)
  }
  for (const h of [0.21, 0.67]) m.bar(stone, [x, y + h, z], [u, v + h, w], 0.081, 0.081, 4)
}
function roof(m, x, y, z, w, d, h) {
  for (const side of [-1, 1])
    for (const [r, b, flip] of [
      [w, d, false],
      [d, w, true],
    ]) {
      const p = (i, t) => {
        const u = i * r * (1 - (flip ? 1 : d / w) * t),
          v = side * (b - d * t)
        const lift = h * (t * t + 0.29 * t + (0.31 + 0.15 * t) * i ** 6)
        return [x + (flip ? v : u), y + lift, z + (flip ? u : v)]
      }
      const n = w > 4 ? 22 : 5
      for (let i = -n; i < n; i++)
        for (let j = 0; j < 4; j++) {
          const a = p(i / n, j / 4),
            b = p((i + 1) / n, j / 4),
            c = p((i + 1) / n, (j + 1) / 4),
            e = p(i / n, (j + 1) / 4)
          m.face(a, b, c, e, i % 2 ? 0x212429 : 0x343539)
          if (w > 3 && !j) m.bar(warm, a, b, 0.044)
          if (w > 3 && (i === -n || i === n - 1)) m.bar(warm, i === -n ? a : b, i === -n ? e : c, 0.058)
        }
    }
  m.box(black, x, y - 0.11, z, w * 1.65, 0.26, d * 1.55)
  m.box(red, x, y - 0.33, z, w * 1.48, 0.24, d * 1.35)
  m.bar(warm, [x - w + d, y + 1.28 * h, z], [x + w - d, y + 1.28 * h, z], 0.08)
  for (const side of [-1, 1]) {
    const a = x + side * (w - d)
    m.bar(brass, [a, y + 1.28 * h, z], [a + side * 0.63, y + 1.83 * h, z], 0.111, 0.013)
    for (let j = 1; j <= (w > 4 ? 6 : 0); j++)
      for (const sign of [-1, 1]) {
        const t = j / 19
        m.cone(
          warm,
          x + side * (w - d * t),
          y + h * (t * t + 0.47 + 0.44 * t),
          z + sign * d * (1 - t),
          0.008,
          0.071,
          0.19,
          6,
        )
      }
  }
}
function tower(m, x, y, z, w, n) {
  for (let i = 0; i < n; i++) {
    const b = w * (1 - (0.49 * i) / n),
      h = b * 0.82
    m.box(red, x, y + h * 0.45, z, b * 1.13, h, b * 1.13)
    for (const s of [-1, 1]) {
      m.box(0xdfac65, x, y + h * 0.48, z + s * 0.574 * b, b, h * 0.47, 0.04)
      for (let j = -4; j <= 4; j++) m.box(black, x + b * j * 0.124, y + h * 0.5, z + s * 0.591 * b, 0.04, h, 0.06)
    }
    roof(m, x, y + h, z, b, b * 0.89, b * 0.36)
    y += h + b * 0.27
  }
  m.cone(warm, x, y + w * 0.6, z, 0.015, w * 0.096, w * 1.11)
}

function palace(scene, m, stonework, lit) {
  const y = 3.36,
    z = -18.55
  for (const side of [-1, 1]) {
    for (const k of [0, 1]) {
      const x = side * (4.42 + k * 2.72)
      const h = k ? 5.85 : 9.22
      for (const dz of [0, -2.15]) {
        const w = z + dz
        m.cone(red, x, y + h * 0.5, w, 0.29, 0.41, h, 16)
        stonework.box(stone, x, y + 0.43, w, 1.31, 0.86, 1.31)
        for (const b of [0.83, 1.17, h - 1, h - 0.61]) m.cone(warm, x, y + b, w, 0.487, 0.497, 0.165)
        for (let j = 0; j < 4; j++) {
          m.box(j % 2 ? red : brass, x, y + h - 1.23 + j * 0.25, w, 1.04 + j * 0.29, 0.22, 1.07 + j * 0.24)
          m.bar(red, [x, y + h - 2 + j * 0.19, w], [x + side * (1.49 + j * 0.19), y + h, w], 0.116)
        }
      }
      const u = x - side * 0.94
      m.bar(warm, [u, y + h - 2, z + 0.3], [u, y + h, z + 0.3], 0.018)
      lit.sphere(0xffb555, u, y + h - 1.98, z + 0.3, 0.22, 0.49, 0.22)
      glow(scene, u, y + h - 1.98, z + 0.46, 2)
      if (k) roof(m, side * 7, y + h, z - 1.17, 3.36, 2.22, 1.28)
    }
    tower(m, side * 12.5, y + 0.27, z - 4, 3.2, 4)
  }
  roof(m, 0, y + 9.16, z - 1.13, 7.36, 3.04, 2.34)
  roof(m, 0, y + 11, z - 1.13, 5.77, 2.69, 1.93)
  m.box(red, 0, y + 9.88, z - 1, 8.06, 2.2, 3.78)
  m.box(black, 0, y + 8.46, z + 1, 3.4, 1.22, 0.33)
  for (let i = -1; i <= 1; i++) m.box(brass, i * 0.8, y + 8.46, z + 1.2, 0.38, 0.38, 0.05, [0, 0, 0.785])
  const dial = new Model(),
    runes = new Model()
  for (const r of [3.16, 3.37, 3.61, 3.99, 4.08]) {
    dial.ring(brass, 0, 0, 0, r, r === 3.61 ? 0.115 : 0.041, [0, 0, 0], 120)
    runes.ring(0xffd879, 0, 0, 0.133, r, 0.017, [0, 0, 0], 120)
  }
  for (let i = 0; i < 120; i++) {
    const a = (TAU * i) / 120
    const k = i % 10 === 0
    runes.box(0xffda93, 3.82 * cos(a), 3.82 * sin(a), 0.11, k ? 0.61 : 0.142, k ? 0.1 : 0.033, 0.075, [0, 0, a])
    if (k) dial.box(warm, 3.62 * cos(a), 3.62 * sin(a), 0.08, 0.48, 0.48, 0.17, [0, 0, a + 0.785])
  }
  const wheel = dial.mesh(scene),
    writing = runes.mesh(scene, 'light')
  wheel.position.set(0, y + 4.18, z + 0.66)
  writing.position.copy(wheel.position)
  const sun = glow(scene, 0, y + 4.22, z, 13, 0xffae4b, 1.04)
  const star = glow(scene, 0, y + 4.22, z, 4.8, 0xffe4bb, 1.6)
  for (let i = 0; i < 7; i++) stonework.box(stone, 0, y + i * 0.158 - 0.08, z + 0.25 - i * 0.43, 8.67, 0.17, 2.97)
  return (t) => {
    wheel.rotation.z = t * 0.064
    writing.rotation.z = -t * 0.116
    sun.material.opacity = 0.92 + sin(t) * 0.13
    star.scale.setScalar(4.85 + sin(t * 1.8) * 0.68)
  }
}

function incense(scene, m, lit, x, y, z, height) {
  const h = height
  m.cone(black, x, y + h * 0.41, z, 0.099, 0.235, h * 0.82, 8)
  for (const b of [0.17, 0.71, 0.84]) m.cone(warm, x, y + h * b, z, 0.25, 0.21, 0.083, 8)
  m.cone(black, x, y + h * 0.92, z, 0.345, 0.21, h * 0.21)
  lit.sphere(0xffd287, x, y + h + 0.19, z, 0.14, 0.265, 0.14)
  for (let j = -1; j <= 1; j++)
    lit.cone(0xffa132, x + 0.09 * j, y + h + 0.26, z, 0.006, 0.119, j ? 0.46 : 0.77, 6, [0, 0, -j * 0.28])
  glow(scene, x, y + h + 0.23, z, 1.85, 0xff9c2e, 1.23)
}
function artifacts(scene, m, lit) {
  const blade = new Model()
  for (let j = -1; j <= 1; j++) {
    const x = j * 1.46,
      h = j ? 5 : 8.4
    blade.loft(
      0x687684,
      [
        [x, 0, 0, 0.04, 0.01],
        [x, 0.98, 0, 0.34, 0.145],
        [x, h - 1.48, 0, 0.43, 0.166],
        [x, h - 1.29, 0, 0.24, 0.19],
      ],
      4,
    )
    for (const offset of [-1, 1]) {
      blade.bar(0xd6c18d, [x + offset * 0.387, h - 1.46, 0], [x + offset * 0.311, 1, 0], 0.024)
      blade.bar(0x534737, [x + offset * 0.119, h - 1.63, 0.127], [x, 1, 0.144], 0.029)
      blade.bar(warm, [x + offset * 0.73, h - 1.33, 0], [x, h - 1.92, 0.147], 0.071, 0.026)
    }
    blade.box(warm, x, h - 1.46, 0, 1.85, 0.083, 0.28)
    blade.ring(brass, x, h - 1.41, 0, 0.27, 0.049, [0, 0, 0])
    blade.rock(0x70c7d6, x, h - 1.41, 0.14, 0.102, 0.24, 0.099)
    blade.cone(black, x, h - 0.79, 0, 0.092, 0.146, 1.47)
    blade.rock(brass, x, h, 0, 0.19, 0.37, 0.18)
    for (const side of [-1, 1]) blade.box(warm, x + side * 0.78, h - 1.51, 0, 0.13, 1, 0.16, [0, 0, side * 1.02])
    lit.bar(0xb0deed, [x - 12, 2, -5.99], [x - 12, h - 0.87, -5.99], 0.021)
  }
  const steel = blade.mesh(scene)
  steel.position.set(-12, 1.22, -6.16)
  const petals = new Model()
  for (let i = 0; i < 36; i++) {
    const a = i * 2.4,
      r = 2.02 - i * 0.047
    petals.sphere(
      i < 18 ? 0x65a1a6 : 0xffe2c4,
      cos(a) * r,
      i * 0.056,
      sin(a) * r,
      0.44,
      0.118,
      0.93,
      [-i * 0.034, PI / 2 - a, 0],
      10,
    )
  }
  const flower = petals.mesh(scene)
  flower.position.set(12, 1.62, -5.54)
  glow(scene, 12, 3.97, -5.54, 5.2, 0x8effff, 1.3)
  const x = -8.62,
    z = 8.37
  m.loft(
    0x846c53,
    [
      [x, 0.18, z, 0.59, 0.59],
      [x, 0.68, z, 1.1, 1.1],
      [x, 1.53, z, 1.14, 1.14],
      [x, 1.96, z, 0.75, 0.75],
    ],
    32,
  )
  for (const [h, r] of [
    [0.35, 0.81],
    [0.69, 1.09],
    [1.44, 1.15],
    [1.52, 1.15],
    [1.93, 0.81],
  ])
    m.ring(warm, x, h, z, r, 0.056)
  for (const sign of [-1, 1]) m.ring(warm, x + sign * 1.11, 1.46, z, 0.335, 0.084, [0, 0, 0])
  for (let i = 0; i < 12; i++) {
    const a = (i * TAU) / 12
    m.cone(brass, x + cos(a) * 1.113, 1.04, z + sin(a) * 1.113, 0.087, 0.037, 0.69, 6)
  }
  glow(scene, x, 2.1, z, 3.4, 0xff761e, 1.49)
  tower(m, 10.79, 0, 7.31, 1.93, 2)
  const fall = new Model()
  for (let i = 0; i < 89; i++) {
    const x = 14.3 + sin(i * 4.4) * 1.39,
      z = -0.44 + cos(i * 4.4) * 0.34
    const top = 1.1 - (i % 4) * 0.1
    fall.bar(i % 3 ? 0x86b3c8 : 0xe3eded, [x, top, z], [x + 0.27, top - 12, z + 0.49], 0.048, 0.12, 5)
  }
  const stream = fall.mesh(
    scene,
    new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false }),
  )
  return (t) => {
    steel.position.y = 1.33 + 0.22 * sin(t * 1.64)
    flower.rotation.y = t * 0.28
    flower.position.y = 1.84 + 0.21 * sin(t)
    stream.position.y = 0.16 * sin(t * 7)
  }
}
export function valley(scene) {
  const rng = random(8713)
  const m = new Model(),
    rocks = new Model(),
    tiles = new Model(),
    lit = new Model(),
    grove = garden(scene, rng)
  const air = atmosphere(scene, rng)
  for (let j = 0; j < 68; j++) {
    const a = j * 2.4,
      d = 33 + rng() * 48
    const x = cos(a) * d,
      z = sin(a) * d
    if ((z > 0 && Math.abs(x) < 22) || (z < 0 && Math.abs(x) < 21)) continue
    const y = rng() * 25 - 5
    cliff(rocks, rng, x, y, z, 3 + rng() * 5, 48)
    if (j % 3 === 1) tower(m, x, y - 0.8, z, 2.3, 3)
    for (let k = 0; k < 5; k++) grove.tree(x + sin(k) * 2.8, y - 0.56, z + cos(k) * 2.8, 1.59 + rng() * 2.71)
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < 13; k++) {
      const x = side * (19 + rng() * 7),
        z = rng() * 27 - 22
      const h = rng() * 11 - 1
      cliff(rocks, rng, x, h, z, 3 + rng() * 3)
      for (let j = 0; j < 6; j++) grove.tree(x + sin(j) * 2, h - 1, z + cos(j) * 2, 2 + rng() * 3.8, k % 5 === 1)
    }
    for (const z of [-21, -4, 11]) {
      const x = side * (z === 11 ? 6 : 12),
        y = z === 11 ? 0 : z === -4 ? 1 : 4
      cliff(rocks, rng, x, y - 0.37, z, z === 11 ? 9 : 7)
      for (let k = 0; k < 12; k++) {
        const a = (k * TAU) / 12,
          u = x + cos(a) * 5.59,
          v = z + sin(a) * 5.46
        const b = y - 1 - rng() * 3
        cliff(rocks, rng, u, b, v, 1.4 + rng() * 2.24)
        if (z !== 11 && Math.abs(u) > 8 && (z === -21 || v < -4 || Math.abs(u) > 14.8))
          grove.tree(u, b - 0.36, v, 1.89 + rng() * 3.6, k % 4 === 2)
      }
    }
    for (let j = 0; j < 9; j++) {
      const x = side * (12.8 + rng() * 4),
        z = 7 + rng() * 9
      cliff(rocks, rng, x, -0.36, z, 2.2)
      grove.tree(x, -0.74, z, 3.16 + rng() * 5.26, j % 3 !== 1)
    }
    for (let j = 0; j < 52; j++) {
      const x = side * (9 + rng() * 2.52),
        z = 7 + rng() * 9
      grove.grass(x, -0.24, z, 0.47 + rng() * 0.93)
    }
    tiles.box(stone, 11.81 * side, 0.49, -3.31, 9.53, 1.26, 9.36)
    for (let j = 0; j < 2; j++)
      balustrade(tiles, side * (8 + j * 7.94), 1.12, 1.06, side * (8 + j * 7.94), 1.12, -7.26, 5)
    for (let k = 0; k < 24; k++) {
      const t = k / 23
      tiles.box(stone, side * (6.8 + t * 4.88), 1.12 * t - 0.26, 6.44 - t * 5.51, 2.88, 0.52, 0.56, [
        0,
        -side * 0.725,
        0,
      ])
    }
    for (let i = 0; i < 3; i++) incense(scene, m, lit, side * 2.5, 1.12 * i, 5.9 - i * 5.21, 1.28)
    for (let i = 0; i < 3; i++)
      grove.tree(side * (7.84 + i * 2.5), 3.02, -14.95 + i * 0.78, 4 + rng() * 3.3, i === 0)
    for (let i = 0; i < 2; i++) incense(scene, m, lit, side * (4.7 + i * 2.26), 3.36, -10.38, 1.77)
    balustrade(tiles, side * 2.42, 0, 6.15, side * 2.42, 3.36, -9.51, 10)
    balustrade(tiles, side * 2.69, 0, 6.43, side * 5.55, 0, 6.43, 2)
    balustrade(tiles, side * 8.41, 0, 6.43, side * 10.96, 0, 6.43, 2)
    incense(scene, m, lit, side * 8.57, 0, 12.37, 1.58)
  }
  for (const [x, y, z] of Object.values(islands)) inlay(scene, x, y + 0.021, z + 0.44, 2.24)
  cliff(rocks, rng, 0, 3.06, -17, 10)
  cliff(rocks, rng, 0, -0.67, 10, 9)
  tiles.box(stone, 0, 2.66, -16.4, 17, 1.4, 14.28)
  tiles.box(stone, 0, -0.42, 11.68, 22, 0.84, 10.67)
  for (let j = 0; j < 48; j++) tiles.box(stone, 0, -0.41 + j * 0.07, 6.19 - j * 0.331, 5.19, 0.96, 0.39)
  const halo = palace(scene, m, tiles, lit),
    relics = artifacts(scene, m, lit)
  const flutter = wind(scene, m, rng)
  grove.build()
  finish(rocks, scene, 0, 6.9)
  finish(tiles, scene, 1, 4.1)
  finish(m, scene, 3, 3.75, { specular: 0x9e734a, shininess: 22 })
  lit.mesh(scene, 'light')
  return (t, weather, dist) => {
    air(t, weather, dist)
    halo(t)
    relics(t)
    flutter(t)
  }
}
