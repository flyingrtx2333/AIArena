// Private, stage-local worker. Only numeric engine state enters this process.
// The strategy sandbox and the replay browser never load the physics runtime.
const R = require('../../tools/web/node_modules/@dimforge/rapier3d-deterministic-compat')
const { solveShell } = require('./crumple.cjs')
const { createInterface } = require('node:readline')
const { carDirection, carDistance, carLane, cargoRoll } = require('../../public/games/moto/damage.js')
const V = (x = 0, y = 0, z = 0) => ({ x, y, z })
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z)
const along = (a, b, t) => V(a.x + b.x * t, a.y + b.y * t, a.z + b.z * t)
const norm = (p) => Math.hypot(p.x, p.y, p.z)
const axis = V(1)
const pitch = (a) => ({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) })
function rotate(q, p) {
  const cross = (v) => V(q.y * v.z - q.z * v.y, q.z * v.x - q.x * v.z, q.x * v.y - q.y * v.x)
  const t = cross(p)
  return along(along(p, t, 2 * q.w), cross(t), 2)
}
const addPitch = (q, a) => {
  const { x, w } = pitch(a)
  return { x: q.x * w + q.w * x, y: q.y * w + q.z * x, z: q.z * w - q.y * x, w: q.w * w - q.x * x }
}
const quat = (q) => [q.x, q.y, q.z, q.w].map((v) => Math.round(v * 10000))
const rounded = (n) => Math.round(n * 10000) / 10000
const point = (body, offset) => along(body.translation(), rotate(body.rotation(), offset), 1)
const HZ = 120
const GROUP = { road: 1, rider: 2, bike: 4, car: 8, fallen: 16 }
const groups = (member, mask = 15) => (member << 16) | mask
const C = R.ColliderDesc
const D = R.RigidBodyDesc

// The wreck simulation unfolds road bends into a straight local frame.
// Only rotation relative to that road belongs on a traffic collider.
function trafficYaw(car, t) {
  const half = carDirection(car, t).heading / 2
  if (car.tip != null && t>=car.tip) {
    const angle = -cargoRoll(car,t)/2
    return {x:0,y:0,z:Math.sin(angle),w:Math.cos(angle)}
  }
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }
}

// Belt, roof and glazing extents from coachwork.js. The tall estate's
// cabin extends all the way to its tail. A pickup has a short cab.
function cabin(model, box, sign = 1) {
  const belt = [0.928, 1.083, 1.146][model]
  const top = [1.46, 1.83, 1.84][model]
  const rear = [-1.89, -2.077, -0.57][model]
  const front = [1.19, 1.225, 1.094][model]
  box((top + belt) / 2, sign * (rear + front) / 2, (top - belt) / 2, (front - rear) / 2, 0, 0.91)
  box((belt + 0.82) / 2, 0, (belt - 0.82) / 2, 2.22, 0, 0.978)
}

