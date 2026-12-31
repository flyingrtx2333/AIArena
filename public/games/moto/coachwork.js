import * as T from '/three.module.min.js'
import { paint } from './textures.js'

const { abs, cos, sin, PI, sqrt, exp } = Math
const { lerp, smoothstep } = T.MathUtils
const white = 0xffffff,
  rubber = 0x14171b,
  seal = 0x090b10,
  chrome = 0xc9ced1,
  steel = 0x737f8a

// One indexed buffer per finish. Split the normals at panel breaks but
// preserve continuity over the stamped shoulders, arch lips and glazing.
function batch() {
  const xyz = [],
    colors = [],
    indices = []
  const color = new T.Color()
  function add(g, c) {
    const start = xyz.length / 3
    const p = g.attributes.position
    color.set(c)
    for (let i = 0; i < p.count; i++) {
      xyz.push(p.getX(i), p.getY(i), p.getZ(i))
      colors.push(color.r, color.g, color.b)
    }
    for (let i = 0; i < (g.index?.count ?? p.count); i++)
      indices.push(start + (g.index ? g.index.getX(i) : i))
    g.dispose()
  }
  function patch(n, m, point, c = white, flip = false) {
    color.set(c)
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++) {
        const k = xyz.length / 3
        const [x, y, z, occlusion = 1] = point(i / n, j / m)
        xyz.push(x, y, z)
        colors.push(color.r * occlusion, color.g * occlusion, color.b * occlusion)
        if (i && j) {
          const a = k - n - 2,
            b = k - n - 1,
            d = k - 1
          if (flip) indices.push(a, d, b, b, d, k)
          else indices.push(a, b, d, b, k, d)
        }
      }
  }
  function box(x, y, z, w, h, d, c, angle = 0) {
    add(new T.BoxGeometry(w, h, d).rotateX(angle).translate(x, y, z), c)
  }
  function line(points, r, c) {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)))
    add(new T.TubeGeometry(path, Math.max(points.length - 1, 2), r, 5, false), c)
  }
  function finish() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setIndex(indices)
    g.computeVertexNormals()
    return g
  }
  return { add, patch, box, line, finish }
}
function curve(n, f) {
  return Array.from({ length: n + 1 }, (_, i) => f(i / n))
}

export function wheel(r, truck) {
  const parts = batch()
  const rim = r * (truck ? 0.62 : 0.714)
  // Revolve a rounded tyre profile and leave the centre open for the rotor.
  const profile = [
    [-0.117, rim],
    [-0.127, rim + 0.022],
    [-0.126, r - 0.042],
    [-0.107, r - 0.008],
    [-0.079, r],
    [0.079, r],
    [0.107, r - 0.008],
    [0.126, r - 0.042],
    [0.127, rim + 0.022],
    [0.117, rim],
  ]
  function disc(x, radius, width, c) {
    parts.add(new T.CylinderGeometry(radius, radius, width, 28).rotateZ(PI / 2).translate(x, 0, 0), c)
  }
  function ring(x, radius, width, c) {
    parts.add(new T.TorusGeometry(radius, width, 6, 32).rotateY(PI / 2).translate(x, 0, 0), c)
  }
  parts.patch(
    36,
    profile.length - 1,
    (u, v) => {
      const [x, radius] = profile[Math.round(v * (profile.length - 1))]
      return [x, radius * cos(2 * PI * u), radius * sin(2 * PI * u)]
    },
    0x1e2023,
  )
  disc(0.005, rim, 0.138, seal)
  disc(0.081, rim * 0.81, 0.014, steel)
  disc(0.118, 0.062, 0.047, 0x33383d)
  disc(0.146, 0.035, 0.009, chrome)
  ring(0.119, rim, 0.015, chrome)
  ring(0.121, rim + 0.033, 0.004, 0x323238)
  ring(0.092, rim * 0.65, 0.004, 0x393c42)
  const count = truck ? 6 : 5
  for (let k = 0; k < count; k++) {
    const a = (k * 2 * PI) / count
    for (const s of [-1, 1]) {
      const b = a + s * (truck ? 0.095 : 0.215)
      const spoke = new T.BoxGeometry(0.031, rim * 0.81, truck ? 0.038 : 0.025)
      spoke
        .translate(0, rim * 0.385, 0)
        .rotateX(b)
        .translate(0.124, 0.041 * cos(a), 0.041 * sin(a))
      parts.add(spoke, truck ? steel : chrome)
    }
    parts.add(
      new T.CylinderGeometry(0.009, 0.009, 0.017, 6)
        .rotateZ(PI / 2)
        .translate(0.143, 0.047 * cos(a), 0.047 * sin(a)),
      seal,
    )
  }
  return parts.finish()
}

