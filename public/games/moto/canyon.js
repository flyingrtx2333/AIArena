import { reserved } from './sites.js'
import { frontage } from './highway.js'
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
  const count = 37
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
    const radius = 0.84 + random() * 0.16 - 0.09 * Math.pow(sin(a * 5 + variant), 8)
    return [
      Math.sign(cos(a)) * Math.pow(Math.abs(cos(a)), 0.71) * radius,
      Math.sign(sin(a)) * Math.pow(Math.abs(sin(a)), 0.71) * radius,
      sin(3 * a) * 0.045 + random() * 0.053 + (variant === 1 ? 0.14 * sin(a * 4) : 0),
      radius,
    ]
  })
  for (const [j, [elevation, edge, ao]] of layers.entries()) {
    const offset = verts.length / 3
    for (let i = 0; i <= count; i++) {
      const [x, z, dy, joint] = blocks[i % count]
      const profile = [0.04, 0.33, 0.15, 0.52, 0.26][variant]
      const r = edge * (1 - profile * elevation) * (1 + (random() - 0.5) * 0.099)
      const y = elevation + (dy - 0.04) * edge + (0.07 + 0.11 * variant) * x * r + sin(j * 2) * 0.008
      verts.push(x * r, y, z * r)
      const k = ao * (0.86 + (joint - 0.9) * 2.88)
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
  verts.push(0, 1.026, 0)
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
  (1 - frontage(s, side)) *
    (smoothstep(x, 7.2, 18) * (0.7 + sin(s * 0.12 + x * 0.33) * 0.62 + 0.44 * sin(s * 0.28 - x * side)) +
      smoothstep(x, 13, 32) * (1.35 + sin(s * 0.062 + side) * 1.5 + cos(s * 0.09 + x * 0.4))) -
  smoothstep(x, 31, 68) * 42

// A wandering crest, steep lee slope and lower secondary ridge.
function dune(s, x, d) {
  const crest = 36 + 6 * sin(s * 0.039 + d) + 2 * sin(s * 0.079)
  const u = (x - crest) / (x < crest ? 16 : 11)
  const ridge = (9 + 4 * sin(s * 0.032 - d) + 1.3 * cos(s * 0.079)) * Math.exp(-u * u)
  const back = (13 + 5 * cos(s * 0.05 + d)) * Math.exp(-(((x - 51 + sin(s * 0.102) * 3) / 8) ** 2))
  return smoothstep(x, 15, 32) * (ridge + back)
}

function bank(group, path, strip, length, side, map, shade, dunes) {
  const widths = [6.85, 7.1, 8, 9, 11, 13, 15, 17, 20, 23, 27, 31, 37, 45, 56, 68]
  if (dunes) widths.splice(9, 6, ...Array.from({ length: 20 }, (_, i) => 22 + i * 2))
  if (side === -1) widths.reverse()
  const lanes = widths.map((x) => [side * x, (s) => verge(s, x, side) + (dunes ? dune(s, x, side) : 0)])
  const earth = new T.MeshStandardMaterial({
    map,
    roughness: 0.94,
    aoMap: shade,
    color: dunes ? '#ffe7bd' : '#f3e1cc',
    aoMapIntensity: 0.4,
    vertexColors: true,
  })
  earth.customProgramCacheKey = () => (dunes ? 'sirocco' : 'canyon')
  earth.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      ${
        dunes
          ? `
        vec2 p=vMapUv;
        float wind=sin(91.*p.x+31.*p.y+2.8*sin(p.y*8.+p.x*4.));
        float fine=1.-smoothstep(.002,.022,length(fwidth(p)));
        float sand=texture2D(map,vMapUv*1.71).g;
        float crest=smoothstep(1.8,4.2,abs(p.x));
        vec3 ochre=mix(vec3(.55,.32,.16),vec3(.95,.78,.52),.5+.28*sin(1.33*p.x+p.y*.3));
        diffuseColor.rgb*=ochre*(.8+.48*sand+wind*.075*fine)*(.68+.32*crest)*texture2D(aoMap,vAoMapUv).r;
      `
          : `
      vec3 grit=texture2D(map,vMapUv*3.61).rgb;
      float gravel=texture2D(map,vMapUv*.293).g;
      float weather=smoothstep(.12,.35,gravel);
      diffuseColor.rgb *= (.22+.78*texture2D(aoMap,vAoMapUv).r) *
         mix(vec3(.7,.51,.36),vec3(1.2,1.13,.89),weather)*(.65+grit.g*1.32);
      `
      }
      `,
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

// A crooked trunk splits into limbs of unequal reach. Foliage clusters
// share a branch tip, with alternating pitches to close gaps from above.
function mesquite(seed, tall) {
  const random = seeded(seed)
  const positions = [],
    uv = [],
    indices = [],
    colors = []
  const V = (x, y, z) => new T.Vector3(x, y, z)
  const dot = (p, u, v, k) => {
    positions.push(...p.toArray())
    uv.push(u / 1254, 1 - v / 1254)
    colors.push(k, k, k)
  }
  function limb(a, b, r, tip) {
    const axis = b.clone().sub(a).normalize()
    const e = V(1, 0, 0).cross(axis).normalize(),
      f = axis.clone().cross(e)
    const first = positions.length / 3
    for (let i = 0; i <= 7; i++) {
      const angle = (i * PI * 2) / 7
      const radial = e.clone().multiplyScalar(cos(angle)).addScaledVector(f, sin(angle))
      for (const end of [0, 1]) {
        const p = (end ? b : a).clone().addScaledVector(radial, end ? tip : r)
        dot(p, 345 + 23 * sin(angle), 593 - end * 64, 0.49 + 0.46 * end)
      }
      const j = first + i * 2
      if (i) indices.push(j - 2, j, j + 1, j - 2, j + 1, j - 1)
    }
  }
  function leaves(o, azimuth, r) {
    for (let j = 0; j < 4; j++) {
      const a = azimuth + j * 2.41,
        tilt = (j % 2 ? 1.1 : 0.23) + random() * 0.31
      const horizontal = V(cos(a), 0, sin(a)),
        vertical = V(-sin(a) * sin(tilt), cos(tilt), cos(a) * sin(tilt))
      const stem = o.clone().addScaledVector(vertical, -0.16 * r)
      const first = positions.length / 3
      const width = r * (0.76 + 0.36 * random())
      for (let row = 0; row <= 2; row++) {
        for (let col = 0; col <= 2; col++) {
          const pos = stem
            .clone()
            .addScaledVector(horizontal, (col - 1) * width)
            .addScaledVector(vertical, row * r * 0.67)
          pos.y -= (col - 1) ** 2 * r * 0.16
          dot(
            pos,
            j % 2 ? 748 - col * 370 : 5 + col * 370,
            520 - row * 219,
            (0.51 + 0.32 * row) * (0.9 + random() * 0.22),
          )
          const i = first + row * 3 + col
          if (row && col) indices.push(i - 4, i - 3, i, i - 4, i, i - 1)
        }
      }
    }
  }
  const base = V(-0.027, -0.14, 0.013),
    joint = V(0, tall ? 0.19 : 0.13, 0)
  limb(base, joint, 0.039, 0.024)
  for (let i = 0; i < 7; i++) {
    const angle = i * 2.4,
      extent = i === 6 ? 0.057 : 0.22 + random() * 0.16
    const end = V(
      cos(angle) * extent,
      0.44 + random() * (tall ? 0.19 : 0.28) + 0.1 * (i === 6),
      sin(angle) * extent,
    )
    const fork = joint.clone().lerp(end, 0.47)
    fork.y += 0.052 * random()
    limb(joint, fork, 0.018, 0.011)
    limb(fork, end, 0.011, 0.004)
    leaves(end, angle, (i === 6 ? 0.234 : 0.184) + random() * 0.069)
    const second = fork
      .clone()
      .add(V(cos(angle + 0.86) * 0.148, 0.13 + 0.14 * random(), sin(angle + 0.86) * 0.148))
    limb(fork, second, 0.008, 0.002)
    leaves(second, angle + 1, 0.119 + random() * 0.055)
  }
  return geometry(positions, uv, indices, colors)
}

function agave() {
  const verts = [],
    uv = [],
    index = [],
    colors = []
  for (let i = 0; i < 5; i++) {
    const angle = (i * PI) / 5
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 5; k++) {
        const r = (k - 2) * 0.25
        const y = j * 0.5 - 0.085
        const a = angle + y * 0.32
        const n = verts.length / 3
        verts.push(cos(a) * r, y, sin(a) * r)
        uv.push((10 + k * 147) / 1254, 1 - (1167 - j * 230) / 1254)
        const light = 0.44 + j * 0.33
        colors.push(light, light, light)
        if (j && k) index.push(n - 6, n - 5, n, n - 6, n, n - 1)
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

function plantBank(path, d, track, shadow, patches, sites) {
  const random = seeded(track.sun + d)
  const end = track.length + 180
  const add = (key, s, x, w, h, color, depth = w) => {
    if (frontage(s, d) > 0.84) return
    // Consume the original draw before clearing a lot. A local change must
    // not relocate the trees, rock faces and their shadows down the course.
    const angle = random() * PI
    if (key !== 'grass' && reserved(sites, s, d, 4)) return
    if (track.world === 'dunes' && (key === 'trees' || x > 15)) return
    const p = path(s, d * x, verge(s, x, d))
    p.slope = 0
    const page = Math.floor((s + 80) / 145)
    patches[page] ??= { trees: [], aloe: [], cacti: [], grass: [] }
    patches[page][key].push([p, w, h, depth, angle, color])
    if (key !== 'grass') shadow(s, x, w * 0.69, w * 0.63, 0.76)
    else shadow(s, x, w * 0.61, w * 0.68, 0.73)
  }
  for (let s = -52; s < end; s += 6 + random() * 8) {
    const w = 4.2 + random() * 7.9,
      x = 10 + random() * 14
    if (sin(s * 0.036 + d) > 0.29 || random() < 0.32)
      add('trees', s, x, w, w * (0.61 + random() * 0.35), random() < 0.5 ? '#ddddb5' : '#bcd9b7')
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
    emissive: 0x636661,
    color: 0xcad4bb,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: 0.55,
  })
  const stem = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 })
  const straw = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  const blades = bunchGrass(),
    trees = [mesquite(932, true), mesquite(236, false)],
    aloe = agave(),
    cacti = saguaro()
  const sections = patches.map((rows) => {
    const normal = [
      ...trees.map((geo, k) =>
        batch(
          group,
          geo,
          leaves,
          rows.trees.filter((_, j) => j % 2 === k),
          true,
        ),
      ),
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

export function canyon(group, path, track, rand, atlas, strip, batch, scans, sites) {
  const dunes = track.world === 'dunes'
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
    normalScale: new T.Vector2(0.85, 0.85),
    vertexColors: true,
    roughness: 0.93,
  })
  rock.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 bed;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      bed=(instanceMatrix*vec4(position,1.)).xyz;`,
      )
    shader.fragmentShader =
      'varying vec3 bed;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      // Metre-scaled detail runs across the breaks between ledges. The
      // coarse scan remains in bedding UVs so adjacent faces keep their grain.
      vec3 base=texture2D(map,vMapUv).rgb;
      float h=bed.y-.083*bed.x+.048*bed.z+.18*sin(dot(bed.xz,vec2(.28,.13)));
      vec2 q=vec2(bed.x*.193+bed.z*.161,h*.22);
      vec3 detail=texture2D(map,q).rgb;
      float streak=texture2D(map,vec2(q.x*.105,h*.137)).g;
      float line=.72+.28*smoothstep(.02,.15,abs(fract(h*.43)-.47));
      float cap=smoothstep(.05,.27,streak);
      vec3 stain=mix(vec3(.69,.52,.44),vec3(1.26,1.18,1.05),cap);
      diffuseColor.rgb*=sqrt(max(base*detail,vec3(.0001)))*stain*line;
    `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      vec3 layer=texture2D(normalMap,vNormalMapUv).xyz*2.-1.;
      vec3 cracks=texture2D(normalMap,q).xyz*2.-1.;
      layer.xy=clamp(layer.xy*.62+cracks.xy*.45,vec2(-.73),vec2(.73));
      normal=normalize(tbn*normalize(vec3(layer.xy,max(.67,layer.z))));
    `,
        )
  }
  rock.addEventListener('dispose', () => normal.dispose())
  const end = track.length + 260
  const patches = []
  // Keep remote rock faces out of the main, mirror and shadow passes.
  const sections = []
  function rocks(geometry, rows, range) {
    const chunks = new Map()
    for (const row of rows) {
      const page = Math.floor(row[0].station / 250)
      if (!chunks.has(page)) chunks.set(page, [])
      chunks.get(page).push(row)
    }
    for (const chunk of chunks.values()) {
      const mesh = batch(group, geometry, rock, chunk, true)
      mesh.computeBoundingSphere()
      sections.push([mesh, (mesh.boundingSphere.radius + range) ** 2])
    }
  }
  const crags = [[], [], [], [], []],
    boulders = []
  for (const d of [-1, 1]) {
    const shade = occlusion(end, (shadow) => {
      for (let s = -54; s < end; s += 88 + rand() * 124) {
        const height = 10 + rand() * 19
        const center = 24 + rand() * 11
        const depth = 11 + rand() * 14
        for (let j = -3; j < 4; j++) {
          const a = s + j * depth * (0.36 + rand() * 0.31)
          const x = center + rand() * 8 - 6 + 16 * frontage(a, d)
          const h = height * (1 - Math.abs(j) * 0.187) * (0.58 + rand() * 0.85)
          const span = h * 0.35 + 5 + rand() * 9
          const width = depth * (0.55 + rand() * 0.34)
          const tint = new T.Color('#ffd5bc').multiplyScalar(0.72 + rand() * 0.56)
          const p = path(a, d * x, 0)
          p.slope = 0
          const variant = Math.floor(rand() * crags.length)
          const spin = rand() * 0.36 - 0.18
          // Limit the end of each ledge on the inside of a tight bend.
          // The smallest legal turn radius is 64 m.
          const offset = width * Math.abs(sin(spin)) + (width * width) / 106
          if (reserved(sites, a, d, width + 5) || (dunes && j !== 0)) continue
          p.station = a
          const radius = Math.min(x - 8 - offset, span)
          crags[variant].push([p, radius, dunes ? h * 0.42 : h, width, spin, tint])
          shadow(a, x, radius * 1.35, width * 1.25, 0.77)
        }
      }
      for (let s = -60; s < end; s += 1.7 + rand() * 3.3) {
        const x = 8.3 + rand() * 10 + 18 * frontage(s, d)
        const radius = Math.min(x - 7.5, 0.26 + rand() ** 3 * 3.4)
        const p = path(s, d * x, verge(s, x, d) - radius * 0.15)
        const color = new T.Color('#ffe4d1').multiplyScalar(0.81 + rand() * 0.64)
        const height = radius * (0.45 + rand() * 0.47)
        const spin = rand() * PI
        if ((x > 11 && reserved(sites, s, d)) || (dunes && x > 15)) continue
        p.station = s
        boulders.push([p, radius, height, radius * 0.84, spin, color])
        shadow(s, x, radius * 1.48, radius * 1.43, 0.87)
      }
      plantBank(path, d, track, shadow, patches, sites)
    })
    bank(group, path, strip, end, d, sand, shade, dunes)
  }
  crags.forEach((rows, i) => rocks(outcrop(i), rows, 485))
  const pebbles = new T.IcosahedronGeometry(1, 1)
  const point = pebbles.attributes.position
  const tint = []
  for (let i = 0; i < point.count; i++) {
    const y = point.getY(i)
    const k = 0.55 + 0.45 * y
    tint.push(k, k, k)
    const x = point.getX(i),
      z = point.getZ(i)
    const k2 = 0.95 + 0.12 * sin(x * 11 + z * 4) * cos(y * 7)
    point.setXYZ(i, x * k2, (y + sin(7 * x + 3 * z) * 0.19) * k2, z * k2)
  }
  pebbles.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  pebbles.computeVertexNormals()
  rocks(pebbles, boulders, 165)
  thickets(group, atlas, batch, patches)
  const plants = group.userData.cullPlants
  group.userData.cullPlants = (eye) => {
    plants(eye)
    for (const [mesh, range] of sections) {
      mesh.visible = mesh.boundingSphere.center.distanceToSquared(eye) < range
    }
  }
}
