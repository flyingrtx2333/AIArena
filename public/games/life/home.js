import * as T from '/three.module.min.js'
import { pi, rand, shade, group, box, oval, cyl, rod, curve, sheet, bake } from './shapes.js'
import { oak, rug, tiles, picture, grass, water } from './materials.js'

const cream = 0xfff5dc,
  white = 0xfffcf4,
  wood = 0x99522f,
  honey = 0xd9924f,
  walnut = 0x563629
const teal = 0x338b81,
  navy = 0x223950,
  gold = 0xe4a34c,
  coral = 0xe65e44
const leaf = [0x398653, 0x78ad37, 0x267657, 0xacc633, 0x499645]
const prints = [picture(0), picture(1), picture(2)]
const sides = [-1, 1]
const lamp = new T.MeshStandardMaterial({ color: 0xffe3aa, emissive: 0xffb657, emissiveIntensity: 0.3 })
function fabric(c) {
  const m = new T.MeshStandardMaterial({ color: c, roughness: 0.98 })
  m.userData.live = true
  return m
}
const linen = fabric(0x238b8c),
  cotton = fabric(0xf9a438),
  plaster = fabric(0x78b0ab)
export const styles = [
  { name: '晴湾', colors: [0x238b8c, 0xf9a438, 0x78b0ab] },
  { name: '桃花', colors: [0xc34f64, 0xf4a79e, 0xe8b8af] },
  { name: '松林', colors: [0x4b8357, 0x85ab63, 0xbac5a1] },
  { name: '夜航', colors: [0x415087, 0x4669a8, 0x7797ae] },
]
export function styleHome(index) {
  styles[index].colors.forEach((c, i) => [linen, cotton, plaster][i].color.set(c))
}
function legs(g, c, x, z, w, d, h, r = 0.043) {
  for (const i of sides)
    for (const j of sides)
      rod(g, c, [x + i * w * 0.54, 0, z + j * d * 0.55], [x + i * w * 0.45, h, z + j * d * 0.45], r * 0.7, r)
}
function vase(g, x, y, z, r, c = white) {
  oval(g, c, x, y + r, z, r, r * 1.13, r)
  cyl(g, c, x, y + r * 2, z, r * 0.42, r * 0.85, r * 0.56)
}
function plant(g, x, y, z, s = 1, flowers = false) {
  const p = group(g, x, y, z)
  p.scale.setScalar(s)
  cyl(p, flowers ? cream : 0xc56e43, 0, 0.14, 0, 0.16, 0.28, 0.123)
  cyl(p, flowers ? gold : 0xe3955d, 0, 0.256, 0, 0.176, 0.054)
  cyl(p, walnut, 0, 0.285, 0, 0.145, 0.015)
  for (let i = 0; i < 12; i++) {
    const angle = i * 2.4,
      r = 0.12 + rand() * 0.18,
      h = 0.47 + rand() * 0.42
    const dx = Math.cos(angle) * r,
      dz = Math.sin(angle) * r
    rod(p, 0x407734, [0, 0.26, 0], [dx, h, dz], 0.009)
    const blade = oval(p, leaf[i % 5], dx, h - 0.038, dz, 0.066, 0.19, 0.032)
    blade.rotation.set(0.35, pi / 2 - angle, -0.7 - rand() * 0.5, 'YXZ')
    if (flowers && i % 2 === 0) {
      oval(p, i % 4 ? 0xff815c : 0xffc239, dx, h + 0.054, dz, 0.083, 0.066, 0.077)
      oval(p, 0xffd669, dx, h + 0.11, dz, 0.034)
    }
  }
  shade(p, 0, 0, 0.67, 0.57, 0.005)
}
function lampStand(g, x, y, z) {
  cyl(g, gold, x, y + 0.03, z, 0.13, 0.055, 0.17)
  cyl(g, gold, x, y + 0.235, z, 0.024, 0.44)
  cyl(g, lamp, x, y + 0.47, z, 0.155, 0.27, 0.235)
  cyl(g, lamp, x, y + 0.604, z, 0.16, 0.016)
  cyl(g, gold, x, y + 0.34, z, 0.236, 0.018)
}
function books(g, x, y, z, n = 3) {
  for (let i = 0; i < n; i++) {
    const b = group(g, x, y + i * 0.062, z, rand() * 0.32 - 0.16)
    const c = [coral, navy, teal, gold][i % 4]
    box(b, c, 0, 0.03, 0, 0.33, 0.06, 0.23, 0.009)
    box(b, cream, 0.008, 0.032, 0.006, 0.328, 0.033, 0.226)
  }
}
function frame(g, x, y, z, w, h, art = 0) {
  box(g, walnut, x, y, z, w, 0.01 + h, 0.072, 0.014)
  box(g, cream, x, y, z + 0.038, w - 0.06, h - 0.06, 0.01)
  return sheet(g, prints[art], x, y, z + 0.045, w - 0.16, h - 0.16)
}
function windowBay(g, x, w) {
  for (const [y, h] of [
    [0.28, 0.56],
    [2.82, 0.28],
  ])
    box(g, cream, x, y, 0, w, h, 0.17)
  for (const [y, h] of [
    [0.56, 0.1],
    [2.67, 0.1],
    [2.1, 0.05],
  ])
    box(g, white, x, y, 0, w, h, 0.206)
  for (let i = 0; i <= 4; i++)
    box(g, white, x + w * (i / 4 - 0.5), 1.61, 0, i === 0 || i === 4 ? 0.105 : 0.048, 2.2, 0.13)
  box(g, white, x, 0.55, 0.065, w + 0.17, 0.095, 0.34, 0.022)
  rod(g, walnut, [x - w / 2 - 0.23, 2.8, 0.18], [x + w / 2 + 0.23, 2.8, 0.18], 0.023)
  for (const sign of sides) {
    for (let i = 0; i < 7; i++) {
      const curtain = oval(
        g,
        i % 2 ? 0xf5dcad : 0xfff2d4,
        x + sign * (w / 2 + 0.14 - i * 0.07),
        1.44,
        0.21,
        0.075,
        1.32,
        0.064,
      )
      curtain.rotation.z = -sign * (i - 2) * 0.021
    }
    box(g, cream, x + (sign * w) / 2, 2.69, 0.207, 0.63, 0.18, 0.13, 0.045)
    box(g, gold, x + sign * (w / 2 - 0.07), 1.12, 0.261, 0.56, 0.077, 0.084, 0.025)
  }
}
function architecture(floor, back, left, wall) {
  box(floor, 0xfdf1d2, 0, -0.185, 0, 11.54, 0.34, 7.96, 0.06)
  box(floor, 0xab6d46, 0, -0.075, 0, 11.55, 0.094, 7.97)
  sheet(floor, oak, 0, 0, 0, 11.42, 7.86, true)
  for (const [x, w, c] of [
    [-3.61, 4.16, 0xffe4b6],
    [2.88, 2.48, plaster],
    [5.57, 0.32, plaster],
  ]) {
    box(back, c, x, 1.48, 0, w, 2.96, 0.16)
  }
  windowBay(back, 0.055, 3.17)
  windowBay(back, 4.765, 1.29)
  box(back, cream, 0, 2.96, 0, 11.6, 0.14, 0.25, 0.018)
  box(back, white, 0, 0.115, 0.08, 11.42, 0.23, 0.075)
  frame(back, 2.67, 1.94, 0.11, 0.77, 1.01, 1)
  frame(back, 3.56, 1.94, 0.11, 0.77, 1.01, 0)
  for (const [z, w] of [
    [-3, 1.8],
    [2.36, 3.1],
  ])
    box(left, 0xffedc6, z, 1.48, 0, w, 2.96, 0.16)
  windowBay(left, -0.645, 2.91)
  box(left, cream, 0, 2.96, 0, 7.97, 0.14, 0.25)
  box(left, white, 0, 0.104, 0.087, 7.85, 0.21, 0.074)
  frame(left, 2.03, 1.91, 0.09, 1.14, 1.52, 2)
  for (let i = 0; i < 9; i++) box(wall, wood, 0, 1.25, -3.7 + i * 0.198, 0.1, 2.5, 0.069)
  box(wall, cream, 0, 2.5, -2.913, 0.17, 0.115, 1.72)
  box(wall, cream, 0, 0.35, -2.913, 0.16, 0.7, 1.75)
  for (let i = 0; i < 2; i++) box(floor, cream, 0, -0.258 + i * 0.124, 4.41 - i * 0.308, 2.65, 0.145, 0.52, 0.03)
}
function kitchen(g, upper) {
  // Shaker fronts, brass pulls and a tiled counter.
  shade(g, -3.7, -3.46, 5.8, 1.63)
  const z = -3.36
  box(g, 0x285f59, -3.21, 0.46, z, 3.23, 0.88, 0.78)
  sheet(upper, tiles, -3.21, 1.335, -3.716, 3.27, 0.8)
  for (let i = 0; i < 4; i++) {
    const x = -4.422 + i * 0.81
    for (const [y, h] of [
      [0.42, 0.69],
      [0.806, 0.154],
      [2.13, 0.87],
    ]) {
      const front = y > 1 ? -3.2 : -2.951,
        c = y > 1 ? cream : teal
      const unit = y > 1 ? upper : g
      box(unit, c, x, y, front, 0.794, h, 0.067, 0.015)
      box(unit, c, x, y, front + 0.036, 0.66, h - 0.1, 0.028, 0.014)
      box(unit, gold, x, y + (y > 1 ? -0.29 : y < 0.7 ? 0.167 : 0), front + 0.081, 0.234, 0.026, 0.034, 0.009)
    }
    box(upper, cream, x, 2.135, -3.471, 0.8, 0.893, 0.55, 0.023)
    box(upper, lamp, x, 1.679, -3.445, 0.76, 0.018, 0.31)
  }
  box(upper, cream, -3.21, 2.62, -3.46, 3.35, 0.105, 0.68, 0.03)
  box(g, white, -3.21, 0.951, z, 3.32, 0.103, 0.931, 0.025)
  box(g, 0x95cec3, -5.209, 1.047, z, 0.852, 2.094, 0.855, 0.115)
  for (const [y, h] of [
    [0.435, 0.82],
    [1.465, 1.19],
  ]) {
    box(g, 0xa3ded1, -5.209, y, -2.93, 0.85, h, 0.157, 0.071)
    box(g, cream, -5.49, y + (y > 1.2 ? -0.18 : 0.16), -2.83, 0.045, 0.326, 0.068, 0.021)
  }
  box(g, gold, -5.08, 1.825, -2.844, 0.3, 0.056, 0.022)
  box(g, navy, -3.95, 1.015, z, 0.761, 0.035, 0.575, 0.014)
  for (const x of [-4.12, -3.8]) for (const dz of [-0.134, 0.14]) cyl(g, 0x636373, x, 1.04, z + dz, 0.103, 0.017)
  cyl(g, coral, -3.96, 1.136, z, 0.193, 0.18, 0.159)
  cyl(g, 0xf6b451, -3.96, 1.227, z, 0.183, 0.011)
  for (let i = 0; i < 7; i++)
    oval(
      g,
      i % 2 ? 0xe45a22 : 0x739839,
      -3.96 + 0.12 * Math.sin(i * 3.81),
      1.229,
      z + 0.11 * Math.cos(i * 4.68),
      0.031,
      0.012,
      0.017,
    )
  for (const sign of sides) box(g, walnut, -3.96 + 0.22 * sign, 1.175, z, 0.12, 0.034, 0.061)
  box(g, 0xb8c1be, -2.44, 1.009, z, 0.725, 0.019, 0.485, 0.016)
  box(g, 0x689095, -2.44, 1.021, z, 0.608, 0.006, 0.375)
  curve(
    g,
    gold,
    [
      [-2.44, 1, -3.615],
      [-2.44, 1.323, -3.615],
      [-2.44, 1.34, -3.42],
      [-2.44, 1.206, -3.296],
    ],
    0.022,
  )
  plant(g, -1.776, 1.004, -3.42, 0.75)
  for (let i = 0; i < 3; i++) {
    cyl(g, [cream, 0xc47762, 0xf7cc81][i], -3.417 + i * 0.171, 1.15, -3.58, 0.077, 0.294)
    cyl(g, wood, -3.417 + i * 0.171, 1.301, -3.58, 0.081, 0.035)
  }
}
function dining(g) {
  const x = -3.78,
    z = -0.755
  shade(g, x, z, 3.09, 2.81)
  cyl(g, wood, x, 0.081, z, 0.375, 0.128, 0.426)
  cyl(g, honey, x, 0.414, z, 0.135, 0.665, 0.187)
  cyl(g, wood, x, 0.735, z, 0.808, 0.093)
  cyl(g, 0xeab677, x, 0.791, z, 0.818, 0.062)
  for (const angle of [-pi / 2, 0.1, pi * 0.78]) {
    const seat = group(g, x + Math.sin(angle) * 1.02, 0, z + Math.cos(angle) * 1.02, angle)
    shade(seat, 0, 0, 0.97, 0.97)
    legs(seat, wood, 0, 0, 0.443, 0.45, 0.46)
    box(seat, teal, 0, 0.454, 0, 0.55, 0.105, 0.517, 0.046)
    for (const i of sides) rod(seat, wood, [i * 0.216, 0.438, 0.19], [i * 0.241, 0.958, 0.286], 0.035, 0.028)
    box(seat, honey, 0, 0.89, 0.263, 0.586, 0.216, 0.066, 0.03).rotation.x = 0.18
  }
  plant(g, x - 0.105, 0.822, z - 0.135, 0.75, true)
  cyl(g, cream, x + 0.39, 0.851, z + 0.16, 0.204, 0.052, 0.16)
  for (let i = 0; i < 6; i++)
    oval(
      g,
      [0xee542b, 0xffb129, 0xa3be42][i % 3],
      x + 0.39 + 0.105 * Math.cos(i * 1.26),
      0.93 + (i === 5 ? 0.097 : 0),
      z + 0.16 + 0.087 * Math.sin(i * 1.26),
      0.073,
    )
}
function lounge(g) {
  shade(g, -0.195, -0.66, 4.5, 1.78)
  const x = -0.188
  legs(g, walnut, x, -0.69, 2.66, 0.835, 0.225, 0.065)
  box(g, cotton, x, 0.323, -0.71, 2.9, 0.363, 1.014, 0.108)
  box(g, cotton, x, 0.714, -1.123, 2.921, 0.838, 0.254, 0.12).rotation.x = -0.103
  for (const i of sides) {
    box(g, cotton, x + i * 1.377, 0.559, -0.634, 0.29, 0.708, 1.109, 0.129)
    box(g, cotton, x + i * 0.609, 0.49, -0.547, 1.205, 0.218, 0.8, 0.099)
    box(g, cotton, x + i * 0.609, 0.848, -0.904, 1.206, 0.675, 0.329, 0.154).rotation.x = -0.155
    const pillow = box(g, i > 0 ? teal : cream, x + i * 0.99, 0.865, -0.558, 0.523, 0.502, 0.215, 0.102)
    pillow.rotation.set(-0.271, -i * 0.33, -i * 0.24)
    const small = box(g, i > 0 ? cream : coral, x + i * 0.83, 0.739, -0.397, 0.413, 0.305, 0.187, 0.09)
    small.rotation.set(-0.223, -i * 0.2, i * 0.19)
  }
  sheet(g, rug, -0.154, 0.014, 1.099, 3.592, 2.397, true)
  for (const sign of sides)
    for (let i = 0; i < 48; i++) box(g, cream, -0.154 + sign * 1.84, 0.013, -0.082 + i * 0.05, 0.115, 0.009, 0.023)
  shade(g, -0.22, 1.087, 2.19, 1.437, 0.019)
  const table = group(g, -0.22, 0, 1.049, 0.08)
  for (const i of [-1, 0, 1])
    rod(table, walnut, [i * 0.495, 0.02, i ? 0.214 : -0.282], [i * 0.31, 0.407, i ? 0.156 : -0.197], 0.032, 0.051)
  cyl(table, wood, 0, 0.427, 0, 0.521, 0.088).scale.x = 0.79
  cyl(table, 0xf7c584, 0, 0.473, 0, 0.52, 0.037).scale.x = 0.79
  books(table, 0.27, 0.491, 0.052, 2)
  vase(table, -0.32, 0.491, 0, 0.119, teal)
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4,
      p = [-0.32 + 0.141 * Math.cos(a), 0.941 + rand() * 0.134, 0.141 * Math.sin(a)]
    rod(table, leaf[1], [-0.32, 0.74, 0], p, 0.006)
    oval(table, i % 2 ? 0xff774d : cream, ...p, 0.061)
  }
}
function bedroom(g) {
  const x = 3.603
  shade(g, x, -2.43, 4.11, 4.5)
  box(g, wood, x, 0.289, -2.347, 2.068, 0.39, 2.57, 0.102)
  box(g, cream, x, 0.561, -2.347, 2.105, 0.314, 2.548, 0.128)
  box(g, wood, x, 0.808, -3.618, 2.252, 1.432, 0.188, 0.086)
  for (let i = 0; i < 8; i++) box(g, linen, x + (i - 3.5) * 0.258, 1.015, -3.509, 0.25, 0.864, 0.174, 0.082)
  box(g, linen, x, 0.68, -1.95, 2.157, 0.245, 1.898, 0.11)
  box(g, cream, x, 0.796, -2.71, 2.159, 0.133, 0.415, 0.063)
  for (const i of sides) {
    box(g, white, x + i * 0.502, 0.819, -3.151, 0.922, 0.276, 0.522, 0.126).rotation.x = 0.194
    const dx = x + i * 1.519
    box(g, honey, dx, 0.342, -3.297, 0.737, 0.647, 0.667, 0.053)
    box(g, cream, dx, 0.405, -2.944, 0.639, 0.36, 0.049, 0.02)
    oval(g, gold, dx, 0.433, -2.896, 0.043)
    lampStand(g, dx, 0.665, -3.299)
  }
  box(g, 0xf2ac69, x, 0.828, -1.533, 2.17, 0.086, 0.62, 0.041)
  for (const i of sides)
    for (let j = 0; j < 3; j++) box(g, cream, x, 0.872, -1.533 + i * (0.153 + j * 0.046), 2.14, 0.006, 0.019)
  cyl(g, 0xe0b46d, x, 0.007, -0.58, 1.215, 0.013, 1.215, 56).scale.z = 0.647
  for (let i = 0; i < 6; i++) {
    const ring = new T.Mesh(
      new T.TorusGeometry(1.18 - i * 0.068, 0.014, 6, 64),
      new T.MeshStandardMaterial({ color: i % 2 ? cream : wood }),
    )
    ring.position.set(x, 0.016, -0.58)
    ring.rotation.x = -pi / 2
    ring.scale.y = 0.647
    g.add(ring)
  }
}
function studio(g) {
  const p = group(g, -4.721, 0, 1.77, 1.253)
  shade(p, 0, 0, 1.61, 1)
  for (const i of sides) rod(p, wood, [i * 0.472, 0, 0.142], [i * 0.147, 1.88, -0.153], 0.043)
  rod(p, walnut, [0, 0, -0.543], [0, 1.878, -0.146], 0.048)
  box(p, honey, 0, 0.775, 0.137, 1.304, 0.061, 0.186)
  const canvas = frame(p, 0, 1.41, 0.046, 1.047, 1.273, 0)
  plant(g, -5.071, 0, 3.166, 1.384)
  books(g, -4.54, 0, 2.652, 4)
  return canvas
}
function office(root) {
  const g = group(root, 5.091, 0, 1.702, -pi / 2)
  shade(g, 0, 0, 3.062, 1.729)
  legs(g, wood, 0, 0, 2.09, 0.645, 0.775, 0.062)
  box(g, honey, 0, 0.768, 0, 2.322, 0.128, 0.947, 0.045)
  const pc = group(g, 0, 0, 0.17)
  box(pc, 0x455162, 0, 0.869, 0, 0.826, 0.059, 0.529, 0.018)
  box(pc, navy, 0, 0.905, 0.06, 0.683, 0.017, 0.282)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 11; col++)
      box(pc, 0x63768c, (col - 5) * 0.058, 0.919, (row - 1) * 0.058 + 0.031, 0.051, 0.011, 0.047, 0.004)
  }
  box(pc, navy, 0, 1.151, -0.284, 0.817, 0.504, 0.058, 0.021).rotation.x = -0.147
  box(pc, 0x78c9d5, 0, 1.147, -0.251, 0.765, 0.443, 0.014).rotation.x = -0.147
  for (let i = 0; i < 5; i++)
    box(pc, cream, -0.11, 1.248 - i * 0.045, -0.254 + i * 0.008, 0.37 - i * 0.04, 0.017, 0.012)
  lampStand(g, 0.853, 0.832, -0.153)
  books(g, -0.77, 0.832, -0.077, 4)
  cyl(g, coral, -0.668, 0.912, 0.265, 0.084, 0.155)
  const seat = group(g, 0, 0, 0.832)
  legs(seat, walnut, 0, 0, 0.443, 0.458, 0.51)
  box(seat, teal, 0, 0.494, 0, 0.603, 0.148, 0.515, 0.066)
  box(seat, teal, 0, 0.817, 0.241, 0.61, 0.638, 0.144, 0.071).rotation.x = 0.112
}

