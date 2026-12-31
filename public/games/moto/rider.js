import * as T from '/three.module.min.js'
import { leathers } from './leathers.js'
import { racingHelmet } from './helmet.js'

const { cos, sin, PI, sqrt } = Math
const v = (...args) => new T.Vector3(...args)
const { clamp } = T.MathUtils

// Cross-sections run along the length of a body part. Rings carry physical
// dimensions, recess shading and optional offsets for the aerodynamic hump.
function tailor(parent, material, profile, strip, steps = 24) {
  const points = [],
    uv = [],
    indices = [],
    colors = []
  const torso = strip < 0
  const low = profile[0][0],
    high = profile.at(-1)[0]
  for (const [height, w, r, light, center = 0, hump = 0] of profile) {
    const u = (height - low) / (high - low)
    const first = points.length / 3
    for (let i = 0; i <= steps; i++) {
      const f = i / steps,
        angle = (f - 0.5) * 2 * PI
      const x = sin(angle),
        z = cos(angle),
        back = Math.max(0, z)
      const fold = torso
        ? 0.0036 * Math.exp(-((height - 0.155) ** 2) / 0.006) * sin(height * 248 + sin(angle * 3) * 2)
        : 0.0026 * sin(height * 195 + z * 2) * sin(u * PI)
      const depth = (r + fold) * z + center + hump * back ** 5
      // Round the shoulders, flatten the lumbar plate and ease the suit over the saddle.
      const y = height - (torso && height > 0.42 ? 0.023 * x * x * sin((height - 0.42) * 13) : 0)
      points.push((w + fold) * x, y, depth)
      const shade =
        light *
        (1 + fold * 47) *
        (torso ? 1 - 0.25 * x ** 4 - 0.21 * back ** 3 * Math.exp(-((height - 0.59) ** 2) / 0.005) : 1)
      colors.push(shade, shade, shade)
      if (torso) uv.push(f, 1 - (550 * (1 - u)) / 1024)
      else uv.push((strip * 256 + 2 + 252 * f) / 1024, 1 - (572 + 449 * u) / 1024)
      if (first && i) {
        const b = first + i,
          a = b - steps - 1
        indices.push(a - 1, a, b, b, b - 1, a - 1)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  for (const [key, data, size] of [
    ['position', points, 3],
    ['color', colors, 3],
    ['uv', uv, 2],
  ])
    geometry.setAttribute(key, new T.Float32BufferAttribute(data, size))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const normal = geometry.attributes.normal
  for (let i = 0; i < normal.count; i += steps + 1) {
    const n = v()
      .fromBufferAttribute(normal, i)
      .add(v().fromBufferAttribute(normal, i + steps))
      .normalize()
    normal.setXYZ(i, n.x, n.y, n.z)
    normal.setXYZ(i + steps, n.x, n.y, n.z)
  }
  const mesh = new T.Mesh(geometry, material)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function group(parent, position) {
  const g = new T.Group()
  g.position.copy(position)
  parent.add(g)
  return g
}

// Fabrication coordinates are in metres along the local y axis. Keep armour
// facing outwards when fitting the two segments between the shoulder and grip.
function align(mesh, a, b, out, length) {
  const along = v().subVectors(b, a)
  mesh.scale.y = along.length() / length
  along.normalize()
  const right = v().crossVectors(along, out).normalize()
  mesh.quaternion.setFromRotationMatrix(
    new T.Matrix4().makeBasis(right, along, v().crossVectors(right, along)),
  )
  mesh.position.copy(a)
}

function arm(lean, material, d) {
  const upper = tailor(
    lean,
    material,
    [
      [-0.099, 0.01, 0.01, 0.66],
      [-0.092, 0.044, 0.044, 0.88],
      [-0.077, 0.069, 0.071, 1],
      [-0.052, 0.085, 0.087, 1],
      [-0.018, 0.096, 0.093, 1],
      [0.022, 0.096, 0.093, 1],
      [0.053, 0.09, 0.09, 0.96],
      [0.065, 0.085, 0.084, 0.78],
      [0.076, 0.086, 0.086, 1],
      [0.11, 0.084, 0.08, 0.96],
      [0.15, 0.08, 0.078, 0.92],
      [0.183, 0.073, 0.073, 0.9],
      [0.196, 0.075, 0.074, 0.96],
      [0.218, 0.068, 0.067, 0.79],
      [0.247, 0.067, 0.066, 0.94],
      [0.268, 0.071, 0.068, 0.96],
      [0.3, 0.075, 0.074, 0.83],
      [0.329, 0.067, 0.065, 0.7],
      [0.351, 0.046, 0.045, 0.61],
      [0.36, 0.008, 0.008, 0.58],
    ],
    0,
  )
  const sleeve = tailor(
    lean,
    material,
    [
      [-0.052, 0.009, 0.009, 0.55],
      [-0.04, 0.051, 0.05, 0.7],
      [-0.018, 0.071, 0.07, 0.84],
      [0.019, 0.079, 0.074, 0.9],
      [0.053, 0.077, 0.076, 1],
      [0.083, 0.069, 0.068, 0.9],
      [0.123, 0.064, 0.065, 0.96],
      [0.16, 0.056, 0.058, 0.9],
      [0.17, 0.064, 0.062, 0.83],
      [0.18, 0.065, 0.063, 0.94],
      [0.195, 0.065, 0.062, 0.97],
      [0.227, 0.058, 0.056, 0.81],
      [0.237, 0.056, 0.053, 0.91],
      [0.244, 0.052, 0.05, 0.8],
      [0.28, 0.05, 0.049, 0.7],
      [0.315, 0.043, 0.04, 0.54],
    ],
    1,
  )
  const grip = v(d * 0.326, 1.01, -0.37)
  const glove = tailor(
    lean,
    material,
    [
      [-0.054, 0.02, 0.025, 0.41],
      [-0.044, 0.046, 0.047, 0.62],
      [-0.01, 0.055, 0.061, 0.81],
      [0.021, 0.054, 0.065, 0.85],
      [0.042, 0.045, 0.054, 0.93],
      [0.055, 0.031, 0.031, 0.85],
      [0.058, 0, 0, 0.8],
    ],
    1,
    16,
  )
  glove.position.copy(grip)
  glove.rotation.x = -0.64
  const outside = v(d, 0.04, 0.75)
  return (body) => {
    const shoulder = v(0.204 * d, 0.494, -0.002).applyMatrix4(body.matrix)
    const axis = v().subVectors(grip, shoulder)
    const span = axis.length()
    axis.normalize()
    const reach = clamp((span * span + 0.3 ** 2 - 0.32 ** 2) / (2 * span), 0, 0.3)
    const bend = v(d * 0.44, -1, 1.1)
    bend.addScaledVector(axis, -bend.dot(axis)).normalize()
    const elbow = shoulder
      .clone()
      .addScaledVector(axis, reach)
      .addScaledVector(bend, sqrt(0.3 ** 2 - reach ** 2))
    align(upper, shoulder, elbow, outside, 0.3)
    align(sleeve, elbow, grip, outside, 0.32)
  }
}

function leg(lean, material, d) {
  const hip = group(lean, v(d * 0.135, 0.93, 0.194))
  const joint = v(d * 0.144, -0.307, -0.31)
  const ankle = v(d * 0.003, -0.171, 0.296)
  const knee = group(hip, joint),
    out = v(d, 0.06, 0.41)
  const thigh = tailor(
    hip,
    material,
    [
      [-0.103, 0.014, 0.02, 0.37],
      [-0.077, 0.061, 0.064, 0.53],
      [-0.033, 0.093, 0.09, 0.68],
      [0.035, 0.11, 0.103, 0.8],
      [0.092, 0.115, 0.113, 0.91],
      [0.155, 0.115, 0.109, 0.9],
      [0.21, 0.106, 0.099, 0.97],
      [0.265, 0.095, 0.095, 0.94],
      [0.305, 0.089, 0.087, 0.85],
      [0.334, 0.086, 0.085, 0.84],
      [0.356, 0.089, 0.085, 0.95],
      [0.391, 0.095, 0.09, 1],
      [0.426, 0.099, 0.094, 0.96],
      [0.449, 0.089, 0.09, 0.85],
      [0.479, 0.073, 0.075, 0.75],
      [0.511, 0, 0, 0.58],
    ],
    2,
  )
  align(thigh, v(), joint, out, joint.length())
  const shin = tailor(
    knee,
    material,
    [
      [-0.061, 0.012, 0.013, 0.51],
      [-0.041, 0.071, 0.063, 0.74],
      [0, 0.088, 0.081, 0.81],
      [0.062, 0.078, 0.072, 0.91],
      [0.087, 0.084, 0.076, 0.84],
      [0.111, 0.087, 0.079, 0.94],
      [0.144, 0.082, 0.076, 0.99],
      [0.203, 0.074, 0.071, 0.93],
      [0.229, 0.07, 0.069, 0.88],
      [0.242, 0.068, 0.062, 0.79],
      [0.269, 0.062, 0.06, 0.9],
      [0.283, 0.062, 0.058, 0.84],
      [0.31, 0.057, 0.059, 0.61],
      [0.366, 0.041, 0.042, 0.53],
    ],
    3,
  )
  align(shin, v(), ankle, out, ankle.length())
  const boot = tailor(
    knee,
    material,
    [
      [-0.096, 0, 0, 0.45, -0.055],
      [-0.092, 0.064, 0.149, 0.59, -0.065],
      [-0.071, 0.069, 0.157, 0.71, -0.066],
      [-0.063, 0.069, 0.157, 0.68, -0.066],
      [-0.039, 0.071, 0.15, 0.9, -0.064],
      [-0.019, 0.067, 0.114, 0.86, -0.042],
      [0.012, 0.065, 0.083, 0.89, -0.015],
      [0.043, 0.059, 0.068, 0.82],
      [0.074, 0.049, 0.06, 0.76],
      [0.094, 0, 0, 0.6],
    ],
    3,
    20,
  )
  boot.position.copy(ankle)
  boot.rotation.x = 0.11
  return (kick) => {
    const lift = clamp(d * kick, 0, 1)
    hip.rotation.set(-0.78 * lift, 0, d * 1.29 * lift, 'ZXY')
    knee.rotation.x = 1.79 * lift * lift
    boot.rotation.x = 0.11 - 0.79 * lift
  }
}

export function racer(lean, color, number) {
  const material = leathers(color, number)
  const body = group(lean, v(0, 0.924, 0.19))
  // Seat, belt, stretch gussets, ribcage, sculpted scapulae, collar.
  tailor(
    body,
    material,
    [
      [-0.139, 0.012, 0.012, 0.31],
      [-0.121, 0.125, 0.106, 0.41],
      [-0.087, 0.168, 0.142, 0.58],
      [-0.04, 0.191, 0.152, 0.71],
      [0, 0.19, 0.152, 0.77],
      [0.061, 0.178, 0.14, 0.84],
      [0.09, 0.172, 0.128, 0.84],
      [0.108, 0.18, 0.132, 0.76],
      [0.126, 0.179, 0.13, 0.9],
      [0.132, 0.166, 0.122, 0.61],
      [0.142, 0.166, 0.124, 0.76],
      [0.154, 0.17, 0.13, 0.92],
      [0.162, 0.168, 0.125, 0.72],
      [0.171, 0.17, 0.129, 0.89],
      [0.183, 0.17, 0.125, 0.72],
      [0.196, 0.173, 0.131, 0.86],
      [0.207, 0.173, 0.129, 0.76],
      [0.221, 0.175, 0.13, 0.92],
      [0.234, 0.175, 0.129, 0.83],
      [0.253, 0.18, 0.13, 0.94],
      [0.281, 0.186, 0.133, 0.98, 0, 0.005],
      [0.322, 0.192, 0.138, 1, 0, 0.022],
      [0.381, 0.209, 0.149, 1, -0.003, 0.041],
      [0.433, 0.224, 0.15, 0.99, -0.005, 0.058],
      [0.468, 0.238, 0.149, 0.98, -0.003, 0.064],
      [0.498, 0.244, 0.146, 0.93, 0, 0.06],
      [0.517, 0.242, 0.144, 0.91, 0, 0.053],
      [0.545, 0.224, 0.128, 0.86, 0, 0.04],
      [0.563, 0.194, 0.11, 0.81, 0, 0.023],
      [0.576, 0.166, 0.102, 0.77],
      [0.585, 0.142, 0.098, 0.69],
      [0.594, 0.126, 0.099, 0.76],
      [0.6, 0.128, 0.105, 0.9],
      [0.625, 0.124, 0.103, 0.74],
      [0.631, 0.117, 0.099, 0.54],
      [0.636, 0.103, 0.087, 0.48],
      [0.65, 0.074, 0.066, 0.4],
      [0.662, 0, 0, 0.34],
    ],
    -1,
    48,
  )
  const head = group(body, v(0, 0.745, -0.022))
  racingHelmet(head, color, number)
  const arms = [-1, 1].map((d) => arm(lean, material, d))
  const legs = [-1, 1].map((d) => leg(lean, material, d))
  return (bank, steer, kick, distance, speed, flags, t) => {
    const tuck = flags & 4 ? -0.116 : flags & 2 ? 0.075 : 0
    const pitch = -0.82 - tuck - clamp((speed - 42) * 0.002, -0.032, 0.066) + 0.013 * sin(distance * 0.085)
    body.position.set(-0.036 * bank, 0.926 + 0.002 * sin(t * 34), 0.192)
    body.rotation.set(pitch, -0.17 * bank, -0.085 * kick + 0.104 * bank, 'ZXY')
    body.updateMatrix()
    head.rotation.set(-pitch - 0.074, 0.44 * bank - 0.08 * steer, -0.19 * bank)
    for (const pose of arms) pose(body)
    for (const pose of legs) pose(kick)
  }
}
