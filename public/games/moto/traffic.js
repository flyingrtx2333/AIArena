import * as T from '/three.module.min.js'
export { carLane } from './damage.js'
import { carLane, damageUpdates, dentCar, fragment } from './damage.js'
import { halo } from './textures.js'

const paint = ['#efeae0', '#2c4758', '#992e1c', '#b7c3c7', '#d8e5e7', '#303238', '#b78e5c', '#156484']
const { PI, sin, cos } = Math

// Bake trim, pillars, optics and rims into a handful of draws per vehicle.
// Local +Z is the nose, facing the decreasing distance along the centreline.
function parts() {
  const vertices = [],
    normals = [],
    colors = []
  function add(g, color) {
    const { position: p, normal: n } = g.attributes
    const c = new T.Color(color)
    for (let j = 0; j < (g.index?.count ?? p.count); j++) {
      const i = g.index ? g.index.getX(j) : j
      vertices.push(p.getX(i), p.getY(i), p.getZ(i))
      normals.push(n.getX(i), n.getY(i), n.getZ(i))
      colors.push(c.r, c.g, c.b)
    }
    g.dispose()
  }
  function block(x, y, z, w, h, d, c, tilt = 0) {
    add(new T.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z), c)
  }
  function rod(a, b, r, c) {
    const v = new T.Vector3(...a),
      u = new T.Vector3(...b)
    const g = new T.CylinderGeometry(r, r, v.distanceTo(u), 7)
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), u.clone().sub(v).normalize())
    add(g.applyQuaternion(q).translate(...v.lerp(u, 0.5).toArray()), c)
  }
  function mesh(settings) {
    const g = new T.BufferGeometry()
    for (const [key, arr] of Object.entries({ position: vertices, normal: normals, color: colors }))
      g.setAttribute(key, new T.Float32BufferAttribute(arr, 3))
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ ...settings, vertexColors: true }))
    m.castShadow = m.receiveShadow = true
    return m
  }
  return { add, block, rod, mesh }
}

