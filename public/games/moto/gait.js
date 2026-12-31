// Distances in the pilot's frame, where -Z is forward. One cycle is two
// steps. An ankle moves backwards at road speed during its planted phase.
const { PI, cos, sin, sqrt } = Math
export const RUN_STEP = 1.32
export const PUSH_STEP = 0.79
const mix = (a, b, t) => a + (b - a) * t

// Phase, fore/aft, ankle height, toe pitch, fore/aft tangent.
// The loop joins the stance at the same position AND speed at both ends.
const run = [
  [0, -0.295, 0.101, 0.052, 2 * RUN_STEP],
  [0.075, -0.097, 0.101, 0, 2 * RUN_STEP],
  [0.187, 0.19868, 0.101, 0, 2 * RUN_STEP],
  [0.273, 0.42572, 0.202, -0.59, 2 * RUN_STEP],
  [0.37, 0.555, 0.407, -1.03, 0],
  [0.487, 0.373, 0.519, -1.02, -2.59],
  [0.68, -0.131, 0.337, -0.55, -2.37],
  [0.86, -0.405, 0.207, 0.035, 0],
  [0.94, -0.392, 0.132, 0.175, 0.61],
  [1, -0.295, 0.101, 0.052, 2 * RUN_STEP],
]
const push = [
  [0, -0.393, 0.118, 0.17, 2 * PUSH_STEP],
  [0.095, -0.2429, 0.101, 0, 2 * PUSH_STEP],
  [0.365, 0.1837, 0.101, 0, 2 * PUSH_STEP],
  [0.533, 0.44914, 0.189, -0.51, 2 * PUSH_STEP],
  [0.601, 0.494, 0.238, -0.72, 0],
  [0.715, 0.229, 0.264, -0.65, -3.37],
  [0.837, -0.171, 0.19, -0.24, -3.28],
  [0.948, -0.433, 0.149, 0.156, 0],
  [1, -0.393, 0.118, 0.17, 2 * PUSH_STEP],
]

function foot(sequence, p) {
  const i = sequence.findIndex((row) => row[0] > p)
  const a = sequence[i - 1],
    b = sequence[i]
  const span = b[0] - a[0],
    u = (p - a[0]) / span
  const ease = u * u * (3 - 2 * u)
  const z = mix(a[1], b[1], ease) + span * u * (1 - u) * ((1 - u) * a[4] - u * b[4])
  const pitch = mix(a[3], b[3], ease)
  const sole = 0.095 * cos(pitch) + Math.max(0.09 * sin(pitch), -0.225 * sin(pitch))
  return { z, y: Math.max(sole + 0.004, mix(a[2], b[2], ease)), pitch }
}

export function gait(stride, amount, walking) {
  const phase = stride / (2 * PI)
  const weight = Math.min(1, amount)
  const cycle = cos(stride - 0.21) * weight
  const feet = {}
  let hip = mix(0.871, (walking ? 0.848 : 0.834) - (walking ? 0.016 : 0.032) * cos(2 * stride - 1.63), weight)
  for (const d of [-1, 1]) {
    const p = (phase + (d < 0 ? 0.5 : 0)) % 1
    const step = foot(walking ? push : run, p)
    const y = mix(0.101, step.y, weight),
      z = step.z * weight
    const hipZ = -d * cycle * 0.027
    // Lower the pelvis instead of shortening the leg or dragging a planted
    // boot off the pavement. Keep a small bend at full extension.
    hip = Math.min(hip, y + sqrt(0.789 ** 2 - (z - hipZ) ** 2))
    feet[d] = { y, z, hipZ, pitch: step.pitch * weight }
  }
  return { hip, feet, cycle, weight }
}

// The right arm swings back when the right foot comes forward. Build
// the elbow first, then the wrist, so a backswing can't invert the joint.
export function armSwing(d, cycle) {
  const sweep = d * cycle
  const upper = 0.18 + 0.79 * sweep
  const fore = upper - (1.54 - 0.22 * sweep)
  const segment = (angle, width, length) => {
    const along = sqrt(length * length - width * width)
    return [d * width, -cos(angle) * along, sin(angle) * along]
  }
  return { upper: segment(upper, 0.061, 0.3), fore: segment(fore, -0.035, 0.32), wrist: fore + 0.18 }
}
