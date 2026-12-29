import XCTest
import AVFoundation
import JavaScriptCore
import SpriteKit
@testable import AIArena

final class TankReplayTests: XCTestCase {
  func testSquadAudioHasAllEightShotsAndEveryImpactRate() throws {
    let clips = Dictionary(uniqueKeysWithValues: TankAudio.clips.map { ($0.name, $0.buffers) })
    let fire = try XCTUnwrap(clips["fire"])
    XCTAssertEqual(fire.count, 8)
    XCTAssertEqual(clips["wall"]?.count, 6)
    for index in 0..<8 {
      let rate = TankAudio.fireRate(index)
      let shot = try XCTUnwrap(fire[rate])
      XCTAssertEqual(Double(shot.frameLength) * Double(rate) / shot.format.sampleRate, 0.497, accuracy: 0.002)
    }
    for index in 0..<5 { XCTAssertNotNil(clips["wall"]?[TankAudio.bounceRate(index)]) }
    XCTAssertNotNil(clips["wall"]?[0.72])
    XCTAssertNotNil(clips["destroy"]?[1])
    XCTAssertNotNil(clips["win"]?[1])
    for buffer in clips.values.flatMap({ $0.values }) {
      let samples = try XCTUnwrap(buffer.floatChannelData?[0])
      let pcm = UnsafeBufferPointer(start: samples, count: Int(buffer.frameLength))
      XCTAssertTrue(pcm.contains { abs($0) > 0.01 })
      XCTAssertTrue(pcm.allSatisfy { $0.isFinite && abs($0) <= 1 })
    }
  }

  @MainActor func testPreparingNextPilotDataDoesNotStartItOrOverrideASeek() async throws {
    let match = try XCTUnwrap(ArenaAPI.samples.first { $0.latest >= 3 })
    let pilots = TankPilots(match)
    let first = try await ArenaAPI.shared.frame(match, 1)
    let second = try await ArenaAPI.shared.frame(match, 2)
    let third = try await ArenaAPI.shared.frame(match, 3)
    pilots.begin(first, duration: 0.68, live: false)
    pilots.prepare(second)
    XCTAssertEqual(pilots.turn, 1)
    pilots.begin(third, duration: 0, live: false)
    XCTAssertEqual(pilots.turn, 3)
    pilots.prepare(second)
    pilots.begin(second, duration: 0.68, live: false)
    XCTAssertEqual(pilots.turn, 2)
  }

  @MainActor func testMovingShellKeepsItsTrailOnlyOnContinuousPlayback() throws {
    func frame(_ n: Int, x: Int) throws -> Frame {
      let motion = (0...5).map { "[\($0),{},[[1,\"E\",\(x + $0),1]]]" }.joined(separator: ",")
      let json = #"{"turn":\#(n),"state":{"walls":[],"tanks":{},"motion":[\#(motion)]},"events":[]}"#
      return try JSONDecoder().decode(Frame.self, from: Data(json.utf8))
    }
    let scene = Battlefield()
    scene.configure(TankLayout(seats: "ABCDEFGH".map(String.init), teamMode: true))
    scene.show(try frame(1, x: 0), animate: false, rate: 1, sound: false, reduce: false)
    let shell = try XCTUnwrap(scene.children.compactMap { $0 as? TrackedShot }.first)
    let before = shell.calculateAccumulatedFrame()
    XCTAssertGreaterThan(before.width, 390)
    XCTAssertFalse(shell.children.contains { $0 is SKShapeNode })
    scene.showTrails = true
    XCTAssertTrue(shell.children.contains { $0 is SKShapeNode })
    scene.showTrails = false
    XCTAssertFalse(shell.children.contains { $0 is SKShapeNode })
    let next = try frame(2, x: 5)
    scene.show(next, animate: true, rate: 1, sound: false, reduce: false, continuing: true)
    XCTAssertEqual(shell.calculateAccumulatedFrame(), before)
    scene.show(next, animate: true, rate: 1, sound: false, reduce: false)
    XCTAssertLessThan(shell.calculateAccumulatedFrame().width, 50)
  }

