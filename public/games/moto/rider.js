import * as T from '/three.module.min.js'
import { props, hasProp, helmetCone, prepareProp } from './props.js'
import { gait, armSwing } from './gait.js'
import { gauntlet, footwear } from './gear.js'
import { leathers } from './leathers.js'
import { racingHelmet } from './helmet.js'

const { cos, sin, PI, sqrt } = Math
const v = (...args) => new T.Vector3(...args)
const { clamp, lerp, smoothstep } = T.MathUtils

// Additional rings keep the folds in the silhouette, even when the small
// grain is filtered away. Preserve the artist's original ring dimensions.
function panels(profile, spacing) {
  const rows = []
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1],
      b = profile[i]
    const count = Math.ceil((b[0] - a[0]) / spacing)
    for (let j = 0; j < count; j++)
      rows.push(Array.from({ length: 6 }, (_, k) => lerp(a[k] || 0, b[k] || 0, j / count)))
  }
  return [...rows, profile.at(-1)]
}
const ridge = (t) => Math.exp(-t * t)
function drape(strip, h, u, x, z, angle, bent) {
  if (u === 0 || u === 1) return 0
  if (strip === -1) {
    // Shorter ripples on the waist gusset, longer tension creases from the
    // shoulder blade to the underarm. Keep the number panel relatively taut.
    const side = x * x
    const belt = h - 0.155 + 0.018 * z + 0.024 * sin(angle * 3)
    const seam = sin(belt * 173 + sin(angle * 5) * 0.62)
    const pull = h + 0.081 * z + 0.029 * x
    // The active shoulder draws a diagonal ridge into the opposite flank.
    // Keep the collar, belt and the middle of the printed panel pinned.
    const stress = bent * x
    const bias = h - 0.313 - 0.159 * stress + 0.037 * z
    const drag =
      0.011 * ridge(bias / 0.109) * sin(74 * bias + 1.2 * z) +
      0.009 * ridge((bias + 0.08) / 0.031) -
      0.005 * ridge((bias + 0.105) / 0.023)
    // Curved welt along the two sides of the back insert.
    const welt = Math.abs(angle) - (0.77 + 0.12 * sin((h - 0.32) * 15))
    const edge =
      ridge((h - 0.398) / 0.132) * (0.006 * ridge(welt / 0.104) - 0.004 * ridge((welt - 0.115) / 0.092))
    return (
      edge +
      Math.abs(stress) * Math.max(0, z) * ridge((h - 0.334) / 0.176) * drag +
      (0.0026 + 0.0034 * side) * ridge(belt / 0.102) * seam +
      0.0074 * side * ridge((pull - 0.325) / 0.116) * sin(pull * 89 + 0.85 * sin(angle * 5)) +
      0.008 * side * ridge((h - 0.433) / 0.098) * sin(angle * 7 + 0.16) +
      0.005 * ridge((h + 0.023) / 0.052) * sin(126 * h + 3 * x + z) +
      0.012 * ridge((h - 0.436) / 0.102) * ridge((Math.abs(x) - 0.5) / 0.22) * Math.max(0, z)
    )
  }
  if (strip === 3) return 0.0033 * ridge((u - 0.65) / 0.13) * sin(u * 84 + 3 * z)
  const joint = strip === 1 ? 0.33 : strip === 0 ? 0.69 : 0.71
  const fold = u + 0.048 * z + 0.025 * sin(2 * angle + u * 7) + 0.051 * bent * z
  const inside = 0.68 - 0.32 * z
  const crease =
    (0.0025 + 0.012 * bent) *
    ridge((fold - joint) / 0.181) *
    inside *
    (0.62 * sin(fold * 49) + 0.38 * sin(fold * 85 + 2 * x))
  // Raised shoulder cup, elbow and knee protectors over the stretch layer.
  const cup = strip === 0 ? 0.24 : strip === 1 ? 0.19 : 0.8
  const guard = 0.014 * smoothstep(z, 0.18, 0.89) * ridge((u - cup) / 0.154)
  let rim = 0
  if (strip === 0) {
    // Low, chamfered sliding surface with a raised flange, fitted over
    // the deltoid. The three ribs take the curve of the elbow cup.
    const shield = ((u - 0.218 + 0.038 * x) / 0.144) ** 4 + (angle / 1.33) ** 4
    rim = 0.012 * (1 - smoothstep(shield, 0.33, 1.25)) + 0.004 * ridge((shield - 1.8) / 0.58)
    rim += 0.005 * smoothstep(z, 0.18, 0.81) * ridge((u - 0.835) / 0.092) * (1 + sin(u * 182 + 2.6 * x))
  }
  return rim + sin(PI * u) * (crease + guard + 0.0026 * sin(u * 34 + z * 2.6 + x * 3))
}

