import AVFoundation
import SpriteKit

enum Team {
  static func color(_ seat: String) -> UIColor {
    switch seat {
    case "A": return UIColor(red: 0.16, green: 0.80, blue: 1, alpha: 1)
    case "B": return UIColor(red: 1, green: 0.34, blue: 0.40, alpha: 1)
    case "C": return UIColor(red: 0.79, green: 0.57, blue: 1, alpha: 1)
    default: return UIColor(red: 0.25, green: 0.94, blue: 0.65, alpha: 1)
    }
  }
}

/// Positions are sampled by the server. Only interpolate between adjacent samples.
final class Battlefield: SKScene {
  private var walls: [[Double]] = []
  private var vehicles = [String: SKNode]()
  private var shells = [Int: SKNode]()
  private var players: [String: AVAudioPlayer] = [:]
  private var bursts = SKNode()
  private var active: Frame?
  private let lens = SKCameraNode()
  private var rebounds = [Ricochet]()
  var automaticCamera = true {
    didSet {
      if !automaticCamera {
        lens.setScale(1)
        lens.position = CGPoint(x: 630, y: 430)
      }
    }
  }
  var onHit: ((Event) -> Void)?
  private var lastTick: Double = -1
  private var startTime: TimeInterval?
  private var playbackRate = 1.0
  private var sound = false
  private var reduced = false
  private(set) var fraction = 1.0
  var finished: (() -> Void)?

  override init() {
    super.init(size: .init(width: 1260, height: 860))
    scaleMode = .aspectFit
    backgroundColor = UIColor(red: 0.045, green: 0.088, blue: 0.143, alpha: 1)
    bursts.zPosition = 9
    addChild(bursts)
    lens.position = CGPoint(x: 630, y: 430)
    addChild(lens)
    camera = lens
  }
  required init?(coder: NSCoder) { fatalError() }

  private func point(_ x: Double, _ y: Double) -> CGPoint {
    .init(x: 30 + 100 * x, y: 830 - 100 * y)
  }

