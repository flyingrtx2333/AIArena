import * as T from '/three.module.min.js'
import { halo } from './textures.js'
import { racer } from './rider.js'
import { chassis } from './chassis.js'

export const bikeIndex = (seat) => 'ABCDEFGH'.indexOf(seat)
export const paints = ['#ff321a', '#01baff', '#ffbf00', '#b44bff', '#38e381', '#ff2e87', '#e6f1ff', '#1760ff']

// Additive tapered plumes start inside the pipes. Their axes follow the
// mufflers through lean and pitch, rather than facing the camera.
function afterburners(fixtures) {
  const cone = new T.CylinderGeometry(0.002, 0.04, 1, 12, 6, true).translate(0, 0.5, 0)
  const material = new T.ShaderMaterial({
    blending: T.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    vertexShader: `varying vec2 tex;
      void main(){
        tex=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 tex;
      void main(){
        float heat=(1.-tex.y)*(.93+.07*sin(37.7*tex.x+9.*tex.y));
        vec3 c=mix(vec3(.08,.23,1.),vec3(.48,1.5,2.6),pow(heat,2.));
        gl_FragColor=vec4(c,heat*heat);
        #include <colorspace_fragment>
      }`,
  })
  return fixtures.map(({ pipe }, i) => {
    const d = i ? 1 : -1
    const jet = new T.Mesh(cone, material)
    jet.position.set(d * 0.272, 0.54, 0.814)
    jet.quaternion.setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      new T.Vector3(-d * 0.014, 0.176, 0.435).normalize(),
    )
    pipe.add(jet)
    return jet
  })
}

