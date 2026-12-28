import { Part, v, clamp, mix, joint, blend, sin } from './mesh.js'
import { gold, white } from './designs.js'

const up = v(0, 1, 0)
export const upperLength = 1.29,
  foreLength = 1.208

// Keep both lengths exact. Project a lateral elbow pole onto the circle
// of solutions; the same pole is used throughout the raising arc.
export function solve(shoulder, target, s) {
  const dir = target.clone().sub(shoulder)
  const reach = clamp(dir.length(), Math.abs(upperLength - foreLength) + 0.001, upperLength + foreLength - 0.001)
  if (dir.lengthSq() < 1e-10) dir.copy(up)
  else dir.normalize()
  const mid = (reach * reach + upperLength ** 2 - foreLength ** 2) / (2 * reach)
  const pole = v(0.53 * s, -1, -0.34)
  pole.addScaledVector(dir, -pole.dot(dir))
  if (pole.lengthSq() < 1e-10) pole.crossVectors(dir, up)
  pole.normalize()
  return {
    elbow: shoulder
      .clone()
      .addScaledVector(dir, mid)
      .addScaledVector(pole, Math.sqrt(Math.max(0, upperLength ** 2 - mid ** 2))),
    wrist: shoulder.clone().addScaledVector(dir, reach),
  }
}

function hand(root, s, d, mat) {
  const color = d.id === 'kimi' ? white : d.skin
  const palm = new Part()
  palm.loft(color, [
    [-0.084, 0.092, 0.078],
    [0.053, 0.13, 0.087],
    [0.19, 0.193, 0.101],
    [0.327, 0.189, 0.084],
    [0.383, 0.155, 0.06],
    [0.39, 0.012, 0.017],
  ])
  palm.ball(color, -s * 0.119, 0.154, 0.045, 0.099, 0.158, 0.085, 0.27 * s)
  palm.finish(root, mat, 'palm')
  const digits = []
  // Index through pinky. In a raised palm +Z faces the audience.
  for (let i = 0; i < 5; i++) {
    const thumb = i === 4
    const finger = joint(
      root,
      'digit' + i,
      thumb ? -0.139 * s : (i - 1.5) * s * 0.096,
      thumb ? 0.164 : 0.335 - (i === 3 ? 0.04 : 0),
      thumb ? 0.057 : 0,
    )
    const segments = []
    let parent = finger
    const length = [0.421, 0.459, 0.421, 0.334, 0.295][i]
    for (let k = 0; k < 3; k++) {
      const link = k ? joint(parent, 'phalanx' + k, 0, segments.at(-1).length, 0) : finger
      const h = length * [0.429, 0.32, 0.251][k],
        w = (thumb ? 0.063 : i === 3 ? 0.048 : 0.053) - k * 0.004
      const m = new Part()
      m.loft(
        color,
        [
          [-w * 0.8, w * 0.36],
          [-w * 0.52, w * 0.82],
          [0, w],
          [h * 0.81, w * 0.966],
          [h, w * 0.91],
          [h + w * 0.58, w * 0.723],
          [h + w * 0.85, w * 0.148],
        ],
        10,
      )
      m.finish(link, mat)
      segments.push({ link, length: h })
      parent = link
    }
    digits.push(segments)
  }
  return (amount, sign) => {
    digits.forEach((segments, i) => {
      const thumb = i === 4
      const close = sign === 'fist' || (sign === 'v' && i >= 2) || (sign === 'point' && i > 0)
      const curl = mix(0.18, close ? 1 : 0.025, amount)
      const spread = sign === 'v' && i < 2 ? [-0.269, 0.263][i] : close ? 0 : (i - 1.45) * 0.135
      for (const [k, { link }] of segments.entries()) {
        if (thumb) {
          const tuck = amount * Number(close)
          link.rotation.set(0.288 + tuck * 0.55, -s * tuck * 0.92, s * (k ? -0.252 * tuck : 0.709 - 0.79 * tuck), 'ZXY')
        } else {
          link.rotation.set(curl * [1.13, 1.46, 0.95][k], 0, k ? 0 : -s * mix(0.035 * (i - 1), spread, amount), 'ZXY')
        }
      }
    })
  }
}

