import JavaScriptCore
import Metal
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
  let surfaces = NSHashTable<TankPortraitSurface>.weakObjects()
  private let match: Match
  private let names: JSValue?
  private let layout: TankLayout
  private(set) var actors = [String: TankPilot]()
  private var stoppedAt: Double?
  private var offset = 0.0
  private var now: Double { time(at: CACurrentMediaTime()) }
  func time(at seconds: Double) -> Double { ((stoppedAt ?? seconds) - offset) * 1000 }
  private(set) var turn: Int?

  init(_ match: Match, layout: TankLayout? = nil) {
    self.match = match
    self.layout = layout ?? TankLayout(seats: match.seats, teamMode: match.config.team_mode == true)
    guard let context = JSContext() else { names = nil; return }
    names = JSValue(object: match.config.models.mapValues(DuelCast.name), in: context)
    guard let rig = TankRig.bundled else { return }
    context.exceptionHandler = { _, error in
      #if DEBUG
        print("Tank performance failed", error?.toString() ?? "")
      #endif
    }
    context.evaluateScript(rig.script)
    guard let factory = context.objectForKeyedSubscript("makePilot"), !factory.isUndefined else { return }
    for (index, seat) in self.layout.portraitOrder.enumerated() {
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

  // Prepare data only. Starting the rig early would reveal a hit or radio
  // message before its turn, and would reset the current pose during a seek.
  private var upcoming: (turn: Int, board: JSValue)?
  func prepare(_ frame: Frame) {
    upcoming = nil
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
    var input: [String: Any] = [
      "turn": frame.turn, "seats": layout.portraitOrder, "tanks": tanks, "events": events,
      "motion": samples, "winner": state.winner ?? "", "result": state.result ?? "",
      "shells": state.shells?.compactMap { $0.payload } ?? [],
    ]
    if let teams = state.teams { input["teams"] = teams }
    else if !layout.teams.isEmpty { input["teams"] = layout.teams.mapValues(\.rawValue) }
    // All seats share one JSContext. Marshal the board (often 80+ shells)
    // once per turn rather than rebuilding the same nested object eight times.
    guard let names, let board = JSValue(object: input, in: names.context) else { return }
    upcoming = (frame.turn, board)
  }

  func begin(_ frame: Frame, duration: Double, live: Bool) {
    freeze(false)
    if upcoming?.turn != frame.turn { prepare(frame) }
    guard let names, let board = upcoming?.board else { return }
    upcoming = nil
    let start = now
    turn = frame.turn
    for pilot in actors.values {
      pilot.script.invokeMethod("begin", withArguments: [board, names, start, duration * 1000, !live])
      if !pilot.ready { pilot.ready = true }
      pilot.invalidatePose()
    }
  }

  func hit(_ seat: String) {
    let instant = now
    for pilot in actors.values where pilot.ready {
      pilot.invalidatePose()
      pilot.script.invokeMethod("hit", withArguments: [seat, instant])
    }
  }

  func sample(_ seat: String, thinking: Bool) -> Data? {
    actors[seat]?.sample(now, thinking: thinking)
  }
}

@MainActor @Observable final class TankPilot {
  let key: String
  let script: JSValue
  let stride: Int
  let noBack: Bool
  // The texture may come from cache before the first replay frame. Only readiness
  // should invalidate SwiftUI. Per-frame pose updates stay inside the render loop.
  var ready = false
  @ObservationIgnored private var cachedPose: (time: Double, thinking: Bool, data: Data)?
  init(key: String, script: JSValue, stride: Int) {
    self.key = key
    self.script = script
    self.stride = stride
    noBack = script.forProperty("noBack").toBool()
  }

  func invalidatePose() { cachedPose = nil }

  func sample(_ time: Double, thinking: Bool, reduced: Bool = false) -> Data? {
    // A close-up and its seat share one simulation step on the same display tick.
    if let cachedPose, (reduced || cachedPose.time == time) && cachedPose.thinking == thinking {
      return cachedPose.data
    }
    guard ready, let value = script.invokeMethod("sample", withArguments: [time, thinking]),
      value.isObject, let context = value.context.jsGlobalContextRef,
      let array = JSValueToObject(context, value.jsValueRef, nil),
      JSObjectGetTypedArrayByteLength(context, array, nil) == stride * 4,
      let bytes = JSObjectGetTypedArrayBytesPtr(context, array, nil)
    else { return nil }
    // The typed-array pointer is valid only until the next call to JavaScriptCore.
    let data = Data(bytes: bytes, count: stride * 4)
    cachedPose = (time, thinking, data)
    return data
  }
}

// A seat and its cut-in share a full 1536 × 1024 atlas. Compile and decode
// away from the main thread. Textures can be reclaimed when the match closes.
actor TankGPU {
  static let shared = TankGPU()
  private let device = MTLCreateSystemDefaultDevice()
  private var pipelines = [String: MTLRenderPipelineState]()
  private var indices: MTLBuffer?
  private let textures = NSCache<NSString, AnyObject>()

  struct Assets {
    let pipeline: MTLRenderPipelineState
    let atlas: MTLTexture
    let grid: MTLBuffer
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
    }
    guard let grid = indices, let pipeline = pipelines[variant] else {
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
      textures.countLimit = 8
      textures.setObject(texture, forKey: key as NSString)
      atlas = texture
    }
    return Assets(pipeline: pipeline, atlas: atlas, grid: grid)
  }
}

struct TankPortrait: View {
  let pilots: TankPilots
  let seat: String
  let model: String
  let index: Int
  let mood: DuelPortrait.Mood
  let thinking: Bool
  @State private var assets: TankGPU.Assets?

  var body: some View {
    let pilot = pilots.actors[seat]
    ZStack {
      if let assets, let pilot, pilot.ready {
        TankCanvas(assets: assets, pilots: pilots, seat: seat, thinking: thinking)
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
