import Foundation
import simd

struct MotoControls {
  var steer: Double = 0       // -1 (left) ... +1 (right)
  var throttle: Bool = false
  var brake: Bool = false
  var boost: Bool = false
  var guardHold: Bool = false
  var kickLeft: Bool = false
  var kickRight: Bool = false
  var tapGuard: Bool = false
  var tapKickLeft: Bool = false
  var tapKickRight: Bool = false
}

struct MotoBendCue {
  let text: String
  let danger: Bool
}

struct MotoBikeState {
  let seat: String
  let aiIndex: Int
  var s: Double
  var x: Double
  var v: Double = 32
  var vx: Double = 0
  var lean: Double = 0
  var ax: Double = 0
  var hp: Double = 100
  var nitro: Double = 65
  var cooldown: Double = 0
  var guardUntil: Double = 0
  var down: Double = 0
  var side: Double = 1
  var hit: Double = -2
  var kickSide: Int = 0
  var kickUntil: Double = 0
  var finish: Double? = nil
}

enum MotoTrafficMath {
  static func clamp(_ x: Double, _ lo: Double, _ hi: Double) -> Double {
    max(lo, min(hi, x))
  }

  private static func ease(_ t: Double) -> Double {
    let u = clamp(t, 0, 1)
    return u * u * (3 - 2 * u)
  }

  static func carDistance(_ car: MotoTrafficCar, at t: Double) -> Double {
    let wait = car.waits.last { $0.count >= 5 && $0[0] <= t }
    var s = car.s + car.v * t
    let since = wait?[0] ?? -.infinity
    if let wait {
      let at = wait[0], v = wait[1], stop = wait[2], parked = wait[3], leave = wait[4]
      if t < stop {
        s = parked - (0.5 * v * pow(stop - t, 2)) / max(1e-6, stop - at)
      } else {
        let age = max(0, t - leave)
        let ramp = min(age, abs(car.v) / 6)
        let dir = car.v >= 0 ? 1.0 : -1.0
        s = parked + dir * 6 * ramp * (age - 0.5 * ramp)
      }
    }
    if let brake = car.brake, brake > since {
      let u = clamp(t - brake, 0, 2.2)
      let a = min(u, 0.6)
      let r = max(0, u - 0.6)
      s += 4 * a * a + 4.8 * r - 1.5 * r * r
    }
    for imp in car.impulses where imp.count >= 2 {
      let start = imp[0], delta = imp[1]
      if start < since { continue }
      let duration = (wait != nil && start < wait![2]) ? min(2, wait![2] - start) : 2
      let age = clamp(t - start, 0, duration)
      s += delta * age * (1 - age / max(1e-6, 2 * duration))
    }
    return s
  }

  private static func progress(_ car: MotoTrafficCar, at t: Double) -> Double {
    guard let start = car.change ?? car.brake else { return 0 }
    if t <= start || (car.handling && car.v == 0) { return 0 }
    let elapsed: Double =
      car.handling
      ? abs((carDistance(car, at: t) - carDistance(car, at: start)) / car.v)
      : t - start
    return clamp(elapsed / (car.change != nil ? 9 : 1.6), 0, 1)
  }

  private static func deflectionX(_ car: MotoTrafficCar, at t: Double) -> Double {
    var dx = 0.0
    for k in car.kicks where k.count >= 3 {
      let age = t - k[0]
      if age <= 0 || age >= 4 { continue }
      dx += (k[1] + 1.8 * k[2] * age) * age * exp(-2.5 * age)
    }
    return 1.1 * tanh(dx / 1.1)
  }

  static func carLane(_ car: MotoTrafficCar, at t: Double) -> Double {
    if let tip = car.tip, t >= tip {
      let roll = Double.pi * 0.5 * ease((t - tip - 0.08) / 0.84)
      return car.origin - 0.56 * ease((t - tip) / 0.42) + 1 - cos(roll) + 1.45 * sin(roll)
    }
    if let passing = car.passing {
      let clock = car.handling && car.v != 0 ? abs((carDistance(car, at: t) - car.s) / car.v) : t
      return car.x + 3.72 * ease((4.1 - abs(clock - passing)) / 2.45)
    }
    if let spill = car.spill, t >= spill {
      let age = t - spill
      return car.x + car.veer * 0.58 * sin(age * 4.8) * exp(-age * 1.48)
    }
    let x = car.x + (car.kicks.isEmpty ? 0 : deflectionX(car, at: t))
    if car.change == nil && car.swerve == 0 { return x }
    let width = car.change != nil ? -3.2 : car.swerve
    let p = sin(Double.pi * progress(car, at: t))
    return x + width * p * p
  }
}

