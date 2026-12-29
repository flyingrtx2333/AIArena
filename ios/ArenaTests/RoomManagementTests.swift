import XCTest
@testable import AIArena

final class RoomManagementTests: XCTestCase {
  private func room(host: Bool = true, phase: String = "lobby", game: String = "mafia") -> Field {
    let seats = [
      "A": ["human": true, "host": true], "B": ["human": true], "C": ["human": false],
      "D": ["human": true, "reserved": true], "E": ["human": true, "reserved": true, "byCode": true],
      "F": ["human": false],
    ]
    return Field(["id": "R", "game": game, "phase": phase, "me": host ? "A" : "B",
      "seats": seats, "ticket": "now", "owner": host, "match": "round",
      "invites": ["B": "joined", "D": "unique_AB-12", "E": "codeOnly"],
      "origin": "https://wrong.invalid", "lineup": ["wolves": 2, "villagers": 2, "specials": ["seer", "witch"]]
    ] as [String: Any])
  }

  func testOnlyGuestBeforeStartCanLeave() {
    XCTAssertTrue(RoomGovernance(room: room(host: false)).canLeave)
    XCTAssertFalse(RoomGovernance(room: room()).canLeave)
    for phase in ["playing", "finished"] {
      XCTAssertFalse(RoomGovernance(room: room(host: false, phase: phase)).canLeave)
      XCTAssertFalse(RoomGovernance(room: room(phase: phase)).canManage)
    }
  }

  func testTransferTargetsOnlyCurrentOtherHuman() {
    let rules = RoomGovernance(room: room())
    XCTAssertEqual(rules.command(for: "B", ticket: "now")?.0, "transfer")
    XCTAssertNil(rules.command(for: "B", ticket: "stale"))
    XCTAssertNil(rules.action(for: "A"))
    XCTAssertNil(rules.action(for: "Z"))
    XCTAssertNil(RoomGovernance(room: room(host: false)).action(for: "C"))
    XCTAssertNil(RoomGovernance(room: room(phase: "playing")).action(for: "B"))
  }

  func testInviteIsSeatScopedAndUsesWebsiteFragment() throws {
    let rules = RoomGovernance(room: room())
    let (action, body) = try XCTUnwrap(rules.command(for: "C", ticket: "now"))
    XCTAssertEqual(action, "reserve")
    XCTAssertEqual(body["byCode"] as? Bool, false)
    XCTAssertEqual(body["seat"] as? String, "C")
    XCTAssertEqual(rules.action(for: "D"), "cancel_invite")
    XCTAssertNil(rules.invite(for: "B"))
    XCTAssertNil(rules.invite(for: "E"))
    XCTAssertNil(RoomGovernance(room: room(host: false)).invite(for: "D"))
    XCTAssertNil(RoomGovernance(room: room(game: "tycoon")).action(for: "C"))
    let link = try XCTUnwrap(rules.invite(for: "D"))
    XCTAssertEqual(link.host, Hub.origin.host)
    XCTAssertEqual(link.path, Game.mafia.path)
    XCTAssertEqual(link.query, "room=R")
    XCTAssertEqual(link.fragment, "invite=unique_AB-12")
    XCTAssertNil(GameLink(link))
  }

  @MainActor func testArchivedHumanSeatsWithoutPhotosGetStagePortraits() {
    let seats = Field(["A": ["human": true], "B": ["human": true],
                       "C": ["human": true], "D": ["human": true]])
    let portraits = RoomFaces(seats).portraits
    XCTAssertEqual(Set(portraits.values).count, 4)
    XCTAssertTrue(portraits.values.allSatisfy { Cast.portrait($0, 0) != nil })
  }

  func testLineupAlwaysRetainsRolesAndResets() {
    var value = CouncilLineup(room: room())
    XCTAssertTrue(value.valid)
    value.toggle("seer")
    value.toggle("witch")
    XCTAssertEqual(value.specials, ["witch"])
    value.toggle("hunter")
    value.toggle("fool")
    value.toggle("seer")
    XCTAssertEqual(value.villagers, 1)
    XCTAssertEqual(value.payload["specials"] as? [String], ["witch", "hunter", "fool"])
    value.wolves = 3
    XCTAssertFalse(value.valid)
    value.reset()
    XCTAssertEqual(value, CouncilLineup(room: room()))
  }

  func testPrivateHistoryNeverFallsThroughPublicFeed() throws {
    let seats = room()["seats"]
    let row = Field(["id": -3, "created": 52, "latest": 3] as [String: Any])
      .adding(["roomSeats": seats, "me": Field("B")])
    let status = Field(["matches": [
      ["id": -3, "created": 52, "latest": 3, "roomSeats": ["B": ["human": true]], "me": "B"],
      ["id": -3, "created": 52, "latest": 3, "roomSeats": ["B": ["human": true]], "me": "B"],
      ["id": -5, "created": 55, "latest": 3],
      ["id": 7, "created": 52, "latest": 3, "roomSeats": ["B": ["human": true]], "me": "B"]
    ]] as [String: Any])
    XCTAssertEqual(RoomReplay.entries(.mafia, status: status).map(\.number), [-3])
    XCTAssertTrue(try HistoryEntry.entries(.mafia, status: status).isEmpty)
    XCTAssertNil(RoomReplay(.tank, row: row))
    XCTAssertNil(RoomReplay(.mafia, row: row.adding(["me": Field("C")])))
    let replay = try XCTUnwrap(RoomReplay(.mafia, row: row))
    XCTAssertEqual(replay.framePath(1), "games/mafia/frame?id=-3&turn=1")
    XCTAssertNil(replay.framePath(4))
    XCTAssertFalse(replay.accepts(Field(["state": ["turn": 1]]), at: 1))
  }

  func testJunqiArchivedWindowAndReceiptScope() throws {
    let row = Field(["id": -1, "created": 35, "latest": 50, "start": 40])
      .adding(["roomSeats": room()["seats"]])
    let replay = try XCTUnwrap(RoomReplay(.junqi, row: row))
    XCTAssertNil(replay.framePath(39))
    XCTAssertEqual(replay.framePath(40), "games/junqi/frame?id=-1&turn=40")
    let frame = Field(["state": ["turn": 40, "board": Array(repeating: "", count: 129)] as [String: Any]])
    XCTAssertTrue(replay.accepts(frame, at: 40))
    XCTAssertFalse(replay.accepts(frame, at: 41))
    XCTAssertNil(RoomUsageSource(game: .junqi, replay: 1))
    XCTAssertNil(RoomUsageSource(game: .mafia, replay: -1))
    let source = try XCTUnwrap(RoomUsageSource(game: .junqi, replay: -1))
    XCTAssertNil(source.summary["id"])
    XCTAssertEqual(source.summary["replay"] as? Int, -1)
  }

  func testUsageRequiresBothServerGrantAndSiteOwner() throws {
    XCTAssertNil(RoomUsageSource(room: room(game: "junqi")))
    let source = try XCTUnwrap(RoomUsageSource(room: room(phase: "playing", game: "junqi")))
    XCTAssertEqual(source.summary["match"] as? String, "round")
    XCTAssertNil(source.summary["replay"])
    let response = Field(["details": true, "calls": [["seq": 4]]] as [String: Any])
    XCTAssertNil(source.detail(4, siteOwner: false, response: response))
    XCTAssertNil(source.detail(4, siteOwner: true, response: response.adding(["details": Field(false)])))
    XCTAssertNil(source.detail(5, siteOwner: true, response: response))
    XCTAssertEqual(source.detail(4, siteOwner: true, response: response)?["seq"] as? Int, 4)
  }
}
