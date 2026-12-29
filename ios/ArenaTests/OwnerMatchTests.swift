import XCTest

@testable import AIArena

final class OwnerMatchTests: XCTestCase {
  private let ready = Field(["id": 7, "spectator": false, "running": false, "busy": false,
    "models": ["test|ai": "Test", "local": "Local"]])

  func testAllLineups() throws {
    for game in Game.allCases {
      var draft = OwnerMatch(game)
      XCTAssertTrue(draft.counts.contains(draft.count))
      for count in draft.counts.reversed() {
        draft.count = count
        for seat in draft.seats { draft.choices[seat] = "test|ai" }
        let body = try XCTUnwrap(draft.body(ready))
        let json = try JSONSerialization.data(withJSONObject: body, options: .sortedKeys)
        let post = Field(try JSONSerialization.jsonObject(with: json))
        XCTAssertEqual(post["action"].text, "new")
        XCTAssertEqual(post["id"].int, 7)
        let config = game == .starorbit ? post["config"] : post
        XCTAssertEqual(config["models"].keys, draft.seats)
        if game == .mafia { XCTAssertEqual(post["count"].int, count) }
        if game == .starorbit { XCTAssertEqual(config["limit"].int, 72) }
      }
    }
  }

  func testUnavailableSeatsAndActiveMatches() {
    var draft = OwnerMatch(.mafia)
    XCTAssertNil(draft.body(ready))
    for seat in draft.seats { draft.choices[seat] = "local" }
    XCTAssertNil(draft.body(ready))
    for seat in draft.seats { draft.choices[seat] = "test|ai" }
    XCTAssertNotNil(draft.body(ready))
    for key in ["spectator", "busy", "running"] {
      var values: [String: Any] = ["id": 7, "spectator": false, "models": ["test|ai": "Test"]]
      values[key] = true
      XCTAssertNil(draft.body(Field(values)))
    }
  }

  func testTeamOnlyForEight() {
    var draft = OwnerMatch(.tank)
    draft.teams = true
    draft.count = 8
    for seat in draft.seats { draft.choices[seat] = "local" }
    XCTAssertEqual(draft.body(ready)?["team_mode"] as? Bool, true)
    draft.count = 4
    XCTAssertEqual(draft.body(ready)?["team_mode"] as? Bool, false)
  }
}
