import AVFoundation
import SpriteKit

/// Positions are sampled by the server. Only interpolate between adjacent samples.
final class Battlefield: SKScene {
  private var walls: [[Double]] = []
  var models = [String: String]()
  private var layout = TankLayout(seats: [], teamMode: false)

  func configure(_ layout: TankLayout) {
    self.layout = layout
    size = layout.size
    lens.position = center
  }
  private var vehicles = [String: BattleTank]()
  private var shells = [Int: TrackedShot]()
  private var hulls = [[String: HullPose]]()
  private var trace = [[Int: Shot]]()
  private var sampleIndex = 0
  private var kills: [Event] = []
  private var clock = TankClock()
  private var spotlight = false
  private var lastWall = -Double.infinity
  private var manual: (seat: String, start: TimeInterval)?
  private var lastTime = 0.0
  var showTrails = false { didSet { if oldValue != showTrails { drawFrame(animated: false) } } }
  var directed: Bool { (automaticCamera || spotlight) && !reduced }
  private var center: CGPoint { CGPoint(x: size.width / 2, y: size.height / 2) }
  var onFocusEnd: (() -> Void)?
  func closeUp(_ seat: String?) {
    manual = seat.map { ($0, lastTime) }
    if seat == nil {
      lens.setScale(1)
      lens.position = center
    }
  }
  private var players: [String: AVAudioPlayer] = [:]
  private var bursts = SKNode()
  private var active: Frame?
  private let lens = SKCameraNode()
  private var rebounds = [Ricochet]()
  var automaticCamera = true {
    didSet {
      if !directed {
        clock.stop = nil
        clock.age = nil
        lens.setScale(1)
        lens.position = center
      } else if let e = kills.first, let last = active?.state.motion?.last,
        clock.fraction < (e.tick ?? 0) / max(1, last.tick)
      {
        clock.stop = (e.tick ?? 0) / max(1, last.tick)
      }
    }
  }
  var onHit: ((Event) -> Void)?
  private var lastTick: Double = -1
  private var startTime: TimeInterval?
  private var playbackRate = 1.0
  private var sound = false
  private var reduced = false
  var fraction: Double { clock.fraction }
  var finished: (() -> Void)?

  override init() {
    super.init(size: .init(width: 1300, height: 900))
    scaleMode = .aspectFit
    backgroundColor = UIColor(red: 0.906, green: 0.926, blue: 0.98, alpha: 1)
    bursts.zPosition = 9
    addChild(bursts)
    lens.position = center
    addChild(lens)
    camera = lens
  }
  required init?(coder: NSCoder) { fatalError() }

  private func point(_ x: Double, _ y: Double) -> CGPoint {
    .init(x: 50 + 100 * x, y: size.height - 50 - 100 * y)
  }

  private func backdrop(_ lines: [[Double]]) {
    guard walls != lines else { return }
    walls = lines
    childNode(withName: "map")?.removeFromParent()
    let map = SKSpriteNode(texture: TankArt.map(lines, size: size))
    map.size = size
    map.position = center
    map.zPosition = -2
    map.name = "map"
    addChild(map)
  }
  private func vehicle(_ seat: String) -> BattleTank {
    if let existing = vehicles[seat] { return existing }
    let node = BattleTank(seat: seat, model: models[seat] ?? seat, paintKey: layout.paintKey(seat))
    vehicles[seat] = node
    addChild(node)
    return node
  }
  private func projectile(_ shot: Shot) -> TrackedShot {
    if let node = shells[shot.id] { return node }
    let node = TrackedShot(seat: layout.paintKey(shot.seat))
    shells[shot.id] = node
    addChild(node)
    return node
  }
  func playSound(_ name: String, x: Double = 6, rate: Float = 1) {
    guard sound else { return }
    if name == "wall" {
      guard lastTime - lastWall >= 0.085 else { return }
      lastWall = lastTime
    }
    let key = name == "fire" ? name + String(rate) : name
    if players[key] == nil, let url = Bundle.main.url(forResource: name, withExtension: "wav") {
      players[key] = try? AVAudioPlayer(contentsOf: url)
    }
    players[key]?.volume =
      name == "wall" ? 0.19 : name == "destroy" ? 0.78 : name == "win" ? 0.34 : 0.36
    players[key]?.pan = Float(max(-1, min(1, (x * 100 / (size.width - 100) - 0.5) * 1.35)))
    players[key]?.enableRate = true
    players[key]?.rate = rate
    players[key]?.currentTime = 0
    if name == "win", let player = players[key] {
      player.play(atTime: player.deviceCurrentTime + 0.54)
    } else {
      players[key]?.play()
    }
  }
  func audio(_ enabled: Bool) {
    sound = enabled
    if !enabled { players.values.forEach { $0.stop() } }
  }

