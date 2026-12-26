// A model harbour, built at a smaller scale than the playing pieces.
import * as T from '/three.module.min.js'
import { kit, flag, lighthouse, boat } from './town.js'

import { regatta } from './festival.js'
import { festoon } from './lanterns.js'

const pi = Math.PI,
  cream = '#fff3d3',
  snow = '#fffbef',
  honey = '#f5b64c',
  navy = '#25455a',
  wood = '#ad6642',
  terracotta = '#df5c39',
  teal = '#1e878b'
const reefs = ['#cca782', '#ebce9b', '#ebc685', '#be9879']
const leaves = ['#338669', '#80b657', '#5d9e56', '#abd054']

// Irregular boulders and an overhanging strip of grass break the shoreline.
function islet(k, x, z, w, d, grass = '#91bf60', height = 0.32) {
  const p = k.part
  p('cylinder', '#dfb475', x, 0.001, z, w * 2.08, 0.258, d * 2.08)
  p('cylinder', '#ffe0a3', x, height * 0.46, z, w * 2, height * 0.8, d * 2)
  p('cylinder', grass, x, height - 0.043, z, w * 1.884, 0.092, d * 1.884)
  const n = Math.ceil(11 * (w + d))
  for (let j = 0; j < n; j++) {
    const a = (j * 2 * pi) / n
    const c = Math.cos(a),
      s = Math.sin(a)
    const r = 0.146 + 0.116 * (1 + Math.cos(j * 4.36 + x))
    if (j % 9 < 7) p('rock', reefs[j % 4], x + c * w, 0.043, z + s * d, r * 1.25, r, r * 1.16, 0, 0.14, j * 0.74)
    if (j % 7 < 3 && grass !== '#feda92')
      p('leaf', leaves[j % 4], x + c * w * 0.91, height, z + s * d * 0.91, r, r * 0.79, r)
  }
}
function tree(k, x, y, z, s, bloom = false) {
  const p = k.part
  p('cylinder', wood, x, y + 0.19 * s, z, 0.086 * s, 0.4 * s)
  const foliage = bloom ? ['#ee8275', '#ffb891', '#ffceac'] : ['#22755d', '#418e54', '#8cba4d']
  for (const [i, [dx, h, dz]] of [
    [-0.091, 0.466, -0.03],
    [0.087, 0.5, 0.065],
    [0.022, 0.65, -0.044],
  ].entries()) {
    p('rock', foliage[i], x + s * dx, y + s * h, z + dz * s, s * 0.445, s * 0.482, s * 0.444, 0, 0.15, i)
  }
}
function pine(k, x, y, z, s) {
  k.part('cylinder', wood, x, y + s * 0.131, z, s * 0.058, s * 0.26)
  k.part('ball', '#216252', x, y + s * 0.512, z, s * 0.284, s * 0.877, s * 0.267)
  k.part('leaf', '#43865a', x - s * 0.018, y + s * 0.685, z + s * 0.016, s * 0.23, s * 0.75, s * 0.236)
}
function palm(k, x, y, z, s) {
  k.part('cylinder', wood, x, y + 0.392 * s, z, 0.081 * s, 0.803 * s, -0.094)
  for (let i = 0; i < 9; i++) {
    const a = 2.4 * i,
      h = i % 2
    k.part(
      'leaf',
      leaves[i % 4],
      x + s * (0.037 + 0.208 * Math.sin(a)),
      y + s * (0.744 + h * 0.121),
      z + s * 0.21 * Math.cos(a),
      0.19 * s,
      0.107 * s,
      0.716 * s,
      0,
      h ? -0.286 : 0.376,
      a,
    )
  }
}
function parasol(k, x, z, s, color) {
  const p = k.part
  p('cylinder', wood, x, 0.51, z, 0.028, 0.56)
  for (let j = 0; j < 6; j++) p('parasol', j % 2 ? cream : color, x, 0.745, z, s, 0.192, s, 0, 0, (j * pi) / 3)
  p('ball', honey, x, 0.856, z, 0.069)
  for (const a of [-1, 1]) {
    p('box', cream, x + a * 0.124, 0.332, z + 0.28, 0.202, 0.06, 0.5)
    p('box', color, x + a * 0.124, 0.395, z + 0.185, 0.164, 0.04, 0.274, 0, 0.51)
  }
}
function boardwalk(k, x, z, w, d, y = 0.205) {
  const p = k.part,
    n = Math.ceil(d / 0.155)
  for (let i = 0; i < n; i++)
    p('box', i % 2 ? '#d88f57' : '#e4a96a', x, y, z - d / 2 + (d * (i + 0.5)) / n, w, 0.085, d / n - 0.008)
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      p('cylinder', wood, x + a * w * 0.448, 0.116, z + b * d * 0.44, 0.086, 0.498)
      p('cylinder', cream, x + a * w * 0.448, 0.365, z + b * d * 0.44, 0.093, 0.052)
    }
}