// One draw per vehicle. Each tyre spins about its own hub, with the steering
// axis outside the spin transform. Cars face +Z, commercial vehicles face -Z.
export function chassis(root, geometry, radius, halfTrack, axles) {
  const body = new T.Group()
  root.add(body)
  const facing = Math.sign(axles[0])
  const base = Math.abs(axles[0] - (axles[1] + axles.at(-1)) / 2)
  const front = new T.Vector3(0, radius, axles[0])
  const mesh = new T.InstancedMesh(geometry, hardware(), axles.length * 2)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  root.add(mesh)
  const hub = new T.Object3D()
  function update({ travel, curvature, heading, pitch, roll }, yaw) {
    // Let the sprung mass pivot at wheel height. Limit bump travel at the
    // arches so that hard braking cannot force the tyres through the wings.
    const deflection = Math.abs(roll) * halfTrack + Math.abs(pitch) * Math.abs(axles.at(-1))
    const load = facing * Math.min(1, (facing > 0 ? 0.044 : 0.084) / (deflection || 1e-6))
    body.rotation.set(load * pitch, 0, load * roll)
    body.position.set(0, -radius, 0).applyQuaternion(body.quaternion)
    body.position.y += radius

    let index = 0
    for (let i = 0; i < axles.length; i++) {
      for (const side of [-1, 1]) {
        const x = side * halfTrack
        if (i === 0) hub.position.set(x + front.x, front.y, front.z)
        else hub.position.set(x, radius, axles[i])
        // Inside wheels turn more sharply and cover less ground.
        const steer = i === 0 ? Math.atan2(base * curvature, 1 - facing * x * curvature) : 0
        const spin = (facing * travel + x * (yaw - heading)) / radius
        hub.rotation.set(side * spin, steer + (side < 0 ? PI : 0), 0, 'YXZ')
        hub.updateMatrix()
        mesh.setMatrixAt(index++, hub.matrix)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  return { body, front, update }
}

export function coachwork(model) {
  const suv = model === 1,
    truck = model === 2,
    tall = suv || truck
  const tyre = tall ? 0.381 : 0.333
  const arch = tyre + 0.047,
    axle = 1.45
  const sill = tall ? 0.224 : 0.164
  const belt = [0.928, 1.083, 1.146][model],
    roof = [1.435, 1.77, 1.806][model]
  const rear = [-1.89, -2.077, -0.57][model],
    top = [-1.034, -1.821, -0.416][model]
  const base = [1.19, 1.225, 1.094][model],
    front = [0.389, 0.565, 0.555][model]
  const body = batch(),
    trim = batch(),
    lights = batch(),
    glass = batch(),
    driver = batch()
  const width = (z) =>
    0.928 + 0.044 * exp(-(((abs(z) - axle) / 0.48) ** 2)) - 0.083 * smoothstep(abs(z), 1.91, 2.2)
  const crown = (z) =>
    belt + 0.062 - 0.048 * smoothstep(-z, 1.76, 2.2) - (tall ? 0.085 : 0.177) * smoothstep(z, 1.02, 2.36)
  const topY = (u, z) =>
    crown(z) -
    0.055 * u * u -
    0.056 * u ** 10 +
    0.022 * exp(-(((abs(u) - 0.71) / 0.097) ** 2)) * smoothstep(z, 1, 1.45)
  const quarter = (z) => abs(z) - axle
  function low(z) {
    const dz = abs(quarter(z))
    return dz >= arch ? sill : tyre + sqrt(Math.max(0, arch * arch - dz * dz))
  }
  const sideX = (v, z) =>
    width(z) - 0.045 * (1 - v) ** 4 + 0.019 * exp(-(((v - 0.68) / 0.13) ** 2)) - 0.032 * v ** 12
  const panel = (d, z, v) => [
    d * sideX(v, z),
    lerp(low(z), topY(1, z), v),
    z,
    0.5 + 0.5 * smoothstep(v, 0, 0.46),
  ]
  const faceZ = (x) => 2.345 - 0.145 * abs(x / 0.845) ** 2.6
  // The bonnet wraps round into the radiused front and rear fascias.
  function deck(u, z) {
    const x = u * (width(z) - 0.032)
    return [x, topY(u, z), z + Math.sign(z) * 0.145 * (1 - abs(u) ** 2.6) * smoothstep(abs(z), 1.82, 2.2)]
  }
  body.patch(
    48,
    72,
    (u, v) => {
      const [x, y, z] = deck(2 * u - 1, 4.4 * v - 2.2)
      const core = smoothstep(z, rear - 0.012, rear + 0.13) * (1 - smoothstep(z, base - 0.09, base + 0.045))
      return [x, y - 0.244 * core * (1 - smoothstep(abs(x), 0.731, 0.852)), z]
    },
    white,
    true,
  )
  trim.box(0, sill + 0.07, 0, 1.39, 0.152, 4.33, seal)
  // Exact stations at the ends of the wheel openings keep the sills out
  // of the wheel wells even when viewed from road level.
  const stations = [-2.2, -2.1, -2.01]
  for (const d of [-1, 1]) {
    const hub = d * axle
    if (d > 0) for (let j = -9; j <= 9; j++) stations.push(j * 0.109)
    stations.push(hub - arch - 0.006)
    for (let j = 0; j <= 22; j++) stations.push(hub - arch * cos((j * PI) / 22))
    stations.push(hub + arch + 0.006)
  }
  stations.push(2.01, 2.1, 2.2)
  stations.sort((a, b) => a - b)
  for (const d of [-1, 1]) {
    body.patch(
      stations.length - 1,
      14,
      (u, v) => panel(d, stations[Math.round(u * (stations.length - 1))], v),
      white,
      d > 0,
    )
    trim.box(0.888 * d, sill + 0.026, 0, 0.094, 0.073, 2 * (axle - arch), rubber)
    trim.line(
      [-0.99, 0.99].map((z) => [0.938 * d, sill + 0.062, z]),
      0.008,
      steel,
    )
    for (const hub of [-axle, axle]) {
      const arc = (u) => hub - arch * cos(PI * u)
      trim.patch(
        24,
        2,
        (u, v) => [d * lerp(0.69, sideX(0, arc(u)), v), tyre + arch * sin(PI * u), arc(u)],
        seal,
        d < 0,
      )
      const lip = curve(24, (u) => [d * (width(arc(u)) - 0.015), tyre + arch * sin(PI * u), arc(u)])
      const flare = tall ? trim : body
      flare.line(lip, tall ? 0.029 : 0.016, tall ? rubber : white)
    }
    const doors = truck ? [-0.48, 0.94] : [-1.07, -0.12, 0.943]
    for (const z of doors) {
      trim.line(
        curve(12, (v) => {
          const [x, y] = panel(d, z, v)
          return [x + d * 0.003, y, z]
        }),
        0.0055,
        seal,
      )
      if (z > 0.8) continue
      const [x, y] = panel(d, z + 0.165, 0.795)
      trim.box(x, y, z + 0.165, 0.02, 0.044, 0.205, seal)
      trim.box(x + d * 0.017, y + 0.01, z + 0.165, 0.031, 0.029, 0.174, chrome)
    }
    trim.line(
      curve(16, (u) => deck(d * lerp(0.764, 0.608, u), lerp(1.14, 2.196, u))),
      0.005,
      seal,
    )
    trim.line(
      curve(16, (u) => deck(d * lerp(0.02, 0.735, u), 2.17)),
      0.005,
      seal,
    )
  }
  // Laminated windscreen and curved side windows meet at the same posts.
  function canopy(d, u, v) {
    const edge = lerp(d > 0 ? base : rear, d > 0 ? front : top, v)
    const x = lerp(0.831, 0.661, v) * u
    const y = lerp(belt + 0.005, roof - 0.063, v) + (0.044 - 0.043 * u * u)
    return [x, y, edge + d * (0.102 * (1 - u * u) + 0.025 * sin(PI * v))]
  }
  const sideWindow = (d, u, v) => {
    const a = canopy(-1, d, v),
      b = canopy(1, d, v)
    return [a[0] + 0.018 * d * sin(PI * u), a[1] + 0.007 * sin(PI * u), lerp(a[2], b[2], u)]
  }
  for (const d of [-1, 1]) {
    glass.patch(20, 8, (u, v) => canopy(d, u * 2 - 1, v), white, d < 0)
    glass.patch(16, 8, (u, v) => sideWindow(d, u, v), white, d > 0)
    for (const v of [0, 1]) {
      trim.line(
        curve(16, (u) => canopy(d, 2 * u - 1, v)),
        0.023,
        seal,
      )
      trim.line(
        curve(16, (u) => sideWindow(d, u, v)),
        0.018,
        seal,
      )
    }
    for (const i of [0, 1]) {
      body.line(
        curve(8, (v) => sideWindow(d, i, v)),
        i === 0 ? 0.065 : 0.037,
        white,
      )
      trim.line(
        curve(8, (v) => canopy(i ? 1 : -1, d * (i ? 0.936 : 0.899), v)),
        0.015,
        rubber,
      )
    }
    if (!truck) {
      const post = (z, v) =>
        sideWindow(d, (z - lerp(rear, top, v)) / (lerp(base, front, v) - lerp(rear, top, v)), v)
      trim.line(
        curve(8, (v) => post(-0.12, v)),
        0.049,
        seal,
      )
      if (suv) {
        trim.line(
          curve(8, (v) => post(-1.26, v)),
          0.043,
          seal,
        )
        trim.line(
          [
            [-1.73, roof - 0.03],
            [-1.46, roof + 0.054],
            [0.16, roof + 0.05],
            [0.43, roof - 0.043],
          ].map(([z, y]) => [d * 0.51, y, z]),
          0.021,
          steel,
        )
      }
    }
    trim.line(
      curve(16, (u) => sideWindow(d, u, 0.017)),
      0.011,
      chrome,
    )
    // Dash, seat bolsters and head restraints visible through the tint.
    trim.box(d * 0.39, belt + 0.064, -0.084, 0.486, 0.443, 0.166, 0x302e2b, -0.17)
    trim.add(
      new T.SphereGeometry(0.15, 12, 8).scale(1, 0.88, 0.6).translate(0.39 * d, belt + 0.255, -0.14),
      rubber,
    )
    trim.line(
      [
        [0.819 * d, belt + 0.045, base - 0.32],
        [1.024 * d, belt + 0.114, base - 0.35],
      ],
      0.035,
      rubber,
    )
    body.add(
      new T.SphereGeometry(0.132, 16, 10)
        .scale(1, 0.526, 0.725)
        .translate(1.02 * d, belt + 0.126, base - 0.325),
      white,
    )
    trim.add(
      new T.SphereGeometry(0.12, 14, 8).scale(1, 0.475, 0.345).translate(1.02 * d, belt + 0.115, base - 0.39),
      steel,
    )
    lights.box(1.067 * d, belt + 0.113, base - 0.242, 0.125, 0.013, 0.014, 0xc57813)
    trim.line(
      [canopy(1, 0.79 * d, 0.036), canopy(1, 0.53 * d, 0.072), canopy(1, 0.14 * d, 0.089)],
      0.009,
      rubber,
    )
  }
  // Dark cabin tub, back shelf and instrument hood below the windscreen.
  trim.box(0, belt - 0.117, (rear + base) * 0.5, 1.569, 0.223, base - rear, seal)
  trim.box(0, belt + 0.034, rear + 0.206, 1.485, 0.07, 0.562, rubber)
  trim.add(
    new T.SphereGeometry(0.5, 24, 12).scale(1.592, 0.218, 1.04).translate(0, belt + 0.021, base - 0.479),
    rubber,
  )
  trim.add(
    new T.SphereGeometry(0.5, 16, 8).scale(0.457, 0.224, 0.532).translate(0.381, belt + 0.073, 0.723),
    seal,
  )
  trim.line(
    [
      [0, roof - 0.069, front],
      [0, roof - 0.128, front + 0.022],
    ],
    0.017,
    seal,
  )
  trim.box(0, roof - 0.146, front + 0.041, 0.206, 0.071, 0.048, rubber)
  // Occupants stay in moving cars. The parked pool hides this mesh.
  const face = belt + (tall ? 0.32 : 0.271)
  driver.add(
    new T.SphereGeometry(0.149, 16, 10).scale(1.58, 1.21, 0.89).translate(0.385, face - 0.209, 0.056),
    0x233145,
  )
  driver.add(
    new T.SphereGeometry(0.098, 18, 12).scale(0.99, 1.28, 1.07).translate(0.385, face, 0.121),
    0x795140,
  )
  driver.add(
    new T.SphereGeometry(0.107, 18, 10, 0, 2 * PI, 0, 1.69)
      .scale(0.992, 0.914, 1.11)
      .translate(0.385, face + 0.022, 0.1),
    rubber,
  )
  driver.box(0.385, face + 0.012, 0.218, 0.17, 0.027, 0.021, seal)
  for (const d of [-1, 1]) {
    driver.line(
      [
        [0.385 + 0.168 * d, face - 0.16, 0.072],
        [0.385 + 0.196 * d, belt + 0.041, 0.279],
        [0.385 + 0.155 * d, belt + 0.12, 0.462],
      ],
      0.057,
      0x202936,
    )
    driver.add(new T.SphereGeometry(0.046, 8, 6).translate(0.385 + 0.152 * d, belt + 0.128, 0.49), 0x825642)
  }
  trim.add(
    new T.TorusGeometry(0.165, 0.021, 6, 22).rotateX(-0.48).translate(0.385, belt + 0.081, 0.52),
    rubber,
  )
  body.patch(
    22,
    14,
    (u, v) => {
      const x = u * 2 - 1,
        z = lerp(top - 0.024, front + 0.024, v)
      return [0.696 * x, roof + 0.006 - 0.052 * x ** 4 - 0.04 * (2 * v - 1) ** 4, z]
    },
    white,
    true,
  )
  for (const d of [-1, 1]) {
    body.line(
      curve(17, (u) => canopy(d, 2 * u - 1, 1)),
      0.034,
      white,
    )
    body.line(
      curve(16, (u) => sideWindow(d, u, 1)),
      0.038,
      white,
    )
  }
  if (truck) {
    trim.box(0, belt + 0.065, -1.394, 1.49, 0.03, 1.5, rubber)
    for (let j = -7; j <= 7; j++) trim.box(0.09 * j, belt + 0.086, -1.394, 0.02, 0.025, 1.49, 0x313337)
    for (const d of [-1, 1]) body.box(d * 0.786, belt + 0.075, -1.411, 0.087, 0.129, 1.5, white)
  }
  const beam = belt - (tall ? 0.205 : 0.263)
  for (const d of [-1, 1]) {
    body.patch(
      48,
      18,
      (u, v) => {
        const a = u * 2 - 1,
          z = d * 2.2
        const shoulder = 0.038 * sin(v * PI) ** 4 + 0.021 * exp(-(((v - 0.81) / 0.078) ** 2))
        const depth = shoulder * (1 - abs(a) ** 6) - 0.04 * (1 - v) ** 5
        return [
          a * sideX(v, z),
          lerp(sill, topY(a, z), v),
          d * (2.345 - 0.145 * abs(a) ** 2.6 + depth),
          0.58 + 0.42 * smoothstep(v, 0, 0.25),
        ]
      },
      white,
      d < 0,
    )
    // Trim follows the bumper curvature rather than floating ahead of it.
    const point = (x, y, depth) => {
      const v = (y - sill) / (topY(x / 0.845, d * 2.2) - sill)
      const bulge =
        (0.038 * sin(v * PI) ** 4 + 0.021 * exp(-(((v - 0.81) / 0.078) ** 2))) * (1 - abs(x / 0.845) ** 6)
      return [x, y, d * (faceZ(x) + bulge + depth)]
    }
    function bezel(x, w, y, h, depth, c, inset = 0, rake = 0, part = trim) {
      part.patch(
        14,
        5,
        (u, v) => {
          const f = 2 * u - 1
          const edge = 1 - inset * (1 - v) - 0.084 * (2 * v - 1) ** 6
          return point(x + (f * w * edge) / 2, y + (v - 0.5) * h + rake * f, depth)
        },
        c,
        d < 0,
      )
    }
    const frontEnd = d > 0
    const lip = sill + 0.069
    bezel(0, 1.615, lip, 0.108, 0.012, rubber)
    if (frontEnd) {
      const h = beam - lip - 0.049,
        mid = lip + 0.046 + h * 0.5
      const w = truck ? 1.084 : suv ? 0.954 : 1.007
      bezel(0, w, mid, h + 0.036, 0.017, seal, 0.17)
      const n = tall ? 8 : 6
      for (let j = 0; j < n; j++) {
        const v = (j + 0.6) / n
        bezel(
          0,
          (0.77 + v * 0.156) * w,
          mid + h * (v - 0.5),
          j === n - 1 ? 0.023 : 0.012,
          0.028,
          j === n - 1 ? chrome : j % 2 ? 0x303940 : 0x46525c,
        )
      }
      trim.line(
        curve(21, (u) => point((u - 0.5) * 1.578, beam + 0.037 - 0.024 * cos(PI * u), 0.021)),
        0.009,
        steel,
      )
      trim.add(new T.TorusGeometry(0.044, 0.009, 6, 16).translate(...point(0, beam - 0.017, 0.048)), chrome)
      trim.line(
        curve(21, (u) => point((u - 0.5) * 1.572, lip + 0.031, 0.019)),
        0.009,
        steel,
      )
    } else {
      bezel(0, 1.36, belt - 0.17, 0.127, 0.021, rubber)
      bezel(0, 1.16, belt - 0.14, 0.026, 0.032, 0x9e1e12, 0, 0, lights)
      bezel(0, 0.49, belt - 0.365, 0.16, 0.017, rubber)
      for (const s of [-1, 1]) {
        trim.line(
          curve(9, (u) => point(s * lerp(0.638, 0.522, u), lerp(belt - 0.061, lip + 0.155, u), 0.008)),
          0.006,
          seal,
        )
        bezel(0.676 * s, 0.167, lip + 0.096, 0.032, 0.025, 0x710c05)
      }
      trim.line(
        curve(14, (u) => point((u - 0.5) * 1.046, lip + 0.151, 0.01)),
        0.006,
        seal,
      )
      body.line(
        curve(20, (u) => point((u - 0.5) * 1.57, belt + 0.026, 0.008)),
        0.025,
        white,
      )
    }
    for (const side of [-1, 1]) {
      const y = frontEnd ? beam : belt - 0.16
      const rake = side * (frontEnd && !tall ? 0.039 : 0.018)
      const height = frontEnd ? (tall ? 0.181 : 0.139) : 0.148
      bezel(0.621 * side, 0.424, y, height + 0.018, 0.018, steel, 0, rake)
      bezel(0.621 * side, 0.413, y, height, 0.023, frontEnd ? seal : 0x37090a, 0, rake)
      if (frontEnd) {
        bezel(0.655 * side, 0.263, lip + 0.133, 0.162, 0.021, rubber, 0.135)
        for (let j = 0; j < 3; j++) bezel(0.655 * side, 0.196, lip + 0.095 + 0.035 * j, 0.01, 0.029, steel)
        for (const x of [0.493, 0.598, 0.7]) {
          const pos = point(x * side, y + rake * side * (x - 0.62) * 4 - 0.012, 0.046)
          trim.add(new T.TorusGeometry(0.032, 0.008, 6, 14).rotateY(side * 0.265).translate(...pos), steel)
          lights.add(new T.SphereGeometry(0.026, 10, 6).scale(1, 0.93, 0.42).translate(...pos), 0xc0dbff)
        }
        bezel(0.769 * side, 0.039, y + rake * side * 0.66, 0.052, 0.041, 0xff8614, 0, 0, lights)
      } else {
        bezel(0.616 * side, 0.322, y - 0.023, 0.029, 0.035, 0xd11607, 0, rake, lights)
        trim.add(
          new T.CylinderGeometry(0.067, 0.067, 0.143, 16)
            .rotateX(PI / 2)
            .translate(0.627 * side, lip, -2.227),
          seal,
        )
        trim.add(new T.TorusGeometry(0.065, 0.009, 5, 16).translate(0.627 * side, lip, -2.303), chrome)
      }
      bezel(
        0.618 * side,
        0.351,
        y + height * 0.311,
        0.018,
        0.041,
        frontEnd ? 0xd9ebff : 0xe72209,
        0,
        rake,
        lights,
      )
    }
  }
  return {
    body: body.finish(),
    driver: driver.finish(),
    trim: trim.finish(),
    glass: glass.finish(),
    lights: lights.finish(),
    wheels: wheel(tyre, truck),
    canopy,
    tyre,
    axle,
    beam,
    belt,
    roof,
  }
}

// Both number plates use the same atlas. Their centres are welded to the
// deformable bumper and the trunk, not to the camera.
export function plates(model) {
  const tex = paint(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#f2efdf'
    ctx.fillRect(0, 0, w, h)
    ctx.lineWidth = 6
    ctx.strokeStyle = '#1f2a32'
    ctx.strokeRect(2, 2, w - 4, h - 4)
    ctx.fillStyle = '#163f70'
    ctx.fillRect(5, 5, 26, h - 10)
    ctx.font = 'bold 44px sans-serif'
    ctx.fillStyle = '#162331'
    ctx.fillText(['SR 3176', 'SR 5248', 'SR 7392'][model], 46, 49)
  })
  const mat = new T.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0.25 })
  const front = new T.Mesh(
    new T.PlaneGeometry(0.414, 0.104, 8, 2).translate(0, [0.401, 0.495, 0.512][model], 2.425),
    mat,
  )
  const back = new T.Mesh(
    new T.PlaneGeometry(0.414, 0.104, 8, 2).rotateY(PI).translate(0, [0.563, 0.718, 0.781][model], -2.413),
    mat,
  )
  return [front, back]
}