struct MotoTrackPoint {
  let s: Double
  let pos: SIMD3<Float>
  let forward: SIMD3<Float>
  let right: SIMD3<Float>
  let heading: Float
  let pitch: Float
  let curvature: Float
}

final class MotoTrackGeometry {
  let length: Double
  let samples: [MotoTrackPoint]
  let minimapPoints: [SIMD2<Float>]

  init(course: MotoCourse) {
    self.length = course.length
    let count = Int(ceil(course.length)) + 431
    var pts: [MotoTrackPoint] = []
    pts.reserveCapacity(count)

    var wx: Double = 0
    var wz: Double = 0
    var yaw: Double = 0

    // Match road.js buildPath, including the approach behind the grid and the run-off.
    let grade: Double = course.world == .coast ? 0.13 : course.world == .city ? 0.25 : 1
    func curvature(at s: Double) -> Double {
      for b in course.bends where s >= b.start && s < b.end {
        let span = b.end - b.start
        return Double.pi * b.angle * sin(Double.pi * (s + 0.5 - b.start) / span) / (2 * span)
      }
      return 0
    }

    var minX = Float.greatestFiniteMagnitude
    var maxX = -Float.greatestFiniteMagnitude
    var minZ = Float.greatestFiniteMagnitude
    var maxZ = -Float.greatestFiniteMagnitude

    for i in 0..<count {
      let s = Double(i - 100)
      let k = curvature(at: s)
      let y = grade * (sin(s / 68 + course.sun) * 2.8 + sin(s / 146) * 5 + sin(s / 37) * 0.65)
      let dy = grade * (cos(s / 68 + course.sun) * 2.8 / 68 + cos(s / 146) * 5 / 146 + cos(s / 37) * 0.65 / 37)
      let pitch = Float(atan2(dy, 1.0))

      let fx = Float(sin(yaw))
      let fz = Float(-cos(yaw))
      let forward = simd_normalize(SIMD3<Float>(fx, Float(dy), fz))
      let right = simd_normalize(SIMD3<Float>(Float(cos(yaw)), 0, Float(sin(yaw))))
      let pos = SIMD3<Float>(Float(wx), Float(y), Float(wz))
      pts.append(
        MotoTrackPoint(
          s: s,
          pos: pos,
          forward: forward,
          right: right,
          heading: Float(yaw),
          pitch: pitch,
          curvature: Float(k)
        )
      )

      if s >= 0 && s <= course.length {
        minX = min(minX, pos.x)
        maxX = max(maxX, pos.x)
        minZ = min(minZ, pos.z)
        maxZ = max(maxZ, pos.z)
      }
      yaw += k
      wx += sin(yaw)
      wz -= cos(yaw)
    }
    self.samples = pts

    let spanX = max(1, maxX - minX)
    let spanZ = max(1, maxZ - minZ)
    let scale = max(spanX, spanZ)
    let offX = (scale - spanX) * 0.5
    let offZ = (scale - spanZ) * 0.5
    let strideCount = max(1, pts.count / 120)
    var mapPts: [SIMD2<Float>] = []
    for idx in stride(from: 100, to: 100 + Int(course.length), by: strideCount) {
      let p = pts[idx].pos
      mapPts.append(SIMD2<Float>((p.x - minX + offX) / scale, (p.z - minZ + offZ) / scale))
    }
    let last = pts[100 + Int(course.length)].pos
    mapPts.append(SIMD2<Float>((last.x - minX + offX) / scale, (last.z - minZ + offZ) / scale))
    self.minimapPoints = mapPts
    self.mapBounds = (minX, minZ, scale, offX, offZ)
  }

  private let mapBounds: (minX: Float, minZ: Float, scale: Float, offX: Float, offZ: Float)