// Porticoes, shutters, roof terraces and striped shop canopies.
function villa(k, x, y, z, scale, wall, roof, floors = 2, yaw = 0, awning = false) {
  const p = k.local(x, y, z, scale, yaw).part
  const h = floors * 0.34
  p('box', wall, 0, h / 2, 0, 0.79, h, 0.632)
  for (let i = 0; i < floors; i++) {
    const a = i * 0.34
    p('box', cream, 0, a + 0.02, 0, 0.835, 0.05, 0.683)
    for (const side of [-1, 1]) {
      for (const v of [-0.25, 0, 0.25]) {
        p('pane', navy, v, a + 0.17, side * 0.323, 0.117, 0.195, 0.021)
        p('box', '#ffefbb', v - 0.02, a + 0.197, side * 0.337, 0.036, 0.105, 0.014)
        p('box', snow, v, a + 0.069, side * 0.339, 0.171, 0.034, 0.066)
      }
      for (const dz of [-0.15, 0.15]) p('pane', teal, side * 0.402, a + 0.18, dz, 0.028, 0.192, 0.127)
    }
  }
  p('box', snow, 0, h, 0, 0.864, 0.053, 0.705)
  p('hip', roof, 0, h + 0.151, 0, 0.924, 0.285, 0.763)
  p('box', roof, 0, h + 0.288, 0, 0.448, 0.038, 0.336)
  for (const d of [-1, 1]) {
    for (let j = 1; j < 5; j++)
      p('box', roof, 0, h + 0.301 - 0.056 * j, d * (0.14 + 0.046 * j), 0.405 + j * 0.093, 0.041, 0.029)
  }
  p('box', cream, 0.241, h + 0.274, -0.104, 0.103, 0.254, 0.107)
  p('box', roof, 0.241, h + 0.397, -0.104, 0.134, 0.046, 0.127)
  if (awning) {
    for (let j = -3; j <= 3; j++) {
      const color = j % 2 === 0 ? snow : roof
      p('box', color, j * 0.11, 0.29, 0.411, 0.111, 0.039, 0.248, 0, 0.32)
      p('box', color, j * 0.11, 0.231, 0.518, 0.109, 0.075, 0.03)
    }
  }
}
function clockTower(k, x, y, z, s) {
  const p = k.local(x, y, z, s).part
  p('box', '#f4bd72', 0, 0.667, 0, 0.557, 1.34, 0.547)
  for (const side of [-1, 1]) {
    for (const j of [-1, 1]) p('box', cream, 0.24 * side, 0.68, j * 0.24, 0.098, 1.35, 0.094)
    for (let j = 0; j < 2; j++) p('pane', navy, 0, 0.233 + j * 0.387, side * 0.283, 0.194, 0.219, 0.024)
  }
  for (const dy of [0.745, 1.31]) p('box', cream, 0, dy, 0, 0.682, 0.088, 0.675)
  p('cylinder', navy, 0, 1.04, 0.304, 0.44, 0.088, 0.44, 0, pi / 2)
  p('beacon', cream, 0, 1.04, 0.351, 0.358, 0.022, 0.358, 0, pi / 2)
  p('box', navy, 0.037, 1.083, 0.373, 0.027, 0.142, 0.024, -0.62)
  p('box', navy, -0.041, 1.06, 0.373, 0.027, 0.104, 0.024, 1.1)
  p('hip', teal, 0, 1.437, 0, 0.78, 0.237, 0.75)
  p('cylinder', cream, 0, 1.588, 0, 0.361, 0.243)
  p('dome', '#249399', 0, 1.7, 0, 0.498, 0.546, 0.498)
  p('cylinder', honey, 0, 1.997, 0, 0.045, 0.302)
  p('bulb', honey, 0, 2.17, 0, 0.116)
  p('halo', '#ffd069', 0, 2.17, 0, 0.78)
  for (let i = 0; i < 8; i++) {
    const a = (i * pi) / 4
    p('bulb', cream, 0.2 * Math.cos(a), 1.69, 0.2 * Math.sin(a), 0.056)
    p('box', honey, 0.164 * Math.cos(a), 1.612, 0.164 * Math.sin(a), 0.045, 0.203, 0.045)
  }
}
function spinning(scene, tick, x, y, z, yaw, speed, build) {
  const pivot = new T.Group(),
    rotor = new T.Group()
  pivot.position.set(x, y, z)
  pivot.rotation.y = yaw
  scene.add(pivot)
  pivot.add(rotor)
  const parts = kit(rotor)
  build(parts)
  parts.finish()
  rotor.children.forEach((mesh) => (mesh.castShadow = false))
  tick.push((t) => {
    rotor.rotation.z = speed * t
  })
  return rotor
}
function mill(k, scene, tick, x, z) {
  islet(k, x, z, 0.838, 1.051)
  const p = k.part
  p('cylinder', cream, x, 0.777, z, 0.69, 0.934)
  p('cone', terracotta, x, 1.408, z, 0.837, 0.477)
  p('box', navy, x, 0.51, z + 0.327, 0.197, 0.4, 0.066)
  p('cylinder', '#ec9970', x, 1.112, z, 0.713, 0.07)
  spinning(scene, tick, x, 1.176, z + 0.407, -0.21, -0.49, ({ part }) => {
    part('ball', honey, 0, 0, 0.067, 0.172)
    for (let j = 0; j < 4; j++) {
      const a = (j * pi) / 2
      part('box', wood, Math.sin(a) * 0.438, Math.cos(a) * 0.438, 0, 0.049, 0.882, 0.055, -a)
      part(
        'box',
        snow,
        Math.sin(a) * 0.57 - 0.083 * Math.cos(a),
        Math.cos(a) * 0.57 + 0.083 * Math.sin(a),
        0.005,
        0.14,
        0.564,
        0.038,
        -a,
      )
      part(
        'box',
        terracotta,
        Math.sin(a) * 0.81 - 0.082 * Math.cos(a),
        Math.cos(a) * 0.81 + 0.082 * Math.sin(a),
        0.025,
        0.136,
        0.057,
        0.011,
        -a,
      )
    }
  })
  pine(k, x + 0.53, 0.32, z - 0.24, 0.767)
  tree(k, x - 0.44, 0.32, z + 0.31, 0.82)
  tree(k, x + 0.38, 0.32, z + 0.44, 0.58, true)
}