// Cross-sections run along the length of a body part. Rings carry physical
// dimensions, recess shading and optional offsets for the aerodynamic hump.
function cut(profile, strip, steps, d) {
  const points = [],
    uv = [],
    indices = [],
    colors = []
  const torso = strip < 0
  const low = profile[0][0],
    high = profile.at(-1)[0]
  const rings = panels(profile, torso ? 0.008 : 0.009)
  const targets = torso ? [[], []] : strip === 3 ? [] : [[]]
  for (const [height, w, r, light, center = 0, hump = 0] of rings) {
    const u = (height - low) / (high - low)
    const first = points.length / 3
    for (let i = 0; i <= steps; i++) {
      const f = i / steps,
        angle = (f - 0.5) * 2 * PI
      const x = sin(angle),
        z = cos(angle),
        back = Math.max(0, z)
      const fold = drape(strip, height, u, x, z, angle, 0)
      const depth = (r + fold) * z + center + hump * back ** 5
      // Round the shoulders, flatten the lumbar plate and ease the suit over the saddle.
      const slope = torso ? smoothstep(height, 0.42, 0.535) * (1 - smoothstep(height, 0.535, 0.604)) : 0
      const y = height - 0.023 * x * x * slope
      points.push((w + fold) * x, y, depth)
      for (let k = 0; k < targets.length; k++) {
        const bent = drape(strip, height, u, x, z, angle, k ? -1 : 1)
        targets[k].push((w + bent) * x, y, depth + (bent - fold) * z)
      }
      const shade =
        light *
        clamp(1 + fold * 37, 0.55, 1.08) *
        (torso ? 1 - 0.25 * x ** 4 - 0.21 * back ** 3 * Math.exp(-((height - 0.59) ** 2) / 0.005) : 1)
      // R carries diffuse occlusion, GB the exposed left/right parts of
      // the shoulder, hip, outside elbow or knee, independent of the pose.
      const contact = torso
        ? x * (ridge(height / 0.09) + ridge((height - 0.496) / 0.084))
        : d *
          smoothstep(z, 0, 0.82) *
          (strip === 0
            ? ridge((u - 0.23) / 0.16) + ridge((u - 0.86) / 0.15)
            : strip === 1
              ? ridge((u - 0.19) / 0.21)
              : strip === 2
                ? ridge((u - 0.82) / 0.17)
                : ridge((u - 0.13) / 0.21))
      colors.push(shade, Math.max(0, -contact), Math.max(0, contact))
      if (torso) {
        // Locate the patch below the hump in the tucked riding pose.
        const shift =
          75 *
          smoothstep(height, 0.12, 0.32) *
          (1 - smoothstep(height, 0.47, 0.66)) *
          smoothstep(back, 0.16, 0.86)
        uv.push(f, 1 - (550 * (1 - u) - shift) / 1024)
      } else {
        const y = 572 + 449 * u
        uv.push((strip * 256 + 2 + 252 * f) / 1024, 1 - y / 1024)
      }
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
  smooth(geometry, steps)
  // Pre-bake normal and position targets once, then use Three's built-in
  // morph path for the main render, the road mirror and the shadow pass.
  for (const target of targets) {
    const shape = new T.BufferGeometry()
    shape.setIndex(geometry.index)
    shape.setAttribute('position', new T.Float32BufferAttribute(target, 3))
    smooth(shape, steps)
    for (const key of ['position', 'normal']) {
      geometry.morphAttributes[key] ??= []
      geometry.morphAttributes[key].push(shape.attributes[key])
    }
  }
  return geometry
}

function smooth(geometry, steps) {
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
  // All the UV splits at a pole belong to one physical point.
  for (let i = 0; i <= steps; i++) {
    normal.setXYZ(i, 0, -1, 0)
    normal.setXYZ(normal.count - 1 - i, 0, 1, 0)
  }
}

// All riders share the same cuts. Each keeps independent morph weights.
const patterns = new Map()
function tailor(parent, material, profile, strip, d, steps = 24) {
  const key = `${strip}:${d}`
  if (!patterns.has(key)) patterns.set(key, cut(profile, strip, steps, d))
  const mesh = new T.Mesh(patterns.get(key), material)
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

function equipment(lean, prepare) {
  const bat = new T.Group(),
    chain = new T.Group()
  const steel = new T.MeshStandardMaterial({ color: 0xaebcca, metalness: 0.86, roughness: 0.27 })
  const grip = new T.Mesh(
    new T.CylinderGeometry(0.021, 0.017, 0.24, 10),
    new T.MeshStandardMaterial({ color: 0x211f22 }),
  )
  const barrel = new T.Mesh(new T.CylinderGeometry(0.046, 0.019, 0.65, 16), steel)
  barrel.position.y = 0.44
  bat.add(grip, barrel)
  const shape = new T.TorusGeometry(0.036, 0.009, 6, 12)
  for (let i = 0; i < 16; i++) {
    const link = new T.Mesh(shape, steel)
    link.scale.y = 1.45
    chain.add(link)
  }
  steel.userData.bikeFinish = true
  lean.add(bat, chain)
  prepareProp(bat, prepare)
  prepareProp(chain, prepare)
  return (strike, hand, d) => {
    if (strike?.taken && strike.age >= 0) strike = null
    bat.visible = strike?.move === 'bat' && strike.chamber > 0.08
    chain.visible = strike?.move === 'chain' && strike.chamber > 0.08
    if (!bat.visible && !chain.visible) return
    const sweep = strike.drive - 0.46 * strike.counter
    const axis = v(d * (0.22 + sweep), 1 - sweep * 1.15, 0.58 * strike.twist - 0.18 * sweep).normalize()
    if (bat.visible) {
      bat.position.copy(hand)
      bat.quaternion.setFromUnitVectors(v(0, 1, 0), axis)
    } else {
      const p = hand.clone()
      for (const [i, link] of chain.children.entries()) {
        const u = i / 16
        const wave = sin(26*strike.age - u*4) * (1-strike.drive)
        const tangent = v(
          d * (0.23 + 0.92 * strike.drive),
          0.49 * strike.twist - 0.24 - u * (1 - strike.drive) + .45*u*wave,
          0.42 * (1 - sweep) * sin(PI * u) + strike.counter + .31*wave,
        ).normalize()
        link.position.copy(p.addScaledVector(tangent, 0.081))
        link.quaternion.setFromUnitVectors(v(0, 1, 0), tangent)
        if (i % 2) link.rotateY(PI / 2)
      }
    }
  }
}

function arm(lean, material, d, prepare) {
  let weapon, prop
  const upper = tailor(
    lean,
    material,
    [
      [-0.099, 0, 0, 1],
      [-0.091, 0.046, 0.046, 0.94],
      [-0.075, 0.066, 0.074, 1],
      [-0.052, 0.082, 0.093, 1],
      [-0.025, 0.092, 0.096, 1],
      [0.022, 0.094, 0.092, 1],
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
      [0.36, 0, 0, 0.58],
    ],
    0,
    d,
    36,
  )
  const sleeve = tailor(
    lean,
    material,
    [
      [-0.052, 0, 0, 0.55],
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
      [0.321, 0, 0, 0.48],
    ],
    1,
    d,
  )
  const grip = v(d * 0.326, 1.01, -0.37)
  const glove = gauntlet(lean, material, d)
  const outside = v(d, 0.04, 0.75)
  return (body, guard, force, free, joints) => {
    const shoulder = v(0.204 * d, 0.494, -0.002).applyMatrix4(body.matrix)
    const hand = free ? free.hand(d) : grip
    let target,
      pitch = free ? (free.wrist + 0.64) * (1 - free.sit) : 0
    if (free?.swing) {
      const motion = armSwing(d, free.cycle)
      target = shoulder.clone().add(v(...motion.upper))
      hand.lerp(target.clone().add(v(...motion.fore)), free.swing)
      // Continue the swinging forearm along the glove's forward (-Z) axis.
      pitch = lerp(pitch, Math.atan2(motion.fore[1], -motion.fore[2]), free.swing)
    }
    const axis = v().subVectors(hand, shoulder)
    if (free && !free.physical) {
      axis.clampLength(0.08, 0.615)
      hand.copy(shoulder).add(axis)
    }
    const strike = free?.attack?.side === d ? free.attack : null
    glove(hand, pitch, Math.max(0, (free?.point || 0) * d), strike)
    if (!weapon && (strike?.move === 'bat' || strike?.move === 'chain')) weapon = equipment(lean, prepare)
    weapon?.(strike, hand, d)
    if (!prop && strike && hasProp(strike.move)) prop = props(lean, prepare)
    prop?.(strike, hand, d)
    const span = axis.length()
    axis.normalize()
    const reach = clamp((span * span + 0.3 ** 2 - 0.32 ** 2) / (2 * span), 0, 0.3)
    const bend = free ? free.elbow(d) : v(d * (0.44 + guard * 0.69) - 0.31 * force, -1 + guard * 0.85, 1.1)
    if (target) bend.normalize().lerp(target.sub(shoulder).normalize(), free.swing)
    bend.addScaledVector(axis, -bend.dot(axis)).normalize()
    const elbow = shoulder
      .clone()
      .addScaledVector(axis, reach)
      .addScaledVector(bend, sqrt(0.3 ** 2 - reach ** 2))
    if (free?.joint) elbow.lerp(free.joint(d, 0), free.weight)
    if (free) elbow.y = Math.max(0.078, elbow.y)
    upper.morphTargetInfluences[0] = sleeve.morphTargetInfluences[0] = 1 - smoothstep(span, 0.255, 0.6)
    if (joints) joints[d] = { elbow, hand }
    align(upper, shoulder, elbow, outside, 0.3)
    align(sleeve, elbow, hand, outside, 0.32)
  }
}

function leg(lean, material, d) {
  const out = v(d, 0.06, 0.41)
  const thighLength = Math.hypot(0.144, 0.307, 0.31)
  const shinLength = Math.hypot(0.003, 0.171, 0.296)
  const thigh = tailor(
    lean,
    material,
    [
      [-0.103, 0, 0, 0.37],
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
    d,
  )
  const shin = tailor(
    lean,
    material,
    [
      [-0.061, 0, 0, 0.51],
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
      [0.372, 0, 0, 0.48],
    ],
    3,
    d,
  )
  const { boot, pad } = footwear(lean, material, d)
  return (body, strike, guard, bank, free, life, joints) => {
    const kick = strike?.side === d ? strike : null
    const chamber = kick?.chamber || 0
    const drive = kick?.drive || 0
    const hip = v(d * 0.135, 0.004, 0.002).applyMatrix4(body.matrix)
    if (free?.stride) {
      const p = free.stride.feet[d]
      hip.lerp(v(0.11 * d, 0, p.hipZ).add(body.position), free.stride.weight)
    }
    const ankle = free ? free.foot(d) : v(d * 0.282, 0.452, 0.18)
    const foot = kick ? 0 : Math.max(0, (life?.foot || 0) * d)
    const kneeOut = kick || free || foot ? 0 : smoothstep(-bank * d, 0.43, 0.62)
    const park = (life?.park || 0) * (1 - (life?.stand || 0))
    if (foot || park) {
      // Transform the contact patch back through the current bank.
      const roll = lean.rotation.z
      const x = d * (0.36 + 0.16 * foot)
      const y = 0.099 - lean.position.y
      ankle.lerp(
        v(x * cos(roll) + y * sin(roll), -x * sin(roll) + y * cos(roll), 0.23 + 0.19 * foot),
        Math.max(park, foot),
      )
    }
    if (kick) {
      // Fold the knee before driving the heel at the near side of the
      // opponent's bike. Compensate for the bike leaning into the strike.
      ankle.lerp(v(d * 0.45, 0.61, 0.27), chamber)
      const roll = lean.rotation.z
      const x = d * (kick.reach - 0.09) - kick.lunge
      const target = v(x * cos(roll) + kick.y * sin(roll), -x * sin(roll) + kick.y * cos(roll), kick.z)
      if (kick.move === 'heel') {
        target.z = Math.max(0.68, kick.z)
        ankle.z -= 0.29 * kick.twist
      }
      if (kick.move === 'flykick') {
        ankle.y += .27*kick.twist
        ankle.z -= .46*kick.twist
        target.z *= .53
      }
      ankle.lerp(target, drive)
    }
    const axis = ankle.clone().sub(hip)
    const span = clamp(axis.length(), 0.23, thighLength + shinLength - 0.004)
    axis.normalize()
    if (!free?.physical) ankle.copy(hip).addScaledVector(axis, span)
    const along = (span * span + thighLength ** 2 - shinLength ** 2) / (2 * span)
    const brace = Math.max(guard * 0.37, clamp(-bank * d, 0, 0.66))
    const pole = free
      ? free.knee(d)
      : v(
          d * (0.144 + 0.24 * brace + 0.44 * kneeOut),
          -0.307 + 0.49 * chamber + 0.18 * drive,
          -0.31 + 0.21 * kneeOut,
        )
    pole.addScaledVector(axis, -pole.dot(axis)).normalize()
    const knee = hip
      .clone()
      .addScaledVector(axis, along)
      .addScaledVector(pole, sqrt(thighLength ** 2 - along ** 2))
    if (free?.joint) knee.lerp(free.joint(d, 6), free.weight)
    if (free) knee.y = Math.max(0.097, knee.y)
    align(shin, knee, ankle, out, shinLength)
    pad.quaternion.copy(shin.quaternion)
    pad.position
      .set(-0.031 * d, 0.018, 0.077)
      .applyQuaternion(shin.quaternion)
      .add(knee)
    if (free) pad.position.y = Math.max(0.073, pad.position.y)
    if (foot > 0.73 || kneeOut > 0.52) {
      const contact = (foot ? ankle : pad.position).clone().applyEuler(lean.rotation).add(lean.position)
      if (contact.y < (foot ? 0.135 : 0.105)) life.scrape = contact
    }
    thigh.morphTargetInfluences[0] = 1 - smoothstep(span, 0.38, 0.79)
    align(thigh, hip, knee, out, thighLength)
    boot.position.copy(ankle)
    boot.rotation.set(0.11 - 0.29 * chamber, -0.38 * d * chamber, d * (0.38 * chamber + 1.04 * drive), 'ZXY')
    if (free) boot.rotation.set(free.toe(d), 0, 0)
    if (free?.plant) boot.rotation.y = free.plant(d)
    if (free?.shoe) boot.quaternion.slerp(free.shoe(d), free.weight)
    if (foot || park) boot.rotation.set(0.04, 0, -lean.rotation.z * Math.max(foot, park))
    if (joints) Object.assign(joints[d], { knee, ankle, shoe: boot.quaternion.clone() })
  }
}

export function racer(lean, color, number, hide, prepare) {
  const { material, setLogo, dampen: dampenSuit } = leathers(color, number, hide)
  const body = group(lean, v(0, 0.924, 0.19))
  // Seat, belt, stretch gussets, ribcage, sculpted scapulae, collar.
  const jacket = tailor(
    body,
    material,
    [
      [-0.139, 0, 0, 0.31],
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
      [0.662, 0.079, 0.078, 0.32],
      [0.714, 0.083, 0.081, 0.23, -0.01],
      [0.755, 0.075, 0.076, 0.19, -0.02],
      [0.771, 0, 0, 0.16, -0.02],
    ],
    -1,
    0,
    64,
  )
  const head = group(body, v(0, 0.745, -0.022))
  const visor = racingHelmet(head, color, number)
  const cone = helmetCone(head, prepare)
  const arms = [-1, 1].map((d) => arm(lean, material, d, prepare))
  const legs = [-1, 1].map((d) => leg(lean, material, d))
  function tension() {
    const { x, y, z } = body.rotation
    const twist = clamp(1.34 * y - 0.81 * z, -1, 1)
    const lean = 0.36 * smoothstep(-x, 0.12, 1.04)
    jacket.morphTargetInfluences[0] = Math.max(0, twist) + (1 - Math.abs(twist)) * lean
    jacket.morphTargetInfluences[1] = Math.max(0, -twist) + (1 - Math.abs(twist)) * lean
  }
  function pose(bank, steer, motion, distance, speed, t, joints) {
    const { strike, guard, boost, accel, jolt, pitch: impactPitch, shock, spill } = motion
    const { side = 0, twist = 0, thrust = 0, counter = 0, chamber = 0 } = strike || {}
    const p = motion.life
    cone(motion.cone)
    const flying = strike?.move === 'flykick'
    const heavy = strike?.move === 'chair' || strike?.move === 'mallet'
    const upper = strike && !flying && strike.move !== 'kick' && strike.move !== 'heel'
    const tuck =
      p.tuck * 0.15 +
      Math.abs(p.parry) * 0.13 +
      boost * 0.07 +
      0.077 * accel +
      guard * 0.12 +
      clamp((speed - 42) * 0.001, -0.04, 0.04)
    const lift = 0.19 * chamber + (heavy ? .25 : -.058) * twist
    const pitch =
      0.5 * p.stand +
      0.32 * (p.park || 0) +
      0.25 * Math.abs(p.look) -
      0.23 * p.shake +
      clamp(-0.82 - tuck + lift - 0.26 * impactPitch + 0.013 * sin(distance * 0.085), -1.09, -0.46)
    const swing = side * ((heavy ? .38 : .18) * twist - (upper ? .46 : .33) * thrust + .15 * counter)
    const slide = side * (0.087 * thrust - 0.023 * twist) - 0.086 * bank + 0.024 * shock
    body.position.set(slide, 0.926 + 0.017 * chamber - 0.026 * jolt + 0.003 * sin(t * 34), 0.192)
    body.position.y += 0.24 * p.stand - 0.065 * Math.abs(p.foot)
    body.position.x -= 0.097 * bank + 0.08 * p.parry
    if (upper) body.position.x += side * thrust * (strike.move === 'ram' ? 0.21 : 0.125)
    if (heavy) body.position.y += .094 * twist
    if (flying) {
      body.position.x += side * .28 * thrust
      body.position.y += .16 * thrust
    }
    body.rotation.set(
      pitch,
      -0.17 * bank + swing + 0.14 * shock - 0.395 * p.look + 0.17 * p.parry,
      0.21 * bank + side * (0.24 * thrust - 0.11 * twist) - 0.27 * shock + 0.3 * spill,
      'ZXY',
    )
    tension()
    body.updateMatrix()
    // Lead the shoulder rotation with a glance, then look down the road
    // again while the leg retracts. The bars stay pinned under both gloves.
    head.rotation.set(
      -pitch - 0.074 - 0.18 * guard - 0.14 * jolt,
      0.54 * bank - 0.13 * steer - side * (0.48 * twist + 0.34 * chamber) - 0.24 * shock,
      -0.19 * bank - 0.21 * shock,
    )
    head.rotation.y -= p.look + 0.28 * p.parry + 0.41 * p.shake * sin(10 * t)
    head.rotation.z += 0.34 * p.parry - 0.13 * p.wobble
    head.rotation.x -= 0.25 * p.shake
    head.updateMatrix()
    const free = {
      attack: upper ? strike : null,
      sit: 0,
      wrist: -0.64 - 0.55 * p.tuck,
      point: p.point,
      elbow: (d) => strike?.move === 'elbow' && d === side
        ? v(d * 1.2, 0.28, 0.19)
        : v(d * (0.52 + 0.7 * guard - 0.32 * Math.abs(p.parry)), -1 + 0.7 * guard, 1.1),
      hand(d) {
        const hand = v(0.326 * d, 1.01, -0.37 - 0.093 * d * p.wobble)
        if (p.flick * d > 0) hand.lerp(v(0.63 * d, 1.25, 0.02), Math.abs(p.flick))
        if (p.parry * d > 0) hand.lerp(v(0.26 * d, 1.36, -0.38), Math.abs(p.parry))
        if (p.wave * d > 0)
          hand.lerp(v(d * (0.48 + 0.14 * p.twist), 1.55 + 0.14 * p.twist, 0.39), Math.abs(p.wave))
        if (d < 0 && p.wipe) {
          const shield = v(lerp(-0.155, 0.116, p.stroke), 0.039, -0.237)
            .applyMatrix4(head.matrix)
            .applyMatrix4(body.matrix)
          hand.lerp(shield, p.wipe)
        }
        if (d > 0 && p.fist) hand.lerp(v(0.34, 2.29, -0.1), p.fist)
        if (d < 0 && p.shake) hand.lerp(v(-0.14, 1.28 - 0.34 * p.slap, -0.17), p.shake)
        if (p.point * d > 0) hand.lerp(v(0.635 * d, 1.37 + 0.085 * sin(10 * t + d), -0.16), Math.abs(p.point))
        if (upper && d === side && strike.move !== 'ram') {
          const extend = strike.move === 'feint' ? 0.35 : strike.move === 'grab' ? 0.8 : 1
          hand.lerp(v(0.37 * d, 1.46, 0.09), chamber)
          hand.lerp(
            v(1.06 * d, strike.move === 'grab' ? 1.15 : 1.38, clamp(strike.z, -0.4, 0.36)),
            extend * strike.drive,
          )
          if (strike.move === 'elbow') hand.lerp(v(d * 0.33, 1.48, -0.35), chamber)
          if (hasProp(strike.move)) {
            // Leave room for the handle between the wrist and a close opponent.
            const reach = clamp((strike.range ?? strike.reach) - 0.47, 0.44, 1.06)
            hand.x = lerp(hand.x, d * reach, strike.drive)
          }
          if (strike.move === 'oil' || strike.move === 'banana') hand.lerp(v(.52*d,1.18,.52), strike.drive)
          if (strike.move === 'cone') hand.y += .62 * thrust + .2 * twist
          if (strike.move === 'fish' || strike.move === 'pan') hand.z += .29*twist - .32*counter
          if (strike.move === 'chain') hand.y += .33*twist - .23*counter
          if (strike.move === 'bat') hand.z += .32*twist - .24*thrust
          if (strike.move === 'wrench') hand.y += .16*twist - .22*counter
          if (strike.move === 'fan') hand.y += 0.21 * strike.thrust
          if (strike.move === 'broom') hand.y -= 0.35 * strike.drive
          if (heavy) {
            hand.y += .64 * twist - (strike.miss ? .77 : .36) * counter
            hand.z -= .23 * counter
          }
          if (strike.catchGrip) hand.lerp(v(d*.89,1.46,0),strike.catchGrip)
          if (strike.move === 'grab' || strike.move === 'plunger') hand.z += 0.25 * counter
          if (strike.move === 'plunger') {
            hand.x -= d * 0.39 * counter
            hand.y -= .32*thrust
          }
        }
        return hand
      },
    }
    for (const pose of arms) pose(body, guard, shock, free, joints)
    for (const pose of legs) pose(body, upper ? null : strike, guard, bank, null, p, joints)
  }
  function dismount(w, grip, incoming) {
    cone(null)
    const position = incoming && body.position.clone()
    const torso = incoming && body.quaternion.clone()
    const helmet = incoming && head.quaternion.clone()
    const free = recovery(body, head, w, grip)
    if (w.rig && w.rig.blend < 1) articulated(body, head, w, free)
    if (incoming) {
      // Blend the endpoints, then rebuild the two segments at their shared
      // joint. Interpolating the mesh transforms independently opens gaps.
      const { joints, weight } = incoming
      body.position.lerp(position, weight)
      body.quaternion.slerp(torso, weight)
      head.quaternion.slerp(helmet, weight)
      const { joint, hand, foot, shoe } = free
      free.joint = (d, i) => joint(d, i).lerp(i ? joints[d].knee : joints[d].elbow, weight)
      free.hand = (d) => hand(d).lerp(joints[d].hand, weight)
      free.foot = (d) => foot(d).lerp(joints[d].ankle, weight)
      free.shoe = (d) => shoe(d).slerp(joints[d].shoe, weight)
    }
    tension()
    body.updateMatrix()
    for (const pose of arms) pose(body, 0, 0, free)
    for (const pose of legs) pose(body, null, 0, 0, free)
  }
  return {
    pose,
    dismount,
    setLogo,
    dampen(level, scuffs) {
      dampenSuit(level, scuffs)
      visor(level)
    },
  }
}

// Local torso, helmet and limbs share the simulated pelvis origin. The roll
// onto the supporting shoulder precedes the push up from a supine landing.
function articulated(body, head, w, free) {
  const { row, rest, blend } = w.rig
  const weight = 1 - blend
  const inverse = new T.Quaternion().setFromAxisAngle(v(0, 1, 0), -w.heading)
  const q = (i) => new T.Quaternion().fromArray(row, i).normalize()
  const pos = (i) => v().fromArray(row, i).multiplyScalar(0.001).applyQuaternion(inverse)
  const index = (d) => (d < 0 ? 24 : 40)
  const joint = (d, i) => pos(index(d) + i)
  const support = rest === 'left' ? -1 : rest === 'right' ? 1 : w.side
  const turn = sin(PI * blend) * (rest === 'back' ? 1 : rest === 'front' ? 0 : 0.53)
  const chest = inverse.clone().multiply(q(16))
  const neck = q(16).invert().multiply(q(20))
  body.position.lerp(pos(13), weight)
  body.position.x += support * 0.115 * turn
  body.position.y += 0.128 * turn
  // Rotate in two arcs via a side pose so the head stays above the asphalt.
  if (rest === 'back') {
    const midway = new T.Quaternion().setFromEuler(new T.Euler(-1.44, (support * PI) / 2, 0))
    if (blend < 0.5) body.quaternion.copy(chest).slerp(midway, 2 * blend)
    else body.quaternion.slerp(midway, 2 * weight)
  } else body.quaternion.slerp(chest, weight)
  head.quaternion.slerp(neck, weight)
  // The neck joint can flex independently of the chest in the simulation.
  // Support the helmet at the rendered neck socket while rolling upright.
  const helmet = head.position.clone().applyQuaternion(body.quaternion).add(body.position)
  body.position.y += Math.max(0, 0.155 - helmet.y)
  // A loose pelvis or shoulder can rest beyond the reach of the upright
  // IK chain. Blend towards that chain's limit instead of snapping the
  // joint to full extension on the first frame of the get-up.
  function recoverJoint(point, socket, min, max) {
    socket.applyQuaternion(body.quaternion).add(body.position)
    const offset = point.sub(socket)
    const length = offset.length()
    return offset.setLength(lerp(length, clamp(length, min, max), blend)).add(socket)
  }
  const hand = free.hand,
    foot = free.foot
  Object.assign(free, {
    weight,
    physical: true,
    joint,
    shoe: (d) => inverse.clone().multiply(q(index(d) + 12)),
    hand(d) {
      const palm = hand(d)
      if (d === support) palm.lerp(v(d * 0.36, 0.07, -0.34), turn)
      return recoverJoint(palm.lerp(joint(d, 3), weight), v(d * 0.204, 0.494, -0.002), 0.08, 0.615)
    },
    foot(d) {
      const ankle = foot(d)
      if (d !== support) ankle.z -= 0.31 * turn
      return recoverJoint(ankle.lerp(joint(d, 9), weight), v(d * 0.135, 0.004, 0.002), 0.23, 0.794)
    },
  })
}

// The root follows the simulated pelvis trajectory. Shoulder, hip, knee and
// elbow chains are solved in that root's road plane, including moving grips.
function recovery(body, head, w, grip) {
  const { age, land, air, side, brace, stand, reach, pull, step, sit, stride, running } = w
  const release = smoothstep(age, 0, 0.16)
  const landing = smoothstep(air, 0.64, 1)
  const flight = sin(PI * air)
  const legs = gait(stride, running, !!w.walking)
  const swing = legs.cycle
  const squat = reach * (1 - pull)
  const vault = sin(PI * step)
  const turns = w.frontal ? 2 * PI : 0
  // Tuck in flight, roll across the shoulder on touchdown, then plant
  // the palms before bringing a knee underneath the centre of mass.
  const roll = w.rig ? 0 : side * 2 * PI * smoothstep(age, land, Math.min(w.stop, land + 0.83))
  const airPitch = lerp(-0.82, -PI / 2, air) - turns * (0.38 * air + 0.62 * smoothstep(air, 0, 1))
  const crouch = -0.11 - 0.14 * running - 0.83 * squat - 0.31 * pull
  const pitch = lerp(lerp(airPitch + turns, -1.14, brace), lerp(crouch, -0.82, sit), stand)
  const hip = lerp(
    0.216 + w.height + 0.23 * brace + 0.091 * Math.abs(sin(roll)),
    legs.hip - 0.33 * squat + 0.145 * vault,
    stand,
  )
  body.position.set(0.018 * swing, lerp(hip, 0.926, sit), 0.192 * sit - 0.18 * squat)
  if (w.pickupFeet) {
    for (const d of [-1, 1]) {
      const foot = w.pickupFeet[d]
      const span = (foot.x - d * 0.135) ** 2 + (foot.z - body.position.z) ** 2
      body.position.y = Math.min(body.position.y, foot.y + sqrt(Math.max(0, 0.787 ** 2 - span)))
    }
  }
  body.rotation.set(
    pitch,
    roll - (w.walking ? 0.073 : 0.198) * swing,
    0.22 * side * flight - 0.038 * swing,
    'YXZ',
  )
  head.rotation.set(
    lerp(0.62 * (1 - release) + 0.24 * brace - 0.18 * flight, -pitch - 0.074, stand),
    -0.21 * side * flight + 0.129 * swing,
    0.028 * swing,
  )

  body.rotation.z += w.stagger * 0.31 * sin(age * 13)
  body.position.x += w.stagger * 0.12 * sin(age * 13)
  head.rotation.y += w.stagger * 0.56 * sin(age * 21)
  body.rotation.x -= 0.084 * w.starter
  head.rotation.x -= 0.12 * w.starter
  const transform = (p) => p.applyEuler(body.rotation).add(body.position)
  const tuck = smoothstep(air, 0.07, 0.34) * (1 - landing)
  return {
    sit,
    stride: legs,
    swing: running * (1 - reach) * (1 - w.walking),
    cycle: swing,
    wrist: lerp(-0.2, -1.38, brace * (1 - stand)) - 0.46 * w.starter,
    hand(d) {
      const hand = transform(v(d * (0.34 + 0.19 * flight), 0.38 + 0.27 * tuck, -0.46 + 0.1 * d * flight))
      hand.lerp(v(0.326 * d, 1.01, -0.18), 1 - release)
      hand.lerp(v(d * (0.43 - 0.12 * brace), 0.066, -0.65 + 0.21 * brace + d * 0.07), landing)
      hand.lerp(v(0.276 * d, 0.891, -0.182), stand)
      // Grip the near bar and rear subframe until the bike stands up.
      const support = d === side ? v(0.326 * side, 1.01, -0.37) : v(0.18 * side, 0.835, 0.4)
      if (w.walking && d !== side) support.lerp(v(0.08 * side, 1.01, -0.37), w.walking)
      support.lerp(v(d * 0.326, 1.01, -0.37), step)
      if (reach) {
        const hold = grip(support)
        // Against the barrier the bars may face away. Start the lift by
        // the lower fork and swingarm, moving up to the grips as they rise.
        const shoulder = transform(v(d * 0.204, 0.494, -0.002))
        const gap = shoulder.distanceTo(hold)
        if (gap > 0.58 && pull < 1) {
          const low = grip(v(0.16 * side, 0.28, d === side ? -0.57 : 0.51))
          const nearer = smoothstep(gap - shoulder.distanceTo(low), -0.1, 0.44)
          hold.lerp(low, nearer * smoothstep(gap, 0.58, 1.15) * (1 - smoothstep(pull, 0.42, 1)))
        }
        hand.lerp(hold, reach)
      }
      hand.y = Math.max(0.058, hand.y)
      return hand
    },
    elbow: (d) => v(d * (0.33 + 0.68 * (1 - stand)), lerp(0.22, -0.85, stand), 1),
    foot(d) {
      if (w.pickupFeet) {
        const { x, y, z } = w.pickupFeet[d]
        return v(x, y, z)
      }
      const foot = transform(v(d * (0.23 + 0.08 * flight), -0.66 + 0.34 * tuck, 0.18 + 0.15 * d * flight))
      foot.lerp(v(d * 0.282, 0.452, 0.37), 1 - release)
      const front = side === d
      // Plant the lead sole under the shoulder. The trailing knee bears
      // weight with the heel raised until the pelvis is over the front foot.
      foot.lerp(v(d * 0.205, front ? 0.103 : 0.252, lerp(0.766, front ? -0.213 : 0.642, brace)), landing)
      const f = legs.feet[d]
      foot.lerp(v(d * (0.15 - 0.041 * running + 0.085 * squat), f.y, f.z + d * 0.1 * squat), stand)
      if (step) {
        // The pilot turns through 90 degrees, but the weight-bearing boot
        // stays on the near peg while the other passes over the pillion.
        const peg = v(d * 0.282, 0.452, 0.18)
        if (!front) {
          const arc = sin(PI * step) ** 0.8
          peg.set(
            side * lerp(0.54, -0.282, smoothstep(step, 0.24, 0.76)),
            0.101 + 0.351 * step + 0.865 * arc,
            0.16 + 0.02 * step + 0.46 * arc,
          )
        }
        foot.lerp(grip(peg), front ? smoothstep(step, 0, 0.38) : smoothstep(step, 0, 0.15))
      }
      foot.y = Math.max(0.101, foot.y)
      return foot
    },
    knee: (d) =>
      v(
        d * (0.23 - 0.186 * running + 0.47 * (1 - brace) + (d === side ? 0 : vault * 1.12)),
        -0.11 - 0.48 * sit + (d === side ? 0 : vault * 0.68),
        -1,
      ).applyAxisAngle(v(1, 0, 0), (pitch + 0.6) * (1 - landing)),
    toe: (d) =>
      lerp(
        lerp(lerp(-0.096 - 0.65 * flight, d === side ? 0 : -1.11, landing), legs.feet[d].pitch, stand),
        0.11,
        sit,
      ),
    plant: (d) =>
      w.pickupFeet?.[d].angle ??
      ((-side * PI) / 2) * (1 - step) * smoothstep(step, 0, d === side ? 0.38 : 0.75),
  }
}
