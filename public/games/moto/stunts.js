import * as T from '/three.module.min.js'
import { looseLoad } from './cargo.js'
import { prepareProp } from './props.js'
import { disposeGroup } from './textures.js'

const v = (...p) => new T.Vector3(...p)
const up = v(0, 1, 0)
const { sin, cos, PI } = Math
function part(root, geometry, color, metalness = 0, roughness = 0.56) {
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, metalness, roughness }))
  root.add(mesh)
  return mesh
}

function peel(root) {
  for (let i = 0; i < 3; i++) {
    const blade = part(
      root,
      new T.TubeGeometry(
        new T.CatmullRomCurve3([v(0, 0.14, 0), v(0.12, 0.055, 0), v(0.25, 0.04, 0), v(0.36, 0.092, 0)]),
        12,
        0.057,
        8,
      ),
      0xffcf00,
    )
    blade.rotation.y = (2 * PI * i) / 3
    blade.scale.y = 0.76
  }
  const neck = part(root, new T.CylinderGeometry(0.032, 0.092, 0.23, 10), 0xffde18)
  neck.position.y = 0.2
  neck.rotation.z = 0.27
  part(root, new T.CylinderGeometry(0.035, 0.035, 0.043, 10), 0x584021).position.set(-0.035, 0.32, 0)
}

function oil(root) {
  const can = part(root, new T.CylinderGeometry(0.16, 0.16, 0.41, 24), 0x91251b, 0.44)
  can.rotation.x = PI / 2
  can.position.y = 0.17
  part(can, new T.CylinderGeometry(0.162, 0.162, 0.15, 24), 0xe3b252, 0.24)
  for (const d of [-1, 1])
    part(can, new T.CylinderGeometry(0.168, 0.168, 0.018, 24), 0x979595, 0.8).position.y = d * 0.2
  const patch = new T.Shape()
  for (let i = 0; i <= 64; i++) {
    const u = (i * PI) / 32
    const r = 0.93 + 0.12 * sin(5 * u) + 0.09 * cos(8 * u) + 0.04 * sin(11 * u)
    const x = cos(u) * r,
      y = sin(u) * r * 1.27
    if (i) patch.lineTo(x, y)
    else patch.moveTo(x, y)
  }
  const slick = part(root, new T.ShapeGeometry(patch), 0x141222, 0.5, 0.18)
  slick.rotation.x = -PI / 2
  slick.position.y = 0.018
  return { can, slick }
}

function spill(root, event, path, i) {
  const { contact, s, x, side } = event
  const liquid = event.move === 'oil' ? oil(root) : null
  if (!liquid) peel(root)
  const landing = path(s, x)
  return (t, riders) => {
    const age = t - contact
    const u = T.MathUtils.clamp(1 + age / 0.19, 0, 1)
    const r = riders[i]
    // Release while travelling. Keep the can in the moving bike's frame
    // until it reaches the recorded road metre at the tick boundary.
    const h = (1 - u) * (1.28 + 1.56 * u)
    const here =
      age < 0 ? path(r.visualS - 0.48 - 1.12 * u, r.visualX + side * (0.55 - 0.27 * u), h) : landing
    root.position.copy(here.pos)
    root.rotation.set(Math.atan(here.slope), -here.yaw + side * 0.45, side * 2 * PI * u, 'YXZ')
    if (liquid) {
      liquid.slick.visible = age >= 0
      liquid.slick.scale.setScalar(0.22 + 0.78 * T.MathUtils.smoothstep(age, 0, 0.16))
      liquid.can.position.x = -0.79 * side * T.MathUtils.smoothstep(age, 0, 0.25)
      liquid.can.rotation.z = -liquid.can.position.x / 0.16
    }
  }
}

function line(root, event, i, j) {
  const cord = Array.from({ length: 9 }, (_, n) =>
    part(root, new T.CylinderGeometry(0.031, 0.031, 1, 8), n % 2 ? 0x362829 : 0xff9b1c),
  )
  const cup = part(root, new T.CylinderGeometry(0.195, 0.052, 0.24, 20), 0xbc1c22)
  const rim = part(cup, new T.CylinderGeometry(0.217, 0.217, 0.046, 20), 0x821620)
  rim.position.y = 0.125
  return (t, riders, bikes) => {
    const side = Math.sign(riders[j].visualX - riders[i].visualX)
    const from = bikes[i].anchor(v(0.34 * side, 0.97, -0.35))
    const to = bikes[j].anchor(v(0, 0.885, 0.84))
    const axis = to.clone().sub(from).normalize()
    cup.position.copy(to).addScaledVector(axis, -0.11)
    cup.quaternion.setFromUnitVectors(up, axis)
    const sag =
      0.065 +
      0.21 * (1 - T.MathUtils.smoothstep(from.distanceTo(to), 0.6, 3)) +
      0.037 * sin(23 * (t - event.contact))
    let prev = from
    for (const [n, mesh] of cord.entries()) {
      const u = (n + 1) / cord.length
      const point = from.clone().lerp(to, u)
      point.y -= sag * 4 * u * (1 - u)
      mesh.position.copy(prev).lerp(point, 0.5)
      mesh.scale.y = point.distanceTo(prev) + 0.008
      mesh.quaternion.setFromUnitVectors(up, axis.subVectors(point, prev).normalize())
      prev = point
    }
  }
}

// Event windows are absolute, so seeking backwards restores consumed peels.
export function stunts(scene, events, seats, path, prepare, loads = []) {
  const group = new T.Group()
  scene.add(group)
  const items = events
    .filter((e) => e.kind === 'tow' || e.kind === 'drop')
    .map((e) => {
      const root = new T.Group()
      group.add(root)
      const i = seats.indexOf(e.seat)
      const draw = e.kind === 'tow' ? line(root, e, i, seats.indexOf(e.other)) : spill(root, e, path, i)
      return { root, draw, start: e.contact - (e.kind === 'drop' ? 0.19 : 0), end: e.end }
    })
  for (const item of loads) {
    const root = new T.Group()
    group.add(root)
    items.push({ root, draw: looseLoad(root, item, path), start: item.start, end: item.end })
  }
  prepareProp(group, prepare)
  return {
    draw(t, riders, bikes) {
      for (const { root, draw, start, end } of items) {
        root.visible = t >= start && t < end
        if (root.visible) draw(t, riders, bikes)
      }
    },
    dispose: () => disposeGroup(group),
  }
}
