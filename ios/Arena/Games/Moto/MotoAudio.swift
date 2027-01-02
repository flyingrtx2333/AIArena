import AVFoundation
import UIKit

@MainActor
final class MotoAudio {
  private var mixer: MotoMixer?
  private let score = MotoScore()
  private var savedSession:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var previous: Frame?
  private var duckUntil = -1.0
  private var cueIndex = 0
  private var trafficID: Int?
  private var trafficGap = 0.0
  private var nextAttempt = 0.0
  private var lastMusicUpdate = -1.0
  private let lightImpact = UIImpactFeedbackGenerator(style: .light)
  private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
  private let heavyImpact = UIImpactFeedbackGenerator(style: .heavy)

  var enabled = true { didSet { if !enabled { stop() } } }
  var effects = true {
    didSet {
      if !effects {
        mixer?.clear()
        mixer?.engine.stop()
        if !music { stop() }
      }
    }
  }
  var music = true {
    didSet {
      if !music {
        score.stop()
        if !effects { stop() }
      }
    }
  }

  private struct Frame {
    let time: Double
    let gear: Int
    let speed: Double
    let boost: Bool
    let down: Bool
    let guardUp: Bool
    let kicking: Bool
    let hp: Double
  }

  func prepareHaptics() {
    lightImpact.prepare()
    mediumImpact.prepare()
    heavyImpact.prepare()
  }

  @discardableResult
  private func start() -> Bool {
    guard enabled, music || effects else { return false }
    if savedSession != nil && (!effects || mixer?.engine.isRunning == true) { return true }
    let now = ProcessInfo.processInfo.systemUptime
    guard now > nextAttempt else { return false }
    let session = AVAudioSession.sharedInstance()
    do {
      if savedSession == nil {
        savedSession = (session.category, session.mode, session.categoryOptions)
        try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
      }
      try session.setActive(true)
      if effects {
        guard session.sampleRate > 0, session.outputNumberOfChannels > 0 else {
          nextAttempt = now + 1
          return false
        }
        if mixer == nil { mixer = MotoMixer() }
        try mixer?.engine.start()
      }
      nextAttempt = 0
      return true
    } catch {
      stop()
      nextAttempt = now + 1
      return false
    }
  }

  func ignite() {
    stop()
    if start(), effects { mixer?.shot("start", 0.55) }
  }

  func triggerTick(go: Bool = false) {
    lightImpact.impactOccurred(intensity: 0.7)
    if start(), effects { mixer?.shot(go ? "go" : "tick", 0.55) }
  }

  func race(_ sim: MotoSimulation, controls: MotoControls) {
    if sim.lastCollisionImpulse >= 0.7 {
      heavyImpact.impactOccurred(intensity: min(1, sim.lastCollisionImpulse))
    } else if sim.lastCollisionImpulse > 0.25 || sim.lastKickHit {
      mediumImpact.impactOccurred(intensity: 0.8)
    }
    guard start() else { return }
    let moving = sim.countdown <= 0
    update(
      sim.me, rivals: sim.ais, course: sim.frame.course, track: sim.geometry,
      time: moving ? sim.time : -sim.countdown, motor: "sport",
      braking: controls.brake,
      boost: moving && controls.boost && !controls.brake && sim.me.nitro >= 0.5,
      throttle: controls.throttle, camera: .chase, recordedCues: false, live: true)
    for cue in sim.cues { play(cue, at: sim.time, facing: 1) }
  }

  func replay(
    _ stage: MotoReplayStage, focus: Int, from: Double, to time: Double, camera: MotoCamera
  ) {
    guard stage.seats.indices.contains(focus), time > from, start() else { return }
    let bikes = stage.seats.indices.map { stage.bikeState(seatIndex: $0, at: time) }
    let bike = bikes[focus]
    let flags = stage.flags(seatIndex: focus, at: time)
    let motor = stage.motors.indices.contains(focus) ? stage.motors[focus] : ""
    update(
      bike, rivals: bikes, course: stage.course, track: stage.geometry, time: time,
      motor: ["light", "power"].contains(motor) ? motor : "sport",
      braking: flags & 8 != 0, boost: flags & 2 != 0, throttle: flags & 8 == 0,
      camera: camera, recordedCues: !stage.cues.isEmpty, live: false)
    // Advance past earlier events silently after a seek or a focus change.
    while cueIndex < stage.cues.count && stage.cues[cueIndex].time <= time {
      let cue = stage.cues[cueIndex]
      cueIndex += 1
      guard cue.time > from || (from == 0 && cue.time == 0) else { continue }
      let facing = camera == .front ? -1.0 : 1.0
      if cue.seat == bike.seat || cue.other == bike.seat {
        play(cue, at: time, facing: facing)
      } else if let other = bikes.first(where: { $0.seat == cue.seat }) {
        let distance = hypot(other.s - bike.s, other.x - bike.x)
        if distance < 22 && effects {
          mixer?.shot(
            cue.sound, 0.23 / (1 + distance / 6), facing * (other.x - bike.x) / max(2, distance))
        }
      }
    }
  }