export function arm(parent, s, d, mat) {
  const upper = joint(parent, s < 0 ? 'right-arm' : 'left-arm')
  const fore = joint(parent, s < 0 ? 'right-forearm' : 'left-forearm')
  const wrist = joint(parent, s < 0 ? 'right-hand' : 'left-hand')
  const { coat, trim, id } = d
  const sleeve = new Part(),
    cuff = new Part()
  const puff = ['deepseek', 'claude', 'openai', 'grok', 'hunyuan'].includes(id)
  const r = puff ? 0.399 : 0.319
  sleeve.loft(coat, [
    [-0.337, 0.019],
    [-0.288, 0.214],
    [-0.168, 0.316],
    [0.034, r],
    [0.282, r * 1.033],
    [0.484, r * 0.91],
    [0.637, 0.279],
    [0.926, 0.258],
    [1.247, 0.245],
    [1.389, 0.163],
    [1.41, 0.012],
  ])
  sleeve.loft(trim, [
    [0.492, r * 0.949],
    [0.58, r * 0.86],
  ])
  sleeve.loft(gold, [
    [0.565, r * 0.905],
    [0.591, r * 0.874],
  ])
  sleeve.finish(upper, mat, 'sleeve')
  cuff.ball(coat, 0, 0, 0, 0.246)
  cuff.loft(coat, [
    [0, 0.247],
    [0.34, 0.274],
    [0.755, 0.239],
    [0.88, 0.243],
    [1.14, 0.164],
    [1.217, 0.095],
  ])
  cuff.loft(trim, [
    [0.909, 0.241],
    [1.114, 0.186],
    [1.185, 0.198],
    [1.191, 0.139],
  ])
  cuff.loft(gold, [
    [0.942, 0.239],
    [0.975, 0.236],
  ])
  if (puff)
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      cuff.ball(trim, 0.175 * Math.cos(a), 1.134, 0.175 * sin(a), 0.066, 0.092, 0.066, 0, 8)
    }
  cuff.ball(blend(d.skin, 0x8c4951, 0.06), 0, foreLength, 0, 0.134)
  cuff.finish(fore, mat, 'cuff')
  const fingers = hand(wrist, s, d, mat)
  return (t, raise, amount, sign) => {
    const wave = sign === 'wave' ? sin(t * 6.78) : 0
    const fist = sign === 'fist',
      point = sign === 'point'
    const a = clamp(amount)
    const x = fist ? 1.274 : point ? 1.17 : 1.592
    const y = fist ? -1.838 : point ? -1.462 : -1.263
    const shoulder = v(1.093 * s, -1.875 + raise + 0.121 * a, 0.044)
    const target = v(
      s * mix(0.634, x + 0.096 * wave, a),
      mix(-3.791, y + 0.056 * sin(4 * t), a),
      mix(0.887, point ? 1.66 : 1.211, a) + 0.36 * sin(a * Math.PI),
    )
    const hit = solve(shoulder, target, s)
    upper.position.copy(shoulder)
    fore.position.copy(hit.elbow)
    wrist.position.copy(hit.wrist)
    upper.quaternion.setFromUnitVectors(up, fore.position.clone().sub(shoulder).normalize())
    fore.quaternion.setFromUnitVectors(up, wrist.position.clone().sub(fore.position).normalize())
    wrist.rotation.set(
      mix(0.268, point ? 0.723 : 0.026, a),
      s * mix(2.69, 0.058, a),
      s * mix(2.383, 0.068 + 0.283 * wave, a),
      'ZXY',
    )
    fingers(a, sign)
  }
}
