import * as T from '/three.module.min.js'
import { pi, V, group, oval, box, rod, curve, cyl, shade, bake } from './shapes.js'
import { actions, clamp } from './simulation.js'
import { rig } from './rig.js'

const { sin, cos } = Math
const ease = (v) => T.MathUtils.smoothstep(v, 0, 1)
const leans = { water: 0.331, wash: 0.298, work: 0.229, nap: -0.17, cook: 0.15, read: 0.12 }
const nods = { read: 0.293, nap: 0.34, cook: 0.257, wash: 0.257, work: 0.139, water: 0.185 }
function props(root) {
  const book = group(root)
  for (const s of [-1, 1]) {
    const half = group(book, 0.084 * s, 0, 0, 0.31 * s)
    box(half, 0xfff7e3, 0, 0, 0, 0.17, 0.22, 0.021)
    box(half, 0x28585d, 0, 0, 0.014, 0.18, 0.232, 0.011)
    for (let j = 0; j < 7; j++) box(half, 0xc9976a, 0, 0.073 - 0.022 * j, -0.011, 0.126 - 0.019 * (j % 3), 0.003, 0.001)
    box(half, 0xf1c680, 0, 0.058, 0.021, 0.109, 0.008, 0.001)
    box(half, 0xf1c680, 0, 0.036, 0.021, 0.069, 0.004, 0.001)
  }
  bake(book)
  const brush = group(root)
  rod(brush, 0x8d4628, [0, 0, -0.067], [0, 0, 0.23], 0.01)
  rod(brush, 0xdba542, [0, 0, 0.193], [0, 0, 0.246], 0.012)
  oval(brush, 0xe25828, 0, 0, 0.26, 0.015, 0.016, 0.035)
  const spoon = group(root)
  rod(spoon, 0x894724, [0, 0, -0.08], [0, 0, 0.3], 0.014)
  oval(spoon, 0xcb8647, 0, 0, 0.335, 0.046, 0.018, 0.065)
  const can = group(root)
  cyl(can, 0x258488, 0, -0.124, 0, 0.106, 0.171, 0.132)
  rod(can, 0x258488, [0, -0.162, 0.09], [0, -0.062, 0.323], 0.033, 0.018)
  curve(
    can,
    0xffbf36,
    [
      [0, -0.077, 0.09],
      [0, 0.076, 0],
      [0, -0.077, -0.09],
    ],
    0.014,
  )
  const stream = cyl(
    root,
    new T.MeshBasicMaterial({ color: 0x96ddfa, transparent: true, opacity: 0.68 }),
    0,
    0,
    0,
    0.008,
    1,
  )
  const apple = group(root)
  oval(apple, 0xe34a1f, 0, 0, 0.02, 0.043)
  rod(apple, 0x723f29, [0, 0.04, 0.02], [0.01, 0.07, 0.018], 0.005)
  oval(apple, 0x679443, 0.021, 0.053, 0.02, 0.019, 0.007, 0.01)
  return { book, brush, can, stream, spoon, apple }
}

