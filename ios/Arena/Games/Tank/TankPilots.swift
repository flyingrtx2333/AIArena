import JavaScriptCore
import MetalKit
import SwiftUI

// Generated from the shared web rig by ios/Tools/pack_tank_actors.cjs. The script
// contains only local pose math. Match data is always passed as values, never code.
struct TankRig: Decodable {
  let shader, script: String
  let offsets: [String: Int]
  let stride: Int
  static let bundled = try? ArenaAPI.resource("tank-rig", as: Self.self)
}

@MainActor final class TankPilots {
  private let match: Match
  private let names: [String: String]
  private(set) var actors = [String: TankPilot]()
  private var stoppedAt: Double?
  private var offset = 0.0
  private var now: Double { ((stoppedAt ?? CACurrentMediaTime()) - offset) * 1000 }
  private(set) var turn: Int?

  init(_ match: Match) {
    self.match = match
    names = match.config.models.mapValues(DuelCast.name)
    guard let rig = TankRig.bundled, let context = JSContext() else { return }
    context.exceptionHandler = { _, error in
      #if DEBUG
        print("Tank performance failed", error?.toString() ?? "")
      #endif
    }
    context.evaluateScript(rig.script)
    guard let factory = context.objectForKeyedSubscript("makePilot"), !factory.isUndefined else { return }
    for (index, seat) in match.seats.enumerated() {
      let key = Cast.brand(match.model(seat)) ?? ["deepseek", "grok", "openai", "gemini"][index % 4]
      guard let pilot = factory.call(withArguments: [key, index]), pilot.isObject else { continue }
      actors[seat] = TankPilot(key: key, script: pilot, stride: rig.stride)
    }
  }

  func freeze(_ paused: Bool) {
    if paused, stoppedAt == nil {
      stoppedAt = CACurrentMediaTime()
    } else if !paused, let stoppedAt {
      offset += CACurrentMediaTime() - stoppedAt
      self.stoppedAt = nil
    }
  }

  func begin(_ frame: Frame, duration: Double, live: Bool) {
    freeze(false)
    let state = frame.state
    guard match.seats.allSatisfy({ state.tanks[$0] != nil }) else { return }
    // tankCue needs only the initial positions and final timestamp of a motion.
    let samples: [[Any]] = state.motion.flatMap { motion in
      guard let first = motion.first, let last = motion.last else { return nil }
      return [[first.tick, first.positions], [last.tick]]
    } ?? []
    let encoder = JSONEncoder()
    guard let tanks = try? JSONSerialization.jsonObject(with: encoder.encode(state.tanks)),
      let events = try? JSONSerialization.jsonObject(with: encoder.encode(frame.events))
    else { return }
    let input: [String: Any] = [
      "turn": frame.turn, "seats": match.seats, "tanks": tanks, "events": events,
      "motion": samples, "winner": state.winner ?? "", "result": state.result ?? "",
      "shells": state.shells?.compactMap { $0.payload } ?? [],
    ]
    let start = now
    turn = frame.turn
    for pilot in actors.values {
      pilot.script.invokeMethod("begin", withArguments: [input, names, start, duration * 1000, !live])
      pilot.ready = true
    }
  }

  func hit(_ seat: String) {
    let instant = now
    for pilot in actors.values where pilot.ready {
      pilot.script.invokeMethod("hit", withArguments: [seat, instant])
    }
  }

  func sample(_ seat: String, thinking: Bool) -> Data? {
    actors[seat]?.sample(now, thinking: thinking)
  }
}

@MainActor final class TankPilot {
  let key: String
  let script: JSValue
  let stride: Int
  let noBack: Bool
  var ready = false
  init(key: String, script: JSValue, stride: Int) {
    self.key = key
    self.script = script
    self.stride = stride
    noBack = script.forProperty("noBack").toBool()
  }

