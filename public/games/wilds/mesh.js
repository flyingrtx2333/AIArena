import * as T from '/three.module.min.js'
import { B, R, CHUNK, SEA, hash, foliage } from './world.js'
import { textureId, sprayTile } from './tiles.js'

// Normal and two tangent axes. Corners are wound counterclockwise from outside.
const faces = [
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, -1],
    [-1, 0, 0],
    [0, 1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
].map(([n, u, v], light) => ({
  n,
  light,
  points: [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([a, b]) => {
    const du = u.map((i) => i * a),
      dv = v.map((i) => i * b)
    return [n.map((d, i) => (1 + d + du[i] + dv[i]) * 0.5), du, dv]
  }),
}))
const corners = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
]
// Reuse the scratch space across all chunks. Each chunk keeps exactly its visible faces.
let buffer = new Float32Array(36 * 8192)
let indices = new Uint32Array(6 * 8192)
let count
function reserve() {
  if (count * 36 === buffer.length) {
    const next = new Float32Array(buffer.length * 2)
    next.set(buffer)
    buffer = next
    const more = new Uint32Array(indices.length * 2)
    more.set(indices)
    indices = more
  }
}
function vertex(i, x, y, z, tile, ambient, sun, kind, tint) {
  let k = (count * 4 + i) * 9
  buffer[k++] = x
  buffer[k++] = y
  buffer[k++] = z
  const margin = kind === 7 ? 1 : 8
  buffer[k++] = ((tile % 8) * 32 + margin + corners[i][0] * (32 - 2 * margin)) / 256
  buffer[k++] = ((tile >> 3) * 32 + margin + corners[i][1] * (32 - 2 * margin)) / 128
  buffer[k++] = ambient
  buffer[k++] = sun
  buffer[k++] = kind
  buffer[k] = tint
}
function quad(flip = false) {
  let k = count * 6
  const v = count++ * 4
  indices[k++] = v
  indices[k++] = v + 1
  indices[k++] = flip ? v + 3 : v + 2
  indices[k++] = flip ? v + 1 : v
  indices[k++] = v + 2
  indices[k] = v + 3
}
// One small blade, rosette or flower template is shared by all of its
// instances in a chunk. Coordinates are local to the foot of the plant.
function plant(kind) {
  const data = [],
    indices = []
  const point = (x, y, z, c, gain) => {
    data.push(x, y, z, c[0] * gain, c[1] * gain, c[2] * gain, y)
    return data.length / 7 - 1
  }
  function leaf(a, r, h, out, w, drop, colour, offset = 0) {
    const u = Math.sin(a),
      v = Math.cos(a)
    const x = u * r,
      z = v * r
    const base = point(x - w * 0.48 * v, offset, z + w * 0.48 * u, colour, 0.39)
    point(x + w * 0.48 * v, offset, z - w * 0.48 * u, colour, 0.45)
    const mx = x + u * out * 0.38,
      mz = z + v * out * 0.38,
      my = offset + h * 0.67
    point(mx - w * v, my, mz + w * u, colour, 0.81)
    point(mx + w * v, my, mz - w * u, colour, 0.73)
    point(x + u * out, offset + h - drop, z + v * out, colour, 1.12)
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3, base + 2, base + 3, base + 4)
  }
  if (kind === 0) {
    for (let i = 0; i < 8; i++) {
      const f = hash(i, 23, 2)
      leaf(
        i * 2.4,
        hash(i, 5) * 0.099,
        0.118 + 0.228 * f,
        0.048 + 0.115 * (1 - f),
        0.006 + 0.008 * hash(i, 8),
        0,
        [0.46 + 0.16 * f, 0.628 + 0.088 * f, 0.267 + 0.07 * f],
      )
    }
  } else if (kind === 1) {
    for (let i = 0; i < 12; i++) {
      const t = i / 12
      leaf(i * 2.4, 0.012, 0.25 + 0.33 * t, 0.46 - 0.31 * t, 0.068 - 0.025 * t, 0.17 * (1 - t), [
        0.22 + 0.19 * t,
        0.489 + 0.154 * t,
        0.231 + 0.05 * t,
      ])
    }
  } else {
    const green = [0.26, 0.56, 0.126]
    for (let i = 0; i < 3; i++) leaf(i * 2.4, 0, 0.165, 0.13, 0.031, 0.02, green, 0.035 * i)
    for (let k = 0; k < 2; k++) {
      const dx = 0.011 * k,
        dz = 0.011 * (1 - k)
      const n = point(-dx, 0, -dz, green, 0.51)
      point(dx, 0, dz, green, 0.51)
      point(-dx, 0.43, -dz, green, 1)
      point(dx, 0.43, dz, green, 1)
      indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3)
    }
    for (let i = 0; i < 7; i++) {
      const a = (i * 2 * Math.PI) / 7,
        u = Math.sin(a),
        v = Math.cos(a)
      const tip = 0.45 + 0.018 * Math.sin(3 * a)
      const n = point(0, 0.422, 0, [1, 0.58, 0.09], 1)
      point(0.068 * u - 0.031 * v, tip, 0.068 * v + 0.031 * u, [1, 0.89, 0.65], 1)
      point(0.068 * u + 0.031 * v, tip, 0.068 * v - 0.031 * u, [1, 0.92, 0.82], 1)
      point(0.097 * u, tip + 0.005, 0.097 * v, [1, 0.99, 0.95], 1)
      indices.push(n, n + 1, n + 2, n + 1, n + 2, n + 3)
    }
  }
  return { data: new Float32Array(data), indices }
}
const templates = [plant(0), plant(1), plant(2)]
function instances(kind, roots, box) {
  const geometry = new T.InstancedBufferGeometry()
  const { data, indices } = templates[kind]
  const shape = new T.InterleavedBuffer(data, 7)
  geometry.setAttribute('position', new T.InterleavedBufferAttribute(shape, 3, 0))
  geometry.setAttribute('blade', new T.InterleavedBufferAttribute(shape, 4, 3))
  geometry.setIndex(indices)
  const locations = new T.InstancedInterleavedBuffer(new Float32Array(roots), 8)
  geometry.setAttribute('root', new T.InterleavedBufferAttribute(locations, 4, 0))
  geometry.setAttribute('growth', new T.InterleavedBufferAttribute(locations, 4, 4))
  geometry.instanceCount = roots.length / 8
  geometry.boundingSphere = box.getBoundingSphere(new T.Sphere())
  geometry.boundingSphere.radius += 1.2
  return geometry
}
export function greenery(cells, seed) {
  const groups = [[], [], []]
  const box = new T.Box3(),
    p = new T.Vector3()
  for (let i = 0; i < cells.length; i += 4) {
    const x = cells[i],
      y = cells[i + 1],
      z = cells[i + 2],
      shade = cells[i + 3]
    box.expandByPoint(p.set(x + 0.5, y, z + 0.5))
    const clump = 0.48 + 0.28 * Math.sin(0.74 * x + 0.49 * z) + 0.24 * Math.cos(1.06 * z - 0.38 * x)
    const r = hash(x, z, seed + 89)
    const lush = (0.54 + 0.79 * clump + 0.4 * r) * (shade ? 0.76 : 1)
    const total = 10 + Math.floor(6 * clump)
    for (let j = 0; j < total; j++) {
      const k = seed + j * 7
      const px = x + hash(x, z, k),
        pz = z + hash(x, z, k + 1)
      const a = hash(x, z, k + 2) * 6.283,
        f = hash(x, z, k + 3)
      const dry = 0.5 + 0.5 * Math.sin(px * 1.13 - pz * 0.81)
      groups[0].push(
        px,
        y - 0.012,
        pz,
        a,
        0.74 + f * 0.69,
        lush * (0.54 + f * 0.71),
        0.77 + 0.23 * dry + 0.13 * f,
        shade ? 0.86 : 1,
      )
    }
    if (shade ? r < 0.43 : r < 0.047 && clump > 0.52) {
      groups[1].push(
        x + 0.22 + hash(x, z, 5) * 0.56,
        y,
        z + 0.22 + hash(x, z, 6) * 0.56,
        r * 43,
        0.76 + r,
        0.67 + 0.5 * clump,
        0.83,
        0.96,
      )
    } else if (!shade && r < 0.137 && clump > 0.28) {
      const petal = hash(x >> 2, z >> 2, seed + 33)
      for (let j = 0; j < 3; j++) {
        const a = r * 36 + j * 2.4
        groups[2].push(
          x + 0.5 + 0.27 * Math.sin(a),
          y,
          z + 0.5 + 0.27 * Math.cos(a),
          a,
          1,
          0.77 + 0.39 * hash(x, z, j),
          petal,
          -1,
        )
      }
    }
  }
  return groups.map((roots, kind) => (roots.length ? instances(kind, roots, box) : null)).filter(Boolean)
}