function garden(g) {
  sheet(g, grass, 0, -0.36, 0, 62, 62, true)
  for (const sign of sides) {
    for (let i = 0; i < 22; i++) {
      const x = sign * (1.82 + i * 0.194),
        z = 4.36 + 0.35 * rand()
      oval(g, leaf[i % 3], x, -0.179, z, 0.287, 0.28 + rand() * 0.237, 0.364)
      for (let k = 0; k < 6; k++) {
        const frond = oval(
          g,
          leaf[(i + k) % 5],
          x + rand() * 0.22,
          0.048 + rand() * 0.079,
          z + rand() * 0.24,
          0.071,
          0.206,
          0.046,
        )
        frond.rotation.set(rand() * 1.71, rand() * pi, rand() * 1.4)
      }
      for (let j = 0; j < 3; j++)
        oval(
          g,
          [0xff92ab, cream, 0xf55a48, 0xffce2c][i % 4],
          x + rand() * 0.174,
          0.13 + rand() * 0.136,
          z + rand() * 0.21,
          0.077,
        )
    }
  }
  for (let i = 0; i < 11; i++)
    for (const sign of sides) box(g, 0xe9d1ad, 0.618 * sign, -0.321, 5.12 + i * 0.77, 1.192, 0.097, 0.727, 0.042)
  box(g, cream, 8.45, -0.315, 0.24, 3.945, 0.13, 9.4, 0.05)
  box(g, 0x3dacc6, 8.45, -0.234, 0.24, 3.495, 0.041, 8.946)
  sheet(g, water, 8.45, -0.201, 0.24, 3.26, 8.746, true)
  for (const sign of sides)
    curve(
      g,
      0xf2ffff,
      [
        [7.09, -0.257, 2 + sign * 0.33],
        [6.847, 0.43, 2 + sign * 0.33],
        [6.533, 0.39, 2 + sign * 0.33],
        [6.471, -0.267, 2 + sign * 0.33],
      ],
      0.043,
    )
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 42; j++) {
      const x = -10.25 + 0.5 * j,
        z = 0.5 * j - 10.25
      box(
        g,
        cream,
        i === 0 ? x : i === 1 ? -8 : 11,
        0.065,
        i === 0 ? -7.5 : z,
        i === 0 ? 0.35 : 0.115,
        0.874,
        i === 0 ? 0.115 : 0.35,
        0.047,
      )
    }
    for (const y of [-0.14, 0.318])
      box(g, cream, [0, -8, 11][i], y, i === 0 ? -7.5 : 0, i === 0 ? 21 : 0.14, 0.121, i === 0 ? 0.14 : 21)
  }
}

