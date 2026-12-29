import XCTest
import QuartzCore
import SwiftUI
@testable import AIArena

final class TankPilotTests: XCTestCase {
  @MainActor func testMovingActorKeepsItsDrawableUntilResized() async throws {
    _ = try await TankGPU.shared.assets("openai")
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let window = UIWindow(windowScene: scene)
    let host = UIHostingController(rootView: StagePortrait(model: "openai", index: 0,
      cue: StageCue(mood: .speaking, line: "现在轮到我说。")).frame(width: 72, height: 98))
    window.rootViewController = host
    window.isHidden = false
    defer { window.isHidden = true }
    func surface(_ node: UIView) -> TankPortraitSurface? {
      if let view = node as? TankPortraitSurface { return view }
      for subview in node.subviews {
        if let view = surface(subview) { return view }
      }
      return nil
    }
    for _ in 0..<100 where surface(host.view)?.bounds.isEmpty != false {
      try await Task.sleep(for: .milliseconds(20))
    }
    let portrait = try XCTUnwrap(surface(host.view))
    let container = try XCTUnwrap(portrait.superview)
    let layer = try XCTUnwrap(portrait.layer as? CAMetalLayer)
    let original = layer.drawableSize
    let frame = container.bounds.size
    XCTAssertGreaterThan(original.width, 0)
    for i in 0..<10 {
      container.bounds.size.height = frame.height + CGFloat(i % 2) / portrait.traitCollection.displayScale
      container.layoutIfNeeded()
      portrait.layoutIfNeeded()
      XCTAssertEqual(layer.drawableSize, original)
    }
    container.bounds.size = CGSize(width: frame.width * 2, height: frame.height * 2)
    container.layoutIfNeeded()
    portrait.layoutIfNeeded()
    XCTAssertGreaterThan(layer.drawableSize.width, original.width * 1.9)
  }

  @MainActor func testListenerFollowsTheSpeakerWithoutCopyingTheirMouth() async throws {
    let assets = try await TankGPU.shared.assets("openai")
    let idle = try XCTUnwrap(StageActor(key: "openai", index: 1, assets: assets))
    let listener = try XCTUnwrap(StageActor(key: "openai", index: 1, assets: assets))
    let rig = try XCTUnwrap(TankRig.bundled)
    let eye = try XCTUnwrap(rig.offsets["eye"])
    let lip = try XCTUnwrap(rig.offsets["lip"])
    idle.apply(StageCue(mood: .idle, flipped: true), playing: true)
    listener.apply(StageCue(mood: .idle, flipped: true,
      exchange: .init(sight: CGPoint(x: 0.84, y: 0), heard: "你怎么看刚才这一步？", addressed: true)),
      playing: true)
    var gazeDelta: Float = 0
    var mouth: Float = 0
    for i in 0..<120 {
      let t = Double(i) / 120 * 1000
      let a = try XCTUnwrap(idle.pilot.sample(t, thinking: false))
      let b = try XCTUnwrap(listener.pilot.sample(t, thinking: false))
      let x = a.withUnsafeBytes { $0.bindMemory(to: Float.self)[eye + 1] }
      b.withUnsafeBytes {
        let pose = $0.bindMemory(to: Float.self)
        gazeDelta = max(gazeDelta, abs(x - pose[eye + 1]))
        mouth = max(mouth, pose[lip])
      }
    }
    XCTAssertGreaterThan(gazeDelta, 0.1)
    XCTAssertLessThan(mouth, 0.2)
  }

