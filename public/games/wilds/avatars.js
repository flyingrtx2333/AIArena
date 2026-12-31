import * as T from '/three.module.min.js'

// All the articulated parts share one draw call. +Z is forward.
const outfits = [
  [0xe36a30, 0xffd05f, 0x53332e, 0xffca92, 0x3a5260],
  [0x167f96, 0x73ead2, 0x232437, 0xdf996e, 0x253750],
  [0x9453ab, 0xffb7c3, 0x893f36, 0xffc89c, 0x433358],
  [0x3e73c1, 0xb4e2ff, 0x54312b, 0xc78d67, 0x363955],
  [0x589447, 0xcce784, 0x3f2923, 0xffceae, 0x384133],
  [0xb53e58, 0xffaaa6, 0x2b222f, 0xf1b080, 0x374051],
]
export function avatars(scene, material) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), material, outfits.length * 64)
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(mesh)
  // Five glowing thought cubes per resident: 2 rising bubbles + 3 orbiting dots.
  const thinkMesh = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    outfits.length * 5,
  )
  thinkMesh.frustumCulled = false
  thinkMesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const thinkColors = [0xffe38a, 0x8af5d7, 0xffe38a, 0x8af5d7, 0x7ecbff]
  for (let i = 0; i < outfits.length; i++) {
    for (let k = 0; k < 5; k++) thinkMesh.setColorAt(i * 5 + k, new T.Color(thinkColors[k]))
  }
  thinkMesh.instanceColor.needsUpdate = true
  scene.add(thinkMesh)
  const thinkNode = new T.Object3D()
  let count = 0
  const figures = outfits.map(([coat, trim, hair, skin, pants], i) => {
    const body = new T.Group(),
      parts = []
    const joint = (x, y, z) => {
      const part = new T.Group()
      body.add(part)
      part.position.set(x, y, z)
      return part
    }
    function cube(parent, x, y, z, w, h, d, paint) {
      const obj = new T.Object3D()
      parent.add(obj)
      obj.position.set(x, y, z)
      obj.scale.set(w, h, d)
      mesh.setColorAt(count++, new T.Color(paint))
      parts.push(obj)
    }
    const boot = 0x492e2a,
      leather = 0x8b4a2b,
      white = 0xfff5da
    const head = joint(0, 1.53, 0)
    cube(head, 0, 0, 0, 0.55, 0.53, 0.51, skin)
    cube(head, 0, 0.23, 0, 0.6, 0.16, 0.57, hair)
    cube(head, 0, -0.016, -0.216, 0.585, 0.45, 0.136, hair)
    for (let j = 0; j < 5; j++)
      cube(
        head,
        (j - 2) * 0.111,
        0.17,
        0.247,
        0.112,
        [0.18, 0.11, 0.082, 0.14, 0.25][(j + i) % 5],
        0.068,
        hair,
      )
    for (const s of [-1, 1]) {
      cube(head, s * 0.26, 0.035, 0, 0.08, 0.26, 0.45, hair)
      cube(head, s * 0.292, -0.07, 0.02, 0.06, 0.106, 0.1, skin)
      cube(head, s * 0.135, -0.047, 0.26, 0.122, 0.092, 0.02, white)
      cube(head, s * 0.117, -0.042, 0.275, 0.064, 0.105, 0.017, 0x272233)
      cube(head, s * 0.136, -0.12, 0.259, 0.094, 0.034, 0.015, 0xef8768)
      if (i % 3 === 2) cube(head, s * 0.244, -0.19, -0.21, 0.152, 0.36, 0.175, hair)
    }
    cube(head, 0, -0.168, 0.26, 0.085, 0.026, 0.02, 0xac5947)
    if (i % 3 !== 2) {
      cube(head, 0, 0.288, 0, 0.617, 0.16, 0.6, coat)
      cube(head, 0, 0.24, i === 0 ? 0.081 : 0, 0.668, 0.073, i === 0 ? 0.78 : 0.64, trim)
      if (i % 3 === 1) cube(head, 0, 0.4, 0, 0.14, 0.105, 0.14, trim)
    } else {
      cube(head, -0.27, 0.259, 0.15, 0.21, 0.15, 0.14, trim)
      cube(head, -0.27, 0.26, 0.226, 0.084, 0.08, 0.03, white)
    }
    cube(body, 0, 0.932, 0, 0.51, 0.58, 0.337, coat)
    cube(body, 0, 0.68, 0, 0.52, 0.086, 0.352, boot)
    cube(body, 0, 0.69, 0.19, 0.124, 0.094, 0.04, 0xffb432)
    cube(body, 0, 0.95, 0.173, 0.045, 0.4, 0.026, white)
    cube(body, 0, 1.197, 0.018, 0.568, 0.118, 0.411, trim)
    cube(body, 0.093, 1.07, 0.195, 0.116, 0.22, 0.042, trim)
    cube(body, 0, 0.97, -0.24, 0.446, 0.455, 0.22, leather)
    cube(body, 0, 1.09, -0.276, 0.47, 0.154, 0.202, 0xc98347)
    cube(body, 0, 1.02, -0.386, 0.075, 0.088, 0.032, 0xffcb65)
    const limbs = [-1, 1].map((s) => {
      const leg = joint(s * 0.133, 0.66, 0),
        arm = joint(s * 0.36, 1.17, 0)
      cube(leg, 0, -0.268, 0, 0.243, 0.547, 0.292, pants)
      cube(leg, 0, -0.54, 0.035, 0.25, 0.23, 0.343, boot)
      cube(leg, 0, -0.465, 0, 0.259, 0.061, 0.327, leather)
      cube(arm, 0, -0.124, 0, 0.197, 0.34, 0.327, coat)
      cube(arm, 0, -0.303, 0, 0.2, 0.086, 0.33, trim)
      cube(arm, 0, -0.417, 0, 0.188, 0.173, 0.266, skin)
      cube(body, s * 0.192, 1.015, 0.172, 0.069, 0.3, 0.02, leather)
      return { leg, arm, s }
    })
    return { body, head, limbs, parts }
  })
  mesh.count = count
  return (players, time, dt) => {
    mesh.visible = !!players.length
    thinkMesh.visible = !!players.length
    let n = 0
    let tn = 0
    players.forEach((p, i) => {
      const { body, head, limbs, parts } = figures[i]
      const k = Math.min(1, dt * 17)
      body.rotation.y += Math.atan2(Math.sin(p.yaw - body.rotation.y), Math.cos(p.yaw - body.rotation.y)) * k
      const walk = p.moving ? Math.sin(p.walk * 2.65) : 0
      const kick = p.job?.d.act === 'kick' ? p.swing : 0
      const figure = figures[i]
      const sit = (figure.sit =
        (figure.sit || 0) +
        ((p.job?.d.act === 'rest' || (p.fresh && p.job?.d.act === 'wait') ? 1 : 0) - (figure.sit || 0)) *
          Math.min(1, dt * 7))
      const think = (figure.think =
        (figure.think || 0) + ((p.thinking ? 1 : 0) - (figure.think || 0)) * Math.min(1, dt * 8))
      body.position.set(p.x, p.y + 0.05 * Math.abs(walk) - 0.52 * sit, p.z)
      head.rotation.x = 0.058 * Math.sin(time * 2 + i) + 0.24 * p.swing + 0.23 * sit
      head.rotation.y = 0.15 * Math.sin(time * 1.4 + i)
      head.rotation.z = 0.08 * think * Math.sin(time * 2.4 + i)
      for (const { leg, arm, s } of limbs) {
        leg.rotation.x += (-walk * s * 0.68 - 1.53 * sit - (s === 1 ? 1.35 * kick : 0) - leg.rotation.x) * k
        arm.rotation.x +=
          (walk * s * 0.55 - 0.72 * sit - 0.09 - (s === -1 ? 1.6 * p.swing - kick : 0) - arm.rotation.x) * k
        arm.rotation.z = s * (0.045 + 0.035 * Math.sin(time * 2 + i))
      }
      body.updateMatrixWorld(true)
      for (const part of parts) mesh.setMatrixAt(n++, part.matrixWorld)
      const baseY = p.y - 0.52 * sit
      if (think > 0.02) {
        for (let b = 0; b < 2; b++) {
          const cycle = (time * 0.9 + b * 0.45 + i * 0.2) % 1
          const sc = (b === 0 ? 0.075 : 0.105) * think * (0.75 + 0.25 * Math.sin(time * 4 + b))
          thinkNode.position.set(
            p.x + (b === 0 ? 0.16 : 0.26) * Math.sin(time * 1.5 + b),
            baseY + 2.08 + b * 0.18 + cycle * 0.09,
            p.z + (b === 0 ? 0.06 : -0.05),
          )
          thinkNode.rotation.set(time * 1.2, time * 1.7 + b, 0)
          thinkNode.scale.setScalar(sc)
          thinkNode.updateMatrix()
          thinkMesh.setMatrixAt(tn++, thinkNode.matrix)
        }
        for (let c = 0; c < 3; c++) {
          const ang = time * 1.9 + (c * Math.PI * 2) / 3 + i
          const bob = 0.08 * Math.sin(time * 5.2 - c * 1.05)
          thinkNode.position.set(p.x + Math.cos(ang) * 0.3, baseY + 2.52 + bob, p.z + Math.sin(ang) * 0.3)
          thinkNode.rotation.set(time * 1.8 + c, time * 2.2, c * 0.7)
          thinkNode.scale.setScalar(0.145 * think)
          thinkNode.updateMatrix()
          thinkMesh.setMatrixAt(tn++, thinkNode.matrix)
        }
      } else {
        thinkNode.scale.setScalar(0)
        thinkNode.updateMatrix()
        for (let k = 0; k < 5; k++) thinkMesh.setMatrixAt(tn++, thinkNode.matrix)
      }
    })
    mesh.count = n
    thinkMesh.count = tn
    if (n) mesh.instanceMatrix.needsUpdate = true
    if (tn) thinkMesh.instanceMatrix.needsUpdate = true
  }
}