// Separate the two rows so that trees on the camera side can cut away with the wall.
function border(scene, back) {
  const row = group(scene)
  const clusters = new T.IcosahedronGeometry(1, 1)
  const canopy = new T.InstancedMesh(clusters, new T.MeshStandardMaterial({ roughness: 1 }), 3100)
  const jig = new T.Object3D()
  let count = 0
  function foliage(x, y, z, r, color) {
    jig.position.set(x, y, z)
    jig.scale.set(r, r * (0.78 + rand() * 0.46), r)
    jig.rotation.set(rand(), rand(), rand())
    jig.updateMatrix()
    canopy.setMatrixAt(count, jig.matrix)
    canopy.setColorAt(count++, new T.Color(color))
  }
  const pink = [0xef8290, 0xffb494, 0xffc5be, 0xffdaa5]
  const green = [0x267944, 0x448535, 0x7daf41, 0xaacb56]
  for (let i = 0; i < 9; i++) {
    const x = back ? -12 + i * 3 : -9 + rand(),
      z = back ? -9 + rand() * 2 : (i - 4) * 2.93
    rod(row, walnut, [x, -0.4, z], [x + 0.1, 2.98, z], 0.254, 0.109)
    shade(row, x, z, 6, 6, -0.349)
    for (let j = 0; j < 17; j++) {
      const a = 2.4 * j,
        r = Math.sqrt(j) * 0.459
      const y = 4.49 - r * 0.87 + rand() * 0.4,
        cx = x + Math.cos(a) * r,
        cz = z + Math.sin(a) * r
      const size = 0.657 + rand() * 0.52,
        colors = i % 4 === 0 ? pink : green
      foliage(cx, y, cz, size, colors[j % 3])
      for (let k = 0; k < 15; k++) {
        const angle = k * 2.4,
          d = 0.55 + rand() * 0.45
        foliage(
          cx + size * d * Math.sin(angle),
          y + size * (rand() - 0.37),
          cz + size * d * Math.cos(angle),
          size * (0.126 + rand() * 0.246),
          colors[k % 4],
        )
      }
    }
  }
  if (back)
    for (let i = 0; i < 110; i++) {
      const x = -7 + 18 * rand(),
        z = i % 2 ? -5.82 + rand() * 0.773 : -7.11 + rand() * 0.6
      foliage(x, 0.091, z, rand() * 0.56 + 0.35, leaf[i % 5])
    }
  bake(row)
  canopy.count = count
  canopy.castShadow = canopy.receiveShadow = true
  row.add(canopy)
  return row
}