  private func play(_ cue: MotoCue, at time: Double, facing: Double) {
    guard effects else { return }
    let impact = ["rail", "crash", "kick", "block", "dent", "chain", "clang", "bat"].contains(
      cue.sound)
    if impact { duckUntil = time + 0.38 }
    mixer?.shot(cue.sound, impact ? 0.63 : 0.35, cue.side * 0.52 * facing)
  }

  static func revs(_ speed: Double, _ motor: String) -> (gear: Int, rate: Double) {
    let gear = min(6, max(1, Int(speed / 11) + 1))
    let base = [1250.0, 5150, 5950, 6480, 6910, 7450][gear - 1]
    let ramp = min(1, max(0, (speed - Double(gear - 1) * 11) / (gear == 6 ? 24 : 11)))
    let rpm = base + (10100 - base) * ramp
    return (gear, rpm / 4800 * (motor == "power" ? 0.805 : motor == "light" ? 1.094 : 1))
  }

  private func update(
    _ bike: MotoBikeState, rivals: [MotoBikeState], course: MotoCourse,
    track: MotoTrackGeometry, time: Double, motor: String, braking: Bool,
    boost: Bool, throttle: Bool, camera: MotoCamera, recordedCues: Bool, live: Bool
  ) {
    let v = time < 0 ? 0 : max(0, bike.v)
    let (gear, pitch) = Self.revs(v, motor)
    let down = bike.down > 0
    let guarding = time >= 0 && bike.guardUntil > time
    let kicking = time >= 0 && bike.kickUntil > time
    let facing = camera == .front ? -1.0 : 1.0
    let close = camera == .aerial ? 0.48 : 1.0
    let rival = rivals.filter { $0.seat != bike.seat && $0.down <= 0 }.min {
      hypot($0.s - bike.s, $0.x - bike.x) < hypot($1.s - bike.s, $1.x - bike.x)
    }
    let gap = rival.map { hypot($0.s - bike.s, $0.x - bike.x) } ?? 100
    if music && (score.title == nil || time - lastMusicUpdate >= 0.1) {
      let finale = (bike.s / max(1, course.length) - 0.82) * 7
      let pressure = max(0, 1 - gap / 10) * 0.75
      score.play(
        MotoScore.track(course.world), at: time,
        intensity: min(1, max(pressure, finale, boost ? 0.9 : 0)), duck: time < duckUntil)
      lastMusicUpdate = time
    }
    defer {
      previous = Frame(
        time: time, gear: gear, speed: v, boost: boost, down: down,
        guardUp: guarding, kicking: kicking, hp: bike.hp)
    }
    guard effects, let mixer else { return }
    if let old = previous, old.time >= 0 {
      if old.gear != gear && !down { mixer.shot("shift", 0.24) }
      if boost && !old.boost { mixer.shot("boost", 0.46) }
      if guarding && !old.guardUp { mixer.shot("boot", 0.23) }
      if old.speed - v > 0.6 && braking { mixer.shot("overrun", 0.18) }
      if !recordedCues {
        if down != old.down { mixer.shot(down ? "land" : "start", 0.55) }
        if kicking && !old.kicking && !live {
          mixer.shot("air", 0.25, Double(bike.kickSide) * 0.5)
        }
        if old.hp > bike.hp && !live {
          mixer.shot(abs(bike.x) > 6.4 ? "rail" : "bump", 0.45)
        }
      }
    }
    let grip = abs(bike.ax + Double(track.sample(at: bike.s).curvature) * v * v)
    let skid = min(1, max(0, (grip - 7) / 9, braking ? v / 55 : 0))
    mixer.loop(
      .bike, motor, down ? 0 : (throttle ? 0.39 : 0.29) * close, pitch * (boost ? 1.035 : 1))
    mixer.loop(.intake, "plenum", throttle && !down ? min(0.19, v / 320) : 0, pitch)
    mixer.loop(.tires, "rubber", min(0.165, v / 310), 0.5 + v * 0.012)
    mixer.loop(.skid, down ? "scrub" : "skid", down ? 0.28 : skid * 0.21, 0.7 + v * 0.008)
    mixer.loop(.wind, "wind", 0.022 + v * 0.0025, 0.72 + v * 0.005)
    let weather = 0.88 + 0.21 * sin(course.phase + time * 0.108)
    switch course.world {
    case .coast: mixer.loop(.weather, "surf", 0.13 + 0.04 * sin(time), 0.89, -0.38)
    case .pass, .city:
      mixer.loop(.weather, "rain", 0.15 * weather, 1, 0.32)
      func storm(_ t: Double) -> Double {
        floor(((t - 0.76) * 0.89 + course.phase - .pi / 2) / (2 * .pi))
      }
      if course.world == .pass, let old = previous, storm(time) > storm(old.time) {
        mixer.shot("thunder", 0.63, -0.31)
      }
    case .snow: mixer.loop(.weather, "snow", 0.14 * weather, 0.92)
    case .dunes: mixer.loop(.weather, "grit", 0.12 * weather, 0.96)
    case .forest:
      if let old = previous, floor(time / 9) > floor(old.time / 9) {
        mixer.shot("birds", 0.24, 0.47)
      }
    }
    mixer.loop(
      .surface, course.world == .city ? "city" : "steel",
      course.world == .city ? 0.095 : course.world == .coast ? min(0.09, v / 550) : 0, 1, -0.4)
    mixer.loop(.crowd, "fans", max(0, 1 - abs(course.length - bike.s) / 90) * 0.34)
    if let rival, gap < 44 {
      let ray = (rival.s - bike.s) / max(2, gap)
      let rate = Self.revs(rival.v, "light").rate * (343 + v * ray) / max(100, 343 + rival.v * ray)
      mixer.loop(
        .rival, "light", 0.18 / (1 + gap / 7), rate, facing * (rival.x - bike.x) / max(2, gap))
    } else {
      mixer.loop(.rival, "light", 0)
    }
    traffic(course.traffic, bike: bike, time: max(0, time), facing: facing)
  }

