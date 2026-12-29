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
  private var traceOffset = 0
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
  private let effects = TankAudio()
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
    let model = models[seat] ?? seat
    let side = layout.teams[seat]
    let duplicate = side != nil && layout.seats.contains {
      $0 != seat && layout.teams[$0] == side && Cast.brand(models[$0] ?? "") == Cast.brand(model)
    }
    let node = BattleTank(seat: seat, model: model, paintKey: layout.paintKey(seat), callSign: duplicate)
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
    effects.play(name, x: x * 1200 / (size.width - 100), rate: rate)
  }
  func audio(_ enabled: Bool) {
    guard sound != enabled else { return }
    sound = enabled
    if enabled { effects.prepare() } else { effects.stop() }
  }

  private func impact(_ e: Event, animate: Bool) {
    guard let x = e.x, let y = e.y else { return }
    let pos = point(x, y)
    let mark = SKSpriteNode(texture: Self.hitMark)
    mark.position = pos
    bursts.addChild(mark)
    guard animate else { return }
    mark.run(.sequence([.wait(forDuration: 0.6), .fadeOut(withDuration: 0.25), .removeFromParent()]))
    playSound("destroy", x: x)
    onHit?(e)
    guard !reduced else { return }
    for (index, texture) in Self.fireball.enumerated() {
      let core = SKSpriteNode(texture: texture)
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
      let ring = SKSpriteNode(texture: Self.rings[j])
      ring.position = pos
      bursts.addChild(ring)
      ring.run(
        .sequence([
          .group([.scale(to: j == 0 ? 6 : 8, duration: 0.54), .fadeOut(withDuration: 0.54)]),
          .removeFromParent(),
        ]))
    }
    flash(at: pos, color: .orange)
    for action in Self.smokeActions {
      let smoke = SKSpriteNode(texture: Self.smoke)
      smoke.position = pos
      smoke.alpha = 0.48
      bursts.addChild(smoke)
      smoke.run(action)
    }
    for (index, action) in Self.sparkActions.enumerated() {
      let spark = SKSpriteNode(
        color: Self.sparkColors[index % Self.sparkColors.count], size: .init(width: 48, height: 5))
      spark.position = pos
      spark.zRotation = Double(index) * 2.4
      bursts.addChild(spark)
      spark.run(action)
    }
  }

  // Prepare the glyph, particle paths and textures before the first knockout.
  // The actions have no node-specific state and can run on simultaneous hits.
  private static let hitMark: SKTexture = {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    let image = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64), format: format)
      .image { _ in
        let font = UIFont(name: "AvenirNext-Heavy", size: 47) ?? .systemFont(ofSize: 47, weight: .heavy)
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor.darkGray]
        let glyph = "×" as NSString
        let size = glyph.size(withAttributes: attributes)
        glyph.draw(at: CGPoint(x: 32 - size.width / 2, y: 32 - size.height / 2), withAttributes: attributes)
      }
    return SKTexture(image: image)
  }()
  private static let sparkColors: [UIColor] = [.yellow, .orange, .systemOrange, .darkGray]
  private static let sparkActions: [SKAction] = (0..<32).map { i in
    let a = Double(i) * 2.4
    let r = Double(85 + (i * 31) % 91)
    let move = SKAction.moveBy(x: cos(a) * r, y: sin(a) * r, duration: 0.48)
    move.timingMode = .easeOut
    return .sequence([.group([move, .fadeOut(withDuration: 0.48)]), .removeFromParent()])
  }
  private static let smokeActions: [SKAction] = (0..<10).map { j in
    let a = Double(j) * 2.4
    let move = SKAction.moveBy(x: 58 * cos(a), y: 58 * sin(a) + 26, duration: 0.86)
    return .sequence([
      .group([move, .scale(to: 2.4, duration: 0.86), .fadeOut(withDuration: 0.86)]),
      .removeFromParent(),
    ])
  }

  func show(
    _ frame: Frame, animate: Bool, rate: Double, sound: Bool, reduce: Bool, step: Bool = false,
    spotlight: Bool = false, continuing: Bool = false
  ) {
    if active == nil && !reduce {
      _ = Self.sparkActions
      _ = Self.smokeActions
      SKTexture.preload(Self.fireball + Self.rings + [Self.hitMark, Self.smoke, Self.hotFlash, Self.coolFlash]) {}
    }
    let prior = active?.turn == frame.turn - 1 ? hulls.last : nil
    let continuous = continuing && prior != nil && animate && !step && !spotlight
    hulls = HullPose.track(frame.state, previous: prior ?? [:])
    // The last sample of a turn is repeated at tick zero. Carry the samples
    // before it so every surviving shell keeps its streak across the boundary.
    trace = continuous ? Array(trace.dropLast().suffix(TrackedShot.trailLength)) : []
    traceOffset = trace.count
    trace.append(contentsOf: (frame.state.motion ?? []).map(\.shotsByID))
    self.spotlight = spotlight
    manual = nil
    active = frame
    kills = frame.kills
    sampleIndex = 0
    if !continuous {
      for shot in shells.values { shot.sampleIndex = nil }
    }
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
    startTime = continuous && lastTime > 0 ? lastTime : nil
    lastTick = -1
    if !continuous { bursts.removeAllChildren() }
    backdrop(frame.state.walls)
    if animate {
      for (id, seat) in frame.state.tanks.keys.sorted().enumerated() {
        guard let tank = frame.state.tanks[seat], tank.fired != false,
          frame.state.motion?.first?.positions[seat] != nil
        else { continue }
        let p = frame.state.motion?.first?.positions[seat]
        let x = p?.first ?? tank.x
        let angle = tank.angle * .pi / 180
        playSound("fire", x: x + 0.51 * cos(angle), rate: TankAudio.fireRate(id))
        if !reduce {
          flash(
            at: point(x + 0.51 * cos(angle), (p?.last ?? tank.y) + 0.51 * sin(angle)),
            color: .orange)
        }
      }
    }
    drawFrame(animated: animate)
  }

  // A barrage can bounce many times per turn. Rasterize each glow once
  // instead of creating a new stroked shape and blur pass at every impact.
  // Avoid per-particle path tessellation and glow passes during a knockout.
  private static let fireball = [
    disk(37, .systemOrange, glow: true), disk(27, .systemYellow, glow: true),
    disk(17, UIColor(red: 1, green: 0.94, blue: 0.63, alpha: 1), glow: true),
  ]
  private static let rings = [disk(16, .orange, ring: true), disk(16, .yellow, ring: true)]
  private static let smoke = disk(12, .darkGray)
  private static func disk(_ radius: CGFloat, _ color: UIColor, glow: Bool = false,
    ring: Bool = false) -> SKTexture
  {
    let pad: CGFloat = glow ? 12 : 3
    let side = 2 * (radius + pad)
    let format = UIGraphicsImageRendererFormat()
    format.scale = ring ? 6 : 3
    let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
      .image { renderer in
        let c = renderer.cgContext
        if glow { c.setShadow(offset: .zero, blur: 6, color: color.cgColor) }
        c.setLineWidth(4)
        c.setFillColor(color.cgColor)
        c.setStrokeColor(color.cgColor)
        c.addEllipse(in: CGRect(x: pad, y: pad, width: radius * 2, height: radius * 2))
        c.drawPath(using: ring ? .stroke : .fill)
      }
    return SKTexture(image: image)
  }

  private static let hotFlash = flashTexture(.orange)
  private static let coolFlash = flashTexture(.cyan)
  private static func flashTexture(_ color: UIColor) -> SKTexture {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    let image = UIGraphicsImageRenderer(size: CGSize(width: 52, height: 52), format: format).image {
      let ctx = $0.cgContext
      ctx.setShadow(offset: .zero, blur: 5, color: color.cgColor)
      ctx.setFillColor(color.cgColor)
      ctx.setStrokeColor(UIColor.white.cgColor)
      ctx.addEllipse(in: CGRect(x: 13, y: 13, width: 26, height: 26))
      ctx.drawPath(using: .fillStroke)
    }
    return SKTexture(image: image)
  }

  private func flash(at p: CGPoint, color: UIColor) {
    let light = SKSpriteNode(texture: color == .cyan ? Self.coolFlash : Self.hotFlash)
    light.position = p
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

  func stop(keepAudio: Bool = false) {
    startTime = nil
    finished = nil
    bursts.isPaused = true
    if !keepAudio { audio(false) }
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
          rate: hit.expired == true ? 0.72 : TankAudio.bounceRate(hit.id ?? 0))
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
    let sample = traceOffset + i
    for shot in a?.shots ?? [] {
      let target = trace.indices.contains(sample + 1) ? trace[sample + 1][shot.id] : nil
      let node = projectile(shot)
      let pos = point(mix(shot.x, target?.x), mix(shot.y, target?.y))
      let gold = zoomed && kills.contains { $0.shell_id == shot.id }
      if node.sampleIndex != sample || node.long != long || node.gold != gold {
        node.updateTrail(index: sample, long: long, gold: gold, reduced: reduced) { step in
          guard let prev = trace[step][shot.id] else { return nil }
          return point(prev.x, prev.y)
        }
      }
      node.move(to: pos)
    }
    for id in shells.keys.filter({ a?.shotsByID[$0] == nil }) {
      shells.removeValue(forKey: id)?.removeFromParent()
    }
    for e in kills where lastTick < (e.tick ?? 0) && tick >= (e.tick ?? 0) {
      impact(e, animate: animated)
    }
    lastTick = tick
  }
}