  private func impact(_ e: Event, animate: Bool) {
    guard let x = e.x, let y = e.y else { return }
    let pos = point(x, y)
    let mark = SKLabelNode(fontNamed: "AvenirNext-Heavy")
    mark.text = "×"
    mark.fontSize = 47
    mark.fontColor = .darkGray
    mark.verticalAlignmentMode = .center
    mark.position = pos
    bursts.addChild(mark)
    guard animate else { return }
    playSound("destroy", x: x)
    onHit?(e)
    guard !reduced else { return }
    for (index, tint) in [
      UIColor.systemOrange, .systemYellow, UIColor(red: 1, green: 0.94, blue: 0.63, alpha: 1),
    ].enumerated() {
      let core = SKShapeNode(circleOfRadius: CGFloat(37 - index * 10))
      core.fillColor = tint
      core.strokeColor = tint
      core.glowWidth = 6
      core.position = pos
      core.zPosition = CGFloat(1 + index)
      bursts.addChild(core)
      core.run(
        .sequence([
          .scale(to: 1.35, duration: 0.1),
          .group([.scale(to: 0.48, duration: 0.24), .fadeOut(withDuration: 0.24)]),
          .removeFromParent(),
        ]))
    }
    for j in 0..<2 {
      let ring = SKShapeNode(circleOfRadius: 16)
      ring.strokeColor = j == 0 ? .orange : .yellow
      ring.lineWidth = 4
      ring.position = pos
      bursts.addChild(ring)
      ring.run(
        .sequence([
          .group([.scale(to: j == 0 ? 6 : 8, duration: 0.54), .fadeOut(withDuration: 0.54)]),
          .removeFromParent(),
        ]))
    }
    flash(at: pos, color: .orange)
    for j in 0..<10 {
      let a = Double(j) * 2.4
      let smoke = SKShapeNode(circleOfRadius: 12)
      smoke.position = pos
      smoke.fillColor = .darkGray
      smoke.lineWidth = 0
      smoke.alpha = 0.48
      bursts.addChild(smoke)
      smoke.run(
        .sequence([
          .group([
            .moveBy(x: 58 * cos(a), y: 58 * sin(a) + 26, duration: 0.86),
            .scale(to: 2.4, duration: 0.86), .fadeOut(withDuration: 0.86),
          ]), .removeFromParent(),
        ]))
    }
    for i in 0..<32 {
      let a = Double(i) * 2.4
      let r = Double(85 + (i * 31) % 91)
      let spark = SKSpriteNode(
        color: [UIColor.yellow, .orange, .systemOrange, .darkGray][i % 4],
        size: .init(width: 48, height: 5))
      spark.position = pos
      spark.zRotation = a
      bursts.addChild(spark)
      let move = SKAction.moveBy(x: cos(a) * r, y: sin(a) * r, duration: 0.48)
      move.timingMode = .easeOut
      spark.run(.sequence([.group([move, .fadeOut(withDuration: 0.48)]), .removeFromParent()]))
    }
  }

  func show(
    _ frame: Frame, animate: Bool, rate: Double, sound: Bool, reduce: Bool, step: Bool = false,
    spotlight: Bool = false
  ) {
    let prior = active?.turn == frame.turn - 1 ? hulls.last : nil
    hulls = HullPose.track(frame.state, previous: prior ?? [:])
    trace = (frame.state.motion ?? []).map {
      Dictionary($0.shots.map { ($0.id, $0) }, uniquingKeysWith: { x, _ in x })
    }
    self.spotlight = spotlight
    manual = nil
    active = frame
    kills = frame.kills
    sampleIndex = 0
    for shot in shells.values { shot.sampleIndex = nil }
    rebounds = frame.state.impacts ?? Ricochet.infer(frame.state.motion ?? [])
    bursts.isPaused = false
    bursts.speed = rate
    playbackRate = rate
    reduced = reduce
    audio(sound)
    clock = TankClock(fraction: animate ? 0 : 1, duration: step ? 0.94 : 0.68)
    if animate, directed, let kill = kills.first, let last = frame.state.motion?.last {
      clock.stop = min(1, max(0, (kill.tick ?? 0) / max(1, last.tick)))
    }
    startTime = nil
    lastTick = -1
    bursts.removeAllChildren()
    backdrop(frame.state.walls)
    if animate {
      for (id, seat) in frame.state.tanks.keys.sorted().enumerated() {
        guard let tank = frame.state.tanks[seat], tank.fired != false,
          frame.state.motion?.first?.positions[seat] != nil
        else { continue }
        let p = frame.state.motion?.first?.positions[seat]
        let x = p?.first ?? tank.x
        let angle = tank.angle * .pi / 180
        playSound("fire", x: x + 0.51 * cos(angle), rate: 0.95 + Float(id) * 0.045)
        if !reduce {
          flash(
            at: point(x + 0.51 * cos(angle), (p?.last ?? tank.y) + 0.51 * sin(angle)),
            color: .orange)
        }
      }
    }
    drawFrame(animated: animate)
  }

  private func flash(at p: CGPoint, color: UIColor) {
    let light = SKShapeNode(circleOfRadius: 13)
    light.position = p
    light.glowWidth = 5
    light.fillColor = color
    light.strokeColor = .white
    bursts.addChild(light)
    light.run(
      .sequence([
        .group([.scale(to: 2.7, duration: 0.17), .fadeOut(withDuration: 0.17)]),
        .removeFromParent(),
      ]))
  }
  func changeRate(_ rate: Double) {
    playbackRate = rate
    bursts.speed = rate
  }

