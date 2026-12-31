import * as T from '/three.module.min.js'
import { carLane } from './damage.js'

// Commercial vehicles face down-track (-Z). Chassis length and roof agree
// with the collision hull. Share geometry and batch repeating fittings.
export function freight(type, probe) {
  const root = new T.Group()
  const coach = type === 'bus',
    tanker = type === 'tanker'
  const metal = new T.MeshStandardMaterial({ metalness: 0.74, roughness: 0.28, color: '#adb9be' })
  const shell = new T.MeshPhysicalMaterial({
    color: coach ? '#cedde5' : tanker ? '#e8dcb8' : '#28567e',
    metalness: 0.35,
    roughness: 0.28,
    clearcoat: 0.78,
  })
  const glass = new T.MeshPhysicalMaterial({
    color: '#102637',
    metalness: 0.23,
    clearcoat: 1,
    roughness: 0.16,
  })
  const rubber = new T.MeshStandardMaterial({ color: '#101417', roughness: 0.84 })
  const stripe = new T.MeshStandardMaterial({ color: coach ? '#0583af' : '#ed4d20' })
  const rear = new T.MeshStandardMaterial({ color: 0xc91714, emissive: 0xff1804 })
  const head = new T.MeshBasicMaterial({ color: 0xfff5bf })
  const plate = new T.MeshBasicMaterial({ color: 0xffbd39 })
  const block = new T.BoxGeometry(1, 1, 1)
  const groups = new Map(),
    o = new T.Object3D()
  function part(mat, x, y, z, w, h, l) {
    o.position.set(x, y, z)
    o.scale.set(w, h, l)
    o.updateMatrix()
    if (!groups.has(mat)) groups.set(mat, [])
    groups.get(mat).push(o.matrix.clone())
  }
  function round(mat, r, l, x, y, z, axle = false) {
    const geo = new T.CylinderGeometry(r, r, l, 24)
    const mesh = new T.Mesh(geo, mat)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.position.set(x, y, z)
    if (axle) mesh.rotation.z = Math.PI / 2
    else mesh.rotation.x = Math.PI / 2
    root.add(mesh)
    return mesh
  }
  part(rubber, 0, 0.69, 0, 1.82, 0.62, 7.95)
  part(shell, 0, 1.77, coach ? 0 : -3, 2, 2.19, coach ? 8 : 2.04)
  part(glass, 0, 2.23, -4.03, 1.94, 1.03, 0.07)
  part(metal, 0, 0.57, -4.055, 2, 0.29, 0.085)
  part(rubber, 0, 1.16, -4.027, 1.23, 0.59, 0.08)
  for (let i = 0; i < 6; i++) part(metal, 0, 0.95 + i * 0.08, -4.073, 1.21, 0.029, 0.02)
  if (coach) {
    part(glass, 0, 2.19, 4, 1.81, 0.91, 0.06)
    part(metal, 0, 2.94, 0.36, 1.41, 0.21, 2.5)
    part(rubber, 0, 1.27, 4, 0.95, 0.42, 0.05)
  } else if (tanker) {
    round(metal, 0.98, 5.74, 0, 1.91, 1.04)
    for (const z of [-1.73, -0.5, 1, 2.45, 3.84]) round(z < 0 ? stripe : metal, 1.013, 0.083, 0, 1.91, z)
    part(shell, 0, 2.93, 0.1, 1.11, 0.094, 3)
    part(stripe, 0, 1.79, 3.93, 1.8, 0.24, 0.04)
    for (const x of [-0.64, -0.29]) part(metal, x, 1.89, 4, 0.04, 2.12, 0.047)
    for (let i = 0; i < 9; i++) part(metal, -0.465, 0.96 + i * 0.223, 4, 0.37, 0.03, 0.04)
  } else {
    part(shell, 0, 2, 1.06, 2.07, 2.25, 5.85)
    for (let i = 0; i < 28; i++) part(metal, 0, 2, -1.8 + i * 0.21, 2.099, 2.21, 0.04)
    part(metal, 0, 2, 4, 2, 2.12, 0.045)
    part(rubber, 0, 2, 4.04, 0.028, 2.04, 0.02)
    for (const x of [-0.84, -0.21, 0.21, 0.84]) part(metal, x, 2, 4.073, 0.048, 2.08, 0.039)
  }
  for (const side of [-1, 1]) {
    part(rubber, side * 1.11, 2.22, -3.46, 0.17, 0.43, 0.18)
    part(glass, side * 1.01, 2.2, -3.09, 0.04, 0.91, 1.38)
    part(stripe, side * 1.017, 1.44, 0, 0.06, 0.173, 7.92)
    if (coach) for (let i = 0; i < 5; i++) part(glass, side * 1.01, 2.16, -1.78 + 1.27 * i, 0.044, 0.9, 1.18)
    part(head, side * 0.8, 0.91, -4.075, 0.31, 0.19, 0.035)
    part(rear, side * 0.85, 0.94, 4.045, 0.22, 0.4, 0.061)
    part(rear, side * 0.85, coach ? 2.79 : 2.93, 4.04, 0.16, 0.067, 0.067)
    for (let i = 0; i < 5; i++) part(plate, side * 0.87, 0.59, 4.08 - i * 0.13, 0.19, 0.067, 0.021)
    for (const z of [-2.85, 1.92, 3.06]) {
      round(rubber, 0.465, 0.34, side * 0.886, 0.464, z, true)
      round(metal, 0.26, 0.064, side * 1.05, 0.464, z, true)
      round(rubber, 0.092, 0.069, side * 1.06, 0.464, z, true)
    }
  }
  part(metal, 0, 0.53, 4.01, 2.08, 0.27, 0.12)
  part(plate, 0, 0.65, 4.084, 0.49, 0.152, 0.03)
  for (const [mat, matrices] of groups) {
    const batch = new T.InstancedMesh(block, mat, matrices.length)
    matrices.forEach((m, i) => batch.setMatrixAt(i, m))
    batch.castShadow = batch.receiveShadow = true
    root.add(batch)
  }
  return {
    root,
    update(car, p, t) {
      root.position.copy(p.pos)
      const turn = (carLane(car, t + 0.03) - carLane(car, t - 0.03)) / 0.06
      root.rotation.set(Math.atan(p.slope), -p.yaw - Math.atan2(turn, car.v), -0.028 * turn, 'YXZ')
      rear.emissiveIntensity = car.waits?.some((row) => t >= row[0] && t < row[4]) ? 4 : 0.7
    },
  }
}
