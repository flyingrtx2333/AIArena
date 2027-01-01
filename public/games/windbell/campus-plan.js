// Condensed pedestrian plan. The south entrance is +Z, dormitories are to the north.
import { makeRouter } from './navigation.js'
export const sites = {
  主楼广场: [0, 90],
  南门: [0, 132],
  图书馆: [-32, -16],
  银杏大道: [22, 12],
  东湖: [68, 0],
  西湖: [-68, 17],
  时间广场: [0, -9],
  品学楼: [53, -75],
  实验楼: [-44, -62],
  学生食堂: [6, -123],
  运动场: [135, 67],
  学生活动中心: [-121, -75],
}
export const buildings = [],
  walls = [],
  racks = [],
  trees = [],
  lights = []
function block(kind, x, z, w, d, floors, rot = 0) {
  const b = { kind, x, z, w, d, floors, rot: (rot * Math.PI) / 2 }
  buildings.push(b)
  if (kind === 'main' || kind === 'gate') {
    const gap = kind === 'gate' ? 9 : 5
    for (const s of [-1, 1]) walls.push([x + (s * (w / 2 + gap)) / 2, z, (w / 2 - gap) / 2, d / 2])
  } else {
    walls.push([x, z, (rot % 2 ? d : w) / 2 + 0.25, (rot % 2 ? w : d) / 2 + 0.25])
    if (kind === 'library') walls.push([x + d / 2 + 1.15, z, 1.2, 17])
  }
}
block('main', 0, 69, 126, 18, 7)
block('gate', 0, 137, 58, 5, 1)
for (const side of [-1, 1]) block('wing', side * 55.5, 46, 27, 15, 5, -side)
block('library', -53, -16, 48, 32, 6, 1)
block('lab', -44, -77, 48, 19, 5)
block('lab', -87, -66, 43, 17, 5, 1)
block('lab', -120, -108, 42, 16, 4)
block('teaching', 54, -90, 42, 17, 5)
block('teaching', 46, -48, 29, 16, 5, 2)
block('teaching', 92, -73, 47, 15, 5, -1)
block('teaching', 134, -28, 35, 19, 6, -1)
block('dining', 3, -139, 37, 19, 3)
block('dining', -121, -61, 32, 16, 3, 2)
for (const side of [-1, 1]) {
  for (const z of [-169, -137]) for (const x of [45, 90, 135]) block('dorm', x * side, z, 38, 14, 6)
}
block('dorm', 0, -169, 37, 14, 6)
block('lab', -117, 53, 34, 18, 5, 1)
block('teaching', -114, 99, 47, 19, 5)
block('teaching', 95, 115, 34, 17, 3)
export const pools = [
  [-87, 16, 28, 15],
  [-88, -8, 12, 25],
  [-75, 23, 23, 10],
  [71, -3, 36, 30],
  [59, 18, 24, 16],
  [88, -21, 21, 17],
]
export function bank(x, z) {
  let dist = 100
  for (const [u, v, a, b] of pools) {
    const i = (x - u) / a,
      j = (z - v) / b
    dist = Math.min(dist, (Math.sqrt(i * i + j * j) - 1) * Math.min(a, b))
  }
  return dist + 0.92 * Math.sin(x * 0.33 + z * 0.17) + 0.63 * Math.cos(z * 0.43 - x * 0.11)
}
export const bridges = [
  [28, 115, 0, 5.6],
  [-119, -49, 17, 5.4],
]
export const bridge = (x, z) => bridges.some(([a, b, u, w]) => x > a && x < b && Math.abs(z - u) < w / 2)
for (const [a, b, z, w] of bridges)
  for (const s of [-1, 1]) walls.push([(a + b) / 2, z + s * (w / 2 - 0.06), (b - a) / 2, 0.05])
