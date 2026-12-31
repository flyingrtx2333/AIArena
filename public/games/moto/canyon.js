import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

const { sin, cos, PI } = Math
const { smoothstep } = T.MathUtils

// Local 1K WebP transcodes of Poly Haven CC0 scans:
// https://polyhaven.com/a/cliff_side (Dario Barresi, James Ray Cock, Jenelle van Heerden)
// https://polyhaven.com/a/sandy_gravel_02 (Dario Barresi)
export async function loadCanyon(loader) {
  return Promise.all(
    ['cliff_side', 'cliff_side_nor_gl', 'sandy_gravel_02'].map(async (id, i) => {
      const map = await loader.loadAsync('/games/moto/' + id + '.webp')
      if (i !== 1) map.colorSpace = T.SRGBColorSpace
      map.wrapS = map.wrapT = T.RepeatWrapping
      map.anisotropy = 4
      return map
    }),
  )
}

function geometry(vertices, texels, indices, colors) {
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(texels, 2))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Shared joint lines run through all sediment layers. Recessed ledges erode
// independently of vertical fractures. Give each face continuous bedding UVs.
function outcrop(variant) {
  const random = seeded(5988 + variant)
  const verts = [],
    uv = [],
    index = [],
    colors = []
  const count = 20
  const layers = [
    [-0.31, 1, 0.3],
    [0.05, 0.96, 0.74],
    [0.26, 0.81, 0.89],
    [0.31, 0.72, 0.65],
    [0.33, 0.76, 1],
    [0.56, 0.7, 1],
    [0.64, 0.58, 0.93],
    [0.68, 0.61, 1],
    [0.93, 0.55, 1],
    [1, 0.48, 1],
  ]
  const blocks = Array.from({ length: count }, (_, i) => {
    const a = (i * 2 * PI) / count
    const radius = 0.83 + random() * 0.17
    return [
      Math.sign(cos(a)) * Math.pow(Math.abs(cos(a)), 0.71) * radius,
      Math.sign(sin(a)) * Math.pow(Math.abs(sin(a)), 0.71) * radius,
      sin(3 * a) * 0.03 + random() * 0.065,
      radius,
    ]
  })
  for (const [j, [elevation, edge, ao]] of layers.entries()) {
    const offset = verts.length / 3
    for (let i = 0; i <= count; i++) {
      const [x, z, dy, joint] = blocks[i % count]
      const r = edge * (1 + (random() - 0.5) * 0.095)
      const y = elevation + (dy - 0.04) * edge + 0.095 * x * r + sin(j * 2) * 0.008
      verts.push(x * r, y, z * r)
      const k = ao * (0.94 + (joint - 0.9) * 1.5)
      colors.push(k, k, k)
      uv.push((i * 4) / count + sin(j * 0.08) * 0.12, (y - 0.11 * x * r) * 1.36)
      if (j && i) {
        const p = offset + i,
          q = p - count - 1
        index.push(q - 1, p - 1, q, q, p - 1, p)
      }
    }
    const a = offset * 3
    verts.splice(a + 3 * count, 3, ...verts.slice(a, a + 3))
  }
  // Give mesa caps their own planar projection. Projecting the bedding
  // across the cap stretches the cliff scan into radial streaks overhead.
  const cap = verts.length / 3
  verts.push(0, 1.015, 0)
  uv.push(0.5, 0.5)
  colors.push(1, 1, 1)
  for (let i = 0; i <= count; i++) {
    const k = 3 * (cap - count - 1 + i)
    verts.push(...verts.slice(k, k + 3))
    uv.push(0.5 + verts[k], 0.5 + verts[k + 2])
    colors.push(0.94, 0.94, 0.94)
    if (i) index.push(cap, cap + i + 1, cap + i)
  }
  return geometry(verts, uv, index, colors)
}

const verge = (s, x, side) =>
  -0.09 +
  smoothstep(x, 7.2, 18) * (0.7 + sin(s * 0.12 + x * 0.33) * 0.62 + 0.44 * sin(s * 0.28 - x * side)) +
  smoothstep(x, 13, 32) * (1.35 + sin(s * 0.062 + side) * 1.5 + cos(s * 0.09 + x * 0.4)) -
  smoothstep(x, 31, 68) * 42

