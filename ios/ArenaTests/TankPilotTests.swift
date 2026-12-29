import XCTest
import QuartzCore
@testable import AIArena

final class TankPilotTests: XCTestCase {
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
    XCTAssertTrue(player.isThinking("A"))
    XCTAssertFalse(player.isThinking("B"))
    player.receive(status)
    XCTAssertEqual(player.pilots.turn, 55)
    player.receive(Snapshot(running: false, busy: false, id: sample.id, matches: [sample]))
    for _ in 0..<200 where player.turn != 56 { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertFalse(player.isThinking("A"))
    XCTAssertEqual(player.pilots.turn, 56)
    XCTAssertFalse(player.following)
  }
}
