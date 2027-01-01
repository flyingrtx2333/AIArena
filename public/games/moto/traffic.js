import * as T from '/three.module.min.js'
export { carDistance, carLane } from './damage.js'
import { carDistance, carLane, cargoRoll, carMotion, damageUpdates, dentCar, fragment } from './damage.js'
import { attachment, flexMesh, shellAt } from './flex.js'
import { freight } from './freight.js'
import { chassis, coachwork, hardware, lacquer, plates } from './coachwork.js'
import { halo } from './textures.js'

const paint = ['#ede9dd', '#21405a', '#ae2516', '#a1adb8', '#d2e1e5', '#242730', '#ae7443', '#09629a']
const { PI, sin, cos } = Math

function bumper() {
  const profile = new T.BoxGeometry(1.58, 0.052, 0.073, 28, 1, 1)
  const p = profile.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = Math.abs(p.getX(i) / 0.79)
    p.setZ(i, p.getZ(i) - 0.121 * u ** 2.5)
    p.setY(i, p.getY(i) + 0.035 * u ** 4)
  }
  profile.computeVertexNormals()
  const bar = new T.Mesh(
    profile,
    new T.MeshStandardMaterial({ color: 0x14181b, roughness: 0.42, metalness: 0.46 }),
  )
  bar.castShadow = true
  return bar
}

// Fracture lines lie on the sloping windscreen, between the A pillars.
function windshield(root, { belt, roof, canopy }) {
  const cracks = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xd3efff, transparent: true, opacity: 0.78, depthWrite: false }),
  )
  cracks.visible = false
  root.add(cracks)
  function draw(hits) {
    const vertices = []
    const point = (x, u) => {
      const p = canopy(1, T.MathUtils.clamp(x / 0.74, -0.95, 0.95), u)
      p[2] += 0.009
      return p
    }
    for (const hit of hits) {
      if (hit.rear || hit.power < 0.54) continue
      const x = hit.offset * 0.57
      const ray = (a, r) =>
        point(x + cos(a) * r, T.MathUtils.clamp(0.33 + (sin(a) * r) / (roof - belt), 0.05, 0.9))
      for (let k = 0; k < 15; k++) {
        const a = (k * 2 * PI) / 15 + 0.11 * sin(k * 131)
        const radius = (0.21 + 0.086 * cos(k * 38)) * hit.power
        vertices.push(
          ...ray(a, 0),
          ...ray(a, radius * 0.45),
          ...ray(a, radius * 0.45),
          ...ray(a + 0.11, radius),
          ...ray(a, radius * 0.43),
          ...ray(a + 0.34, radius * 0.69),
          ...ray(a, radius * 0.26),
          ...ray(a + 0.4, radius * 0.28),
        )
      }
    }
    cracks.visible = vertices.length > 0
    if (!cracks.visible) return
    cracks.geometry.dispose()
    cracks.geometry = new T.BufferGeometry()
    cracks.geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  }
  return { draw, cracks }
}

// Only the first hit allocates writable vertices. Restoring the shared
// prototype also resets lights, normals and scuffs on pool reuse.
function panel(mesh, lamp = false) {
  const pristine = mesh.geometry
  let damaged, legacy
  return (hits, field) => {
    if (!hits.length) {
      mesh.geometry = pristine
      return
    }
    if (field && legacy) {
      damaged.dispose()
      damaged = undefined
    }
    legacy = !field
    damaged ??= pristine.clone()
    mesh.geometry = damaged
    const { position, color } = damaged.attributes
    if (!field) {
      flexMesh(damaged, null)
      position.copyArray(pristine.attributes.position.array)
    }
    color.copyArray(pristine.attributes.color.array)
    dentCar(field ? pristine.attributes.position : position, color, hits, lamp, !!field)
    if (!field) damaged.computeVertexNormals()
  }
}