function fair(k, scene, tick, x, z) {
  islet(k, x, z, 0.83, 1.049)
  for (const side of [-1, 1]) {
    k.pole(teal, [x, 0.987, z], [x + side * 0.432, 0.292, z + 0.19], 0.118)
    k.pole(teal, [x, 0.987, z], [x + side * 0.372, 0.292, z - 0.219], 0.092)
  }
  const seats = []
  const wheel = spinning(scene, tick, x, 1.064, z + 0.158, 0.236, 0.147, ({ part, pole }) => {
    part('ring', terracotta, 0, 0, 0, 1.59, 1.59, 1.59)
    for (let j = 0; j < 40; j++) {
      const a = (j * pi) / 20
      const x = 0.674 * Math.cos(a),
        y = 0.674 * Math.sin(a)
      part('bulb', j % 2 ? '#fff2d6' : '#ffaf5f', x, y, 0.087, 0.047)
      if (!(j % 4)) part('halo', '#ffad5a', x, y, 0.102, 0.35)
    }
    part('ring', cream, 0, 0, 0.05, 1.427, 1.427, 1.427)
    part('cylinder', honey, 0, 0, 0.03, 0.296, 0.282, 0.296, 0, pi / 2)
    part('ball', snow, 0, 0, 0.149, 0.16)
    for (let i = 0; i < 10; i++) {
      const a = (i * pi) / 5
      const x = Math.cos(a) * 0.768,
        y = Math.sin(a) * 0.768
      pole(cream, [0, 0, 0.047], [x, y, 0], 0.032)
      seats.push(new T.Vector3(x, y, 0.043))
    }
  })
  const pods = new T.InstancedMesh(new T.BoxGeometry(0.205, 0.168, 0.189), new T.MeshStandardMaterial(), 10)
  wheel.parent.add(pods)
  seats.forEach((_, i) => pods.setColorAt(i, new T.Color([terracotta, honey, teal, '#e47967', navy][i % 5])))
  const matrix = new T.Matrix4(),
    seat = new T.Vector3()
  tick.push(() => {
    seats.forEach((location, i) => {
      seat.copy(location).applyQuaternion(wheel.quaternion)
      pods.setMatrixAt(i, matrix.makeTranslation(seat.x, seat.y - 0.076, seat.z))
    })
    pods.instanceMatrix.needsUpdate = true
  })
  tree(k, x + 0.45, 0.32, z + 0.365, 0.67, true)
  tree(k, x - 0.52, 0.32, z + 0.41, 0.664)
  villa(k, x, 0.32, z + 0.617, 0.552, cream, terracotta, 1, 0, true)
}