// Walkable berry patches. Keep only the nearest shrubs in the instance buffer.
export function orchards(scene, material) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), material, 48 * 48)
  mesh.frustumCulled = false
  scene.add(mesh)
  const transform = new T.Matrix4()
  let last = ''
  return (life, island, eye) => {
    mesh.visible = !!life || !!island
    if (!mesh.visible) return
    const bushes = island
      ? island.patches
          .filter((o) => Math.hypot(o.at[0] - eye.x, o.at[1] + 16 - eye.z) < 32)
          .sort(
            (a, b) =>
              Math.hypot(a.at[0] - eye.x, a.at[1] + 16 - eye.z) -
              Math.hypot(b.at[0] - eye.x, b.at[1] + 16 - eye.z),
          )
          .slice(0, 48)
          .map((o) => ({ x: o.at[0], z: o.at[1], y: o.y, left: o.left }))
      : life.orchards
    const state = bushes.map((o) => [o.x, o.z, o.y, o.left].join()).join('/')
    if (state === last) return
    last = state
    mesh.count = 0
    for (const o of bushes) {
      function cube(x, y, z, dx, dy, dz, color) {
        transform.makeScale(dx, dy, dz).setPosition(o.x + 0.5 + x, (o.y ?? 20) + y, o.z + 16.5 + z)
        mesh.setMatrixAt(mesh.count, transform)
        mesh.setColorAt(mesh.count++, new T.Color(color))
      }
      // Keep a walkable hollow in the centre so a seated player remains visible.
      const foliage = [0x29533b, 0x397742, 0x618d37, 0x76a32d]
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6
        const x = 0.52 * Math.cos(a),
          z = 0.48 * Math.sin(a)
        const h = 0.13 + 0.09 * (1 + Math.sin(i * 4.2))
        cube(x, h * 0.37, z, 0.31, h * 0.68, 0.3, foliage[i % 2])
        cube(x * 1.09, h * 0.76, z * 1.06, 0.22, h * 0.63, 0.23, foliage[1 + (i % 3)])
        cube(x * 0.94, h * 1.04, z * 0.92, 0.14, 0.08, 0.13, foliage[2 + (i % 2)])
      }
      const clusters = [
        [-0.46, 0.28, 0.21],
        [0.44, 0.29, -0.26],
        [0.26, 0.31, 0.46],
      ]
      clusters.slice(0, o.left).forEach(([x, y, z]) => {
        cube(x, y, z, 0.145, 0.16, 0.14, 0xc84122)
        cube(x - 0.11, y + 0.08, z - 0.08, 0.11, 0.12, 0.11, 0xff6b32)
        cube(x + 0.05, y + 0.1, z, 0.11, 0.04, 0.08, 0x97bc37)
      })
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
}