function highway(world, req) {
  const ground = world.createRigidBody(D.fixed())
  const wall = (x, y, z, w, h, l, k = 0.78) =>
    world.createCollider(
      C.cuboid(w, h, l)
        .setTranslation(x, y, z)
        .setFriction(k)
        .setRestitution(0.08)
        .setCollisionGroups(groups(GROUP.road)),
      ground,
    )
  // Keep the contact patch close to the local origin. A hard secondary
  // strike can carry a bike across the ends of the central road section.
  wall(0, -0.25, 0, 16, 0.25, 160)
  for (const side of [-1, 1]) {
    wall(side * 7.81, 0.07, 0, 0.55, 0.08, 160, 1.25)
    wall(side * 8.65, 4, 0, 0.75, 4, 160, 1.2)
    wall(0, -0.25, side * 336, 16, 0.25, 176)
    wall(side * 8.65, 12, 0, 0.75, 4, 512, 1.2)
    for (const direction of [-1, 1]) wall(side * 8.65, 4, direction * 336, 0.75, 4, 176, 1.2)
  }
  for (const { start, end, side } of req.rails) {
    const z = req.s - (start + end) / 2
    wall(side * 7.39, 0.56, z, 0.105, 0.21, (end - start) / 2, 0.45)
    for (let s = start; s < end; s += 4) wall(side * 7.46, 0.32, req.s - s, 0.08, 0.32, 0.065)
  }
  if (!req.car || req.car.v > 0 || req.car.cargo) return
  const { model = 0 } = req.car
  const lane = (t) => carLane(req.car, t)
  // Side impacts can happen anywhere along the passing body.
  const gap = req.car.handling ? carDistance(req.car, req.contact) - req.s : req.gap ?? 3.15
  const car = world.createRigidBody(D.kinematicPositionBased().setTranslation(lane(req.contact), 0, -gap))
  if (req.car.handling) car.setRotation(trafficYaw(req.car, req.contact), true)
  const box = (y, z, h, l, x = 0, width = 0.89) =>
    world.createCollider(
      C.cuboid(width, h, l)
        .setTranslation(x, y, z)
        .setFriction(0.31)
        .setRestitution(0.16)
        .setCollisionGroups(groups(GROUP.car)),
      car,
    )
  let flex
  if (req.nose) {
    box(0.5, -0.33, 0.39, 1.89)
    const strips = Array.from({ length: 7 }, (_, i) => box(0.5, 1.88, 0.39, 0.34, (i - 3) * 0.27, 0.135))
    let key = 0
    flex = (t) => {
      const rows = req.nose
      if (key === rows.length) return
      while (key + 1 < rows.length && t >= rows[key + 1][0]) key++
      const a = rows[key],
        b = rows[key + 1]
      const u = b ? Math.max(0, (t - a[0]) / (b[0] - a[0])) : 0
      strips.forEach((piece, i) => {
        const z = a[i + 1] + (b ? u * (b[i + 1] - a[i + 1]) : 0)
        piece.setTranslationWrtParent(V((i - 3) * 0.27, 0.5, 1.88 + z))
      })
      if (!b) key++
    }
  } else box(0.5, 0, 0.39, 2.22)
  if (req.impact) cabin(model, box)
  else box(1.14 + model * 0.046, -0.25, 0.25 + model * 0.046, 1.27)
  // Relative travel keeps the rigid body close to the contact origin.
  const localCar = req.car.waits ? req.car : { ...req.car, s: 0 }
  const travel = (t) => carDistance(localCar, t)
  return (t) => {
    flex?.(req.contact + t)
    if (req.car.handling) car.setNextKinematicRotation(trafficYaw(req.car, req.contact + t))
    car.setNextKinematicTranslation(
      V(lane(req.contact + t), 0, -gap - travel(req.contact + t) + travel(req.contact)),
    )
  }
}

function waitingCar(world, req, car, age) {
  const position = (t) => {
    const lift = Math.sin(cargoRoll(car,t))
    return V(carLane(car, t)-1.45*lift, lift, req.s - carDistance(car, t))
  }
  const p = position(req.contact + age)
  const body = world.createRigidBody(D.kinematicPositionBased().setTranslation(p.x, p.y, p.z))
  if (car.handling) body.setRotation(trafficYaw(car, req.contact + age), true)
  function part(width, h, l, y, z) {
    world.createCollider(
      C.roundCuboid(width, h, l, 0.055)
        .setTranslation(0, y, z)
        .setCollisionGroups(groups(GROUP.car, GROUP.rider | GROUP.bike))
        .setFriction(0.46)
        .setRestitution(0.12),
      body,
    )
  }
  part(0.927, 0.382, car.half ? car.half - 0.055 : 2.306, 0.51, 0)
  if (car.cargo) {
    part(.96,.96,.98,1.88,car.v>0?-3:3)
    part(.97,.22,2.9,1.09,car.v>0?1:-1)
  } else if (car.half > 3) part(0.91, 1.05, 3.8, 1.9, 0)
  else if (req.impact)
    cabin(car.model ?? 0, (y, z, h, l, x, w) => part(w - 0.055, h, l, y, z), car.v > 0 ? -1 : 1)
  else
    part(
      0.756,
      car.model ? 0.416 : 0.259,
      1.318,
      car.model ? 1.32 : 1.15,
      car.handling && car.v > 0 ? 0.254 : -0.254,
    )
  return (t) => {
    body.setNextKinematicTranslation(position(req.contact + t))
    if (car.handling) body.setNextKinematicRotation(trafficYaw(car, req.contact + t))
  }
}