// Solve each arm in the chest's local frame. Keep the original arm lengths
// and use the hand itself as the attachment point when a goal is out of reach.
function limb(root, bones, sign) {
  const side = sign === 1 ? 'Left' : 'Right'
  const bone = (name) => bones[side + name]
  const upper = bone('Arm'),
    fore = bone('ForeArm'),
    hand = bone('Hand')
  const a = fore.position.length(),
    b = hand.position.length()
  const start = fore.position.clone().normalize(),
    end = hand.position.clone().normalize()
  const shoulder = upper.parent
  const dir = V(),
    pole = V(),
    elbow = V(),
    wrist = V()
  const rotation = new T.Quaternion()
  const fingers = [1, 2, 3, 4].map((i) => bone('Finger' + i))
  const anchor = group(hand, sign * 0.014, -0.064, 0.018)
  const point = V()
  return {
    thigh: bone('UpLeg'),
    shin: bone('Leg'),
    foot: bone('Foot'),
    move(swing, wave, goal, weight, grip, angle) {
      upper.rotation.set(-0.29 * swing, 0.03 * sign * wave, -0.066 * sign)
      fore.rotation.set(-0.12, 0, 0.035 * sign)
      hand.rotation.set(0, 0, -0.086 * sign)
      if (goal && weight > 0) {
        const target = shoulder.worldToLocal(root.localToWorld(goal))
        dir.subVectors(target, upper.position)
        const d = clamp(dir.length(), Math.abs(a - b) + 0.01, a + b - 0.0004)
        dir.normalize()
        const u = (a * a - b * b + d * d) / (2 * d)
        pole.set(sign * 0.53, -1, -0.55)
        pole.addScaledVector(dir, -dir.dot(pole)).normalize()
        elbow
          .copy(dir)
          .multiplyScalar(u)
          .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - u * u)))
        wrist.copy(dir).multiplyScalar(d).sub(elbow)
        rotation.setFromUnitVectors(start, elbow.normalize())
        upper.quaternion.slerp(rotation, weight)
        wrist.normalize().applyQuaternion(rotation.invert())
        fore.quaternion.slerp(rotation.setFromUnitVectors(end, wrist), weight)
        hand.rotation.x = angle * weight
      }
      for (const finger of fingers) finger.rotation.z = -sign * (0.16 + grip * 0.86)
      return root.worldToLocal(anchor.getWorldPosition(point))
    },
  }
}
function handAction(key, s, hips, wave, t, speaking) {
  const active = s === 1
  switch (key) {
    case 'read':
      return V(s * 0.168, hips + 0.16, 0.239)
    case 'work':
      return V(s * 0.119, 0.913 + 0.012 * wave * s, 0.439 + 0.016 * sin(2 * t + s))
    case 'nap':
      return V(s * 0.123, hips + 0.14, 0.187)
    case 'chat':
    case 'joke':
      const rest = V(0.15 * s, hips + 0.006, 0.17)
      if (!active && key !== 'joke') return null
      return rest.lerp(
        V(s * (0.169 + 0.048 * wave), hips + 0.136 + 0.102 * sin(t * 0.86 + s), 0.239 + 0.032 * sin(t + s)),
        speaking,
      )
    case 'snack':
      if (active) {
        const bite = ease(0.57 + 0.69 * sin(0.57 * t))
        return V(0.145 - 0.103 * bite, hips + 0.08 + (0.251 + (hips < 1 ? 0.056 : 0)) * bite, 0.247 - 0.131 * bite)
      }
      break
    case 'paint':
      if (active) return V(0.093 + 0.085 * sin(0.84 * t), 1.328 + 0.098 * wave, 0.382)
      break
    case 'cook':
      return active ? V(0.075 + 0.042 * wave, 1.337, 0.391 + 0.055 * cos(t)) : V(-0.214, 1.182, 0.39)
    case 'wash':
      return V(s * 0.049, 1.117 + 0.022 * wave, 0.428 + 0.028 * sin(t + s))
    case 'water':
      return active ? V(0.148, 1.077 + 0.04 * wave, 0.316) : V(-0.19, 0.937, 0.129)
  }
  return null
}