export function motorcycle(scene, index, paint = index, hide, prepareGear) {
  const root = new T.Group(),
    lean = new T.Group(),
    pilot = new T.Group()
  root.add(lean, pilot)
  scene.add(root)
  const number = String(index + 1).padStart(2, '0')
  const { wheels, tires, fixtures, damage, finish, reset } = chassis(lean, paints[paint], number, scene)
  const rider = racer(pilot, paints[paint], number, hide, prepareGear)
  const soft = halo()

  // Ambient occlusion under the frame and a smaller dense core at each tyre.
  function contact(width, length, z, opacity) {
    const shade = new T.Mesh(
      new T.PlaneGeometry(width, length),
      new T.MeshBasicMaterial({ map: soft, transparent: true, color: '#08090f', opacity, depthWrite: false }),
    )
    shade.rotation.x = -Math.PI / 2
    shade.position.set(0, 0.018, z)
    root.add(shade)
    return shade
  }
  const shadow = contact(1.65, 3.21, 0, 0.82)
  const tyres = wheels.map((w) => contact(0.48, 0.87, w.position.z, 0.98))
  const foot = contact(1.05, 1.75, 0, 0.67)
  const inverse = new T.Matrix4()
  const road = new T.Quaternion()
  const attitude = new T.Quaternion()
  const up = new T.Vector3()
  const street = new T.Euler(0, 0, 0, 'YXZ')
  function glow(color, x, y, z, w, h) {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({
        map: soft,
        color,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
    )
    sprite.scale.set(w, h, 1)
    sprite.position.set(x, y, z)
    lean.add(sprite)
    return sprite
  }
  const brake = glow('#ff2713', 0, 0.94, 0.98, 0.59, 0.28)
  const jets = afterburners(fixtures)
  function ridingFrame(frame, speed, vx, ax, motion) {
    const { accel, spill, roll, yaw, jolt, pitch } = motion
    const life = motion.life
    // Align the wheels to travel, then lean into the net acceleration of
    // the racing line. Unload the lean as the rider comes to a stop.
    const rolling = T.MathUtils.smoothstep(speed, 0, 6)
    const heading = rolling * T.MathUtils.clamp(Math.atan2(vx, Math.max(speed, 4)), -0.36, 0.36)
    const lateral = ax + frame.turn * speed * speed
    const bank = -rolling * T.MathUtils.clamp(Math.atan2(lateral, 9.81), -0.78, 0.78)
    root.rotation.set(Math.atan(frame.slope), -frame.yaw + yaw - heading, 0, 'YXZ')
    const angle = T.MathUtils.clamp(bank + roll + life.wobble * 0.135, -0.85, 0.85)
    lean.rotation.order = 'XYZ'
    lean.rotation.y = 0
    lean.rotation.z = T.MathUtils.lerp(angle, -1.22 * Math.sign(spill), Math.abs(spill))
    // Pivot around the tyre patch, keeping the tyres planted during compression.
    lean.position.y = 0.069 * (1 - Math.cos(lean.rotation.z)) + Math.abs(spill) * 0.13
    lean.rotation.x = 0.01 * accel - pitch * 0.021
    lean.position.y -= T.MathUtils.clamp(jolt, -1, 1) * 0.015
    const pitchLoad = life.pitch
    const compression = 0.058 * Math.max(0, -pitchLoad)
    lean.rotation.x += 0.159 * pitchLoad
    lean.position.y += 0.73 * Math.abs(Math.sin(lean.rotation.x)) - compression
    wheels[1].position.y = 0.328 + compression
    wheels[1].rotation.order = 'YXZ'
    const lock =
      rolling * T.MathUtils.clamp(Math.atan2(1.46 * lateral, Math.max(16, speed * speed)), -0.35, 0.35)
    wheels[1].rotation.y = (wheels[1].userData.skew || 0) + life.wobble * 0.29 - lock
    lean.position.y += motion.lift || 0
    pilot.rotation.copy(lean.rotation)
    pilot.position.copy(lean.position)
    return bank
  }

  // Keep both the tyre patch and the stretched limbs in the incoming pose.
  // The correction is local to the moving bodies, never a world-space lerp
  // between the bike and the rider after they have separated.
  function release(entry) {
    const { s, speed, vx, ax } = entry.contact
    const bank = ridingFrame(entry.frame, speed, vx, ax, entry)
    const joints = {}
    rider.pose(bank, T.MathUtils.clamp(vx * 0.16, -1, 1), entry, s, speed, entry.at, joints)
    const base = new T.Quaternion().setFromEuler(street.set(Math.atan(entry.frame.slope), -entry.frame.yaw, 0))
    const rotation = base.invert().multiply(root.quaternion)
    const offset = lean.position.clone().applyQuaternion(rotation)
    rotation.multiply(lean.quaternion).slerp(road.identity(), 1 - entry.weight)
    return { joints, rotation, offset, weight: entry.weight }
  }

  // Flatten the actual articulated pose in its road frame, keeping the
  // separated rider's contact patch independent from the fallen chassis.
  const press = new T.Matrix4()
  function stamp(node, weight, anchor) {
    const width = 1 + .27*weight
    const height = 1 - .972*weight
    node.updateMatrix()
    press.makeScale(width,height,1+.14*weight)
    if (anchor) press.setPosition((1-width)*anchor.x,(1-height)*anchor.y+.03*weight,-.14*weight*anchor.z)
    else press.elements[13] = .03*weight
    node.matrix.premultiply(press)
    node.matrixAutoUpdate = false
  }
  function pose(sample, frame, t, steer, motion, path, damageList, rain) {
    pilot.matrixAutoUpdate = lean.matrixAutoUpdate = true
    const { accel, life } = motion
    const pitchLoad = life.pitch
    const wet = Math.max(rain ? 0.75 : 0, motion.life.wet)
    rider.dampen(wet, motion.life.scuffs)
    damage(damageList, t, path, motion.life)
    const [distance, , speed, , , flags] = sample
    const { wreck: w } = motion
    root.position.copy(frame.pos)
    lean.position.set(0, 0, 0)
    const incoming = motion.entry && release(motion.entry)
    foot.visible = !!w
    const flat = Math.abs(Math.sin(w?.bank || 0))
    shadow.position.x = (w?.side || 0) * flat * 0.48
    shadow.scale.x = 1 + flat * 0.58
    shadow.material.opacity = 0.82 / (1 + 3 * (w?.h ?? motion.lift ?? 0))
    for (const [i, tyre] of tyres.entries())
      tyre.visible = w ? flat < 0.14 && w.h < 0.04 : !motion.lift && (i ? pitchLoad : -pitchLoad) < 0.25
    if (w) {
      root.rotation.set(Math.atan(frame.slope), -frame.yaw + w.yaw, 0, 'YXZ')
      wheels[1].position.y = T.MathUtils.lerp(0.328, wheels[1].position.y, incoming?.weight || 0)
      wheels[1].rotation.y = T.MathUtils.lerp(wheels[1].userData.skew || 0, wheels[1].rotation.y, incoming?.weight || 0)
      lean.rotation.set(w.pitch, 0, w.bank, 'XZY')
      // As the rider lifts, support moves from the pegs and silencer
      // to the rounded tyre shoulders. Keep the lowest point planted.
      const upright = Math.cos(w.bank)
      const support = Math.max(
        0.084 * (1 - upright),
        0.36 * flat - 0.396 * upright,
        0.28 * flat - 0.282 * upright,
      )
      lean.position.y = w.h + support + 0.84 * Math.abs(Math.sin(w.pitch))
      if (w.rig) {
        const { row } = w.rig
        // Heading is already applied at the root. Raise the remaining
        // tilt along one arc, even if the bike came to rest upside down.
        const half = row[3] / 2
        attitude.set(0, -Math.sin(half), 0, Math.cos(half))
        lean.quaternion
          .copy(attitude)
          .multiply(road.fromArray(row, 9))
          .normalize()
          .slerp(road.identity(), w.pull)
        lean.position.y = row[8]
        if (w.pull > 0) {
          // Project the same tyre, engine, tank, bar and peg shapes as rig.cjs
          // onto the road normal. The lowest contact changes during the lift.
          up.set(0, 1, 0).applyQuaternion(attitude.copy(lean.quaternion).invert())
          const x = Math.abs(up.x),
            y = Math.abs(up.y),
            z = Math.abs(up.z)
          const ground = Math.max(
            0.09 * x + 0.328 * (Math.hypot(y, z) - up.y) + 0.75 * z,
            0.212 * x + 0.193 * y + 0.55 * z + 0.052 - 0.54 * up.y - 0.01 * up.z,
            0.16 * x + 0.113 * y + 0.31 * z + 0.05 - 0.837 * up.y + 0.105 * up.z,
            0.344 * x + 0.054 * y + 0.076 * z - 0.998 * up.y + 0.37 * up.z,
            0.318 * x + 0.05 * y + 0.15 * z - 0.38 * up.y - 0.32 * up.z,
          )
          lean.position.y = T.MathUtils.lerp(row[8], ground, T.MathUtils.smoothstep(w.pull, 0, 0.18))
        }
      }
      if (incoming) {
        lean.quaternion.multiply(incoming.rotation)
        lean.position.y -= w.origin.h * incoming.weight
        lean.position.addScaledVector(incoming.offset, incoming.weight)
      }
      root.updateMatrix()
      lean.updateMatrix()
      const weight = incoming?.weight || 0
      const surface = incoming
        ? path(w.rs + w.origin.ds * weight, w.rx + w.origin.dx * weight)
        : path(w.rs, w.rx)
      pilot.position.copy(surface.pos).applyMatrix4(inverse.copy(root.matrix).invert())
      road.setFromEuler(street.set(Math.atan(surface.slope), -surface.yaw + w.heading, 0))
      pilot.quaternion.copy(root.quaternion).invert().multiply(road)
      if (incoming) {
        pilot.position.addScaledVector(incoming.offset.clone().applyQuaternion(pilot.quaternion), weight)
        pilot.quaternion.multiply(incoming.rotation)
      }
      pilot.updateMatrix()
      foot.position.copy(pilot.position)
      foot.position.y += 0.019
      foot.quaternion.copy(pilot.quaternion)
      foot.rotateX(-Math.PI / 2)
      foot.scale.y = 1.66 - w.stand
      foot.material.opacity = 0.7 / (1 + 3 * w.height)
      inverse.copy(pilot.matrix).invert().multiply(lean.matrix)
      rider.dismount(w, (p) => p.applyMatrix4(inverse), incoming)
    } else {
      const bank = ridingFrame(frame, speed, sample.vx, sample.ax, motion)
      rider.pose(bank, steer, motion, distance, speed, t)
    }
    if (motion.press) {
      const { weight, part } = motion.press
      if (part !== 'rider') stamp(lean, weight)
      if (part !== 'bike') stamp(pilot, weight, w && pilot.position)
    }
    for (const [i, wheel] of wheels.entries()) {
      const decay = i ? 5 : 1.74
      const roll = w ? Math.exp(-decay * w.age) : 0
      const spin = w ? w.spinDistance + (w.spinSpeed * (1 - roll)) / decay + w.pushDistance : distance
      wheel.rotation.x = -(spin + (motion.wheelOffset?.[i] || 0)) / 0.328
      tires[i].update(w ? w.spinSpeed * roll + w.pushSpeed : speed, wet)
    }
    const braking = w ? 0 : flags & 8 || accel < -0.45 ? 1 : T.MathUtils.clamp(-life.pitch * 1.3, 0, 1)
    finish(wet, braking)
    const half = Number(fixtures[1].lamp.visible) - Number(fixtures[0].lamp.visible)
    brake.visible = (fixtures[0].lamp.visible || fixtures[1].lamp.visible) && !w
    brake.position.x = half * 0.083
    brake.scale.x = half ? 0.32 : 0.59
    brake.material.opacity = 0.062 + 0.29 * braking
    for (const [i, jet] of jets.entries()) {
      jet.visible = !w && !!(flags & 2) && life.damage[i] < 0.5
      jet.scale.y = 0.29 + 0.065 * Math.sin(t * 56 + i * 2 + index) + 0.058 * Math.sin(t * 105 + i)
    }
  }
  return { root, pose, reset, setLogo: rider.setLogo, anchor: (v) => lean.localToWorld(v) }
}