  // A silent gunner fires every turn in match 76. Compare the neck pivot with
  // the same seat at rest, while both actors continue to breathe and blink.
  @MainActor func testCannonRecoilDoesNotPushPilotForward() throws {
    let rig = try XCTUnwrap(TankRig.bundled)
    let context = try XCTUnwrap(JSContext())
    context.evaluateScript(rig.script)
    let factory = try XCTUnwrap(context.objectForKeyedSubscript("makePilot"))
    let pivot = try XCTUnwrap(rig.offsets["pivot"])
    let eye = try XCTUnwrap(rig.offsets["eye"])
    var gazes = Set<Float>()
    let actors = try [true, false].map { _ in
      let actor = TankPilot(key: "openai", script: try XCTUnwrap(factory.call(withArguments: ["openai", 0])),
        stride: rig.stride)
      actor.ready = true
      return actor
    }
    for turn in 1...4 {
      let start = Double(turn * 680)
      for (index, actor) in actors.enumerated() {
        let tank: [String: Any] = ["alive": true, "fired": index == 0, "x": 2, "y": 3]
        let state: [String: Any] = ["seats": ["A", "B"], "turn": turn, "tanks": ["A": tank, "B": tank]]
        actor.invalidatePose()
        actor.script.invokeMethod("begin", withArguments: [state, ["A": "GPT", "B": "GPT"], start, 680, true])
      }
      for i in 0..<81 {
        let time = start + Double(i) * 1000 / 120
        let poses = try actors.map { try XCTUnwrap($0.sample(time, thinking: false)) }
        let x = poses.map { $0.withUnsafeBytes { $0.bindMemory(to: Float.self)[pivot] } }
        XCTAssertEqual(x[0], x[1], accuracy: 0.01)
        gazes.insert(poses[0].withUnsafeBytes { $0.bindMemory(to: Float.self)[eye + 1] })
      }
    }
    XCTAssertGreaterThan(gazes.count, 100)
  }

  func testRangesAreSharedAndClampedToEndOfReplay() async throws {
    let api = testAPI()
    let match = match(76)
    let first = try await api.frame(match, 0, buffer: true)
    XCTAssertEqual(first.turn, 0)
    // This stub rejects every single-turn request for #76. Hits must be cached.
    for i in 1...7 {
      let row = try await api.frame(match, i)
      XCTAssertEqual(row.turn, i)
    }
    let next = try await api.frame(match, 8, buffer: true)
    let last = try await api.frame(match, 10)
    XCTAssertEqual(next.turn, 8)
    XCTAssertEqual(last.turn, 10)
  }

  private var squad: Match {
    Match(id: 79, latest: 9, created: 1000,
      config: .init(models: [:], seats: "ABCDEFGH".map(String.init), team_mode: true),
      result: "draw", winner: nil)
  }

