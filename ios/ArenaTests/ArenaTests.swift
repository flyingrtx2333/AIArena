import XCTest

@testable import AIArena

final class ArenaTests: XCTestCase {
  func testGameAPIPaths() {
    for game in Game.allCases {
      XCTAssertEqual(game.apiPath("frame?id=5&turn=1"), "/api/games/\(game.id)/frame?id=5&turn=1")
    }
  }

  func testPublicReplaySamples() async throws {
    XCTAssertEqual(ArenaAPI.samples.map(\.id), [19, 14, 13])
    for m in ArenaAPI.samples {
      var kills = [Int]()
      for turn in 0...m.latest {
        let frame = try await ArenaAPI.shared.frame(m, turn)
        XCTAssertEqual(frame.turn, turn)
        XCTAssertEqual(frame.state.tanks.keys.sorted(), m.seats.sorted())
        for tick in frame.state.motion ?? [] {
          for pos in tick.positions.values {
            XCTAssertTrue((0...12).contains(pos[0]) && (0...8).contains(pos[1]))
          }
        }
        if !frame.kills.isEmpty { kills.append(turn) }
        if turn == m.latest { XCTAssertEqual(frame.state.winner, m.winner) }
      }
      XCTAssertEqual(kills, m.id == 13 ? [4, 9, 19] : [m.latest])
    }
  }

  func testLinks() throws {
    let m = try XCTUnwrap(ArenaAPI.samples.first)
    let url = m.link(turn: 55)
    XCTAssertEqual(DeepLink(url)?.id, 19)
    XCTAssertEqual(DeepLink(url)?.turn, 55)
    XCTAssertEqual(DeepLink(m.link(turn: 900))?.turn, 56)
    XCTAssertEqual(DeepLink(m.link(turn: -1))?.turn, 0)
    for url in [
      "https://example.org/games/tank?match=19", "https://arena.flyingrtx.com/games/mafia?match=19",
      "aiarena://tank?match=-1", "https://arena.flyingrtx.com/games/tank?match=0",
    ] {
      XCTAssertNil(DeepLink(URL(string: url)!))
    }
  }

  @MainActor func testProgressAndReusedMatchIDs() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let first = Library(defaults: defaults)
    let m = try XCTUnwrap(ArenaAPI.samples.first)
    first.save(m, turn: 55)
    first.toggle(m)
    let second = Library(defaults: defaults)
    second.open(m)
    XCTAssertEqual(second.route?.turn, 55)
    XCTAssertTrue(second.bookmarks.contains(m.key))
    let newer = Match(
      id: m.id, latest: 56, created: m.created + 1, config: m.config, result: "A", winner: "A")
    XCTAssertFalse(ArenaAPI.isLocal(newer))
    second.open(newer)
    XCTAssertEqual(second.route?.turn, 0)
    second.clearHistory()
    XCTAssertTrue(second.bookmarks.contains(m.key))
    XCTAssertTrue(second.progress.isEmpty)
  }

  @MainActor func testRapidSeekingAndPlaybackIsolation() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let m = try XCTUnwrap(library.matches.first)
    library.apply(Snapshot(running: true, busy: false, id: 14, matches: library.matches))
    library.open(m, turn: 55, paused: true)
    let p = Playback(route: try XCTUnwrap(library.route), library: library)
    p.begin()
    for i in [9, 52, 0, 45, 12, 55] { p.seek(i) }
    for _ in 0..<100 where p.loading { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertEqual(p.frame?.turn, 55)
    XCTAssertFalse(p.playing)
    XCTAssertFalse(p.following)
    XCTAssertNil(p.finalSeat)
    XCTAssertEqual(library.liveID, 14)
    p.seek(56)
    for _ in 0..<100 where p.loading { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertEqual(p.finalSeat, "A")
    p.close()
  }
}