  func sample(at s: Double) -> MotoTrackPoint {
    guard samples.count >= 2 else {
      return MotoTrackPoint(
        s: s, pos: .zero, forward: SIMD3<Float>(0, 0, -1), right: SIMD3<Float>(1, 0, 0),
        heading: 0, pitch: 0, curvature: 0)
    }
    let u = MotoTrafficMath.clamp(s + 100, 0, Double(samples.count - 1))
    let i = Int(floor(u))
    let j = min(samples.count - 1, i + 1)
    let f = Float(u - Double(i))
    let a = samples[i], b = samples[j]
    let pos = simd_mix(a.pos, b.pos, SIMD3<Float>(repeating: f))
    let fwd = simd_normalize(simd_mix(a.forward, b.forward, SIMD3<Float>(repeating: f)))
    let rgt = simd_normalize(simd_mix(a.right, b.right, SIMD3<Float>(repeating: f)))
    return MotoTrackPoint(
      s: s,
      pos: pos,
      forward: fwd,
      right: rgt,
      heading: a.heading + (b.heading - a.heading) * f,
      pitch: a.pitch + (b.pitch - a.pitch) * f,
      curvature: a.curvature + (b.curvature - a.curvature) * f
    )
  }

  func worldPosition(s: Double, laneX: Double, yOffset: Float = 0) -> SIMD3<Float> {
    let pt = sample(at: s)
    return pt.pos + pt.right * Float(laneX) + SIMD3<Float>(0, yOffset, 0)
  }

  func minimapPosition(s: Double) -> SIMD2<Float> {
    let p = sample(at: s).pos
    return SIMD2<Float>(
      (p.x - mapBounds.minX + mapBounds.offX) / mapBounds.scale,
      (p.z - mapBounds.minZ + mapBounds.offZ) / mapBounds.scale
    )
  }
}

final class MotoSimulation {
  let frame: MotoDuelFrame
  let geometry: MotoTrackGeometry
  var countdown: Double = 3.0
  var time: Double = 0
  var me: MotoBikeState
  var ais: [MotoBikeState]
  var result: [String: Double]? = nil
  var finishTime: Double = .infinity
  var recorded: [[[Double]]] = []
  var lastCollisionImpulse: Double = 0
  var lastKickHit: Bool = false
  private(set) var cues: [MotoCue] = []

  private var pending: Double = 0
  private var nextRecord: Double = 0.2
  private var contacts = Set<Int>()
  private var started = false

  init(frame: MotoDuelFrame) {
    self.frame = frame
    self.geometry = MotoTrackGeometry(course: frame.course)
    self.me = MotoBikeState(seat: "A", aiIndex: -1, s: 0, x: frame.gridX[0])
    var list: [MotoBikeState] = []
    for i in 0..<frame.ais.count {
      let seat = i + 1 < frame.seats.count ? frame.seats[i + 1] : "B"
      let x = i + 1 < frame.gridX.count ? frame.gridX[i + 1] : 0
      list.append(MotoBikeState(seat: seat, aiIndex: i, s: 0, x: x))
    }
    self.ais = list
    let initial = [sampleRow(me, isMe: true, controls: MotoControls())] + ais.map { sampleRow($0, isMe: false, controls: MotoControls()) }
    self.recorded = [initial]
  }

  func advance(dt: Double, controls: inout MotoControls) {
    cues.removeAll(keepingCapacity: true)
    guard result == nil else { return }
    let clampedDt = min(0.05, max(0, dt))
    if countdown > 0 {
      countdown = max(0, countdown - clampedDt)
      if countdown > 0 { return }
    }
    if !started {
      started = true
      controls.tapGuard = false
      controls.tapKickLeft = false
      controls.tapKickRight = false
    }
    pending += clampedDt
    let stepDt = 1.0 / 120.0
    while pending + 1e-10 >= stepDt && result == nil {
      stepPhysics(stepDt, controls: &controls)
      pending -= stepDt
    }
  }

  var place: Int {
    let ahead = ais.filter { b in
      (b.finish != nil && (me.finish == nil || b.finish! < me.finish!))
        || (me.finish == nil && b.s > me.s)
    }.count
    return ahead + 1
  }

  var canKickLeft: Bool {
    countdown <= 0 && me.down <= 0 && me.cooldown <= 0
      && ais.contains { $0.down <= 0 && abs($0.s - me.s) <= 2.9 && $0.x < me.x && me.x - $0.x <= 2.35 }
  }

