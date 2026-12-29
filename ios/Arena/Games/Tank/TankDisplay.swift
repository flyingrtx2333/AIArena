import SpriteKit
import SwiftUI

enum TankCadence {
  case battle, liveWait, idle

  func drawBoard(after elapsed: TimeInterval) -> Bool {
    // Leave room for small variations in the display-link timestamps.
    self != .liveWait || elapsed >= 1.0 / 30 - 0.0005
  }
}

// One display link drives the SpriteKit scene and every visible Metal portrait.
// Keep the simulation on elapsed time even when iOS changes the refresh rate.
struct TankBattleView: UIViewRepresentable {
  let scene: Battlefield
  let pilots: TankPilots
  let paused: Bool
  let cadence: TankCadence
  let reduceMotion: Bool

  func makeUIView(context: Context) -> TankDisplay { TankDisplay(self) }
  func updateUIView(_ view: TankDisplay, context: Context) {
    view.configure(self)
  }
  static func dismantleUIView(_ view: TankDisplay, coordinator: ()) { view.stop() }
}

@MainActor class TankSurface: UIView {
  override class var layerClass: AnyClass { CAMetalLayer.self }
  private var metal: CAMetalLayer { layer as! CAMetalLayer }
  let pass = MTLRenderPassDescriptor()
  private let overscan: CGFloat

  init(device: MTLDevice, portrait: Bool) {
    overscan = portrait ? 1.12 : 1
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isOpaque = !portrait
    metal.isOpaque = !portrait
    metal.pixelFormat = .bgra8Unorm
    metal.device = device
    let color = pass.colorAttachments[0]!
    color.loadAction = .clear
    color.storeAction = .store
    color.clearColor = portrait ? MTLClearColorMake(0, 0, 0, 0) : MTLClearColorMake(0.906, 0.926, 0.98, 1)
  }
  required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.width > 0, bounds.height > 0 else { return }
    let pixels = ceil(bounds.width * traitCollection.displayScale * overscan)
    let width = overscan > 1 ? min(1024, pixels) : pixels
    let size = CGSize(width: width, height: ceil(width * bounds.height / bounds.width))
    if metal.drawableSize != size { metal.drawableSize = size }
  }

  func acquire() -> CAMetalDrawable? {
    guard window != nil, !bounds.isEmpty, let drawable = metal.nextDrawable() else { return nil }
    pass.colorAttachments[0].texture = drawable.texture
    return drawable
  }
}

@MainActor final class TankDisplay: TankSurface {
  private let renderer: SKRenderer
  private let queue: MTLCommandQueue
  private let inFlight = DispatchSemaphore(value: 2)
  private var input: TankBattleView
  private var link: CADisplayLink?
  private var lastBoardTime = 0.0