// A separate AVAudioPlayer per shot makes iOS finish up to eight players
// together half a second later. Keep one mixer running for the whole volley.
// Only the serial audio queue touches the engine, its voices and PCM buffers.
final class TankAudio: @unchecked Sendable {
  private let queue = DispatchQueue(label: "arena.tank.audio", qos: .userInitiated)
  private var mixer: Mixer?
  private var lastPlay: DispatchTime = .now()
  private var checkingIdle = false

  static func fireRate(_ index: Int) -> Float { 0.95 + Float(index) * 0.045 }
  static func bounceRate(_ id: Int) -> Float { 0.89 + Float(id % 5) * 0.063 }

  struct Clip {
    let name: String
    let buffers: [Float: AVAudioPCMBuffer]
    let volume: Float

    init?(_ name: String, rates: [Float], volume: Float) {
      guard let url = Bundle.main.url(forResource: name, withExtension: "wav"),
        let file = try? AVAudioFile(forReading: url), file.length > 0,
        let pcm = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
        (try? file.read(into: pcm)) != nil, pcm.frameLength > 0
      else { return nil }
      self.name = name
      self.volume = volume
      var buffers: [Float: AVAudioPCMBuffer] = [:]
      for rate in rates {
        guard let buffer = Self.resample(pcm, rate: rate) else { return nil }
        buffers[rate] = buffer
      }
      self.buffers = buffers
    }

