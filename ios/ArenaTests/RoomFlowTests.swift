import XCTest
@testable import AIArena

final class RoomFlowTests: XCTestCase {
  private func finished(_ me: String, ready: [String] = [], phase: String = "finished") -> Field {
    let seats = ["A": ["human": true, "host": true], "B": ["human": true],
                 "C": ["human": false], "D": ["human": true, "reserved": true]]
    return Field(["game": "mafia", "id": "r", "phase": phase, "me": me, "match": "round",
                  "seats": seats, "replay_id": -17, "owner": me == "A", "closeVersion": "current",
                  "again": ready] as [String: Any])
  }

  func testRematchRequiresGuestsAndCurrentRound() {
    XCTAssertNil(RoomRematch(room: finished("A")).arguments)
    let ready = RoomRematch(room: finished("A", ready: ["B", "C"]))
    XCTAssertEqual(ready.ready, ["B"])
    XCTAssertEqual(ready.arguments?["closeVersion"] as? String, "current")
    let guest = RoomRematch(room: finished("B"))
    XCTAssertEqual(guest.arguments?["match"] as? String, "round")
    XCTAssertEqual(guest.arguments?["ready"] as? Bool, true)
    XCTAssertEqual(RoomRematch(room: finished("B", ready: ["B"])).arguments?["ready"] as? Bool, false)
    XCTAssertNil(RoomRematch(room: finished("C")).arguments)
    XCTAssertNil(RoomRematch(room: finished("B", phase: "playing")).arguments)
  }

  func testAudienceAcceptsPublicEventsOnly() throws {
    var publicView: [String: Any] = ["title": "狼人杀", "players": ["甲", "乙"],
      "events": [["text": "早"], ["text": "秘密", "secret": true], ["text": "晚"]] as [[String: Any]]]
    let table = try XCTUnwrap(PublicRoomTable(Field(publicView)))
    XCTAssertEqual(table.events.map(\.text), ["晚", "早"])
    publicView["state"] = ["mine": ["role": "private"]]
    XCTAssertNil(PublicRoomTable(Field(publicView)))
    XCTAssertNil(PublicRoomTable(Field(["waiting": true])))
  }

  func testDiscussionRetryIsBoundToTheMessage() throws {
    var draft = DiscussionDraft()
    draft.text = "我的问题"
    draft.target = "B"
    XCTAssertNil(draft.post(in: finished("B")))
    XCTAssertNil(draft.post(in: finished("A", phase: "playing")))
    let body = try XCTUnwrap(draft.post(in: finished("A")))
    let key = try XCTUnwrap(body["request_id"] as? String)
    XCTAssertEqual(body["match"] as? String, "round")
    XCTAssertEqual(draft.post(in: finished("A"))?["request_id"] as? String, key)
    draft.acknowledge([Field(["seat": "B", "request_id": key])], me: "A")
    XCTAssertEqual(draft.text, "我的问题")
    draft.text = "另一条"
    draft.acknowledge([Field(["seat": "A", "request_id": key])], me: "A")
    XCTAssertEqual(draft.text, "另一条")
    let newID = try XCTUnwrap(draft.post(in: finished("A"))?["request_id"] as? String)
    XCTAssertNotEqual(newID, key)
    draft.acknowledge([Field(["seat": "A", "request_id": newID])], me: "A")
    XCTAssertEqual(draft.text, "")
    draft.text = String(repeating: "字", count: 261)
    XCTAssertNil(draft.post(in: finished("A")))
  }

  func testSpeechIsNeverPublishedUnseen() {
    let prompt = Field(["choices": ["show:A": "甲", "show:B": "乙"],
      "drafts": ["show:A": "问甲", "show:B": "问乙"], "limit": 4] as [String: Any])
    var draft = MysteryDraft()
    XCTAssertFalse(draft.canSubmit(prompt))
    draft.select("show:A", prompt: prompt)
    XCTAssertEqual(draft.text, "问甲")
    draft.select("show:B", prompt: prompt)
    XCTAssertEqual(draft.text, "问乙")
    draft.text = "我的\n话"
    draft.select("show:A", prompt: prompt)
    XCTAssertEqual(draft.message(prompt).line, "我的 话")
    XCTAssertTrue(draft.canSubmit(prompt))
    for text in ["", "    ", "12345"] {
      draft.text = text
      XCTAssertFalse(draft.canSubmit(prompt))
    }
    XCTAssertFalse(draft.canSubmit(Field()))
  }

  func testSoloLinksDoNotMixOtherRoutes() throws {
    let page = "https://arena.flyingrtx.com/en/games/"
    func link(_ tail: String) throws -> GameLink? {
      GameLink(try XCTUnwrap(URL(string: page + tail)))
    }
    for book in MysteryBook.allCases {
      for path in ["script=", "demo&script=", "play&script=", "practice&script="] {
        let route = try XCTUnwrap(link("mystery?" + path + book.rawValue))
        XCTAssertEqual(route.book, book)
        XCTAssertTrue(route.practice)
      }
    }
    for tail in ["mafia?script=fog", "mystery?script=bad", "mystery?match=2&script=fog", "mystery?demo&room=123456",
                 "mystery?demo&play", "mystery?script=fog&script=snow", "mystery?invite=x"] {
      XCTAssertNil(try link(tail))
    }
  }

  func testSoloUsesLatestSeatFrameAndTurn() throws {
    let state: [String: Any] = ["turn": 8, "script": "rail", "seats": ["A","B"], "players": ["A": ["name":"甲"]],
                                "mine": ["secret": "线索"]]
    let response = Field(["token": "test-only", "frames": [["turn": 3], state]] as [String: Any])
    let session = try XCTUnwrap(MysteryPracticeSession(response))
    XCTAssertEqual(session.book, .rail)
    let move = session.move("show:B", text: "问乙")
    XCTAssertEqual(move["turn"] as? Int, 8)
    XCTAssertEqual(move["token"] as? String, "test-only")
    XCTAssertEqual(move["text"] as? String, "问乙")
    let game = MysteryPracticeSession.game(Field(state), avatar: "kimi")
    XCTAssertEqual(game.mine["secret"].text, "线索")
    XCTAssertEqual(game.room["seats"]["A"]["avatar"].text, "kimi")
    XCTAssertNil(MysteryPracticeSession(Field(["frames": [state]])))
  }

  func testLedgerFilterAcceptsOnlyEmptyOrFullRoomCode() {
    for code in ["", "001234"] { XCTAssertTrue(CreditFilter(code: code).valid) }
    for code in ["123", "1234567", "12 456", "９９９９９９"] { XCTAssertFalse(CreditFilter(code: code).valid) }
  }
}