  func sample(_ time: Double, thinking: Bool) -> Data? {
    guard ready, let value = script.invokeMethod("sample", withArguments: [time, thinking]),
      value.isObject, let context = value.context.jsGlobalContextRef,
      let array = JSValueToObject(context, value.jsValueRef, nil),
      JSObjectGetTypedArrayByteLength(context, array, nil) == stride * 4,
      let bytes = JSObjectGetTypedArrayBytesPtr(context, array, nil)
    else { return nil }
    // The typed-array pointer is valid only until the next call to JavaScriptCore.
    return Data(bytes: bytes, count: stride * 4)
  }
}

// A seat and its cut-in share a full 1536 × 1024 atlas. Compile and decode
// away from the main thread. Textures can be reclaimed when the match closes.
actor TankGPU {
  static let shared = TankGPU()
  private let device = MTLCreateSystemDefaultDevice()
  private var pipelines = [String: MTLRenderPipelineState]()
  private var indices: MTLBuffer?
  private var queue: MTLCommandQueue?
  private let textures = NSCache<NSString, AnyObject>()

  struct Assets {
    let pipeline: MTLRenderPipelineState
    let atlas: MTLTexture
    let grid: MTLBuffer
    let queue: MTLCommandQueue
  }

  func assets(_ key: String) throws -> Assets {
    guard let device, let rig = TankRig.bundled else { throw ArenaError.missing }
    let variant = key == "openai" ? "GPT" : key == "hunyuan" ? "HY" : "CAST"
    if pipelines[variant] == nil {
      let source = "#define \(variant) 1\n" + rig.shader
      let library = try device.makeLibrary(source: source, options: nil)
      let desc = MTLRenderPipelineDescriptor()
      desc.vertexFunction = library.makeFunction(name: "skeleton")
      desc.fragmentFunction = library.makeFunction(name: "features")
      let color = desc.colorAttachments[0]!
      color.pixelFormat = .bgra8Unorm
      color.isBlendingEnabled = true
      color.sourceRGBBlendFactor = .one
      color.sourceAlphaBlendFactor = .one
      color.destinationRGBBlendFactor = .oneMinusSourceAlpha
      color.destinationAlphaBlendFactor = .oneMinusSourceAlpha
      pipelines[variant] = try device.makeRenderPipelineState(descriptor: desc)
    }
    if indices == nil {
      var mesh = [UInt16]()
      for y in 0..<72 {
        for x in 0..<72 {
          let k = UInt16(y * 73 + x)
          mesh += [k, k + 1, k + 73, k + 73, k + 1, k + 74]
        }
      }
      indices = device.makeBuffer(bytes: mesh, length: mesh.count * 2)
      queue = device.makeCommandQueue()
    }
    guard let grid = indices, let queue, let pipeline = pipelines[variant] else {
      throw ArenaError.invalid
    }
    let atlas: MTLTexture
    if let cached = textures.object(forKey: key as NSString) as? MTLTexture {
      atlas = cached
    } else {
      guard let url = Bundle.main.url(forResource: "rig-" + key, withExtension: "webp"),
        let image = UIImage(contentsOfFile: url.path)?.cgImage,
        image.width == 1536, image.height == 1024,
        let cg = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
          bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
        let bytes = cg.data
      else { throw ArenaError.missing }
      cg.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
      let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm,
        width: image.width, height: image.height, mipmapped: false)
      desc.usage = .shaderRead
      guard let texture = device.makeTexture(descriptor: desc) else { throw ArenaError.missing }
      texture.replace(region: MTLRegionMake2D(0, 0, image.width, image.height), mipmapLevel: 0,
        withBytes: bytes, bytesPerRow: cg.bytesPerRow)
      textures.countLimit = 4
      textures.setObject(texture, forKey: key as NSString)
      atlas = texture
    }
    return Assets(pipeline: pipeline, atlas: atlas, grid: grid, queue: queue)
  }
}

