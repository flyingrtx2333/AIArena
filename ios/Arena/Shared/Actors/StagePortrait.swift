import JavaScriptCore
import Metal
import SwiftUI

// The same local rig and Metal renderer as Tank. A seat owns its pose and
// dialogue, even when the same model occupies two seats on one table.
struct StageCue: Equatable {
  // Sight is in the actor's local coordinates, before the right side is mirrored.
  struct Exchange: Equatable {
    var sight: CGPoint
    var heard = ""
    var addressed = false
  }

  var mood: DuelPortrait.Mood
  var line = ""
  var turn = 0
  var budget = 2.8
  var flipped = false
  var exchange: Exchange?

  var name: String {
    switch mood {
    case .idle: "idle"
    case .speaking: "speaking"
    case .attack: "attack"
    case .clear: "clear"
    case .hit: "hit"
    case .block: "block"
    case .win: "win"
    case .loss: "loss"
    case .danger: "danger"
    case .thinking: "thinking"
    }
  }
}

@MainActor final class StageActor {
  private static let factory: JSValue? = {
    guard let rig = TankRig.bundled, let context = JSContext() else { return nil }
    context.evaluateScript(rig.script)
    return context.objectForKeyedSubscript("makePilot")
  }()

  let pilot: TankPilot
  let assets: TankGPU.Assets
  let index: Int
  private(set) var cue: StageCue?
  private(set) var time = 0.0
  private var last: Double?

  init?(key: String, index: Int, assets: TankGPU.Assets) {
    guard let rig = TankRig.bundled,
      let script = Self.factory?.call(withArguments: [key, index]), script.isObject
    else { return nil }
    self.index = index
    self.assets = assets
    pilot = TankPilot(key: key, script: script, stride: rig.stride)
  }

  func apply(_ next: StageCue, playing: Bool) {
    guard cue != next else { return }
    cue = next
    // A direct seek needs a representative still, not the anticipation frame.
    let stillAge = next.mood == .loss || next.mood == .win ? 820.0 : 130.0
    let start = time - (playing ? 0 : stillAge)
    let sight = next.exchange.map { [Double($0.sight.x), Double($0.sight.y)] } ?? []
    pilot.script.invokeMethod("act", withArguments: [
      next.name, String(next.line.prefix(300)), next.turn, start, next.budget, next.flipped,
      String((next.exchange?.heard ?? "").prefix(300)), sight, next.exchange?.addressed ?? false,
    ])
    pilot.invalidatePose()
    if !pilot.ready { pilot.ready = true }
  }

  func pause() { last = nil }

  func advance(to timestamp: Double, speed: Double) {
    if let last { time += min(0.1, max(0, timestamp - last)) * 1000 * speed }
    last = timestamp
  }
}

// Batch all visible portraits into one command buffer. No per-frame SwiftUI
// state changes, and no timer when all views have paused or left the screen.
@MainActor private final class StageDisplay {
  static let shared = StageDisplay()
  private let surfaces = NSHashTable<StageSurface>.weakObjects()
  private let queue = MTLCreateSystemDefaultDevice()?.makeCommandQueue()
  private let inFlight = DispatchSemaphore(value: 2)
  private var link: CADisplayLink?
  private var checked = 0.0

  func attach(_ surface: StageSurface) {
    surfaces.add(surface)
    guard link == nil, queue != nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(tick))
    self.link = link
    refresh(link, screen: surface.window?.windowScene?.screen ?? .main)
    link.add(to: .main, forMode: .common)
  }

  func detach(_ surface: StageSurface) {
    surfaces.remove(surface)
    if surfaces.count == 0 { stop() }
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }

  private func refresh(_ link: CADisplayLink, screen: UIScreen) {
    let process = ProcessInfo.processInfo
    let fps = Float(GameRefresh.rate(maximum: screen.maximumFramesPerSecond,
      moving: true, reduceMotion: false, lowPower: process.isLowPowerModeEnabled,
      thermal: process.thermalState))
    let range = CAFrameRateRange(minimum: min(60, fps), maximum: fps, preferred: fps)
    if link.preferredFrameRateRange != range { link.preferredFrameRateRange = range }
  }

  @objc private func tick(_ link: CADisplayLink) {
    let active = surfaces.allObjects.filter { $0.needsFrame }
    guard let screen = active.first?.window?.windowScene?.screen else { stop(); return }
    let now = link.targetTimestamp
    if now - checked > 1 {
      refresh(link, screen: screen)
      checked = now
    }
    guard inFlight.wait(timeout: .now()) == .success else { return }
    guard let command = queue?.makeCommandBuffer() else {
      inFlight.signal()
      return
    }
    command.addCompletedHandler { [inFlight] _ in inFlight.signal() }
    for view in active {
      let actor = view.actor
      if view.playing { actor.advance(to: now, speed: view.speed) }
      if let portrait = view.draw(actor.pilot, time: actor.time, reduced: false, command: command) {
        command.present(portrait)
        view.dirty = false
      }
    }
    command.commit()
  }
}

