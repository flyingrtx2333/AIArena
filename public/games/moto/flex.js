// Decode only the two lattice samples around the playhead. Keys are absolute
// millimetre displacements, so rewinding never integrates a second simulation.
const samples = new WeakMap()
function decode(key, length) {
  if (samples.has(key)) return samples.get(key)
  const delta = new Float32Array(length)
  const bytes = Uint8Array.from(atob(key[1]), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < bytes.length; i += 8) {
    const j = 3 * view.getUint16(i, true)
    for (let axis = 0; axis < 3; axis++) delta[j + axis] = view.getInt16(i + 2 + 2 * axis, true) * 0.001
  }
  samples.set(key, delta)
  return delta
}

const poses = new WeakMap()
export function shellAt(field, time) {
  if (!field || time < field.keys[0][0]) return null
  const { keys, size } = field
  let lo = 0,
    hi = keys.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (keys[mid][0] <= time) lo = mid
    else hi = mid
  }
  const a = keys[lo],
    b = keys[hi]
  const t = !b || a[1] === b[1] ? a[0] : time
  const last = poses.get(field)
  if (last?.t === t) return last
  const start = decode(a, size[0] * size[1] * size[2] * 3)
  let delta = start
  if (t > a[0]) {
    const end = decode(b, start.length),
      u = (t - a[0]) / (b[0] - a[0])
    delta = new Float32Array(start.length)
    for (let i = 0; i < start.length; i++) delta[i] = start[i] + (end[i] - start[i]) * u
  }
  // Compressive strain along the length of the bonnet. Use neighbouring
  // nodes, so a translated but unstressed panel cannot develop a fold.
  let strain
  if (field.max[2] > 2) {
    const nz = size[2],
      dz = (field.max[2] - field.min[2]) / (nz - 1)
    strain = new Float32Array(delta.length / 3)
    for (let i = 0; i < strain.length; i++) {
      const a = i % nz ? i - 1 : i,
        b = i % nz === nz - 1 ? i : i + 1
      strain[i] = Math.max(0, (delta[3 * a + 2] - delta[3 * b + 2]) / ((b - a) * dz))
    }
  }
  const pose = { field, t, delta, strain }
  poses.set(field, pose)
  return pose
}

// Static trilinear skin weights keep adjacent panels, their gaskets and
// attached trim continuous. The original vertices are never overwritten.
function skin(field, xyz) {
  const { min, max, size } = field
  const stride = [size[1] * size[2] * 3, size[2] * 3, 3]
  const weights = new Float32Array((xyz.length / 3) * 8)
  const offsets = new Uint16Array(weights.length)
  const f = [0, 0, 0]
  for (let i = 0, k = 0; i < xyz.length; i += 3) {
    let base = 0
    for (let j = 0; j < 3; j++) {
      const p = ((xyz[i + j] - min[j]) / (max[j] - min[j])) * (size[j] - 1)
      const index = Math.max(0, Math.min(size[j] - 2, Math.floor(p)))
      f[j] = Math.max(0, Math.min(1, p - index))
      base += index * stride[j]
    }
    for (let corner = 0; corner < 8; corner++, k++) {
      let w = 1,
        off = base
      for (let j = 0; j < 3; j++) {
        const high = corner & (1 << j)
        if (high) off += stride[j]
        w *= high ? f[j] : 1 - f[j]
      }
      offsets[k] = off
      weights[k] = w
    }
  }
  return ({ delta, strain }, out) => {
    for (let i = 0, k = 0; i < xyz.length; i += 3) {
      let x = xyz[i],
        y = xyz[i + 1],
        z = xyz[i + 2]
      let crush = 0
      for (let n = 0; n < 8; n++, k++) {
        const j = offsets[k],
          w = weights[k]
        x += w * delta[j]
        y += w * delta[j + 1]
        z += w * delta[j + 2]
        if (strain) crush += w * strain[j / 3]
      }
      // Sub-cell buckling of thin sheet metal after yield. Bound it by the
      // shortening measured in the lattice and fade into the chassis rails.
      if (crush > 0.055 && xyz[i + 2] > 1.22) {
        const load = Math.min(1, (crush - 0.055) * 6) * Math.min(1, (xyz[i + 2] - 1.22) * 2.2)
        const ridge = xyz[i + 2] + xyz[i] * 0.29 + 0.046 * Math.sin(xyz[i] * 14 + xyz[i + 1] * 5)
        const fold = load * (0.022 * Math.sin(ridge * 24) + 0.031 * Math.max(0, Math.cos(ridge * 33)))
        y += fold * Math.min(1, Math.max(0, (xyz[i + 1] - 0.38) * 2.75))
        x += fold * xyz[i] * 0.63
        z -= fold * 0.41
      }
      out[i] = x
      out[i + 1] = y
      out[i + 2] = z
    }
  }
}

export function attachment(pose, x, y, z) {
  const xyz = [x, y, z]
  if (pose) skin(pose.field, xyz)(pose, xyz)
  return xyz
}

const bindings = new WeakMap()
export function flexMesh(geometry, pose, source = geometry) {
  const { position, normal } = geometry.attributes
  let bind = bindings.get(geometry)
  if (!bind && !pose) return
  if (!bind) {
    bind = {
      rest: source.attributes.position.array.slice(),
      normals: source.attributes.normal?.array.slice(),
    }
    bindings.set(geometry, bind)
  }
  if (bind.pose === pose) return
  bind.pose = pose
  if (pose) {
    if (bind.field !== pose.field) {
      bind.field = pose.field
      bind.apply = skin(pose.field, bind.rest)
    }
    bind.apply(pose, position.array)
    if (normal) geometry.computeVertexNormals()
  } else {
    position.copyArray(bind.rest)
    if (normal) {
      normal.copyArray(bind.normals)
      normal.needsUpdate = true
    }
  }
  position.needsUpdate = true
}