// The existing sky PMREM lights the base coat. A sharper, track-local
// reflection carries the actual cliffs, roadside hardware and road surface.
export function roadProbe(renderer, scene) {
  const target = new T.WebGLCubeRenderTarget(128, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const camera = new T.CubeCamera(0.18, 800, target)
  const point = new T.Vector3()
  const order = [0, 4, 1, 5, 2, 3]
  let lastRoad,
    lastTime,
    face = 0
  return {
    texture: target.texture,
    capture(road, anchor, t) {
      point.copy(anchor)
      point.y += 1.12
      const delta = camera.position.distanceToSquared(point)
      const jump = lastRoad !== road || t < lastTime || t - lastTime > 0.38 || delta > 24 * 24
      lastTime = t
      if (!jump && delta < 1.44) return
      const hidden = scene.children.filter(
        (o) => o.visible && o !== road && !o.isLight && !o.material?.isShaderMaterial,
      )
      const shadow = renderer.shadowMap
      const auto = shadow.autoUpdate
      const previous = renderer.getRenderTarget()
      try {
        // Omit all vehicles, including the one being followed. Sampling our
        // own target from the bodywork would form a WebGL feedback loop.
        for (const obj of hidden) obj.visible = false
        camera.position.copy(point)
        shadow.autoUpdate = false
        if (jump) {
          shadow.needsUpdate = true
          camera.update(renderer, scene)
          face = 0
        } else {
          // One face at a time during motion. Seek/reverse refreshes all six
          // above, keeping the new shot free of the previous scene.
          camera.updateMatrixWorld()
          const i = order[face]
          renderer.setRenderTarget(target, i)
          renderer.render(scene, camera.children[i])
          face = (face + 1) % 6
        }
        lastRoad = road
      } finally {
        renderer.setRenderTarget(previous)
        shadow.autoUpdate = auto
        for (const obj of hidden) obj.visible = true
      }
    },
  }
}

export function lacquer(probe, window = false) {
  const mat = new T.MeshPhysicalMaterial(
    window
      ? {
          color: 0x0b1a23,
          metalness: 0.12,
          roughness: 0.116,
          ior: 1.48,
          clearcoat: 0.94,
          clearcoatRoughness: 0.065,
          transparent: true,
          opacity: 0.73,
          depthWrite: false,
          envMapIntensity: 0.96,
        }
      : {
          metalness: 0.49,
          roughness: 0.273,
          clearcoat: 1,
          clearcoatRoughness: 0.115,
          envMapIntensity: 1.34,
          vertexColors: true,
        },
  )
  mat.customProgramCacheKey = () => 'auto-' + Number(window) + '-' + Number(!!probe)
  mat.onBeforeCompile = (shader) => {
    if (probe) shader.uniforms.canyonMap = { value: probe.texture }
    shader.vertexShader =
      'varying vec3 bodyPoint;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nbodyPoint=position;')
    const flakes = `
      vec3 cell=floor(bodyPoint*330.);
      float grain=fract(52.982*fract(dot(cell,vec3(.06711,.00584,.142857))))-.5;
      float clarity=1.-smoothstep(.001,.014,length(fwidth(bodyPoint)));
      roughnessFactor+=grain*.082*clarity;
      diffuseColor.rgb*=1.+grain*.168*clarity;
      diffuseColor.rgb*=.64+.36*smoothstep(.15,.62,bodyPoint.y);`
    const reflection = probe
      ? `
      vec3 rv=(vec4(reflect(-normalize(vViewPosition),normal),0.)*viewMatrix).xyz;
      vec3 localReflection=textureLod(canyonMap,rv,${window ? '0.75' : '1.38'}).rgb;
      outgoingLight+=min(localReflection,vec3(4.))*film*${window ? '1.34' : '.81'};
      `
      : ''
    shader.fragmentShader =
      (probe ? 'uniform samplerCube canyonMap;\n' : '') +
      'varying vec3 bodyPoint;\n' +
      shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n' + (window ? '' : flakes),
        )
        .replace(
          '#include <opaque_fragment>',
          `
        float grazing=1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float film=.055+.79*pow(grazing,4.);
        ${window ? `diffuseColor.a=clamp(.675+.41*film+.17*smoothstep(.93,1.72,bodyPoint.y),0.,.97);` : ''}
        ${reflection}
        #include <opaque_fragment>`,
        )
  }
  return mat
}

export function hardware() {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.32, roughness: 0.51 })
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>',
      `
      float polish=smoothstep(.031,.41,diffuseColor.g);
      float metalnessFactor=mix(.071,.89,polish);
      roughnessFactor=mix(.63,.215,polish);`,
    )
  }
  return mat
}