export function actor(scene, id, model) {
  const root = group(scene)
  const { bones: b, hip, dress, express } = rig(root, model)
  const { book, brush, spoon, apple, can, stream } = props(root)
  const legs = [limb(root, b, -1), limb(root, b, 1)]
  const shadow = shade(root, 0, 0, 0.848, 0.466, 0.023)
  const pick = box(root, new T.MeshBasicMaterial({ visible: false }), 0, 0.86, 0, 0.572, 1.717, 0.501)
  pick.userData.id = id
  const headPoint = V()
  let turn = null,
    gesture = 0
  return {
    pick,
    headPoint,
    pose(p, now, dt, speaking) {
      const job = p.job,
        walking = !!job?.route.length,
        key = walking ? '' : job?.key
      const action = actions[key],
        left = job?.left || 0
      const blend = action ? ease(Math.min(action.time - left, left) / 2.5) : 0
      const sit = ['nap', 'read', 'work'].includes(key) ? blend : 0
      const sleep = key === 'sleep' ? blend : 0
      const swing = walking ? sin(p.stride) : 0,
        t = now * 4.71 + id * 2.16,
        wave = sin(t)
      const desk = key === 'work'
      if (turn === null) {
        turn = p.yaw
        gesture = Number(speaking)
      }
      gesture += (Number(speaking) - gesture) * (1 - Math.exp(-dt * 9))
      turn += Math.atan2(sin(p.yaw - turn), cos(p.yaw - turn)) * Math.min(1, dt * 14)
      root.position.set(p.x, 0, p.z)
      if (sit) root.position.lerp(V(desk ? 4.323 : p.x, 0, desk ? 1.701 : -0.469), sit)
      if (sleep) root.position.lerp(V(id ? 4.075 : 3.136, 0, -2.639), sleep)
      root.rotation.y = turn * (1 - sleep)
      const reach = key === 'cook' ? 0.257 : key === 'wash' ? 0.299 : key === 'paint' ? 0.113 : 0
      root.translateZ(reach * blend)
      const hips = hip + (id ? 0.006 : 0.011)
      const h =
        hips +
        (walking ? -0.039 * swing * swing : 0.004 * sin(0.51 * t)) +
        sit * ((desk ? 0.664 : 0.692) + (id ? 0 : 0.017) - hips) +
        sleep * (1.007 - hips)
      b.Hips.position.y = h
      b.Hips.rotation.set((-sleep * pi) / 2, -0.079 * swing, 0.016 * swing)
      const lean = (leans[key] ?? 0) * blend
      b.Spine.rotation.set(lean * 0.66, 0.093 * swing, 0.016 * sin(t * 0.48))
      b.Chest.rotation.set(lean * 0.34 + 0.017 * wave, 0.072 * swing + 0.026 * sin(0.36 * t), 0)
      b.Neck.rotation.x = 0.31 * sleep
      b.Head.rotation.set(
        (nods[key] ?? 0) * blend + 0.15 * sleep + 0.032 * sin(t * 0.7),
        (walking ? 0.035 : 0.114) * sin(t * 0.31) - 0.13 * sleep,
        key === 'nap' ? 0.197 * blend : 0.04 * sin(t * 0.61),
      )
      const closed = sleep || (key === 'nap' ? sit : 0)
      express('blink', closed || ease((sin(now * 1.73 + id * 2.69) - 0.986) / 0.014))
      express('smile', action?.bond ? 0.58 * blend : 0.12)
      express('joy', key === 'joke' ? 0.56 * blend : 0)
      express('aa', speaking ? 0.31 * (0.5 + 0.5 * sin(t * 3)) : 0)
      express('oh', speaking ? 0.26 * (0.5 + 0.5 * sin(t * 2.22)) : key === 'snack' ? 0.23 * (1 + wave) : 0)
      express('sad', !closed && Math.min(...p.needs) < 21 ? 0.42 : 0)
      dress[0] = sit
      dress[1] = sleep
      // Follow the stride with the front pleats. Hair tips and the whale tail
      // lag the hips, independently of camera movement or frame rate.
      for (let i = 0; i < 12; i++) {
        const a = (i * pi) / 6
        b['Pleat' + i].rotation.x = -Math.max(0, -sin(a) * swing) * 0.155 - 0.009 * wave * (1 - sit)
        b['Hem' + i].rotation.z = 0.034 * swing * cos(a)
      }
      for (let i = 1; i <= 9; i++) {
        b['Wave' + i + '_Mid'].rotation.set(0.055 * wave + lean * 0.23, 0, 0.073 * swing)
        b['Wave' + i + '_Tip'].rotation.set(0.087 * sin(t - 0.75), 0, 0.098 * swing)
      }
      if (b.TailRoot) {
        b.TailRoot.rotation.y = (0.147 * sin(t * 0.63) - 0.083 * swing) * (1 - sit)
        b.TailMid.rotation.z = 0.092 * wave
        b.Fluke.rotation.x = 0.139 * cos(t * 0.62)
      }
      let palm
      for (let i = 0; i < 2; i++) {
        const leg = legs[i],
          s = i * 2 - 1
        const lift = walking ? Math.max(0, -s * cos(p.stride)) : 0
        const bend = lift * 0.59 + sit * 1.345
        leg.thigh.rotation.x = s * swing * 0.312 - bend * 0.5 - sit * 0.773
        leg.shin.rotation.x = bend
        leg.foot.rotation.x = -0.24 * lift + 0.076 * sit
        const goal = handAction(key, s, h, wave, t, gesture)
        palm = leg.move(
          s * swing,
          wave,
          goal,
          blend,
          goal && i && !action?.bond && !desk ? 0.92 : 0.1,
          desk ? 0.325 : key === 'snack' ? 0.16 : -0.12,
        )
      }
      const held = blend > 0.45
      book.visible = key === 'read' && held
      brush.visible = key === 'paint' && held
      spoon.visible = key === 'cook' && held
      apple.visible = key === 'snack' && held
      can.visible = stream.visible = key === 'water' && held
      if (book.visible) {
        book.position.set(0, h + 0.164, 0.314)
        book.rotation.x = -0.58
      }
      if (brush.visible) {
        brush.position.copy(palm)
        brush.rotation.set(-0.085 + 0.084 * wave, -0.194 + 0.09 * cos(t), 0)
      }
      if (spoon.visible) {
        spoon.position.copy(palm)
        spoon.rotation.set(0.438, -0.226 + 0.17 * cos(t), 0)
      }
      if (apple.visible) apple.position.copy(palm).add(V(0, -0.046, 0.002))
      if (can.visible) {
        can.position.copy(palm)
        can.rotation.x = 0.564 + 0.094 * wave
        const tip = V(0, -0.062, 0.323).applyQuaternion(can.quaternion).add(palm)
        stream.scale.y = Math.max(0.01, tip.y - 0.4)
        stream.position.copy(tip)
        stream.position.y -= stream.scale.y / 2
      }
      shadow.visible = !(sit || sleep)
      pick.position.y = sleep ? 1 : 0.86
      pick.scale.set(1, sleep ? 0.29 : 1, sleep ? 3.71 : 1)
      b.Head.localToWorld(headPoint.set(0, 0.3, 0))
      if (sleep) headPoint.y = 1.325
    },
  }
}
