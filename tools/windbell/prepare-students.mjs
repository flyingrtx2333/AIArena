// Offline processing for the specific single-mesh GLBs in students.json.
// Run from the GLB directory with meshoptimizer 1.3.0 and cwebp installed.
// Input files must match the hashes and mesh layouts used for the fitting data.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const requireFromSource = createRequire(path.resolve('package.json'))
const { MeshoptSimplifier: meshopt } = await import(requireFromSource.resolve('meshoptimizer'))
const manifest = JSON.parse(fs.readFileSync(new URL('students.json', import.meta.url)))
const dist = path.resolve(process.argv[2] || 'output') + path.sep
fs.mkdirSync(dist, { recursive: true })
await meshopt.ready
const smooth = (min, max, k) => {
  let x = Math.min(1, Math.max(0, (k - min) / (max - min)))
  return x * x * (3 - 2 * x)
}
const data64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
// A standing pose may share faces at a cuff or a trouser seam. Separate the
// facing panels and stitch a recessed edge with a continuous strip on each side.
function separate(mesh, signed, accept, move) {
  const { pos, n, uv, ix } = mesh,
    keep = [],
    edges = new Map()
  const v = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  const pointkey = (i) =>
    v(i)
      .map((x) => Math.round(x * 1e5))
      .join(':')
  const side = Array.from({ length: pos.length / 3 }, (_, i) => (signed(...v(i)) > 0 ? 1 : -1))
  const add = (i, j) => {
    const a = pointkey(i),
      b = pointkey(j),
      id = a < b ? a + ';' + b : b + ';' + a
    if (edges.has(id)) edges.delete(id)
    else edges.set(id, [i, j])
  }
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i],
      b = ix[i + 1],
      c = ix[i + 2]
    if ((side[a] !== side[b] || side[b] !== side[c]) && [a, b, c].some((j) => accept(...v(j)))) {
      add(a, b)
      add(b, c)
      add(c, a)
    } else keep.push(a, b, c)
  }
  if (!edges.size) return mesh
  const p = Array.from(pos),
    norm = Array.from(n),
    tex = Array.from(uv)
  function push(i, j, pt) {
    const index = p.length / 3
    p.push(...pt)
    norm.push(...n.slice(i * 3, i * 3 + 3))
    for (let k = 0; k < 2; k++) tex.push(uv[i * 2 + k] * 0.78 + uv[j * 2 + k] * 0.22)
    return index
  }
  for (const [a, b] of edges.values()) {
    if (side[a] !== side[b]) continue
    const a1 = push(a, b, move(...v(a), side[a])),
      b1 = push(b, a, move(...v(b), side[b]))
    keep.push(a, b, a1, b, b1, a1)
  }
  return {
    pos: Float32Array.from(p),
    n: Float32Array.from(norm),
    uv: Float32Array.from(tex),
    ix: Uint32Array.from(keep),
  }
}