  @MainActor func testStageActorMouthAndEyesMoveBetweenPoses() async throws {
    let assets = try await TankGPU.shared.assets("openai")
    let actor = try XCTUnwrap(StageActor(key: "openai", index: 0, assets: assets))
    let rig = try XCTUnwrap(TankRig.bundled)
    let lip = try XCTUnwrap(rig.offsets["lip"])
    let eye = try XCTUnwrap(rig.offsets["eye"])
    let head = try XCTUnwrap(rig.offsets["skull"])
    let cue = StageCue(mood: .speaking, line: "我想先听听你的理由，接下来再决定。", turn: 4)
    var mouths = Set<Float>()
    var looks = Set<Float>()
    var tilts = Set<Float>()
    for i in 0..<120 {
      // SwiftUI can deliver the same configuration again while the camera moves.
      actor.apply(cue, playing: true)
      actor.advance(to: Double(i) / 120, speed: 1)
      let data = try XCTUnwrap(actor.pilot.sample(actor.time, thinking: false))
      data.withUnsafeBytes {
        let pose = $0.bindMemory(to: Float.self)
        mouths.insert(pose[lip])
        looks.insert(pose[eye + 1])
        tilts.insert(pose[head + 1])
      }
    }
    XCTAssertGreaterThan(mouths.count, 30)
    XCTAssertGreaterThan(looks.count, 60)
    XCTAssertGreaterThan(tilts.count, 60)
    actor.pause()
    let before = actor.time
    actor.advance(to: 28, speed: 2)
    XCTAssertEqual(actor.time, before)
    actor.advance(to: 28.01, speed: 2)
    XCTAssertEqual(actor.time - before, 20, accuracy: 0.001)
  }

  @MainActor func testStageActorsKeepSeparateExpressionsWhenPaused() async throws {
    let assets = try await TankGPU.shared.assets("gemini")
    let first = try XCTUnwrap(StageActor(key: "gemini", index: 0, assets: assets))
    let other = try XCTUnwrap(StageActor(key: "gemini", index: 1, assets: assets))
    let idle = StageCue(mood: .idle)
    first.apply(idle, playing: false)
    other.apply(idle, playing: false)
    let prior = try XCTUnwrap(first.pilot.sample(0, thinking: false))
    let untouched = try XCTUnwrap(other.pilot.sample(0, thinking: false))
    first.apply(StageCue(mood: .loss), playing: false)
    XCTAssertNotEqual(first.pilot.sample(0, thinking: false), prior)
    XCTAssertEqual(other.pilot.sample(0, thinking: false), untouched)
    XCTAssertEqual(other.cue, idle)
  }

  @MainActor func testCachedPortraitMountsWhenFrameArrivesLater() async throws {
    let match = try XCTUnwrap(ArenaAPI.samples.first { $0.id == 19 })
    let cast = TankPilots(match)
    let pilot = try XCTUnwrap(cast.actors["A"])
    _ = try await TankGPU.shared.assets(pilot.key)
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let window = UIWindow(windowScene: scene)
    let host = UIHostingController(rootView: TankPortrait(pilots: cast, seat: "A",
      model: match.model("A"), index: 0, mood: .idle, thinking: false))
    window.rootViewController = host
    window.isHidden = false
    defer { window.isHidden = true }
    // A reused texture can be ready well before a network replay arrives.
    try await Task.sleep(for: .milliseconds(250))
    XCTAssertEqual(cast.surfaces.count, 0)
    let frame = try await ArenaAPI.shared.frame(match, 40)
    cast.begin(frame, duration: 0, live: false)
    for _ in 0..<100 where cast.surfaces.count == 0 { try await Task.sleep(for: .milliseconds(20)) }
    XCTAssertEqual(cast.surfaces.allObjects.map(\.seat), ["A"])
  }