// Each station is [longitudinal position, half width, sill, crown, roof taper].
function shell(rings) {
  const v = [],
    idx = []
  for (const [z, w, b, h, t] of rings) {
    const ring = [
      [-0.92, b],
      [-1, b + 0.075],
      [-1, b + (h - b) * 0.7],
      [-t - 0.03, h - 0.046],
      [-t, h - 0.012],
      [-t * 0.74, h],
      [0, h + 0.014],
      [t * 0.74, h],
      [t, h - 0.012],
      [t + 0.03, h - 0.046],
      [1, b + (h - b) * 0.7],
      [1, b + 0.075],
      [0.92, b],
    ]
    const start = v.length / 3,
      n = ring.length
    ring.forEach(([x, y], i) => {
      v.push(x * w, y, z)
      const j = start + i,
        k = start + ((i + 1) % n)
      if (start) idx.push(j - n, j, k, k, k - n, j - n)
    })
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function bumper() {
  const bar = new T.Mesh(
    new T.BoxGeometry(1.61, 0.077, 0.071, 12, 1, 1),
    new T.MeshStandardMaterial({ color: 0x14181b, roughness: 0.42, metalness: 0.46 }),
  )
  bar.castShadow = true
  return bar
}

// Fracture lines lie on the sloping windscreen, between the A pillars.
function windshield(root, belt, roof, base, front) {
  const cracks = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xd3efff, transparent: true, opacity: 0.78, depthWrite: false }),
  )
  cracks.visible = false
  root.add(cracks)
  return (hits) => {
    const vertices = []
    const point = (x, u) => [
      T.MathUtils.clamp(x, -0.63, 0.63),
      belt + 0.021 + (roof - 0.067 - belt) * u,
      base + 0.015 + (front - base) * u,
    ]
    for (const hit of hits) {
      if (hit.power < 0.54) continue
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
}

function panel(mesh, lamp = false) {
  const { position, color, normal } = mesh.geometry.attributes
  const initial = [position, color, normal].map((a) => a.array.slice())
  return (hits) => {
    for (const [i, attr] of [position, color, normal].entries()) {
      attr.copyArray(initial[i])
      attr.needsUpdate = true
    }
    if (!hits.length) return
    dentCar(position, color, hits, lamp)
    mesh.geometry.computeVertexNormals()
  }
}

function vehicle(model) {
  const suv = model === 1,
    pickup = model === 2
  const root = new T.Group(),
    body = parts(),
    trim = parts(),
    lamps = parts(),
    wheels = parts()
  const belt = suv ? 1.06 : pickup ? 1.12 : 0.91,
    roof = suv ? 1.77 : pickup ? 1.81 : 1.43
  const rear = pickup ? -0.48 : suv ? -2.14 : -1.85,
    top = pickup ? -0.42 : suv ? -1.92 : -1.05
  const front = suv ? 0.64 : 0.42,
    base = 1.21
  const black = 0x14181b,
    bright = 0xb9bfc5,
    white = 0xffffff
  const tyre = suv || pickup ? 0.381 : 0.333
  body.add(
    shell([
      [-2.33, 0.016, 0.29, belt - 0.11, 0.86],
      [-2.29, 0.77, 0.23, belt, 0.89],
      [-2.1, 0.925, 0.205, belt + 0.03, 0.92],
      [-1.63, 0.952, 0.18, belt + 0.044, 0.9],
      [-0.67, 0.923, 0.18, belt, 0.94],
      [0.87, 0.925, 0.18, belt - 0.022, 0.92],
      [1.53, 0.944, 0.178, belt - 0.031, 0.91],
      [1.78, 0.932, 0.182, belt - 0.046, 0.9],
      [1.93, 0.926, 0.187, belt - 0.068, 0.89],
      [2.06, 0.916, 0.19, belt - 0.09, 0.88],
      [2.19, 0.884, 0.198, belt - 0.118, 0.89],
      [2.28, 0.77, 0.216, belt - 0.134, 0.91],
      [2.31, 0.02, 0.25, belt - 0.16, 0.89],
    ]),
    white,
  )
  const glass = new T.Mesh(
    shell([
      [rear, 0.814, belt - 0.04, belt + 0.054, 0.95],
      [top, 0.762, belt - 0.065, roof - 0.066, 0.86],
      [top + 0.21, 0.766, belt - 0.065, roof - 0.016, 0.87],
      [front - 0.22, 0.768, belt - 0.072, roof - 0.018, 0.87],
      [front, 0.792, belt - 0.071, roof - 0.07, 0.86],
      [base, 0.846, belt - 0.09, belt, 0.93],
    ]),
    new T.MeshStandardMaterial({
      metalness: 0.54,
      roughness: 0.115,
      color: '#263b4a',
      envMapIntensity: 1.65,
    }),
  )
  glass.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 dir=(vec4(reflect(-normalize(vViewPosition),normal),0.)*viewMatrix).xyz;
      float haze=smoothstep(-.18,.45,dir.y);
      vec3 blue=mix(vec3(.016,.022,.027),vec3(.11,.192,.267),haze);
      float fres=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
      outgoingLight+=blue*(.48+fres)*(.72+.24*sin(dir.y*12.));
      #include <opaque_fragment>
    `,
    )
  }
  body.add(
    shell([
      [top - 0.035, 0.65, roof - 0.127, roof - 0.08, 0.87],
      [top + 0.22, 0.685, roof - 0.07, roof + 0.018, 0.94],
      [front - 0.26, 0.69, roof - 0.066, roof + 0.016, 0.92],
      [front + 0.06, 0.664, roof - 0.113, roof - 0.083, 0.92],
    ]),
    white,
  )
  if (pickup) {
    trim.block(0, belt + 0.04, -1.42, 1.51, 0.04, 1.57, black)
    for (let i = 0; i < 16; i++) trim.block(i * 0.09 - 0.68, belt + 0.07, -1.42, 0.03, 0.027, 1.57, 0x363b3e)
  }
  for (const side of [-1, 1]) {
    const post = (from, to, r, baseColor = white) =>
      body.rod([0.82 * side, belt, from], [0.68 * side, roof - 0.083, to], r, baseColor)
    post(base, front, 0.042)
    post(rear, top, 0.068)
    if (!pickup) trim.rod([0.793 * side, belt, -0.18], [0.69 * side, roof - 0.035, -0.18], 0.049, black)
    if (suv) trim.rod([0.52 * side, roof + 0.045, -1.84], [0.52 * side, roof + 0.045, 0.41], 0.025, bright)
    trim.rod([0.837 * side, belt, base], [0.837 * side, belt, rear], 0.015, bright)
    trim.rod([side * 0.81, belt + 0.028, 1.194], [side * 0.699, roof - 0.084, front], 0.014, bright)
    trim.rod([side * 0.812, belt + 0.02, rear], [side * 0.68, roof - 0.068, top], 0.014, bright)
    trim.rod([side * 0.927, 0.38, -0.11], [side * 0.942, belt - 0.086, -0.11], 0.009, black)
    trim.block(0.927 * side, 0.242, 0, 0.056, 0.104, 2.2, black)
    trim.block(0.94 * side, belt - 0.151, 0.04, 0.018, 0.034, 0.183, bright)
    trim.block(0.864 * side, belt + 0.057, 0.855, 0.25, 0.046, 0.081, black)
    body.add(
      new T.SphereGeometry(0.117, 12, 6).scale(1, 0.58, 0.74).translate(0.988 * side, belt + 0.091, 0.85),
      white,
    )
    const y = belt - 0.252
    trim.block(0.627 * side, y, 2.269, 0.39, 0.149, 0.053, black)
    lamps.block(0.634 * side, y + 0.02, 2.302, 0.33, 0.04, 0.018, 0xddefff)
    lamps.block(0.771 * side, y - 0.028, 2.302, 0.047, 0.07, 0.018, 0xffbc46)
    lamps.block(0.64 * side, belt - 0.167, -2.306, 0.34, 0.094, 0.033, 0xe21808)
    trim.block(0.656 * side, 0.337, 2.263, 0.259, 0.117, 0.06, black)
    trim.block(0.63 * side, 0.243, -2.29, 0.21, 0.066, 0.091, bright)
    for (const z of [-1.48, 1.48]) {
      const y = tyre
      trim.add(
        new T.TorusGeometry(tyre + 0.021, 0.034, 6, 22, PI).rotateY(PI / 2).translate(0.92 * side, y, z),
        black,
      )
      if (z < 0) continue
      wheels.add(
        new T.CylinderGeometry(tyre, tyre, 0.232, 32).rotateZ(PI / 2).translate(0.862 * side, 0, 0),
        0x161819,
      )
      wheels.add(
        new T.TorusGeometry(tyre * 0.698, 0.018, 6, 28).rotateY(PI / 2).translate(0.982 * side, 0, 0),
        bright,
      )
      for (let i = 0; i < 8; i++) {
        const a = (i * PI) / 4
        wheels.rod(
          [side * 0.989, 0, 0],
          [side * 0.985, cos(a) * tyre * 0.67, sin(a) * tyre * 0.67],
          0.022,
          bright,
        )
      }
    }
  }
  trim.block(0, belt + 0.006, 1.165, 1.48, 0.026, 0.036, black)
  for (const side of [-1, 1]) {
    trim.rod([0.52 * side, belt + 0.011, 1.16], [0.19 * side, belt + 0.068, 1.096], 0.012, black)
    trim.block(side * 0.651, belt - 0.239, 2.309, 0.371, 0.016, 0.012, bright)
    trim.block(side * 0.65, 0.301, 2.309, 0.237, 0.025, 0.03, bright)
    trim.rod([0.492 * side, belt - 0.111, 2.16], [0.688 * side, belt - 0.014, 1.23], 0.009, 0x657376)
  }
  trim.block(0, belt - 0.325, 2.297, 0.872, 0.302, 0.046, black)
  for (let i = 0; i < 6; i++)
    trim.block(0, belt - 0.2 - i * 0.05, 2.327, 0.856, 0.013, 0.017, i === 0 ? bright : 0x556069)
  const bar = bumper()
  bar.position.set(0, 0.243, 2.282)
  for (const d of [-1, 1]) {
    trim.block(0, 0.426, d * 2.348, 0.433, 0.116, 0.02, 0xeee5cb)
    for (let j = 0; j < 7; j++) trim.block(0.045 * (j - 3), 0.426, d * 2.362, 0.023, 0.053, 0.006, 0x383536)
  }
  const shellMesh = body.mesh({ roughness: 0.245, metalness: 0.46, envMapIntensity: 1.28 })
  const intensity = new T.Vector2(4.3, 1.25)
  const lightMesh = lamps.mesh({ roughness: 0.18 })
  lightMesh.material.onBeforeCompile = (shader) => {
    shader.uniforms.beams = { value: intensity }
    shader.fragmentShader =
      'uniform vec2 beams;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        'totalEmissiveRadiance += diffuseColor.rgb * (diffuseColor.b > .25 ? beams.x : beams.y);',
      )
  }
  const grille = trim.mesh({ roughness: 0.47, metalness: 0.37 })
  root.add(shellMesh, glass, grille, lightMesh, bar)
  const axle = wheels.mesh({ roughness: 0.56, metalness: 0.31 })
  const axles = [axle, axle.clone()]
  axles.forEach((a, i) => {
    a.position.set(0, tyre, i ? 1.48 : -1.48)
    root.add(a)
  })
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
    g.position.set(d * 0.63, belt - 0.23, 2.37)
    g.scale.set(0.87, 0.38, 1)
    root.add(g)
  }
  const panels = [
    panel(shellMesh),
    panel(grille),
    panel(lightMesh, true),
    windshield(root, belt, roof, base, front),
  ]
  const updateDamage = damageUpdates((hits) => {
    for (const update of panels) update(hits)
    bar.visible = !hits.some((h) => h.power > 0.57)
    for (const beam of beams)
      beam.visible = !hits.some((h) => h.power > 0.37 && Math.abs(beam.position.x * 0.8 - h.offset) < 0.64)
  })
  return {
    root,
    update(car, p, t, facing, s, hits) {
      updateDamage(hits, t)
      root.position.copy(p.pos)
      root.rotation.set(p.slope, -p.yaw, 0, 'YXZ')
      if (car.angle) root.rotateY(car.angle)
      for (const [start, dv] of car.impulses || []) {
        const age = t - start
        if (age >= 0 && age < 1) root.rotateX(0.014 * dv * sin(age * 21) * Math.exp(-age * 5))
      }
      lightMesh.visible = car.v !== 0
      shellMesh.material.color.set(paint[car.paint])
      const age = t - car.brake
      const braking = age >= 0 && age < 0.65
      const flash = braking && car.horn && age % 0.32 < 0.165
      intensity.set(flash ? 13 : 4.3, braking ? 7.5 : 1.25)
      glow.opacity = facing && car.v !== 0 ? (flash ? 1 : 0.46) : 0
      if (age >= 0 && age <= 1.6) {
        root.rotateY(car.swerve * 0.096 * sin((2 * PI * age) / 1.6))
        root.rotateX(braking ? 0.032 * sin((PI * age) / 0.65) : 0)
      }
      for (const a of axles) a.rotation.x = (car.s - s) / tyre
    },
  }
}

export function traffic(scene, light) {
  const pool = [[], [], []]
  const loose = []
  return (vehicles, length, path, t, follow, mode, eye, damage) => {
    let count = 0
    for (const hits of damage) {
      const hit = hits.find((h) => h.power > 0.57)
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
      mesh.rotation.set(p.slope + piece.spin * 8, hit.side * piece.spin * 2.9, 0, 'YXZ')
    }
    for (let i = count; i < loose.length; i++) loose[i].visible = false
    const used = [0, 0, 0]
    for (const [id, car] of vehicles.entries()) {
      const s = carDistance(car, t)
      const ahead = s - follow[0]
      if (s < -72 || s > length + 235 || ahead < (mode === 2 ? -245 : -35) || ahead > 260) continue
      const lane = carLane(car, t)
      const p = path(s, lane, car.v === 0 ? -0.048 : 0)
      const type = pool[car.model],
        index = used[car.model]++
      if (!type[index]) {
        const v = vehicle(car.model)
        scene.add(v.root)
        light.prepare(v.root)
        type.push(v)
      }
      const v = type[index]
      const facing = (eye.x - p.pos.x) * -sin(p.yaw) + (eye.z - p.pos.z) * cos(p.yaw) > 0
      v.root.visible =
        eye.distanceToSquared(p.pos) > 7 &&
        !(mode === 0 && ahead < 0 && ahead > -7 && Math.abs(follow[1] - lane) < 1.27)
      if (v.root.visible) v.update(car, p, t, facing, s, damage[id])
    }
    pool.forEach((type, m) => {
      for (let i = used[m]; i < type.length; i++) type[i].root.visible = false
    })
  }
}

export function carDistance(car, t) {
  let s = car.s + car.v * t
  if (car.brake != null) {
    const u = T.MathUtils.clamp(t - car.brake, 0, 2.2),
      a = Math.min(u, 0.6),
      r = Math.max(0, u - 0.6)
    s += 4 * a * a + 4.8 * r - 1.5 * r * r
  }
  for (const [start, delta] of car.impulses || []) {
    const age = T.MathUtils.clamp(t - start, 0, 2)
    s += delta * age * (1 - age * 0.25)
  }
  return s
}