function quilt(scene, id) {
  const q = group(scene, id ? 4.07 : 3.152, 0.8, -1.926)
  box(q, linen, 0, 0.132, 0, 0.911, 0.427, 1.802, 0.177)
  box(q, cream, 0, 0.281, -0.686, 0.912, 0.158, 0.268, 0.071)
  box(q, 0xf2ac69, 0, 0.312, 0.422, 0.912, 0.11, 0.463, 0.053)
  for (const side of sides) box(q, cream, 0, 0.368, 0.422 + 0.131 * side, 0.866, 0.008, 0.021)
  bake(q)
  return q
}

export function buildHome(scene) {
  const items = []
  function item(key, fn) {
    const root = group(scene)
    root.userData.key = key
    fn(root)
    bake(root)
    items.push(root)
    return root
  }
  const floor = group(scene),
    back = group(scene, 0, 0, -3.812)
  const left = group(scene, -5.635, 0, 0, pi / 2),
    wall = group(scene, 1.746)
  architecture(floor, back, left, wall)
  for (const g of [floor, left, back, wall]) bake(g)
  const lawn = group(scene)
  garden(lawn)
  const north = border(scene, true),
    west = border(scene, false)
  const quilts = [quilt(scene, 0), quilt(scene, 1)]
  bake(lawn)
  const upper = group(scene)
  item('kitchen', (g) => kitchen(g, upper))
  upper.userData.key = 'kitchen'
  bake(upper)
  items.push(upper)
  item('dining', dining)
  item('sofa', lounge)
  item('bed', bedroom)
  let canvas
  const easel = item('easel', (g) => {
    canvas = studio(g)
  })
  item('desk', office)
  item('plants', (g) => {
    box(g, wood, 2.68, 0.168, 3.496, 1.98, 0.354, 0.507, 0.051)
    for (let i = 0; i < 5; i++) plant(g, 1.956 + i * 0.368, 0.266, 3.489, i % 2 ? 0.71 : 0.89, true)
  })
  const lid = group(scene, -3.96, 1.231, -3.36)
  cyl(lid, cream, 0, 0, 0, 0.194, 0.021)
  cyl(lid, walnut, 0, 0.027, 0, 0.052, 0.055)
  bake(lid)
  const steam = group(scene, -3.96, 1.277, -3.36)
  const mist = new T.MeshBasicMaterial({ color: 0xfff9e1, transparent: true, opacity: 0.32, depthWrite: false })
  for (let i = 0; i < 6; i++) oval(steam, mist, 0, 0, 0, 0.1)
  const stream = cyl(
    scene,
    new T.MeshBasicMaterial({ color: 0x99e6f8, transparent: true, opacity: 0.76 }),
    -2.44,
    1.117,
    -3.296,
    0.013,
    0.196,
  )
  const decor = group(scene)
  plant(decor, 1.175, 0, -3.246, 1.685)
  plant(decor, -1.102, 0, -3.237, 1.18, true)
  plant(decor, 5.109, 0, 3.365, 1.097)
  cyl(decor, walnut, -1.945, 0.053, -0.93, 0.276, 0.105)
  cyl(decor, gold, -1.945, 0.89, -0.93, 0.029, 1.733)
  cyl(decor, lamp, -1.945, 1.796, -0.93, 0.262, 0.429, 0.373)
  cyl(decor, lamp, -1.945, 2.011, -0.93, 0.265, 0.013)
  bake(decor)
  const pools = [
    [-1.94, 1.6, -0.93],
    [2.082, 1.25, -3.07],
    [5.09, 1.25, -3.07],
    [4.886, 1.656, 2.6],
    [-3.4, 2.25, -2.45],
    [-1.75, 2.86, 1.41],
  ].map((p) => {
    const light = new T.PointLight(0xffc473, 0, 4.6, 1.7)
    light.position.set(...p)
    scene.add(light)
    return light
  })
  return {
    items,
    update(yaw, day, minute, people, follow, tilt) {
      // Cut away the back of the easel when it blocks a close-up of a resident.
      easel.visible = !people.some((p, i) => {
        if (follow < 0 || (i !== follow && !['chat', 'joke'].includes(p.job?.key))) return false
        const x = -4.721 - p.x,
          z = 1.77 - p.z
        const ahead = x * Math.sin(yaw) + z * Math.cos(yaw)
        const across = x * Math.cos(yaw) - z * Math.sin(yaw)
        return ahead > 0.35 && Math.abs(across) < 0.98 && ahead * Math.tan(tilt) < 1.48
      })
      const active = (key) => people.some((p) => p.job?.key === key && !p.job.route.length)
      steam.visible = active('cook')
      lid.visible = !steam.visible
      if (steam.visible)
        steam.children.forEach((puff, i) => {
          const t = (minute * 0.22 + i / 6) % 1
          puff.position.set(0.086 * Math.sin(8 * t + i), t * 0.64, 0.052 * Math.cos(t * 5 + i))
          puff.scale.setScalar(0.081 * Math.sin(pi * t))
        })
      stream.visible = active('wash')
      const pictures = people[0].skills.art + people[1].skills.art
      canvas.material = prints[(pictures + Number(active('paint'))) % prints.length]
      quilts.forEach((q, i) => {
        const job = people[i].job
        q.visible = job?.key === 'sleep' && !job.route.length && job.left > 2 && job.left < 418
      })
      north.visible = Math.cos(yaw) > 0.12
      west.visible = Math.sin(yaw) > 0.11
      upper.visible = Math.cos(yaw) > -0.07
      left.visible = Math.sin(yaw) > -0.04
      back.visible = Math.cos(yaw) > -0.07
      wall.visible = Math.abs(Math.sin(yaw)) < 0.8
      for (const l of pools) l.intensity = (1 - day) * 3.15
      lamp.emissiveIntensity = 0.19 + 1.41 * (1 - day)
      water.map.offset.y = minute * 0.0004
    },
  }
}
