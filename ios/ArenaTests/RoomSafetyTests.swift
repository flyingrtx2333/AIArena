import XCTest
@testable import AIArena

final class RoomSafetyTests: XCTestCase {
  func testOnlyCurrentOtherHumanMayBeReported() throws {
    let room = Field([
      "id": "table", "me": "A",
      "seats": ["A": ["human": true], "B": ["human": true, "name": "小舟"],
                "C": ["human": false], "D": ["human": true, "reserved": true], "E": ["human": true]],
      "safety": ["A": ["key": "self"], "B": ["key": "target"], "C": ["key": "bot"], "D": ["key": "open"]]
    ] as [String: Any])
    for s in ["A", "C", "D", "E", "F"] { XCTAssertNil(RoomSafetyTarget(room: room, seat: s)) }
    let target = try XCTUnwrap(RoomSafetyTarget(room: room, seat: "B"))
    XCTAssertEqual(target.name, "小舟")
    XCTAssertEqual(target.payload("report") as? [String: String],
                   ["action": "report", "id": "table", "seat": "B", "key": "target"])
    XCTAssertEqual(target.payload("block")["key"] as? String, "target")
    XCTAssertFalse(target.blocked)
  }

  func testComplaintUsesVisibleInputOnly() {
    XCTAssertEqual(RoomSpeech("one\ntwo", limit: 240).line, "one two")
    XCTAssertFalse(RoomSpeech("  ", limit: 240).canSend(required: true))
    XCTAssertFalse(RoomSpeech(String(repeating: "字", count: 241), limit: 240).canSend(required: false))
    XCTAssertEqual(RoomReportReason.allCases.map(\.rawValue), ["abuse", "sexual", "spam", "privacy", "other"])
  }
}