// Horizontal strips only across the original inlet and ocean. Digging inland
// below sea level opens dry caves instead of cutting through a global plane.
export function coastline(world) {
  const points = []
  for (let z = -R - 100; z < R + 100; z++) {
    let start = null
    for (let x = -R - 100; x <= R + 100; x++) {
      if (x < R + 100 && world.base(x, z) < SEA) {
        if (start === null) start = x
      } else if (start !== null) {
        points.push(start, 0, z, start, 0, z + 1, x, 0, z, x, 0, z, start, 0, z + 1, x, 0, z + 1)
        start = null
      }
    }
  }
  return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))
}

// Material classes consumed by landVertex, landFragment and the depth pass.
function surfaceKind(id) {
  if (foliage(id)) return 5
  if (id === B.grass) return 6
  if (id === B.log || id === B.birch) return 8
  if (id === B.lamp) return 1
  if (id === B.ore) return 4
  return 0
}

export function meshChunk(world, cx, cz) {
  count = 0
  const cells = []
  const x0 = cx * CHUNK,
    z0 = cz * CHUNK
  for (let x = x0; x < x0 + CHUNK; x++)
    for (let z = z0; z < z0 + CHUNK; z++) {
      const top = world.top(x, z)
      for (let y = 0; y < top; y++) {
        const id = world.get(x, y, z)
        if (!id) continue
        if (
          id === B.grass &&
          y >= SEA &&
          !world.get(x, y + 1, z) &&
          !world.get(x, y + 2, z) &&
          (top === y + 1 || foliage(world.get(x, top - 1, z)))
        )
          cells.push(x, y + 1, z, Number(top !== y + 1))
        const kind = surfaceKind(id)
        const tint =
          id === B.grass || foliage(id)
            ? 0.975 + hash(x, z, y) * 0.052 + 0.048 * Math.sin(x * 0.48 + z * 0.24)
            : 1
        for (const { n, light, points } of faces) {
          const a = x + n[0],
            b = y + n[1],
            c = z + n[2]
          const next = world.get(a, b, c)
          if (b < 0 || (next && (!foliage(next) || foliage(id)))) continue
          reserve()
          const tile = textureId(id, n[1])
          const roof = world.top(a, c)
          const open = roof <= b ? 1 : foliage(world.get(a, roof - 1, c)) ? 0.89 : roof - b > 6 ? 0.48 : 0.77
          let diagonal = 0
          for (let i = 0; i < 4; i++) {
            const [p, u, v] = points[i]
            const s = world.get(a + u[0], b + u[1], c + u[2]) ? 1 : 0
            const t = world.get(a + v[0], b + v[1], c + v[2]) ? 1 : 0
            const corner = world.get(a + u[0] + v[0], b + u[1] + v[1], c + u[2] + v[2]) ? 1 : 0
            const ao = 1 - (s && t ? 3 : s + t + corner) * 0.137
            diagonal += i % 2 ? ao : -ao
            vertex(
              i,
              x + p[0],
              y + p[1],
              z + p[2],
              tile,
              ao * open,
              light,
              kind,
              tint,
            )
          }
          quad(diagonal > 0)
          if (foliage(id)) {
            const sprays = id === B.pine ? 1 : 1 + Number(hash(x + y, z, light) < 0.48)
            for (let sprig = 0; sprig < sprays; sprig++) {
              const seed = light * 71 + y * 289 + sprig * 918
              const r = hash(x, z, seed)
              // Looser, downward sweeping boughs on firs. The rooted edge of
              // each spray stays inside its own voxel, including beneath trees.
              const fir = id === B.pine
              const a = n[1] ? r * 6.283 : Math.atan2(n[2], n[0]) + (r - 0.5) * 1.56
              const dx = Math.cos(a),
                dz = Math.sin(a)
              const lean = hash(z, x, seed + 11) - 0.5
              const length = 0.55 + 0.45 * hash(x, z, seed + 34)
              const out = length * (n[1] ? 0.55 : 1)
              const lift = length * (n[1] ? n[1] * 0.86 : fir ? -0.57 + lean * 0.41 : lean * 1.46 - 0.24)
              const width = 0.39 + hash(x, z, seed + 67) * 0.29
              const tile = sprayTile(id, Number(lean > 0))
              const px = x + 0.5 + n[0] * 0.31 - dz * lean * 0.78
              const py = y + 0.5 + n[1] * 0.32 + (r - 0.5) * 0.62
              const pz = z + 0.5 + n[2] * 0.31 + dx * lean * 0.78
              reserve()
              for (let i = 0; i < 4; i++) {
                const tip = 1 - corners[i][1],
                  w = (2 * corners[i][0] - 1) * width
                vertex(
                  i,
                  px + dx * out * tip - dz * w,
                  py + lift * tip + w * (r - 0.5) * 0.85,
                  pz + dz * out * tip + dx * w,
                  tile,
                  (0.8 + 0.2 * tip) * open,
                  light,
                  7,
                  tint * (1.02 + 0.15 * tip),
                )
              }
              quad()
            }
          }
        }
      }
    }
  const geo = new T.BufferGeometry()
  const data = new T.InterleavedBuffer(buffer.slice(0, count * 36), 9)
  geo.setAttribute('position', new T.InterleavedBufferAttribute(data, 3, 0))
  geo.setAttribute('uv', new T.InterleavedBufferAttribute(data, 2, 3))
  geo.setAttribute('lightData', new T.InterleavedBufferAttribute(data, 4, 5))
  // Keep crown detail at the tail of the same index buffer. Distant
  // chunks skip those indices entirely without another material or draw.
  const ordered = new Uint32Array(count * 6)
  let core = 0,
    end = ordered.length
  for (let i = 0; i < count; i++) {
    let at
    if (buffer[i * 36 + 7] === 7) {
      end -= 6
      at = end
    } else {
      at = core
      core += 6
    }
    for (let k = 0; k < 6; k++) ordered[at + k] = indices[i * 6 + k]
  }
  geo.setIndex(new T.BufferAttribute(ordered, 1))
  geo.userData.core = core
  geo.computeBoundingSphere()
  return { terrain: geo, cells: new Int16Array(cells) }
}