  private func backdrop(_ lines: [[Double]]) {
    guard walls != lines else { return }
    walls = lines
    childNode(withName: "map")?.removeFromParent()
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let c = renderer.cgContext
      c.setFillColor(backgroundColor.cgColor)
      c.fill(CGRect(origin: .zero, size: size))
      c.setLineCap(.round)
      func line(_ a: CGPoint, _ b: CGPoint, _ width: CGFloat, _ color: UIColor) {
        c.setStrokeColor(color.cgColor)
        c.setLineWidth(width)
        c.move(to: a)
        c.addLine(to: b)
        c.strokePath()
      }
      let faint = UIColor.white.withAlphaComponent(0.065)
      for i in 0...12 {
        let x = CGFloat(i * 100 + 30)
        line(.init(x: x, y: 30), .init(x: x, y: 830), 2, faint)
        for j in 0...8 {
          let y = CGFloat(j * 100 + 30)
          if i == 0 { line(.init(x: 30, y: y), .init(x: 1230, y: y), 2, faint) }
          line(.init(x: x - 5, y: y), .init(x: x + 5, y: y), 3, .white.withAlphaComponent(0.15))
          line(.init(x: x, y: y - 5), .init(x: x, y: y + 5), 3, .white.withAlphaComponent(0.15))
        }
      }
      for w in lines where w.count == 4 {
        let p = CGPoint(x: 30 + w[0] * 100, y: 30 + w[1] * 100)
        let q = CGPoint(x: 30 + w[2] * 100, y: 30 + w[3] * 100)
        let edge = abs(w[0] - w[2]) > 5 || abs(w[1] - w[3]) > 5
        line(
          .init(x: p.x, y: p.y + 6), .init(x: q.x, y: q.y + 6), edge ? 17 : 22,
          .black.withAlphaComponent(0.65))
        line(p, q, edge ? 14 : 20, UIColor(red: 0.20, green: 0.31, blue: 0.43, alpha: 1))
        line(
          .init(x: p.x, y: p.y - 4), .init(x: q.x, y: q.y - 4), edge ? 4 : 6,
          UIColor(red: 0.49, green: 0.65, blue: 0.76, alpha: 1))
        if !edge {
          for v in [p, q] {
            c.setFillColor(UIColor.white.withAlphaComponent(0.52).cgColor)
            c.fillEllipse(in: .init(x: v.x - 4, y: v.y - 4, width: 8, height: 8))
          }
        }
      }
    }
    let map = SKSpriteNode(texture: SKTexture(image: image))
    map.position = CGPoint(x: size.width / 2, y: size.height / 2)
    map.zPosition = -2
    map.name = "map"
    addChild(map)
  }

  private func vehicle(_ seat: String) -> SKNode {
    if let existing = vehicles[seat] { return existing }
    let node = SKNode()
    node.zPosition = 4
    let color = Team.color(seat)
    let ring = SKShapeNode(circleOfRadius: 44)
    ring.strokeColor = color.withAlphaComponent(0.5)
    ring.fillColor = color.withAlphaComponent(0.12)
    ring.lineWidth = 3
    node.addChild(ring)
    let body = SKNode()
    body.name = "body"
    node.addChild(body)
    func part(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ fill: UIColor) {
      let tile = SKShapeNode(rectOf: .init(width: w, height: h), cornerRadius: 4)
      tile.position = .init(x: x, y: y)
      tile.fillColor = fill
      tile.strokeColor = UIColor.black.withAlphaComponent(0.7)
      tile.lineWidth = 2
      body.addChild(tile)
    }
    for y in [-24, 24] {
      part(0, y, 66, 14, color)
      for x in stride(from: -24, through: 24, by: 12) {
        part(x, y, 4, 10, color.withAlphaComponent(0.5))
      }
    }
    part(0, 0, 54, 39, color)
    part(34, 0, 46, 13, .white)
    part(54, 0, 9, 19, color)
    let turret = SKShapeNode(circleOfRadius: 21)
    turret.fillColor = .black
    turret.strokeColor = color
    turret.lineWidth = 4
    node.addChild(turret)
    let text = SKLabelNode(fontNamed: "AvenirNext-Heavy")
    text.text = seat
    text.fontSize = 28
    text.verticalAlignmentMode = .center
    node.addChild(text)
    vehicles[seat] = node
    addChild(node)
    return node
  }

  private func projectile(_ shot: Shot) -> SKNode {
    if let existing = shells[shot.id] { return existing }
    let node = SKNode()
    let color = Team.color(shot.seat)
    let streak = SKSpriteNode(
      color: color.withAlphaComponent(0.67), size: .init(width: 32, height: 6))
    streak.anchorPoint = CGPoint(x: 1, y: 0.5)
    streak.name = "trail"
    node.addChild(streak)
    let dot = SKShapeNode(circleOfRadius: 7)
    dot.lineWidth = 4
    dot.fillColor = .white
    dot.strokeColor = color
    node.addChild(dot)
    node.zPosition = 3
    addChild(node)
    shells[shot.id] = node
    return node
  }

  func playSound(_ name: String, x: Double = 6, rate: Float = 1) {
    guard sound else { return }
    if players[name] == nil, let url = Bundle.main.url(forResource: name, withExtension: "wav") {
      players[name] = try? AVAudioPlayer(contentsOf: url)
    }
    players[name]?.volume = name == "wall" ? 0.2 : name == "destroy" ? 0.72 : 0.36
    players[name]?.pan = Float(max(-1, min(1, (x - 6) / 6)))
    players[name]?.enableRate = true
    players[name]?.rate = rate
    players[name]?.currentTime = 0
    players[name]?.play()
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
    mark.fontSize = 70
    mark.fontColor = .orange
    mark.verticalAlignmentMode = .center
    mark.position = pos
    bursts.addChild(mark)
    guard animate else { return }
    playSound("destroy", x: x)
    onHit?(e)
    guard !reduced else { return }
    for i in 0..<16 {
      let a = Double(i) * (.pi / 8)
      let r = Double(70 + (i * 31) % 100)
      let spark = SKSpriteNode(
        color: i % 2 == 0 ? .yellow : .orange, size: .init(width: 28, height: 9))
      spark.position = pos
      spark.zRotation = a
      bursts.addChild(spark)
      let move = SKAction.moveBy(x: cos(a) * r, y: sin(a) * r, duration: 0.48)
      move.timingMode = .easeOut
      spark.run(.sequence([.group([move, .fadeOut(withDuration: 0.48)]), .removeFromParent()]))
    }
  }

  func show(_ frame: Frame, animate: Bool, rate: Double, sound: Bool, reduce: Bool) {
    active = frame
    rebounds = frame.state.impacts ?? Ricochet.infer(frame.state.motion ?? [])
    bursts.isPaused = false
    bursts.speed = rate
    playbackRate = rate
    reduced = reduce
    audio(sound)
    fraction = animate ? 0 : 1
    startTime = nil
    lastTick = -1
    bursts.removeAllChildren()
    backdrop(frame.state.walls)
    if animate {
      for (seat, tank) in frame.state.tanks where tank.fired == true {
        let p = frame.state.motion?.first?.positions[seat]
        let x = p?.first ?? tank.x
        playSound("fire", x: x)
        if !reduce {
          let angle = tank.angle * .pi / 180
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
    guard fraction < 1, finished != nil else { return }
    let kill = active?.kills.first
    let when = (kill?.tick ?? 0) / max(1, active?.state.motion?.last?.tick ?? 1)
    let slow = kill != nil && automaticCamera && !reduced && abs(fraction - when) < 0.17
    if let previous = startTime {
      fraction = min(
        1, fraction + min(0.1, max(0, currentTime - previous)) * playbackRate / (slow ? 3.6 : 1.05))
    }
    startTime = currentTime
    drawFrame(animated: true)
    if fraction >= 1 {
      let callback = finished
      finished = nil
      callback?()
    }
  }

  private func drawFrame(animated: Bool) {
    guard let frame = active else { return }
    let state = frame.state
    let samples = state.motion ?? []
    let tick = fraction * (samples.last?.tick ?? 0)
    let center = CGPoint(x: 630, y: 430)
    if animated, automaticCamera, !reduced, let e = frame.kills.first,
      let x = e.x, let y = e.y
    {
      let when = (e.tick ?? 0) / max(1, samples.last?.tick ?? 1)
      let zoom =
        0.44 * ramp(fraction, max(0, when - 0.4), max(0.08, when))
        * (1 - ramp(fraction, min(0.94, max(when, 0.68)), 1))
      lens.setScale(1 - zoom)
      lens.position = center.toward(point(x, y), zoom)
    } else {
      lens.setScale(1)
      lens.position = center
    }
    if animated {
      for hit in rebounds where lastTick < hit.tick && tick >= hit.tick {
        playSound("wall", x: hit.x, rate: hit.expired == true ? 0.72 : 1)
        if !reduced { flash(at: point(hit.x, hit.y), color: .cyan) }
      }
    }
    let i = samples.lastIndex { $0.tick <= tick } ?? 0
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
      node.childNode(withName: "body")?.zRotation = -tank.angle * .pi / 180
    }
    var used = Set<Int>()
    for shot in a?.shots ?? [] {
      used.insert(shot.id)
      let target = b?.shots.first { $0.id == shot.id }
      let node = projectile(shot)
      node.position = point(mix(shot.x, target?.x), mix(shot.y, target?.y))
      if let goal = target { node.zRotation = atan2(shot.y - goal.y, goal.x - shot.x) }
      node.childNode(withName: "trail")?.isHidden = reduced || target == nil
    }
    for id in shells.keys.filter({ !used.contains($0) }) {
      shells.removeValue(forKey: id)?.removeFromParent()
    }
    for e in frame.kills where lastTick < (e.tick ?? 0) && tick >= (e.tick ?? 0) {
      impact(e, animate: animated)
    }
    lastTick = tick
  }
}