function motorcycle(world, req) {
  const { x, speed, drift, lift, side, energy, frontal } = req
  const bike = world.createRigidBody(
    D.dynamic()
      .setTranslation(x, 0.006, 0)
      .setLinvel(drift, lift, -speed)
      .setAngvel(V(frontal ? -3.5 - 4 * energy : -0.42, side * (0.55 + energy), -side * (2.7 + energy * 3)))
      .setLinearDamping(0.22)
      .setAngularDamping(0.84)
      .setCcdEnabled(true),
  )
  const part = (shape, mass, y, z, friction) =>
    world.createCollider(
      shape
        .setTranslation(0, y, z)
        .setMass(mass)
        .setFriction(friction)
        .setRestitution(0.22)
        .setCollisionGroups(groups(GROUP.bike))
        .setActiveEvents(
          R.ActiveEvents.COLLISION_EVENTS | (req.soft ? R.ActiveEvents.CONTACT_FORCE_EVENTS : 0),
        )
        .setContactForceEventThreshold(6500),
      bike,
    )
  for (const z of [-0.75, 0.75])
    part(
      C.cylinder(0.09, 0.328).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }),
      20,
      0.328,
      z,
      1.03,
    )
  part(C.roundCuboid(0.212, 0.193, 0.55, 0.052), 126, 0.54, 0.01, 0.7)
  part(C.roundCuboid(0.16, 0.113, 0.31, 0.05), 27, 0.837, -0.105, 0.55)
  part(C.cuboid(0.344, 0.054, 0.076), 6, 0.998, -0.37, 0.67)
  part(C.cuboid(0.318, 0.05, 0.15), 6, 0.38, 0.32, 0.76)
  return bike
}