function bank(group, path, strip, length, side, map, shade) {
  const widths = [6.85, 7.1, 8, 9, 11, 13, 15, 17, 20, 23, 27, 31, 37, 45, 56, 68]
  if (side === -1) widths.reverse()
  const lanes = widths.map((x) => [side * x, (s) => verge(s, x, side)])
  const earth = new T.MeshStandardMaterial({
    map,
    roughness: 0.94,
    aoMap: shade,
    color: '#f3e1cc',
    aoMapIntensity: 0.4,
    vertexColors: true,
  })
  earth.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      diffuseColor.rgb *= .32+.68*texture2D(aoMap,vAoMapUv).r;`,
    )
  }
  earth.addEventListener('dispose', () => shade.dispose())
  const mesh = strip(group, path, -80, length, lanes, earth, 5, 2)
  const { uv } = mesh.geometry.attributes
  const occ = uv.clone(),
    colors = []
  for (let i = 0; i < uv.count; i++) {
    const x = widths[i % widths.length]
    const s = uv.getY(i) * 5
    const patch = sin(s * 0.39 + x) * 0.11 + sin(s * 0.67 + x * 2.7) * 0.09 + cos(s * 0.061 - x * 0.44) * 0.18
    const pigment = 0.82 + patch * smoothstep(x, 7, 10)
    colors.push(pigment, pigment * 0.94, pigment * 0.97)
    uv.setX(i, (x * side) / 5)
    occ.setXY(i, x / 68, 1 - (s + 80) / (length + 80))
  }
  mesh.geometry.setAttribute('uv1', occ)
  mesh.geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
}

// Terrain space stays stable through camera cuts, unlike screen-space shading.
// Bake the large-scale shadow under shrubs and undercuts once for each bank.
function occlusion(length, draw) {
  const shade = paint(256, 4096, (ctx, w, h) => {
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, w, h)
    ctx.scale(w / 68, h / (length + 80))
    ctx.translate(0, 80)
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    gradient.addColorStop(0, '#261201')
    gradient.addColorStop(0.43, '#411805aa')
    gradient.addColorStop(1, '#42130400')
    ctx.fillStyle = gradient
    draw((s, x, width, depth, strength) => {
      ctx.save()
      ctx.translate(x, s)
      ctx.scale(width, depth)
      ctx.globalAlpha = strength
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    })
  })
  shade.channel = 1
  shade.wrapS = shade.wrapT = T.ClampToEdgeWrapping
  return shade
}

// Segmented, ribbed saguaro. Each arm bends up from the trunk, with smaller
// ribs on the growing tips and a deeper green in the valley between ribs.
function saguaro() {
  const verts = [],
    uv = [],
    index = [],
    colors = []
  const n = 16
  function stem(side, base, end) {
    const trunk = !side
    const x = side * 0.165
    const rings = trunk
      ? [
          [0, base, 0.051],
          [0, 0.36, 0.064],
          [0, 0.89, 0.055],
        ]
      : [
          [0, base, 0.044],
          [x * 0.74, base + 0.018, 0.042],
          [x, base + 0.089, 0.044],
        ]
    rings.push(
      [x * 1.05, end - 0.044, trunk ? 0.048 : 0.034],
      [x * 1.05, end - 0.012, 0.026],
      [x * 1.05, end, 0],
    )
    rings.forEach(([xx, y, r], j) => {
      const next = rings[j + 1] || rings[j],
        prev = rings[j - 1] || rings[j]
      const angle = Math.atan2(next[0] - prev[0], next[1] - prev[1])
      for (let i = 0; i < n; i++) {
        const phi = (2 * PI * i) / n
        const radius = i % 2 ? r : r * 0.92
        const k = verts.length / 3
        verts.push(xx + radius * cos(phi) * cos(angle), y - radius * cos(phi) * sin(angle), radius * sin(phi))
        uv.push(i / n, y)
        const light = (i % 2 ? 1 : 0.5) * (0.29 + smoothstep(y, 0, 0.88) * 0.7)
        colors.push(light * 0.76, light, light * 0.75)
        if (j) {
          const prevCol = i ? k - 1 : k + n - 1
          index.push(prevCol - n, prevCol, k - n, k - n, prevCol, k)
        }
      }
    })
  }
  stem(0, -0.13, 1)
  stem(1, 0.33, 0.76)
  stem(-0.8, 0.46, 0.86)
  return geometry(verts, uv, index, colors)
}

// The acacia crown and the agaves have fixed, curved intersecting lobes.
// Their silhouettes and shadows are independent of the spectator's camera.
function brush(tree) {
  const [x, y, w, h] = tree ? [5, 91, 730, 527] : [10, 706, 588, 461]
  const verts = [],
    uv = [],
    index = [],
    colors = []
  for (let axis = 0; axis < 3; axis++) {
    for (let j = 0; j <= 2; j++) {
      for (let i = 0; i <= 4; i++) {
        const u = i / 4,
          v = j / 2
        const a = (axis * PI) / 2 + (u - 0.5) * 0.45
        const k = verts.length / 3
        const r = (u - 0.5) * (1 + v * 0.1)
        // An arched upper canopy covers both lobes from above.
        const crown = axis === 2
        if (crown) {
          const rise = 0.88 - (r * r + (v - 0.5) ** 2) * 1.27
          verts.push(-r * 0.85, rise, (v - 0.5) * 0.78)
        } else verts.push(cos(a) * r, v - 0.093, sin(a) * r)
        const mirrored = axis ? 1 - u : u
        const t = crown && tree ? 0.36 + 0.64 * v : v
        uv.push((x + mirrored * w) / 1254, 1 - (y + (1 - t) * h) / 1254)
        const c = crown ? 0.93 : 0.5 + v * 0.5
        colors.push(c, c, c)
        if (i && j) index.push(k - 6, k - 5, k, k - 6, k, k - 1)
      }
    }
  }
  return geometry(verts, uv, index, colors)
}

// Broad dry bunches taper to wind-bent straw tips. Instances are grouped
// into road sections, so that only nearby blades are sent to the GPU.
function bunchGrass() {
  const random = seeded(381)
  const verts = [],
    uv = [],
    index = [],
    colors = []
  for (let i = 0; i < 21; i++) {
    const a = random() * 2 * PI,
      spread = random() * 0.43,
      h = 0.46 + random() * 0.8 - spread
    for (const [offset, r, y] of [
      [-0.048, spread * 0.45, -0.18],
      [0.048, spread * 0.45, -0.18],
      [0, spread + 0.17, h],
    ]) {
      verts.push(cos(a) * r - sin(a) * offset + y * 0.16, y, sin(a) * r + cos(a) * offset)
      uv.push(r, y)
      const c = y < 0 ? 0.25 : 1.25
      colors.push(c, c, c)
    }
    index.push(3 * i, 3 * i + 1, 3 * i + 2)
  }
  return geometry(verts, uv, index, colors)
}

function plantBank(path, d, track, shadow, patches) {
  const random = seeded(track.sun + d)
  const end = track.length + 180
  const add = (key, s, x, w, h, color, depth = w) => {
    const p = path(s, d * x, verge(s, x, d))
    p.slope = 0
    const page = Math.floor((s + 80) / 145)
    patches[page] ??= { trees: [], aloe: [], cacti: [], grass: [] }
    patches[page][key].push([p, w, h, depth, random() * PI, color])
    if (key !== 'grass') shadow(s, x, w * 0.69, w * 0.63, 0.76)
    else shadow(s, x, w * 0.61, w * 0.68, 0.73)
  }
  for (let s = -52; s < end; s += 6 + random() * 8) {
    const w = 3.8 + random() * 5.8,
      x = 11 + random() * 14
    if (sin(s * 0.036 + d) > 0.29 || random() < 0.32)
      add('trees', s, x, w, w * (0.59 + random() * 0.23), random() < 0.5 ? '#ddddb5' : '#bcd9b7')
    else if (random() > 0.15) {
      const size = 2 + random() * 3
      add(
        'cacti',
        s,
        8.8 + random() * 4.2,
        size * (0.57 + random() * 0.37),
        size,
        random() < 0.5 ? '#9d9e48' : '#94a671',
      )
    }
  }
  for (let s = -52; s < end; s += 1.2 + random() * 2.7) {
    const x = 11 + random() * 13
    const w = 1 + random() * 3.6
    const plant = sin(s * 0.14 + d) > 0.4 ? 'trees' : 'aloe'
    add(plant, s, x, w, w * (0.25 + random() * 0.25), random() < 0.52 ? '#d8deb1' : '#cdd0c2')
  }
  for (let s = -52; s < end; s += 1.3 + random() * 2.2) {
    const x = 8.1 + random() ** 2 * 8
    const w = 0.72 + random() * 1.47
    const lush = sin(s * 0.14 + d * 0.4) > 0.05
    if (lush || random() < 0.4)
      add('aloe', s, x, w, w * (0.52 + random() * 0.25), lush ? '#dce1d2' : '#ffd39f')
    const count = lush ? 9 : 5
    for (let j = 0; j < count; j++) {
      const scale = 0.17 + random() ** 2 * 0.6
      add(
        'grass',
        s + random() * 3,
        7.38 + random() ** 2 * 7.5,
        scale * 1.45,
        scale,
        lush ? '#ad975c' : '#cf9855',
      )
    }
  }
}

function thickets(group, atlas, batch, patches) {
  const leaves = new T.MeshLambertMaterial({
    map: atlas,
    emissiveMap: atlas,
    emissive: 0x959595,
    color: 0xc7c7c7,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: 0.42,
  })
  const stem = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 })
  const straw = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  const blades = bunchGrass(),
    trees = brush(true),
    aloe = brush(false),
    cacti = saguaro()
  const sections = patches.map((rows) => {
    const normal = [
      batch(group, trees, leaves, rows.trees, true),
      batch(group, cacti, stem, rows.cacti, true),
    ]
    const fine = [batch(group, aloe, leaves, rows.aloe, true), batch(group, blades, straw, rows.grass)]
    return [...normal, ...fine].filter(Boolean).map((mesh) => {
      mesh.computeBoundingSphere()
      return { mesh, range: mesh.boundingSphere.radius + (fine.includes(mesh) ? 90 : 260) }
    })
  })
  group.userData.cullPlants = (eye) => {
    for (const section of sections) {
      for (const { mesh, range } of section)
        mesh.visible = mesh.boundingSphere.center.distanceToSquared(eye) < range * range
    }
  }
}

export function canyon(group, path, track, rand, atlas, strip, batch, scans) {
  const [sediment, normal, sand] = scans.map((tex) => tex.clone())
  // Fill the floor below valleys on wide overhead views. A coarse world
  // grid avoids turning the far edges of a tight bend back onto the road.
  const bounds = new T.Box3()
  for (let s = -80; s <= track.length + 280; s += 30) bounds.expandByPoint(path(s).pos)
  bounds.expandByScalar(180)
  const size = bounds.getSize(new T.Vector3())
  const floor = new T.PlaneGeometry(size.x, size.z, Math.ceil(size.x / 16), Math.ceil(size.z / 16)).rotateX(
    -PI / 2,
  )
  const center = bounds.getCenter(new T.Vector3())
  floor.translate(center.x, -21, center.z)
  const { position, uv } = floor.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      z = position.getZ(i)
    position.setY(i, -21 + sin(x * 0.09 + z * 0.036) * 4 + cos(z * 0.12 + x * 0.05) * 2.5)
    uv.setXY(i, x / 16, z / 16)
  }
  floor.computeVertexNormals()
  group.add(new T.Mesh(floor, new T.MeshLambertMaterial({ map: sand, color: '#c4b8ab' })))
  const rock = new T.MeshStandardMaterial({
    map: sediment,
    normalMap: normal,
    normalScale: new T.Vector2(1.22, 1.22),
    vertexColors: true,
    roughness: 0.93,
  })
  rock.addEventListener('dispose', () => normal.dispose())
  const end = track.length + 260
  const patches = []
  const crags = [[], [], []],
    boulders = []
  for (const d of [-1, 1]) {
    const shade = occlusion(end, (shadow) => {
      for (let s = -54; s < end; s += 88 + rand() * 124) {
        const height = 10 + rand() * 19
        const center = 24 + rand() * 11
        const depth = 11 + rand() * 14
        for (let j = -3; j < 4; j++) {
          const a = s + j * depth * (0.36 + rand() * 0.31)
          const x = center + rand() * 8 - 6
          const h = height * (1 - Math.abs(j) * 0.19) * (0.65 + rand() * 0.66)
          const span = h * 0.35 + 5 + rand() * 9
          const width = depth * (0.55 + rand() * 0.34)
          const tint = new T.Color('#ffd5bc').multiplyScalar(0.72 + rand() * 0.56)
          const p = path(a, d * x, 0)
          p.slope = 0
          const variant = Math.floor(rand() * 3)
          const spin = rand() * 0.36 - 0.18
          // Limit the end of each ledge on the inside of a tight bend.
          // The smallest legal turn radius is 64 m.
          const offset = width * Math.abs(sin(spin)) + (width * width) / 106
          const radius = Math.min(x - 8 - offset, span)
          crags[variant].push([p, radius, h, width, spin, tint])
          shadow(a, x, radius * 1.35, width * 1.25, 0.77)
        }
      }
      for (let s = -60; s < end; s += 1.7 + rand() * 3.3) {
        const x = 8.3 + rand() * 10
        const radius = Math.min(x - 7.5, 0.26 + rand() ** 3 * 3.4)
        const p = path(s, d * x, verge(s, x, d) - radius * 0.15)
        const color = new T.Color('#ffe4d1').multiplyScalar(0.81 + rand() * 0.64)
        boulders.push([p, radius, radius * (0.45 + rand() * 0.47), radius * 0.84, rand() * PI, color])
        shadow(s, x, radius * 1.48, radius * 1.43, 0.87)
      }
      plantBank(path, d, track, shadow, patches)
    })
    bank(group, path, strip, end, d, sand, shade)
  }
  crags.forEach((rows, i) => batch(group, outcrop(i), rock, rows, true))
  const pebbles = new T.DodecahedronGeometry(1, 0)
  const point = pebbles.attributes.position
  const tint = []
  for (let i = 0; i < point.count; i++) {
    const y = point.getY(i)
    const k = 0.55 + 0.45 * y
    tint.push(k, k, k)
    point.setY(i, y + sin(7 * point.getX(i)) * 0.16)
  }
  pebbles.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  pebbles.computeVertexNormals()
  batch(group, pebbles, rock, boulders, true)
  thickets(group, atlas, batch, patches)
}
