import XCTest
@testable import AIArena

final class RoomSafetyTests: XCTestCase {
  func testRoomAISharingRequiresAnExplicitDecisionForTheCurrentSeat() throws {
    XCTAssertNil(RoomAIPrivacy(Field()))
    let scope: [String: Any] = ["scope": "current", "providers": ["OpenAI", "DeepSeek"], "waiting": 1]
    XCTAssertNil(RoomAIPrivacy(Field(["aiPrivacy": scope])))
    XCTAssertNil(RoomAIPrivacy(Field(["me": "A", "aiPrivacy": ["scope": "stale"]] as [String: Any])))
    func decision(_ granted: Bool) throws -> RoomAIPrivacy {
      var value = scope
      value["allowed"] = granted
      return try XCTUnwrap(RoomAIPrivacy(Field(["me": "A", "aiPrivacy": value] as [String: Any])))
    }
    let ask = try decision(false)
    XCTAssertEqual(ask.providers, ["OpenAI", "DeepSeek"])
    XCTAssertEqual(ask.arguments["scope"] as? String, "current")
    XCTAssertEqual(ask.arguments["allow"] as? Bool, true)
    XCTAssertEqual(try decision(true).arguments["allow"] as? Bool, false)
    XCTAssertNil(ask.arguments["accountScope"])
    var account = scope
    account["accountScope"] = "current-account"
    let shared = try XCTUnwrap(RoomAIPrivacy(Field(["me": "B", "aiPrivacy": account] as [String: Any])))
    XCTAssertEqual(shared.arguments["accountScope"] as? String, "current-account")
    XCTAssertNotEqual(ask.coverage, shared.coverage)
  }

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