// All bodies begin in the same basis. Joint limits are offsets from the
// seated pose. Capsules have their own rotations in the local body frame.
function ragdoll(world, req) {
  const bodies = []
  const { x, forward, across, launch, side, frontal, energy } = req
  const hip = V(x, 0.926, 0.192)
  const spin = V(frontal ? -4.7 - 1.7 * energy : -1.45, 0.38 * side, -side * (frontal ? 1.8 : 3.4) * energy)
  function body(p, shape, mass) {
    const r = sub(p, hip)
    const v = V(
      across + spin.y * r.z - spin.z * r.y,
      launch + spin.z * r.x - spin.x * r.z,
      -forward + spin.x * r.y - spin.y * r.x,
    )
    const b = world.createRigidBody(
      D.dynamic()
        .setTranslation(p.x, p.y, p.z)
        .setLinvel(v.x, v.y, v.z)
        .setAngvel(spin)
        .setLinearDamping(0.27)
        .setAngularDamping(1.1)
        .setCcdEnabled(true),
    )
    const c = world.createCollider(
      shape
        .setMass(mass)
        .setFriction(0.82)
        .setRestitution(0.105)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
        .setCollisionGroups(groups(GROUP.rider, GROUP.road | GROUP.car)),
      b,
    )
    bodies.push(c)
    return { b, p }
  }
  function link(a, b, p, limits, stiffness = 10) {
    const pa = sub(p, a.p),
      pb = sub(p, b.p)
    const desc = limits ? R.JointData.revolute(pa, pb, axis) : R.JointData.spherical(pa, pb)
    const joint = world.createImpulseJoint(desc, a.b, b.b, true)
    joint.setContactsEnabled(false)
    if (limits) {
      joint.setLimits(...limits)
      joint.configureMotorPosition(0, 4, 2)
    } else {
      // Limit swing by the chord between two matching points on the bones.
      const d = sub(b.p, p)
      const radius = norm(d)
      if (radius > 0.04) {
        const limit = stiffness >= 40 ? 0.72 : stiffness >= 20 ? 1.36 : 2.08
        const tether = (v, length) =>
          world.createImpulseJoint(R.JointData.rope(length, along(pa, v, 1), along(pb, v, 1)), a.b, b.b, true)
        tether(d, 2 * radius * Math.sin(limit / 2))
        tether(V(0, 0, radius), radius * (stiffness >= 40 ? 0.72 : 1.61))
        world.createImpulseJoint(
          R.JointData.spring(0.003, stiffness * 12, stiffness * 0.83, sub(b.p, a.p), V()),
          a.b,
          b.b,
          true,
        )
      }
    }
    return pb
  }
  function bone(a, b, r, mass) {
    const d = sub(b, a),
      l = norm(d)
    const u = along(V(), d, (d.y < 0 ? -1 : 1) / l)
    const t = Math.sqrt(2 * (1 + u.y))
    const q = { x: u.z / t, y: 0, z: -u.x / t, w: t / 2 }
    return body(along(a, d, 0.5), C.capsule(Math.max(0.01, l / 2 - r * 0.52), r).setRotation(q), mass)
  }
  const local = (y, z = 0, x = 0) => along(hip, rotate(pitch(-0.82), V(x, y, z)), 1)
  const waist = local(0.17),
    neck = local(0.603)
  const pelvis = body(hip, C.roundCuboid(0.13, 0.08, 0.086, 0.052).setRotation(pitch(-0.82)), 12)
  const chest = body(local(0.378), C.roundCuboid(0.148, 0.163, 0.089, 0.055).setRotation(pitch(-0.82)), 27)
  const head = body(local(0.745, -0.022), C.ball(0.155), 6)
  const waistOffset = link(pelvis, chest, waist, null, 55)
  link(chest, head, neck, null, 48)
  const limbs = [-1, 1].map((d) => {
    const shoulder = local(0.494, -0.002, 0.204 * d)
    const elbow = V(x + 0.372 * d, 1.06, -0.059)
    const wrist = V(x + 0.326 * d, 1.01, -0.37)
    const upper = bone(shoulder, elbow, 0.079, 2.6)
    const fore = bone(elbow, wrist, 0.064, 1.8)
    const hand = body(wrist, C.ball(0.076), 0.68)
    link(chest, upper, shoulder, null)
    const bend = link(upper, fore, elbow, [-1.96, 0.52])
    link(fore, hand, wrist, [-0.92, 0.96])
    const socket = V(x + 0.135 * d, 0.93, 0.194)
    const knee = V(x + 0.279 * d, 0.623, -0.116)
    const ankle = V(x + 0.282 * d, 0.452, 0.18)
    const thigh = bone(socket, knee, 0.105, 7.45)
    const shin = bone(knee, ankle, 0.083, 4.2)
    const boot = body(ankle, C.roundCuboid(0.048, 0.053, 0.117, 0.034).setTranslation(0, 0, -0.06), 1.77)
    link(pelvis, thigh, socket, null, 24)
    const hinge = link(thigh, shin, knee, [-0.54, 1.81])
    link(shin, boot, ankle, [-0.58, 0.72])
    return { fore, bend, hand, shin, hinge, boot }
  })
  function pose() {
    const p = pelvis.b.translation()
    const offset = (pos) => [pos.x - p.x, pos.y, pos.z - p.z].map((v) => Math.round(v * 1000))
    // Thorax origin adjusted at the waist. Limb positions use the pelvis
    // horizontal origin and absolute height over the road, in millimetres.
    const q = addPitch(chest.b.rotation(), -0.82)
    const origin = along(point(chest.b, waistOffset), rotate(q, V(0, 0.17)), -1)
    const joints = [...offset(origin), ...quat(q), ...quat(head.b.rotation())]
    for (const { fore, bend, hand, shin, hinge, boot } of limbs) {
      joints.push(
        ...offset(point(fore.b, bend)),
        ...offset(hand.b.translation()),
        ...offset(point(shin.b, hinge)),
        ...offset(boot.b.translation()),
        ...quat(boot.b.rotation()),
      )
    }
    return { p, q, joints }
  }
  return { bodies, pose, pelvis: pelvis.b, chest: chest.b }
}