function vehicle(shape, model, probe) {
  const { tyre, axle, beam } = shape
  const root = new T.Group()
  const suspension = chassis(root, shape.wheels, tyre, 0.835, [axle, -axle])
  const { body } = suspension
  function part(geometry, material) {
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = mesh.receiveShadow = true
    body.add(mesh)
    return mesh
  }
  const shellMesh = part(shape.body, lacquer(probe))
  const grille = part(shape.trim, hardware())
  const driver = part(shape.driver, grille.material)
  const glass = part(shape.glass, lacquer(probe, true))
  const markings = plates(model)
  body.add(...markings)
  const intensity = new T.Vector2(4.3, 1.25)
  const lightMesh = part(shape.lights, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.17 }))
  lightMesh.material.onBeforeCompile = (shader) => {
    shader.uniforms.beams = { value: intensity }
    shader.fragmentShader =
      'uniform vec2 beams;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        'totalEmissiveRadiance += diffuseColor.rgb * (diffuseColor.b > .25 ? beams.x : beams.y);',
      )
  }
  const bar = bumper()
  bar.position.set(0, 0.242, 2.345)
  body.add(bar)
  const fade = halo()
  const shadow = new T.Mesh(
    new T.PlaneGeometry(3.26, 6.36),
    new T.MeshBasicMaterial({
      map: fade,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      color: 0x05080d,
    }),
  )
  shadow.rotation.x = -PI / 2
  shadow.position.y = 0.028
  root.add(shadow)
  for (const d of [-1, 1])
    for (const z of [-axle, axle]) {
      const contact = new T.Mesh(new T.PlaneGeometry(0.71, tyre * 2.64), shadow.material)
      contact.position.set(d * 0.847, 0.029, z)
      contact.rotation.x = -PI / 2
      root.add(contact)
    }
  const glow = new T.SpriteMaterial({
    map: fade,
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    color: 0xe1edff,
  })
  const beams = []
  for (const d of [-1, 1]) {
    const g = new T.Sprite(glow)
    beams.push(g)
    g.position.set(d * 0.6, beam, 2.342)
    g.scale.set(0.59, 0.179, 1)
    body.add(g)
  }
  const { draw, cracks } = windshield(body, shape)
  const surfaces = [shellMesh, grille, lightMesh, glass]
  const panels = surfaces.map((m) => panel(m, m === lightMesh))
  const updateDamage = damageUpdates((hits, field) => {
    for (const update of panels) update(hits, field)
    draw(hits)
    bar.visible = !hits.some((h) => !h.rear && h.power > 0.57)
    for (const [index, g] of beams.entries())
      g.visible = !hits.some(
        (h) => !h.rear && h.power > 0.37 && Math.abs((index ? 0.48 : -0.48) - h.offset) < 0.64,
      )
  })
  let previous
  return {
    root,
    update(car, p, t, facing, motion, hits) {
      updateDamage(hits, t)
      const pose = shellAt(hits?.field, t)
      if (pose !== previous) {
        previous = pose
        if (pose) for (const mesh of surfaces) flexMesh(mesh.geometry, pose)
        for (const mesh of markings) flexMesh(mesh.geometry, pose)
        if (cracks.visible) flexMesh(cracks.geometry, pose)
        beams.forEach((g, i) => g.position.set(...attachment(pose, i ? 0.6 : -0.6, beam, 2.342)))
        bar.position.set(...attachment(pose, 0, 0.242, 2.345))
        const [x, y, z] = attachment(pose, 0, tyre, axle)
        suspension.front.set(x, Math.max(tyre, y), z)
      }
      suspension.update(motion, p.yaw)
      shellMesh.material.color.set(paint[car.paint])
      const age = t - car.brake
      const flash = car.horn && age >= 0 && age < 0.65 && age % 0.32 < 0.165
      intensity.set(flash ? 13 : 4.3, motion.braking ? 7.5 : 1.25)
      driver.visible = !!car.v
      if (!car.v) intensity.set(0, 0)
      glow.opacity = facing && car.v !== 0 ? (flash ? 0.9 : 0.248) : 0
    },
  }
}

export function traffic(scene, light, probe) {
  const shapes = []
  const pool = Array.from({ length: 9 }, () => [])
  const loose = []
  return (vehicles, length, path, t, follow, mode, eye, damage) => {
    let count = 0
    for (const [id, hits] of damage.entries()) {
      if (vehicles[id]?.cargo) continue
      const hit = hits.find((h) => !h.rear && h.power > 0.57)
      if (!hit || t < hit.t || Math.abs(hit.s - follow[0]) > 100) continue
      if (!loose[count]) {
        const mesh = bumper()
        loose.push(mesh)
        scene.add(mesh)
        light.prepare(mesh)
      }
      const mesh = loose[count++]
      mesh.visible = true
      const piece = fragment(hit, t, true)
      const p = path(piece.s, piece.x, piece.h)
      mesh.position.copy(p.pos)
      mesh.rotation.set(Math.atan(p.slope), -p.yaw, 0, 'YXZ')
      mesh.rotateY(hit.side * piece.spin * 2.9)
      mesh.rotateX(piece.spin * 8)
    }
    for (let i = count; i < loose.length; i++) loose[i].visible = false
    const used = pool.map(() => 0)
    for (const [id, car] of vehicles.entries()) {
      const s = carDistance(car, t)
      const ahead = s - follow[0]
      if (s < -72 || s > length + 235 || ahead < (mode === 2 ? -245 : -35) || ahead > 260) continue
      const lane = carLane(car, t)
      const p = path(s, lane, car.v === 0 ? -0.048 : 0)
      const bucket =
        car.cargo === 'fruit' ? 6 : car.cargo === 'coil' ? 7 : car.cargo === 'drum' ? 8 :
        car.vehicle === 'bus' ? 3 : car.vehicle === 'truck' ? 4 : car.vehicle === 'tanker' ? 5 : car.model
      const type = pool[bucket],
        index = used[bucket]++
      if (!type[index]) {
        const v =
          bucket > 2
            ? freight(car.vehicle, probe, car.cargo)
            : vehicle((shapes[car.model] ??= coachwork(car.model)), car.model, probe)
        scene.add(v.root)
        light.prepare(v.root,car.cargo ? probe : undefined)
        type.push(v)
      }
      const v = type[index]
      const facing = (eye.x - p.pos.x) * -sin(p.yaw) + (eye.z - p.pos.z) * cos(p.yaw) > 0
      v.root.visible =
        eye.distanceToSquared(p.pos) > 7 &&
        !(mode === 0 && ahead < 0 && ahead > -7 && Math.abs(follow[1] - lane) < 1.27)
      if (v.root.visible) {
        const motion = carMotion(car, t, s, lane, p)
        v.root.position.copy(p.pos)
        v.root.rotation.set(Math.atan(p.slope), -p.yaw, 0, 'YXZ')
        const roll = cargoRoll(car,t)
        if (roll) {
          v.root.translateX(-1.45*sin(roll))
          v.root.translateY(sin(roll))
          v.root.rotateZ(-roll)
        }
        const reverse = car.cargo ? car.v < 0 : car.v > 0 && bucket < 3
        v.root.rotateY((reverse ? PI : 0) + motion.heading + (car.angle || 0))
        v.update(car, p, t, car.v > 0 ? !facing : facing, motion, damage[id])
      }
    }
    pool.forEach((type, m) => {
      for (let i = used[m]; i < type.length; i++) type[i].root.visible = false
    })
  }
}
