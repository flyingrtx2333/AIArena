import XCTest
@testable import AIArena

final class RoomFlowTests: XCTestCase {
  func testAudienceAcceptsPublicEventsOnly() throws {
    var publicView: [String: Any] = ["title": "狼人杀", "players": ["甲", "乙"],
      "events": [["text": "早"], ["text": "秘密", "secret": true], ["text": "晚"]] as [[String: Any]]]
    let table = try XCTUnwrap(PublicRoomTable(Field(publicView)))
    XCTAssertEqual(table.events.map(\.text), ["晚", "早"])
    publicView["state"] = ["mine": ["role": "private"]]
    XCTAssertNil(PublicRoomTable(Field(publicView)))
    XCTAssertNil(PublicRoomTable(Field(["waiting": true])))
  }
}