// Sweep the previous pilot's trunk, helmet and limb joints against the
// arriving rider. Existing race samples remain fixed in chronological order.
function fallenPilot(world, s, { pose, age, rise }) {
  const samples = pose.map((row) => {
    const vec = (i) => V(row[1] + row[i] / 1000, row[i + 1] / 1000, s - row[0] + row[i + 2] / 1000)
    const hip = vec(2)
    const spine = rotate(
      { x: row[5] / 10000, y: row[6] / 10000, z: row[7] / 10000, w: row[8] / 10000 },
      V(0, 1, 0),
    )
    return [
      hip,
      along(hip, spine, 0.26),
      along(hip, spine, 0.49),
      along(hip, spine, 0.745),
      ...[9, 12, 15, 18, 21, 24, 27, 30].map(vec),
    ]
  })
  function position(t, i) {
    const at = Math.min(samples.length - 1, (age + t) * 30)
    const p = samples[Math.floor(at)][i],
      q = samples[Math.ceil(at)][i]
    return along(p, sub(q, p), at % 1)
  }
  const bodies = [0.158, 0.182, 0.193, 0.154, 0.075, 0.07, 0.102, 0.089, 0.075, 0.07, 0.102, 0.089].map(
    (r, i) => {
      const p = position(0, i)
      const body = world.createRigidBody(D.kinematicPositionBased().setTranslation(p.x, p.y, p.z))
      world.createCollider(C.ball(r).setCollisionGroups(groups(GROUP.fallen, GROUP.rider)), body)
      return body
    },
  )
  return (t) => {
    if (age + t >= rise) {
      if (bodies.length) for (const body of bodies.splice(0)) world.removeRigidBody(body)
      return
    }
    bodies.forEach((body, i) => body.setNextKinematicTranslation(position(t, i)))
  }
}