  @MainActor func testSquadKnockoutUpdatesTheSeatWithoutAnInvisibleBanner() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let player = Playback(route: Route(match: squad, turn: 0, live: false, paused: false),
      library: Library(defaults: defaults), api: testAPI())
    defer { player.close() }
    player.scene.automaticCamera = false
    player.begin()
    let hit = try XCTUnwrap(player.scene.onHit)
    hit(Event(type: "kill", seat: "H", owner: "D", tick: 3, x: 3, y: 1, bounces: 0, shell_id: 1))
    XCTAssertEqual(player.seats["H"]?.eliminated, true)
    XCTAssertEqual(player.seats["E"]?.eliminated, false)
    XCTAssertNil(player.hit)
    player.scene.automaticCamera = true
    hit(Event(type: "kill", seat: "E", owner: "C", tick: 18, x: 9, y: 5, bounces: 1, shell_id: 2))
    XCTAssertEqual(player.hit?.seat, "E")
    XCTAssertEqual(player.seats["E"]?.eliminated, true)
    XCTAssertEqual(player.seats["H"]?.eliminated, true)
  }

  @MainActor func testReadySquadFrameAdvancesOnFinalTickAndRespectsSingleStep() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    library.sound = false
    let player = Playback(route: Route(match: squad, turn: 0, live: false, paused: false),
      library: library, api: testAPI())
    defer { player.close() }
    player.begin()
    for _ in 0..<200 where player.turn < 1 {
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTAssertEqual(player.turn, 1)
    try await Task.sleep(for: .milliseconds(100))
    func runTurn(_ start: Double) {
      for tick in 0...85 { player.scene.update(start + Double(tick) / 120) }
    }
    XCTAssertEqual(player.position.value, 1)
    let before = library.progress[squad.key]
    runTurn(1)
    XCTAssertEqual(player.turn, 2)
    XCTAssertEqual(player.position.value, 2)
    XCTAssertEqual(library.progress[squad.key], before)
    XCTAssertFalse(player.loading)
    XCTAssertTrue(player.playing)
    player.pause()
    XCTAssertEqual(player.position.value, 2)
    XCTAssertEqual(library.progress[squad.key], 2)
    player.step()
    for _ in 0..<100 where player.loading {
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTAssertEqual(player.turn, 3)
    for tick in 0...130 { player.scene.update(2 + Double(tick) / 120) }
    XCTAssertEqual(player.turn, 3)
    XCTAssertEqual(player.position.value, 3)
    XCTAssertEqual(library.progress[squad.key], 3)
    XCTAssertFalse(player.playing)
    XCTAssertTrue(player.finishedTurn)
  }

  @MainActor func testSquadCheckpointSurvivesBackgroundAndNeverRewindsASeek() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    library.sound = false
    let player = Playback(route: Route(match: squad, turn: 0, live: false, paused: false),
      library: library, api: testAPI())
    defer { player.close() }
    player.begin()
    for _ in 0..<200 where library.progress[squad.key] != 1 {
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTAssertEqual(library.progress[squad.key], 1)
    XCTAssertEqual(player.position.value, 1)
    for tick in 0...85 { player.scene.update(1 + Double(tick) / 120) }
    XCTAssertEqual(player.turn, 2)
    player.background()
    XCTAssertEqual(Library(defaults: defaults).resume(Replay(squad)), 2)
    player.foreground()
    try await Task.sleep(for: .milliseconds(80))
    for tick in 0...85 { player.scene.update(2 + Double(tick) / 120) }
    XCTAssertEqual(player.turn, 3)
    player.seek(0)
    try await Task.sleep(for: .milliseconds(1050))
    XCTAssertEqual(player.position.value, 0)
    XCTAssertFalse(player.hasPrevious)
    XCTAssertTrue(player.hasNext)
    XCTAssertEqual(library.progress[squad.key], 0)
    XCTAssertEqual(library.history, [squad.key])
  }

  @MainActor func testClearedHistoryIsNotRestoredByPendingSquadSave() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    library.sound = false
    let player = Playback(route: Route(match: squad, turn: 0, live: false, paused: false),
      library: library, api: testAPI())
    player.begin()
    for _ in 0..<200 where player.turn == 0 {
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTAssertEqual(player.turn, 1)
    library.clearHistory()
    player.close()
    try await Task.sleep(for: .milliseconds(200))
    XCTAssertTrue(library.history.isEmpty)
    XCTAssertTrue(Library(defaults: defaults).progress.isEmpty)
  }

  func testSquadPrefetchSkipsBufferedTurnsAndStaysWithinPairLimit() async throws {
    let api = testAPI()
    let match = squad
    // The stub only serves complete pairs. Single reads below must all hit the cache.
    _ = try await api.frame(match, 0, buffer: true)
    _ = await api.bufferSquad(match, from: 1)
    for turn in 1...7 {
      let row = try await api.frame(match, turn)
      XCTAssertEqual(row.turn, turn)
    }
    _ = await api.bufferSquad(match, from: 7)
    let last = try await api.frame(match, 9)
    XCTAssertEqual(last.turn, 9)
  }

  func testMalformedOrUnavailableRangeFallsBackWithoutCachingIt() async throws {
    let api = testAPI()
    for id in [77, 78] {
      let first = try await api.frame(match(id), 1, buffer: true)
      let next = try await api.frame(match(id), 2)
      XCTAssertEqual(first.turn, 1)
      XCTAssertEqual(next.turn, 2)
      XCTAssertNil(next.state.result)
    }
  }

  private func match(_ id: Int) -> Match {
    Match(id: id, latest: 10, created: 1000, config: .init(models: [:], seats: []),
      result: "done", winner: "A")
  }

  private func testAPI() -> ArenaAPI {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [ReplayStub.self]
    return ArenaAPI(session: URLSession(configuration: configuration))
  }
}

private final class ReplayStub: URLProtocol {
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let url = request.url!
    let params = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
    func number(_ key: String) -> Int { Int(params.first { $0.name == key }?.value ?? "") ?? 0 }
    let id = number("id"), turn = number("turn"), count = number("count")
    func frame(_ i: Int) -> String {
      #"{"turn":\#(i),"state":{"walls":[],"tanks":{}},"events":[]}"#
    }
    var response: String?
    if url.lastPathComponent == "frames" {
      if (id == 76 && ((turn == 0 && count == 8) || (turn == 8 && count == 3)))
        || (id == 79 && turn.isMultiple(of: 2) && turn <= 8 && count == 2) {
        response = "[" + (turn..<(turn + count)).map(frame).joined(separator: ",") + "]"
      } else if id == 77 {
        response = "[" + (turn..<(turn + count)).reversed().map(frame).joined(separator: ",") + "]"
      }
    } else if id != 76 && id != 79 {
      response = frame(turn)
    }
    let http = HTTPURLResponse(url: url, statusCode: response == nil ? 404 : 200,
      httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data((response ?? "{}").utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
}