  func resume(rate: Double, sound: Bool) {
    startTime = nil
    changeRate(rate)
    bursts.isPaused = false
    audio(sound)
  }

  func stop() {
    startTime = nil
    finished = nil
    bursts.isPaused = true
    audio(false)
  }

  override func update(_ currentTime: TimeInterval) {
    lastTime = currentTime
    if let m = manual {
      let elapsed = currentTime - m.start
      if elapsed >= 2 {
        closeUp(nil)
        onFocusEnd?()
      } else if !reduced, let tank = vehicles[m.seat] {
        let u = min(ramp(elapsed, 0, 0.26), 1 - ramp(elapsed, 1.66, 2))
        lens.setScale(1 / (1 + 0.85 * u))
        lens.position = center.toward(tank.position, u)
      }
    }
    guard !clock.done, finished != nil else { return }
    if let previous = startTime {
      clock.advance(min(0.08, max(0, currentTime - previous)), rate: playbackRate)
    }
    startTime = currentTime
    drawFrame(animated: true)
    if clock.done {
      let callback = finished
      finished = nil
      spotlight = false
      callback?()
    }
  }

  private func drawFrame(animated: Bool) {
    guard let frame = active else { return }
    let state = frame.state
    let samples = state.motion ?? []
    let tick = fraction * (samples.last?.tick ?? 0)
    if directed, clock.zoom > 1, let e = kills.first, let x = e.x, let y = e.y {
      let shake = 11 * max(0, 1 - (clock.age ?? 1) / 0.42)
      lens.setScale(1 / clock.zoom)
      lens.position = center.toward(point(x, y), (clock.zoom - 1) / 1.1).shifted(
        shake * sin(lastTime * 85), shake * cos(lastTime * 97))
    } else if manual == nil {
      lens.setScale(1)
      lens.position = center
    }
    if animated {
      for hit in rebounds where lastTick < hit.tick && tick >= hit.tick {
        playSound(
          "wall", x: hit.x,
          rate: hit.expired == true ? 0.72 : 0.89 + Float((hit.id ?? 0) % 5) * 0.063)
        if !reduced { flash(at: point(hit.x, hit.y), color: hit.expired == true ? .cyan : .orange) }
      }
    }
    // A seek installs a new frame. Within a frame SpriteKit can only move forward.
    while sampleIndex + 1 < samples.count && samples[sampleIndex + 1].tick <= tick {
      sampleIndex += 1
    }
    let i = sampleIndex
    let a = samples.isEmpty ? nil : samples[i]
    let b = samples.isEmpty ? nil : samples[min(i + 1, samples.count - 1)]
    let begin = a?.tick ?? 0
    let t = (tick - begin) / max(1, (b?.tick ?? 0) - begin)
    func mix(_ x: Double, _ y: Double?) -> Double { x + ((y ?? x) - x) * t }
    for (seat, node) in vehicles where state.tanks[seat] == nil { node.isHidden = true }
    for (seat, tank) in state.tanks {
      let p = a?.positions[seat]
      let q = b?.positions[seat]
      let node = vehicle(seat)
      node.isHidden = a == nil ? !tank.alive : p == nil
      node.position = point(mix(p?[0] ?? tank.x, q?[0]), mix(p?[1] ?? tank.y, q?[1]))
      let aim = tank.angle * .pi / 180
      var hull =
        hulls.indices.contains(i)
        ? hulls[i][seat] ?? HullPose(angle: aim, wheel: 0) : HullPose(angle: aim, wheel: 0)
      if hulls.indices.contains(i + 1), let next = hulls[i + 1][seat] {
        hull.angle = mix(hull.angle, next.angle)
        hull.wheel = mix(hull.wheel, next.wheel)
      }
      let recoil =
        (!reduced && tank.fired != false) ? sin(.pi * min(1, fraction * clock.duration / 0.155)) : 0
      node.orient(hull, aim: aim, recoil: recoil)
    }
    let zoomed = clock.zoom > 1.2
    let long = !reduced && (showTrails || zoomed)
    for shot in a?.shots ?? [] {
      let target = trace.indices.contains(i + 1) ? trace[i + 1][shot.id] : nil
      let node = projectile(shot)
      let pos = point(mix(shot.x, target?.x), mix(shot.y, target?.y))
      let gold = zoomed && kills.contains { $0.shell_id == shot.id }
      if node.sampleIndex != i || node.long != long || node.gold != gold {
        node.updateTrail(index: i, long: long, gold: gold, reduced: reduced) { step in
          guard let prev = trace[step][shot.id] else { return nil }
          return point(prev.x, prev.y)
        }
      }
      node.move(to: pos)
    }
    for id in shells.keys.filter({ trace.isEmpty || trace[i][$0] == nil }) {
      shells.removeValue(forKey: id)?.removeFromParent()
    }
    for e in kills where lastTick < (e.tick ?? 0) && tick >= (e.tick ?? 0) {
      impact(e, animate: animated)
    }
    lastTick = tick
  }
}