function yacht(k, x, z, s, yaw) {
  const p = k.local(x, 0.004, z, s, yaw).part
  p('hull', navy, 0, 0.023, 0, 1.786, 0.264, 0.663)
  p('hull', cream, 0, 0.126, 0, 1.835, 0.207, 0.675)
  p('cylinder', '#db9562', 0, 0.222, 0, 1.684, 0.032, 0.591)
  for (const d of [-1, 1]) {
    p('cylinder', snow, d * 0.661, 0.305, 0, 0.031, 0.157)
    p('box', cream, d * 0.679, 0.362, 0, 0.109, 0.045, 0.35)
  }
  p('halo', '#ffa544', 0, 0.425, 0.285, 1.045, 0.639, 1)
  p('box', terracotta, -0.086, 0.222, 0, 1.039, 0.074, 0.524)
  p('box', snow, -0.14, 0.374, 0, 0.746, 0.314, 0.412)
  for (let i = -1; i <= 1; i++)
    for (const a of [-1, 1]) p('pane', navy, -0.136 + i * 0.222, 0.389, a * 0.208, 0.172, 0.134, 0.034)
  p('box', cream, -0.122, 0.548, 0, 0.915, 0.072, 0.5)
  p('box', teal, 0.247, 0.391, 0, 0.037, 0.176, 0.373, 0, 0, 0)
  p('cylinder', navy, -0.223, 0.672, 0, 0.105, 0.246)
  p('cylinder', terracotta, -0.223, 0.808, 0, 0.127, 0.069)
}
function sail(scene, tick, x, z, s, yaw, colour) {
  const craft = new T.Group(),
    pieces = kit(craft)
  boat(pieces, 0, 0, 0, s, colour)
  pieces.finish()
  scene.add(craft)
  craft.children.forEach((o) => (o.castShadow = false))
  tick.push((t) => {
    craft.position.set(x + 0.05 * Math.sin(t * 0.351 + z), 0.034 + 0.029 * Math.sin(t * 1.44 + x), z)
    craft.rotation.set(0.041 * Math.cos(t * 1.14), yaw, 0.052 * Math.sin(t * 1.46))
  })
}
// Low lanterns and a fountain on the waterfront square.
function plaza(k) {
  const p = k.part
  p('cylinder', cream, -0.053, 0.484, 0.532, 0.542, 0.122)
  p('cylinder', '#48bfc5', -0.053, 0.552, 0.532, 0.444, 0.028)
  p('cylinder', cream, -0.053, 0.643, 0.532, 0.092, 0.186)
  p('hull', cream, -0.053, 0.729, 0.532, 0.321, 0.108)
  p('ball', honey, -0.053, 0.844, 0.532, 0.126)
  for (const x of [-1.01, -0.574, 0.362, 0.885]) {
    const z = 1.041 - 0.145 * Math.abs(x)
    p('cylinder', navy, x, 0.51, z, 0.031, 0.482)
    p('bulb', '#fff0ad', x, 0.776, z, 0.137)
    p('halo', '#ff9f3c', x, 0.776, z + 0.04, 0.82)
    p('cone', navy, x, 0.861, z, 0.166, 0.088)
  }
}
function port(k, scene, tick) {
  // Pastel old town faces the opening in the south quay.
  islet(k, -0.066, 0.055, 2.219, 1.161, '#b5c678', 0.364)
  plaza(k)
  const y = 0.365
  k.part('cylinder', '#ebce92', -0.036, 0.395, -0.087, 3.459, 0.19, 1.623)
  for (const [x, z, h] of [
    [-1.62, 0.16, 1.07],
    [0.874, -0.618, 1.037],
    [1.328, -0.491, 1.104],
    [1.99, 0.056, 0.946],
    [-0.678, -0.545, 1.142],
    [-1.627, -0.371, 1.036],
  ])
    pine(k, x, y, z, h)
  villa(k, -1.106, 0.46, 0.074, 0.888, '#ffcc88', terracotta, 2, 0.256, true)
  villa(k, -0.596, 0.46, -0.069, 0.79, '#ffb699', '#c8452c', 2, -0.021)
  villa(k, 0.621, 0.46, -0.081, 0.879, '#f6c169', terracotta, 3, -0.152)
  villa(k, 1.294, 0.417, 0.093, 0.879, cream, '#d96845', 2, -0.35, true)
  villa(k, 0.934, y, 0.494, 0.721, '#f6bca0', '#bb5534', 1, -0.174, true)
  clockTower(k, -0.064, 0.484, -0.078, 0.897)
  for (const [x, z, h] of [
    [-0.812, 0.614, 0.78],
    [-1.464, 0.451, 0.814],
    [1.467, 0.498, 0.676],
    [0.478, 0.465, 0.688],
    [-1.94, -0.061, 0.787],
  ])
    tree(k, x, y, z, h, x > 0)
  boardwalk(k, -0.119, 0.991, 0.572, 0.824, 0.332)
  boardwalk(k, -0.041, 1.387, 1.828, 0.306, 0.303)
  sail(scene, tick, 1.671, 0.992, 0.617, 0.65, honey)
  yacht(k, -1.564, 1.002, 0.487, -0.397)
}