  var canKickRight: Bool {
    countdown <= 0 && me.down <= 0 && me.cooldown <= 0
      && ais.contains { $0.down <= 0 && abs($0.s - me.s) <= 2.9 && $0.x > me.x && $0.x - me.x <= 2.35 }
  }

  func bendCue() -> MotoBendCue? {
    guard countdown <= 0, me.down <= 0 else { return nil }
    let course = frame.course
    for b in course.bends {
      if b.end <= me.s { continue }
      let dist = b.start - me.s
      if dist > 220 { break }
      let dir = b.angle > 0 ? tr("右弯", "Right") : tr("左弯", "Left")
      let arrow = b.angle > 0 ? "↱" : "↰"
      let safeKmh = Int((b.safe * 3.6).rounded())
      let danger = me.v > b.safe * 1.06
      if dist > 0 {
        return MotoBendCue(
          text: "\(arrow) \(Int(dist))m \(dir) · \(tr("建议", "Safe")) \(safeKmh) km/h",
          danger: danger
        )
      }
      return MotoBendCue(
        text: "\(arrow) \(dir)·\(tr("弯中", "Bend")) · \(tr("建议", "Safe")) \(safeKmh) km/h",
        danger: danger
      )
    }
    return nil
  }

  private func aiRef(idx: Int, t: Double) -> MotoAISample {
    let list = frame.ais[idx]
    let u = MotoTrafficMath.clamp(t / frame.dt, 0, Double(list.count - 1))
    let i = Int(floor(u))
    let j = min(list.count - 1, i + 1)
    let f = u - Double(i)
    let a = list[i], b = list[j]
    return MotoAISample(
      s: a.s + (b.s - a.s) * f,
      x: a.x + (b.x - a.x) * f,
      v: a.v + (b.v - a.v) * f,
      flags: a.flags,
      kick: a.kick,
      vx: a.vx + (b.vx - a.vx) * f
    )
  }

  private func knockDown(_ b: inout MotoBikeState, side: Double) {
    b.hp = 0
    b.down = 2.1
    b.side = side == 0 ? 1 : side
    b.v *= 0.25
    b.vx = b.side * 3.5
    b.hit = time
  }

  private func sampleRow(_ b: MotoBikeState, isMe: Bool, controls: MotoControls) -> [Double] {
    let braking = isMe && controls.brake
    let boosting = isMe && !braking && controls.boost && b.nitro >= 0.5
    let flags =
      (b.down > 0 ? 16 : 0)
      | (braking ? 8 : 0)
      | (b.guardUntil > time ? 4 : 0)
      | (boosting ? 2 : 0)
    let kick = b.kickUntil > time ? b.kickSide : 0
    return [
      (b.s * 1000).rounded() / 1000,
      (b.x * 1000).rounded() / 1000,
      (b.v * 100).rounded() / 100,
      Double(max(0, Int(b.hp.rounded()))),
      (b.nitro * 10).rounded() / 10,
      Double(flags),
      Double(kick),
      (b.vx * 100).rounded() / 100,
    ]
  }

