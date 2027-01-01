import * as T from '/three.module.min.js'

// One common frame and one set of fittings per level of detail. Frame paint is
// instanced separately so even long rows only require two bike draws per rack.
function parts() {
  const pos = [],
    normals = [],
    colors = [],
    faces = []
  function add(g, hex) {
    const offset = pos.length / 3,
      color = new T.Color(hex)
    const p = g.attributes.position,
      n = g.attributes.normal
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i))
      normals.push(n.getX(i), n.getY(i), n.getZ(i))
      colors.push(color.r, color.g, color.b)
    }
    if (g.index) for (const index of g.index.array) faces.push(index + offset)
    else for (let i = 0; i < p.count; i++) faces.push(offset + i)
  }
  function box(color, x, y, z, w, h, d) {
    add(new T.BoxGeometry(w, h, d).translate(x, y, z), color)
  }
  function tube(color, r, x, y, z, u, v, w, sides = 6) {
    const a = new T.Vector3(x, y, z),
      b = new T.Vector3(u, v, w)
    const rot = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize())
    add(
      new T.CylinderGeometry(r, r, a.distanceTo(b), sides, 1, true)
        .applyQuaternion(rot)
        .translate((x + u) / 2, (y + v) / 2, (z + w) / 2),
      color,
    )
  }
  function geometry() {
    const geo = new T.BufferGeometry()
    geo.setIndex(faces)
    for (const [key, arr] of [
      ['position', pos],
      ['normal', normals],
      ['color', colors],
    ])
      geo.setAttribute(key, new T.Float32BufferAttribute(arr, 3))
    return geo
  }
  return { add, box, tube, geometry }
}

function prototype(fine) {
  const painted = parts(),
    trim = parts()
  const frame = 0xffffff,
    rubber = 0x1d2327,
    aluminium = 0xbac4c6,
    steel = 0x445059
  const spokes = 12
  for (const z of [-0.52, 0.52]) {
    const ring = (dst, hex, r, w) =>
      dst.add(
        new T.TorusGeometry(r, w, fine ? 6 : 4, fine ? 32 : 14).rotateY(Math.PI / 2).translate(0, 0.329, z),
        hex,
      )
    ring(trim, rubber, 0.302, 0.027)
    ring(painted, frame, 0.278, 0.014)
    if (!fine) continue
    trim.tube(steel, 0.033, -0.059, 0.329, z, 0.059, 0.329, z, 10)
    for (let i = 0; i < spokes; i++) {
      const angle = (i * Math.PI * 2) / spokes
      trim.tube(
        aluminium,
        0.0035,
        0.036 * (i % 2 ? 1 : -1),
        0.329,
        z,
        0,
        0.329 + 0.274 * Math.sin(angle),
        z + 0.274 * Math.cos(angle),
        3,
      )
    }
    // Curved mudguard tucked between the fork blades.
    painted.add(
      new T.TorusGeometry(0.354, 0.022, 5, 17, Math.PI * 0.83)
        .rotateZ(0.22)
        .rotateY(Math.PI / 2)
        .scale(1.83, 1, 1)
        .translate(0, 0.329, z),
      frame,
    )
    trim.box(0xffb03c, 0, 0.462, z + 0.143, 0.016, 0.049, 0.039)
  }
  for (const side of [-1, 1]) {
    const x = 0.046 * side
    painted.tube(frame, 0.016, x, 0.33, -0.52, x, 0.68, -0.16)
    painted.tube(frame, 0.018, x, 0.33, -0.52, x, 0.302, -0.08)
    painted.tube(frame, 0.018, x, 0.33, 0.52, x, 0.666, 0.395)
    if (fine) {
      trim.tube(steel, 0.012, x, 0.31, -0.08, x, 0.31 + 0.134 * side, -0.08)
      trim.box(rubber, 0.104 * side, 0.31 + 0.134 * side, -0.08, 0.112, 0.027, 0.072)
      trim.box(0xe99c19, 0.106 * side, 0.31 + 0.134 * side, -0.117, 0.08, 0.012, 0.007)
    }
    trim.tube(steel, 0.014, 0, 1.003, 0.342, 0.216 * side, 1.072, 0.321)
    trim.tube(rubber, 0.022, 0.175 * side, 1.062, 0.322, 0.305 * side, 1.066, 0.295)
    if (fine) trim.tube(aluminium, 0.007, 0.141 * side, 1.04, 0.33, 0.256 * side, 1.025, 0.344)
  }
  painted.tube(frame, 0.035, 0, 0.302, -0.079, 0, 0.771, -0.184)
  painted.tube(frame, 0.046, 0, 0.302, -0.06, 0, 0.709, 0.395)
  painted.tube(frame, 0.031, 0, 0.637, 0.404, 0, 0.89, 0.354)
  trim.tube(aluminium, 0.022, 0, 0.878, 0.353, 0, 1.016, 0.342)
  trim.tube(aluminium, 0.024, 0, 0.72, -0.172, 0, 0.875, -0.205)
  trim.add(new T.SphereGeometry(1, 10, 6).scale(0.108, 0.035, 0.143).translate(0, 0.889, -0.181), rubber)
  trim.box(steel, 0.051, 0.337, -0.32, 0.042, 0.109, 0.522)
  trim.box(rubber, 0, 0.755, 0.594, 0.345, 0.022, 0.246)
  if (fine) {
    trim.add(
      new T.CylinderGeometry(0.102, 0.102, 0.043, 16).rotateZ(Math.PI / 2).translate(0.044, 0.309, -0.08),
      steel,
    )
    trim.tube(steel, 0.013, 0.046, 0.32, -0.26, 0.201, 0.011, -0.36)
    trim.box(0xe64b29, 0, 0.579, -0.788, 0.069, 0.062, 0.036)
    trim.box(0xffefe0, 0, 0.713, 0.682, 0.08, 0.047, 0.032)
    trim.box(rubber, 0, 1.034, 0.34, 0.089, 0.042, 0.088)
    trim.box(0xe9e2d8, 0, 1.056, 0.343, 0.054, 0.006, 0.055)
    trim.box(steel, -0.154, 1.074, 0.35, 0.065, 0.037, 0.06)
    // Tapered wire basket, folded lip and a small painted plate.
    for (const s of [-1, 1]) {
      for (let j = 0; j < 6; j++) {
        const z = 0.49 + j * 0.043
        trim.tube(steel, 0.0048, s * 0.163, 0.751, z, s * 0.198, 0.971, z + (j - 2) * 0.012, 4)
      }
      for (let j = -4; j <= 4; j++) {
        trim.tube(steel, 0.0048, j * 0.041, 0.751, 0.59 + s * 0.116, j * 0.049, 0.971, 0.595 + s * 0.15, 4)
      }
      trim.box(steel, 0.196 * s, 0.971, 0.595, 0.014, 0.014, 0.31)
      trim.box(steel, 0, 0.971, 0.595 + s * 0.15, 0.396, 0.014, 0.014)
      trim.tube(steel, 0.009, 0.046 * s, 0.329, 0.52, 0.138 * s, 0.75, 0.65)
    }
    painted.box(frame, 0, 0.867, 0.743, 0.16, 0.094, 0.015)
    trim.box(0xf6f7f7, 0, 0.872, 0.752, 0.109, 0.014, 0.003)
  } else {
    trim.box(steel, 0, 0.85, 0.59, 0.34, 0.184, 0.24)
  }
  return [painted.geometry(), trim.geometry()]
}

