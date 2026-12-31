import XCTest

@testable import AIArena

@MainActor final class CouncilPerspectiveTests: XCTestCase {
  private func stage(_ library: Library, perspective: ReplayPerspective = .all) -> Spectator {
    let match = Replay(game: Game.mafia.id, id: 9, created: 18, turns: 1, players: ["A", "B"])
    let route = StageRoute(game: .mafia, replay: match, start: 2, paused: true, perspective: perspective)
    let log: [[String: Any]] = [
      ["turn": 1, "type": "whisper", "seat": "A", "text": "hidden"],
      ["turn": 1, "type": "seer", "seat": "B", "target": "A", "text": "private"],
      ["turn": 1, "type": "speech", "seat": "B", "text": "public"],
    ]
    let frames = (0...1).map { i in
      let state: [String: Any] = ["turn": i, "day": 1, "seats": ["A", "B"], "log": i == 1 ? log : []]
      return Field(["state": state])
    }
    return Spectator(route, library, frames: frames)
  }

  private func settle(_ s: Spectator) async throws {
    for _ in 0..<100 where s.busy { try await Task.sleep(for: .milliseconds(5)) }
    XCTAssertFalse(s.busy)
    XCTAssertNil(s.failure)
  }

  func testSwitchingToPublicAndBackPreservesHiddenResumePoint() async throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    let s = stage(library)
    let match = try XCTUnwrap(s.match)
    s.begin()
    try await settle(s)
    XCTAssertEqual(s.node.line, 1)
    XCTAssertEqual(library.resume(match), 2)
    s.flipPerspective()
    try await settle(s)
    XCTAssertFalse(s.reveal)
    XCTAssertEqual(s.position, 0)
    XCTAssertTrue(s.lines.isEmpty)
    XCTAssertEqual(Library(defaults: defaults).resume(match), 2)
    s.flipPerspective()
    try await settle(s)
    XCTAssertTrue(s.reveal)
    XCTAssertEqual(s.node.line, 1)
    XCTAssertEqual(s.position, 2)
    XCTAssertEqual(library.resume(match), 2)
  }

  func testPublicResumeProjectsOnceThenRealSeeksSaveCanonicalPositions() async throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    let s = stage(library, perspective: .publicCouncil)
    let match = try XCTUnwrap(s.match)
    s.begin()
    try await settle(s)
    XCTAssertEqual(s.position, 0)
    XCTAssertEqual(s.canonicalPosition, 2)
    s.seek(1)
    try await settle(s)
    XCTAssertEqual(s.node.line, 2)
    XCTAssertEqual(s.lines.map { $0["text"].text }, ["public"])
    XCTAssertEqual(library.resume(match), 3)
    s.flipPerspective()
    try await settle(s)
    XCTAssertEqual(s.position, 3)
    s.seek(0)
    try await settle(s)
    XCTAssertEqual(library.progress[match.key], 0)
  }
}