  private func traffic(_ cars: [MotoTrafficCar], bike: MotoBikeState, time: Double, facing: Double)
  {
    var nearest: (Int, Double, Double, Double)?
    for (i, car) in cars.enumerated() {
      let dz = MotoTrafficMath.carDistance(car, at: time) - bike.s
      guard abs(dz) < 52 else { continue }
      let dx = MotoTrafficMath.carLane(car, at: time) - bike.x
      let distance = hypot(dz, dx)
      if distance < (nearest?.3 ?? 52) { nearest = (i, dz, dx, distance) }
    }
    guard let (i, dz, dx, distance) = nearest else {
      trafficID = nil
      mixer?.loop(.traffic, "sedan", 0)
      return
    }
    let car = cars[i]
    let ray = dz / max(2, distance)
    let pan = facing * dx / max(2, distance)
    let rate = (343 + bike.v * ray) / max(100, 343 + car.v * ray)
    mixer?.loop(
      .traffic, car.asset.hasPrefix("car") ? "sedan" : "diesel", 0.27 / (1 + distance / 9), rate,
      pan)
    if trafficID == i {
      if trafficGap * dz <= 0 && trafficGap != dz { mixer?.shot("passby", 0.36, pan, rate) }
      if trafficGap > 14 && dz <= 14 && abs(dx) < 2.5 && car.v < 0 {
        mixer?.shot("horn", 0.37, pan)
      }
    }
    trafficID = i
    trafficGap = dz
  }

  func finish() {
    reset()
    if start() {
      if effects { mixer?.shot("fans", 0.6) }
      if music { score.play("podium", at: 0, intensity: 0, duck: false) }
    }
  }

  func reset() {
    mixer?.clear()
    score.stop()
    previous = nil
    trafficID = nil
    cueIndex = 0
    duckUntil = -1
    lastMusicUpdate = -1
  }

  func stop() {
    reset()
    mixer?.engine.stop()
    if let settings = savedSession {
      try? AVAudioSession.sharedInstance().setCategory(
        settings.0, mode: settings.1, options: settings.2)
      savedSession = nil
    }
  }
}
