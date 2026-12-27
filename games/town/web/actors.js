import * as T from '/three.module.min.js'
import { design } from '/games/tetris/actors/studio/designs.js'
import { joint, clamp, v, mix } from '/games/tetris/actors/studio/mesh.js'
import { arm, upperLength, foreLength } from '/games/tetris/actors/studio/arms.js'
import { portrait, materials } from './atelier.js'
import { hairstyle } from './hairstyle.js'
import { wardrobe, bodice, legs, skirt } from './tailor.js'

const up = v(0, 1, 0)
const { sin, cos, PI } = Math
const strides = [1, 0.98, 1.04, 0.955, 1.018, 1.02]

function restingPose(id) {
  if (['deepseek', 'qwen', 'baichuan', 'doubao', 'hunyuan'].includes(id)) return 'fold'
  if (['claude', 'nvidia', 'mistral', 'grok'].includes(id)) return 'hip'
  if (id === 'zhipu') return 'glasses'
  if (['openai', 'kimi', 'stepfun'].includes(id)) return 'pendant'
  return 'behind'
}

// Drive the studio sleeve, cuff and individual finger joints from town-space
// targets. The arm lengths and bend plane differ from the seated studio poses.
function sleeve(parent, s, d, mat) {
  const flex = arm(parent, s, d, mat)
  const side = s < 0 ? 'right' : 'left'
  const [upper, fore, hand] = ['arm', 'forearm', 'hand'].map((k) => parent.getObjectByName(side + '-' + k))
  const reach = 1.38
  upper.scale.y = fore.scale.y = reach
  hand.scale.setScalar(1.095)
  const shoulder = v(s * 1.192, -1.974, 0.005),
    elbow = v(),
    axis = v(),
    pole = v()
  const A = upperLength * reach,
    B = foreLength * reach
  return (t, swing, pose, amount) => {
    const talking = pose === 'talk',
      reading = pose === 'read',
      sing = pose === 'sing'
    flex(t, 0, talking || sing ? 0.43 : 0, 'idle')
    const gesture = talking || sing
    const beat = sin(t * 3)
    const belt = pose === 'hip',
      pendant = pose === 'pendant',
      behind = pose === 'behind',
      fold = pose === 'fold'
    const glasses = pose === 'glasses'
    const palm = glasses
      ? v(s * 0.982, -1.031 + 0.059 * beat, 1.163)
      : belt
        ? v(1.077 * s, -4.016, 0.229)
        : behind
          ? v(0.451 * s, -4.414, -0.906)
          : fold
            ? v(0.514 * s + (d.id === 'hunyuan' ? 0.28 : 0), -4.251 - 0.119 * s, 1.061 - 0.123 * s)
            : pendant
              ? v(0.693 * s, -2.427 + 0.09 * beat, 1.268)
              : gesture
                ? v((1.451 + 0.156 * beat) * s, sing ? -0.947 : -2.48 + 0.25 * beat, 1.722)
                : reading
                  ? v(0.749 * s, -3.923 + 0.134 * sin(t * 2 + s), 1.326)
                  : v(s * 1.57, -5.369, 0.245)
    const wrist = v(
      s * (1.61 + 0.059 * sin(t * 1.31 + s)),
      -5.27 + 0.163 * swing ** 2,
      0.396 + swing + 0.13 * sin(t * 0.87 + s),
    )
    wrist.lerp(palm, amount)
    axis.subVectors(wrist, shoulder)
    const dist = clamp(axis.length(), 0.21, A + B - 0.002)
    axis.normalize()
    wrist.copy(shoulder).addScaledVector(axis, dist)
    const mid = (dist ** 2 + A ** 2 - B ** 2) / (2 * dist)
    pole.set(s * (0.145 + (belt ? 1.85 : 0.52) * amount), -1, behind ? -0.03 : -0.81)
    pole.addScaledVector(axis, -axis.dot(pole)).normalize()
    elbow
      .copy(shoulder)
      .addScaledVector(axis, mid)
      .addScaledVector(pole, Math.sqrt(Math.max(0, A * A - mid * mid)))
    upper.position.copy(shoulder)
    fore.position.copy(elbow)
    hand.position.copy(wrist)
    upper.quaternion.setFromUnitVectors(up, axis.subVectors(elbow, shoulder).normalize())
    fore.quaternion.setFromUnitVectors(up, axis.subVectors(wrist, elbow).normalize())
    const tipX = glasses
      ? -0.193
      : belt
        ? 2.75
        : pendant
          ? -0.323
          : fold
            ? 2.89
            : behind
              ? 3.34
              : gesture
                ? 0.39
                : 1.729
    const twist = glasses ? -2.09 : pendant ? -2.66 : belt ? -1.46 : fold ? -0.619 : gesture ? -0.572 : -1.11
    const tilt = glasses
      ? 0.342
      : pendant
        ? 0.656
        : belt
          ? -0.482
          : fold
            ? -1.181
            : behind
              ? -0.674
              : gesture
                ? 0.194 * beat
                : 0.412
    hand.rotation.set(
      mix(2.985 - 0.26 * swing, tipX, amount),
      s * mix(-1.33, twist, amount),
      s * mix(0.195, tilt, amount),
      'ZXY',
    )
  }
}
export function actor(scene, a) {
  const d = wardrobe(design(a.key)),
    m = materials(scene)
  const anchor = joint(scene, a.key, a.x, 0, a.z)
  const root = joint(anchor, 'pivot')
  root.rotation.y = a.angle
  root.scale.setScalar(0.1667 * strides[a.i])
  const hip = joint(root, 'hip', 0, 7.7, 0)
  const feet = legs(hip, d, m.cloth)
  const hem = joint(hip, 'hem')
  skirt(hem, d, m.cloth)
  const spine = joint(hip, 'spine')
  const body = joint(spine, 'body', 0, 4, 0)
  const neck = joint(body, 'neck', 0, -0.68, 0)
  const head = joint(neck, 'head', 0, 0.58, 0)
  head.scale.setScalar(1.034)
  const paint = portrait(head, d, m)
  const locks = hairstyle(head, d, m)
  bodice(body, d, m.cloth)
  const arms = [-1, 1].map((s) => sleeve(body, s, d, m.cloth))
  root.traverse((o) => {
    if (
      o.isMesh &&
      !['locks', 'insignia', 'ears', 'palm'].includes(o.name) &&
      !o.parent.name.startsWith('digit') &&
      !o.parent.name.startsWith('phalanx')
    )
      o.castShadow = true
  })
  const ring = new T.Mesh(new T.RingGeometry(0.56, 0.614, 48), new T.MeshBasicMaterial({ color: 0xfffbb0 }))
  ring.rotation.x = -PI / 2
  ring.position.y = 0.047
  anchor.add(ring)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(0.98, 0.78),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 pos; void main(){pos=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 pos; void main(){gl_FragColor=vec4(.18,.12,.16,.52*(1.-smoothstep(.03,1.,length(pos))));}',
    }),
  )
  shadow.rotation.x = -PI / 2
  shadow.position.set(0.031, 0.04, 0.02)
  anchor.add(shadow)

  const idle = restingPose(d.id)
  let phase = 0,
    strength = 0,
    gesture = 1,
    pose = idle,
    speed = 0
  const counter = new T.Matrix4()
  function update(t, dt, now, selected) {
    m.update()
    const p = anchor.position
    const x = a.x - p.x,
      z = a.z - p.z,
      dist = Math.hypot(x, z)
    const step = dist > 3 ? dist : Math.min(dist, dt * (1.23 + Math.max(0, dist - 0.3) * 4))
    p.x += (x * step) / Math.max(dist, 0.0001)
    p.z += (z * step) / Math.max(dist, 0.0001)
    const walk = dist > 0.026 || a.path?.length
    speed += (Number(!!walk) - speed) * (1 - Math.exp(-dt * 14))
    phase = (phase + step * 4.52) % (2 * PI)
    const angle = (dist > 0.06 ? Math.atan2(x, z) : a.angle) - root.rotation.y
    root.rotation.y += Math.atan2(sin(angle), cos(angle)) * (1 - Math.exp(-dt * 10))
    ring.visible = selected
    const tm = t + a.i * 1.31
    const speech = !walk && a.line && now - a.lineTime < 10
    const conversation = !walk && (speech || a.talkUntil > now)
    const resting = a.previous === 'rest' && !walk
    const reading = ['eat', 'job', 'snack'].includes(a.previous)
    const relaxArms = sin(tm * 0.58 + a.i) < (idle === 'glasses' ? 0.69 : -0.45)
    const poseGoal = walk
      ? 'idle'
      : speech
        ? 'talk'
        : a.previous === 'music'
          ? 'sing'
          : reading
            ? 'read'
            : relaxArms
              ? 'idle'
              : idle
    if (poseGoal !== pose && gesture < 0.02) pose = poseGoal
    gesture += (Number(poseGoal === pose && pose !== 'idle') - gesture) * (1 - Math.exp(-dt * 7))
    const sway = sin(tm * 1.76),
      beat = sin(phase)
    const weight = sin(tm * 0.66 + 0.81 + a.i * 0.87) * (1 - speed)
    const bend = 0.16 + 0.039 * sway
    hip.position.x = 0.153 * weight
    hip.rotation.set(0, 0.084 * beat * speed - 0.152 * weight, 0.041 * weight + 0.031 * speed * cos(phase))
    spine.rotation.set(
      0.04 * speed + 0.014 * sway + 0.106 * Number(resting),
      -0.179 * speed * beat + 0.261 * weight,
      -0.084 * weight - 0.02 * speed * cos(phase),
    )
    strength += (Number(!!conversation) - strength) * (1 - Math.exp(-dt * 7))
    neck.rotation.set(
      -0.062 + 0.063 * strength * sin(tm * 4.3) + 0.032 * sway + 0.209 * Number(resting),
      -0.143 * weight + 0.102 * sin(tm * 1.01) * (1 - speed),
      0.037 * cos(tm * 1.31) + 0.049 * strength,
    )
    hem.rotation.set(0.025 * speed, 0.113 * beat * speed + 0.037 * sway, -0.042 * weight + 0.057 * speed * beat)
    locks.rotation.x = 0.084 * speed * cos(phase) + 0.017 * sway
    locks.rotation.z = 0.033 * weight - 0.046 * speed * beat
    m.locks.uniforms.counter.value.setFromMatrix4(counter.makeRotationFromQuaternion(neck.quaternion).invert())
    let floor = 0
    for (const { thigh, knee, shoe, s } of feet) {
      const launch = Math.max(0, s * cos(phase))
      const aStep = s * beat
      const relax = bend * (1 - 0.72 * s * weight)
      thigh.rotation.set(
        mix(-relax * 0.87, -0.327 * aStep - 0.316 * launch - 0.082, speed),
        s * (0.11 + 0.098 * (1 - speed)),
        0.031 * s - 0.067 * weight - 0.042 * s * (1 - speed),
      )
      knee.rotation.x = mix(relax, 0.146 + 0.643 * launch, speed)
      shoe.rotation.x = -thigh.rotation.x - knee.rotation.x + 0.15 * speed * launch
      // Keep the lower of the two soles planted through each change of support.
      const reach =
        -knee.position.y * cos(thigh.rotation.x) - shoe.position.y * cos(thigh.rotation.x + knee.rotation.x)
      floor = Math.max(
        floor,
        0.47 -
          thigh.position.y +
          reach * cos(hip.rotation.z + thigh.rotation.z) -
          thigh.position.x * sin(hip.rotation.z),
      )
    }
    hip.position.y = floor
    const single = pose === 'talk' || pose === 'hip' || pose === 'pendant' || pose === 'glasses'
    for (let j = 0; j < 2; j++)
      arms[j](tm, (1 - 2 * j) * speed * beat * 0.864, pose, single && j !== a.i % 2 ? 0 : gesture)
    const blinking = tm % 4.08
    const blink = resting ? 1 : blinking < 0.172 ? Math.round(sin((blinking * PI) / 0.172) * 4) * 0.25 : 0
    const lip = speech ? Math.round((0.5 + 0.5 * sin(tm * 17)) * 3) / 3 : 0
    const sad = ['失望', '内疚', '失落', '烦躁'].includes(a.feeling)
    paint(blink, lip, sad, reading && !walk ? 0 : Math.round(0.9 * sin(tm * 1.234)) * 0.018)
  }
  return { anchor, update }
}