// A conservative strip envelope keeps foot traffic above the shallow verge.
// The two openings follow the bridge decks exactly.
for (let z = -40; z < 37; z++) {
  for (const [start, end] of [
    [-122, -46],
    [27, 114],
  ]) {
    if (bridge(start + 6, z + 0.5)) continue
    let first = Infinity,
      last = -Infinity
    for (let x = start; x <= end; x++)
      if (bank(x, z + 0.5) < 1.28) {
        first = Math.min(x, first)
        last = x
      }
    if (first <= last) walls.push([(first + last) / 2, z + 0.5, (last - first) / 2 + 0.32, 0.5])
  }
}
for (const s of [-1, 1]) walls.push([s * 7.05, 139, 1.47, 0.12])
walls.push([0, -16, 4.1, 4.1], [0, 104, 1.4, 1.4])
for (const s of [-1, 1]) {
  for (const [x, z, w, d] of [
    [27, 93, 14, 4.8],
    [22, 113, 7, 8],
    [41, 118, 7, 5],
  ])
    walls.push([s * x, z, w, d])
}
function bicycles(x, z, count, rot = 0) {
  racks.push({ x, z, count, rot })
  walls.push([x, z, rot ? 1.15 : count * 0.42, rot ? count * 0.42 : 1.15])
}
bicycles(13, -36, 12, Math.PI / 2)
bicycles(-30, -35, 11, Math.PI / 2)
bicycles(-31, 2, 10, Math.PI / 2)
bicycles(39, -71, 10)
bicycles(-13, -122, 10)
bicycles(-36, 84, 9)
function tree(x, z, h, kind) {
  // Preserve sight lines across the approaches to the labs and student centre.
  if ((Math.abs(x + 121) < 6 && z > -92 && z < -68) || (Math.abs(x + 44) < 6 && z > -68 && z < -51)) return
  if (
    (Math.abs(x - 22) < 4.6 && z > -108 && z < 47) ||
    Math.abs(z - 43) < 3.4 ||
    Math.abs(z + 105) < 3.8 ||
    Math.abs(z + 62) < 2.65 ||
    Math.abs(z + 152) < 2.6
  )
    return
  if (bank(x, z) < 1.4 || walls.some(([u, v, w, d]) => Math.abs(x - u) < w + 1 && Math.abs(z - v) < d + 1))
    return
  trees.push({ x, z, h, kind })
  walls.push([x, z, 0.24, 0.24])
}
for (const s of [-1, 1]) {
  for (let i = 0; i < 28; i++) {
    const z = 51 - i * 6
    for (const offset of [5.7, 10.35])
      tree(22 + s * offset, z + (offset > 6 ? 2.5 : 0), 11.8 + Math.sin(i * 4.4 + s + offset) * 1.9, 'ginkgo')
  }
  for (let i = 0; i < 10; i++) {
    const z = 81 + i * 6
    tree(9 * s, z, 10.2 + Math.sin(i * 2 + s) * 1.9, 'ginkgo')
    tree(50 * s, z, 12 + Math.sin(i + s) * 2, 'ginkgo')
  }
  for (let i = 0; i < 22; i++) tree(s * (3 + i * 7), -112, 11 + Math.cos(i) * 1.45, 'ginkgo')
  for (let i = 0; i < 7; i++) tree(-0.3 - i * 5.1, -16 + s * 8.6, 9 + Math.sin(i * 4 + s), 'ginkgo')
  for (let i = 0; i < 37; i++)
    tree(s * (154 + Math.sin(i * 5) * 2), -158 + i * 8, 11 + Math.cos(i + s) * 1.74, 'camphor')
  for (let i = 0; i < 18; i++) tree(-65 + i * 7.3, 43 + s * 5.6, 10 + Math.sin(i * 4 + s), 'camphor')
  for (let i = 0; i < 24; i++) tree(s * (3 + i * 6.2), -182, 14 + Math.sin(i * 2) * 1.4, 'redwood')
}
for (let i = 0; i < 6000; i++) {
  const x = 115 * Math.sin(i * 13.229),
    z = 43 * Math.sin(i * 0.78 + 2)
  const d = bank(x, z)
  if (d < 1.7 || d > 6.4 || Math.abs(z) < 4 || Math.abs(z - 17) < 4 || Math.abs(x - 22) < 11) continue
  if (trees.some((t) => (x - t.x) ** 2 + (z - t.z) ** 2 < 21)) continue
  tree(x, z, d < 3.4 ? 8 + Math.sin(i) : 15 + 2 * Math.cos(i), d < 3.4 ? 'willow' : 'redwood')
}
for (let i = 0; i < 60; i++) {
  const x = -130 + Math.cos(i * 13.234) * 12,
    z = -36 + Math.sin(i * 0.8) * 64
  tree(x, z, 11 + Math.sin(i) * 2, 'camphor')
}
for (let i = 0; i < 24; i++)
  tree(-67 + i * 5.9, 27 + Math.sin(i * 0.44) * 3, 9 + Math.sin(i * 3.8) * 1.57, 'ginkgo')