    // All effects use mono float PCM. Bake the short variations once so
    // switching speed needs neither a graph change nor a real-time pitch unit.
    private static func resample(_ pcm: AVAudioPCMBuffer, rate: Float) -> AVAudioPCMBuffer? {
      if rate == 1 { return pcm }
      let length = AVAudioFrameCount(Float(pcm.frameLength) / rate)
      guard pcm.format.channelCount == 1, let source = pcm.floatChannelData?[0],
        let buffer = AVAudioPCMBuffer(pcmFormat: pcm.format, frameCapacity: length),
        let output = buffer.floatChannelData?[0]
      else { return nil }
      buffer.frameLength = length
      let last = Int(pcm.frameLength) - 1
      for i in 0..<Int(length) {
        let sample = Float(i) * rate
        let j = min(last, Int(sample))
        output[i] = source[j] + (source[min(last, j + 1)] - source[j]) * (sample - Float(j))
      }
      return buffer
    }
  }

  static let clips = [
    Clip("fire", rates: (0..<8).map(fireRate), volume: 0.36),
    Clip("wall", rates: (0..<5).map(bounceRate) + [0.72], volume: 0.19),
    Clip("destroy", rates: [1], volume: 0.78),
    Clip("win", rates: [1], volume: 0.34),
  ].compactMap { $0 }

  private final class Mixer {
    let engine = AVAudioEngine()
    var voices = [String: [Float: (AVAudioPlayerNode, AVAudioPCMBuffer)]]()

    init() {
      let output = engine.mainMixerNode
      for clip in TankAudio.clips {
        let shared = AVAudioPlayerNode()
        for (rate, buffer) in clip.buffers {
          let node = clip.name == "fire" ? AVAudioPlayerNode() : shared
          if node.engine == nil {
            engine.attach(node)
            engine.connect(node, to: output, format: buffer.format)
            node.volume = clip.volume
          }
          voices[clip.name, default: [:]][rate] = (node, buffer)
        }
      }
      engine.prepare()
    }

    func stop() {
      for case let node as AVAudioPlayerNode in engine.attachedNodes { node.stop() }
      engine.pause()
    }
  }

  func prepare() {
    queue.async { [self] in
      if mixer == nil { mixer = Mixer() }
    }
  }

  func play(_ name: String, x: Double, rate: Float) {
    let time = DispatchTime.now()
    queue.async { [self] in
      guard let mixer, let (node, buffer) = mixer.voices[name]?[rate] else { return }
      let elapsed = Double(DispatchTime.now().uptimeNanoseconds - time.uptimeNanoseconds) / 1e9
      guard elapsed < 0.15 || name == "win" || name == "destroy" else { return }
      if !mixer.engine.isRunning {
        do { try mixer.engine.start() } catch { return }
      }
      node.pan = Float(max(-1, min(1, (x / 12 - 0.5) * 1.35)))
      let when = name == "win" ? AVAudioTime(hostTime: mach_absolute_time()
        + AVAudioTime.hostTime(forSeconds: max(0, 0.54 - elapsed))) : nil
      node.scheduleBuffer(buffer, at: when, options: when == nil ? .interrupts : [])
      if !node.isPlaying { node.play() }
      lastPlay = time
      if !checkingIdle { checkIdle() }
    }
  }

  private func checkIdle() {
    checkingIdle = true
    queue.asyncAfter(deadline: .now() + 3) { [weak self] in
      guard let self else { return }
      self.checkingIdle = false
      guard self.mixer?.engine.isRunning == true else { return }
      if DispatchTime.now().uptimeNanoseconds - self.lastPlay.uptimeNanoseconds >= 3_000_000_000 {
        self.mixer?.stop()
      } else {
        self.checkIdle()
      }
    }
  }

  func stop() {
    queue.async { [self] in mixer?.stop() }
  }
}