struct TankPortrait: View {
  let pilots: TankPilots
  let seat: String
  let model: String
  let index: Int
  let mood: DuelPortrait.Mood
  let thinking: Bool
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduce
  @State private var assets: TankGPU.Assets?

  var body: some View {
    let pilot = pilots.actors[seat]
    ZStack {
      if let assets, let pilot, pilot.ready {
        TankCanvas(assets: assets, pilots: pilots, seat: seat, thinking: thinking,
          noBack: pilot.noBack, paused: phase != .active || reduce)
          .aspectRatio(540 / 732, contentMode: .fit)
      } else {
        DuelPortrait(model: model, index: index, mood: mood, active: false)
      }
    }
    .task(id: pilot?.key) {
      guard let key = pilot?.key else { return }
      do {
        let prepared = try await TankGPU.shared.assets(key)
        if !Task.isCancelled { assets = prepared }
      } catch {
        #if DEBUG
          print("Tank portrait unavailable", error)
        #endif
      }
    }
    .allowsHitTesting(false).accessibilityHidden(true)
  }
}

private struct TankCanvas: UIViewRepresentable {
  let assets: TankGPU.Assets
  let pilots: TankPilots
  let seat: String
  let thinking: Bool
  let noBack: Bool
  let paused: Bool

  func makeCoordinator() -> Renderer { Renderer(self) }
  func makeUIView(context: Context) -> MTKView {
    let view = MTKView(frame: .zero, device: assets.atlas.device)
    view.autoResizeDrawable = false
    view.isOpaque = false
    view.layer.isOpaque = false
    view.backgroundColor = .clear
    view.clearColor = MTLClearColorMake(0, 0, 0, 0)
    view.preferredFramesPerSecond = 30
    view.delegate = context.coordinator
    return view
  }
  func updateUIView(_ view: MTKView, context: Context) {
    context.coordinator.input = self
    view.isPaused = paused
    view.enableSetNeedsDisplay = paused
    if paused { view.setNeedsDisplay() }
  }
  static func dismantleUIView(_ view: MTKView, coordinator: Renderer) {
    view.isPaused = true
    view.delegate = nil
  }

  @MainActor final class Renderer: NSObject, MTKViewDelegate {
    var input: TankCanvas
    init(_ input: TankCanvas) { self.input = input }
    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}
    func draw(in view: MTKView) {
      let assets = input.assets
      guard let window = view.window, view.bounds.width > 0, view.bounds.height > 0 else { return }
      // MTKView is created before it has a screen. Size the actual drawable in
      // physical pixels, including after a rotation or a close-up resize.
      let scale = window.traitCollection.displayScale
      let width = min(1024, max(1, ceil(view.bounds.width * scale * 1.12)))
      let size = CGSize(width: width, height: ceil(width * view.bounds.height / view.bounds.width))
      if view.drawableSize != size { view.drawableSize = size }
      guard let data = input.pilots.sample(input.seat, thinking: input.thinking),
        let command = assets.queue.makeCommandBuffer(),
        let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
        let encoder = command.makeRenderCommandEncoder(descriptor: pass)
      else { return }
      encoder.setRenderPipelineState(assets.pipeline)
      encoder.setFragmentTexture(assets.atlas, index: 0)
      data.withUnsafeBytes { bytes in
        encoder.setVertexBytes(bytes.baseAddress!, length: bytes.count, index: 0)
        encoder.setFragmentBytes(bytes.baseAddress!, length: bytes.count, index: 0)
      }
      for layer in (input.noBack ? 1 : 0)...2 {
        var part = Int32(layer)
        encoder.setFragmentBytes(&part, length: 4, index: 1)
        encoder.drawIndexedPrimitives(type: .triangle, indexCount: assets.grid.length / 2,
          indexType: .uint16, indexBuffer: assets.grid, indexBufferOffset: 0,
          instanceCount: 1, baseVertex: 0, baseInstance: layer)
      }
      encoder.endEncoding()
      command.present(drawable)
      command.commit()
    }
  }
}