export function bikes(scene, racks, materials) {
  if (!racks.length) return
  const coarse = prototype(false),
    detailed = prototype(true)
  const paint = materials.plain.clone(),
    partsMaterial = materials.metal.clone()
  paint.vertexColors = partsMaterial.vertexColors = true
  paint.roughness = 0.39
  paint.metalness = 0.17
  partsMaterial.metalness = 0.29
  partsMaterial.roughness = 0.57
  const tint = [0x039add, 0xfe751c, 0x0088d6, 0xf87517, 0x0296dc, 0x5ac580, 0xf78a1b]
  const lines = parts()
  for (const [r, { x, z, count, rot = 0 }] of racks.entries()) {
    const rack = new T.Group()
    rack.position.set(x, 0, z)
    rack.rotation.y = rot
    const parked = []
    for (let i = 0; i < count; i++) {
      const u = (i - (count - 1) / 2) * 0.84,
        h = Math.sin(i * 78 + r * 5)
      const vx = x + u * Math.cos(rot),
        vz = z - u * Math.sin(rot)
      for (const s of [-1, 1])
        lines.add(
          new T.BoxGeometry(0.84, 0.005, 0.047)
            .translate(0, 0.005, s * 1.12)
            .rotateY(rot)
            .translate(vx, 0, vz),
          0xf3f2e8,
        )
      if (count >= 5 && (i + r * 2) % 9 === 3) continue
      const model = new T.Object3D()
      model.rotation.y = 0.095 * h
      model.position.set(u + 0.042 * h, 0, 0.13 * Math.cos(i * 311 + r * 3))
      model.updateMatrix()
      parked.push({ matrix: model.matrix, color: new T.Color(tint[(i + r * 3) % tint.length]) })
    }
    for (const sign of [-1, 1])
      lines.add(
        new T.BoxGeometry(0.052, 0.005, 2.27)
          .translate(sign * (count * 0.42 - 0.026), 0.005, 0)
          .rotateY(rot)
          .translate(x, 0, z),
        0xf3f2e8,
      )
    const levels = new T.LOD()
    for (const [geometry, distance] of [
      [detailed, 0],
      [coarse, 26],
    ]) {
      const group = new T.Group()
      geometry.forEach((geo, j) => {
        const batch = new T.InstancedMesh(geo, j ? partsMaterial : paint, parked.length)
        parked.forEach(({ matrix, color }, index) => {
          batch.setMatrixAt(index, matrix)
          if (!j) batch.setColorAt(index, color)
        })
        batch.castShadow = batch.receiveShadow = true
        group.add(batch)
      })
      levels.addLevel(group, distance, 0.1)
    }
    rack.add(levels)
    scene.add(rack)
  }
  const marking = new T.Mesh(
    lines.geometry(),
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 }),
  )
  marking.receiveShadow = true
  scene.add(marking)
}