  private func stepPhysics(_ dt: Double, controls: inout MotoControls) {
    time += dt
    let course = frame.course
    let phase = course.phase + time * 0.108
    let level = course.weather.isEmpty ? 0 : 0.55 + 0.35 * sin(phase) + 0.1 * cos(phase * 2)
    let gripLoss: Double = switch course.weather {
    case "rain": 0.12
    case "storm": 0.18
    case "snow": 0.20
    case "dust": 0.066
    default: 0.02
    }
    let windBase: Double = switch course.weather {
    case "wind": 1.1
    case "storm": 0.66
    case "dust": 0.92
    default: 0.1
    }
    let grip = 1 - gripLoss * level
    let wind = level * windBase * sin(phase * 2.25)

    // 1. Player bike (pure manual throttle, brake, continuous smooth lean)
    me.cooldown = max(0, me.cooldown - dt)
    if me.down > 0 {
      me.down = max(0, me.down - dt)
      me.v = max(0, me.v - 14 * dt)
      me.vx *= exp(-5 * dt)
      me.s = min(course.length, me.s + me.v * dt)
      me.x = MotoTrafficMath.clamp(me.x + me.vx * dt, -6.86, 6.86)
      if me.down == 0 {
        me.hp = 100
        me.v = max(me.v, 22)
      }
    } else if me.finish == nil {
      let brake = controls.brake
      let boost = !brake && controls.boost && me.nitro >= 0.5
      let throttle = !brake && (controls.throttle || boost)
      let guardActive = (controls.guardHold || controls.tapGuard) && time >= me.guardUntil
      if guardActive { me.guardUntil = max(me.guardUntil, time + 0.18) }
      let kickRight = controls.kickRight || controls.tapKickRight
      let kickLeft = controls.kickLeft || controls.tapKickLeft
      let kick = (kickRight ? 1 : 0) - (kickLeft ? 1 : 0)
      me.nitro = MotoTrafficMath.clamp(me.nitro + (boost ? -20 : 2.1) * dt, 0, 100)

      if kick != 0 && !guardActive && me.cooldown <= 0 {
        me.cooldown = 1.1
        me.kickSide = kick
        me.kickUntil = time + 0.34
        cues.append(MotoCue(sound: "air", side: Double(kick)))
        var bestIdx: Int?
        var bestDist = Double.infinity
        for i in ais.indices {
          let b = ais[i]
          guard b.down <= 0, abs(b.s - me.s) <= 2.9,
            (b.x - me.x) * Double(kick) > 0, abs(b.x - me.x) <= 2.35
          else { continue }
          let d = hypot(b.s - me.s, b.x - me.x)
          if d < bestDist {
            bestDist = d
            bestIdx = i
          }
        }
        if let idx = bestIdx {
          lastKickHit = true
          cues.append(MotoCue(sound: ais[idx].guardUntil > time ? "block" : "kick", side: Double(kick)))
          if ais[idx].guardUntil > time {
            me.vx -= Double(kick) * 1.4
            me.hit = time
          } else {
            ais[idx].hp -= 18
            ais[idx].v = max(8, ais[idx].v - 4.2)
            ais[idx].vx += Double(kick) * 4.4
            ais[idx].hit = time
            if ais[idx].hp <= 0 { knockDown(&ais[idx], side: Double(kick)) }
          }
        }
      }

      let bend = course.bends.first { me.s >= $0.start && me.s < $0.end }
      let pulse = bend.map { sin(Double.pi * (me.s - $0.start) / max(1e-3, $0.end - $0.start)) } ?? 0
      let curvature = bend.map { (Double.pi * $0.angle * pulse) / max(1e-3, 2 * ($0.end - $0.start)) } ?? 0
      let excess = bend.map { max(0, me.v - $0.safe * grip - 18 * (1 - pulse)) } ?? 0

      let demand = MotoTrafficMath.clamp(controls.steer, -1, 1)
      let rate: Double = abs(demand) < 0.05 ? 4.8 : (demand * me.lean < 0 ? 5.6 : 3.8)
      me.lean += MotoTrafficMath.clamp(demand - me.lean, -rate * dt, rate * dt)
      let speedScale = MotoTrafficMath.clamp(abs(me.v) / 14, 0, 1)
      let maxLat = 16.5 * grip * speedScale
      let tireLat = me.lean * maxLat
      let centrifugal = -curvature * me.v * me.v * 0.52
      let damping = -me.vx * (3.1 + 1.4 * (1 - abs(me.lean)))
      let lateral = tireLat + centrifugal + damping + (wind * me.v) / 32
      let traction = max(4, sqrt(max(0, pow(19 * grip, 2) - tireLat * tireLat)))
      let drive = brake ? -traction : (throttle ? 12 : 0) + (boost ? 11 : 0)
      let thrust = drive - 10 * pow(me.v / 60, 2) - 0.25 * abs(me.vx) - 1.2 * excess
      let oldV = me.v, startS = me.s, lane = me.x
      me.v =
        oldV < 0
        ? min(0, oldV + traction * dt)
        : MotoTrafficMath.clamp(me.v + MotoTrafficMath.clamp(thrust, -traction, traction) * dt, 0, 78)
      me.ax = me.lean * 11.5 * speedScale - curvature * me.v * me.v
      me.x += (me.vx + 0.5 * lateral * dt) * dt
      me.vx += lateral * dt
      let forward = (oldV + me.v) * 0.5
      let forwardSign = forward >= 0 ? 1.0 : -1.0
      me.s += (forwardSign * sqrt(max(0, forward * forward - me.vx * me.vx)) * dt) / max(0.8, 1 - curvature * lane)

      if abs(me.x) >= 6.86 {
        let side = me.x >= 0 ? -1.0 : 1.0
        me.x = -side * 6.86
        if time - me.hit > 0.55 {
          me.hit = time
          me.hp -= 12
          me.v *= 0.72
          me.vx = side * max(2, min(4.2, abs(me.vx) * 0.55))
          lastCollisionImpulse = max(lastCollisionImpulse, 0.55)
          cues.append(MotoCue(sound: "rail", side: -side))
          if me.hp <= 0 { knockDown(&me, side: side) }
        } else {
          me.vx = side * abs(me.vx) * 0.25
        }
      }

      // Traffic collisions
      for (idx, car) in course.traffic.enumerated() {
        let z = MotoTrafficMath.carDistance(car, at: time)
        let half = car.half + 0.81
        if abs(z - me.s) > half + 0.06 {
          contacts.remove(idx)
          continue
        }
        let cx = MotoTrafficMath.carLane(car, at: time)
        let dx = me.x - cx
        let width = car.v > 0 ? 1.39 : 1.31
        if abs(dx) > width + 0.05 { contacts.remove(idx) }
        if abs(dx) > width || abs(z - me.s) > half { continue }
        let previous = MotoTrafficMath.carDistance(car, at: time - dt)
        let bumper = abs(startS - previous) >= half - 1e-5
        let prevLane = MotoTrafficMath.carLane(car, at: time - dt)
        let side: Double =
          bumper && abs(cx) + width > 6.86
          ? (cx >= 0 ? -1 : 1)
          : (lane >= prevLane ? 1 : -1)
        if !contacts.contains(idx) {
          contacts.insert(idx)
          me.hit = time
          me.hp -= bumper ? 42 : 20
          me.v *= car.v > 0 ? 0.45 : 0.22
          me.vx = side * max(2.4, abs(me.vx) * 0.5)
          lastCollisionImpulse = max(lastCollisionImpulse, bumper ? 1.0 : 0.7)
          cues.append(MotoCue(sound: bumper ? "crash" : "dent", side: -side))
          if me.hp <= 0 { knockDown(&me, side: side) }
        }
        if bumper {
          let dir = startS >= previous ? 1.0 : -1.0
          me.s = z + dir * half
          me.v = max(0, (z - previous) / dt)
        } else {
          me.x = MotoTrafficMath.clamp(cx + side * width, -6.86, 6.86)
          me.vx = side * max(0, me.vx * side)
        }
      }

      if me.s >= course.length {
        me.finish = time - (me.s - course.length) / max(1, me.v)
        me.s = course.length
      }
    }
    controls.tapGuard = false
    controls.tapKickLeft = false
    controls.tapKickRight = false

    // 2. AI bikes
    for i in ais.indices {
      ais[i].cooldown = max(0, ais[i].cooldown - dt)
      if ais[i].down > 0 {
        ais[i].down = max(0, ais[i].down - dt)
        ais[i].v = max(0, ais[i].v - 14 * dt)
        ais[i].vx *= exp(-5 * dt)
        ais[i].s = min(course.length, ais[i].s + ais[i].v * dt)
        ais[i].x = MotoTrafficMath.clamp(ais[i].x + ais[i].vx * dt, -6.86, 6.86)
        if ais[i].down == 0 {
          ais[i].hp = 100
          ais[i].v = max(ais[i].v, 24)
        }
      } else if ais[i].finish == nil {
        let ref = aiRef(idx: ais[i].aiIndex, t: time)
        let targetV = MotoTrafficMath.clamp(ref.v + MotoTrafficMath.clamp((ref.s - ais[i].s) * 0.45, -6, 10), 10, 78)
        ais[i].v += MotoTrafficMath.clamp((targetV - ais[i].v) * 4.5, -16, 14) * dt
        let desiredVx = MotoTrafficMath.clamp((ref.x - ais[i].x) * 4.5 + ref.vx * 0.4, -6, 6)
        let ax = MotoTrafficMath.clamp((desiredVx - ais[i].vx) * 7.5, -11, 11)
        ais[i].ax += (ax - ais[i].ax) * (1 - exp(-8 * dt))
        ais[i].vx += ax * dt
        ais[i].x = MotoTrafficMath.clamp(ais[i].x + ais[i].vx * dt, -6.6, 6.6)
        ais[i].s += ais[i].v * dt
        ais[i].lean = MotoTrafficMath.clamp(ais[i].vx * 0.16, -1, 1)

        if me.down <= 0 && abs(me.s - ais[i].s) <= 2.6 && abs(me.x - ais[i].x) <= 2.2 {
          if (ref.flags & 4) != 0 {
            ais[i].guardUntil = time + 0.25
          } else if ais[i].cooldown <= 0
            && ((ref.kick != 0 && (me.x - ais[i].x) * Double(ref.kick) > 0) || abs(me.x - ais[i].x) < 1.5)
          {
            let dir = me.x >= ais[i].x ? 1 : -1
            ais[i].cooldown = 1.4
            ais[i].kickSide = dir
            ais[i].kickUntil = time + 0.34
            if me.guardUntil > time {
              ais[i].vx -= Double(dir) * 1.4
              ais[i].hit = time
              lastCollisionImpulse = max(lastCollisionImpulse, 0.35)
              cues.append(MotoCue(sound: "block", side: -Double(dir)))
            } else {
              me.hp -= 14
              me.v = max(8, me.v - 3.2)
              me.vx += Double(dir) * 3.8
              me.hit = time
              lastCollisionImpulse = max(lastCollisionImpulse, 0.75)
              cues.append(MotoCue(sound: "kick", side: -Double(dir)))
              if me.hp <= 0 { knockDown(&me, side: Double(dir)) }
            }
          }
        }
        if ais[i].s >= course.length {
          ais[i].finish = time - (ais[i].s - course.length) / max(1, ais[i].v)
          ais[i].s = course.length
        }
      }
    }

    // 3. Pairwise bike separation
    let totalCount = 1 + ais.count
    for i in 0..<totalCount {
      let aDown = i == 0 ? me.down : ais[i - 1].down
      if aDown > 0 { continue }
      for j in (i + 1)..<totalCount {
        let bDown = ais[j - 1].down
        if bDown > 0 { continue }
        let aS = i == 0 ? me.s : ais[i - 1].s
        let bS = ais[j - 1].s
        let aX = i == 0 ? me.x : ais[i - 1].x
        let bX = ais[j - 1].x
        if abs(aS - bS) >= 1.85 || abs(aX - bX) >= 0.88 { continue }
        let side = aX >= bX ? 1.0 : -1.0
        let mid = MotoTrafficMath.clamp((aX + bX) * 0.5, -6.2, 6.2)
        let newAX = mid + side * 0.44
        let newBX = mid - side * 0.44
        let aVx = i == 0 ? me.vx : ais[i - 1].vx
        let bVx = ais[j - 1].vx
        let rel = (aVx - bVx) * side
        if i == 0 {
          me.x = newAX
          if rel < 0 { me.vx -= side * rel * 0.65 }
          lastCollisionImpulse = max(lastCollisionImpulse, 0.3)
          cues.append(MotoCue(sound: "bump", side: side))
        } else {
          ais[i - 1].x = newAX
          if rel < 0 { ais[i - 1].vx -= side * rel * 0.65 }
        }
        ais[j - 1].x = newBX
        if rel < 0 { ais[j - 1].vx += side * rel * 0.65 }
      }
    }

    // 4. Record 5 Hz samples
    if time + 1e-6 >= nextRecord && recorded.count < 699 {
      recorded.append(
        [sampleRow(me, isMe: true, controls: controls)]
          + ais.map { sampleRow($0, isMe: false, controls: controls) }
      )
      nextRecord += 0.2
    }

    // 5. Check finish condition
    let limit = course.timeLimit
    let finished1v1 = ais.count == 1 && ais[0].finish != nil
    if me.finish != nil || finished1v1 || time >= limit {
      if recorded.count < 700 {
        recorded.append(
          [sampleRow(me, isMe: true, controls: controls)]
            + ais.map { sampleRow($0, isMe: false, controls: controls) }
        )
      }
      var res: [String: Double] = [:]
      if let f = me.finish { res["A"] = f }
      for b in ais {
        if let f = b.finish { res[b.seat] = f }
      }
      result = res
      finishTime = res.values.min().map { min(limit, $0) } ?? limit
    }
  }
}
