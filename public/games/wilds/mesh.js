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
function vertex(i, x, y, z, tile, ambient, sun, kind, tint, turn = 0) {
  let k = (count * 4 + i) * 9
  buffer[k++] = x
  buffer[k++] = y
  buffer[k++] = z
  const margin = kind === 7 ? 1 : 8
  const corner = corners[(i + turn) % 4]
  buffer[k++] = ((tile % 8) * 32 + margin + corner[0] * (32 - 2 * margin)) / 256
  buffer[k++] = ((tile >> 3) * 32 + margin + corner[1] * (32 - 2 * margin)) / 128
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
// One grass, fern, reed or flower template is shared by all of its
// instances in a chunk. Coordinates are local to the foot of the plant.
function plant(kind) {
  const data = [],
    indices = []
  const tips = []
  const point = (x, y, z, c, gain, baseX, baseZ) => {
    // The first four vertices of each blade meet in pairs at the same
    // wider foot. This leaves a single triangle with matching colour.
    const fold = kind === 0 && baseX !== undefined ? 0.56 / gain : 0
    data.push(x, y, z, c[0] * gain, c[1] * gain, c[2] * gain, fold, baseX ?? 0, baseZ ?? 0)
    return data.length / 9 - 1
  }
  function leaf(a, r, h, out, w, drop, colour, offset = 0) {
    const u = Math.sin(a),
      v = Math.cos(a)
    const x = u * r,
      z = v * r
    const dx = w * 1.43 * v,
      dz = w * 1.43 * u
    const base = point(x - w * 0.48 * v, offset, z + w * 0.48 * u, colour, 0.39, x - dx, z + dz)
    point(x + w * 0.48 * v, offset, z - w * 0.48 * u, colour, 0.45, x + dx, z - dz)
    const mx = x + u * out * 0.38,
      mz = z + v * out * 0.38,
      my = offset + h * 0.67
    point(mx - w * v, my, mz + w * u, colour, 0.81, x - dx, z + dz)
    point(mx + w * v, my, mz - w * u, colour, 0.73, x + dx, z - dz)
    point(x + u * out, offset + h - drop, z + v * out, colour, 1.12)
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
    const top = kind === 0 ? tips : indices
    top.push(base + 2, base + 3, base + 4)
  }
  if (kind === 3) {
    // Reed fans with a narrow seed head above the leaves.
    for (let i = 0; i < 11; i++) {
      const f = hash(i, 9, 3)
      leaf(2.4 * i, 0.13 * f, 0.53 + 0.52 * f, 0.36 - 0.26 * f, 0.023, 0.11 * (1 - f), [0.55, 0.67, 0.264])
    }
    for (let k = 0; k < 2; k++) {
      const u = 0.014 * k,
        v = 0.014 * (1 - k)
      const stalk = [0.52, 0.57, 0.21],
        tip = [0.72, 0.421, 0.135]
      let n = point(-u, 0, -v, stalk, 0.56)
      point(u, 0, v, stalk, 0.56)
      point(-u, 1, -v, stalk, 1)
      point(u, 1, v, stalk, 1)
      indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3)
      n = point(-u * 2, 0.94, -v * 2, tip, 0.74)
      point(u * 2, 0.94, v * 2, tip, 0.77)
      point(-u * 1.28, 1.13, -v * 1.28, tip, 1)
      point(u * 1.28, 1.13, v * 1.28, tip, 1.13)
      indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3)
    }
  } else if (kind === 0) {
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
    // Arching fern fronds. Leaflets share their attachment with the rib
    // and follow the same wind deformation as the rest of the understory.
    for (let i = 0; i < 6; i++) {
      const u = Math.sin(i * 2.4),
        v = Math.cos(i * 2.4)
      const reach = 0.58 - 0.063 * i,
        lift = 0.32 + 0.053 * i
      const green = [0.28 + 0.017 * i, 0.565 + 0.016 * i, 0.235 + 0.009 * i]
      function rib(t, side, gain, curl = 0) {
        const along = reach * t
        const y = lift * t * (2.35 - 1.48 * t) + 0.035 * t + curl
        return point(along * u + side * v, y, along * v - side * u, green, gain)
      }
      let last = rib(0, -0.012, 0.37)
      rib(0, 0.012, 0.37)
      for (let j = 1; j <= 6; j++) {
        const t = j / 6,
          light = 0.51 + 0.59 * t,
          width = 0.011 - 0.009 * t
        const next = rib(t, -width, light)
        rib(t, width, light)
        indices.push(last, last + 1, next, next, last + 1, next + 1)
        if (j >= 2) {
          const span = 0.13 * Math.sin((t - 0.13) * Math.PI)
          const left = rib(t + 0.048, -span, light * 0.97, 0.031)
          const right = rib(t + 0.025, span, light * 1.09, 0.015)
          indices.push(last, next, left, last + 1, right, next + 1)
        }
        last = next
      }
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
  return { data: new Float32Array(data), indices: tips.concat(indices), tipCount: tips.length }
}
const templates = [0, 1, 2, 3].map(plant)
function instances(kind, roots) {
  const geometry = new T.InstancedBufferGeometry()
  const { data, indices, tipCount } = templates[kind]
  const shape = new T.InterleavedBuffer(data, 9)
  geometry.setAttribute('position', new T.InterleavedBufferAttribute(shape, 3, 0))
  geometry.setAttribute('blade', new T.InterleavedBufferAttribute(shape, 4, 3))
  geometry.setAttribute('foot', new T.InterleavedBufferAttribute(shape, 2, 7))
  geometry.userData.tipCount = tipCount
  geometry.setIndex(indices)
  const locations = new T.InstancedInterleavedBuffer(new Float32Array(roots), 8)
  geometry.setAttribute('root', new T.InterleavedBufferAttribute(locations, 4, 0))
  geometry.setAttribute('growth', new T.InterleavedBufferAttribute(locations, 4, 4))
  geometry.instanceCount = roots.length / 8
  const box = new T.Box3(),
    p = new T.Vector3()
  for (let i = 0; i < roots.length; i += 8) box.expandByPoint(p.fromArray(roots, i))
  geometry.boundingBox = box
  geometry.boundingSphere = box.getBoundingSphere(new T.Sphere())
  geometry.boundingSphere.radius += kind === 0 ? 1 : 2
  return geometry
}
// Smooth patches of vigorous and dry grass. Sample at cell centres and
// add small variations per plant so the colour carries across chunk seams.
function meadow(x, z, seed) {
  const i = Math.floor(x),
    j = Math.floor(z)
  const u = x - i,
    v = z - j
  const a = u * u * (3 - 2 * u),
    b = v * v * (3 - 2 * v)
  return (
    (1 - b) * ((1 - a) * hash(i, j, seed) + a * hash(i + 1, j, seed)) +
    b * ((1 - a) * hash(i, j + 1, seed) + a * hash(i + 1, j + 1, seed))
  )
}
export function greenery(cells, seed) {
  const groups = templates.map(() => [])
  // Keep the large flowers and reeds batched per chunk. Subdivide just
  // the dense grass so off-screen patches never reach the vertex shader.
  const patches = new Map()
  for (let i = 0; i < cells.length; i += 4) {
    const x = cells[i],
      y = cells[i + 1],
      z = cells[i + 2],
      shade = cells[i + 3]
    const r = hash(x, z, seed + 89)
    // Four-by-four patches in chunk-local coordinates.
    const key = ((x & (CHUNK - 1)) >> 2) + CHUNK * ((z & (CHUNK - 1)) >> 2)
    if (!patches.has(key)) patches.set(key, [])
    const roots = patches.get(key)
    if (shade >= 2) {
      const { n } = faces[shade - 2]
      // Short sedges around a loose stand of taller reeds. Keep the
      // seeds irregularly spaced along the bank and reuse the grass mesh.
      const count = 4 + Math.floor(r * 4)
      for (let j = 0; j < count; j++) {
        const along = (hash(x, z, seed + j) - 0.5) * 0.73
        const across = 0.085 + 0.24 * hash(z, x, seed + j)
        const height = 0.36 + 0.79 * hash(x, z, j)
        groups[3].push(
          x + 0.5 + n[0] * across + n[2] * along,
          y - 0.08,
          z + 0.5 + n[2] * across - n[0] * along,
          along * 16,
          0.76 + 0.4 * hash(z, x, seed + 42 + j),
          height,
          0.78 + 0.43 * r,
          0.89,
        )
      }
      for (let j = 0; j < 11; j++) {
        const f = hash(x, z, seed + 431 + j)
        const along = (f - 0.5) * 0.94
        const across = hash(z, x, seed + 162 + j) * 0.71 - 0.33
        const size = 0.51 + 0.5 * hash(x, z, seed + 316 + j)
        roots.push(
          x + 0.5 + n[0] * across + n[2] * along,
          y - 0.02,
          z + 0.5 + n[2] * across - n[0] * along,
          f * 15,
          size,
          size * 1.18,
          0.92 + 0.35 * f,
          0.87 + 0.09 * f,
        )
      }
      continue
    }
    const clump = meadow(x * 0.33, z * 0.33, seed + 61)
    const warmth = meadow(x * 0.19, z * 0.19, seed + 101)
    const lush = (0.49 + 0.96 * clump + 0.32 * r) * (shade ? 0.76 : 1)
    const total = 10 + Math.floor(6 * clump)
    for (let j = 0; j < total; j++) {
      const k = seed + j * 7
      const px = x + hash(x, z, k),
        pz = z + hash(x, z, k + 1)
      const a = hash(x, z, k + 2) * 6.283,
        f = hash(x, z, k + 3)
      const dry = 0.71 * warmth + 0.17 * (1 - clump) + 0.12 * hash(x, z, k + 4)
      roots.push(
        px,
        y - 0.012,
        pz,
        a,
        0.74 + f * 0.69,
        lush * (0.54 + f * 0.71),
        0.56 + 0.69 * dry + 0.12 * f,
        (shade ? 0.86 : 1) * (1.04 - 0.12 * dry),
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
        0.81 + 0.18 * warmth,
        0.94,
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
  const meshes = []
  for (const roots of patches.values()) meshes.push(instances(0, roots))
  for (let i = 1; i < groups.length; i++) if (groups[i].length) meshes.push(instances(i, groups[i]))
  return meshes
}

// Horizontal strips only across the original inlet and ocean. Digging inland
// below sea level opens dry caves instead of cutting through a global plane.
export function coastline(world) {
  const points = []
  for (let z = -R - 100; z < R + 100; z++) {
    let start = null
    for (let x = -R - 100; x <= R + 100; x++) {
      if (x < R + 100 && world.base(x, z) < (world.eco ? SEA + 3 : SEA)) {
        if (start === null) start = x
      } else if (start !== null) {
        points.push(start, 0, z, start, 0, z + 1, x, 0, z, x, 0, z, start, 0, z + 1, x, 0, z + 1)
        start = null
      }
    }
  }
  // Cover open water all the way to the outer ridge without tessellating
  // the entire ocean. Only the inner strips need to follow the coastline.
  const inner = R + 100, outer = 420
  function sea(x, z, a, b) {
    points.push(x, 0, z, x, 0, b, a, 0, z, a, 0, z, x, 0, b, a, 0, b)
  }
  sea(-outer, -outer, outer, -inner)
  sea(-outer, inner, outer, outer)
  sea(-outer, -inner, -inner, inner)
  sea(inner, -inner, outer, inner)
  return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))
}

// Material classes consumed by landVertex, landFragment and the depth pass.
function surfaceKind(id) {
  if (foliage(id)) return 5
  if (id === B.grass) return 6
  if (id === B.log || id === B.birch) return 8
  if (id === B.lamp) return 1
  if (id === B.ore) return 4
  if (id === B.ice) return 9
  if (id === B.rock) return 10
  if (id === B.sand) return 11
  if (id === B.dirt) return 12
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
        if (id === B.sand && y === SEA - 1 && top === SEA && hash(x >> 1, z >> 1, world.seed + 19) < 0.29) {
          for (let face = 0; face < 4; face++) {
            const { n } = faces[face]
            if (world.base(x + n[0], z + n[2]) < SEA) {
              cells.push(x, SEA, z, face + 2)
              break
            }
          }
        }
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
          const turn = foliage(id) ? Math.floor(hash(x, z, y * 7 + light) * 4) : 0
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
            let side = light
            if (kind === 5) {
              // Outward gradient of the eight cells sharing this corner.
              // Neighbouring faces, even across chunks, agree on the normal.
              const su = world.get(x + u[0], y + u[1], z + u[2]) ? 1 : 0
              const tv = world.get(x + v[0], y + v[1], z + v[2]) ? 1 : 0
              const uv = world.get(x + u[0] + v[0], y + u[1] + v[1], z + u[2] + v[2]) ? 1 : 0
              const dn = 1 + su + tv + uv - s - t - corner
              const du = 1 + tv + t - su - s - uv - corner
              const dv = 1 + su + s - tv - t - uv - corner
              // Four bits per component above the three face bits.
              for (let axis = 0; axis < 3; axis++) {
                const g = n[axis] * dn + u[axis] * du + v[axis] * dv
                side += (g + 4) << (3 + 4 * axis)
              }
            }
            vertex(i, x + p[0], y + p[1], z + p[2], tile, ao * open, side, kind, tint, turn)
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
              // Vary a whole whorl together and taper individual boughs.
              // Alternate the spread along the fir instead of stacking
              // identical tiers. The inner silhouette stays editable.
              const whorl = hash(x >> 1, z >> 1, y + world.seed)
              const length = (fir ? 0.68 : 0.5) + 0.42 * hash(x, z, seed + 34) + 0.37 * whorl
              const out = length * (n[1] ? 0.55 : 1)
              const lift = length * (n[1] ? n[1] * 0.81 : fir ? -0.48 + lean * 0.49 : lean * 1.31 - 0.14)
              const width = (fir ? 0.39 : 0.354) + hash(x, z, seed + 67) * 0.287
              const tile = sprayTile(id, Number(lean > 0))
              const px = x + 0.5 + n[0] * 0.31 - dz * lean * 0.78
              const py = y + 0.5 + n[1] * 0.32 + (r - 0.5) * 0.62
              const pz = z + 0.5 + n[2] * 0.31 + dx * lean * 0.78
              reserve()
              for (let i = 0; i < 4; i++) {
                const tip = 1 - corners[i][1],
                  w = (2 * corners[i][0] - 1) * width * (tip ? 0.82 : 1.03)
                vertex(
                  i,
                  px + dx * out * tip - dz * w,
                  py + lift * tip + w * (r - 0.5) * 0.85,
                  pz + dz * out * tip + dx * w,
                  tile,
                  (0.8 + 0.2 * tip) * open,
                  light,
                  7,
                  tint * (0.86 + 0.21 * tip + 0.13 * whorl),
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
  // Solid faces draw first, without alpha tests. The two-sided canopy
  // follows, with the wind-blown tips at the end for distance culling.
  // WebGL reserves 0xffff for primitive restart.
  const ordered = count * 4 < 65536 ? new Uint16Array(count * 6) : new Uint32Array(count * 6)
  let solid = 0
  for (let i = 0; i < count; i++) {
    const kind = buffer[i * 36 + 7]
    if (kind !== 5 && kind !== 7) solid += 6
  }
  let opaque = 0,
    core = solid,
    end = ordered.length
  for (let i = 0; i < count; i++) {
    const kind = buffer[i * 36 + 7]
    let at
    if (kind === 7) {
      end -= 6
      at = end
    } else if (kind === 5) {
      at = core
      core += 6
    } else {
      at = opaque
      opaque += 6
    }
    for (let k = 0; k < 6; k++) ordered[at + k] = indices[i * 6 + k]
  }
  if (solid) geo.addGroup(0, solid, 0)
  if (ordered.length > solid) geo.addGroup(solid, ordered.length - solid, 1)
  geo.setIndex(new T.BufferAttribute(ordered, 1))
  geo.userData.core = core
  geo.computeBoundingSphere()
  return { terrain: geo, cells: new Int16Array(cells) }
}

// Continuous terrain beyond the editable island. Cyclic indexing shares
// positions and normals across the seam, even in the reflected view.
export function highlands(seed) {
  const slices = 768,
    rows = 76
  // Three small fir silhouettes per radial slice share the foothill draw.
  // The terrain and treeline together still fit the 16-bit index buffer.
  const stride = (rows - 1) * 6 + 9
  const positions = new Float32Array(3 * slices * (rows + 9))
  const faces = new Uint16Array(slices * stride)
  function noise(x, z) {
    const a = Math.floor(x),
      b = Math.floor(z)
    const fx = x - a,
      fz = z - b
    const t = fx * fx * (3 - 2 * fx),
      s = fz * fz * (3 - 2 * fz)
    return (
      (1 - s) * ((1 - t) * hash(a, b, seed) + t * hash(a + 1, b, seed)) +
      s * ((1 - t) * hash(a, b + 1, seed) + t * hash(a + 1, b + 1, seed))
    )
  }
  for (let i = 0; i < slices; i++) {
    const angle = (2 * Math.PI * i) / slices
    const u = Math.cos(angle),
      v = Math.sin(angle)
    // Leave the northern channel open down to the setting sun.
    const inlet = v < 0 ? Math.exp(-(((u - 0.085) / 0.167) ** 2)) : 0
    const basin = (1 - 0.91 * inlet) * (1 - 0.63 * Math.max(v, 0) ** 2)
    const massif = noise(4 * u + 11, 4 * v + 38)
    const saddle = noise(3 * u - 7, 3 * v + 2)
    const summits = noise(9 * u, 9 * v + 8)
    const valley = noise(8 * u, 8 * v)
    let crest = i
    for (let j = 0; j < rows; j++) {
      // Close foothills get more samples than the distant watershed.
      const r = 161 + 2.42 * j + 0.013 * j * j,
        x = r * u,
        z = r * v
      const a = x + 19 * noise(x * 0.024, z * 0.024),
        b = z + 24 * noise(x * 0.017 + 13, z * 0.017)
      // Offset the three ridgelines independently so saddles open onto
      // a second range. The near edge always starts below the sea.
      const warp = 32 * noise(a * 0.016, b * 0.016) - 16
      const fore = Math.max(0, 1 - Math.abs(r - 200 + warp) / 42)
      const middle = Math.max(0, 1 - Math.abs(r - 258 - warp * 1.4) / 65)
      const back = Math.max(0, 1 - Math.abs(r - 344 + warp * 1.1) / 78)
      const near = fore * (13 + 38 * valley)
      const hill = middle * (25 + 78 * saddle)
      const peak = back * (39 + 94 * massif + 46 * summits)
      const profile = (Math.max(near, hill, peak) + (near + hill + peak) * 0.14) * basin
      const ridge = 1 - Math.abs(noise(a * 0.019, b * 0.019) * 2 - 1)
      const rock = 1 - Math.abs(noise(a * 0.046, b * 0.046) * 2 - 1)
      const rough = 0.54 + 0.32 * ridge + 0.14 * rock + 0.067 * (noise(x * 0.18, z * 0.18) - 0.5)
      const h = SEA - 4 + Math.min(1, j / 6) * profile * rough
      const k = j * slices + i
      positions[3 * k] = x
      positions[3 * k + 1] = h
      positions[3 * k + 2] = z
      if (j < 20 && h > positions[3 * crest + 1]) crest = k
      if (j + 1 < rows) {
        const next = i + 1 === slices ? k + 1 - slices : k + 1
        const start = i * stride + j * 6
        faces[start] = k
        faces[start + 1] = next
        faces[start + 2] = k + slices
        faces[start + 3] = next
        faces[start + 4] = next + slices
        faces[start + 5] = k + slices
      }
    }
    for (let j = 0; j < 3; j++) {
      const k = j === 2 ? i + slices * (3 + Math.floor(hash(i, j, seed) * 14)) : crest
      const scatter = hash(i, j, seed + 63) + 0.79 * j - 0.88
      const x = positions[k * 3] - scatter * v,
        y = positions[k * 3 + 1],
        z = positions[k * 3 + 2] + scatter * u
      const r = hash(i, j, seed + 27)
      const height = y > SEA + 2 && y < 58 ? 0.35 + (0.71 + 1.18 * valley) * r : 0
      const width = height * 0.45
      const t = rows * slices + i * 9 + j * 3
      const start = i * stride + (rows - 1) * 6 + j * 3
      positions.set([
        x + width * v, y - 0.87, z - width * u,
        x - width * v, y - 0.87, z + width * u,
        x, y + height, z,
      ], t * 3)
      faces.set([t, t + 1, t + 2], start)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setIndex(new T.BufferAttribute(faces, 1))
  geometry.computeVertexNormals()
  // Keep continuous normals across the ridge, but let both cameras cull
  // the sectors behind them. Only the index ranges and bounds differ.
  const sectors = [],
    sectorSize = faces.length / 16
  for (let start = 0; start < faces.length; start += sectorSize) {
    const part = new T.BufferGeometry()
    part.setAttribute('position', geometry.attributes.position)
    part.setAttribute('normal', geometry.attributes.normal)
    const ids = faces.subarray(start, start + sectorSize)
    part.setIndex(new T.BufferAttribute(ids, 1))
    const bounds = new T.Box3(),
      point = new T.Vector3()
    for (const i of ids) bounds.expandByPoint(point.fromArray(positions, i * 3))
    part.boundingSphere = bounds.getBoundingSphere(new T.Sphere())
    sectors.push(part)
  }
  return sectors
}