function convert(model, index) {
  const { name, slug, hands, skirt, profile, slope = 0 } = model
  const b = fs.readFileSync(slug + '.glb')
  if (createHash('sha256').update(b).digest('hex') !== model.sha256)
    throw Error('Unexpected source mesh ' + slug)
  const size = b.readUInt32LE(12),
    g = JSON.parse(b.toString('utf8', 20, 20 + size)),
    blob = b.subarray(28 + size)
  const buffer = (i) => {
    const a = g.bufferViews[i]
    return blob.subarray(a.byteOffset || 0, (a.byteOffset || 0) + a.byteLength)
  }
  function attribute(i) {
    const a = g.accessors[i],
      data = buffer(a.bufferView)
    const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
    return new Type(
      data.buffer,
      data.byteOffset + (a.byteOffset || 0),
      a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]
    )
  }
  const primitive = g.meshes[0].primitives[0],
    at = primitive.attributes
  let pos = attribute(at.POSITION).slice(),
    n = attribute(at.NORMAL),
    uv = attribute(at.TEXCOORD_0),
    ix = Uint32Array.from(attribute(primitive.indices))
  let count = pos.length / 3
  const min = g.accessors[at.POSITION].min[1],
    sizeY = g.accessors[at.POSITION].max[1] - min
  for (let i = 0; i < pos.length; i++) pos[i] = (pos[i] - (i % 3 === 1 ? min : 0)) / sizeY
  function center(y, d, side = 0) {
    let lo = [1, 1],
      hi = [-1, -1]
    for (let i = 0; i < pos.length; i += 3) {
      if (Math.abs(pos[i + 1] - y) > d || (side && pos[i] * side <= 0)) continue
      for (let j = 0; j < 2; j++) {
        lo[j] = Math.min(lo[j], pos[i + j * 2])
        hi[j] = Math.max(hi[j], pos[i + j * 2])
      }
    }
    return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]
  }
  let [cx, cz] = center(0.577, 0.018)
  if (model.centered) cx = 0
  if (model.splitAnkles) {
    const data = separate(
      { pos, n, uv, ix },
      (x) => x,
      (x, y) => y < 0.185,
      (x, y, z, side) => [side * 0.005, 0.08, 0.004]
    )
    ;({ pos, n, uv, ix } = data)
  }
  const radius = (y) =>
    profile
      ? profile[0] +
        (profile[1] - profile[0]) * smooth(0.47, 0.56, y) +
        (profile[2] - profile[1]) * smooth(0.56, 0.69, y)
      : 0.112
  function splitAt(y, z, sign) {
    const height = smooth(0.58, 0.446, y)
    return (
      (model.taper ? 0.06 * smooth(0.415, 0.369, y) : 0) +
      radius(y) +
      slope * height * Math.min(0.06, 0.02 - z) +
      height * sign * (model.asymmetry || 0)
    )
  }
  if (profile) {
    for (const sign of [-1, 1]) {
      const data = separate(
        { pos, n, uv, ix },
        (x, y, z) => sign * (x - cx) - splitAt(y, z - cz, sign),
        (x, y) => y > 0.356 && y < 0.683,
        (x, y, z, side) => {
          const centerZ = 0.024 * smooth(0.62, 0.45, y)
          return [cx + sign * (splitAt(y, centerZ, sign) + side * 0.003), y, cz + centerZ]
        }
      )
      ;({ pos, n, uv, ix } = data)
    }
  }
  count = pos.length / 3
  const feet = [1, -1].map((s) => center(0.025, 0.024, s))
  const pelvis = skirt ? 0.503 : 0.509
  const joints = [
    [0, pelvis, 0],
    [0, 0.629, 0],
    [0, 0.84, 0],
  ]
  const armWidth = Math.abs(center(0.724, 0.016, 1)[0]) * 2
  for (const side of [1, -1]) {
    const [ax, az] = feet[side > 0 ? 0 : 1]
    const neck = armWidth * 0.69
    const ankleX = ax - cx,
      ankleZ = az - cz - 0.03
    joints.push(
      [side * 0.05, pelvis, 0],
      [side * 0.032 + ankleX * 0.37, 0.277, ankleZ * 0.43 + 0.01],
      [ankleX, 0.057, ankleZ],
      [side * neck, 0.783, 0],
      [side * armWidth * 0.81, 0.62, 0]
    )
  }
  const weights = new Uint8Array(count * 4),
    bones = new Uint8Array(count * 4)
  const attr = new Float32Array(count * 5)
  for (let i = 0; i < count; i++) {
    const x = (pos[3 * i] -= cx),
      y = pos[3 * i + 1],
      z = (pos[3 * i + 2] -= cz),
      ax = Math.abs(x)
    attr.set([n[3 * i], n[3 * i + 1], n[3 * i + 2], uv[2 * i], uv[2 * i + 1]], 5 * i)
    const influence = []
    function add(j, w) {
      if (w > 0) influence.push([j, w])
    }
    // Between the two hips, taper influence across the crotch. Long skirts bridge the thighs.
    const side = x > 0 ? 3 : 8
    const limit = splitAt(y, z, Math.sign(x))
    const swing = !!profile
    const arm = swing ? (ax > limit && y > 0.364 ? 1 : 0) * (1 - smooth(0.695, 0.817, y)) : 0
    const sleeve = smooth(0.56, 0.669, y)
    add(side + 3, arm * sleeve)
    add(side + 4, arm * (1 - sleeve))
    const spine = smooth(0.48, 0.704, y)
    const head = smooth(0.8, 0.886, y) * (1 - smooth(0.051, 0.11, ax))
    const torso = smooth(0.42, 0.548, y)
    const upper = (1 - arm) * torso
    add(2, head * upper)
    add(1, (1 - head) * spine * upper)
    add(0, (1 - spine) * (1 - head) * upper)
    const legs = (1 - torso) * (1 - arm)
    const thigh = smooth(0.239, 0.316, y),
      calf = smooth(0.041, 0.092, y)
    const k = skirt ? smooth(0.108, 0.19, y) : smooth(0.322, 0.429, y)
    const band = skirt ? 0.123 : 0.042
    const left = (1 - k) * (x > 0 ? 1 : 0) + k * smooth(-band, band, x)
    for (const [j, w] of [
      [3, left],
      [8, 1 - left],
    ]) {
      add(j, legs * w * thigh)
      add(j + 1, legs * w * (1 - thigh) * calf)
      add(j + 2, legs * w * (1 - thigh) * (1 - calf))
    }
    const top = influence.sort((a, b) => b[1] - a[1]).slice(0, 4)
    const total = top.reduce((n, r) => n + r[1], 0)
    let rest = 255
    for (let j = 0; j < top.length; j++) {
      bones[4 * i + j] = top[j][0]
      const w = Math.min(rest, Math.round((top[j][1] / total) * 255))
      weights[4 * i + j] = w
      rest -= w
    }
    weights[4 * i] += rest
  }
  function pack(small) {
    const indices = small
      ? meshopt.simplifyWithAttributes(
          ix,
          pos,
          3,
          attr,
          5,
          [0.018, 0.018, 0.018, 0.11, 0.11],
          null,
          2250 * 3,
          0.13,
          ['Permissive', 'Prune']
        )[0]
      : ix.slice()
    const [remap, num] = meshopt.compactMesh(indices)
    if (num > 65535) throw Error(slug)
    const bytes = (values, d) => {
      const copy = new values.constructor(num * d)
      remap.forEach((dest, i) => {
        if (dest < num) copy.set(values.subarray(i * d, (i + 1) * d), dest * d)
      })
      return data64(copy)
    }
    return {
      position: bytes(
        Int16Array.from(pos, (x) => Math.round(x * 16000)),
        3
      ),
      normal: bytes(
        Int8Array.from(n, (x) => Math.round(x * 127)),
        3
      ),
      uv: bytes(
        Uint16Array.from(uv, (x) => Math.round(65535 * Math.min(1, Math.max(0, x)))),
        2
      ),
      joints: bytes(bones, 4),
      weights: bytes(weights, 4),
      triangles: data64(Uint16Array.from(indices)),
    }
  }
  function texture(index, width, q) {
    const data = buffer(g.images[g.textures[index].source].bufferView)
    const image = execFileSync(
      'cwebp',
      ['-quiet', '-q', String(q), '-resize', String(width), '0', '-o', '-', '--', '-'],
      { input: data, maxBuffer: 6000000 }
    )
    return image.toString('base64')
  }
  const id = index + 1
  const near = pack(false)
  const far = pack(true)
  const pbr = g.materials[0].pbrMetallicRoughness
  const sm = {
    id,
    hands,
    skirt,
    rest: joints.map((v) => v.map((x) => +x.toFixed(5))),
    ...far,
    color: texture(pbr.baseColorTexture.index, 320, 82),
  }
  const full = {
    ...near,
    color: texture(pbr.baseColorTexture.index, 1536, 91),
    normalMap: texture(g.materials[0].normalTexture.index, 1024, 80),
    roughness: texture(pbr.metallicRoughnessTexture.index, 512, 78),
  }
  fs.writeFileSync(dist + 'student-' + id + '.json', JSON.stringify(full) + '\n')
  return sm
}
const cast = {}
for (const [i, actor] of manifest.entries()) cast[actor.name] = convert(actor, i)
fs.writeFileSync(dist + 'student-cast.json', JSON.stringify(cast) + '\n')
