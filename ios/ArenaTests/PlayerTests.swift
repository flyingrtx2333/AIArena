import XCTest

@testable import AIArena

final class PlayerTests: XCTestCase {
  @MainActor func testRoomPortraitsReservePlayersAndModels() {
    let seats = Field([
      "A": ["human": true, "avatar": "claude"],
      "B": ["model": "local"],
      "C": ["model": "mimo-v2.6-pro"],
      "D": ["model": "local"],
      "E": ["human": true, "reserved": true],
      "F": ["model": "local"],
    ] as [String: Any])
    let portraits = RoomFaces(seats).portraits
    XCTAssertEqual(portraits["A"], "claude")
    XCTAssertNotEqual(portraits["B"], "claude")
    XCTAssertEqual(portraits["C"], "mimo")
    XCTAssertEqual(portraits["D"], "hunyuan")
    XCTAssertNil(portraits["E"])
    XCTAssertEqual(portraits["F"], "openai")
    XCTAssertEqual(Set(portraits.values).count, 5)
    let photo = "custom-" + String(repeating: "a", count: 32)
    XCTAssertEqual(PlayerFace.photoURL(photo)?.absoluteString, "https://arena.flyingrtx.com/api/avatars/" + photo + ".png")
    for invalid in ["custom-ab", photo + "/extra", "https://example.com/image", "mimo"] {
      XCTAssertNil(PlayerFace.photoURL(invalid))
    }
  }

  private let replay = Replay(game: "mafia", id: 6, created: 1234, turns: 9, players: ["A", "B"])
  func testOfflineEditsPreserveIndependentClocksAndInflightSeeks() throws {
    var queue = CloudQueue()
    queue.add(replay, saved: true, at: 100)
    queue.add(replay, position: 2, at: 101)
    let sent = queue.changes
    queue.add(replay, position: 4, at: 102)
    XCTAssertEqual(queue.changes.first?.at, 100)
    queue.acknowledge(sent, cleared: 0)
    XCTAssertEqual(queue.changes.map(\.position), [4])
    queue.reset(at: 103)
    queue.acknowledge(sent, cleared: 0)
    XCTAssertFalse(queue.empty)
    let restored = try JSONDecoder().decode(CloudQueue.self, from: JSONEncoder().encode(queue))
    XCTAssertEqual(restored.clear, 103)
    XCTAssertTrue(restored.changes.isEmpty)
  }

  @MainActor func testGuestAndMemberAreIsolated() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    library.save(replay, turn: 1)
    library.toggle(replay)
    library.switchLibrary(to: "player")
    XCTAssertTrue(library.bookmarks.isEmpty)
    let meta = try JSONSerialization.jsonObject(with: JSONEncoder().encode(replay))
    library.applyCloud([Field(["replay": meta, "position": 45, "saved": false])])
    XCTAssertEqual(library.progress[replay.key], 45)
    XCTAssertTrue(library.bookmarks.isEmpty)
    library.switchLibrary(to: "")
    XCTAssertTrue(library.bookmarks.contains(replay.key))
    XCTAssertEqual(library.progress[replay.key], 1)
  }

  func testWhispersDoNotLeakIntoPublicTimeline() {
    let log = [Field(["turn": 1, "type": "whisper"]), Field(["turn": 1, "type": "wolf_chat"])]
    XCTAssertEqual(
      CouncilNode.timeline(log, 1, reveal: true).map(\.label), ["开局", "狼队密议", "狼队决策", "阶段结算"])
    XCTAssertEqual(CouncilNode.timeline(log, 1, reveal: false).count, 2)
  }
}