function fort(k, x, z) {
  const p = k.part
  p('box', '#ffdeb3', x, 0.648, z, 0.877, 0.687, 0.932)
  p('hip', '#c94537', x, 1.094, z, 1.028, 0.412, 1.043)
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      const u = x + a * 0.397,
        v = z + b * 0.369
      p('cylinder', cream, u, 0.772, v, 0.32, 0.916)
      p('cone', '#d54b42', u, 1.464, v, 0.451, 0.633)
      p('ball', honey, u, 1.782, v, 0.07)
      p('pane', navy, u, 0.963, v + 0.164, 0.059, 0.141, 0.023)
    }
  p('box', wood, x, 0.57, z + 0.47, 0.29, 0.496, 0.041)
  flag(k, x, 1.289, z, 1.058, teal)
}
function promenade(k, scene, tick) {
  regatta(scene, tick)
  // Detached islands sit in the four broad bays between the routes.
  mill(k, scene, tick, 5.61, -2.064)
  fair(k, scene, tick, -5.63, 1.976)
  islet(k, 5.664, 2.387, 0.779, 0.973)
  lighthouse(k, 5.689, 0.316, 2.368, 1.56)
  pine(k, 5.224, 0.319, 2.173, 1.051)
  tree(k, 6.048, 0.319, 2.732, 0.756)
  tree(k, 5.357, 0.32, 2.86, 0.543, true)
  islet(k, -5.633, -2.091, 0.801, 1.153, '#feda92')
  palm(k, -5.84, 0.297, -2.44, 1.003)
  palm(k, -5.345, 0.297, -2.289, 0.788)
  parasol(k, -5.723, -1.952, 0.643, terracotta)
  sail(scene, tick, -2.976, -3.596, 0.661, 0.219, teal)
  sail(scene, tick, 2.995, 3.594, 0.692, -0.22, terracotta)
  yacht(k, -2.966, 3.631, 0.614, 0.038)
  // Clusters deliberately leave gaps to reveal open water and the turn arrows.
  for (const [cx, cz] of [
    [-5.372, -6.663],
    [0.025, -6.709],
    [5.419, -6.764],
  ]) {
    islet(k, cx, cz, 2.393, 0.934, '#94bb5d', 0.332)
    for (const a of [-1, 1]) {
      tree(k, cx + a * 1.494, 0.331, cz + 0.19, 1.13, cx > 0)
      pine(k, cx + a * 1.83, 0.331, cz - 0.176, 1.185)
    }
  }
  boardwalk(k, -7.975, -6.587, 0.697, 1.767)
  yacht(k, -8.847, -6.886, 0.962, 1.233)
  villa(k, -5.731, 0.33, -6.428, 0.586, cream, teal, 1, 0.091, true)
  for (let i = 0; i < 6; i++)
    palm(k, -6.467 + i * 0.474, 0.32, -6.862 + 0.272 * Math.sin(2.31 * i), 1.09 + (i % 3) * 0.192)
  villa(k, -0.937, 0.332, -6.598, 0.926, '#eca776', '#bc4f34', 2, 0.186, true)
  villa(k, -0.105, 0.332, -6.802, 1.064, '#f6c87c', terracotta, 3, 0, true)
  villa(k, 0.821, 0.332, -6.665, 0.982, cream, teal, 2, -0.19, true)
  villa(k, 4.742, 0.332, -6.717, 1.084, '#ffd6af', '#db6767', 2, 0.162, true)
  villa(k, 5.714, 0.332, -6.546, 1.023, '#f9938c', terracotta, 1, -0.11, true)
  tree(k, 6.458, 0.332, -6.854, 1.858, true)
  boardwalk(k, 2.984, -6.749, 0.557, 1.757)
  yacht(k, 2.971, -7.895, 0.636, 0.03)
  sail(scene, tick, -2.645, -7.393, 0.793, 0.341, terracotta)
  for (const side of [-1, 1]) {
    const x = side * 5.694
    islet(k, x, 6.74, 2.537, 0.956, '#feda92')
    palm(k, x - 1.834, 0.305, 7.221, 1.021)
    palm(k, x + 1.772, 0.305, 7.186, 1.141)
    palm(k, x + 1.424, 0.305, 7.31, 0.773)
    if (side === 1) {
      for (let j = -1; j <= 1; j++)
        parasol(k, x + j * 0.93, 6.916 + 0.131 * Math.sin(j * 4.7), 0.804, j === 0 ? teal : terracotta)
    } else {
      villa(k, x - 0.891, 0.316, 6.926, 0.796, cream, '#df7552', 1, 0.286, true)
      villa(k, x - 0.202, 0.316, 6.929, 0.716, cream, teal, 1, 0.051, true)
      parasol(k, x + 0.734, 6.989, 0.639, honey)
      tree(k, x + 0.272, 0.31, 7.265, 0.65, true)
    }
    boardwalk(k, side * 2.46, 6.933, 0.82, 2.32)
    sail(scene, tick, side * 1.414, 7.207, 1.136, side * 0.851, teal)
  }
  for (const side of [-1, 1]) {
    islet(k, side * 9.698, -2.467, 0.996, 2.596)
    islet(k, side * 9.727, 3.027, 1.094, 1.917)
    for (let i = 0; i < 6; i++) {
      const z = -4 + i * 0.638,
        x = side * (9.59 + 0.213 * Math.cos(i * 1.935))
      if (i % 3 === 1) villa(k, x, 0.322, z, 0.943, cream, side < 0 ? teal : terracotta, 2, -side * 1.18)
      else tree(k, x, 0.321, z, 1.356, i % 3 === 0)
    }
    if (side === -1) {
      fort(k, -9.763, 3.102)
      for (const n of [-1, 1]) {
        tree(k, -9.522, 0.33, 3.068 + n * 1.047, 1.252, true)
        pine(k, -10.014, 0.33, 3.136 + n * 0.866, 1.295)
      }
    } else {
      for (let i = 0; i < 4; i++)
        palm(k, 9.542 + 0.192 * Math.sin(i * 3), 0.325, 1.862 + i * 0.693, 1.286 + (i % 2) * 0.378)
    }
    sail(scene, tick, side * 9.72, 0.605, 0.885, -1.17, honey)
  }
  festoon(k, [-7.22, 7.4], [-4.25, 7.39], 1.15, 9)
  festoon(k, [4.02, 7.46], [7.48, 7.44], 1.2, 10)
  festoon(k, [-1.64, -6.127], [1.55, -6.111], 1.039, 9)
  festoon(k, [-10.18, 1.997], [-9.01, 3.988], 1.21, 7)
  festoon(k, [9.21, 1.653], [9.21, 4.138], 1.426, 7)
  for (const side of [-1, 1]) {
    const x = side * 2.46
    for (const dx of [-0.365, 0.365]) {
      k.part('bulb', '#ffec9a', x + dx, 0.432, 7.943, 0.098, 0.142, 0.098)
      k.part('halo', '#ffaa4f', x + dx, 0.45, 7.943, 0.847)
    }
  }
  // Two open-water excursions regularly pass the jetties.
  for (const side of [-1, 1]) {
    const ferry = new T.Group(),
      hull = kit(ferry)
    yacht(hull, 0, 0, 1.176, side === 1 ? 0 : pi)
    hull.finish()
    ferry.children.forEach((m) => (m.castShadow = false))
    scene.add(ferry)
    tick.push((t) => {
      ferry.position.set(
        side * (((t * 0.763 + (side === 1 ? 6 : 15)) % 30) - 15),
        0.034 + 0.017 * Math.sin(t * 1.62),
        side * 8.83,
      )
      ferry.rotation.z = 0.021 * Math.sin(t * 1.543)
    })
  }
}
export function haven(k, scene, tick, double) {
  port(k, scene, tick)
  if (double) promenade(k, scene, tick)
  else {
    mill(k, scene, tick, 4, -1.09)
    fair(k, scene, tick, -4.0, 1.05)
    sail(scene, tick, -2.91, -2.61, 1.11, 0.219, teal)
    sail(scene, tick, 3.402, 2.513, 1.015, -0.22, terracotta)
  }
}