for (let i = 0; i < 27; i++)
  if (Math.abs(-144 + i * 11) > 28) tree(-144 + i * 11, 143, 11 + Math.sin(i * 1.5) * 2, 'camphor')
for (let i = 0; i < 20; i++) tree(118, -150 + i * 9, 12 + Math.cos(i), 'redwood')
for (const side of [-1, 1]) {
  for (let i = 0; i < 13; i++) tree(82 * side, 47 + i * 7, 11 + Math.cos(i) * 1.45, 'camphor')
  for (let i = 0; i < 8; i++) tree((36 + 6 * i) * side, 133, 10 + Math.cos(i * 2) * 1.8, 'camphor')
  for (let i = 0; i < 17; i++) tree((9 + 8 * i) * side, -56, 9.3 + Math.sin(i + side), 'camphor')
  for (let i = 0; i < 13; i++) tree((6 + 11 * i) * side, -157, 9 + Math.cos(i * 2 + side), 'camphor')
}
for (let i = 0; i < 9; i++) tree(104, 51 + i * 6, 12 + Math.sin(i) * 1.7, 'redwood')
for (let i = 0; i < 8; i++) tree(-9, 1 + 5 * i, 11 + Math.sin(i * 2), 'camphor')
for (let i = 0; i < 8; i++) tree(-98, 40 + i * 6, 11 + Math.sin(i * 2), 'camphor')
for (const s of [-1, 1]) {
  for (let i = 0; i < 10; i++) lights.push([22 + 4.6 * s, 49 - i * 17])
  for (let i = 0; i < 7; i++) lights.push([s * 7.3, 81 + i * 8.5])
  for (let i = 0; i < 7; i++) lights.push([s * (3 + i * 11), 82.7])
  for (let i = 0; i < 6; i++) lights.push([-32 + i * 7.3, -16 + s * 6])
  for (let i = 0; i < 7; i++) lights.push([s * (7 + i * 18), -109])
}
for (const [x, z] of lights) walls.push([x, z, 0.11, 0.11])
export const { clear, path } = makeRouter(walls, { limit: 163, north: 186, shore: 151, scale: 2 })
export function cameraRange({ x, y, z }, dir, range) {
  for (const b of buildings) {
    const halfX = (b.rot ? b.d : b.w) / 2 + 0.42,
      halfZ = (b.rot ? b.w : b.d) / 2 + 0.42
    const dx = dir.x || 1e-8,
      dz = dir.z || 1e-8
    const a = (b.x - halfX - x) / dx,
      c = (b.x + halfX - x) / dx,
      e = (b.z - halfZ - z) / dz,
      f = (b.z + halfZ - z) / dz
    const enter = Math.max(Math.min(a, c), Math.min(e, f))
    if (enter <= 0 || enter >= range || enter > Math.min(Math.max(a, c), Math.max(e, f))) continue
    const hit = y + enter * dir.y
    if ((b.kind === 'main' || b.kind === 'gate') && Math.abs(x + enter * dx) < 4 && hit < 8) continue
    if (hit < b.floors * 3.73 + 1.4) range = Math.max(0.9, enter - 0.25)
  }
  return range
}