  func testRefreshRateFollowsDisplayAndSystemLimits() {
    XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "CADisableMinimumFrameDurationOnPhone") as? Bool, true)
    func fps(_ maximum: Int, moving: Bool = true, reduced: Bool = false,
      lowPower: Bool = false, thermal: ProcessInfo.ThermalState = .nominal) -> Int {
      GameRefresh.rate(maximum: maximum, moving: moving, reduceMotion: reduced,
        lowPower: lowPower, thermal: thermal)
    }
    XCTAssertEqual(fps(120), 120)
    XCTAssertEqual(fps(60), 60)
    XCTAssertEqual(fps(120, lowPower: true), 60)
    XCTAssertEqual(fps(120, thermal: .serious), 60)
    XCTAssertEqual(fps(120, thermal: .critical), 30)
    XCTAssertEqual(fps(120, moving: false), 30)
    XCTAssertEqual(fps(120, reduced: true), 30)
    for hz in [30, 60, 80, 120] {
      var clock = TankClock()
      for _ in 0..<(hz / 2) { clock.advance(1 / Double(hz), rate: 1) }
      XCTAssertEqual(clock.fraction, 0.5 / 0.68, accuracy: 1e-8)
    }
  }

  @MainActor func testLiveExpressionsAndContinuousMotion() async throws {
    let match = try XCTUnwrap(ArenaAPI.samples.first { $0.id == 13 })
    let cast = TankPilots(match)
    XCTAssertEqual(cast.actors.count, 4)
    let frame = try await ArenaAPI.shared.frame(match, 2)
    cast.begin(frame, duration: 0.68, live: true)
    let rig = try XCTUnwrap(TankRig.bundled)
    for seat in match.seats {
      let actor = try XCTUnwrap(cast.actors[seat])
      let assets = try await TankGPU.shared.assets(actor.key)
      XCTAssertEqual(assets.atlas.width, 1536)
      XCTAssertEqual(assets.atlas.height, 1024)
      let a = try XCTUnwrap(cast.sample(seat, thinking: false))
      XCTAssertEqual(a.count, rig.stride * 4)
      XCTAssertTrue(a.withUnsafeBytes { $0.bindMemory(to: Float.self).allSatisfy(\.isFinite) })
      XCTAssertEqual(a, actor.sample(CACurrentMediaTime() * 1000 + 50, thinking: false, reduced: true))
      try await Task.sleep(for: .milliseconds(38))
      XCTAssertNotEqual(a, cast.sample(seat, thinking: true))
    }
  }

  @MainActor func testDestructionUsesImpactTime() async throws {
    let match = try XCTUnwrap(ArenaAPI.samples.first { $0.id == 19 })
    let cast = TankPilots(match)
    let frame = try await ArenaAPI.shared.frame(match, 56)
    cast.begin(frame, duration: 0.68, live: true)
    let victim = try XCTUnwrap(cast.actors["B"])
    // The first channel of the shader's extra vector is its defeat blend.
    let offset = try XCTUnwrap(TankRig.bundled?.offsets["extra"]) * 4
    func loss(_ time: Double) throws -> Float {
      let sample = try XCTUnwrap(victim.sample(time, thinking: false))
      return sample.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: Float.self) }
    }
    let delayed = (CACurrentMediaTime() + 10) * 1000
    XCTAssertEqual(try loss(delayed), 0)
    cast.hit("B")
    XCTAssertGreaterThan(try loss(delayed + 1), 0.99)
    let previous = try await ArenaAPI.shared.frame(match, 55)
    cast.begin(previous, duration: 0, live: false)
    XCTAssertEqual(try loss(delayed + 2), 0)
  }

  func testLiveWaitKeepsTheBoardAtThirtyWhilePilotsRunAtDisplayRate() {
    for hz in [60, 120] {
      var last = 0.0
      var boards = 0
      for frame in 1...hz {
        let now = Double(frame) / Double(hz)
        if TankCadence.liveWait.drawBoard(after: now - last) {
          boards += 1
          last = now
        }
        XCTAssertTrue(TankCadence.battle.drawBoard(after: 1.0 / Double(hz)))
      }
      XCTAssertEqual(boards, 30)
    }
  }

  @MainActor func testOnlyCurrentUnfinishedStreamThinks() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let sample = try XCTUnwrap(ArenaAPI.samples.first { $0.id == 19 })
    let player = Playback(route: Route(match: sample, turn: 55, live: true, paused: false), library: library)
    player.begin()
    defer { player.close() }
    for _ in 0..<200 where player.loading { try await Task.sleep(for: .milliseconds(10)) }
    let live = Match(id: sample.id, latest: 55, created: sample.created,
      config: sample.config, result: nil, winner: nil)
    let status = Snapshot(streams: ["A": .init(done: false), "B": .init(done: true)],
      running: true, busy: true, id: sample.id, matches: [live])
    player.receive(status)
    XCTAssertEqual(player.cadence, .liveWait)
    XCTAssertTrue(player.isThinking("A"))
    XCTAssertFalse(player.isThinking("B"))
    player.receive(status)
    XCTAssertEqual(player.pilots.turn, 55)
    player.receive(Snapshot(running: false, busy: false, id: sample.id, matches: [sample]))
    for _ in 0..<200 where player.turn != 56 { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertFalse(player.isThinking("A"))
    XCTAssertEqual(player.pilots.turn, 56)
    XCTAssertFalse(player.following)
    player.pause()
    XCTAssertEqual(player.cadence, .idle)
  }
}