  init(_ input: TankBattleView) {
    let device = MTLCreateSystemDefaultDevice()!
    renderer = SKRenderer(device: device)
    queue = device.makeCommandQueue()!
    self.input = input
    super.init(device: device, portrait: false)
    renderer.scene = input.scene
    for name in [Notification.Name.NSProcessInfoPowerStateDidChange, ProcessInfo.thermalStateDidChangeNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: name, object: nil)
    }
  }
  required init?(coder: NSCoder) { fatalError() }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    stop()
    guard window != nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(tick))
    self.link = link
    refresh()
    link.add(to: .main, forMode: .common)
  }

  func stop() {
    link?.invalidate()
    link = nil
  }

  func configure(_ input: TankBattleView) {
    self.input = input
    if renderer.scene !== input.scene { renderer.scene = input.scene }
    refresh()
  }

  @objc private func refresh() {
    guard let link, let screen = window?.windowScene?.screen else { return }
    let process = ProcessInfo.processInfo
    let fps = Float(GameRefresh.rate(maximum: screen.maximumFramesPerSecond, moving: input.cadence != .idle,
      reduceMotion: input.reduceMotion, lowPower: process.isLowPowerModeEnabled, thermal: process.thermalState))
    let minimum = input.cadence == .battle ? fps : min(60, fps)
    let range = CAFrameRateRange(minimum: minimum, maximum: fps, preferred: fps)
    if link.preferredFrameRateRange != range { link.preferredFrameRateRange = range }
    if link.isPaused != input.paused { link.isPaused = input.paused }
  }

  @objc private func tick(_ link: CADisplayLink) {
    // Don't stall touches on a saturated GPU. Catch up on the next display tick.
    guard inFlight.wait(timeout: .now()) == .success else { return }
    guard let command = queue.makeCommandBuffer() else {
      inFlight.signal()
      return
    }
    command.addCompletedHandler { [inFlight] _ in inFlight.signal() }
    // At the live edge the tanks are stationary, but the pilots are still
    // reacting to radio messages and thinking about their next move.
    if input.cadence.drawBoard(after: link.targetTimestamp - lastBoardTime), let board = acquire() {
      lastBoardTime = link.targetTimestamp
      renderer.update(atTime: link.targetTimestamp)
      let viewport = CGRect(x: 0, y: 0, width: board.texture.width, height: board.texture.height)
      renderer.render(withViewport: viewport, commandBuffer: command, renderPassDescriptor: pass)
      pass.colorAttachments[0].texture = nil
      command.present(board)
    }
    let time = input.pilots.time(at: link.targetTimestamp)
    for surface in input.pilots.surfaces.allObjects {
      guard let pilot = input.pilots.actors[surface.seat],
        let portrait = surface.draw(pilot, time: time, reduced: input.reduceMotion, command: command)
      else { continue }
      command.present(portrait)
    }
    command.commit()
  }
}

struct TankCanvas: UIViewRepresentable {
  let assets: TankGPU.Assets
  let pilots: TankPilots
  let seat: String
  let thinking: Bool
  func makeUIView(context: Context) -> TankPortraitSurface {
    TankPortraitSurface(assets: assets)
  }
  func updateUIView(_ view: TankPortraitSurface, context: Context) {
    view.assets = assets
    view.seat = seat
    view.thinking = thinking
    if view.pilots !== pilots {
      view.pilots?.surfaces.remove(view)
      view.pilots = pilots
      pilots.surfaces.add(view)
    }
  }
  static func dismantleUIView(_ view: TankPortraitSurface, coordinator: ()) {
    view.pilots?.surfaces.remove(view)
  }
}

@MainActor class TankPortraitSurface: TankSurface {
  weak var pilots: TankPilots?
  var seat = ""
  var thinking = false
  var assets: TankGPU.Assets
  init(assets: TankGPU.Assets) {
    self.assets = assets
    super.init(device: assets.atlas.device, portrait: true)
  }
  required init?(coder: NSCoder) { fatalError() }

  func draw(_ pilot: TankPilot, time: Double, reduced: Bool, command: MTLCommandBuffer)
    -> CAMetalDrawable?
  {
    guard let data = pilot.sample(time, thinking: thinking, reduced: reduced),
      let drawable = acquire() else { return nil }
    defer { pass.colorAttachments[0].texture = nil }
    guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return nil }
    encoder.setRenderPipelineState(assets.pipeline)
    encoder.setFragmentTexture(assets.atlas, index: 0)
    data.withUnsafeBytes { bytes in
      encoder.setVertexBytes(bytes.baseAddress!, length: bytes.count, index: 0)
      encoder.setFragmentBytes(bytes.baseAddress!, length: bytes.count, index: 0)
    }
    for layer in (pilot.noBack ? 1 : 0)...2 {
      var part = Int32(layer)
      encoder.setFragmentBytes(&part, length: 4, index: 1)
      encoder.drawIndexedPrimitives(type: .triangle, indexCount: assets.grid.length / 2,
        indexType: .uint16, indexBuffer: assets.grid, indexBufferOffset: 0,
        instanceCount: 1, baseVertex: 0, baseInstance: layer)
    }
    encoder.endEncoding()
    return drawable
  }
}
