import {makeRouter, dist} from './navigation.js'
export {dist}
// Metres, looking inland towards -Z. Both renderers and routing consume this plan.
export const sites = {
  广场: [0, 1],
  果园: [-42, -1],
  鱼市: [31, 15],
  磨坊: [36, -9],
  栈桥: [7, 45],
  旅舍: [-3, -8.5],
  工坊: [-26, 15],
  长椅: [-10, 28],
}
export const harbor = { shore: 34, pier: 7, end: 46.7, halfWidth: 2.55 }
export const buildings = [],
  walls = [],
  trees = [],
  beds = [],
  lights = [],
  cafes = []
function building(x, z, w, d, floors, kind = 'house', quarter = 0) {
  const rot = (quarter * Math.PI) / 2
  buildings.push({ x, z, w, d, floors, kind, rot })
  walls.push([x, z, (quarter % 2 ? d : w) / 2 + 0.24, (quarter % 2 ? w : d) / 2 + 0.24])
}
// The square opens onto a palm promenade. Shop fronts face the pedestrian streets.
building(-3, -17, 16, 10, 3, 'inn')
building(11, -18, 6.5, 6.5, 4, 'clock')
building(36, -15, 7, 7, 2, 'mill')
building(31, 7, 14, 9, 2, 'market')
building(-26, 7, 12, 9, 2, 'workshop')
for (const s of [-1, 1]) {
  building(16 * s, -5, 9, 8, 3, 'shop', -s)
  building(16 * s, 5, 10, 8, s === 1 ? 2 : 3, 'shop', -s)
  building(16 * s, 15, 9, 8, 2, 'shop', -s)
  building(27 * s, -37, 11, 10, 3)
  building(41 * s, -38, 13, 10, 2, 'shop')
  building(53 * s, -24, 9, 9, 3, 'house', -s)
  building(53 * s, -13, 11, 9, 2, 'house', -s)
  building(53 * s, 3, 9, 9, 3, 'house', -s)
  building(53 * s, 15, 11, 9, 2, 'shop', -s)
  building(41 * s, 17, 9, 8, 2, 'shop')
}
building(-21, -19, 12, 10, 2, 'shop')
building(-34, -20, 12, 10, 3)
building(-26, -6, 11, 8, 2)
building(25, -17, 9, 10, 3, 'shop')
building(26, -5, 8, 7, 2, 'house', -1)
building(39, -3, 9, 7, 2, 'house', -1)
building(42, 6, 9, 7, 3)
for (let i = -1; i <= 1; i++) building(12 * i, -35, 11.5, 9, 3 + (i === 0))
for (let i = -4; i <= 4; i++)
  building(13 * i + 0.5, -51, 11 + (i % 2), 10, 2 + ((i + 4) % 3), i % 3 === 0 ? 'shop' : 'house')
function tree(x, z, h, kind) {
  trees.push({ x, z, h, kind })
  walls.push([x, z, 0.24, 0.24])
}
function bed(x, z, w, d) {
  beds.push({ x, z, w, d })
  walls.push([x, z, w / 2, d / 2])
}
export const fountain = [0, -4]
walls.push([26.9, 11.96, 2.47, 0.49], [36.05, 11.96, 1.22, 0.49])
walls.push([0, -4, 2.23, 2.23], [-10, 28.94, 1.21, 0.33], [-26, 16.7, 1.85, 0.54])
for (const s of [-1, 1]) {
  for (const z of [-7, 2, 11, 19]) {
    tree(8.25 * s, z, 8.8 + Math.cos(z * 5 + s) * 1.65, 'palm')
    bed(8.25 * s, z, 1.58, 3.1)
    lights.push([s * 8.25, z + 2.4])
  }
  for (const z of [-24, -14, -2, 9, 23]) tree(58 * s, z, 9 + Math.sin(z) * 3, 'pine')
  for (let i = 0; i < 5; i++) {
    const x = (14 + 10 * i) * s
    tree(x, 26, 8 + 2 * Math.sin(x * 4.26), 'palm')
    bed(x, 26, 4, 1.62)
    lights.push([x, 31.65])
  }
  for (let i = 0; i < 10; i++) {
    const x = (3 + i * 5.8) * s
    tree(x, -27 + Math.cos(x) * 0.75, 6 + Math.sin(x * 7) * 1.65, i % 4 ? 'cypress' : 'pine')
    tree(x, -60, 8 + Math.sin(x * 2) * 3, i % 3 ? 'pine' : 'cypress')
  }
  for (const z of [-20, -17, -14]) tree(17 * s, z, 6.6 + Math.sin(z) * 2, 'cypress')
  for (let j = 0; j < 2; j++) {
    const x = s * 10.35,
      z = 1.2 + j * 9
    cafes.push([x, z])
    walls.push([x, z, 1.09, 1.37])
  }
}
for (const x of [-45, -40, -35.5])
  for (const z of [-10, -5, 3, 8]) tree(x, z, 4.2 + Math.sin(x + z) * 0.42, 'orange')
tree(-44, -1, 4.6, 'orange')
for (const x of [-46, -37, 44]) {
  tree(x, 22, 7, 'pine')
  bed(x, 22, 3.5, 2)
}
for (const x of [-51, -29, -5, 4, 22, 44]) lights.push([x, -10.7])
for (const [x, z] of lights) walls.push([x, z, 0.14, 0.14])

export const {clear,path}=makeRouter(walls,{limit:60,north:57,scale:2,...harbor})
// Clip low orbits at the first facade. For an overhead shot the same ray
// can pass above the pitched roofs. A building that contains the focus is
// skipped so that dragging across a roof never traps the camera inside.
export function cameraRange({ x, y, z }, dir, range) {
  for (let i = 0; i < buildings.length; i++) {
    const [u, v, w, d] = walls[i],
      b = buildings[i]
    const h = b.kind === 'clock' ? 24 : b.kind === 'mill' ? 13 : 3.32 * b.floors + 1.65
    const dx = dir.x || 1e-9,
      dz = dir.z || 1e-9
    const x0 = (u - w - 0.3 - x) / dx,
      x1 = (u + w + 0.3 - x) / dx
    const z0 = (v - d - 0.3 - z) / dz,
      z1 = (v + d + 0.3 - z) / dz
    const entry = Math.max(Math.min(x0, x1), Math.min(z0, z1))
    if (entry <= 0 || entry >= range || entry > Math.min(Math.max(x0, x1), Math.max(z0, z1))) continue
    if (y + dir.y * entry < h) range = Math.max(0.88, entry - 0.25)
  }
  return range
}