function solve(world, queue, req) {
  world.timestep = 1 / HZ
  world.numSolverIterations = 6
  if (req.impact) world.maxCcdSubsteps = 4
  const moveCar = highway(world, req)
  const bike = motorcycle(world, req)
  const rider = ragdoll(world, req)
  const others = req.bodies.map((b) => fallenPilot(world, req.s, b))
  if (req.car?.v > 0 || req.car?.cargo) others.push(waitingCar(world, req, req.car, 0))
  const queueCars = Object.values(req.queue || {})
  const frames = [],
    strikes = [],
    impacts = []
  let land,
    rest,
    onBike,
    yaw = 0,
    quiet = 0
  const lastHit = req.hits.at(-1)?.step || 0
  for (let step = 0; step <= Math.max(1080, lastHit + 900); step++) {
    if (step % 4 === 0) {
      const t = bike.translation(),
        q = bike.rotation()
      const f = rotate(q, V(0, 0, -1)),
        up = rotate(q, V(0, 1))
      const heading = Math.atan2(-f.x, -f.z)
      yaw += Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw))
      const { p, q: chest, joints } = rider.pose()
      const face = rotate(chest, V(0, 0, -1))
      rest =
        Math.abs(face.y) > 0.48
          ? face.y > 0
            ? 'back'
            : 'front'
          : rotate(chest, axis).y < 0
            ? 'right'
            : 'left'
      const roll = Math.acos(Math.min(1, Math.max(-1, up.y)))
      const gap = Math.max(0, t.y - 0.31 * Math.abs(Math.sin(roll)) - 0.78 * Math.abs(f.y))
      frames.push(
        [req.s - t.z, t.x, gap, yaw, roll, req.s - p.z, p.x, Math.max(0, p.y - 0.216), t.y]
          .map(rounded)
          .concat(quat(q), joints),
      )
      if (step > lastHit && quiet >= 24 && land) break
    }
    if (step === req.leave) for (const c of rider.bodies) c.parent().setEnabled(false)
    for (const entry of queueCars) {
      if (entry.step === step) others.push(waitingCar(world, req, entry.car, step / HZ))
    }
    for (const hit of req.hits)
      if (hit.step === step) {
        const center = bike.worldCom()
        // The tyres can lever the wreck upwards while it is in contact
        // with the road. Multiple following riders cannot stack free lift.
        const up = Math.min(hit.up, Math.max(0, 4 - bike.linvel().y) * bike.mass())
        bike.applyImpulseAtPoint(V(hit.x, up, -hit.s), along(center, V(hit.dx, 0.13, hit.ds), 1), true)
      }
    if (step === 21) {
      for (const c of rider.bodies) c.setCollisionGroups(groups(GROUP.rider, 15 | GROUP.fallen))
    }
    const t = (step + 1) / HZ
    moveCar?.(t)
    for (const move of others) move(t)
    world.step(queue)
    if (req.hits.length > 1 && step >= req.hits[1].step) {
      // Suspension compresses and panels buckle on repeated impact.
      // Dissipate excess vertical and rotational energy after a rebound.
      const velocity = bike.linvel(),
        spin = bike.angvel()
      if (velocity.y > 8) bike.setLinvel(V(velocity.x, 8, velocity.z), true)
      if (norm(spin) > 23) bike.setAngvel(along(V(), spin, 23 / norm(spin)), true)
    }
    queue.drainCollisionEvents((a, b, start) => {
      if (!start) return
      const groups =
        (world.getCollider(a).collisionGroups() >>> 16) | (world.getCollider(b).collisionGroups() >>> 16)
      if (groups === (GROUP.rider | GROUP.road) && !land) land = rounded(t)
      if (
        (groups === (GROUP.rider | GROUP.bike) || groups === (GROUP.rider | GROUP.fallen)) &&
        !onBike &&
        t > 0.3
      )
        onBike = rounded(t)
      if (
        groups === (GROUP.bike | GROUP.road) &&
        t > 0.05 &&
        t - (strikes.at(-1) || 0) > 0.16 &&
        (!strikes.length || norm(bike.angvel()) > 1.45 || Math.abs(bike.linvel().y) > 0.85)
      )
        strikes.push(rounded(t))
    })
    // Resolve actual contact patches in the tumbling bike's coordinates.
    // Coalesce adjacent substeps from one landing into the strongest impulse.
    if (req.soft)
      queue.drainContactForceEvents((e) => {
        const a = world.getCollider(e.collider1()),
          b = world.getCollider(e.collider2())
        if ((a.collisionGroups() | b.collisionGroups()) >>> 16 !== (GROUP.bike | GROUP.road)) return
        const speed = rounded(e.totalForceMagnitude() / HZ / 52)
        if (speed < 1.5) return
        const prev = impacts.at(-1)
        const same = prev && t - prev.t < 0.105
        if (same && prev.speed >= speed) return
        const [part, surface] = a.parent() === bike ? [a, b] : [b, a]
        world.contactPair(part, surface, (m, flipped) => {
          const at = m.solverContactPoint(0)
          if (!at) return
          const q = bike.rotation()
          q.w = -q.w
          const p = rotate(q, sub(at, bike.translation()))
          const n = rotate(q, m.normal())
          const d = flipped ? -1 : 1
          const hit = {
            t: rounded(t),
            speed,
            ground: true,
            x: rounded(p.x),
            y: rounded(p.y),
            z: rounded(p.z),
            nx: n.x * d,
            ny: n.y * d,
            nz: n.z * d,
          }
          if (same) impacts[impacts.length - 1] = hit
          else impacts.push(hit)
        })
      })
    const resting = [bike, rider.pelvis, rider.chest].every(
      (b) => norm(b.linvel()) < 0.27 && norm(b.angvel()) < 0.77,
    )
    quiet = resting ? quiet + 1 : 0
    // A pilot may end up supported entirely by the fallen motorcycle.
    if (!land && quiet >= 12) land = onBike ?? rounded(t)
  }
  if (!land && onBike) land = onBike
  if (!land || !frames.every((row) => row.every(Number.isFinite))) throw Error('Unresolved collision')
  return { frames, land, strikes, rest, impacts: req.soft ? impacts : undefined }
}

async function main() {
  await R.init()
  for await (const line of createInterface({ input: process.stdin })) {
    const req = JSON.parse(line)
    if (req.deform) {
      process.stdout.write(JSON.stringify(solveShell(req.deform)) + '\n')
      continue
    }
    const world = new R.World(V(0, -9.81))
    const queue = new R.EventQueue(true)
    try {
      process.stdout.write(JSON.stringify(solve(world, queue, req)) + '\n')
    } finally {
      queue.free()
      world.free()
    }
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