@MainActor private final class StageSurface: TankPortraitSurface {
  let actor: StageActor
  var playing = false
  var speed = 1.0
  var dirty = true
  var needsFrame: Bool { window != nil && !bounds.isEmpty && (playing || dirty) }

  init(_ actor: StageActor) {
    self.actor = actor
    super.init(assets: actor.assets)
  }
  required init?(coder: NSCoder) { fatalError() }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    actor.pause()
    if window == nil {
      StageDisplay.shared.detach(self)
    } else {
      dirty = true
      StageDisplay.shared.attach(self)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    dirty = true
    if needsFrame { StageDisplay.shared.attach(self) }
  }
}

// SwiftUI rounds both edges of a moving view to device pixels. Even a purely
// vertical translation can then alternate between two drawable heights.
// Move the container. Keep the Metal layer fixed until a real resize.
@MainActor private final class StageViewport: UIView {
  let surface: StageSurface

  init(_ actor: StageActor) {
    surface = StageSurface(actor)
    super.init(frame: .zero)
    isOpaque = false
    isUserInteractionEnabled = false
    addSubview(surface)
  }
  required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    let old = surface.bounds.size
    let tolerance = 1.5 / traitCollection.displayScale
    guard !bounds.isEmpty,
      old == .zero || abs(bounds.width - old.width) > tolerance
        || abs(bounds.height - old.height) > tolerance else { return }
    let width = min(bounds.width, bounds.height * 540 / 732)
    surface.bounds.size = CGSize(width: width, height: width * 732 / 540)
    surface.center = CGPoint(x: bounds.midX, y: bounds.midY)
  }
}

private struct StageCanvas: UIViewRepresentable {
  let actor: StageActor
  let cue: StageCue
  let playing: Bool
  let speed: Double

  func makeUIView(context: Context) -> StageViewport { StageViewport(actor) }

  func updateUIView(_ viewport: StageViewport, context: Context) {
    let view = viewport.surface
    if view.playing != playing { actor.pause() }
    view.playing = playing
    view.speed = speed
    view.thinking = cue.mood == .thinking
    if actor.cue != cue {
      actor.apply(cue, playing: playing)
      view.dirty = true
    }
    if view.needsFrame { StageDisplay.shared.attach(view) }
  }

  static func dismantleUIView(_ viewport: StageViewport, coordinator: ()) {
    StageDisplay.shared.detach(viewport.surface)
  }
}

struct StagePortrait: View {
  let model: String
  let index: Int
  let cue: StageCue
  var playing = true
  var speed = 1.0
  @State private var actor: StageActor?
  @Environment(\.accessibilityReduceMotion) private var reduce
  @Environment(\.scenePhase) private var phase

  var body: some View {
    let key = model == "local" ? ["deepseek", "grok", "openai", "gemini"][index % 4] : Cast.brand(model)
    let running = playing && !reduce && phase == .active
    ZStack {
      if let actor, actor.pilot.key == key, actor.index == index {
        StageCanvas(actor: actor, cue: cue, playing: running, speed: speed)
          .id(ObjectIdentifier(actor))
          .aspectRatio(540 / 732, contentMode: .fit)
      } else {
        DuelPortrait(model: model, index: cue.flipped ? 1 : 0, mood: cue.mood,
          talking: !cue.line.isEmpty, active: running)
      }
    }
    .task(id: "\(key ?? "")/\(index)") {
      guard let key, Bundle.main.url(forResource: "rig-" + key, withExtension: "webp") != nil else {
        actor = nil
        return
      }
      if actor?.pilot.key == key && actor?.index == index { return }
      guard let assets = try? await TankGPU.shared.assets(key), !Task.isCancelled else { return }
      actor = StageActor(key: key, index: index, assets: assets)
    }
    .allowsHitTesting(false).accessibilityHidden(true)
  }
}
